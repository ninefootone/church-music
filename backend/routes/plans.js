const express = require('express');
const Sentry = require('@sentry/node');
const router = express.Router();
const { isIsoDate, isClockTime, DATE_MESSAGE, START_TIME_MESSAGE } = require('../utils/dates');
const { requireIdParams, isUuid } = require('../utils/ids');
const { planLimitReached, PLAN_LIMIT_MESSAGE } = require('../utils/limits');
const { parseExtraTimes, planTimeLabel, formatClock, parseItemServiceTimes, itemServiceTimes, serviceOnlyLabel, tidyItemServiceTimes } = require('../utils/extraTimes');
// Malformed IDs in the URL → 404 before any handler runs (see utils/ids.js).
requireIdParams(router, { id: 'Plan not found', itemId: 'Plan item not found', musicianId: 'Musician not found' });
const { sendBrevoEmail, escapeHtml } = require('../utils/email');
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const r2 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT || ('https://' + process.env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com'),
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
});
const R2_BUCKET = process.env.R2_BUCKET_NAME;
const pool = require('../db/pool');
const { sanitizeRichText } = require('../utils/sanitize');
const { insertTemplateItems } = require('../utils/planTemplateItems');
const { requireAuth, requireMembership, requireMemberOrGuest, requireAdmin, requirePermission } = require('../middleware/auth');
const { isGuest, guestPlanSql, guestCanSeePlan } = require('../utils/guestAccess');
const { v4: uuidv4 } = require('uuid');
const { newGuestToken, guestLink } = require('../utils/guestAccess');

// Loads a plan scoped to the caller's church. Returns null if it doesn't exist
// there (callers send 404, so other churches' plan ids look the same as missing).
async function loadChurchPlan(planId, churchId) {
  const r = await pool.query(
    'SELECT id, created_by, status FROM plans WHERE id=$1 AND church_id=$2',
    [planId, churchId]
  );
  return r.rows[0] || null;
}

// Same rule the plan detail page uses to show edit controls:
// admin, the plan's creator, or "Add & edit plans".
function canEditPlan(req, plan) {
  return req.membership.role === 'admin'
    || plan.created_by === req.user.clerk_id
    || !!req.membership.can_add_plans;
}

function canSeeDraftPlans(req) {
  return req.membership.role === 'admin' || !!req.membership.can_add_plans;
}


// Guests: only their own plans (utils/guestAccess.js).
router.get('/', requireAuth, requireMemberOrGuest, async function(req, res, next) {
  try {
    const churchId = req.churchId;
    const upcoming = req.query.upcoming;

    let query = `
      SELECT s.*,
        COUNT(si.id) FILTER (WHERE si.type = 'song') AS song_count,
        -- is_mine: signed-in user is on this plan's rota (same rule as /my-upcoming).
        EXISTS (SELECT 1 FROM plan_musicians pm WHERE pm.plan_id = s.id AND pm.user_id = $2) AS is_mine
      FROM plans s
      LEFT JOIN plan_items si ON si.plan_id = s.id
      WHERE s.church_id = $1
    `;
    const params = [churchId, req.user.id];

    if (upcoming === 'true') query += ' AND s.plan_date >= CURRENT_DATE';
    if (upcoming === 'false') query += ' AND s.plan_date < CURRENT_DATE';

    const canSeeDrafts = req.membership.role === 'admin' || req.membership.can_add_plans;
    if (!canSeeDrafts) query += ` AND s.status = 'published'`;
    if (isGuest(req)) query += ' AND ' + guestPlanSql('s', '$2');

    query += ' GROUP BY s.id ORDER BY s.plan_date ' + (upcoming === 'false' ? 'DESC' : 'ASC') + ', s.plan_sort_order ASC, s.plan_start_time ASC';

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// GET /api/plans/my-upcoming — plans where the logged-in user is listed as a musician
router.get('/my-upcoming', requireAuth, requireMemberOrGuest, async function(req, res, next) {
  try {
    // Same draft rule as GET / — only admins and can_add_plans members see drafts.
    // (Without this, a musician on a draft — e.g. a duplicated plan — saw it in
    // Upcoming and then got "Plan not found" when opening it.)
    // ?include_drafts=true (web dashboard only, 2026-11-08): musicians also see drafts they're on, as
    // "pencilled in" rows. can_open = false for those, so the dashboard shows them without a link (the
    // plan page itself still 404s drafts for them). Opt-in so the iPad app's behaviour is unchanged.
    const canSeeDrafts = req.membership.role === 'admin' || !!req.membership.can_add_plans;
    // Guests never see drafts, not even as "pencilled in" rows. (They're already limited to plans they're on.)
    const includeDrafts = canSeeDrafts || (req.query.include_drafts === 'true' && !isGuest(req));
    const result = await pool.query(
      `SELECT p.id, p.plan_date, p.plan_time, p.plan_start_time, p.extra_times, p.plan_sort_order, p.title, p.status,
              (p.status = 'published' OR $3::boolean) AS can_open,
              STRING_AGG(pm.role, ', ' ORDER BY pm.role) AS musician_roles
       FROM plans p
       JOIN plan_musicians pm ON pm.plan_id = p.id
       WHERE p.church_id = $1
         AND pm.user_id = $2
         AND p.plan_date >= CURRENT_DATE
         ${includeDrafts ? '' : "AND p.status = 'published'"}
       GROUP BY p.id
       ORDER BY p.plan_date ASC, p.plan_sort_order ASC, p.plan_start_time ASC NULLS LAST
       LIMIT 10`,
      [req.churchId, req.user.id, canSeeDrafts]
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// GET /api/plans/overview?from=YYYY-MM-DD&offset=0&count=6 — read-only multi-plan overview
// (Plans → Overview, /plans/overview). Planners only (admin / "Add & edit plans"), drafts included.
// Plans are numbered in date order across the whole church; the window starts at the first plan on
// or after `from` (default today), shifted by `offset` (may be negative → earlier plans), `count` long.
// Also returns, for songs in the window, every use within `repeat_weeks` (1–12, default 4) before the
// first / after the last visible plan (for "sung 2 weeks ago" / "also planned 2 Nov"). The page applies the
// same limit to EACH column, so a note never depends on how many columns are shown. Team unavailability
// overlapping the window. Dates come back as 'YYYY-MM-DD' strings (to_char) to avoid timezone shifts.
// Defined before '/:id' routes so 'overview' isn't treated as a plan id.
router.get('/overview', requireAuth, requireMembership, async function(req, res, next) {
  try {
    if (!canSeeDraftPlans(req)) {
      return res.status(403).json({ error: 'Only admins and members who can add & edit plans can use the overview.' });
    }
    const churchId = req.churchId;
    let from = req.query.from || null;
    if (from !== null && !(/^\d{4}-\d{2}-\d{2}$/.test(from) && isIsoDate(from))) {
      return res.status(400).json({ error: DATE_MESSAGE });
    }
    let offset = parseInt(req.query.offset, 10);
    if (!Number.isFinite(offset)) offset = 0;
    offset = Math.max(-1000, Math.min(1000, offset));
    let count = parseInt(req.query.count, 10);
    if (!Number.isFinite(count)) count = 6;
    count = Math.max(1, Math.min(12, count));
    let repeatWeeks = parseInt(req.query.repeat_weeks, 10);
    if (!Number.isFinite(repeatWeeks)) repeatWeeks = 4;
    repeatWeeks = Math.max(1, Math.min(12, repeatWeeks));
    const repeatDays = repeatWeeks * 7;

    const window = await pool.query(
      `WITH ordered AS (
         SELECT p.id, p.title, p.status, p.plan_date, p.plan_time, p.plan_start_time, p.extra_times, p.plan_sort_order,
                p.churchsuite_synced_at,
                ROW_NUMBER() OVER (ORDER BY p.plan_date, p.plan_sort_order, p.plan_start_time NULLS LAST, p.created_at, p.id) AS rn
           FROM plans p WHERE p.church_id = $1
       ),
       stats AS (
         SELECT COUNT(*)::int AS total,
                COALESCE(MIN(rn) FILTER (WHERE plan_date >= COALESCE($2::date, CURRENT_DATE)), COUNT(*) + 1)::int AS anchor
           FROM ordered
       )
       SELECT o.id, o.title, o.status, to_char(o.plan_date, 'YYYY-MM-DD') AS plan_date, o.plan_time,
              o.plan_start_time, o.extra_times, o.plan_sort_order, o.churchsuite_synced_at, s.total, s.anchor, o.rn::int AS rn
         FROM ordered o CROSS JOIN stats s
        WHERE o.rn >= s.anchor + $3 AND o.rn < s.anchor + $3 + $4
        ORDER BY o.rn`,
      [churchId, from, offset, count]
    );

    // Paging flags even when the window is empty (e.g. no upcoming plans yet).
    let total, anchor;
    if (window.rows.length) {
      total = Number(window.rows[0].total);
      anchor = Number(window.rows[0].anchor);
    } else {
      const st = await pool.query(
        `SELECT COUNT(*)::int AS total,
                (COUNT(*) FILTER (WHERE plan_date < COALESCE($2::date, CURRENT_DATE)) + 1)::int AS anchor
           FROM plans WHERE church_id = $1`,
        [churchId, from]
      );
      total = st.rows[0].total;
      anchor = st.rows[0].anchor;
    }
    const start = anchor + offset;
    const plans = window.rows.map(({ total: _t, anchor: _a, rn: _r, ...p }) => p);
    const base = {
      repeat_window_days: repeatDays,
      has_previous: start > 1,
      has_next: start + count - 1 < total,
      plans: [],
      song_uses: [],
      unavailability: [],
    };
    if (plans.length === 0) return res.json(base);

    const planIds = plans.map((p) => p.id);
    const firstDate = plans[0].plan_date;
    const lastDate = plans[plans.length - 1].plan_date;

    const [items, musicians, unavailability] = await Promise.all([
      pool.query(
        `SELECT pi.plan_id, pi.id, pi.type, pi.phase, pi.title, pi.position, pi.key_override, pi.duration_minutes,
                pi.service_times, s.id AS song_id,
                CASE WHEN sa.id IS NOT NULL THEN s.title || ' — ' || sa.name ELSE s.title END AS song_title,
                pi.arrangement_id, sa.name AS arrangement_name, s.title AS song_base_title,
                COALESCE(sa.default_key, s.default_key) AS song_default_key,
                s.default_duration AS song_default_duration
           FROM plan_items pi LEFT JOIN songs s ON s.id = pi.song_id
           LEFT JOIN song_arrangements sa ON sa.id = pi.arrangement_id AND sa.song_id = pi.song_id
          WHERE pi.plan_id = ANY($1::uuid[])
          ORDER BY pi.plan_id, pi.position`,
        [planIds]
      ),
      pool.query(
        `SELECT plan_id, id, name, role, user_id FROM plan_musicians
          WHERE plan_id = ANY($1::uuid[]) ORDER BY created_at ASC`,
        [planIds]
      ),
      pool.query(
        `SELECT user_id, to_char(start_date, 'YYYY-MM-DD') AS start_date,
                to_char(end_date, 'YYYY-MM-DD') AS end_date, note
           FROM member_unavailability
          WHERE church_id = $1 AND end_date >= $2::date AND start_date <= $3::date`,
        [churchId, firstDate, lastDate]
      ),
    ]);

    const songIds = [...new Set(items.rows.filter((i) => i.song_id).map((i) => i.song_id))];
    let songUses = { rows: [] };
    if (songIds.length) {
      songUses = await pool.query(
        `SELECT DISTINCT pi.song_id, p.id AS plan_id, to_char(p.plan_date, 'YYYY-MM-DD') AS plan_date,
                p.title, p.status
           FROM plan_items pi JOIN plans p ON p.id = pi.plan_id
          WHERE p.church_id = $1 AND pi.song_id = ANY($2::uuid[])
            AND p.plan_date BETWEEN $3::date - $5::int AND $4::date + $5::int
          ORDER BY plan_date`,
        [churchId, songIds, firstDate, lastDate, repeatDays]
      );
    }

    const byPlan = (rows) => {
      const m = {};
      for (const r of rows) {
        const { plan_id, ...rest } = r;
        (m[plan_id] = m[plan_id] || []).push(rest);
      }
      return m;
    };
    const itemsByPlan = byPlan(items.rows);
    const musiciansByPlan = byPlan(musicians.rows);

    res.json({
      ...base,
      plans: plans.map((p) => ({ ...p, items: itemsByPlan[p.id] || [], musicians: musiciansByPlan[p.id] || [] })),
      song_uses: songUses.rows,
      unavailability: unavailability.rows,
    });
  } catch (err) {
    next(err);
  }
});

// GET /:id/song-history — for the Plans overview song picker: for every song this church has
// used, the nearest use BEFORE this plan's date and the nearest AFTER it (any other plan, drafts
// included; same-day plans ignored, like the overview's repeat notes). Planners only.
router.get('/:id/song-history', requireAuth, requireMembership, async function(req, res, next) {
  try {
    if (!canSeeDraftPlans(req)) return res.status(403).json({ error: 'Not authorised' });
    const plan = await pool.query(
      `SELECT id, to_char(plan_date, 'YYYY-MM-DD') AS plan_date FROM plans WHERE id = $1 AND church_id = $2`,
      [req.params.id, req.churchId]
    );
    if (plan.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const planDate = plan.rows[0].plan_date;
    const uses = await pool.query(
      `SELECT pi.song_id,
              to_char(MAX(p.plan_date) FILTER (WHERE p.plan_date < $3::date), 'YYYY-MM-DD') AS last_before,
              to_char(MIN(p.plan_date) FILTER (WHERE p.plan_date > $3::date), 'YYYY-MM-DD') AS next_after
         FROM plan_items pi JOIN plans p ON p.id = pi.plan_id
        WHERE p.church_id = $1 AND p.id <> $2 AND pi.song_id IS NOT NULL
        GROUP BY pi.song_id`,
      [req.churchId, req.params.id, planDate]
    );
    res.json({ plan_date: planDate, uses: uses.rows });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/musicians', requireAuth, requireMemberOrGuest, async function(req, res, next) {
  try {
    const plan = await loadChurchPlan(req.params.id, req.churchId);
    if (!plan || (plan.status === 'draft' && !canSeeDraftPlans(req))
        || (isGuest(req) && !(await guestCanSeePlan(req, req.params.id)))) {
      return res.status(404).json({ error: 'Plan not found' });
    }
    const result = await pool.query(
      `SELECT sm.id, sm.name, sm.role, sm.user_id, sm.created_at,
              (sm.guest_token_hash IS NOT NULL OR gm.user_id IS NOT NULL) AS is_guest,
              (sm.guest_token_hash IS NOT NULL AND sm.guest_token_hash NOT LIKE 'sibling:%') AS guest_has_link,
              sm.guest_claimed_at, sm.guest_token_expires_at
       FROM plan_musicians sm
       JOIN plans p ON p.id = sm.plan_id
       LEFT JOIN memberships gm ON gm.church_id = p.church_id AND gm.user_id = sm.user_id AND gm.role = 'guest'
       WHERE sm.plan_id = $1
       ORDER BY sm.created_at ASC`,
      [req.params.id]
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// A fingerprint of a plan's running order: every saved field of every item, in order.
// GET /:id returns it as `items_version`; PUT /:id/items refuses the save (409) when the caller
// sends a version that no longer matches, i.e. the items changed after the caller loaded them
// (another editor, the overview, an annotator's note, the ChurchSuite sync).
// SQL: is the plan_items row (unqualified columns) at service `timeExpr`, given the plan's
// times `allExpr`? Every-service items ('{}'), and items whose stored times match none of the
// plan's (treated as every service, as in itemServiceTimes), are at every service.
const AT_SERVICE_SQL = (timeExpr, allExpr) =>
  `(cardinality(service_times) = 0 OR ${timeExpr} = ANY(service_times) OR NOT (service_times && ${allExpr}))`;

async function itemsVersion(db, planId) {
  const r = await db.query(
    `SELECT md5(COALESCE(string_agg(
              ROW(id, type, song_id, title, notes, content, key_override, position,
                  custom_structure, duration_minutes, phase, service_times)::text, '|' ORDER BY position, id), '')) AS v
       FROM plan_items WHERE plan_id = $1`,
    [planId]
  );
  return r.rows[0].v;
}

router.get('/:id', requireAuth, requireMemberOrGuest, async function(req, res, next) {
  try {
    const churchId = req.churchId;
    if (isGuest(req) && !(await guestCanSeePlan(req, req.params.id))) {
      return res.status(404).json({ error: 'Plan not found' });
    }
    const plan = await pool.query(
      'SELECT * FROM plans WHERE id = $1 AND church_id = $2',
      [req.params.id, churchId]
    );
    if (plan.rows.length === 0) return res.status(404).json({ error: 'Plan not found' });

    const canSeeDrafts = req.membership.role === 'admin' || req.membership.can_add_plans;
    if (!canSeeDrafts && plan.rows[0].status === 'draft') {
      return res.status(404).json({ error: 'Plan not found' });
    }

    // Hooks (Intro, Link, Outro…) for the chosen arrangement. The app asks for ?hooks=1 to get each one's picture too
    // (it can't draw the notation itself). See routes/songs.js.
    const hookPng = req.query.hooks === '1' ? ", 'png', h.png" : '';
    const items = await pool.query(
      `SELECT si.id, si.type, si.phase, si.title, si.notes, si.content, si.key_override, si.position, si.service_times,
        si.custom_structure, si.duration_minutes,
        s.id AS song_id, CASE WHEN sa.id IS NOT NULL THEN s.title || ' — ' || sa.name ELSE s.title END AS song_title, s.author AS song_author,
        -- Arrangements: song_title includes the arrangement name, and key / structure / links come from the
        -- chosen arrangement (NULL = the song's main one). See claude/song-arrangements.md.
        si.arrangement_id, sa.name AS arrangement_name, s.title AS song_base_title,
        COALESCE(sa.default_key, s.default_key) AS song_default_key, s.category AS song_category,
        s.ccli_number AS song_ccli_number,
        CASE WHEN sa.id IS NOT NULL THEN sa.suggested_structure ELSE s.suggested_structure END AS song_suggested_structure,
        COALESCE(sa.lyrics, s.lyrics) AS song_lyrics, -- arrangement's alternate lyrics, if any
        COALESCE((SELECT JSON_AGG(jsonb_build_object('id', h.id, 'name', h.name, 'abc', h.abc${hookPng}) ORDER BY h.position, h.created_at)
                  FROM song_hooks h WHERE h.song_id = s.id AND h.arrangement_id IS NOT DISTINCT FROM sa.id), '[]') AS song_hooks, -- no fallback to main
        s.default_duration AS song_default_duration,
        COALESCE(sa.tempo, s.tempo) AS song_tempo,
        COALESCE(sa.time_signature, s.time_signature) AS song_time_signature,
        COALESCE((SELECT JSON_AGG(jsonb_build_object('url', v.url, 'label', v.label, 'link_type', v.link_type) ORDER BY v.sort_order, v.id)
                  FROM song_videos v WHERE v.song_id = s.id AND v.arrangement_id IS NOT DISTINCT FROM si.arrangement_id), '[]') AS song_links
       FROM plan_items si
       LEFT JOIN songs s ON s.id = si.song_id
       LEFT JOIN song_arrangements sa ON sa.id = si.arrangement_id AND sa.song_id = si.song_id
       WHERE si.plan_id = $1
       ORDER BY si.position`,
      [req.params.id]
    );

    const items_version = await itemsVersion(pool, req.params.id);
    res.json(Object.assign({}, plan.rows[0], { items: items.rows, items_version }));
  } catch (err) {
    next(err);
  }
});

router.get('/public/:token', async function(req, res, next) {
  try {
    // Only the fields the share pages display (+ id for the queries below, and
    // church_id, which the signed-in Set view sends as x-church-id). Not created_by,
    // public_token, timestamps, etc.
    const plan = await pool.query(
      `SELECT id, church_id, status, title, plan_date, plan_time, plan_start_time, extra_times, plan_sort_order, pre_service_notes
         FROM plans WHERE public_token = $1`,
      [req.params.token]
    );
    if (plan.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    // Drafts aren't shared until published (decided with Jon 2026-10-02).
    if (plan.rows[0].status !== 'published') {
      return res.status(404).json({ error: "This plan isn't published yet", code: 'not_published' });
    }

    const items = await pool.query(
      `SELECT si.type, si.phase, si.title, si.notes, si.content, si.key_override, si.position,
        si.custom_structure, si.duration_minutes, si.service_times,
        s.id AS song_id, CASE WHEN sa.id IS NOT NULL THEN s.title || ' — ' || sa.name ELSE s.title END AS song_title, s.author AS song_author,
        si.arrangement_id, sa.name AS arrangement_name, s.title AS song_base_title,
        COALESCE(sa.default_key, s.default_key) AS song_default_key,
        s.ccli_number AS song_ccli_number,
        CASE WHEN sa.id IS NOT NULL THEN sa.suggested_structure ELSE s.suggested_structure END AS song_suggested_structure,
        s.default_duration AS song_default_duration,
        COALESCE((SELECT JSON_AGG(jsonb_build_object('url', v.url, 'label', v.label, 'link_type', v.link_type) ORDER BY v.sort_order, v.id)
                  FROM song_videos v WHERE v.song_id = s.id AND v.arrangement_id IS NOT DISTINCT FROM si.arrangement_id), '[]') AS song_links
       FROM plan_items si
       LEFT JOIN songs s ON s.id = si.song_id
       LEFT JOIN song_arrangements sa ON sa.id = si.arrangement_id AND sa.song_id = si.song_id
       WHERE si.plan_id = $1
       ORDER BY si.position`,
      [plan.rows[0].id]
    );

    // Musicians are included here because the public share page has no login;
    // GET /:id/musicians now requires church membership.
    const musicians = await pool.query(
      `SELECT user_id, name, role FROM plan_musicians WHERE plan_id = $1 ORDER BY created_at ASC`,
      [plan.rows[0].id]
    );

    const { id, status, ...publicPlan } = plan.rows[0];
    res.json(Object.assign(publicPlan, { items: items.rows, musicians: musicians.rows }));
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, requirePermission('can_add_plans'), async function(req, res, next) {
  try {
    const churchId = req.churchId;

    // Free tier gate — max 1 plan (free_access churches are exempt)
    if (await planLimitReached(pool, churchId)) {
      return res.status(403).json({ error: PLAN_LIMIT_MESSAGE, code: 'plan_limit' });
    }

    // Optional template: its running order is copied in, and its time/title/
    // notes fill any field the request didn't send.
    // Date is required (NOT NULL column — a missing one used to come back as a 500).
    if (!isIsoDate(req.body.plan_date)) return res.status(400).json({ error: DATE_MESSAGE });
    if (req.body.plan_start_time && !isClockTime(req.body.plan_start_time)) {
      return res.status(400).json({ error: START_TIME_MESSAGE });
    }

    let template = null;
    if (req.body.template_id) {
      if (!isUuid(req.body.template_id)) return res.status(404).json({ error: 'Template not found' });
      const t = await pool.query(
        'SELECT * FROM plan_templates WHERE id=$1 AND church_id=$2',
        [req.body.template_id, churchId]
      );
      if (t.rows.length === 0) return res.status(404).json({ error: 'Template not found' });
      template = t.rows[0];
    }
    const pick = (field) => (req.body[field] !== undefined ? req.body[field] : template?.[field]);

    const plan_date = req.body.plan_date;
    const plan_time = pick('plan_time') || null;
    const plan_start_time = pick('plan_start_time') || null;
    const plan_sort_order = pick('plan_sort_order') ?? 0;
    const title = pick('title') || null;
    const pre_service_notes = pick('pre_service_notes') || null;
    const extra = parseExtraTimes(pick('extra_times'));
    if (extra.error) return res.status(400).json({ error: extra.error });
    const planStatus = ['draft', 'published'].includes(req.body.status) ? req.body.status : 'published';
    const public_token = uuidv4();

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const plan = await client.query(
        'INSERT INTO plans (church_id, plan_date, plan_time, plan_start_time, plan_sort_order, title, public_token, created_by, status, pre_service_notes, extra_times) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
        [churchId, plan_date, plan_time, plan_start_time, plan_sort_order, title, public_token, req.user.clerk_id, planStatus, pre_service_notes, extra.value]
      );
      if (template) await insertTemplateItems(client, plan.rows[0].id, template.items);
      await client.query('COMMIT');
      res.status(201).json(plan.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

router.put('/:id', requireAuth, requireMembership, async function(req, res, next) {
  try {
    const existing = await pool.query(
      'SELECT created_by FROM plans WHERE id=$1 AND church_id=$2',
      [req.params.id, req.churchId]
    );
    if (existing.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const isAdmin = req.membership.role === 'admin';
    const isOwner = existing.rows[0].created_by === req.user.clerk_id;
    const canEditAny = req.membership.can_add_plans;
    if (!isAdmin && !isOwner && !canEditAny) return res.status(403).json({ error: 'Not authorised' });
    // Only fields actually sent are updated. This used to overwrite every column, so the
    // Plan details page (which doesn't send pre_service_notes) wiped the pre-service notes.
    const body = req.body || {};
    if ('plan_date' in body && !isIsoDate(body.plan_date)) return res.status(400).json({ error: DATE_MESSAGE });
    if ('plan_start_time' in body && body.plan_start_time && !isClockTime(body.plan_start_time)) {
      return res.status(400).json({ error: START_TIME_MESSAGE });
    }
    let extraTimes;
    if ('extra_times' in body) {
      const extra = parseExtraTimes(body.extra_times);
      if (extra.error) return res.status(400).json({ error: extra.error });
      extraTimes = extra.value;
    }
    const sets = [];
    const params = [];
    const set = (col, val) => { params.push(val); sets.push(`${col}=$${params.length}`); };
    if ('plan_date' in body) set('plan_date', body.plan_date);
    if ('plan_time' in body) set('plan_time', body.plan_time || null);
    if ('plan_start_time' in body) set('plan_start_time', body.plan_start_time || null);
    if ('plan_sort_order' in body) {
      const n = parseInt(body.plan_sort_order, 10);
      set('plan_sort_order', Number.isFinite(n) ? n : 0);
    }
    if ('title' in body) set('title', body.title ?? null);
    if ('pre_service_notes' in body) set('pre_service_notes', body.pre_service_notes || null);
    if (extraTimes !== undefined) set('extra_times', extraTimes);
    if (['draft', 'published'].includes(body.status)) set('status', body.status);
    if (sets.length === 0) return res.status(400).json({ error: 'Nothing to update' });
    params.push(req.params.id, req.churchId);
    const plan = await pool.query(
      `UPDATE plans SET ${sets.join(', ')} WHERE id=$${params.length - 1} AND church_id=$${params.length} RETURNING *`,
      params
    );
    if (plan.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    // Service times changed → per-service items drop times the plan no longer has.
    if ('plan_start_time' in body || extraTimes !== undefined) await tidyItemServiceTimes(pool, req.params.id);
    res.json(plan.rows[0]);
  } catch (err) {
    next(err);
  }
});

// PUT /:id/items — the plan builder's save. Body: { items: [...] } in the new running order.
// An item carrying the `id` of one of this plan's items is UPDATED in place, so its id never
// changes; an item without an id is inserted; this plan's items left out of the list are
// deleted. An id that isn't (any longer) one of this plan's items — e.g. deleted on the
// overview while the builder was open — is inserted as a new item, as the old save did.
// A caller that sends no ids gets the old behaviour: the whole list replaced.
// `phase` is only changed when sent ('service' / 'pre-service'); new items default to 'service'.
// `items_version` (optional, from GET /:id): if the plan's items have changed since then → 409
// with code 'plan_changed' and nothing saved. Leave it out to save regardless ("Save mine anyway").
// `service_times` (per item, optional): the services the item is at (['09:15']); [] = every service.
// Left out → unchanged on existing items, every service on new ones. Tidied against the plan's times.
router.put('/:id/items', requireAuth, requireMembership, async function(req, res, next) {
  const planId = req.params.id;
  const items = req.body.items;
  if (!Array.isArray(items)) return res.status(400).json({ error: 'items must be an array' });
  // Each item must be an object with a type; otherwise the insert below would
  // throw (a null item or missing type used to come back as a 500).
  if (items.length > 300) return res.status(400).json({ error: 'Too many items (max 300)' });
  for (const it of items) {
    if (!it || typeof it !== 'object' || typeof it.type !== 'string' || !it.type.trim() || it.type.length > 50) {
      return res.status(400).json({ error: 'Each item needs a type' });
    }
    if (it.id != null && !isUuid(it.id)) return res.status(400).json({ error: 'Invalid item id' });
    const st = parseItemServiceTimes(it.service_times);
    if (st.error) return res.status(400).json({ error: st.error });
  }
  const sentIds = items.filter(it => it.id != null).map(it => it.id.toLowerCase());
  if (new Set(sentIds).size !== sentIds.length) return res.status(400).json({ error: 'The same item is in the list twice' });
  const loadedVersion = req.body.items_version;
  if (loadedVersion != null && typeof loadedVersion !== 'string') return res.status(400).json({ error: 'Invalid items_version' });

  let client;
  try {
    // Same rule as PUT /:id — plan must belong to this church, and the caller
    // must be an admin, the plan's creator, or have can_add_plans.
    const existing = await pool.query(
      'SELECT created_by FROM plans WHERE id=$1 AND church_id=$2',
      [planId, req.churchId]
    );
    if (existing.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const isAdmin = req.membership.role === 'admin';
    const isOwner = existing.rows[0].created_by === req.user.clerk_id;
    const canEditAny = req.membership.can_add_plans;
    if (!isAdmin && !isOwner && !canEditAny) return res.status(403).json({ error: 'Not authorised' });

    // Every song_id must be one of THIS church's songs. Without this, a crafted
    // request could link another church's song, and its title/lyrics would then
    // show through the plan-detail join.
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const songIds = [...new Set(items.map(it => it && it.song_id).filter(Boolean))];
    if (songIds.some(id => typeof id !== 'string' || !UUID_RE.test(id))) {
      return res.status(400).json({ error: 'Invalid song id' });
    }
    if (songIds.length > 0) {
      const owned = await pool.query(
        'SELECT id FROM songs WHERE church_id = $1 AND id = ANY($2::uuid[])',
        [req.churchId, songIds]
      );
      if (owned.rows.length !== songIds.length) {
        return res.status(400).json({ error: 'One or more songs were not found in this church' });
      }
    }
    // Arrangements: each sent arrangement_id must belong to that item's song (songs already checked above).
    // An item that doesn't send arrangement_id keeps its current one (unless its song changed).
    const arrIds = [...new Set(items.map(it => it && it.arrangement_id).filter(Boolean))];
    if (arrIds.some(id => typeof id !== 'string' || !UUID_RE.test(id))) {
      return res.status(400).json({ error: 'Invalid arrangement id' });
    }
    const arrSong = new Map();
    if (arrIds.length > 0) {
      const ar = await pool.query('SELECT id, song_id FROM song_arrangements WHERE id = ANY($1::uuid[])', [arrIds]);
      for (const r of ar.rows) arrSong.set(r.id, r.song_id);
    }
    for (const it of items) {
      if (it.arrangement_id && arrSong.get(it.arrangement_id.toLowerCase()) !== (it.song_id || '').toLowerCase()) {
        return res.status(400).json({ error: "An arrangement doesn't belong to its song" });
      }
    }

    // One transaction with the plan row locked (same lock as the overview's single-item
    // routes and the ChurchSuite sync), so a failure can't leave the plan half-saved.
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT id FROM plans WHERE id = $1 FOR UPDATE', [planId]);
    if (loadedVersion != null && loadedVersion !== await itemsVersion(client, planId)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This plan was changed somewhere else after you opened it, so nothing was saved.', code: 'plan_changed' });
    }
    const cur = await client.query('SELECT id FROM plan_items WHERE plan_id = $1', [planId]);
    const currentIds = new Set(cur.rows.map(r => r.id));
    const keepIds = sentIds.filter(id => currentIds.has(id));
    await client.query(
      'DELETE FROM plan_items WHERE plan_id = $1 AND NOT (id = ANY($2::uuid[]))',
      [planId, keepIds]
    );
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const duration = parseInt(item.duration_minutes, 10) > 0 ? parseInt(item.duration_minutes, 10) : null;
      const phase = item.phase === 'pre-service' || item.phase === 'service' ? item.phase : null;
      const values = [item.type.trim(), item.song_id || null, item.title || null, item.notes || null, sanitizeRichText(item.content), item.key_override || null, i, item.custom_structure || null, duration];
      const serviceTimes = parseItemServiceTimes(item.service_times).value; // validated above; undefined = not sent
      const itemId = item.id != null ? item.id.toLowerCase() : null;
      const arrSent = Object.prototype.hasOwnProperty.call(item, 'arrangement_id');
      const arrValue = item.song_id && item.arrangement_id ? item.arrangement_id : null;
      if (itemId && currentIds.has(itemId)) {
        await client.query(
          `UPDATE plan_items SET type=$1, song_id=$2, title=$3, notes=$4, content=$5, key_override=$6, position=$7,
                  custom_structure=$8, duration_minutes=$9, phase=COALESCE($10, phase),
                  service_times=COALESCE($13::time[], service_times),
                  arrangement_id = CASE WHEN $14 THEN $15::uuid
                                        WHEN song_id IS DISTINCT FROM $2 THEN NULL
                                        ELSE arrangement_id END
            WHERE id=$11 AND plan_id=$12`,
          [...values, phase, itemId, planId, serviceTimes ?? null, arrSent, arrValue]
        );
      } else {
        await client.query(
          'INSERT INTO plan_items (plan_id, type, song_id, title, notes, content, key_override, position, custom_structure, duration_minutes, phase, service_times, arrangement_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
          [planId, ...values, phase || 'service', serviceTimes || [], arrValue]
        );
      }
    }
    await tidyItemServiceTimes(client, planId);
    await client.query('COMMIT');
    res.json({ success: true });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    if (client) client.release();
  }
});

// PATCH /:id/items/:itemId/structure — update custom structure only (annotators + full editors)
router.patch('/:id/items/:itemId/structure', requireAuth, requireMembership, async function(req, res, next) {
  try {
    const { custom_structure } = req.body;
    const { id: planId, itemId } = req.params;
    // Full plan editors (same rule as PUT /:id/items) or "Add notes to plan items".
    const plan = await loadChurchPlan(planId, req.churchId);
    if (!plan) return res.status(404).json({ error: 'Not found' });
    const canEdit = canEditPlan(req, plan);
    // Annotators who can't see drafts mustn't reach draft plans either.
    if (plan.status === 'draft' && !canEdit && !canSeeDraftPlans(req)) {
      return res.status(404).json({ error: 'Not found' });
    }
    if (!canEdit && !req.membership.can_annotate_plans) {
      return res.status(403).json({ error: 'Not authorised' });
    }

    const result = await pool.query(
      'UPDATE plan_items SET custom_structure=$1 WHERE id=$2 AND plan_id=$3 RETURNING *',
      [custom_structure || null, itemId, planId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Item not found' });
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// PATCH /:id/items/:itemId/notes — update notes only (annotators + full editors)
router.patch('/:id/items/:itemId/notes', requireAuth, requireMembership, async function(req, res, next) {
  try {
    const { notes } = req.body;
    const { id: planId, itemId } = req.params;
    // Full plan editors (same rule as PUT /:id/items) or "Add notes to plan items".
    const plan = await loadChurchPlan(planId, req.churchId);
    if (!plan) return res.status(404).json({ error: 'Not found' });
    const canEdit = canEditPlan(req, plan);
    // Annotators who can't see drafts mustn't reach draft plans either.
    if (plan.status === 'draft' && !canEdit && !canSeeDraftPlans(req)) {
      return res.status(404).json({ error: 'Not found' });
    }
    if (!canEdit && !req.membership.can_annotate_plans) {
      return res.status(403).json({ error: 'Not authorised' });
    }

    const result = await pool.query(
      'UPDATE plan_items SET notes=$1 WHERE id=$2 AND plan_id=$3 RETURNING *',
      [notes || null, itemId, planId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Item not found' });
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// ── Single-item song edits (Plans overview) ────────────────────────────────────────────
// The builder saves with PUT /:id/items, which deletes and re-inserts the WHOLE list. The
// overview must not do that (two places editing the same plan = last save silently wins, and
// every item gets a new id). These routes each change one thing, inside a transaction that
// locks the plan row, and leave every other item — notes, structures, rich content — alone.
// Each returns the plan's items in the same shape as GET /overview so the column can redraw.

const OVERVIEW_ITEM_COLUMNS = `pi.id, pi.type, pi.phase, pi.title, pi.position, pi.key_override, pi.duration_minutes, pi.service_times,
  s.id AS song_id, CASE WHEN sa.id IS NOT NULL THEN s.title || ' — ' || sa.name ELSE s.title END AS song_title,
  pi.arrangement_id, sa.name AS arrangement_name, s.title AS song_base_title,
  COALESCE(sa.default_key, s.default_key) AS song_default_key,
  s.default_duration AS song_default_duration`;

async function overviewItems(client, planId) {
  const r = await client.query(
    `SELECT ${OVERVIEW_ITEM_COLUMNS}
       FROM plan_items pi LEFT JOIN songs s ON s.id = pi.song_id
       LEFT JOIN song_arrangements sa ON sa.id = pi.arrangement_id AND sa.song_id = pi.song_id
      WHERE pi.plan_id = $1 ORDER BY pi.position, pi.id`,
    [planId]
  );
  return r.rows;
}

// Positions back to 0..n-1 in their current order (after an insert or delete).
async function renumberItems(client, planId) {
  await client.query(
    `UPDATE plan_items pi SET position = o.rn - 1
       FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY position, id) AS rn FROM plan_items WHERE plan_id = $1) o
      WHERE pi.id = o.id AND pi.position IS DISTINCT FROM o.rn - 1`,
    [planId]
  );
}

// Runs `work(client)` in a transaction with the plan row locked, after the church + edit checks.
// `work` returns { status, body } to send a non-200 (e.g. 400/404/409), or nothing for success.
async function withEditablePlan(req, res, next, work) {
  let client;
  try {
    const plan = await loadChurchPlan(req.params.id, req.churchId);
    if (!plan) return res.status(404).json({ error: 'Not found' });
    if (!canEditPlan(req, plan)) return res.status(403).json({ error: 'Not authorised' });
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT id FROM plans WHERE id = $1 FOR UPDATE', [req.params.id]);
    const fail = await work(client);
    if (fail) {
      await client.query('ROLLBACK');
      return res.status(fail.status).json(fail.body);
    }
    const items = await overviewItems(client, req.params.id);
    await client.query('COMMIT');
    res.json({ items });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    if (client) client.release();
  }
}

// The song must be one of THIS church's songs (same rule as PUT /:id/items).
async function loadChurchSong(client, songId, churchId) {
  if (!isUuid(songId)) return null;
  const r = await client.query('SELECT id, default_duration FROM songs WHERE id = $1 AND church_id = $2', [songId, churchId]);
  return r.rows[0] || null;
}

const SONG_NOT_FOUND = { status: 400, body: { error: 'That song was not found in this church' } };
const ARRANGEMENT_NOT_FOUND = { status: 400, body: { error: "That arrangement wasn't found for this song" } };

// An optional arrangement for a song: null/'' → null (the main arrangement), one of the song's → its id,
// anything else → false. See claude/song-arrangements.md.
async function loadSongArrangement(client, songId, arrangementId) {
  if (arrangementId == null || arrangementId === '') return null;
  if (!isUuid(arrangementId)) return false;
  const r = await client.query('SELECT id FROM song_arrangements WHERE id = $1 AND song_id = $2', [arrangementId, songId]);
  return r.rows[0] ? r.rows[0].id : false;
}
const ITEM_NOT_FOUND = { status: 404, body: { error: 'Plan item not found' } };

// POST /:id/items — add one item. Position: { position? } (0-based; omitted or too big = end).
//   { song_id }                    → a song (from this church's songs)
//   { snippet_id }                 → a service item copied from this church's Service items library
//                                    (title, rich content and note — same as the builder's chips)
//   { type: 'custom', title }      → a service item with just a title ("Other" / the default chips)
//   { type: 'song_slot', title? }  → a "song to be chosen" slot, with an optional label
router.post('/:id/items', requireAuth, requireMembership, function(req, res, next) {
  const { song_id, snippet_id, type, title, position, arrangement_id } = req.body || {};
  withEditablePlan(req, res, next, async (client) => {
    let row;
    if (song_id != null) {
      const song = await loadChurchSong(client, song_id, req.churchId);
      if (!song) return SONG_NOT_FOUND;
      const arrangementId = await loadSongArrangement(client, song.id, arrangement_id);
      if (arrangementId === false) return ARRANGEMENT_NOT_FOUND;
      // key_override stays NULL so the song's default key shows (the builder fills it on next open).
      row = { type: 'song', song_id: song.id, title: null, notes: null, content: null, duration: song.default_duration || null, arrangement_id: arrangementId };
    } else if (snippet_id != null) {
      const snip = isUuid(snippet_id)
        ? await client.query('SELECT title, content, note FROM church_liturgy_snippets WHERE id = $1 AND church_id = $2', [snippet_id, req.churchId])
        : { rows: [] };
      if (snip.rows.length === 0) return { status: 400, body: { error: 'That service item was not found in this church' } };
      const sn = snip.rows[0];
      row = { type: 'custom', song_id: null, title: sn.title, notes: sn.note || null, content: sanitizeRichText(sn.content), duration: null };
    } else if (type === 'custom' || type === 'song_slot') {
      const t = typeof title === 'string' ? title.trim().slice(0, 200) : '';
      if (type === 'custom' && !t) return { status: 400, body: { error: 'Give the item a title' } };
      row = { type, song_id: null, title: t || null, notes: null, content: null, duration: null };
    } else {
      return { status: 400, body: { error: 'Choose a song or a service item to add' } };
    }
    const countRes = await client.query('SELECT COUNT(*)::int AS n FROM plan_items WHERE plan_id = $1', [req.params.id]);
    const n = countRes.rows[0].n;
    if (n >= 300) return { status: 400, body: { error: 'Too many items (max 300)' } };
    await renumberItems(client, req.params.id);
    let pos = parseInt(position, 10);
    if (!Number.isFinite(pos) || pos < 0 || pos > n) pos = n;
    await client.query('UPDATE plan_items SET position = position + 1 WHERE plan_id = $1 AND position >= $2', [req.params.id, pos]);
    await client.query(
      `INSERT INTO plan_items (plan_id, type, song_id, title, notes, content, position, duration_minutes, phase, arrangement_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'service', $9)`,
      [req.params.id, row.type, row.song_id, row.title, row.notes, row.content, pos, row.duration, row.arrangement_id || null]
    );
  });
});

// PATCH /:id/items/:itemId/song — put a song into a "song to be chosen" slot, or swap the song
// on a song row. Key and structure belong to the old song, so they're cleared; notes are kept.
// A slot's label ("Opening song") is dropped, as the builder does when it fills a slot.
router.patch('/:id/items/:itemId/song', requireAuth, requireMembership, function(req, res, next) {
  const { song_id, arrangement_id } = req.body || {};
  withEditablePlan(req, res, next, async (client) => {
    const song = await loadChurchSong(client, song_id, req.churchId);
    if (!song) return SONG_NOT_FOUND;
    const arrangementId = await loadSongArrangement(client, song.id, arrangement_id);
    if (arrangementId === false) return ARRANGEMENT_NOT_FOUND;
    const item = await client.query('SELECT type, duration_minutes FROM plan_items WHERE id = $1 AND plan_id = $2', [req.params.itemId, req.params.id]);
    if (item.rows.length === 0) return ITEM_NOT_FOUND;
    const it = item.rows[0];
    if (it.type !== 'song' && it.type !== 'song_slot') {
      return { status: 400, body: { error: 'Only songs and song slots can have a song chosen' } };
    }
    // A slot may carry a planned length from its template; a song's own length wins over it.
    const duration = song.default_duration || (it.type === 'song_slot' ? it.duration_minutes : null) || null;
    await client.query(
      `UPDATE plan_items SET type = 'song', song_id = $1, title = NULL, key_override = NULL,
              custom_structure = NULL, duration_minutes = $2, arrangement_id = $5
        WHERE id = $3 AND plan_id = $4`,
      [song.id, duration, req.params.itemId, req.params.id, arrangementId]
    );
  });
});

// DELETE /:id/items/:itemId — remove one item (any type), then close the gap in positions.
router.delete('/:id/items/:itemId', requireAuth, requireMembership, function(req, res, next) {
  withEditablePlan(req, res, next, async (client) => {
    const del = await client.query('DELETE FROM plan_items WHERE id = $1 AND plan_id = $2', [req.params.itemId, req.params.id]);
    if (del.rowCount === 0) return ITEM_NOT_FOUND;
    await renumberItems(client, req.params.id);
  });
});

// PUT /:id/items/order — reorder only. Body: { item_ids: [every item id, in the new order] }.
// The ids must be exactly the plan's current items; if not, someone changed the plan elsewhere
// since the page loaded → 409, and the page reloads instead of guessing.
router.put('/:id/items/order', requireAuth, requireMembership, function(req, res, next) {
  const raw = req.body && req.body.item_ids;
  const ids = Array.isArray(raw) && raw.every(isUuid) ? raw.map((x) => x.toLowerCase()) : null;
  if (!ids || ids.length > 300 || new Set(ids).size !== ids.length) {
    return res.status(400).json({ error: 'item_ids must be a list of plan item ids' });
  }
  withEditablePlan(req, res, next, async (client) => {
    const cur = await client.query('SELECT id FROM plan_items WHERE plan_id = $1', [req.params.id]);
    const current = new Set(cur.rows.map((r) => r.id));
    if (current.size !== ids.length || !ids.every((id) => current.has(id))) {
      return { status: 409, body: { error: 'This plan was changed somewhere else. Reloading the latest version.' } };
    }
    await client.query(
      `UPDATE plan_items pi SET position = o.ord - 1
         FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, ord)
        WHERE pi.id = o.id AND pi.plan_id = $1`,
      [req.params.id, ids]
    );
  });
});

router.post('/:id/musicians', requireAuth, requireMembership, async function(req, res, next) {

  try {
    const { name, role, user_id } = req.body;
    if (!name || !role) return res.status(400).json({ error: 'name and role are required' });

    const plan = await loadChurchPlan(req.params.id, req.churchId);
    if (!plan) return res.status(404).json({ error: 'Not found' });
    if (!canEditPlan(req, plan)) return res.status(403).json({ error: 'Not authorised' });

    // A linked user must be a member of this church.
    if (user_id) {
      const member = await pool.query(
        "SELECT 1 FROM memberships WHERE church_id=$1 AND user_id=$2 AND role != 'revoked'",
        [req.churchId, user_id]
      );
      if (member.rows.length === 0) return res.status(400).json({ error: 'That person is not a member of this church' });
    }

    const result = await pool.query(
      `INSERT INTO plan_musicians (plan_id, user_id, name, role)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.params.id, user_id || null, name, role]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// POST /:id/guests { name, roles: [..] } — invite a guest musician (see claude/guest-mode.md). Creates the
// musician rows (one per role, like every musician) and the one-time link together, so the ChurchSuite sync never
// sees a plain name-only row it would remove. The link belongs to the FIRST row; the other roles' rows carry
// guest_token_hash = 'sibling:<first row id>:<n>' (never a valid link) and are linked to the account on claim too.
// The link is returned ONCE; only its SHA-256 hash is stored. It works until 7 days after the plan date — the same
// day a guest would lose access to this plan anyway.
router.post('/:id/guests', requireAuth, requireMembership, async function(req, res, next) {
  let client;
  try {
    const name = String(req.body?.name || '').trim();
    const rawRoles = Array.isArray(req.body?.roles) ? req.body.roles : [req.body?.role];
    const roles = [...new Set(rawRoles.map((r) => String(r || '').trim()).filter(Boolean))];
    if (!name || roles.length === 0) return res.status(400).json({ error: 'Name and role are required' });
    if (name.length > 120 || roles.some((r) => r.length > 120) || roles.length > 10) {
      return res.status(400).json({ error: 'Name or role is too long' });
    }

    const plan = await loadChurchPlan(req.params.id, req.churchId);
    if (!plan) return res.status(404).json({ error: 'Not found' });
    if (!canEditPlan(req, plan)) return res.status(403).json({ error: 'Not authorised' });

    const { token, hash } = newGuestToken();
    const RETURN = `RETURNING id, name, role, user_id, created_at, TRUE AS is_guest,
      (guest_token_hash NOT LIKE 'sibling:%') AS guest_has_link, guest_claimed_at, guest_token_expires_at`;
    const EXPIRES = `(SELECT (p.plan_date + 8)::timestamp AT TIME ZONE 'Europe/London' FROM plans p WHERE p.id = $1)`;
    client = await pool.connect();
    await client.query('BEGIN');
    const first = (await client.query(
      `INSERT INTO plan_musicians (plan_id, user_id, name, role, guest_token_hash, guest_token_expires_at)
       VALUES ($1, NULL, $2, $3, $4, ${EXPIRES}) ${RETURN}`,
      [req.params.id, name, roles[0], hash]
    )).rows[0];
    const rows = [first];
    for (let i = 1; i < roles.length; i++) {
      rows.push((await client.query(
        `INSERT INTO plan_musicians (plan_id, user_id, name, role, guest_token_hash, guest_token_expires_at)
         VALUES ($1, NULL, $2, $3, $4, ${EXPIRES}) ${RETURN}`,
        [req.params.id, name, roles[i], `sibling:${first.id}:${i}`]
      )).rows[0]);
    }
    await client.query('COMMIT');
    res.status(201).json({ musicians: rows, link: guestLink(token) });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    if (client) client.release();
  }
});

// POST /:id/musicians/:musicianId/guest-link — a new link for a guest who hasn't joined yet (the old link stops
// working). Not for claimed rows: that person already has access.
router.post('/:id/musicians/:musicianId/guest-link', requireAuth, requireMembership, async function(req, res, next) {
  try {
    const plan = await loadChurchPlan(req.params.id, req.churchId);
    if (!plan) return res.status(404).json({ error: 'Not found' });
    if (!canEditPlan(req, plan)) return res.status(403).json({ error: 'Not authorised' });

    const { token, hash } = newGuestToken();
    const result = await pool.query(
      `UPDATE plan_musicians pm
          SET guest_token_hash = $3,
              guest_token_expires_at = (p.plan_date + 8)::timestamp AT TIME ZONE 'Europe/London'
         FROM plans p
        WHERE pm.id = $1 AND pm.plan_id = $2 AND p.id = pm.plan_id
          AND pm.guest_token_hash IS NOT NULL AND pm.guest_token_hash NOT LIKE 'sibling:%'
          AND pm.guest_claimed_at IS NULL
        RETURNING pm.id, pm.guest_token_expires_at`,
      [req.params.musicianId, req.params.id, hash]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'No unclaimed guest invite found for that musician' });
    res.json(Object.assign({}, result.rows[0], { link: guestLink(token) }));
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/musicians/:musicianId', requireAuth, requireMembership, async function(req, res, next) {
  try {
    const plan = await loadChurchPlan(req.params.id, req.churchId);
    if (!plan) return res.status(404).json({ error: 'Not found' });
    if (!canEditPlan(req, plan)) return res.status(403).json({ error: 'Not authorised' });
    await pool.query(
      `DELETE FROM plan_musicians WHERE id = $1 AND plan_id = $2`,
      [req.params.musicianId, req.params.id]
    );
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireAuth, requireMembership, async function(req, res, next) {
  try {
    const existing = await pool.query(
      'SELECT created_by FROM plans WHERE id=$1 AND church_id=$2',
      [req.params.id, req.churchId]
    );
    if (existing.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const isAdmin = req.membership.role === 'admin';
    const isOwner = existing.rows[0].created_by === req.user.clerk_id;
    if (!isAdmin && !isOwner) return res.status(403).json({ error: 'Not authorised' });
    await pool.query('DELETE FROM plans WHERE id = $1 AND church_id = $2', [req.params.id, req.churchId]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/email', requireAuth, requireMembership, async function(req, res, next) {
  const planId = req.params.id
  const churchId = req.churchId
  // array of { email, name }. Validate, de-duplicate and cap: this sends real
  // email from our domain, so it must not be usable as an open relay.
  const MAX_RECIPIENTS = 100
  const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/
  if (!Array.isArray(req.body.recipients) || req.body.recipients.length === 0) {
    return res.status(400).json({ error: 'No recipients provided' })
  }
  const seen = new Set()
  const recipients = []
  for (const r of req.body.recipients) {
    const email = typeof r?.email === 'string' ? r.email.trim() : ''
    if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
      return res.status(400).json({ error: `Invalid email address: ${String(r?.email ?? '').slice(0, 100)}` })
    }
    const key = email.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    recipients.push({ email, name: typeof r.name === 'string' ? r.name.trim().slice(0, 100) : '' })
  }
  if (recipients.length > MAX_RECIPIENTS) {
    return res.status(400).json({ error: `Too many recipients (max ${MAX_RECIPIENTS})` })
  }

  try {
    // Fetch plan
    const planResult = await pool.query(
      'SELECT p.*, c.name AS church_name FROM plans p JOIN churches c ON c.id = p.church_id WHERE p.id = $1 AND p.church_id = $2',
      [planId, churchId]
    )
    if (planResult.rows.length === 0) return res.status(404).json({ error: 'Plan not found' })
    const plan = planResult.rows[0]
    // Same people the plan page shows the Email button to.
    if (!canEditPlan(req, plan)) return res.status(403).json({ error: 'Not authorised' })

    // Fetch items
    const itemsResult = await pool.query(
      `SELECT si.*, CASE WHEN sa.id IS NOT NULL THEN s.title || ' — ' || sa.name ELSE s.title END AS song_title,
              COALESCE(sa.default_key, s.default_key) AS song_default_key, s.category AS song_category,
              s.default_duration AS song_default_duration
       FROM plan_items si
       LEFT JOIN songs s ON s.id = si.song_id
       LEFT JOIN song_arrangements sa ON sa.id = si.arrangement_id AND sa.song_id = si.song_id
       WHERE si.plan_id = $1
       ORDER BY si.position ASC`,
      [planId]
    )
    // A song with no minutes saved on the plan uses the song's default length (same rule as the web pages).
    // Per-service items carry an "11:00 am only" label; the email's running times are for the FIRST
    // service, so items that aren't at it don't add to them.
    const items = itemsResult.rows.map(i => {
      const times = itemServiceTimes(i, plan)
      return {
        ...i,
        duration_minutes: i.duration_minutes ?? i.song_default_duration ?? null,
        only_label: serviceOnlyLabel(i, plan),
        at_first_service: times.length === 0 || times.includes(String(plan.plan_start_time).slice(0, 5)),
      }
    })

    // Fetch files for each song item
    const songIds = [...new Set(items.filter(i => i.song_id).map(i => i.song_id))]
    let filesBySongId = {}
    if (songIds.length > 0) {
      const filesResult = await pool.query(
        `SELECT f.song_id, f.label, f.file_type, f.key_of, f.r2_key
         FROM song_files f
         WHERE f.song_id = ANY($1::uuid[]) AND f.file_type <> 'audio'
         ORDER BY f.uploaded_at ASC`,
        [songIds]
      )
      for (const file of filesResult.rows) {
        file.signedUrl = await getSignedUrl(
          r2,
          new GetObjectCommand({ Bucket: R2_BUCKET, Key: file.r2_key }),
          { expiresIn: 60 * 60 * 24 * 7 } // 7 days
        );
        if (!filesBySongId[file.song_id]) filesBySongId[file.song_id] = []
        filesBySongId[file.song_id].push(file)
      }
    }

    // Fetch musicians
    const musiciansResult = await pool.query(
      `SELECT sm.name, sm.role FROM plan_musicians sm WHERE sm.plan_id = $1 ORDER BY sm.id ASC`,
      [planId]
    )
    const musicians = musiciansResult.rows

    // Format date
    const planDate = plan.plan_date
      ? new Date(plan.plan_date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : 'Date TBC'

    // Build timing calculator
    const hasTimings = !!plan.plan_start_time
    const hasDurations = items.some(i => i.duration_minutes)
    let runningMinutes = 0
    if (hasTimings) {
      const [h, m] = plan.plan_start_time.slice(0, 5).split(':').map(Number)
      runningMinutes = h * 60 + m
    }

    const onlyBadge = (item) => item.only_label
      ? `<span style="display:inline-block;padding:2px 8px;background:#fef3c7;color:#92400e;border-radius:4px;font-size:11px;font-weight:600;font-style:normal;margin-left:6px;">${escapeHtml(item.only_label)}</span>`
      : ''

    // Build song rows HTML
    const itemsHtml = items.map((item, i) => {
      if (item.type !== 'song') {
        const rawLabel = item.type === 'song_slot'
          ? (item.title ? `${item.title} — song to be chosen` : 'Song to be chosen')
          : (item.title || (item.type.charAt(0).toUpperCase() + item.type.slice(1)))
        const label = escapeHtml(rawLabel)
        // item.content is already sanitised to <p>/<br>/<strong>/<em> on save.
        const contentHtml = item.content ? `<div style="font-size:13px;color:#374151;font-style:normal;line-height:1.6;margin-top:6px;">${item.content}</div>` : ''
        const noteHtml = item.notes ? `<div style="font-size:12px;color:#6b7280;font-style:italic;margin-top:4px;">${escapeHtml(item.notes).replace(/\n/g, '<br>')}</div>` : ''
        let timingCell = ''
        if (hasTimings || hasDurations) {
          const hh = String(Math.floor(runningMinutes / 60)).padStart(2, '0')
          const mm = String(runningMinutes % 60).padStart(2, '0')
          const timeStr = hasTimings && item.at_first_service ? `<span style="font-size:12px;font-weight:600;color:#4b7fa5;">${hh}:${mm}</span>` : ''
          const durStr = item.duration_minutes ? `<span style="font-size:12px;color:#9ca3af;margin-left:4px;">${item.duration_minutes} mins</span>` : ''
          timingCell = `<td style="padding:10px 16px;white-space:nowrap;width:80px;">${timeStr}${durStr}</td>`
        }
        if (item.duration_minutes && item.at_first_service) runningMinutes += item.duration_minutes
        return `<tr style="border-bottom:1px solid #e5e7eb;">${hasTimings || hasDurations ? timingCell : `<td style="width:80px;"></td>`}<td colspan="2" style="padding:10px 16px;background:#f8f9fa;font-size:13px;color:#666;"><span style="font-style:italic;">${label}</span>${onlyBadge(item)}${contentHtml}${noteHtml}</td></tr>`
      }
      const title = item.song_title || 'Untitled'
      const key = item.key_override || item.song_default_key || ''
      const keyBadge = key ? `<span style="display:inline-block;padding:2px 8px;background:#dbeafe;color:#1e40af;border-radius:4px;font-size:11px;font-weight:600;margin-left:6px;">${escapeHtml(key)}</span>` : ''
      const structure = item.custom_structure || ''
      const structureHtml = structure ? `<div style="font-size:12px;color:#6b7280;margin-top:3px;">${escapeHtml(structure)}</div>` : ''
      const files = filesBySongId[item.song_id] || []
      const fileLinks = files.map(f => {
        const label = [f.label, f.key_of].filter(Boolean).join(' — ')
        return `<a href="${escapeHtml(f.signedUrl)}" style="display:inline-block;margin-right:6px;margin-top:4px;padding:3px 10px;background:#f3f4f6;border:1px solid #d1d5db;border-radius:4px;font-size:11px;color:#1d4ed8;text-decoration:none;">${escapeHtml(label)}</a>`
      }).join('')
      const hh = String(Math.floor(runningMinutes / 60)).padStart(2, '0')
      const mm = String(runningMinutes % 60).padStart(2, '0')
      const timeStr = hasTimings && item.at_first_service ? `<span style="font-size:12px;font-weight:600;color:#4b7fa5;">${hh}:${mm}</span>` : ''
      const durStr = item.duration_minutes ? `<span style="font-size:12px;color:#9ca3af;margin-left:4px;">${item.duration_minutes} mins</span>` : ''
      const timingCell = (hasTimings || hasDurations)
        ? `<td style="padding:10px 16px;white-space:nowrap;width:80px;vertical-align:top;">${timeStr}${durStr}</td>`
        : `<td style="width:80px;"></td>`
      if (item.duration_minutes && item.at_first_service) runningMinutes += item.duration_minutes
      return `<tr style="border-bottom:1px solid #e5e7eb;">
        ${timingCell}
        <td style="padding:10px 16px;">
          <div style="font-size:15px;font-weight:600;color:#111827;">${escapeHtml(title)}${keyBadge}${onlyBadge(item)}</div>
          ${structureHtml}
          ${fileLinks ? `<div style="margin-top:4px;">${fileLinks}</div>` : ''}
        </td>
        <td style="padding:10px 16px;font-size:13px;color:#6b7280;">${item.song_category ? escapeHtml(item.song_category.replace(/_/g, '-').replace(/\b\w/g, c => c.toUpperCase())) : ''}</td>
      </tr>`
    }).join('')

    // Musicians section — group roles by name
    const musicianGroups = {}
    for (const m of musicians) {
      if (!musicianGroups[m.name]) musicianGroups[m.name] = []
      if (m.role) musicianGroups[m.name].push(m.role)
    }
    const musicianRows = Object.keys(musicianGroups).length > 0
      ? Object.entries(musicianGroups).map(([name, roles]) =>
          `<tr><td style="padding:6px 16px;font-size:14px;color:#111827;">${escapeHtml(name)}</td><td style="padding:6px 16px;font-size:13px;color:#6b7280;">${escapeHtml(roles.join(', '))}</td></tr>`
        ).join('')
      : `<tr><td colspan="2" style="padding:10px 16px;font-size:13px;color:#9ca3af;font-style:italic;">No musicians listed</td></tr>`

    const preServiceNotesHtml = plan.pre_service_notes && plan.plan_start_time
      ? `<div style="padding:12px 16px;font-size:13px;color:#4b5563;white-space:pre-line;border-bottom:1px solid #e5e7eb;">${escapeHtml(plan.pre_service_notes)}</div>`
      : ''
    const planTitle = plan.title ? ` — ${escapeHtml(plan.title)}` : ''
    const planTimeText = planTimeLabel(plan)
    const planTime = planTimeText ? `<p style="margin:4px 0 0;color:rgba(255,255,255,0.75);font-size:14px;">${escapeHtml(planTimeText)}</p>` : ''
    const publicUrl = `${process.env.FRONTEND_URL || 'https://app.songstack.church'}/s/${plan.public_token}`

    const htmlContent = `
<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="max-width:600px;margin:32px auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.1);">
    
    <div style="background:#4b7fa5;padding:24px 32px;">
      <p style="margin:0;color:rgba(255,255,255,0.8);font-size:12px;text-transform:uppercase;letter-spacing:0.08em;">${escapeHtml(plan.church_name)}</p>
      <h1 style="margin:4px 0 0;color:#ffffff;font-size:22px;font-weight:700;">Plan${planTitle}</h1>
      <p style="margin:8px 0 0;color:rgba(255,255,255,0.9);font-size:16px;">${planDate}</p>
      ${planTime}
    </div>

    <div style="padding:24px 0;">
      ${preServiceNotesHtml}
      <h2 style="margin:0 16px 12px;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;color:#9ca3af;">Songs</h2>
      <table style="width:100%;border-collapse:collapse;border-top:1px solid #e5e7eb;">
        ${itemsHtml}
      </table>
    </div>

    <div style="padding:0 0 24px;">
      <h2 style="margin:0 16px 12px;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;color:#9ca3af;">Musicians</h2>
      <table style="width:100%;border-collapse:collapse;border-top:1px solid #e5e7eb;">
        ${musicianRows}
      </table>
    </div>

    <div style="padding:20px 32px;background:#f8fafc;border-top:1px solid #e5e7eb;text-align:center;">
      <a href="${publicUrl}" style="display:inline-block;padding:10px 24px;background:#4b7fa5;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">View Full Plan →</a>
      <p style="margin:12px 0 0;font-size:12px;color:#9ca3af;">Sent via SongStack · songstack.church</p>
    </div>

  </div>
</body>
</html>`

    const subject = `${plan.church_name} — Plan for ${planDate}`

    // Send to each recipient
    const sendResults = await Promise.allSettled(
      recipients.map(r =>
        sendBrevoEmail({ to: r.email, toName: r.name || r.email, subject, htmlContent })
      )
    )

    const failures = sendResults.filter(r => r.status === 'rejected' || (r.value && r.value.status >= 400))
    if (failures.length > 0) {
      console.error('Some emails failed:', failures)
    }

    res.json({ success: true, sent: recipients.length - failures.length, failed: failures.length })
  } catch (err) {
    console.error('Plan email error:', err)
    Sentry.captureException(err)
    res.status(500).json({ error: 'Failed to send email' })
  }
})

router.post('/:id/duplicate', requireAuth, requirePermission('can_add_plans'), async function(req, res, next) {
  const { plan_date, plan_time, plan_start_time, plan_sort_order, title } = req.body;
  if (!plan_date) return res.status(400).json({ error: 'Date is required' });

  let client;
  try {
    const source = await pool.query(
      'SELECT * FROM plans WHERE id=$1 AND church_id=$2',
      [req.params.id, req.churchId]
    );
    if (source.rows.length === 0) return res.status(404).json({ error: 'Plan not found' });
    if (await planLimitReached(pool, req.churchId)) {
      return res.status(403).json({ error: PLAN_LIMIT_MESSAGE, code: 'plan_limit' });
    }
    const orig = source.rows[0];
    const public_token = uuidv4();
    // Extra service times carry over unless the caller sends its own list.
    let extraTimes = orig.extra_times || [];
    if ('extra_times' in req.body) {
      const extra = parseExtraTimes(req.body.extra_times);
      if (extra.error) return res.status(400).json({ error: extra.error });
      extraTimes = extra.value;
    }

    // Plan + items + musicians in one transaction, so a failure can't leave a
    // half-copied draft behind.
    client = await pool.connect();
    await client.query('BEGIN');

    const newPlan = await client.query(
      `INSERT INTO plans (church_id, plan_date, plan_time, plan_start_time, plan_sort_order, title, public_token, created_by, status, pre_service_notes, extra_times)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft',$9,$10) RETURNING *`,
      [req.churchId, plan_date, plan_time, plan_start_time ?? orig.plan_start_time, plan_sort_order ?? orig.plan_sort_order, title ?? orig.title, public_token, req.user.clerk_id, orig.pre_service_notes ?? null, extraTimes]
    );
    const newId = newPlan.rows[0].id;

    await client.query(
      `INSERT INTO plan_items (plan_id, type, title, notes, content, song_id, key_override, position, custom_structure, duration_minutes, phase, service_times, arrangement_id)
       SELECT $1, type, title, notes, content, song_id, key_override, position, custom_structure, duration_minutes, COALESCE(phase, 'service'), service_times, arrangement_id
         FROM plan_items WHERE plan_id = $2 ORDER BY position`,
      [newId, orig.id]
    );
    // The copy may have different service times (start time / extra times sent by the caller).
    await tidyItemServiceTimes(client, newId);

    await client.query(
      `INSERT INTO plan_musicians (plan_id, name, role, user_id)
       SELECT $1, name, role, user_id FROM plan_musicians WHERE plan_id = $2`,
      [newId, orig.id]
    );

    await client.query('COMMIT');
    res.status(201).json(newPlan.rows[0]);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    if (client) client.release();
  }
});

// POST /api/plans/:id/split — multi-service plans (project doc multi-service-plans.md). When a repeated
// service stops being identical, turn each extra time into its own plan: same date, items (with notes,
// keys, structures), musicians, pre-service notes, title and status, with that time as its start time.
// The original keeps its first time and loses its extra times. One transaction. Shared markings are per
// song file, not per plan, so nothing to copy there.
router.post('/:id/split', requireAuth, requirePermission('can_add_plans'), async function(req, res, next) {
  let client;
  try {
    const source = await pool.query(
      'SELECT * FROM plans WHERE id=$1 AND church_id=$2',
      [req.params.id, req.churchId]
    );
    if (source.rows.length === 0) return res.status(404).json({ error: 'Plan not found' });
    const orig = source.rows[0];
    const extraTimes = orig.extra_times || [];
    if (extraTimes.length === 0) {
      return res.status(400).json({ error: "This plan doesn't repeat at any other times, so there's nothing to split." });
    }
    if (await planLimitReached(pool, req.churchId)) {
      return res.status(403).json({ error: PLAN_LIMIT_MESSAGE, code: 'plan_limit' });
    }

    client = await pool.connect();
    await client.query('BEGIN');

    const allTimes = [String(orig.plan_start_time).slice(0, 5), ...extraTimes.map((t) => String(t).slice(0, 5))];
    const newPlans = [];
    for (const t of extraTimes) {
      const hhmm = String(t).slice(0, 5);
      const created = await client.query(
        `INSERT INTO plans (church_id, plan_date, plan_time, plan_start_time, plan_sort_order, title, public_token, created_by, status, pre_service_notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, plan_date, plan_time, plan_start_time, status`,
        [req.churchId, orig.plan_date, formatClock(hhmm), hhmm, orig.plan_sort_order ?? 0, orig.title, uuidv4(),
         req.user.clerk_id, orig.status, orig.pre_service_notes ?? null]
      );
      const newId = created.rows[0].id;
      // Only the items at this service (per-service items, e.g. a 9:15-only baptism, stay with their
      // own service). The copies are plain every-service items of a single-service plan.
      await client.query(
        `INSERT INTO plan_items (plan_id, type, title, notes, content, song_id, key_override, position, custom_structure, duration_minutes, phase, arrangement_id)
         SELECT $1, type, title, notes, content, song_id, key_override, position, custom_structure, duration_minutes, COALESCE(phase, 'service'), arrangement_id
           FROM plan_items WHERE plan_id = $2 AND ${AT_SERVICE_SQL('$3::time', '$4::time[]')} ORDER BY position`,
        [newId, orig.id, hhmm, allTimes]
      );
      await renumberItems(client, newId);
      await client.query(
        `INSERT INTO plan_musicians (plan_id, name, role, user_id)
         SELECT $1, name, role, user_id FROM plan_musicians WHERE plan_id = $2`,
        [newId, orig.id]
      );
      newPlans.push(created.rows[0]);
    }

    // The original becomes the first service only: items for other services only (already copied to
    // their plans above) leave it, and what's left is every-service again.
    await client.query(
      `DELETE FROM plan_items WHERE plan_id = $1 AND NOT ${AT_SERVICE_SQL('$2::time', '$3::time[]')}`,
      [orig.id, allTimes[0], allTimes]
    );
    await client.query(`UPDATE plan_items SET service_times = '{}' WHERE plan_id = $1 AND cardinality(service_times) > 0`, [orig.id]);
    await renumberItems(client, orig.id);
    const updated = await client.query(
      `UPDATE plans SET extra_times = '{}' WHERE id=$1 AND church_id=$2 RETURNING *`,
      [orig.id, req.churchId]
    );

    await client.query('COMMIT');
    res.status(201).json({ plan: updated.rows[0], new_plans: newPlans });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
