// Pure parsing for a Planning Center Services backup (songs.json from pco-backup-console.js) → SongStack shapes.
// No DB, no R2 — the runner (scripts/import-pco-api.js) does those. Project doc: opc-onboarding.md.
// Mapping tables at the top are per church — edit them after the music lead has looked at the test import.

const path = require('path');

// ── Mapping tables (OPC, from the Oct 2026 import; see pco-import.md) ─────────────────────────────────────
// Theme group (PCO tag group 1) → SongStack category value. Global categories: praise, assurance, response, other.
// Church categories are created as needed; ALSO_TAG adds the matching global tag too.
const CATEGORY_MAP = {
  'PRAISE': 'praise', 'ASSURANCE': 'assurance', 'RESPONSE': 'response', 'OTHER': 'other',
  'CHRISTMAS': { value: 'christmas', label: 'Christmas' },
  'EASTER': { value: 'easter', label: 'Easter' },
  'ALL-AGE': { value: 'all-age', label: 'All-age' },
  'TEACH?': null,
};
const CATEGORY_ALSO_TAG = { 'CHRISTMAS': 'Christmas', 'EASTER': 'Easter', 'ALL-AGE': 'All-age' };
// Sub-theme tags → existing global tag names where the meaning matches. Anything else becomes a church tag.
const TAG_ALIASES = {
  'cross': 'The Cross',
  'word': 'Scripture & The Word',
  'trust': 'Faith & Trust',
  'trials': 'Suffering & Comfort',
  'heaven & new creation / return of christ': "Eternity & Christ's Return",
  'redemption': "God's Redemption",
  'sovereignty': "God's Sovereignty",
  'church': 'The Church',
  'evangelism': 'Mission & Evangelism',
  'call to worship': 'Call to Worship',
};
// "Type" tags (Song, Hymn, All-age, Choir, Solo) → only these become tags.
const TYPE_TAGS = { 'all-age': 'All-age' };

// ── Small helpers ─────────────────────────────────────────────────────────────────────────────────────
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const normKey = k => { const s = clean(k).replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, ''); return s || null; };

const HEADER_RE = /^(verse|chorus|bridge|pre[- ]?chorus|post[- ]?chorus|tag|ending|intro|outro|interlude|instrumental|vamp|refrain|turnaround|coda|descant|hook|breakdown|misc|tag verse|tag chorus)(\s*\d+[a-z]?)?\s*:?$/i;
const isHeader = line => {
  const t = clean(line);
  if (!t || t.length > 30) return false;
  return HEADER_RE.test(t);
};
const tidyHeader = line => clean(line).replace(/:$/, '').toLowerCase().replace(/(^|\s)\S/g, m => m.toUpperCase()).replace(/^Prechorus/, 'Pre-Chorus').replace(/^Pre Chorus/, 'Pre-Chorus');

// PCO layout markers and chord-only / bar lines aren't lyrics.
const isLayoutLine = line => /^\s*(COLUMN_BREAK|PAGE_BREAK)\s*$/i.test(line);
const CHORD_RE = /^[A-G](#|b)?(maj|min|m|M|dim|aug|sus|add|°|ø|\+|-)*\d*(\(?(#|b)?\d+\)?|sus\d*|add\d*|maj\d*|m\d*|alt|no3)*(\/[A-G](#|b)?)?$/;
const stripChords = line => line.replace(/\[[^\]]*\]/g, '');
const isChordOnlyLine = line => {
  const t = line.replace(/\[[^\]]*\]/g, ' ').replace(/[|/:%\-.x0-9()\s]/gi, ' ').trim();
  if (!t) return true;
  return t.split(/\s+/).every(w => CHORD_RE.test(w));
};

// Split plain text into paragraphs of lines (blank line = break). CRLF and NBSP tidy.
function paragraphs(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/ /g, ' ').split('\n');
  const out = []; let cur = [];
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (isLayoutLine(line)) continue;
    if (!line.trim()) { if (cur.length) out.push(cur); cur = []; continue; }
    cur.push(line);
  }
  if (cur.length) out.push(cur);
  return out;
}

// Lyrics HTML in the same shape as the lyrics paste handler: <p><strong>Header</strong><br>line<br>line</p>.
function lyricsFromText(text) {
  const paras = [];
  let firstLine = null;
  for (const p of paragraphs(text)) {
    let header = null; let lines = p.map(l => clean(stripChords(l)));
    if (isHeader(lines[0])) { header = tidyHeader(lines[0]); lines = lines.slice(1); }
    lines = lines.filter((l, i) => l && !isChordOnlyLine(p[header ? i + 1 : i]));
    if (!lines.length && !header) continue;
    if (!firstLine && lines.length) firstLine = lines[0].replace(/[,;:.!]+$/, '');
    const body = [header ? `<strong>${esc(header)}</strong>` : null, ...lines.map(esc)].filter(Boolean).join('<br>');
    paras.push(`<p>${body}</p>`);
  }
  return { html: paras.length ? paras.join('') : null, firstLine };
}

const plainLyrics = html => (html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

// ChordPro from a PCO chord chart with inline [C] chords. Returns null when the chart has no inline chords
// (plain lyric charts, or chords-over-lyrics layouts we can't convert safely).
function chordProFromChart(chart, { title, key, tempo, time }) {
  const text = String(chart || '');
  const inline = (text.match(/\[[^\]]+\]/g) || []).filter(t => CHORD_RE.test(t.slice(1, -1).trim()));
  if (inline.length < 3) return null;
  const out = [`{title: ${clean(title)}}`];
  if (key) out.push(`{key: ${key}}`);
  if (tempo) out.push(`{tempo: ${tempo}}`);
  if (time) out.push(`{time: ${time}}`);
  for (const p of paragraphs(text)) {
    out.push('');
    let lines = p;
    if (isHeader(stripChords(lines[0]))) { out.push(`{comment: ${tidyHeader(stripChords(lines[0]))}}`); lines = lines.slice(1); }
    for (const line of lines) {
      const converted = line
        .replace(/[{}]/g, m => (m === '{' ? '(' : ')'))           // braces would read as directives
        .replace(/\[([^\]]*)\]/g, (_, inner) => {
          const t = inner.trim();
          if (!t) return '';
          if (/^n\.?\s*\/?\s*c\.?$/i.test(t)) return '[*N.C.]';
          if (CHORD_RE.test(t)) return `[${t}]`;
          return `[*${t.replace(/[\[\]]/g, '')}]`;           // text cue → annotation
        });
      out.push(converted.replace(/\s+$/, ''));
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

// PDF/other file → SongStack file_type from its name.
function fileTypeFor(filename) {
  const f = filename.toLowerCase();
  if (/satb|vocal|choir|descant/.test(f)) return 'vocal';
  if (/full[ _-]?score|piano|organ|keys|score/.test(f)) return 'full_score';
  if (/chord|guitar|songselect/.test(f)) return 'chords';
  if (/lead/.test(f)) return 'lead';
  return 'other';
}
const AUDIO_EXT = ['m4a', 'mp3', 'aac', 'wav'];
const DOC_EXT = ['pdf'];
const extOf = f => (path.extname(f || '').slice(1) || '').toLowerCase();
const labelFor = filename => clean(path.basename(filename, path.extname(filename)).replace(/[_]+/g, ' '));

// Which arrangement / key a PCO attachment hangs off, from its self link.
function attachmentPlace(att) {
  const m = String(att.links && att.links.self || '').match(/\/arrangements\/(\d+)(?:\/keys\/(\d+))?\/attachments\//);
  return m ? { arrangementId: m[1], keyId: m[2] || null } : { arrangementId: null, keyId: null };
}

const linkTypeFor = (pcoType, url) => {
  if (/youtube|youtu\.be/i.test(url) || pcoType === 'AttachmentYoutube') return 'youtube';
  if (/spotify/i.test(url) || pcoType === 'AttachmentSpotify') return 'spotify';
  if (/apple|itunes/i.test(url) || pcoType === 'AttachmentItunes') return 'apple_music';
  return 'other';
};

const keyName = k => {
  if (!k) return null;
  const a = k.attributes || {};
  const base = normKey(a.starting_key);
  if (!base) return null;
  return a.starting_minor && !/m$/.test(base) ? base + 'm' : base;
};

// ── Main: one PCO song record → SongStack plan of what to create ───────────────────────────────────────
// manifestIndex: Map "songId|filename|size" → [relative paths] from manifest.csv (where each file was saved).
function mapSong(rec, { manifestIndex, tagGroups }) {
  const s = rec.song.attributes;
  const notes = [];
  const warnings = [];
  const title = clean(s.title);

  // Arrangements: PCO order as fetched (PCO lists them in its own order). First = SongStack main.
  const arrs = rec.arrangements.map(({ arrangement, keys }, i) => {
    const a = arrangement.attributes;
    const firstKey = keys.map(keyName).find(Boolean);
    const key = firstKey || normKey(a.chord_chart_key);
    const bpm = a.bpm ? Math.round(Number(a.bpm)) : null;
    const tempo = bpm && bpm >= 1 && bpm <= 400 ? bpm : null;
    const structure = Array.isArray(a.sequence) && a.sequence.length ? JSON.stringify(a.sequence.map(clean)) : null;
    const lyricSource = clean(a.lyrics) ? a.lyrics : stripChordsAll(a.chord_chart);
    const lyrics = lyricsFromText(lyricSource);
    const chordpro = chordProFromChart(a.chord_chart, { title, key: normKey(a.chord_chart_key) || key, tempo, time: clean(a.meter) || null });
    if (!chordpro && /\[[^\]]+\]/.test(a.chord_chart || '') === false && /^\s*[A-G][#b]?m?\s+[A-G]/m.test(a.chord_chart || '')) {
      warnings.push(`"${clean(a.name)}" chart looks like chords-over-lyrics — no ChordPro file made`);
    }
    return {
      pcoId: arrangement.id, index: i, name: clean(a.name) || `Arrangement ${i + 1}`,
      key, tempo, time: clean(a.meter) || null, notes: clean(a.notes) || null, structure, lyrics, chordpro,
      chordKey: normKey(a.chord_chart_key) || key,
      keys: Object.fromEntries(keys.map(k => [k.id, keyName(k)])),
    };
  });
  // Unique names (DB: unique per song, case-insensitive, and none may equal the main name).
  const used = new Set();
  for (const a of arrs) {
    let n = a.name, i = 2;
    while (used.has(n.toLowerCase())) n = `${a.name} (${i++})`;
    used.add(n.toLowerCase()); a.name = n;
  }
  const main = arrs[0] || null;
  if (!main) warnings.push('no arrangements in PCO — song created with no lyrics/files');

  // Alternate lyrics: another arrangement whose words differ from the main one's.
  for (const a of arrs.slice(1)) {
    a.altLyrics = a.lyrics.html && main.lyrics.html && plainLyrics(a.lyrics.html) !== plainLyrics(main.lyrics.html) ? a.lyrics.html : null;
  }

  // Tags & category from PCO tag groups.
  let category = null; const tagNames = new Set();
  for (const t of rec.tags || []) {
    const name = clean(t.attributes.name);
    const group = tagGroups[t.relationships && t.relationships.tag_group && t.relationships.tag_group.data && t.relationships.tag_group.data.id];
    if (group === 'theme') {
      const k = name.replace(/^\d+\.\s*/, '').toUpperCase();
      if (k in CATEGORY_MAP) { if (CATEGORY_MAP[k] && !category) category = CATEGORY_MAP[k]; }
      else warnings.push(`unknown theme group "${name}" — no category`);
      if (CATEGORY_ALSO_TAG[k]) tagNames.add(CATEGORY_ALSO_TAG[k]);
    } else if (group === 'subtheme') {
      tagNames.add(TAG_ALIASES[name.toLowerCase()] || name);
    } else if (group === 'type') {
      if (TYPE_TAGS[name.toLowerCase()]) tagNames.add(TYPE_TAGS[name.toLowerCase()]);
    }
  }
  const themes = clean(s.themes).split(',').map(clean).filter(Boolean);

  // Files and links.
  const arrByPco = Object.fromEntries(arrs.map(a => [a.pcoId, a]));
  const files = []; const links = []; const skipped = [];
  for (const { attachment: at } of rec.attachments || []) {
    const a = at.attributes; const type = a.pco_type || '';
    const place = attachmentPlace(at);
    const arr = arrByPco[place.arrangementId] || main;
    if (type.startsWith('AttachmentChart')) continue;              // PCO-generated from the chart text
    if (type === 'AttachmentS3') {
      const ext = extOf(a.filename);
      const kind = AUDIO_EXT.includes(ext) ? 'audio' : DOC_EXT.includes(ext) ? 'doc' : null;
      const found = (manifestIndex.get(`${rec.song.id}|${a.filename}|${a.file_size}`) || []).shift();
      if (!kind) { skipped.push(`${a.filename} (not a PDF or audio file)`); continue; }
      if (!found) { skipped.push(`${a.filename} (not found in the backup folder)`); continue; }
      files.push({
        kind, relPath: found, filename: a.filename, ext, size: a.file_size,
        fileType: kind === 'audio' ? 'audio' : fileTypeFor(a.filename),
        label: labelFor(a.filename),
        keyOf: (place.keyId && arr && arr.keys[place.keyId]) || null,
        arrangementIndex: arr ? arr.index : 0,
      });
    } else {
      const url = clean(a.remote_link);
      if (!url || !/^https?:\/\//i.test(url)) { skipped.push(`${a.display_name || a.filename} link (PCO doesn't give its address)`); continue; }
      links.push({ url, label: clean(a.display_name || a.filename) || null, linkType: linkTypeFor(type, url), arrangementIndex: arr ? arr.index : 0 });
    }
  }

  const copyright = clean(s.copyright);
  const songNotes = [clean(s.notes), main && main.notes].filter(Boolean).join('\n\n') || null;

  return {
    pcoId: rec.song.id, title, author: clean(s.author) || null,
    ccli: s.ccli_number ? String(s.ccli_number) : null,
    copyright: copyright && !/do not verify/i.test(copyright) ? copyright : null,
    retired: !!s.hidden,
    category, tagNames: [...tagNames], themes,
    main, others: arrs.slice(1), files, links, skipped, warnings, songNotes,
  };
}

function stripChordsAll(chart) {
  return String(chart || '').replace(/\r\n?/g, '\n').split('\n').filter(l => !isChordOnlyLine(l) || !l.trim()).map(stripChords).join('\n');
}

// Which PCO tag group is which, by looking at the tag names in it.
function detectTagGroups(records) {
  const groups = {};
  for (const r of records) for (const t of r.tags || []) {
    const g = t.relationships && t.relationships.tag_group && t.relationships.tag_group.data && t.relationships.tag_group.data.id;
    if (!g) continue;
    (groups[g] = groups[g] || new Set()).add(clean(t.attributes.name).toUpperCase());
  }
  const out = {};
  for (const [g, names] of Object.entries(groups)) {
    if ([...names].some(n => /^\d+\.\s*(PRAISE|ASSURANCE|RESPONSE|OTHER)$/.test(n))) out[g] = 'theme';
    else if ([...names].some(n => n === 'HYMN' || n === 'SONG')) out[g] = 'type';
    else out[g] = 'subtheme';
  }
  return out;
}

// manifest.csv → Map "songId|filename|size" → [relative path, …]
function manifestIndexFrom(csvRows) {
  const idx = new Map();
  for (const r of csvRows) {
    if (r.status !== 'downloaded') continue;
    const p = String(r['zip_part / path or link'] || '').replace(/^part\d+:\s*/, '');
    const k = `${r.song_id}|${r.filename}|${r.size}`;
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push(p);
  }
  return idx;
}

module.exports = {
  mapSong, detectTagGroups, manifestIndexFrom, lyricsFromText, chordProFromChart, fileTypeFor,
  CATEGORY_MAP, TAG_ALIASES, TYPE_TAGS,
};
