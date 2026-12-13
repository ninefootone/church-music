const express = require('express');
const router = express.Router();
const pool = require('../db/pool');
const { requireAuth, requireMembership } = require('../middleware/auth');

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Reads ?from=YYYY-MM-DD&to=YYYY-MM-DD (both inclusive). Falls back to the old ?period=N
// (days back from today) so an older Stats page keeps working while frontend and backend
// deploy at different times. Returns { from, to } as YYYY-MM-DD strings, or null if invalid.
// The SQL also caps `to` at today, so future plans are never counted.
function readRange(query) {
  const { from, to } = query;
  if (from || to) {
    if (!ISO_DATE.test(from || '') || !ISO_DATE.test(to || '')) return null;
    if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return null;
    if (from > to) return null;
    return { from, to };
  }
  const period = parseInt(query.period) || 365;
  const today = new Date();
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - period);
  return { from: start.toISOString().slice(0, 10), to: today.toISOString().slice(0, 10) };
}

// One row per (song, plan) with the number of SERVICES the song was used at. A plan's services
// are its start time + extra_times; a reprise in the same plan isn't a second use; a per-service
// item (e.g. "9:15 only", plan_items.service_times) counts only for its own services. See
// multi-service-plans.md + per-service-items.md. Params: $1 church, $2 from, $3 to (dates).
const SONG_USES_SQL = `
  SELECT si.song_id, srv.id AS plan_id, srv.plan_date,
         COUNT(DISTINCT svc.t) AS services
    FROM plan_items si
    JOIN plans srv ON srv.id = si.plan_id
    CROSS JOIN LATERAL unnest(ARRAY[COALESCE(srv.plan_start_time, '00:00'::time)] || srv.extra_times) AS svc(t)
   WHERE srv.church_id = $1
     AND si.type = 'song'
     AND srv.plan_date BETWEEN $2::date AND LEAST($3::date, CURRENT_DATE)
     AND (cardinality(si.service_times) = 0 OR svc.t = ANY(si.service_times)
          OR NOT (si.service_times && (ARRAY[srv.plan_start_time] || srv.extra_times)))
   GROUP BY si.song_id, srv.id, srv.plan_date`;

// GET /stats?from=YYYY-MM-DD&to=YYYY-MM-DD
router.get('/', requireAuth, requireMembership, async (req, res, next) => {
  try {
    const { churchId } = req;
    const range = readRange(req.query);
    if (!range) return res.status(400).json({ error: 'Invalid date range' });
    const params = [churchId, range.from, range.to];

    const topSongs = await pool.query(
      `SELECT s.id, s.title, s.author, s.category, s.default_key,
        SUM(u.services)::int AS times_sung,
        MAX(u.plan_date) AS last_sung
       FROM (${SONG_USES_SQL}) u
       JOIN songs s ON s.id = u.song_id
       GROUP BY s.id
       ORDER BY times_sung DESC, s.title
       LIMIT 20`,
      params
    );

    // Total plans in range (and services: a plan with extra times is several services)
    const totalPlans = await pool.query(
      `SELECT COUNT(*), COALESCE(SUM(1 + cardinality(extra_times)), 0) AS services FROM plans
       WHERE church_id = $1
         AND plan_date BETWEEN $2::date AND LEAST($3::date, CURRENT_DATE)`,
      params
    );

    const totalSongs = await pool.query(
      'SELECT COUNT(*) FROM songs WHERE church_id = $1',
      [churchId]
    );

    res.json({
      top_songs: topSongs.rows,
      total_plans: parseInt(totalPlans.rows[0].count),
      total_services: parseInt(totalPlans.rows[0].services),
      total_songs: parseInt(totalSongs.rows[0].count),
      from: range.from,
      to: range.to,
    });
  } catch (err) {
    next(err);
  }
});

// GET /stats/ccli-export?from=YYYY-MM-DD&to=YYYY-MM-DD — CCLI reporting CSV data.
// Returns { songs, missing_ccli } — missing_ccli lists songs used in the range that have no
// CCLI number, so the page can warn instead of silently leaving them out of the report.
router.get('/ccli-export', requireAuth, requireMembership, async (req, res, next) => {
  try {
    const { churchId } = req;
    const range = readRange(req.query);
    if (!range) return res.status(400).json({ error: 'Invalid date range' });

    const result = await pool.query(
      `SELECT s.ccli_number, s.title, s.author,
        SUM(u.services)::int AS times_used,
        MAX(u.plan_date) AS last_used
       FROM (${SONG_USES_SQL}) u
       JOIN songs s ON s.id = u.song_id
       GROUP BY s.id
       ORDER BY s.title`,
      [churchId, range.from, range.to]
    );

    const hasNumber = r => r.ccli_number && String(r.ccli_number).trim() !== '';
    const songs = result.rows.filter(hasNumber);
    const missing = result.rows.filter(r => !hasNumber(r));

    // Old Stats page expects a bare array; only send the new shape when it asked with from/to.
    if (!req.query.from) return res.json(songs);
    res.json({
      from: range.from,
      to: range.to,
      songs,
      missing_ccli: missing.map(r => ({ title: r.title, times_used: r.times_used })),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
