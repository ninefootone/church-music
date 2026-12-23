'use client'

// Write or edit one of an arrangement's hooks (Intro, Link, Outro…): tap piano keys and note lengths, the stave draws
// itself. Saved as ABC text in song_hooks, with a picture for the app. See lib/introHook.ts and the project doc
// intro-hooks.md.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { X, Play, Square, Undo2, ChevronUp, ChevronDown } from 'lucide-react'
import api from '@/lib/api'
import type { SongHook } from '@/types'
import { KEYS } from '@/lib/keys'
import { HookStave, hookPicture } from '@/components/ui/HookStave'
import {
  HookModel, HookNote, HookMeter, HOOK_METERS, HOOK_BAR_CHOICES, HOOK_NAMES, PLAIN_LENGTHS, LOWEST, HIGHEST,
  buildHook, readHook, newHook, noteName, keySignature, triplets, playHook, playTone, barLength, hookKey,
} from '@/lib/introHook'

interface HookEditorModalProps {
  songId: string
  /** null = the song's main arrangement */
  arrangementId: string | null
  arrangementName: string
  /** Omit to add a new hook. */
  hook?: SongHook
  /** Names already used on this arrangement (to suggest the next one). */
  usedNames: string[]
  defaults: { key: string | null; timeSignature: string | null; tempo: number | null }
  onClose: () => void
  onSaved: () => void
}

const LENGTHS = [
  { u: 16, name: 'Whole note', k: '1' },
  { u: 8, name: 'Half note', k: '2' },
  { u: 4, name: 'Quarter note', k: '3' },
  { u: 2, name: 'Eighth note', k: '4' },
  { u: 1, name: 'Sixteenth note', k: '5' },
]
const BLACK = [1, 3, 6, 8, 10]
const SHARP_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const LETTER_PC: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }
const PIANO_LOW = 60, PIANO_HIGH = 84

function LengthIcon({ u }: { u: number }) {
  const filled = u <= 4, stem = u < 16, flags = u === 2 ? 1 : u === 1 ? 2 : 0
  return (
    <svg viewBox="0 0 22 30" width="15" height="21" aria-hidden="true">
      <ellipse cx="8" cy="24" rx="6" ry="4.2" transform="rotate(-20 8 24)" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" />
      {stem && <line x1="13.3" y1="23" x2="13.3" y2="3" stroke="currentColor" strokeWidth="1.8" />}
      {Array.from({ length: flags }, (_, f) => (
        <path key={f} d={`M13.3 ${3 + f * 6} q6 3 5 10`} fill="none" stroke="currentColor" strokeWidth="1.8" />
      ))}
    </svg>
  )
}

export function HookEditorModal({ songId, arrangementId, arrangementName, hook, usedNames, defaults, onClose, onSaved }: HookEditorModalProps) {
  const [model, setModel] = useState<HookModel>(() =>
    readHook(hook?.abc) ?? newHook(defaults.key, defaults.timeSignature, defaults.tempo))
  const [name, setName] = useState(() => hook?.name
    ?? HOOK_NAMES.find(n => !usedNames.some(u => u.toLowerCase() === n.toLowerCase())) ?? '')
  const [sel, setSel] = useState<[number, number] | null>(null)
  const anchor = useRef<number | null>(null)
  // Length buttons change the selected notes only when the user picked them (clicked or arrowed to them);
  // right after adding a note they set the length of the NEXT note.
  const [picked, setPicked] = useState(false)
  const [cur, setCur] = useState(4)
  const [dotted, setDotted] = useState(false)
  const [undo, setUndo] = useState<HookModel[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [playing, setPlaying] = useState<number | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const stopRef = useRef<(() => void) | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const keyOptions = useMemo(() => KEYS.filter(k => hookKey(k) === k), [])

  const built = useMemo(() => buildHook(model), [model])
  const notes = model.notes

  useEffect(() => () => stopRef.current?.(), [])

  /** Change the hook, keeping an undo step. */
  const change = (fn: (m: HookModel) => HookModel) => {
    setUndo(u => [...u.slice(-99), model])
    setModel(m => fn({ ...m, notes: m.notes.map(n => ({ ...n })) }))
    setMessage(null)
  }

  const len = (u: number, dot: boolean) => (dot && u > 1 ? u * 1.5 : u)

  const addNote = (p: number | null) => {
    const n: HookNote = p === null ? { r: 1, d: len(cur, dotted) } : { p, d: len(cur, dotted) }
    const at = sel ? sel[1] + 1 : notes.length
    change(m => { m.notes.splice(at, 0, n); return m })
    setSel([at, at]); anchor.current = at; setPicked(false)
    if (p !== null) playTone(p, 0.35)
  }

  /** A key (or Rest) when one note is picked changes that note; otherwise it adds a new note after the selection. */
  const tapPitch = (p: number | null) => {
    if (!(picked && sel && sel[0] === sel[1])) return addNote(p)
    const i = sel[0]
    change(m => {
      const n = m.notes[i]
      if (p === null) { n.r = 1; delete n.p; delete n.t }
      else { delete n.r; n.p = p }
      // A tie only joins notes of the same pitch.
      if (n.t && m.notes[i + 1]?.p !== n.p) delete n.t
      if (m.notes[i - 1]?.t && m.notes[i - 1].p !== n.p) delete m.notes[i - 1].t
      return m
    })
    if (p !== null) playTone(p, 0.35)
  }

  const setLength = (u: number) => {
    setCur(u)
    if (sel && picked) change(m => { for (let i = sel[0]; i <= sel[1]; i++) m.notes[i].d = len(u, dotted); return m })
  }

  const toggleDotted = () => {
    const next = !dotted
    setDotted(next)
    if (sel && picked) change(m => {
      for (let i = sel[0]; i <= sel[1]; i++) {
        const n = m.notes[i]
        const base = PLAIN_LENGTHS.find(b => b === n.d || b * 1.5 === n.d) ?? n.d
        n.d = len(base, next)
      }
      return m
    })
  }

  const tie = () => {
    if (!sel) return
    const i = sel[1], n = notes[i], next = notes[i + 1]
    if (n.t) return change(m => { delete m.notes[i].t; return m })
    if (n.r || !next || next.r || next.p !== n.p) {
      setMessage('A tie joins a note to the next note of the same pitch. For different notes, select both and press Slur.')
      return
    }
    change(m => { m.notes[i].t = 1; return m })
  }

  const slur = () => {
    if (!sel) return
    if (sel[0] === sel[1]) { setMessage('Shift-click to select two or more notes, then press Slur.'); return }
    change(m => {
      const a = m.notes[sel[0]], b = m.notes[sel[1]]
      if (a.ss && b.se) { delete a.ss; delete b.se; return m }
      for (let i = sel[0]; i <= sel[1]; i++) { delete m.notes[i].ss; delete m.notes[i].se }
      a.ss = 1; b.se = 1
      return m
    })
  }

  const triplet = () => {
    if (!sel) return
    const T = triplets(notes.map(n => ({ ...n })))
    let a = sel[0]
    if (a in T) {
      a -= T[a]
      return change(m => { delete m.notes[a].trip; return m })
    }
    const count = sel[1] - sel[0] + 1
    if (count !== 1 && count !== 3) { setMessage('Select three notes (or the first of three), then press Triplet.'); return }
    const group = notes.slice(a, a + 3)
    if (group.length < 3 || !group.every(n => n.d === group[0].d) || !PLAIN_LENGTHS.slice(1).includes(group[0].d)) {
      setMessage('A triplet needs three notes of the same plain length, such as three eighth notes.')
      return
    }
    change(m => { m.notes[a].trip = 1; return m })
    setSel([a, a + 2])
  }

  const move = (d: number) => {
    if (!sel) return
    change(m => {
      for (let i = sel[0]; i <= sel[1]; i++) {
        const n = m.notes[i]
        if (!n.r && n.p !== undefined) n.p = Math.max(LOWEST, Math.min(HIGHEST, n.p + d))
      }
      return m
    })
    const n = notes[sel[0]]
    if (!n.r && n.p !== undefined) playTone(Math.max(LOWEST, Math.min(HIGHEST, n.p + d)), 0.3)
  }

  const remove = () => {
    if (!sel) return
    const [a, b] = sel
    change(m => {
      if (m.notes[a - 1]?.t) delete m.notes[a - 1].t
      const slurTouched = m.notes.slice(a, b + 1).some(n => n.ss || n.se)
      m.notes.splice(a, b - a + 1)
      if (slurTouched) m.notes.forEach(n => { delete n.ss; delete n.se })
      return m
    })
    const left = notes.length - (b - a + 1)
    if (!left) setSel(null)
    else { const i = Math.max(0, Math.min(a - 1, left - 1)); setSel([i, i]); anchor.current = i }
  }

  const doUndo = () => {
    if (!undo.length) return
    setModel(undo[undo.length - 1])
    setUndo(u => u.slice(0, -1))
    setSel(null); setMessage(null)
  }

  const setChord = (v: string) => {
    if (!sel) return
    const i = sel[0]
    setModel(m => {
      const next = { ...m, notes: m.notes.map(n => ({ ...n })) }
      if (v.trim()) next.notes[i].c = v.slice(0, 12)
      else delete next.notes[i].c
      return next
    })
  }

  const play = () => {
    if (isPlaying) { stopRef.current?.(); stopRef.current = null; setIsPlaying(false); return }
    if (!notes.length) return
    setIsPlaying(true)
    stopRef.current = playHook(model, 0, i => { setPlaying(i); if (i === null) setIsPlaying(false) })
  }

  // abcjs can report a note's position a little early (e.g. on the space after a bar line: "| G12" gives the
  // space), so take the first note that ends after it rather than one that strictly contains it.
  const pieceAt = useCallback((c: number) => built.pieces.find(p => c < p.end), [built])

  const onNoteClick = useCallback((startChar: number, shiftKey: boolean) => {
    const p = pieceAt(startChar)
    if (!p) return
    setPicked(true); setMessage(null)
    setSel(s => {
      if (shiftKey && s) {
        const a = anchor.current ?? s[0]
        return [Math.min(a, p.i), Math.max(a, p.i)]
      }
      anchor.current = p.i
      return [p.i, p.i]
    })
  }, [pieceAt])

  const noteState = useCallback((startChar: number) => {
    const p = pieceAt(startChar)
    if (!p) return null
    if (playing !== null) return p.i === playing ? 'playing' as const : null
    return sel && p.i >= sel[0] && p.i <= sel[1] ? 'selected' as const : null
  }, [pieceAt, sel, playing])

  const onKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement
    if (target.matches('input, select, textarea')) return
    const k = e.key.toLowerCase()
    if ((e.metaKey || e.ctrlKey) && k === 'z') { e.preventDefault(); return doUndo() }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (k in LETTER_PC) {
      e.preventDefault()
      const ks = keySignature(model.key), L = k.toUpperCase()
      let ref = 67
      for (let i = sel ? sel[1] : notes.length - 1; i >= 0; i--) { const n = notes[i]; if (!n.r && n.p !== undefined) { ref = n.p; break } }
      let best: number | null = null
      for (let o = 3; o <= 6; o++) {
        const p = 12 * (o + 1) + LETTER_PC[k] + ks[L]
        if (p < LOWEST || p > HIGHEST) continue
        if (best === null || Math.abs(p - ref) < Math.abs(best - ref)) best = p
      }
      if (best !== null) tapPitch(best)
      return
    }
    const l = LENGTHS.find(x => x.k === k)
    if (l) { e.preventDefault(); return setLength(l.u) }
    if (k === 'arrowup' && sel) { e.preventDefault(); return move(1) }
    if (k === 'arrowdown' && sel) { e.preventDefault(); return move(-1) }
    if ((k === 'arrowleft' || k === 'arrowright') && notes.length) {
      e.preventDefault()
      let i = sel ? (k === 'arrowleft' ? sel[0] - 1 : sel[1] + 1) : (k === 'arrowleft' ? notes.length - 1 : 0)
      i = Math.max(0, Math.min(notes.length - 1, i))
      setPicked(true)
      if (e.shiftKey && sel) { const a = anchor.current ?? sel[0]; setSel([Math.min(a, i), Math.max(a, i)]) }
      else { setSel([i, i]); anchor.current = i }
      return
    }
    if ((k === 'backspace' || k === 'delete') && sel) { e.preventDefault(); return remove() }
    if (k === 't') return tie()
    if (k === 's') return slur()
    if (k === 'y') return triplet()
    if (k === 'r') { e.preventDefault(); return tapPitch(null) }
    if (k === 'enter' && picked && sel) { e.preventDefault(); return setPicked(false) }
    if (k === '.') return toggleDotted()
    if (k === ' ' && target.tagName !== 'BUTTON') { e.preventDefault(); return play() }
    if (k === 'escape') { e.preventDefault(); if (sel) setSel(null); else onClose() }
  }

  const save = async () => {
    if (!name.trim()) { setError('Give the hook a name, e.g. Intro.'); return }
    setSaving(true); setError(null)
    try {
      // A picture of the stave goes with it, for the iPad/Mac/iPhone app. Saving still works without one.
      const png = await hookPicture(built.abc, model.bars).catch(() => null)
      const body = { arrangement_id: arrangementId, name: name.trim(), abc: built.abc, png }
      if (hook) await api.put(`/api/songs/${songId}/hooks/${hook.id}`, body)
      else await api.post(`/api/songs/${songId}/hooks`, body)
      onSaved()
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to save the hook')
      setSaving(false)
    }
  }

  const removeHook = async () => {
    if (!hook) return
    setSaving(true); setError(null)
    try {
      await api.delete(`/api/songs/${songId}/hooks/${hook.id}`)
      onSaved()
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to remove the hook')
      setSaving(false)
    }
  }

  const status = (() => {
    if (message) return { warn: true, text: message }
    if (built.crossesBar) return { warn: true, text: 'A triplet runs over a bar line. Move it so it sits inside one bar.' }
    if (built.over) return { warn: true, text: `The notes fill ${Math.ceil(built.total / barLength(model.meter))} bars but the hook is set to ${model.bars}. Add bars or shorten some notes.` }
    if (sel) {
      const n = notes[sel[0]]
      if (!n) return { warn: false, text: '' }
      if (sel[0] !== sel[1]) return { warn: false, text: `Selected ${sel[1] - sel[0] + 1} notes` }
      const inTrip = sel[0] in triplets(notes.map(x => ({ ...x })))
      const what = `Selected: ${n.r ? 'rest' : noteName(n.p!, model.key)}${n.t ? ' (tied to next)' : ''}${inTrip ? ' · in a triplet' : ''}${n.c ? ` · chord ${n.c}` : ''}`
      return { warn: false, text: picked ? `${what}. Tap a key to change it, or press Add after to add new notes after it.` : `${what}. Tap a key to add the next note.` }
    }
    if (!notes.length) return { warn: false, text: 'Tap a key on the keyboard to add the first note.' }
    return { warn: false, text: 'Click a note on the stave to change it.' }
  })()

  const whites: number[] = []
  for (let p = PIANO_LOW; p <= PIANO_HIGH; p++) if (!BLACK.includes(p % 12)) whites.push(p)
  const w = 100 / whites.length
  const selNote = sel && sel[0] === sel[1] ? notes[sel[0]] : null

  return (
    <div className="modal-overlay modal-overlay--front">
      <div onClick={onClose} className="modal-backdrop" />
      <div className="modal-panel modal-panel--wide hook-editor" onKeyDown={onKeyDown}>
        <div className="modal-header">
          <h2 className="modal-title">{hook ? 'Edit hook' : 'Add hook'} — {arrangementName}</h2>
          <button onClick={onClose} className="modal-close" aria-label="Close"><X size={20} /></button>
        </div>
        <div className="modal-form">
          <div className="hook-settings">
            <label className="hook-field hook-field--name"><span className="label">Name</span>
              <input className="input" type="text" list="hook-names" value={name} maxLength={40} placeholder="e.g. Intro"
                onChange={e => setName(e.target.value)} autoComplete="off" />
              <datalist id="hook-names">{HOOK_NAMES.map(n => <option key={n} value={n} />)}</datalist>
            </label>
            <label className="hook-field"><span className="label">Key</span>
              <select className="input" value={model.key} onChange={e => change(m => ({ ...m, key: e.target.value }))}>
                {keyOptions.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label className="hook-field"><span className="label">Time</span>
              <select className="input" value={model.meter} onChange={e => change(m => ({ ...m, meter: e.target.value as HookMeter }))}>
                {HOOK_METERS.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="hook-field"><span className="label">Bars</span>
              <select className="input" value={model.bars} onChange={e => change(m => ({ ...m, bars: Number(e.target.value) }))}>
                {HOOK_BAR_CHOICES.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
            </label>
            <label className="hook-field"><span className="label">Tempo</span>
              <input className="input" type="number" min={20} max={300} value={model.tempo}
                onChange={e => { const v = Number(e.target.value); if (v >= 20 && v <= 300) setModel(m => ({ ...m, tempo: v })) }} />
            </label>
          </div>

          <HookStave abc={built.abc} onNoteClick={onNoteClick} noteState={noteState}
            label="The hook. Click a note to select it; shift-click to select several." />
          <p className={`hook-status${status.warn ? ' hook-status--warn' : ''}`} role="status">{status.text}</p>

          <div className="hook-tools" role="toolbar" aria-label="Note tools">
            <div className="hook-tool-group" aria-label="Note length">
              {LENGTHS.map(l => (
                <button key={l.u} type="button" className={`hook-btn${cur === l.u ? ' is-on' : ''}`}
                  aria-pressed={cur === l.u} aria-label={l.name} title={`${l.name} (${l.k})`} onClick={() => setLength(l.u)}>
                  <LengthIcon u={l.u} />
                </button>
              ))}
            </div>
            <div className="hook-tool-group">
              <button type="button" className={`hook-btn${dotted ? ' is-on' : ''}`} aria-pressed={dotted} title="Dotted (.)" onClick={toggleDotted}>Dotted</button>
              <button type="button" className="hook-btn" title="Add a rest, or turn the selected note into a rest (R)" onClick={() => tapPitch(null)}>Rest</button>
            </div>
            <div className="hook-tool-group">
              <button type="button" className="hook-btn" disabled={!sel} title="Tie to the next note of the same pitch (T)" onClick={tie}>Tie</button>
              <button type="button" className="hook-btn" disabled={!sel} title="Slur over the selected notes (S)" onClick={slur}>Slur</button>
              <button type="button" className="hook-btn" disabled={!sel} title="Make three selected notes a triplet (Y)" onClick={triplet}>Triplet</button>
            </div>
            <div className="hook-tool-group">
              <button type="button" className="hook-btn" disabled={!sel} aria-label="Up a semitone" title="Up a semitone (↑)" onClick={() => move(1)}><ChevronUp size={15} /></button>
              <button type="button" className="hook-btn" disabled={!sel} aria-label="Down a semitone" title="Down a semitone (↓)" onClick={() => move(-1)}><ChevronDown size={15} /></button>
              <button type="button" className="hook-btn" disabled={!sel} title="Delete selected (Backspace)" onClick={remove}>Delete</button>
              <button type="button" className="hook-btn" disabled={!undo.length} title="Undo (Ctrl/⌘ Z)" onClick={doUndo}><Undo2 size={14} /> Undo</button>
            </div>
            <div className="hook-tool-group">
              <button type="button" className="hook-btn" disabled={!(picked && sel)} title="Add new notes after the selected one (Return)"
                onClick={() => { setPicked(false); setMessage(null) }}>Add after</button>
            </div>
          </div>

          <div className="hook-row">
            <label className="hook-field"><span className="label">Chord above the selected note</span>
              <input className="input" type="text" placeholder={selNote ? 'e.g. G or Em7' : 'Select a note first'} disabled={!selNote}
                value={selNote?.c || ''} onChange={e => setChord(e.target.value)} maxLength={12} autoComplete="off" />
            </label>
            <button type="button" className="btn btn-secondary hook-play" onClick={play} disabled={!notes.length}>
              {isPlaying ? <><Square size={14} /> Stop</> : <><Play size={14} /> Play</>}
            </button>
          </div>

          <div className="hook-piano" aria-label="Keyboard: tap a key to add a note">
            <div className="hook-piano-keys">
              {Array.from({ length: PIANO_HIGH - PIANO_LOW + 1 }, (_, k) => {
                const p = PIANO_LOW + k
                const black = BLACK.includes(p % 12)
                const wi = whites.indexOf(black ? p - 1 : p)
                const name = SHARP_LABELS[p % 12]
                return (
                  <button key={p} type="button"
                    className={`hook-key ${black ? 'hook-key--black' : 'hook-key--white'}${p === 60 ? ' hook-key--middle' : ''}`}
                    style={{ left: `${black ? (wi + 1) * w - w * 0.32 : wi * w}%`, width: `${black ? w * 0.64 : w}%` }}
                    aria-label={`Add ${name.replace('#', ' sharp')}${Math.floor(p / 12) - 1}`}
                    onClick={() => tapPitch(p)}>
                    {!black && (name + (p % 12 === 0 ? Math.floor(p / 12) - 1 : ''))}
                  </button>
                )
              })}
            </div>
          </div>
          <p className="text-muted text-sm">
            Tap a key to add a note, using the chosen length. To change a note, click it on the stave, then tap a key
            or a length. Press Add after to go back to adding notes from there. Shortcuts: A–G notes, 1–5 lengths, ↑↓
            move a note, ←→ move along, Return add after, T tie, S slur, Y triplet, R rest, Space play.
          </p>

          {error && <p className="input-error">{error}</p>}

          <div className="modal-footer modal-footer--bordered hook-footer">
            {hook && (confirmRemove ? (
              <span className="hook-remove-confirm">
                Remove this hook?
                <button type="button" className="btn btn-danger btn-xs" disabled={saving} onClick={removeHook}>Remove</button>
                <button type="button" className="btn btn-secondary btn-xs" onClick={() => setConfirmRemove(false)}>Keep</button>
              </span>
            ) : (
              <button type="button" className="btn btn-secondary btn-danger-text" onClick={() => setConfirmRemove(true)}>Remove hook</button>
            ))}
            <span className="hook-footer-spacer" />
            <button type="button" onClick={onClose} className="btn btn-secondary">Cancel</button>
            <button type="button" className="btn btn-primary" disabled={saving || !notes.length || built.over || built.crossesBar}
              onClick={save}>
              {saving ? 'Saving…' : 'Save hook'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
