// Hooks: short melodies (a few bars: Intro, Link, Outro…) saved on a song arrangement, written with tap buttons and
// stored as ABC notation text (table song_hooks, several per arrangement). The editor's own note list is kept in the
// first line of that text as a comment ("%songstack-hook {json}"), so a hook can be reopened and edited;
// ABC readers ignore comment lines. See the project doc intro-hooks.md.

export type HookMeter = '4/4' | '3/4' | '2/4' | '6/8' | '12/8'
export const HOOK_METERS: HookMeter[] = ['4/4', '3/4', '2/4', '6/8', '12/8']
export const HOOK_BAR_CHOICES = [1, 2, 4, 8]
/** Suggested names; any name can be typed. */
export const HOOK_NAMES = ['Intro', 'Link', 'Instrumental', 'Outro', 'Riff', 'Turnaround', 'Ending']

/** One note or rest. d = written length in sixteenths (1 = sixteenth, 4 = quarter, 6 = dotted quarter…). */
export interface HookNote {
  p?: number   // MIDI pitch (60 = middle C). Missing on a rest.
  r?: 1        // rest
  d: number
  c?: string   // chord name shown above the note
  t?: 1        // tied to the next note (same pitch)
  ss?: 1       // a slur starts here
  se?: 1       // a slur ends here
  trip?: 1     // first of three equal notes played as a triplet
}

export interface HookModel {
  v: 1
  key: string        // written key, e.g. 'G', 'Bb', 'Em'
  meter: HookMeter
  bars: number
  tempo: number
  notes: HookNote[]
}

const MARK = '%songstack-hook '

// Key signatures: number of sharps (+) or flats (−). Minor keys use their relative major's signature.
const SIG: Record<string, number> = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6,
  Am: 0, Em: 1, Bm: 2, 'F#m': 3, 'C#m': 4, 'G#m': 5, Dm: -1, Gm: -2, Cm: -3, Fm: -4, Bbm: -5, Ebm: -6, Abm: -7,
}
const PC: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 }
const SHARP_ORDER = 'FCGDAEB'
const FLAT_ORDER = 'BEADGCF'
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
const FITS = [16, 12, 8, 6, 4, 3, 2, 1]
export const PLAIN_LENGTHS = [16, 8, 4, 2, 1]
export const LOWEST = 55   // G3
export const HIGHEST = 88  // E6

export function hookKey(k?: string | null): string {
  const n = (k || '').replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, '')
  return n in SIG ? n : 'C'
}

export function keySignature(key: string): Record<string, number> {
  const n = SIG[hookKey(key)]
  const m: Record<string, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0 }
  if (n > 0) for (let i = 0; i < n; i++) m[SHARP_ORDER[i]] = 1
  if (n < 0) for (let i = 0; i < -n; i++) m[FLAT_ORDER[i]] = -1
  return m
}

function tonic(key: string): number {
  const k = hookKey(key).replace(/m$/, '')
  return PC[k] ?? 0
}

/** Semitones to move a hook written in `from` so it sounds in `to` (−6…+6, nearest way). */
export function semitonesBetween(from?: string | null, to?: string | null): number {
  if (!from || !to) return 0
  const toKey = (to || '').replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, '').replace(/m$/, '')
  if (!(toKey in PC)) return 0
  let d = PC[toKey] - tonic(from)
  if (d > 6) d -= 12
  if (d < -6) d += 12
  return d
}

export function spell(p: number, key: string) {
  const names = SIG[hookKey(key)] >= 0 ? SHARP_NAMES : FLAT_NAMES
  const nm = names[((p % 12) + 12) % 12]
  return { L: nm[0], a: nm[1] === '#' ? 1 : nm[1] === 'b' ? -1 : 0, o: Math.floor(p / 12) - 1 }
}

export function noteName(p: number, key: string): string {
  const s = spell(p, key)
  return s.L + (s.a > 0 ? '♯' : s.a < 0 ? '♭' : '')
}

function letterToken(L: string, o: number): string {
  if (o >= 5) return L.toLowerCase() + "'".repeat(o - 5)
  return L + ','.repeat(Math.max(0, 4 - o))
}

export function barLength(meter: HookMeter): number {
  const [n, d] = meter.split('/').map(Number)
  return (n * 16) / d
}
export function beatLength(meter: HookMeter): number {
  return meter.endsWith('/8') ? 6 : 4
}
const compound = (meter: HookMeter) => meter.endsWith('/8')

/** The notes that are in a valid triplet: index → 0, 1 or 2. Drops `trip` marks that no longer fit. */
export function triplets(notes: HookNote[]): Record<number, number> {
  const T: Record<number, number> = {}
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]
    if (!n.trip) continue
    const a = notes[i + 1], b = notes[i + 2]
    if (a && b && a.d === n.d && b.d === n.d && PLAIN_LENGTHS.slice(1).includes(n.d) && !a.trip && !b.trip) {
      T[i] = 0; T[i + 1] = 1; T[i + 2] = 2; i += 2
    } else delete n.trip
  }
  return T
}

/** Where each note was written in the ABC text, so a click on the stave can be traced back to a note. */
export interface HookPiece { i: number; start: number; end: number }

export interface BuiltHook {
  abc: string           // full text to save (model comment + ABC)
  pieces: HookPiece[]   // positions in `abc`
  total: number         // sixteenths used
  capacity: number      // sixteenths available (bars × bar length)
  over: boolean
  crossesBar: boolean   // a triplet runs over a bar line
}

export function buildHook(model: HookModel): BuiltHook {
  const bl = barLength(model.meter), bt = beatLength(model.meter), ks = keySignature(model.key)
  const notes = model.notes.map(n => ({ ...n }))
  const T = triplets(notes)
  const cap = model.bars * bl
  const total = notes.reduce((a, n, i) => a + (i in T ? (n.d * 2) / 3 : n.d), 0)
  let pos = 0, out = '', acc: Record<string, number> = {}, crossesBar = false
  let prev: { st: number; len: number; r?: 1 } | null = null
  const pieces: HookPiece[] = []

  const emit = (n: HookNote, i: number, len: number, tieOn: boolean, first: boolean, last: boolean, role = -1, adv = len) => {
    const st = pos
    const beam = role > 0
      ? len < 4 && !n.r && !prev?.r
      : !!prev && role < 0 && !n.r && !prev.r && len < 4 && prev.len < 4 && Math.floor(prev.st / bt) === Math.floor(st / bt) && st % bl !== 0
    out += beam ? '' : ' '
    const start = out.length
    let t = ''
    if (role === 0) t += '(3'
    if (first && n.c) t += '"' + n.c.replace(/["\n]/g, '') + '"'
    if (first && n.ss) t += '('
    if (n.r) t += 'z'
    else {
      const s = spell(n.p ?? 60, model.key), id = s.L + s.o
      const cur = id in acc ? acc[id] : ks[s.L]
      if (cur !== s.a) { t += s.a > 0 ? '^' : s.a < 0 ? '_' : '='; acc[id] = s.a }
      t += letterToken(s.L, s.o)
    }
    if (len !== 1) t += len
    if (!n.r && tieOn) t += '-'
    if (last && n.se) t += ')'
    pieces.push({ i, start, end: start + t.length })
    out += t
    prev = { st, len: role === 2 ? 99 : len, r: n.r }
    if (adv && Math.floor(pos / bl) !== Math.floor((pos + adv - 1) / bl)) crossesBar = true
    pos += adv
    if (adv && pos % bl === 0) { out += ' |'; acc = {}; prev = null }
  }

  notes.forEach((n, i) => {
    if (i in T) {
      const role = T[i]
      emit(n, i, n.d, !n.r && !!n.t && i < notes.length - 1, true, true, role, role === 2 ? n.d * 2 : 0)
      return
    }
    let rem = n.d, first = true
    while (rem > 0) {
      const room = bl - (pos % bl)
      let left = Math.min(rem, room)
      while (left > 0) {
        const f = FITS.find(x => x <= left && (!compound(model.meter) || pos % bt === 0 || x <= bt - (pos % bt) || x <= 2))
        const len = f || 1
        left -= len; rem -= len
        const last = rem === 0
        emit(n, i, len, !last || (!!n.t && i < notes.length - 1), first, last)
        first = false
      }
    }
  })

  // Fill the rest of the hook with rests, so the bar count shows.
  const end = Math.max(cap, Math.ceil(pos / bl) * bl)
  while (pos < end) {
    let left = bl - (pos % bl)
    while (left > 0) {
      const f = FITS.find(x => x <= left && (pos % bt === 0 || x <= bt - (pos % bt))) || 1
      out += ' z' + (f === 1 ? '' : f)
      pos += f; left -= f
    }
    if (pos % bl === 0) out += ' |'
  }
  out = out.replace(/\s*\|?\s*$/, '') + ' |]'

  const json = JSON.stringify({ ...model, notes })
  const head = `${MARK}${json}\nX:1\nM:${model.meter}\nL:1/16\nQ:${compound(model.meter) ? '3/8' : '1/4'}=${model.tempo}\nK:${hookKey(model.key)}\n`
  const lead = out.length - out.trimStart().length
  const off = head.length - lead
  return {
    abc: head + out.trim() + '\n',
    pieces: pieces.map(p => ({ i: p.i, start: p.start + off, end: p.end + off })),
    total, capacity: cap, over: total > cap, crossesBar,
  }
}

/** The editor's note list from saved hook text, or null if the text wasn't made by the editor. */
export function readHook(abc?: string | null): HookModel | null {
  if (!abc) return null
  const line = abc.split('\n').find(l => l.startsWith(MARK))
  if (!line) return null
  try {
    const m = JSON.parse(line.slice(MARK.length))
    if (!m || !Array.isArray(m.notes)) return null
    return {
      v: 1,
      key: hookKey(m.key),
      meter: HOOK_METERS.includes(m.meter) ? m.meter : '4/4',
      bars: HOOK_BAR_CHOICES.includes(m.bars) ? m.bars : 2,
      tempo: Number.isFinite(m.tempo) ? Math.min(300, Math.max(20, m.tempo)) : 80,
      notes: m.notes.filter((n: HookNote) => n && Number.isFinite(n.d) && n.d > 0 && (n.r || Number.isFinite(n.p))),
    }
  } catch {
    return null
  }
}

/** The text abcjs should draw: the saved text without the editor's comment line. */
export function abcForDisplay(abc: string): string {
  return abc.split('\n').filter(l => !l.startsWith(MARK)).join('\n')
}

export function newHook(key?: string | null, timeSignature?: string | null, tempo?: number | null): HookModel {
  const meter = (HOOK_METERS as string[]).includes(timeSignature || '') ? (timeSignature as HookMeter) : '4/4'
  return { v: 1, key: hookKey(key), meter, bars: 2, tempo: tempo && tempo >= 20 && tempo <= 300 ? tempo : 80, notes: [] }
}

/** Trial: which churches can add and edit hooks. NEXT_PUBLIC_HOOK_TRIAL_CHURCHES = comma-separated church ids, or *. */
export function hookEditingEnabled(churchId?: string | null): boolean {
  const list = (process.env.NEXT_PUBLIC_HOOK_TRIAL_CHURCHES || '').split(',').map(s => s.trim()).filter(Boolean)
  if (list.includes('*')) return true
  return !!churchId && list.includes(churchId)
}

// ── Sound ────────────────────────────────────────────────────────────────────
let audio: AudioContext | null = null
function context(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (!audio) {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!C) return null
    audio = new C()
  }
  if (audio.state === 'suspended') audio.resume()
  return audio
}

export function playTone(p: number, dur: number, when?: number) {
  const c = context()
  if (!c) return
  const t = when ?? c.currentTime
  const f = 440 * 2 ** ((p - 69) / 12)
  const g = c.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(0.22, t + 0.01)
  g.gain.exponentialRampToValueAtTime(0.06, t + Math.min(0.25, dur * 0.5))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08)
  g.connect(c.destination)
  ;([['triangle', 1, 1], ['sine', 2, 0.25]] as const).forEach(([type, mult, level]) => {
    const o = c.createOscillator()
    o.type = type
    o.frequency.value = f * mult
    const og = c.createGain()
    og.gain.value = level
    o.connect(og).connect(g)
    o.start(t)
    o.stop(t + dur + 0.1)
  })
}

/** Plays the hook; onNote(i) as each note starts, onNote(null) at the end. Returns a stop function. */
export function playHook(model: HookModel, semitones: number, onNote: (i: number | null) => void): () => void {
  const c = context()
  if (!c) return () => {}
  const timers: ReturnType<typeof setTimeout>[] = []
  const per = 60 / model.tempo / (compound(model.meter) ? 6 : 4)
  const T = triplets(model.notes)
  let t = c.currentTime + 0.08
  let held: { p: number; start: number; len: number } | null = null
  model.notes.forEach((n, i) => {
    const len = n.d * per * (i in T ? 2 / 3 : 1)
    const start = t
    if (!n.r && n.p !== undefined) {
      if (held && held.p === n.p) held.len += len
      else held = { p: n.p, start, len }
      const next = model.notes[i + 1]
      if (!n.t || !next || next.p !== n.p) { playTone(held.p + semitones, held.len * 0.95, held.start); held = null }
    } else held = null
    timers.push(setTimeout(() => onNote(i), (start - c.currentTime) * 1000))
    t += len
  })
  timers.push(setTimeout(() => onNote(null), (t - c.currentTime) * 1000 + 100))
  return () => { timers.forEach(clearTimeout); onNote(null) }
}
