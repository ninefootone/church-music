const express = require('express');
const Sentry = require('@sentry/node');
const router = express.Router();
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const pool = require('../db/pool');
const { requireAuth, requireAdmin } = require('../middleware/auth');

// POST /api/stripe/webhook
// Must receive raw body — registered before express.json() in index.js
router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  const data = event.data.object;

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        // Payment confirmed — activate subscription. Also clears free_access: a church that was given
        // free access and then pays should drop back to the free plan if it later cancels.
        const customerId = data.customer;
        const subscriptionId = data.subscription?.id || data.subscription;
        if (!subscriptionId) {
          console.error('No subscription ID in checkout.session.completed event');
          break;
        }
        const subscription = await stripe.subscriptions.retrieve(subscriptionId);
        await pool.query(
          `UPDATE churches SET
            stripe_customer_id = $1,
            stripe_subscription_id = $2,
            subscription_status = 'active',
            subscription_price_id = $3,
            subscription_current_period_end = to_timestamp($4),
            free_access = FALSE
          WHERE id = $5`,
          [
            customerId,
            subscriptionId,
            subscription.items.data[0].price.id,
            subscription.current_period_end,
            data.metadata.church_id,
          ]
        );
        break;
      }

      case 'invoice.paid': {
        // Renewal paid — keep active and update period end
        const invoiceSubId = data.subscription?.id || data.subscription;
        if (!invoiceSubId) break;
        const subscription = await stripe.subscriptions.retrieve(invoiceSubId);
        await pool.query(
          `UPDATE churches SET
            subscription_status = 'active',
            subscription_current_period_end = to_timestamp($1)
          WHERE stripe_customer_id = $2`,
          [subscription.current_period_end, data.customer]
        );
        break;
      }

      case 'invoice.payment_failed': {
        await pool.query(
          `UPDATE churches SET subscription_status = 'past_due' WHERE stripe_customer_id = $1`,
          [data.customer]
        );
        break;
      }

      case 'customer.subscription.deleted': {
        await pool.query(
          `UPDATE churches SET
            subscription_status = 'canceled',
            stripe_subscription_id = NULL,
            subscription_price_id = NULL,
            subscription_current_period_end = NULL
          WHERE stripe_customer_id = $1`,
          [data.customer]
        );
        break;
      }

      case 'customer.subscription.updated': {
        const sub = data;
        await pool.query(
          `UPDATE churches SET
            subscription_status = $1,
            subscription_price_id = $2,
            subscription_current_period_end = to_timestamp($3)
          WHERE stripe_customer_id = $4`,
          [
            sub.status,
            sub.items.data[0].price.id,
            sub.current_period_end,
            sub.customer,
          ]
        );
        break;
      }

      default:
        // Ignore unhandled event types
        break;
    }
  } catch (err) {
    console.error('Webhook handler error:', err);
    Sentry.captureException(err);
    return res.status(500).json({ error: 'Webhook handler failed' });
  }

  res.json({ received: true });
});

// The prices a church may subscribe to. Set STRIPE_PRICE_MONTHLY and
// STRIPE_PRICE_ANNUAL on Railway to the same values as the frontend's
// NEXT_PUBLIC_STRIPE_PRICE_* (Vercel). Without them the check is skipped (with a
// warning) so checkout keeps working; with them, any other price id is refused —
// otherwise the browser could ask for any price in our Stripe account.
const ALLOWED_PRICE_IDS = [process.env.STRIPE_PRICE_MONTHLY, process.env.STRIPE_PRICE_ANNUAL].filter(Boolean);
if (ALLOWED_PRICE_IDS.length === 0) {
  console.warn('[stripe] STRIPE_PRICE_MONTHLY / STRIPE_PRICE_ANNUAL not set — checkout accepts any price id');
}

// POST /api/stripe/create-checkout-session
router.post('/create-checkout-session', requireAuth, express.json(), requireAdmin, async (req, res, next) => {
  try {
    // Use the church requireAdmin verified (x-church-id header), never the body:
    // the header wins in requireAdmin, so a body churchId could name another church.
    const churchId = req.churchId;
    const { priceId } = req.body;
    if (!priceId) return res.status(400).json({ error: 'priceId required' });
    if (ALLOWED_PRICE_IDS.length > 0 && !ALLOWED_PRICE_IDS.includes(priceId)) {
      return res.status(400).json({ error: 'Unknown plan' });
    }

    const church = await pool.query('SELECT * FROM churches WHERE id = $1', [churchId]);
    if (church.rows.length === 0) return res.status(404).json({ error: 'Church not found' });

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: priceId, quantity: 1 }],
      customer_email: req.user.email,
      metadata: { church_id: churchId },
      allow_promotion_codes: true,
      success_url: `${process.env.FRONTEND_URL}/dashboard?upgraded=true`,
      cancel_url: `${process.env.FRONTEND_URL}/dashboard?upgrade=cancelled`,
    });

    res.json({ url: session.url });
  } catch (err) {
    next(err);
  }
});

// POST /api/stripe/create-portal-session
router.post('/create-portal-session', requireAuth, express.json(), requireAdmin, async (req, res, next) => {
  try {
    // The church requireAdmin verified — not req.body.churchId (see checkout above).
    const churchId = req.churchId;

    const church = await pool.query('SELECT * FROM churches WHERE id = $1', [churchId]);
    if (church.rows.length === 0) return res.status(404).json({ error: 'Church not found' });

    const customerId = church.rows[0].stripe_customer_id;
    if (!customerId) return res.status(400).json({ error: 'No Stripe customer found for this church' });

    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${process.env.FRONTEND_URL}/settings`,
    });

    res.json({ url: session.url });
  } catch (err) {
    next(err);
  }
});

module.exports = router;