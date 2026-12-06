import DOMPurify from 'dompurify'

// One ChordPro → HTML pipeline for the web app. Used by the ChordPro viewer and the
// split-view editor preview so the preview shows what the viewer will show.
// (SetViewer / PublicSetViewer still have their own copies — move them here when next touched.)

export type ChordProRenderResult =
  | { ok: true; html: string }
  | { ok: false; message: string; line: number | null }

let chordSheetPromise: Promise<typeof import('chordsheetjs')> | null = null
function loadChordSheet() {
  if (!chordSheetPromise) chordSheetPromise = import('chordsheetjs')
  return chordSheetPromise
}

// Pitch of each key ROOT. Minor/mode suffixes are ignored ("Am", "F#m", "Ebm" → their root),
// so a minor song transposes the same as a major one. Unicode ♯/♭ (WordPress imports) accepted.
const ROOT_PITCH: Record<string, number> = {
  'C': 0, 'B#': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'Fb': 4, 'E#': 5, 'F': 5,
  'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8, 'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11, 'Cb': 11,
}
function rootPitch(key: string): number | null {
  const m = (key || '').replace(/♯/g, '#').replace(/♭/g, 'b').trim().match(/^([A-Ga-g])([#b]?)/)
  if (!m) return null
  const p = ROOT_PITCH[m[1].toUpperCase() + m[2]]
  return p === undefined ? null : p
}

/** Semitones up from `from` to `to` (0–11), comparing roots, or 0 if either key isn't recognised. */
export function semitonesBetween(from: string, to: string): number {
  const a = rootPitch(from)
  const b = rootPitch(to)
  if (a === null || b === null) return 0
  return (b - a + 12) % 12
}

/**
 * Semitones to pass to song.transpose() to get from `from` to `to`. ChordSheetJS spells black notes by
 * DIRECTION, not key (up → sharps, down → flats), so a D chart moved up to Eb showed D# G# A#. Move DOWN
 * when the target is a flat key — spelt with a flat (Eb, Db, Gb, Bbm…), F, or Dm/Gm/Cm/Fm — otherwise up.
 */
export function transposeSteps(from: string, to: string): number {
  const up = semitonesBetween(from, to)
  if (!up) return 0
  const m = (to || '').replace(/♯/g, '#').replace(/♭/g, 'b').trim().match(/^([A-Ga-g])([#b]?)(m(?!aj))?/)
  const b = rootPitch(to)
  if (!m || b === null) return up
  const flat = m[2] === 'b' || (!m[2] && [3, 5, 8, 10].includes(m[3] ? (b + 3) % 12 : b))
  return flat ? up - 12 : up
}

// ── Pre/post-processing shared by every ChordPro render (viewer, editor preview, set viewers) ──
//
// 1. Custom sections get a heading. {start_of_key_change_link} shows "Key change link", the
//    same as writing {comment: Key change link} (Campfire does this). Standard sections are
//    left alone so existing songs don't suddenly grow "VERSE"/"CHORUS" headings.
// 2. Section labels ({start_of_verse: Verse 1}) render as <h3 class="label">, which had no
//    styling — show them like a {comment} so the paginator also keeps them with the next line.
// 3. ChordSheetJS drops everything after a # anywhere on a line ("CCLI Song # 23938" → "CCLI
//    Song"). ChordPro only treats a # at the START of a line as a comment, so mid-line #s are
//    swapped for a placeholder before parsing and restored after formatting.
// Both text changes stay on the same line, so parse-error line numbers are unaffected.

const UNLABELLED_SECTIONS = new Set(['verse', 'chorus', 'bridge', 'tab', 'grid', 'abc', 'ly', 'svg', 'textblock'])
const HASH_PLACEHOLDER = '\uE000'

function protectInlineHashes(line: string): string {
  if (!line.includes('#') || /^\s*[#{]/.test(line)) return line
  let depth = 0
  let out = ''
  for (const ch of line) {
    if (ch === '[') depth++
    else if (ch === ']') depth = Math.max(0, depth - 1)
    out += ch === '#' && depth === 0 ? HASH_PLACEHOLDER : ch
  }
  return out
}

/** Run on ChordPro text before ChordProParser.parse(). */
export function prepareChordPro(text: string): string {
  return text
    .split('\n')
    .map(protectInlineHashes)
    .join('\n')
    // ChordSheetJS only accepts {transpose: 2}; "+2" / "-2" make format() throw "invalid key +2".
    // Signed values (Campfire etc. write them) become 0–11 semitones up: -2 → 10.
    .replace(/\{(\s*transpose\s*:\s*)([+-])(\d+)(\s*)\}/gi, (_m, pre: string, sign: string, n: string, post: string) =>
      `{${pre}${sign === '-' ? (12 - (parseInt(n, 10) % 12)) % 12 : parseInt(n, 10)}${post}}`)
    .replace(/\{\s*start_of_([a-z0-9_]+)\s*\}/gi, (match, name: string) => {
      if (UNLABELLED_SECTIONS.has(name.toLowerCase())) return match
      const label = name.replace(/_/g, ' ').trim()
      return `{start_of_${name}: ${label.charAt(0).toUpperCase()}${label.slice(1)}}`
    })
}

/** Run on HtmlDivFormatter output (before sanitising / paginating). */
export function finishChordProHtml(html: string): string {
  return html
    .replace(/<h3 class="label">([\s\S]*?)<\/h3>/g, '<div class="comment">$1</div>')
    .replace(new RegExp(HASH_PLACEHOLDER, 'g'), '#')
}

/** A metadata value from a parsed song ({time: 3/4} → "3/4"), or '' if missing. */
export function chordProMeta(song: { metadata?: { get(name: string): unknown } }, name: string): string {
  const v = song.metadata?.get(name)
  const first = Array.isArray(v) ? v[0] : v
  return typeof first === 'string' ? first.trim() : ''
}

const escapeHtml = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * HtmlDivFormatter puts the title/subtitle in bare <h1>/<h2> outside the .paragraph divs, so the
 * paginator skips them. Pull them into one styled .paragraph title block at the top, plus the
 * time signature from {time: 3/4} (the formatter doesn't show it). Returns unsanitised HTML.
 */
export function wrapChordProHeader(rawHtml: string, time = ''): string {
  const titleMatch = rawHtml.match(/<h1 class="title">(.*?)<\/h1>/)
  const subtitleMatch = rawHtml.match(/<h2 class="subtitle">(.*?)<\/h2>/)
  let titleBlock = ''
  if (titleMatch || subtitleMatch || time) {
    titleBlock = '<div class="paragraph chordpro-title-block">'
    if (titleMatch) titleBlock += `<div class="chordpro-song-title">${titleMatch[1]}</div>`
    if (subtitleMatch) titleBlock += `<div class="chordpro-song-subtitle">${subtitleMatch[1]}</div>`
    if (time) titleBlock += `<div class="chordpro-song-meta"><span class="chordpro-song-meta-label">Time</span> ${escapeHtml(time)}</div>`
    titleBlock += '</div>'
  }
  const body = rawHtml
    .replace(/<h1 class="title">.*?<\/h1>\s*/g, '')
    .replace(/<h2 class="subtitle">.*?<\/h2>\s*/g, '')
  return titleBlock + body
}

/**
 * Parse and render ChordPro text. Never throws: a syntax error comes back as
 * { ok: false, line } so callers can show it (the parser fails on half-typed
 * input like "[G" or "{title: Te", which happens constantly while editing).
 */
export async function renderChordPro(text: string, transposeSemitones = 0): Promise<ChordProRenderResult> {
  const { default: ChordSheetJS } = await loadChordSheet()
  let song
  try {
    song = new ChordSheetJS.ChordProParser().parse(prepareChordPro(text))
  } catch (err) {
    const e = err as { message?: string; location?: { start?: { line?: number } } }
    return { ok: false, message: e.message || 'Could not read this ChordPro', line: e.location?.start?.line ?? null }
  }

  try {
    if (transposeSemitones) song = song.transpose(transposeSemitones)
  } catch (err) {
    console.warn('ChordPro transpose failed, showing original key', err)
  }

  let rawHtml: string
  try {
    rawHtml = finishChordProHtml(new ChordSheetJS.HtmlDivFormatter().format(song))
  } catch (err) {
    return { ok: false, message: (err as Error)?.message || 'Could not display this ChordPro', line: null }
  }

  return { ok: true, html: DOMPurify.sanitize(wrapChordProHeader(rawHtml, chordProMeta(song, 'time'))) }
}

/**
 * Split rendered ChordPro (an off-screen element holding renderChordPro / HtmlDivFormatter
 * output) into page-sized HTML chunks. Paragraphs (blocks separated by a blank line) are
 * kept whole when they fit. A paragraph taller than a page — e.g. a chart with no blank
 * lines between sections, which chordsheetjs renders as ONE paragraph — is split row by
 * row, and a section label ({comment: Chorus}) is never left alone at the bottom of a page.
 * (Before this, such a chart showed only its title on page 1 and the whole song, cut off,
 * on page 2.)
 */
export function paginateChordPro(root: HTMLElement, pageHeight: number): string[] {
  const GAP = 24 // matches the paragraph margin allowance the set viewers always used
  const pages: string[] = []
  let html = ''
  let height = 0
  const flushPage = () => {
    if (html) pages.push(html)
    html = ''
    height = 0
  }
  const add = (h: number, piece: string) => {
    if (height + h > pageHeight && html) flushPage()
    html += piece
    height += h
  }

  for (const para of Array.from(root.querySelectorAll<HTMLElement>('.paragraph'))) {
    const h = para.offsetHeight + GAP
    if (h <= pageHeight) { add(h, para.outerHTML); continue }

    const cls = para.className
    let rows: { html: string; h: number; label: boolean }[] = []
    const rowsHeight = () => rows.reduce((sum, r) => sum + r.h, 0)
    const flushRows = () => {
      if (!rows.length) return
      add(rowsHeight() + GAP, `<div class="${cls}">${rows.map(r => r.html).join('')}</div>`)
      rows = []
    }
    for (const row of Array.from(para.children) as HTMLElement[]) {
      const rh = row.offsetHeight
      if (height + rowsHeight() + rh + GAP > pageHeight && (rows.length || html)) {
        // Carry a trailing section label over to the next page with its first line.
        const carry = rows.length > 1 && rows[rows.length - 1].label ? rows.pop()! : null
        flushRows()
        flushPage()
        if (carry) rows.push(carry)
      }
      rows.push({ html: row.outerHTML, h: rh, label: !!row.querySelector('.comment') })
    }
    flushRows()
  }
  flushPage()
  return pages
}

// ── Lint ────────────────────────────────────────────────────────────────────
// ChordSheetJS is lenient: "[GAmazing [C]grace" (a deleted "]") parses as one chord
// called "GAmazing [C", a stray "]" becomes lyrics, and a misspelt directive like
// {start_of_chrous} is silently dropped. These checks catch what the parser lets
// through. Severity 'error' = the band would see something broken (blocks Save);
// 'warning' = unusual but may be intended (shown, never blocks — a valid but odd
// file, e.g. a SongSelect export, must not become unsaveable).

export interface ChordProWarning { line: number; message: string; severity: 'error' | 'warning' }

const KNOWN_DIRECTIVES = new Set([
  'title', 't', 'subtitle', 'st', 'artist', 'composer', 'lyricist', 'arranger', 'copyright', 'album', 'year',
  'key', 'time', 'tempo', 'duration', 'capo', 'meta', 'sorttitle',
  'comment', 'c', 'comment_italic', 'ci', 'comment_box', 'cb', 'highlight',
  'chorus', 'new_page', 'np', 'new_physical_page', 'npp', 'column_break', 'colb', 'columns', 'col',
  'pagetype', 'titles', 'define', 'chord', 'transpose', 'image',
  'textfont', 'textsize', 'textcolour', 'textcolor', 'chordfont', 'chordsize', 'chordcolour', 'chordcolor',
  'tabfont', 'tabsize', 'tabcolour', 'tabcolor',
  'soc', 'eoc', 'sov', 'eov', 'sob', 'eob', 'sot', 'eot', 'sog', 'eog',
  // SongSelect exports add these
  'ccli', 'ccli_license', 'ccli_song_number', 'footer', 'publisher', 'admin',
])
// Typo targets for directives that change what's shown (unknown directives are otherwise
// ignored harmlessly, so they get no message).
const IMPORTANT_DIRECTIVES = ['title', 'subtitle', 'artist', 'comment', 'comment_italic', 'comment_box', 'chorus', 'capo', 'key', 'tempo']
const SECTION_ABBR: Record<string, string> = { c: 'chorus', v: 'verse', b: 'bridge', t: 'tab', g: 'grid' }
// tab/grid left out: too short — "tag" (a common worship section) is one letter from "tab".
const STANDARD_SECTIONS = ['chorus', 'verse', 'bridge']
const SKIP_SECTIONS = ['tab', 'grid']

// Custom sections ({start_of_intro}) are valid ChordPro, so only flag names that are a
// likely typo of a standard one ({start_of_chrous}).
// Up to 1 edit for short words, 2 for 6+ letters ("chrous" → chorus, but "ccli" ≠ "colb").
function nearMiss(name: string, targets: string[], skip: string[] = []): string | null {
  if (targets.includes(name) || skip.includes(name)) return null
  for (const target of targets) {
    const d: number[][] = Array.from({ length: name.length + 1 }, (_, i) => [i])
    for (let j = 1; j <= target.length; j++) d[0][j] = j
    for (let i = 1; i <= name.length; i++)
      for (let j = 1; j <= target.length; j++)
      {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (name[i - 1] === target[j - 1] ? 0 : 1))
        // swapped neighbours ("titel") count as one edit
        if (i > 1 && j > 1 && name[i - 1] === target[j - 2] && name[i - 2] === target[j - 1])
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
      }
    if (d[name.length][target.length] <= (target.length >= 6 ? 2 : 1)) return target
  }
  return null
}

// Root A–G (any case so "[am]" isn't flagged), no spaces or brackets. Annotations ([*Riff]),
// N.C. and simple rhythm marks are allowed.
const CHORD_RE = /^\(?[A-Ga-g][#b♯♭]?[^\s[\]]*\)?$/
const isChordOk = (c: string) =>
  c.startsWith('*') || /^(N\.?C\.?|x|%|\||\/|-)$/i.test(c) || CHORD_RE.test(c)

export function lintChordPro(text: string): ChordProWarning[] {
  const warnings: ChordProWarning[] = []
  let openSection: { name: string; line: number } | null = null
  const lines = text.split(/\r?\n/)

  lines.forEach((raw, i) => {
    const line = i + 1
    const t = raw.trim()
    if (!t || t.startsWith('#')) return

    if (t.startsWith('{')) {
      const m = t.match(/^\{\s*([A-Za-z_][\w-]*)/)
      if (!m) return // missing name / missing } — the parser reports those
      const name = m[1].toLowerCase()
      let section: string | null = null
      let isStart = false
      const long = name.match(/^(start|end)_of_(\w+)$/)
      const short = name.match(/^(s|e)o([cvbtg])$/)
      if (long) { isStart = long[1] === 'start'; section = long[2] }
      else if (short) { isStart = short[1] === 's'; section = SECTION_ABBR[short[2]] }
      else if (!KNOWN_DIRECTIVES.has(name) && !name.startsWith('x_')) {
        const guess = nearMiss(name, IMPORTANT_DIRECTIVES)
        if (guess) warnings.push({ line, severity: 'warning', message: `{${m[1]}} — did you mean {${guess}}? As written it's ignored.` })
      }
      if (section && isStart) {
        const guess = nearMiss(section, STANDARD_SECTIONS, SKIP_SECTIONS)
        if (guess) warnings.push({ line, severity: 'warning', message: `{start_of_${section}} — did you mean {start_of_${guess}}?` })
      }
      if (section) {
        if (isStart) {
          if (openSection) warnings.push({ line, severity: 'warning', message: `{start_of_${section}} starts before {start_of_${openSection.name}} (line ${openSection.line}) is ended.` })
          openSection = { name: section, line }
        } else if (!openSection) {
          warnings.push({ line, severity: 'warning', message: `{end_of_${section}} has no matching start.` })
        } else {
          if (openSection.name !== section) warnings.push({ line, severity: 'warning', message: `{end_of_${section}} ends a ${openSection.name} started on line ${openSection.line}.` })
          openSection = null
        }
      }
      return
    }

    // Tab and grid blocks are free-form — don't check brackets in them.
    if (openSection && (openSection.name === 'tab' || openSection.name === 'grid')) return

    let open = -1
    for (let p = 0; p < raw.length; p++) {
      const ch = raw[p]
      if (ch === '[') {
        if (open !== -1) { warnings.push({ line, severity: 'error', message: `A chord opened with [ isn't closed with ] before the next [.` }); return }
        open = p
      } else if (ch === ']') {
        if (open === -1) { warnings.push({ line, severity: 'error', message: `Stray ] with no [ before it.` }); return }
        const chord = raw.slice(open + 1, p).trim()
        if (!chord) warnings.push({ line, severity: 'warning', message: `Empty chord [].` })
        else if (!isChordOk(chord)) warnings.push({ line, severity: 'warning', message: `[${chord}] doesn't look like a chord.` })
        open = -1
      }
    }
    // An unclosed [ at the end of the line is a parser error — reported there.
  })

  // (cast: TS can't see the forEach callback reassigning openSection)
  const unclosed = openSection as { name: string; line: number } | null
  if (unclosed) warnings.push({ line: unclosed.line, severity: 'warning', message: `{start_of_${unclosed.name}} is never ended.` })
  return warnings
}
