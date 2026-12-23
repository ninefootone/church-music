const express = require('express');
const router = express.Router();
const { requireIdParams } = require('../utils/ids');
// Malformed IDs in the URL → 404 before any handler runs (see utils/ids.js).
requireIdParams(router, { id: 'Not found', videoId: 'Link not found', arrangementId: 'Arrangement not found' });
const pool = require('../db/pool');
const { requireAuth, requireMembership, requireAdmin, requirePermission } = require('../middleware/auth');
const { songLimitReached, SONG_LIMIT_MESSAGE } = require('../utils/limits');
const { cleanHttpUrl, BAD_URL_MESSAGE } = require('../utils/sanitize');
const { toPrefixQuery } = require('../utils/search');
const { normaliseKey } = require('../utils/keys');
const SONG_URL_FIELDS = ['ccli_url', 'copyright_link'];

// Shared CCLI autocomplete (ccli_lookup). Only CURATOR churches set the shared
// title/author/first line/key/category (decided with Jon 2026-10-02) — before, any
// church's save overwrote them for everyone. Other churches add new numbers (not
// shown in autocomplete, which only lists curator-sourced rows) and bump the
// confirmation count. A curator save also takes over source_church_id, so a row
// first created by another church becomes visible once a curator saves it.
async function upsertCcliLookup(db, churchId, song) {
  if (!song.ccli_number) return;
  const cur = await db.query('SELECT is_curator FROM churches WHERE id = $1', [churchId]);
  const isCurator = !!cur.rows[0]?.is_curator;
  const params = [song.ccli_number, song.title, song.author, song.first_line, song.default_key, song.category ?? null, churchId];
  if (isCurator) {
    await db.query(`
      INSERT INTO ccli_lookup (ccli_number, title, author, first_line, default_key, category, source_church_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (ccli_number) DO UPDATE SET
        title = EXCLUDED.title,
        author = EXCLUDED.author,
        first_line = EXCLUDED.first_line,
        default_key = EXCLUDED.default_key,
        category = COALESCE(EXCLUDED.category, ccli_lookup.category),
        source_church_id = EXCLUDED.source_church_id,
        confirmed_count = ccli_lookup.confirmed_count + 1,
        updated_at = NOW()
    `, params);
  } else {
    await db.query(`
      INSERT INTO ccli_lookup (ccli_number, title, author, first_line, default_key, category, source_church_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (ccli_number) DO UPDATE SET
        confirmed_count = ccli_lookup.confirmed_count + 1,
        updated_at = NOW()
    `, params);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /songs/tags/all — global tags (master-managed) + this church's own tags.
// `scope` is 'global' (church_id IS NULL) or 'church' (this church's own).
router.get('/tags/all', requireAuth, requireMembership, async (req, res, next) => {
  try {
    const { churchId } = req;
    const result = await pool.query(
      `SELECT id, name,
              CASE WHEN church_id IS NULL THEN 'global' ELSE 'church' END AS scope
       FROM tags
       WHERE church_id IS NULL OR church_id = $1
       ORDER BY (church_id IS NOT NULL), name ASC`,
      [churchId]
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// POST /songs/tags — master only, create a global tag
router.post('/tags', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    if (req.churchId !== process.env.MASTER_CHURCH_ID) {
      return res.status(403).json({ error: 'Only the master library can manage global tags' });
    }
    const { name } = req.body;
    const trimmed = name?.trim();
    if (!trimmed) return res.status(400).json({ error: 'Tag name is required' });
    const result = await pool.query(
      `INSERT INTO tags (church_id, name) VALUES (NULL, $1) RETURNING id, name`,
      [trimmed]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Tag already exists' });
    next(err);
  }
});

// DELETE /songs/tags/:id — master only, delete a global tag
router.delete('/tags/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    if (req.churchId !== process.env.MASTER_CHURCH_ID) {
      return res.status(403).json({ error: 'Only the master library can manage global tags' });
    }
        await pool.query(`DELETE FROM tags WHERE id = $1 AND church_id IS NULL`, [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// POST /songs/tags/church — a church creates its own local tag.
// Gated by can_manage_songs (admins auto-pass via requirePermission).
// Normalises the name and dedups case-insensitively against BOTH global tags and
// this church's own tags, reusing the existing tag instead of creating a variant.
router.post('/tags/church', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  const { churchId } = req;
  const name = (req.body.name || '')
    .replace(/[‘’]/g, "'")   // curly single quotes/apostrophes → straight
    .replace(/[“”]/g, '"')   // curly double quotes → straight
    .replace(/\s+/g, ' ')              // collapse internal whitespace
    .trim();
  if (!name) return res.status(400).json({ error: 'Tag name is required' });
  if (name.length > 40) return res.status(400).json({ error: 'Tag name is too long (max 40 characters)' });

  try {
    // Reuse an existing global or own-church tag if one matches (case-insensitive).
    // Prefer a global match over a church one when both somehow exist.
    const existing = await pool.query(
      `SELECT id, name,
              CASE WHEN church_id IS NULL THEN 'global' ELSE 'church' END AS scope
       FROM tags
       WHERE (church_id IS NULL OR church_id = $1)
         AND lower(name) = lower($2)
       ORDER BY (church_id IS NOT NULL)
       LIMIT 1`,
      [churchId, name]
    );
    if (existing.rows.length) return res.json(existing.rows[0]);

    const result = await pool.query(
      `INSERT INTO tags (church_id, name) VALUES ($1, $2) RETURNING id, name, 'church' AS scope`,
      [churchId, name]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      // Lost a race to a concurrent insert — return the winning row.
      const row = await pool.query(
        `SELECT id, name, 'church' AS scope FROM tags WHERE church_id = $1 AND lower(name) = lower($2) LIMIT 1`,
        [churchId, name]
      );
      if (row.rows.length) return res.json(row.rows[0]);
      return res.status(409).json({ error: 'Tag already exists' });
    }
    next(err);
  }
});

// DELETE /songs/tags/church/:id — a church deletes one of its OWN tags.
// Gated by can_manage_songs. The `church_id = $2` clause makes it impossible to
// delete a global tag or another church's tag. song_tags rows cascade-delete, so
// the tag is removed from any songs in this church that used it.
router.delete('/tags/church/:id', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const { churchId } = req;
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!UUID_RE.test(req.params.id)) {
      return res.status(404).json({ error: 'Tag not found' });
    }
    const result = await pool.query(
      `DELETE FROM tags WHERE id = $1 AND church_id = $2 RETURNING id`,
      [req.params.id, churchId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Tag not found, or not one your church can delete' });
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// GET /songs/tags/usage — global + church tags with THIS church's song count for each.
// Used by the Settings tags block so a church can view (and delete) its own tags.
router.get('/tags/usage', requireAuth, requireMembership, async (req, res, next) => {
  try {
    const { churchId } = req;
    const result = await pool.query(
      `SELECT t.id, t.name,
              CASE WHEN t.church_id IS NULL THEN 'global' ELSE 'church' END AS scope,
              COUNT(DISTINCT s.id)::int AS count
       FROM tags t
       LEFT JOIN song_tags st ON st.tag_id = t.id
       LEFT JOIN songs s ON s.id = st.song_id AND s.church_id = $1
       WHERE t.church_id IS NULL OR t.church_id = $1
       GROUP BY t.id
       ORDER BY (t.church_id IS NOT NULL), t.name ASC`,
      [churchId]
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// GET /songs/categories/all — global categories (master-managed) + this church's own.
// `scope` is 'global' (church_id IS NULL) or 'church' (this church's own).
router.get('/categories/all', requireAuth, requireMembership, async (req, res, next) => {
  try {
    const { churchId } = req;
    const result = await pool.query(
      `SELECT id, value, label,
              CASE WHEN church_id IS NULL THEN 'global' ELSE 'church' END AS scope
       FROM categories
       WHERE church_id IS NULL OR church_id = $1
      ORDER BY (church_id IS NOT NULL), label ASC`,
      [churchId]
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// POST /songs/categories/church — a church creates its own category.
// Gated by can_manage_songs. `value` (stored on songs) is the lowercased label, so
// UNIQUE(church_id, value) enforces case-insensitive uniqueness. Dedups against
// global + own categories, reusing a match instead of creating a variant.
router.post('/categories/church', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  const { churchId } = req;
  const label = (req.body.label || '')
    .replace(/[‘’]/g, "'")   // curly single quotes/apostrophes → straight
    .replace(/[“”]/g, '"')   // curly double quotes → straight
    .replace(/\s+/g, ' ')              // collapse internal whitespace
    .trim();
  if (!label) return res.status(400).json({ error: 'Category name is required' });
  if (label.length > 40) return res.status(400).json({ error: 'Category name is too long (max 40 characters)' });
  const value = label.toLowerCase();

  try {
    // Reuse an existing global or own-church category matching by value (case-insensitive).
    const existing = await pool.query(
      `SELECT id, value, label,
              CASE WHEN church_id IS NULL THEN 'global' ELSE 'church' END AS scope
       FROM categories
       WHERE (church_id IS NULL OR church_id = $1) AND value = $2
       ORDER BY (church_id IS NOT NULL)
       LIMIT 1`,
      [churchId, value]
    );
    if (existing.rows.length) return res.json(existing.rows[0]);

    const result = await pool.query(
      `INSERT INTO categories (church_id, value, label) VALUES ($1, $2, $3)
       RETURNING id, value, label, 'church' AS scope`,
      [churchId, value, label]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      // Lost a race to a concurrent insert — return the winning row.
      const row = await pool.query(
        `SELECT id, value, label, 'church' AS scope FROM categories WHERE church_id = $1 AND value = $2 LIMIT 1`,
        [churchId, value]
      );
            if (row.rows.length) return res.json(row.rows[0]);
      return res.status(409).json({ error: 'Category already exists' });
    }
    next(err);
  }
});

// GET /songs/categories/usage — global + church categories with THIS church's song
// count for each. Used by the Settings block so delete can warn how many songs a
// category is on.
router.get('/categories/usage', requireAuth, requireMembership, async (req, res, next) => {
  try {
    const { churchId } = req;
    const result = await pool.query(
      `SELECT c.id, c.value, c.label,
              CASE WHEN c.church_id IS NULL THEN 'global' ELSE 'church' END AS scope,
              COUNT(s.id)::int AS count
       FROM categories c
       LEFT JOIN songs s ON s.category = c.value AND s.church_id = $1
       WHERE c.church_id IS NULL OR c.church_id = $1
       GROUP BY c.id
       ORDER BY (c.church_id IS NOT NULL), c.label ASC`,
      [churchId]
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// DELETE /songs/categories/church/:id — delete a church's OWN category.
// Gated by can_manage_songs. `church_id = $2` makes it impossible to delete a global
// or another church's category. Songs using it are uncategorised (category → NULL),
// since there is no FK cascade on the text value.
router.delete('/categories/church/:id', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  const { churchId } = req;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(req.params.id)) {
    return res.status(404).json({ error: 'Category not found' });
  }
  // Connect inside a try: a database outage must reach next(err) (→ 500), not escape as an
  // unhandled rejection that leaves the request hanging.
  let client;
  try { client = await pool.connect(); } catch (err) { return next(err); }
  try {
    await client.query('BEGIN');
    const cat = await client.query(
      `SELECT value FROM categories WHERE id = $1 AND church_id = $2`,
      [req.params.id, churchId]
    );
    if (cat.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Category not found, or not one your church can delete' });
    }
    const { value } = cat.rows[0];
    const upd = await client.query(
      `UPDATE songs SET category = NULL WHERE church_id = $1 AND category = $2`,
      [churchId, value]
    );
    await client.query(`DELETE FROM categories WHERE id = $1 AND church_id = $2`, [req.params.id, churchId]);
    await client.query('COMMIT');
    res.json({ ok: true, uncategorised: upd.rowCount });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

// GET /songs/coming-up — dashboard "Coming up in plans": the next few songs in upcoming plans,
// in service order (soonest plan first, then running order). Drafts follow the same rule as the
// Plans list (admins / "Add & edit plans" only). Also returns has_sample so the dashboard's
// sample-content notice doesn't need to load the whole library. plan_key = the key the song is set
// in for its next plan (the item's key_override, else the song's default key). Must sit above GET /:id.
router.get('/coming-up', requireAuth, requireMembership, async (req, res, next) => {
  try {
    const { churchId } = req;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 4, 1), 20);
    const canSeeDrafts = req.membership.role === 'admin' || !!req.membership.can_add_plans;

    const songs = await pool.query(
      `WITH upcoming AS (
         SELECT DISTINCT ON (pi.song_id)
                pi.song_id, p.plan_date AS next_planned, p.plan_sort_order, p.plan_start_time, pi.position,
                NULLIF(TRIM(pi.key_override), '') AS key_override
           FROM plan_items pi
           JOIN plans p ON p.id = pi.plan_id
          WHERE p.church_id = $1
            AND pi.song_id IS NOT NULL
            AND p.plan_date >= CURRENT_DATE
            ${canSeeDrafts ? '' : "AND p.status = 'published'"}
          ORDER BY pi.song_id, p.plan_date, p.plan_sort_order, p.plan_start_time NULLS LAST, pi.position
       )
       SELECT s.id, s.title, s.first_line, s.default_key, s.category, s.is_sample,
              u.next_planned,
              COALESCE(u.key_override, s.default_key) AS plan_key,
              (SELECT MAX(p2.plan_date)
                 FROM plan_items pi2
                 JOIN plans p2 ON p2.id = pi2.plan_id
                WHERE pi2.song_id = s.id AND p2.church_id = $1 AND p2.plan_date < CURRENT_DATE) AS last_sung
         FROM upcoming u
         JOIN songs s ON s.id = u.song_id AND s.church_id = $1
        ORDER BY u.next_planned, u.plan_sort_order, u.plan_start_time NULLS LAST, u.position
        LIMIT $2`,
      [churchId, limit]
    );

    const sample = await pool.query(
      'SELECT EXISTS (SELECT 1 FROM songs WHERE church_id = $1 AND is_sample) AS has_sample',
      [churchId]
    );

    res.json({ songs: songs.rows, has_sample: sample.rows[0].has_sample });
  } catch (err) {
    next(err);
  }
});

// GET /songs — list church songs
router.get('/', requireAuth, requireMembership, async (req, res, next) => {
  try {
    const { churchId } = req;
    const { category, search } = req.query;
    // tags param accepts comma-separated tag UUIDs: ?tags=<uuid>,<uuid>
    // Keep only well-formed UUIDs so a malformed param can't cause a Postgres
    // uuid-cast error, and so filtering actually works (tag ids are UUIDs, not ints).
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const tagIds = req.query.tags
      ? req.query.tags.split(',').map(s => s.trim()).filter(s => UUID_RE.test(s))
      : [];

    let query = `
      SELECT s.*,
        COALESCE(JSON_AGG(DISTINCT jsonb_build_object('id', t.id, 'name', t.name)) FILTER (WHERE t.id IS NOT NULL), '[]') AS tags,
        COUNT(DISTINCT ss.id) FILTER (WHERE srv.plan_date <= NOW()) AS times_sung,
        COUNT(DISTINCT ss.id) FILTER (WHERE srv.plan_date > NOW()) AS times_planned,
        MAX(srv.plan_date) FILTER (WHERE srv.plan_date <= NOW()) AS last_sung,
        MIN(srv.plan_date) FILTER (WHERE srv.plan_date > NOW()) AS next_planned,
        (SELECT COUNT(*)::int FROM song_arrangements sa WHERE sa.song_id = s.id) AS arrangement_count,
        -- Enough for the plan pickers' arrangement dropdown (see claude/song-arrangements.md).
        (SELECT COALESCE(JSON_AGG(jsonb_build_object('id', sa.id, 'name', sa.name, 'default_key', sa.default_key,
                  'suggested_structure', sa.suggested_structure) ORDER BY sa.position, sa.created_at), '[]')
           FROM song_arrangements sa WHERE sa.song_id = s.id) AS arrangements
        /*MATCHED_ON*/
      FROM songs s
      LEFT JOIN song_tags st ON st.song_id = s.id
      LEFT JOIN tags t ON t.id = st.tag_id
      LEFT JOIN plan_items ss ON ss.song_id = s.id
      LEFT JOIN plans srv ON srv.id = ss.plan_id AND srv.church_id = $1
      WHERE s.church_id = $1
    `;
    const params = [churchId];
    let idx = 2;
    // On a text search, this SELECT fragment reports WHY each song matched
    // (tag / title / lyric / other) so the UI can badge the reason. Empty otherwise.
    let matchedOnSql = '';

    if (category) {
      query += ` AND s.category = $${idx++}`;
      params.push(category);
    }
    if (search && search.trim()) {
      // Full-text search across song fields and tags, matching the START of each
      // word as typed ("joy" finds joyful; "joyful" does not find joy) — see
      // utils/search.js. Vectors use the 'simple' config (no stemming).
      // Falls back to ILIKE on title for very short strings (1-2 chars).
      const trimmed = search.trim();
      if (trimmed.length <= 2) {
        query += ` AND s.title ILIKE $${idx}`;
        params.push(`${trimmed}%`);
        idx++;
      } else {
        query += ` AND (s.search_vector @@ to_tsquery('simple', $${idx}) OR s.tag_search_vector @@ to_tsquery('simple', $${idx}) OR s.title ILIKE $${idx + 1})`;
        matchedOnSql = `, ARRAY_REMOVE(ARRAY[
          CASE WHEN s.tag_search_vector @@ to_tsquery('simple', $${idx}) THEN 'tag' END,
          CASE WHEN to_tsvector('simple', coalesce(s.title,'')) @@ to_tsquery('simple', $${idx}) OR s.title ILIKE $${idx + 1} THEN 'title' END,
          CASE WHEN to_tsvector('simple', coalesce(s.lyrics,'')) @@ to_tsquery('simple', $${idx}) THEN 'lyric' END,
          CASE WHEN to_tsvector('simple', coalesce(s.author,'') || ' ' || coalesce(s.first_line,'') || ' ' || coalesce(s.notes,'') || ' ' || coalesce(s.bible_references,'')) @@ to_tsquery('simple', $${idx}) THEN 'other' END
        ], NULL) AS matched_on`;
        params.push(toPrefixQuery(trimmed), `%${trimmed}%`);
        idx += 2;
      }
    }
    if (tagIds.length > 0) {
      // Each selected tag must be present — AND logic (song must have ALL chosen tags).
      // Swap to ANY/array overlap for OR logic when building the tag filter UI.
      for (const tagId of tagIds) {
        query += ` AND EXISTS (SELECT 1 FROM song_tags WHERE song_id = s.id AND tag_id = $${idx++})`;
        params.push(tagId);
      }
    }

    if (req.query.include_retired !== 'true') {
      query += ` AND (s.retired = FALSE OR s.retired IS NULL)`;
    }
    if (req.query.draft_only === 'true') {
      query += ` AND s.is_draft = TRUE`;
    }

    const sort = req.query.sort || 'title';
    const orderClause = {
      title:      's.title ASC',
      most_sung:  'times_sung DESC, s.title ASC',
      least_sung: 'times_sung ASC, s.title ASC',
      recent:     'last_sung DESC NULLS LAST, s.title ASC',
      oldest:     'last_sung ASC NULLS LAST, s.title ASC',
    }[sort] || 's.title ASC';

    if (search && search.trim().length > 2) {
      const trimmed = search.trim();
      // $idx = exact title, $idx+1 = partial title, $idx+2 = tsquery for ranking
      params.push(trimmed, `%${trimmed}%`, toPrefixQuery(trimmed));
      query += `
        GROUP BY s.id
        ORDER BY
          (CASE
             WHEN s.title ILIKE $${idx} THEN 3
             WHEN s.tag_search_vector @@ to_tsquery('simple', $${idx + 2}) THEN 2
             WHEN s.title ILIKE $${idx + 1} THEN 1
             ELSE 0
           END) DESC,
          ts_rank(s.search_vector, to_tsquery('simple', $${idx + 2})) DESC,
          s.title ASC`;
      idx += 3;
    } else {
      query += ` GROUP BY s.id ORDER BY ${orderClause}`;
    }

    query = query.replace('/*MATCHED_ON*/', matchedOnSql);
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// GET /songs/:id — single song with files
// ---- Tempo & time page (/songs/tempo) — added 2026-11-21 for the iPad metronome ----
// The same list as the Time Signature dropdowns on the new song + edit song pages and ArrangementModal.tsx (keep all four in step: a value the edit page can't show
// would be wiped the next time that song is saved there).
const TIME_SIGNATURES = ['4/4', '3/4', '6/8', '9/8', '12/8', '2/4', '2/2', '3/2', '5/4', '7/8'];

// GET /songs/tempo-check — every non-retired song (its main arrangement) and every other arrangement, with tempo +
// time signature, plus a suggestion from the curated Song Stack Library (same CCLI number) where it has one.
// Song managers only. Must sit above GET /:id.
router.get('/tempo-check', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT s.id AS song_id, NULL::uuid AS arrangement_id, s.title, s.author,
              NULLIF(s.ccli_number::text, '') AS ccli_number,
              COALESCE(s.main_arrangement_name, 'Standard') AS version,
              EXISTS (SELECT 1 FROM song_arrangements a WHERE a.song_id = s.id) AS has_arrangements,
              s.tempo, NULLIF(TRIM(s.time_signature), '') AS time_signature,
              sug.tempo AS suggested_tempo, sug.time_signature AS suggested_time_signature
         FROM songs s
         LEFT JOIN LATERAL (
           SELECT m.tempo, NULLIF(TRIM(m.time_signature), '') AS time_signature
             FROM songs m
             JOIN churches mc ON mc.id = m.church_id AND mc.is_curator = TRUE
            WHERE m.church_id <> s.church_id
              AND NULLIF(s.ccli_number::text, '') IS NOT NULL
              AND m.ccli_number = s.ccli_number
              AND (m.tempo > 0 OR NULLIF(TRIM(m.time_signature), '') IS NOT NULL)
            ORDER BY m.updated_at DESC NULLS LAST
            LIMIT 1
         ) sug ON TRUE
        WHERE s.church_id = $1 AND s.retired IS NOT TRUE
       UNION ALL
       SELECT s.id, sa.id, s.title, s.author, NULLIF(s.ccli_number::text, ''), sa.name, TRUE,
              sa.tempo, NULLIF(TRIM(sa.time_signature), ''),
              NULL::int, NULL::text
         FROM song_arrangements sa
         JOIN songs s ON s.id = sa.song_id
        WHERE s.church_id = $1 AND s.retired IS NOT TRUE
        ORDER BY title, song_id, arrangement_id NULLS FIRST, version`,
      [req.churchId]
    );
    res.json({ rows, time_signatures: TIME_SIGNATURES });
  } catch (err) {
    next(err);
  }
});

// PATCH /songs/:id/tempo { tempo?, time_signature? } — the song's main arrangement only; other arrangements use
// PUT /songs/:id/arrangements/:arrangementId. Only touches these two columns ('' / null clears).
router.patch('/:id/tempo', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Song not found' });
    const body = req.body || {};
    const sets = [];
    const vals = [];
    if ('tempo' in body) {
      const t = cleanTempo(body.tempo);
      if (t.error) return res.status(400).json({ error: t.error });
      vals.push(t.value); sets.push(`tempo = $${vals.length}`);
    }
    if ('time_signature' in body) {
      const v = body.time_signature == null ? '' : String(body.time_signature).trim();
      if (v !== '' && !TIME_SIGNATURES.includes(v)) return res.status(400).json({ error: 'Unknown time signature.' });
      vals.push(v || null); sets.push(`time_signature = $${vals.length}`);
    }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });
    vals.push(req.params.id, req.churchId);
    const r = await pool.query(
      `UPDATE songs SET ${sets.join(', ')} WHERE id = $${vals.length - 1} AND church_id = $${vals.length}
       RETURNING id, tempo, time_signature`,
      vals
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Song not found' });
    res.json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireAuth, requireMembership, async (req, res, next) => {
  try {
    const { churchId } = req;
    const song = await pool.query(
      `SELECT s.*,
        COALESCE(JSON_AGG(DISTINCT jsonb_build_object('id', t.id, 'name', t.name)) FILTER (WHERE t.id IS NOT NULL), '[]') AS tags
       FROM songs s
       LEFT JOIN song_tags st ON st.song_id = s.id
       LEFT JOIN tags t ON t.id = st.tag_id
       WHERE s.id = $1 AND s.church_id = $2
       GROUP BY s.id`,
      [req.params.id, churchId]
    );
    if (song.rows.length === 0) return res.status(404).json({ error: 'Song not found' });

    const allFiles = await pool.query(
      `SELECT sf.*, COALESCE(NULLIF(u.name, ''), u.email) AS uploaded_by_name
         FROM song_files sf
         LEFT JOIN users u ON u.id = sf.uploaded_by
        WHERE sf.song_id = $1
        ORDER BY sf.key_of, sf.file_type, sf.uploaded_at`,
      [req.params.id]
    );
    // Rehearsal recordings (audio) go in their own `recordings` list, never in `files`:
    // iPad build 4 treats every file as sheet music. See claude/rehearsal-recordings.md.
    const files = { rows: allFiles.rows.filter(f => f.file_type !== 'audio') };
    const recordings = allFiles.rows.filter(f => f.file_type === 'audio');

    const videos = await pool.query(
      'SELECT * FROM song_videos WHERE song_id = $1 ORDER BY sort_order',
      [req.params.id]
    );

    // Arrangements (versions). The song itself is the main one; see claude/song-arrangements.md.
    const arrangements = await pool.query(
      `SELECT sa.*, (SELECT COUNT(*)::int FROM plan_items pi WHERE pi.arrangement_id = sa.id) AS plan_count
         FROM song_arrangements sa WHERE sa.song_id = $1 ORDER BY sa.position, sa.created_at`,
      [req.params.id]
    );

    // Hooks (short notated riffs: intro, link, outro…) — without their pictures, which only the app needs.
    const hooks = await pool.query(
      'SELECT id, arrangement_id, name, abc, position FROM song_hooks WHERE song_id = $1 ORDER BY position, created_at',
      [req.params.id]
    );

    // Usage stats
    const usage = await pool.query(
      `SELECT
        COUNT(*) FILTER (WHERE srv.plan_date < CURRENT_DATE) AS times_sung,
        COUNT(*) FILTER (WHERE srv.plan_date >= CURRENT_DATE) AS times_planned,
        MAX(srv.plan_date) FILTER (WHERE srv.plan_date < CURRENT_DATE) AS last_sung,
        MIN(srv.plan_date) FILTER (WHERE srv.plan_date >= CURRENT_DATE) AS next_planned
       FROM plan_items si
       JOIN plans srv ON srv.id = si.plan_id
       WHERE si.song_id = $1 AND srv.church_id = $2`,
      [req.params.id, churchId]
    );

    // Recent plans
    const recentPlans = await pool.query(
      `SELECT srv.id, srv.plan_date, srv.plan_time, srv.plan_start_time, srv.extra_times, si.key_override
       FROM plan_items si
       JOIN plans srv ON srv.id = si.plan_id
       WHERE si.song_id = $1 AND srv.church_id = $2 AND srv.plan_date <= NOW()
       ORDER BY srv.plan_date DESC LIMIT 10`,
      [req.params.id, churchId]
    );

    res.json({
      ...song.rows[0],
      files: files.rows,
      recordings: recordings,
      videos: videos.rows,
      arrangements: arrangements.rows,
      hooks: hooks.rows,
      usage: usage.rows[0],
      recent_plans: recentPlans.rows,
    });
  } catch (err) {
    next(err);
  }
});

// POST /songs — create song (admin or can_manage_songs)
router.post('/', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  let client;
  try {
    const { churchId } = req;
    if (!(typeof req.body.title === 'string' && req.body.title.trim())) {
      return res.status(400).json({ error: 'Title is required' });
    }
    for (const f of SONG_URL_FIELDS) {
      const v = cleanHttpUrl(req.body[f]);
      if (v === undefined) return res.status(400).json({ error: BAD_URL_MESSAGE });
      req.body[f] = v;
    }

    // Free tier gate — max 5 songs (free_access churches are exempt)
    if (await songLimitReached(pool, churchId)) {
      return res.status(403).json({ error: SONG_LIMIT_MESSAGE, code: 'song_limit' });
    }

    const { title, author, default_key: rawDefaultKey, category, first_line, lyrics, ccli_number, notes, bible_references, suggested_structure, ccli_url, share_all_data, copyright_info, copyright_link, in_discover, discover_description, tags, time_signature, tempo, default_duration, in_library } = req.body;
    const default_key = normaliseKey(rawDefaultKey);

    const isMasterLibrary = churchId === process.env.MASTER_CHURCH_ID;
    const discoverEnabled = isMasterLibrary && (in_discover ?? false);
    const shareEnabled = isMasterLibrary && (share_all_data ?? false);
    const libraryEnabled = isMasterLibrary && (in_library ?? false);

    // Song, tags and the CCLI lookup in one transaction — a failure can't leave a
    // song saved without its tags.
    client = await pool.connect();
    await client.query('BEGIN');

    const song = await client.query(
      `INSERT INTO songs (church_id, title, author, default_key, category, first_line, lyrics, ccli_number, notes, bible_references, suggested_structure, ccli_url, share_all_data, copyright_info, copyright_link, in_discover, discover_description, time_signature, tempo, default_duration, in_library)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
      [churchId, title.trim(), author, default_key, category, first_line, lyrics, ccli_number, notes, bible_references, suggested_structure, ccli_url, shareEnabled, copyright_info ?? null, copyright_link ?? null, discoverEnabled, discover_description ?? null, time_signature ?? null, tempo ? parseInt(tempo) : null, default_duration ? parseInt(default_duration) : null, libraryEnabled]
    );

    // Handle tags — insert only tags that exist and are global or this church's own.
    // Filtering here means one stale/foreign tag id can't FK-error the whole save,
    // and enforces that a church can only attach global or its own tags.
    if (Array.isArray(tags) && tags.length > 0) {
      const { rows: validTags } = await client.query(
        `SELECT id FROM tags
         WHERE id::text = ANY($1::text[]) AND (church_id IS NULL OR church_id = $2)`,
        [tags.map(String), churchId]
      );
      for (const { id: tagId } of validTags) {
        await client.query(
          'INSERT INTO song_tags (song_id, tag_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
          [song.rows[0].id, tagId, req.user.id]
        );
      }
    }

    await upsertCcliLookup(client, churchId, { ccli_number, title: title.trim(), author, first_line, default_key, category });

    await client.query('COMMIT');
    res.status(201).json(song.rows[0]);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    if (client) client.release();
  }
});

router.patch('/:id/discover', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const churchId = req.churchId;
    if (churchId !== process.env.MASTER_CHURCH_ID) {
      return res.status(403).json({ error: 'Only the master library can change discover visibility' });
    }
    const { in_discover } = req.body;
    const result = await pool.query(
      'UPDATE songs SET in_discover = $1 WHERE id = $2 AND church_id = $3 RETURNING id, in_discover',
      [!!in_discover, req.params.id, churchId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Song not found' });
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// PATCH /songs/:id/retire — toggle retired flag (admin or can_manage_songs)
router.patch('/:id/retire', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const { churchId } = req;
    const retired = req.body?.retired;
    // Must be a real true/false: anything else (missing, "yes") used to reach Postgres.
    if (typeof retired !== 'boolean') return res.status(400).json({ error: 'retired must be true or false' });
    const result = await pool.query(
      `UPDATE songs SET retired = $1, updated_at = NOW() WHERE id = $2 AND church_id = $3 RETURNING *`,
      [retired, req.params.id, churchId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Song not found' });
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// PUT /songs/:id — update song (admin or can_manage_songs)
//
// Only the fields PRESENT in the request body are changed. It used to overwrite
// every column, so any field the edit form doesn't send (default_duration,
// ccli_url) was wiped on every save, and tags were deleted even when
// none were sent. To clear a field, send it as '' / null.
// Song row, tags and the CCLI lookup are written in one transaction.
const SONG_TEXT_FIELDS = ['title', 'author', 'default_key', 'category', 'first_line', 'lyrics', 'ccli_number',
  'notes', 'bible_references', 'suggested_structure', 'ccli_url', 'copyright_info',
  'copyright_link', 'discover_description', 'time_signature'];
const SONG_INT_FIELDS = ['tempo', 'default_duration'];

router.put('/:id', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  const { churchId } = req;
  const body = req.body || {};
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Song not found' });
  if ('title' in body && !(typeof body.title === 'string' && body.title.trim())) {
    return res.status(400).json({ error: 'Title is required' });
  }
  for (const f of SONG_URL_FIELDS) {
    if (!(f in body)) continue;
    const v = cleanHttpUrl(body[f]);
    if (v === undefined) return res.status(400).json({ error: BAD_URL_MESSAGE });
    body[f] = v;
  }
  if ('default_key' in body) body.default_key = normaliseKey(body.default_key);

  const sets = [];
  const params = [];
  const set = (col, val) => { params.push(val); sets.push(`${col}=$${params.length}`); };

  for (const f of SONG_TEXT_FIELDS) {
    if (f in body) set(f, body[f] === '' || body[f] === undefined ? null : body[f]);
  }
  // title can't be NULL — keep the trimmed value rather than the '' → null rule above
  if ('title' in body) params[sets.findIndex(x => x.startsWith('title='))] = body.title.trim();
  for (const f of SONG_INT_FIELDS) {
    if (f in body) {
      const n = parseInt(body[f], 10);
      set(f, Number.isFinite(n) ? n : null);
    }
  }

  // Master-library flags: only the master church can turn them on; for every other
  // church they are always false (as before).
  const isMasterLibrary = churchId === process.env.MASTER_CHURCH_ID;
  if (isMasterLibrary) {
    if ('share_all_data' in body) {
      const share = !!body.share_all_data;
      set('share_all_data', share);
      set('is_template', share);
      set('template_status', share ? 'approved' : 'pending');
    }
    if ('in_discover' in body) set('in_discover', !!body.in_discover);
    if ('in_library' in body) set('in_library', !!body.in_library);
    if ('is_draft' in body) set('is_draft', !!body.is_draft);
  } else {
    set('share_all_data', false);
    set('is_template', false);
    set('template_status', 'pending');
    set('in_discover', false);
    set('in_library', false);
    set('is_draft', false);
  }

  // Connect inside a try: a database outage must reach next(err) (→ 500), not escape as an
  // unhandled rejection that leaves the request hanging.
  let client;
  try { client = await pool.connect(); } catch (err) { return next(err); }
  try {
    await client.query('BEGIN');
    params.push(req.params.id, churchId);
    const song = await client.query(
      `UPDATE songs SET ${sets.join(', ')} WHERE id=$${params.length - 1} AND church_id=$${params.length} RETURNING *`,
      params
    );
    if (song.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Song not found' });
    }
    const saved = song.rows[0];

    // Sync tags only when the caller sent a tags array. Insert only tags that
    // exist and are global or this church's own (a stale/foreign id is skipped).
    // Only removes/adds what CHANGED, so tags left alone keep their added_by/added_at
    // (who tagged it — shown on /library-tagging). Used to delete and re-add them all.
    if (Array.isArray(body.tags)) {
      let keepIds = [];
      if (body.tags.length > 0) {
        const { rows: validTags } = await client.query(
          `SELECT id::text AS id FROM tags
           WHERE id::text = ANY($1::text[]) AND (church_id IS NULL OR church_id = $2)`,
          [body.tags.map(String), churchId]
        );
        keepIds = validTags.map(r => r.id);
      }
      await client.query(
        'DELETE FROM song_tags WHERE song_id = $1 AND NOT (tag_id::text = ANY($2::text[]))',
        [saved.id, keepIds]
      );
      for (const tagId of keepIds) {
        await client.query(
          'INSERT INTO song_tags (song_id, tag_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
          [saved.id, tagId, req.user.id]
        );
      }
    }

    await upsertCcliLookup(client, churchId, saved);

    await client.query('COMMIT');
    res.json(saved);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

// DELETE /songs/:id (admin or can_manage_songs)
// A song used in any plan can't be deleted (plan_items.song_id has no ON DELETE
// rule, so Postgres refuses) — say so plainly and point to Retire, instead of a
// 500 that left the confirm dialog stuck open. Files are removed from R2 after
// the row is gone (they used to be left behind).
router.delete('/:id', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Song not found' });
    const song = await pool.query('SELECT id FROM songs WHERE id = $1 AND church_id = $2', [req.params.id, req.churchId]);
    if (song.rows.length === 0) return res.status(404).json({ error: 'Song not found' });

    const used = await pool.query('SELECT COUNT(DISTINCT plan_id)::int AS n FROM plan_items WHERE song_id = $1', [req.params.id]);
    const n = used.rows[0].n;
    if (n > 0) {
      return res.status(409).json({
        code: 'song_in_use',
        error: `This song is in ${n} plan${n === 1 ? '' : 's'}, so it can't be deleted. Use Retire song to hide it from your library instead.`,
      });
    }

    const files = await pool.query('SELECT r2_key, edited_r2_key FROM song_files WHERE song_id = $1', [req.params.id]);
    const keys = files.rows.flatMap(r => [r.r2_key, r.edited_r2_key]).filter(Boolean);

    await pool.query('DELETE FROM songs WHERE id = $1 AND church_id = $2', [req.params.id, req.churchId]);

    // Best effort — the song is already gone.
    const { r2, BUCKET } = require('./uploads');
    const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
    Promise.allSettled(keys.map(Key => r2.send(new DeleteObjectCommand({ Bucket: BUCKET, Key }))))
      .then(rs => {
        const failed = rs.filter(r => r.status === 'rejected').length;
        if (failed) console.warn(`[songs] ${failed}/${keys.length} R2 deletes failed for song ${req.params.id}`);
      });

    res.json({ success: true });
  } catch (err) {
    if (err.code === '23503') {
      return res.status(409).json({ code: 'song_in_use', error: "This song is still used elsewhere, so it can't be deleted. Use Retire song instead." });
    }
    next(err);
  }
});

// The video/link routes key on song_id alone, so check the song is this church's
// first — otherwise a song manager in one church could edit another church's links.
async function songInChurch(songId, churchId) {
  if (!UUID_RE.test(songId || '')) return false;
  const r = await pool.query('SELECT 1 FROM songs WHERE id = $1 AND church_id = $2', [songId, churchId]);
  return r.rows.length > 0;
}

// POST /songs/:id/videos
router.post('/:id/videos', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const { label, sort_order, link_type } = req.body;
    const url = cleanHttpUrl(req.body.url);
    if (url === undefined) return res.status(400).json({ error: BAD_URL_MESSAGE });
    if (!url) return res.status(400).json({ error: 'url is required' });
    if (!(await songInChurch(req.params.id, req.churchId))) return res.status(404).json({ error: 'Song not found' });

    // Links belong to one arrangement, like files (NULL = the song's main one). See claude/song-arrangements.md.
    let arrangementId = req.body.arrangement_id || null;
    if (arrangementId) {
      const ok = UUID_RE.test(arrangementId) &&
        (await pool.query('SELECT 1 FROM song_arrangements WHERE id = $1 AND song_id = $2', [arrangementId, req.params.id])).rows.length > 0;
      if (!ok) return res.status(400).json({ error: 'Arrangement not found' });
    }

    const result = await pool.query(
      `INSERT INTO song_videos (song_id, url, label, sort_order, link_type, arrangement_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [req.params.id, url, label || null, sort_order || 0, link_type || 'youtube', arrangementId]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// PUT /songs/:id/videos/:videoId
router.put('/:id/videos/:videoId', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const { label, link_type } = req.body;
    const url = cleanHttpUrl(req.body.url);
    if (url === undefined) return res.status(400).json({ error: BAD_URL_MESSAGE });
    if (!url) return res.status(400).json({ error: 'url is required' });
    if (!(await songInChurch(req.params.id, req.churchId))) return res.status(404).json({ error: 'Link not found' });

    const result = await pool.query(
      `UPDATE song_videos SET url=$1, label=$2, link_type=$3
       WHERE id=$4 AND song_id=$5 RETURNING *`,
      [url, label || null, link_type || 'youtube', req.params.videoId, req.params.id]
    );

    if (result.rows.length === 0) return res.status(404).json({ error: 'Link not found' });
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// DELETE /songs/:id/videos/:videoId
router.delete('/:id/videos/:videoId', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    if (!(await songInChurch(req.params.id, req.churchId))) return res.status(404).json({ error: 'Link not found' });
    const result = await pool.query(
      `DELETE FROM song_videos WHERE id=$1 AND song_id=$2 RETURNING id`,
      [req.params.videoId, req.params.id]
    );

    if (result.rows.length === 0) return res.status(404).json({ error: 'Link not found' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// ── Arrangements (versions of a song) ─────────────────────────────────────────
// One song, several arrangements: the song's own fields are the main arrangement ("Standard" unless
// songs.main_arrangement_name is set); song_arrangements rows hold only what differs (name, key, tempo,
// time signature, notes, structure). Files point at one via song_files.arrangement_id (NULL = main).
// See claude/song-arrangements.md.
// lyrics: NULL = same as the song's (the usual case). Set only when this arrangement sings different verses of the
// SAME song (same CCLI number) — a song with different words is a separate song. See claude/song-arrangements.md.
const ARR_FIELDS = ['name', 'default_key', 'tempo', 'time_signature', 'notes', 'suggested_structure', 'lyrics'];

function cleanArrangementName(raw) {
  return typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
}

// A name must differ from the main arrangement's and from the song's other arrangements.
async function arrangementNameProblem(songId, name, exceptId) {
  const main = await pool.query('SELECT main_arrangement_name FROM songs WHERE id = $1', [songId]);
  const mainName = (main.rows[0]?.main_arrangement_name || 'Standard').toLowerCase();
  if (name.toLowerCase() === mainName) return `"${name}" is the name of this song's main arrangement — choose another name.`;
  const dup = await pool.query(
    'SELECT 1 FROM song_arrangements WHERE song_id = $1 AND lower(name) = lower($2) AND ($3::uuid IS NULL OR id <> $3)',
    [songId, name, exceptId || null]
  );
  if (dup.rows.length) return `This song already has an arrangement called "${name}".`;
  return null;
}

function cleanTempo(raw) {
  if (raw === null || raw === undefined || raw === '') return { value: null };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 400) return { error: 'Tempo must be a whole number of BPM (1–400).' };
  return { value: n };
}

// POST /songs/:id/arrangements { name } — copies key, tempo, time signature and notes from the song;
// structure starts empty and no files are copied.
router.post('/:id/arrangements', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const songId = req.params.id;
    if (!(await songInChurch(songId, req.churchId))) return res.status(404).json({ error: 'Song not found' });
    const name = cleanArrangementName(req.body.name);
    if (!name) return res.status(400).json({ error: 'Give the arrangement a name, e.g. Contemporary.' });
    const problem = await arrangementNameProblem(songId, name);
    if (problem) return res.status(400).json({ error: problem });

    const result = await pool.query(
      `INSERT INTO song_arrangements (song_id, name, default_key, tempo, time_signature, notes, position)
       SELECT s.id, $2, s.default_key, s.tempo, s.time_signature, s.notes,
              COALESCE((SELECT MAX(position) + 1 FROM song_arrangements WHERE song_id = s.id), 1)
         FROM songs s WHERE s.id = $1
       RETURNING *`,
      [songId, name]
    );
    res.status(201).json({ ...result.rows[0], plan_count: 0 });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'This song already has an arrangement with that name.' });
    next(err);
  }
});

// PUT /songs/:id/arrangements/:arrangementId — updates only the fields sent.
router.put('/:id/arrangements/:arrangementId', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const { id: songId, arrangementId } = req.params;
    if (!(await songInChurch(songId, req.churchId))) return res.status(404).json({ error: 'Arrangement not found' });

    const sets = [];
    const vals = [];
    for (const field of ARR_FIELDS) {
      if (!(field in req.body)) continue;
      let v = req.body[field];
      if (field === 'name') {
        v = cleanArrangementName(v);
        if (!v) return res.status(400).json({ error: 'The arrangement needs a name.' });
        const problem = await arrangementNameProblem(songId, v, arrangementId);
        if (problem) return res.status(400).json({ error: problem });
      } else if (field === 'tempo') {
        const t = cleanTempo(v);
        if (t.error) return res.status(400).json({ error: t.error });
        v = t.value;
      } else if (field === 'default_key') {
        v = normaliseKey(v) || null;
      } else if (field === 'lyrics') {
        // An emptied editor sends '<p></p>' — treat any text-less HTML as "same as the song".
        v = typeof v === 'string' && v.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim() !== '' ? v : null;
      } else {
        v = typeof v === 'string' && v.trim() !== '' ? v : null;
      }
      vals.push(v);
      sets.push(`${field} = $${vals.length}`);
    }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });

    vals.push(arrangementId, songId);
    const result = await pool.query(
      `UPDATE song_arrangements SET ${sets.join(', ')}
        WHERE id = $${vals.length - 1} AND song_id = $${vals.length}
       RETURNING *, (SELECT COUNT(*)::int FROM plan_items pi WHERE pi.arrangement_id = song_arrangements.id) AS plan_count`,
      vals
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Arrangement not found' });
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'This song already has an arrangement with that name.' });
    next(err);
  }
});

// DELETE /songs/:id/arrangements/:arrangementId — refused while any plan uses it.
// Its files fall back to the main arrangement (song_files.arrangement_id ON DELETE SET NULL).
router.delete('/:id/arrangements/:arrangementId', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const { id: songId, arrangementId } = req.params;
    if (!(await songInChurch(songId, req.churchId))) return res.status(404).json({ error: 'Arrangement not found' });
    const used = await pool.query('SELECT COUNT(*)::int AS n FROM plan_items WHERE arrangement_id = $1', [arrangementId]);
    if (used.rows[0].n > 0) {
      const n = used.rows[0].n;
      return res.status(409).json({ error: `This arrangement is used in ${n} plan${n === 1 ? '' : 's'}. Change those plans to another arrangement first.` });
    }
    const result = await pool.query(
      'DELETE FROM song_arrangements WHERE id = $1 AND song_id = $2 RETURNING id',
      [arrangementId, songId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Arrangement not found' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});


// ── Hooks ─────────────────────────────────────────────────────────────────────
// Short melodies for a song arrangement (Intro, Link, Outro… — named freely), each saved as ABC notation text written
// by the web editor (frontend lib/introHook.ts), in table song_hooks. arrangement_id NULL = the song's main arrangement.
// png: a picture of the stave drawn by the website, for the iPad/Mac/iPhone app (which can't draw ABC). Only the plan
// GET with ?hooks=1 (the app) returns it. See the project doc intro-hooks.md.
const HOOK_MAX_LENGTH = 20000;
const HOOK_PNG_MAX_LENGTH = 700000;

function cleanHook(body) {
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
  if (!name) return { error: 'Give the hook a name, e.g. Intro.' };
  const abc = body.abc;
  if (typeof abc !== 'string' || abc.length > HOOK_MAX_LENGTH || !/^X:/m.test(abc)) {
    return { error: "That hook couldn't be saved. Try again from the hook editor." };
  }
  const png = typeof body.png === 'string' && body.png.startsWith('data:image/png;base64,') && body.png.length <= HOOK_PNG_MAX_LENGTH
    ? body.png : null;
  return { name, abc, png };
}

// POST /songs/:id/hooks { arrangement_id, name, abc, png }
router.post('/:id/hooks', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const songId = req.params.id;
    if (!(await songInChurch(songId, req.churchId))) return res.status(404).json({ error: 'Song not found' });
    const h = cleanHook(req.body);
    if (h.error) return res.status(400).json({ error: h.error });
    const arrangementId = req.body.arrangement_id || null;
    if (arrangementId) {
      const ok = UUID_RE.test(arrangementId) &&
        (await pool.query('SELECT 1 FROM song_arrangements WHERE id = $1 AND song_id = $2', [arrangementId, songId])).rows.length > 0;
      if (!ok) return res.status(404).json({ error: 'Arrangement not found' });
    }
    const result = await pool.query(
      `INSERT INTO song_hooks (song_id, arrangement_id, name, abc, png, position)
       VALUES ($1, $2, $3, $4, $5,
               COALESCE((SELECT MAX(position) + 1 FROM song_hooks WHERE song_id = $1 AND arrangement_id IS NOT DISTINCT FROM $2::uuid), 0))
       RETURNING id, arrangement_id, name, abc, position`,
      [songId, arrangementId, h.name, h.abc, h.png]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// PUT /songs/:id/hooks/:hookId { name, abc, png } — the picture is replaced with the notes (or cleared without one).
router.put('/:id/hooks/:hookId', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const { id: songId, hookId } = req.params;
    if (!(await songInChurch(songId, req.churchId)) || !UUID_RE.test(hookId)) return res.status(404).json({ error: 'Hook not found' });
    const h = cleanHook(req.body);
    if (h.error) return res.status(400).json({ error: h.error });
    const result = await pool.query(
      `UPDATE song_hooks SET name = $1, abc = $2, png = $3, updated_at = now() WHERE id = $4 AND song_id = $5
       RETURNING id, arrangement_id, name, abc, position`,
      [h.name, h.abc, h.png, hookId, songId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Hook not found' });
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// DELETE /songs/:id/hooks/:hookId
router.delete('/:id/hooks/:hookId', requireAuth, requirePermission('can_manage_songs'), async (req, res, next) => {
  try {
    const { id: songId, hookId } = req.params;
    if (!(await songInChurch(songId, req.churchId)) || !UUID_RE.test(hookId)) return res.status(404).json({ error: 'Hook not found' });
    const result = await pool.query('DELETE FROM song_hooks WHERE id = $1 AND song_id = $2 RETURNING id', [hookId, songId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Hook not found' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;