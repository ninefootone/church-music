'use client'

// Draws an intro hook (ABC text) as a stave with abcjs. Loaded on demand so pages without a hook don't pay for it.
// See lib/introHook.ts and the project doc intro-hooks.md.
import { useEffect, useRef, useState } from 'react'
import { abcForDisplay } from '@/lib/introHook'

type Abcjs = typeof import('abcjs')
let abcjsPromise: Promise<Abcjs> | null = null
const loadAbcjs = () => (abcjsPromise ??= import('abcjs').then(m => ((m as unknown as { default?: Abcjs }).default ?? m)))

/** A PNG (data URL) of the hook, black on white, for the iPad/Mac/iPhone app — it can't draw ABC itself.
 *  Drawn in the hook's own key. Returns null if the browser can't make one. */
export async function hookPicture(abc: string, bars: number): Promise<string | null> {
  const abcjs = await loadAbcjs()
  const width = Math.min(1100, 160 + bars * 190)
  const host = document.createElement('div')
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width + 40}px;background:#fff`
  document.body.appendChild(host)
  try {
    abcjs.renderAbc(host, abcForDisplay(abc), {
      staffwidth: width, paddingtop: 8, paddingbottom: 8, paddingleft: 8, paddingright: 8, foregroundColor: '#000000',
    })
    const svg = host.querySelector('svg')
    if (!svg) return null
    const box = svg.getBoundingClientRect()
    const w = Math.ceil(box.width), h = Math.ceil(box.height)
    if (!w || !h) return null
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    svg.setAttribute('width', String(w))
    svg.setAttribute('height', String(h))
    const xml = new XMLSerializer().serializeToString(svg)
    const img = new Image()
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml)
    await img.decode()
    const scale = 2
    const canvas = document.createElement('canvas')
    canvas.width = w * scale
    canvas.height = h * scale
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } catch {
    return null
  } finally {
    host.remove()
  }
}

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
