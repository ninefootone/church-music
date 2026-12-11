-- Complimentary churches (2026-12-10, project doc opc-onboarding.md).
-- free_access now means "free for now" (e.g. a trial): those churches see Subscribe buttons in Settings → Billing.
-- complimentary = TRUE marks churches given free access for good (partners): no Subscribe nudge.
-- Safe to run more than once.
ALTER TABLE churches ADD COLUMN IF NOT EXISTS complimentary BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE churches SET complimentary = TRUE
 WHERE slug IN ('salford-christian-union-wud4', 'keswick-youth-t1bl', 'connect-a61k');

-- Check: should list those three churches, each with free_access = true and complimentary = true.
SELECT name, slug, free_access, complimentary FROM churches WHERE complimentary OR free_access ORDER BY name;
