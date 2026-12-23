'use client'

// An intro hook, read-only: the stave (redrawn in the plan's key when it differs) and a Play button.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { HookStave } from '@/components/ui/HookStave'
import { buildHook, playHook, readHook, semitonesBetween } from '@/lib/introHook'

interface HookDisplayProps {
  abc: string
  /** The key it is being played in (plan key). The hook is redrawn in this key. */
  displayKey?: string | null
}

export function HookDisplay({ abc, displayKey }: HookDisplayProps) {
  const model = useMemo(() => readHook(abc), [abc])
  const shift = model ? semitonesBetween(model.key, displayKey || model.key) : 0
  // Positions from the stored text (or a rebuild of it) map a playing note back to the stave.
  const built = useMemo(() => (model ? buildHook(model) : null), [model])
  const pieces = built?.pieces ?? []
  const [playing, setPlaying] = useState<number | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const stopRef = useRef<(() => void) | null>(null)

  useEffect(() => () => stopRef.current?.(), [])

  const toggle = () => {
    if (!model) return
    if (isPlaying) { stopRef.current?.(); stopRef.current = null; setIsPlaying(false); return }
    setIsPlaying(true)
    stopRef.current = playHook(model, shift, i => {
      setPlaying(i)
      if (i === null) setIsPlaying(false)
    })
  }

  const noteState = useCallback((startChar: number) => {
    if (playing === null) return null
    const p = pieces.find(x => startChar >= x.start && startChar < x.end)
    return p && p.i === playing ? 'playing' as const : null
  }, [playing, built])

  // Draw the same text the stave positions came from (the saved text may be from an older build of the editor).
  const drawn = built?.abc ?? abc

  return (
    <div className="hook-display">
      <HookStave abc={drawn} transpose={shift} noteState={noteState} />
      {model && model.notes.length > 0 && (
        <button type="button" className="btn btn-secondary btn-xs hook-play" onClick={toggle}>
          {isPlaying ? <><Square size={12} /> Stop</> : <><Play size={12} /> Play</>}
        </button>
      )}
    </div>
  )
}
