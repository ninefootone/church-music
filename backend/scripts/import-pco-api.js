#!/usr/bin/env node
// Import a church's Planning Center Services song library into ONE SongStack church, from the backup made by
// pco-backup-console.js (songs.json + manifest.csv + files/). Project docs: opc-onboarding.md, pco-import.md.
//
// Run from ~/church-music/backend:
//   1. Preview, no database:
//      node scripts/import-pco-api.js --backup=~/opc-pco-export --offline --preview=pco-preview
//   2. Dry run (reads the DB, writes nothing):
//      node scripts/import-pco-api.js --backup=~/opc-pco-export --church=<slug or uuid> --dry-run
//   3. Real import: same as 2 without --dry-run.
// Options:
//   --with-audio     also import MP3/WAV/M4A files as rehearsal recordings. OFF by default: SongStack recordings
//                    must be the church's OWN recordings (upload rule) — bought part tracks don't qualify.
//   --audio-only     add ONLY the audio files to songs an earlier run already imported (matched by title, arrangement
//                    by name); skips a recording whose label is already on the song. Logged for --undo like a full run.
//   --themes=match   (default) attach a CCLI theme only if a tag of that name exists; all | none
//   --only="Title"   import just one song (testing)
//   --undo=<log>     remove exactly what one real run created (its log is written to <backup>/import-logs/).
//                    Only touches the church named in the log; skips songs now used in a plan. Add --dry-run to see first.
// Env (.env.import): DATABASE_URL (or inline), R2_ENDPOINT (if the backend has one), R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME.
// Re-runnable: skips a song whose title or CCLI number already exists in the church. Each song (with its
// arrangements, tags, files and links) is one transaction; R2 uploads are deleted if that song rolls back.

require('dotenv').config({ path: '.env.import' });
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { v4: uuidv4 } = require('uuid');
const { mapSong, detectTagGroups, manifestIndexFrom } = require('./lib/pco-api-songs');

const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const flag = name => process.argv.includes(`--${name}`);
const home = p => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);

const BACKUP = home(arg('backup'));
const OFFLINE = flag('offline');
const DRY = flag('dry-run');
const AUDIO_ONLY = flag('audio-only');
const WITH_AUDIO = flag('with-audio') || AUDIO_ONLY;
const THEMES = arg('themes') || 'match';
const ONLY = arg('only');
const PREVIEW = arg('preview');
const CHURCH = arg('church');
const UNDO = home(arg('undo'));

if (!BACKUP || !fs.existsSync(path.join(BACKUP, 'songs.json'))) { console.error('Give --backup=<folder with songs.json, manifest.csv, files/>'); process.exit(1); }
if (!OFFLINE && !CHURCH && !UNDO) { console.error('Give --church=<slug or uuid> (or --offline).'); process.exit(1); }
if (!['match', 'all', 'none'].includes(THEMES)) { console.error('--themes must be match, all or none'); process.exit(1); }

const records = JSON.parse(fs.readFileSync(path.join(BACKUP, 'songs.json'), 'utf8'));
const manifest = parse(fs.readFileSync(path.join(BACKUP, 'manifest.csv'), 'utf8'), { columns: true, skip_empty_lines: true, relax_quotes: true });
const manifestIndex = manifestIndexFrom(manifest);
const tagGroups = detectTagGroups(records);
const songs = records.map(r => mapSong(r, { manifestIndex, tagGroups })).filter(s => !ONLY || s.title.toLowerCase() === ONLY.toLowerCase());

function summary() {
  const t = { songs: songs.length, retired: 0, arrangements: 0, chordpro: 0, docs: 0, audio: 0, links: 0, skipped: 0, warnings: 0, noLyrics: 0 };
  for (const s of songs) {
    t.retired += s.retired; t.arrangements += 1 + s.others.length;
    t.chordpro += [s.main, ...s.others].filter(a => a && a.chordpro).length;
    t.docs += s.files.filter(f => f.kind === 'doc').length; t.audio += s.files.filter(f => f.kind === 'audio').length;
    t.links += s.links.length; t.skipped += s.skipped.length; t.warnings += s.warnings.length;
    t.noLyrics += !(s.main && s.main.lyrics.html);
  }
  return t;
}

// ── 1. Offline preview ────────────────────────────────────────────────────────────────────────────────
if (OFFLINE) {
  const t = summary();
  console.log(`\nPCO import — OFFLINE preview (${BACKUP})`);
  console.log(`Tag groups: ${JSON.stringify(tagGroups)}`);
  console.log(`${t.songs} songs (${t.retired} retired), ${t.arrangements} arrangements, ${t.chordpro} ChordPro files, ${t.docs} PDFs, ${t.audio} audio files (${WITH_AUDIO ? 'WILL import' : 'NOT imported without --with-audio'}), ${t.links} links, ${t.noLyrics} songs without lyrics.`);
  if (PREVIEW) {
    const dir = path.resolve(PREVIEW); fs.mkdirSync(dir, { recursive: true });
    const report = [];
    for (const s of songs) {
      const safe = s.title.replace(/[\/\\:*?"<>|]/g, '_');
      const arrs = [s.main, ...s.others].filter(Boolean);
      fs.writeFileSync(path.join(dir, `${safe}.html`), `<h1>${s.title}</h1>` + arrs.map(a => `<h2>${a.name} — ${a.key || '?'}${a.tempo ? ' · ' + a.tempo + ' bpm' : ''}${a.time ? ' · ' + a.time : ''}</h2><p>Structure: ${a.structure || '—'}</p>${a === s.main ? (a.lyrics.html || '<em>no lyrics</em>') : (a.altLyrics ? '<p><em>Alternate lyrics:</em></p>' + a.altLyrics : '<p><em>Same lyrics as main</em></p>')}`).join(''));
      arrs.forEach((a, i) => { if (a.chordpro) fs.writeFileSync(path.join(dir, `${safe} — ${a.name.replace(/[\/\\:*?"<>|]/g, '_')}.cho`), a.chordpro); });
      report.push([`■ ${s.title}${s.retired ? ' [RETIRED]' : ''}  ccli=${s.ccli || '—'}  author=${s.author || '—'}  category=${typeof s.category === 'object' && s.category ? s.category.value : s.category || '—'}`,
        `  tags: ${s.tagNames.join(', ') || '—'}`,
        ...arrs.map(a => `  ${a === s.main ? 'MAIN' : 'arr '} "${a.name}" key=${a.key || '—'} tempo=${a.tempo || '—'} time=${a.time || '—'} chordpro=${a.chordpro ? 'yes' : 'no'}${a.altLyrics ? ' ALT-LYRICS' : ''}`),
        ...s.files.map(f => `  file [${f.fileType}] "${f.label}" key=${f.keyOf || '—'} → ${arrs[f.arrangementIndex] ? arrs[f.arrangementIndex].name : '?'}${f.kind === 'audio' && !WITH_AUDIO ? ' (SKIPPED: audio)' : ''}`),
        ...s.links.map(l => `  link [${l.linkType}] ${l.label || ''} ${l.url}`),
        ...s.skipped.map(x => `  SKIP ${x}`),
        ...s.warnings.map(x => `  WARN ${x}`)].join('\n'));
    }
    fs.writeFileSync(path.join(dir, '_report.txt'), report.join('\n\n') + '\n');
    console.log(`Preview written to ${dir} (open _report.txt first).`);
  }
  process.exit(0);
}

// ── 2/3. Dry run / real import ────────────────────────────────────────────────────────────────────────
const { Pool } = require('pg');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { DATABASE_URL, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
if (!DATABASE_URL) { console.error('DATABASE_URL missing (.env.import or the command line).'); process.exit(1); }
if (!DRY && (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME)) { console.error('R2_* settings missing in .env.import.'); process.exit(1); }
const pool = new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
const r2 = DRY ? null : new S3Client({ region: 'auto', endpoint: process.env.R2_ENDPOINT || `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY } });
const CONTENT_TYPE = { pdf: 'application/pdf', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', cho: 'text/plain; charset=utf-8' };
const DOC_MAX = 20 * 1024 * 1024;

// ── Undo one real run, from its log ───────────────────────────────────────────────────────────────────
async function undo() {
  const log = JSON.parse(fs.readFileSync(UNDO, 'utf8'));
  const db = await pool.connect();
  try {
    const { rows: [church] } = await db.query('SELECT id, name, slug FROM churches WHERE id = $1', [log.church_id]);
    if (!church) throw new Error('The church in that log no longer exists.');
    console.log(`\nUNDO ${DRY ? '— DRY RUN (writes nothing)' : ''} of the import at ${log.started_at} into "${church.name}" (${church.slug})`);
    let removed = 0, inPlans = 0, gone = 0; const r2Keys = [];
    for (const id of log.song_ids) {
      const { rows: [song] } = await db.query('SELECT id, title FROM songs WHERE id = $1 AND church_id = $2', [id, church.id]);
      if (!song) { gone++; continue; }
      const used = (await db.query('SELECT COUNT(DISTINCT plan_id)::int AS n FROM plan_items WHERE song_id = $1', [id])).rows[0].n;
      if (used) { inPlans++; console.log(`  keep (in ${used} plan(s)): ${song.title}`); continue; }
      const keys = (await db.query('SELECT r2_key, edited_r2_key FROM song_files WHERE song_id = $1', [id])).rows.flatMap(r => [r.r2_key, r.edited_r2_key]).filter(Boolean);
      if (!DRY) await db.query('DELETE FROM songs WHERE id = $1 AND church_id = $2', [id, church.id]);
      r2Keys.push(...keys); removed++;
    }
    // Recordings an --audio-only run added (their songs stay).
    let filesRemoved = 0;
    for (const id of log.file_ids || []) {
      const { rows: [f] } = await db.query('SELECT sf.r2_key FROM song_files sf JOIN songs s ON s.id = sf.song_id WHERE sf.id = $1 AND s.church_id = $2', [id, church.id]);
      if (!f) continue;
      if (!DRY) await db.query('DELETE FROM song_files WHERE id = $1', [id]);
      r2Keys.push(f.r2_key); filesRemoved++;
    }
    if (filesRemoved) console.log(`${DRY ? 'Would remove' : 'Removed'} ${filesRemoved} recordings.`);
    // Church tags / categories the run created, only if nothing uses them now.
    let tagsRemoved = 0, catsRemoved = 0;
    for (const id of log.tag_ids || []) {
      // Runs after the songs are deleted (their song_tags go with them), so "unused" means unused by anyone else.
      if (DRY) { tagsRemoved++; continue; }
      const r = await db.query('DELETE FROM tags WHERE id = $1 AND church_id = $2 AND NOT EXISTS (SELECT 1 FROM song_tags WHERE tag_id = $1)', [id, church.id]);
      tagsRemoved += r.rowCount;
    }
    for (const value of log.category_values || []) {
      if (!DRY) { const r = await db.query('DELETE FROM categories WHERE church_id = $1 AND value = $2 AND NOT EXISTS (SELECT 1 FROM songs WHERE church_id = $1 AND category = $2)', [church.id, value]); catsRemoved += r.rowCount; } else catsRemoved++;
    }
    if (!DRY) for (const Key of r2Keys) await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET_NAME, Key })).catch(e => console.warn(`  R2 delete failed ${Key}: ${e.message}`));
    console.log(`\n${DRY ? 'Would remove' : 'Removed'}: ${removed} songs (${r2Keys.length} stored files), ${DRY ? 'up to ' : ''}${tagsRemoved} church tags, ${DRY ? 'up to ' : ''}${catsRemoved} church categories.`);
    console.log(`Kept because they're in a plan: ${inPlans}. Already deleted: ${gone}.`);
  } finally { db.release(); await pool.end(); }
}
if (UNDO) { undo().catch(e => { console.error('\nSTOPPED:', e.message); process.exitCode = 1; }); }
else (async () => {
  const db = await pool.connect();
  try {
    const isUuid = /^[0-9a-f-]{36}$/i.test(CHURCH);
    const { rows: [church] } = await db.query(`SELECT id, name, slug FROM churches WHERE ${isUuid ? 'id' : 'slug'} = $1`, [CHURCH]);
    if (!church) throw new Error(`No church "${CHURCH}"`);
    if (church.id === process.env.MASTER_CHURCH_ID || church.id === process.env.CHURCH_ID) throw new Error('That is the master library — refusing.');
    const { rows: [admin] } = await db.query(`SELECT user_id FROM memberships WHERE church_id = $1 AND role = 'admin' LIMIT 1`, [church.id]);
    if (!admin) throw new Error('Church has no admin to attribute uploads to.');
    console.log(`\nPCO import ${DRY ? '— DRY RUN (writes nothing)' : '— REAL IMPORT'} into "${church.name}" (${church.slug})`);

    const existing = (await db.query('SELECT LOWER(title) AS t, ccli_number FROM songs WHERE church_id = $1', [church.id])).rows;
    const haveTitle = new Set(existing.map(r => r.t)); const haveCcli = new Set(existing.map(r => String(r.ccli_number || '')).filter(Boolean));
    const tagRows = (await db.query('SELECT id, name, church_id FROM tags WHERE church_id IS NULL OR church_id = $1', [church.id])).rows;
    const tagByName = new Map(tagRows.map(t => [t.name.toLowerCase(), t]));
    const catRows = (await db.query('SELECT value, label, church_id FROM categories WHERE church_id IS NULL OR church_id = $1', [church.id])).rows;
    const catValues = new Set(catRows.map(c => c.value));

    const runLog = { church_id: church.id, church_slug: church.slug, started_at: new Date().toISOString(), song_ids: [], tag_ids: [], category_values: [], file_ids: [] };
    const logDir = path.join(BACKUP, 'import-logs');
    const logFile = path.join(logDir, `pco-import-${church.slug}-${runLog.started_at.replace(/[:.]/g, '-')}.json`);
    const saveLog = () => { fs.mkdirSync(logDir, { recursive: true }); fs.writeFileSync(logFile, JSON.stringify(runLog, null, 2)); };
    const newTags = new Map(); const newCats = new Map(); const t = { created: 0, skipped: 0, failed: 0, arrangements: 0, files: 0, links: 0, audioSkipped: 0, bytes: 0 };
    const problems = [];

    for (const s of songs) {
      if (AUDIO_ONLY) {
        const audio = s.files.filter(f => f.kind === 'audio');
        if (!audio.length) continue;
        const { rows: [song] } = await db.query('SELECT id FROM songs WHERE church_id = $1 AND LOWER(title) = LOWER($2)', [church.id, s.title]);
        if (!song) { problems.push(`${s.title}: not in the church yet — run the full import first`); continue; }
        const arrRows = (await db.query('SELECT id, LOWER(name) AS name FROM song_arrangements WHERE song_id = $1', [song.id])).rows;
        const arrIdFor = i => { const a = [s.main, ...s.others][i]; if (!a || a === s.main) return null; const r = arrRows.find(x => x.name === a.name.toLowerCase()); return r ? r.id : null; };
        const have = new Set((await db.query("SELECT LOWER(label) || '|' || COALESCE(arrangement_id::text, '') AS l FROM song_files WHERE song_id = $1 AND file_type = 'audio'", [song.id])).rows.map(r => r.l));
        for (const f of audio) {
          const sig = `${f.label.toLowerCase()}|${arrIdFor(f.arrangementIndex) || ''}`;
          if (have.has(sig)) { t.skipped++; continue; }
          have.add(sig);
          if (DRY) { t.files++; t.bytes += f.size || 0; continue; }
          const buf = fs.readFileSync(path.join(BACKUP, f.relPath));
          const key = `churches/${church.id}/songs/${song.id}/${uuidv4()}.${f.ext}`;
          await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key, Body: buf, ContentType: CONTENT_TYPE[f.ext] || 'application/octet-stream' }));
          try {
            const { rows: [row] } = await db.query('INSERT INTO song_files (song_id, file_type, label, key_of, r2_key, file_size, uploaded_by, arrangement_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
              [song.id, 'audio', f.label, f.keyOf || null, key, buf.length, admin.user_id, arrIdFor(f.arrangementIndex)]);
            runLog.file_ids.push(row.id); saveLog(); t.files++; t.bytes += buf.length;
            console.log(`  ♪ ${s.title} — ${f.label}`);
          } catch (e) {
            await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key })).catch(() => {});
            t.failed++; problems.push(`${s.title} / ${f.filename}: FAILED — ${e.message}`);
          }
        }
        continue;
      }
      const dup = haveTitle.has(s.title.toLowerCase()) || (s.ccli && haveCcli.has(s.ccli));
      if (dup) { t.skipped++; console.log(`  skip (already there): ${s.title}`); continue; }

      // What tags/categories this song needs that don't exist yet.
      const wantTags = [...s.tagNames];
      if (THEMES !== 'none') for (const th of s.themes) if (THEMES === 'all' || tagByName.has(th.toLowerCase())) wantTags.push(th);
      for (const n of wantTags) if (!tagByName.has(n.toLowerCase())) newTags.set(n.toLowerCase(), n);
      if (s.category && typeof s.category === 'object' && !catValues.has(s.category.value)) newCats.set(s.category.value, s.category.label);
      const audio = s.files.filter(f => f.kind === 'audio');
      if (!WITH_AUDIO) t.audioSkipped += audio.length;
      const files = s.files.filter(f => WITH_AUDIO || f.kind !== 'audio');

      if (DRY) {
        t.created++; t.arrangements += s.others.length; t.files += files.length + [s.main, ...s.others].filter(a => a && a.chordpro).length; t.links += s.links.length;
        continue;
      }

      const uploaded = [];
      try {
        await db.query('BEGIN');
        let createdCategory = null;
        // Church categories/tags (created inside the song's transaction; reused after).
        if (s.category && typeof s.category === 'object' && !catValues.has(s.category.value)) {
          await db.query('INSERT INTO categories (church_id, value, label) VALUES ($1,$2,$3)', [church.id, s.category.value, s.category.label]);
          createdCategory = s.category.value;
        }
        const createdTagIds = [];
        const songTagIds = [];
        for (const n of new Set(wantTags.map(x => x.toLowerCase()))) {
          let tag = tagByName.get(n);
          if (!tag) { tag = (await db.query('INSERT INTO tags (church_id, name) VALUES ($1,$2) RETURNING id, name, church_id', [church.id, newTags.get(n) || n])).rows[0]; createdTagIds.push(tag.id); }
          songTagIds.push(tag);
        }
        const m = s.main || {};
        const category = s.category ? (typeof s.category === 'object' ? s.category.value : s.category) : null;
        const { rows: [song] } = await db.query(
          `INSERT INTO songs (church_id, title, author, default_key, category, first_line, lyrics, ccli_number, notes, suggested_structure,
                              copyright_info, time_signature, tempo, main_arrangement_name, retired, share_all_data, in_discover, in_library)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,false,false,false) RETURNING id`,
          [church.id, s.title, s.author, m.key || null, category, (m.lyrics && m.lyrics.firstLine) || null, (m.lyrics && m.lyrics.html) || null,
           s.ccli, s.songNotes, m.structure || null, s.copyright, m.time || null, m.tempo || null, m.name || null, s.retired]);
        for (const tag of songTagIds) await db.query('INSERT INTO song_tags (song_id, tag_id, added_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [song.id, tag.id, admin.user_id]);

        const arrIds = [null]; // index 0 = main (arrangement_id NULL)
        let pos = 1;
        for (const a of s.others) {
          const { rows: [row] } = await db.query(
            `INSERT INTO song_arrangements (song_id, name, default_key, tempo, time_signature, notes, suggested_structure, position, lyrics)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
            [song.id, a.name, a.key, a.tempo, a.time, a.notes, a.structure, pos++, a.altLyrics || null]);
          arrIds[a.index] = row.id; t.arrangements++;
        }

        const put = async (buffer, ext, fileType, label, keyOf, arrangementIndex) => {
          const key = `churches/${church.id}/songs/${song.id}/${uuidv4()}.${ext}`;
          await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key, Body: buffer, ContentType: CONTENT_TYPE[ext] || 'application/octet-stream' }));
          uploaded.push(key);
          await db.query('INSERT INTO song_files (song_id, file_type, label, key_of, r2_key, file_size, uploaded_by, arrangement_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
            [song.id, fileType, label, keyOf || null, key, buffer.length, admin.user_id, arrIds[arrangementIndex] || null]);
          t.files++; t.bytes += buffer.length;
        };
        for (const a of [s.main, ...s.others].filter(Boolean)) {
          if (a.chordpro) await put(Buffer.from(a.chordpro, 'utf8'), 'cho', 'chordpro', `${a.name} (ChordPro)`, a.chordKey, a.index);
        }
        for (const f of files) {
          const buf = fs.readFileSync(path.join(BACKUP, f.relPath));
          if (f.kind === 'doc' && buf.length > DOC_MAX) { problems.push(`${s.title}: ${f.filename} is over 20MB — skipped`); continue; }
          if (f.kind === 'doc' && !buf.subarray(0, 1024).includes(Buffer.from('%PDF-'))) { problems.push(`${s.title}: ${f.filename} isn't a real PDF — skipped`); continue; }
          await put(buf, f.ext, f.fileType, f.label, f.keyOf, f.arrangementIndex);
        }
        let sort = 0;
        for (const l of s.links) {
          await db.query('INSERT INTO song_videos (song_id, url, label, sort_order, link_type, arrangement_id) VALUES ($1,$2,$3,$4,$5,$6)',
            [song.id, l.url, l.label, sort++, l.linkType, arrIds[l.arrangementIndex] || null]);
          t.links++;
        }
        await db.query('COMMIT');
        runLog.song_ids.push(song.id); runLog.tag_ids.push(...createdTagIds); if (createdCategory) runLog.category_values.push(createdCategory); saveLog();
        // Remember what now exists so later songs reuse it.
        if (s.category && typeof s.category === 'object') catValues.add(s.category.value);
        for (const tag of songTagIds) tagByName.set(tag.name.toLowerCase(), tag);
        haveTitle.add(s.title.toLowerCase()); if (s.ccli) haveCcli.add(s.ccli);
        t.created++;
        console.log(`  ✓ ${s.title} — ${s.others.length + 1} arrangement(s), ${uploaded.length} file(s), ${s.links.length} link(s)`);
      } catch (e) {
        await db.query('ROLLBACK').catch(() => {});
        for (const key of uploaded) await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key })).catch(() => {});
        t.failed++; problems.push(`${s.title}: FAILED — ${e.message}`); console.log(`  ✗ ${s.title}: ${e.message}`);
      }
    }

    console.log('\n──────── Summary ────────');
    if (AUDIO_ONLY) console.log(`${DRY ? 'Would add' : 'Added'}: ${t.files} recordings (${(t.bytes / 1048576).toFixed(0)} MB). Already there: ${t.skipped}. Failed: ${t.failed}.`);
    console.log(`${DRY ? 'Would create' : 'Created'}: ${t.created} songs, ${t.arrangements} extra arrangements, ${t.files} files${DRY ? '' : ` (${(t.bytes / 1048576).toFixed(0)} MB)`}, ${t.links} links.`);
    console.log(`Skipped (already in the church): ${t.skipped}. Failed: ${t.failed}. Audio not imported: ${t.audioSkipped}${WITH_AUDIO ? '' : ' (add --with-audio once the church confirms they are their own recordings)'}.`);
    console.log(`New church categories: ${[...newCats.values()].join(', ') || 'none'}`);
    console.log(`New church tags (${newTags.size}): ${[...newTags.values()].join(', ') || 'none'}`);
    if (problems.length) console.log('\nProblems:\n  ' + problems.join('\n  '));
    if (!DRY && (runLog.song_ids.length || runLog.file_ids.length)) console.log(`\nUndo log: ${logFile}\nTo undo this run: node scripts/import-pco-api.js --backup=${BACKUP} --undo='${logFile}' --dry-run   (then without --dry-run)`);
  } catch (e) {
    console.error('\nSTOPPED:', e.message); process.exitCode = 1;
  } finally {
    db.release(); await pool.end();
  }
})();
