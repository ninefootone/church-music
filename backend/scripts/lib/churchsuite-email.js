// Plain-English summary at the TOP of the ChurchSuite sync email (Jon, 2026-12-01). Below it comes a dividing
// line and the detailed report (for checking). Used by scripts/churchsuite-shadow.js.
//   - What changed in SongStack (or, in preview mode, what a sync would change), grouped by date.
//   - When nothing changed but the report did (e.g. ChurchSuite moved a plan from draft to published), say so in
//     one sentence instead of leaving it to the NOW/WAS lines.
//   - "Worth a look": the sync's notes (songs not in the library, names to confirm, skipped dates…) + open questions.
const { escapeHtml } = require('../../utils/email');

const FONT = 'font-family:sans-serif;font-size:15px;line-height:1.5';
const longDate = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = items => items.length
  ? `<ul style="${FONT};margin:0 0 8px;padding-left:20px">${items.map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`
  : '';

// sync = { actions, notes } from applySync; changed = report date labels that differ from the last email
// (e.g. "Sun, 6 Dec 2026"); openQuestions = count waiting on Settings → ChurchSuite.
function summaryHtml({ sync, apply, changed, openQuestions, first, frontendUrl }) {
  const n = sync.actions.length;
  const out = [];
  const headline = apply
    ? (n ? `${plural(n, 'change')} made in SongStack` : 'Nothing changed in SongStack')
    : (n ? `A sync would make ${plural(n, 'change')} in SongStack` : 'A sync would change nothing in SongStack');
  out.push(`<h2 style="font-family:sans-serif;margin:0 0 4px">${escapeHtml(headline)}</h2>`);
  if (!apply) out.push(`<p style="${FONT};margin:0 0 8px;color:#666">Preview only — nothing has been changed yet.</p>`);

  if (n) {
    const byDate = new Map();
    for (const a of sync.actions) (byDate.get(a.date) || byDate.set(a.date, []).get(a.date)).push(a.text);
    for (const [date, texts] of [...byDate].sort()) {
      out.push(`<p style="${FONT};margin:12px 0 4px"><strong>${escapeHtml(longDate(date))}</strong></p>${list(texts)}`);
    }
  } else if (first) {
    out.push(`<p style="${FONT}">This is the first report — everything is listed below.</p>`);
  } else if (changed.length) {
    out.push(`<p style="${FONT}">Something changed since the last email (in ChurchSuite or SongStack) for ` +
      `<strong>${escapeHtml(changed.join('; '))}</strong>, but SongStack didn't need updating. ` +
      `The details are in the report below.</p>`);
  }

  const look = sync.notes.map(x => `${longDate(x.date)}: ${x.text}`);
  if (look.length || openQuestions) {
    out.push(`<p style="${FONT};margin:16px 0 4px"><strong>Worth a look</strong></p>${list(look)}`);
    if (openQuestions) out.push(`<p style="${FONT};margin:0 0 8px">${plural(openQuestions, 'question')} waiting for you — ` +
      `answer once and the sync remembers: <a href="${frontendUrl}/settings?tab=churchsuite">Settings → ChurchSuite</a></p>`);
  }
  return out.join('');
}

// Line between the summary and the detailed report.
const DIVIDER = '<hr style="border:none;border-top:2px solid #bbb;margin:28px 0 8px">' +
  '<p style="font-family:sans-serif;font-size:13px;color:#666;margin:0 0 12px"><strong>DETAILED REPORT</strong> — ' +
  'for checking. You only need this if something above looks wrong.</p>';

// Report date header ("══ Sun, 6 Dec 2026 ═════") → "Sun, 6 Dec 2026". The sync's own block ("══ Sync") isn't a date.
const dateLabel = k => k.replace(/^══\s*/, '').replace(/\s*═+$/, '');
const changedDates = keys => keys.filter(k => k !== '══ Sync').map(dateLabel);

module.exports = { summaryHtml, changedDates, DIVIDER, longDate };
