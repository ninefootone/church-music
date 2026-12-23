'use client'

// Draws an intro hook (ABC text) as a stave with abcjs. Loaded on demand so pages without a hook don't pay for it.
// See lib/introHook.ts and the project doc intro-hooks.md.
import { useEffect, useRef, useState } from 'react'
import { abcForDisplay } from '@/lib/introHook'

type Abcjs = typeof import('abcjs')
let abcjsPromise: Promise<Abcjs> | null = null
const loadAbcjs = () => (abcjsPromise ??= import('abcjs').then(m => ((m as unknown as { default?: Abcjs }).default ?? m)))

interface HookStaveProps {
  abc: string
  /** Semitones to redraw the hook in another key (the plan's key). */
  transpose?: number
  /** Light notes for a dark background. */
  dark?: boolean
  /** Editor only: a note on the stave was clicked (startChar = its position in `abc`). */
  onNoteClick?: (startChar: number, shiftKey: boolean) => void
  /** Editor/playback: how to colour the note written at this position. */
  noteState?: (startChar: number) => 'selected' | 'playing' | null
  label?: string
}

export function HookStave({ abc, transpose = 0, dark, onNoteClick, noteState, label }: HookStaveProps) {
  const ref = useRef<HTMLDivElement>(null)
  const shift = useRef(false)
  const [width, setWidth] = useState(0)
  const [failed, setFailed] = useState(false)
  // abc as drawn has the editor's comment line removed: positions abcjs reports are shifted by its length.
  const offset = abc.length - abcForDisplay(abc).length

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const el = ref.current
    if (!el || !width) return
    let cancelled = false
    loadAbcjs().then(abcjs => {
      if (cancelled || !ref.current) return
      const tunes = abcjs.renderAbc(ref.current, abcForDisplay(abc), {
        add_classes: true,
        staffwidth: Math.max(260, Math.min(900, width - 30)),
        paddingtop: 6, paddingbottom: 6, paddingleft: 4, paddingright: 4,
        visualTranspose: transpose,
        foregroundColor: dark ? '#e9eef2' : '#1a2530',
        selectionColor: '#e4572e',
        clickListener: onNoteClick
          ? (elem: { startChar?: number }) => { if (elem.startChar !== undefined) onNoteClick(elem.startChar + offset, shift.current) }
          : undefined,
      })
      if (!noteState) return
      const tune = tunes[0] as unknown as { lines?: { staff?: { voices?: { el_type?: string; startChar: number; abselem?: { elemset?: Element[] } }[][] }[] }[] }
      tune.lines?.forEach(l => l.staff?.forEach(s => s.voices?.forEach(v => v.forEach(e => {
        if (e.el_type !== 'note' || !e.abselem?.elemset) return
        const state = noteState(e.startChar + offset)
        e.abselem.elemset.forEach(node => {
          node.classList.toggle('hook-note-selected', state === 'selected')
          node.classList.toggle('hook-note-playing', state === 'playing')
        })
      }))))
    }).catch(() => setFailed(true))
    return () => { cancelled = true }
  }, [abc, transpose, dark, width, onNoteClick, noteState, offset])

  if (failed) return <p className="text-muted text-sm">The hook couldn&apos;t be drawn. Try reloading the page.</p>
  return (
    <div
      ref={ref}
      className={`hook-stave${dark ? ' hook-stave--dark' : ''}${onNoteClick ? ' hook-stave--edit' : ''}`}
      aria-label={label || 'Intro hook notation'}
      onPointerDownCapture={e => { shift.current = e.shiftKey }}
    />
  )
}
