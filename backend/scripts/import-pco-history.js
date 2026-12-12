#!/usr/bin/env node
// Bring a church's Planning Center song HISTORY into SongStack as past plans, so SongStack's stats (times sung,
// last sung, sort by recent, CCLI export) include the PCO years. Reads the usage CSV from pco-song-usage-console.js.
// Run AFTER import-pco-api.js has imported the songs into the same church. Project doc: opc-onboarding.md.
//
// Inside Railway (railway ssh, backend), after pco-r2-stage.js fetch:
//   node scripts/import-pco-history.js --csv=/tmp/opc/pco-song-usage.csv --church=<slug> --before=2026-12-13 --dry-run
//   … then without --dry-run.   Undo:  --undo=<log printed at the end> [--dry-run]
// Options:
//   --before=YYYY-MM-DD   only plans dated BEFORE this (default: today). Later plans come from ChurchSuite / SongStack.
//   --types="A,B"         only these PCO service types (default: all in the CSV)
// One plan per PCO plan (date + service type + plan title), titled "<service type>" or "<service type>: <title>",
// status published, with one song item per song (arrangement matched by name, key as the item's key).
// Re-runnable: a plan with the same date and title already in the church is skipped. A song not found in the church
// (by title) is reported and left out of its plan.

require('dotenv').config({ path: '.env.import' });
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { v4: uuidv4 } = require('uuid');
const { Pool } = require('pg');

const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const flag = name => process.argv.includes(`--${name}`);
const home = p => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
const DRY = flag('dry-run');
const CSV = home(arg('csv'));
const CHURCH = arg('church');
const UNDO = home(arg('undo'));
const BEFORE = arg('before') || new Date().toISOString().slice(0, 10);
const TYPES = arg('types') ? arg('types').split(',').map(s => s.trim().toLowerCase()) : null;
const LOG_DIR = arg('logs') || (CSV ? path.join(path.dirname(CSV), 'import-logs') : path.join(process.cwd(), 'import-logs'));

if (!process.env.DATABASE_URL) { console.error('DATABASE_URL missing.'); process.exit(1); }
if (!UNDO && (!CSV || !CHURCH)) { console.error('Give --csv=<usage csv> --church=<slug or uuid> (or --undo=<log>).'); process.exit(1); }
if (!/^\d{4}-\d{2}-\d{2}$/.test(BEFORE)) { console.error('--before must be YYYY-MM-DD'); process.exit(1); }

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
// PCO writes key changes as "C-D": SongStack's item key is the starting key.
const normKey = k => { const s = clean(k).replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, '').split('-')[0]; return s || null; };
// PCO fills an untitled plan with its date ("6 March 2024"); its planners also tagged future plans "– PLANNED".
const DATE_TITLE = /^(\w+day,? )?\d{1,2}(st|nd|rd|th)? [A-Za-z]+,? \d{4}$/;
const planTitle = (type, pt) => { const t = clean(pt).replace(/\s*[–-]\s*PLANNED$/i, ''); return t && !DATE_TITLE.test(t) && t.toLowerCase() !== type.toLowerCase() ? `${type}: ${t}` : type; };

async function undo() {
  const log = JSON.parse(fs.readFileSync(UNDO, 'utf8'));
  const db = await pool.connect();
  try {
    let n = 0;
    for (const id of log.plan_ids) {
      // Only plans in the log's church; plan_items go with the plan (FK cascade, as the app's own plan delete relies on).
      if (DRY) { n += (await db.query('SELECT 1 FROM plans WHERE id = $1 AND church_id = $2', [id, log.church_id])).rowCount; continue; }
      n += (await db.query('DELETE FROM plans WHERE id = $1 AND church_id = $2', [id, log.church_id])).rowCount;
    }
    console.log(`${DRY ? 'Would delete' : 'Deleted'} ${n} history plans from the church in ${UNDO}.`);
  } finally { db.release(); await pool.end(); }
}

async function run() {
  const rows = parse(fs.readFileSync(CSV, 'utf8'), { columns: true, skip_empty_lines: true, bom: true });
  const db = await pool.connect();
  try {
    const isUuid = /^[0-9a-f-]{36}$/i.test(CHURCH);
    const { rows: [church] } = await db.query(`SELECT id, name, slug FROM churches WHERE ${isUuid ? 'id' : 'slug'} = $1`, [CHURCH]);
    if (!church) throw new Error(`No church "${CHURCH}"`);
    const { rows: [admin] } = await db.query(
      `SELECT u.clerk_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.church_id = $1 AND m.role = 'admin' LIMIT 1`, [church.id]);
    if (!admin) throw new Error('Church has no admin to show as the plans\' creator.');
    console.log(`\nPCO history ${DRY ? '— DRY RUN (writes nothing)' : '— REAL IMPORT'} into "${church.name}" (${church.slug}), plans before ${BEFORE}`);

    const songs = new Map((await db.query('SELECT id, LOWER(title) AS t FROM songs WHERE church_id = $1', [church.id])).rows.map(r => [r.t, r.id]));
    const arrs = (await db.query(
      `SELECT sa.id, sa.song_id, LOWER(sa.name) AS name FROM song_arrangements sa JOIN songs s ON s.id = sa.song_id WHERE s.church_id = $1`, [church.id])).rows;
    const existing = new Set((await db.query('SELECT plan_date::text AS d, title FROM plans WHERE church_id = $1', [church.id])).rows.map(r => `${r.d}|${r.title}`));

    // Group CSV rows into plans.
    const plans = new Map();
    let later = 0, otherType = 0;
    for (const r of rows) {
      const date = clean(r['Date']);
      if (!date) continue;
      if (date >= BEFORE) { later++; continue; }
      const type = clean(r['Service type']);
      if (TYPES && !TYPES.includes(type.toLowerCase())) { otherType++; continue; }
      const pt = clean(r['Plan title']);
      const title = planTitle(type, pt);
      const k = `${date}|${title}`;
      if (!plans.has(k)) plans.set(k, { date, title, songs: [] });
      plans.get(k).songs.push({ song: clean(r['Song']), arrangement: clean(r['Arrangement']), key: normKey(r['Key']) });
    }

    const missing = new Map(); const runLog = { church_id: church.id, started_at: new Date().toISOString(), plan_ids: [] };
    const logFile = path.join(LOG_DIR, `pco-history-${church.slug}-${runLog.started_at.replace(/[:.]/g, '-')}.json`);
    let created = 0, skipped = 0, items = 0;
    for (const p of [...plans.values()].sort((a, b) => a.date.localeCompare(b.date))) {
      if (existing.has(`${p.date}|${p.title}`)) { skipped++; continue; }
      const its = [];
      for (const s of p.songs) {
        const songId = songs.get(s.song.toLowerCase());
        if (!songId) { missing.set(s.song, (missing.get(s.song) || 0) + 1); continue; }
        const arr = arrs.find(a => a.song_id === songId && a.name === s.arrangement.toLowerCase());
        its.push({ songId, arrangementId: arr ? arr.id : null, key: s.key });
      }
      if (!its.length) continue;
      created++; items += its.length;
      if (DRY) continue;
      try {
        await db.query('BEGIN');
        const { rows: [plan] } = await db.query(
          `INSERT INTO plans (church_id, plan_date, plan_time, plan_start_time, plan_sort_order, title, public_token, created_by, status, pre_service_notes, extra_times)
           VALUES ($1,$2,NULL,NULL,0,$3,$4,$5,'published',NULL,'{}') RETURNING id`,
          [church.id, p.date, p.title, uuidv4(), admin.clerk_id]);
        let pos = 0;
        for (const it of its) {
          await db.query(
            `INSERT INTO plan_items (plan_id, type, song_id, title, notes, content, key_override, position, custom_structure, duration_minutes, phase, service_times, arrangement_id)
             VALUES ($1,'song',$2,NULL,NULL,NULL,$3,$4,NULL,NULL,'service','{}',$5)`,
            [plan.id, it.songId, it.key, pos++, it.arrangementId]);
        }
        await db.query('COMMIT');
        runLog.plan_ids.push(plan.id);
        fs.mkdirSync(LOG_DIR, { recursive: true }); fs.writeFileSync(logFile, JSON.stringify(runLog, null, 2));
      } catch (e) {
        await db.query('ROLLBACK').catch(() => {});
        throw new Error(`${p.date} ${p.title}: ${e.message}`);
      }
    }
    console.log(`\n${DRY ? 'Would create' : 'Created'}: ${created} plans, ${items} song items. Already there: ${skipped}.`);
    console.log(`Left out: ${later} song uses on/after ${BEFORE}${TYPES ? `, ${otherType} from other service types` : ''}.`);
    if (missing.size) console.log(`Songs not found in the church (left out of their plans): ${[...missing].map(([t, n]) => `${t} ×${n}`).join(', ')}`);
    if (!DRY && runLog.plan_ids.length) console.log(`\nUndo log: ${logFile}\nTo undo: node scripts/import-pco-history.js --undo='${logFile}' --dry-run   (then without --dry-run)`);
  } finally { db.release(); await pool.end(); }
}

(UNDO ? undo() : run()).catch(e => { console.error('\nSTOPPED:', e.message); process.exitCode = 1; });
