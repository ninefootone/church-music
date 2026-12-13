'use client'

import { useState, useEffect } from 'react'
import { format, parseISO, subDays, subMonths, startOfYear, endOfYear, subYears } from 'date-fns'
import { useChurch } from '@/context/ChurchContext'
import api from '@/lib/api'

// Date range for stats + CCLI export. Both ends inclusive, as YYYY-MM-DD.
// Plans after today are never counted (the backend caps `to` at today).
type Range = { from: string; to: string }

const ymd = (d: Date) => format(d, 'yyyy-MM-dd')
const nice = (s: string) => format(parseISO(s), 'd MMM yyyy')
const ukDate = (s: string) => format(parseISO(s), 'dd/MM/yyyy')

const PRESETS: { id: string; label: string; range: () => Range }[] = [
  { id: '30d',  label: '30 days',       range: () => ({ from: ymd(subDays(new Date(), 30)), to: ymd(new Date()) }) },
  { id: '90d',  label: '90 days',       range: () => ({ from: ymd(subDays(new Date(), 90)), to: ymd(new Date()) }) },
  { id: '6m',   label: '6 months',      range: () => ({ from: ymd(subMonths(new Date(), 6)), to: ymd(new Date()) }) },
  { id: '12m',  label: '12 months',     range: () => ({ from: ymd(subMonths(new Date(), 12)), to: ymd(new Date()) }) },
  { id: 'year', label: 'This year',     range: () => ({ from: ymd(startOfYear(new Date())), to: ymd(new Date()) }) },
  { id: 'last', label: 'Last year',     range: () => {
      const d = subYears(new Date(), 1)
      return { from: ymd(startOfYear(d)), to: ymd(endOfYear(d)) }
    } },
]

export default function StatsPage() {
  const { church, isAdmin } = useChurch()
  const [stats, setStats] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [preset, setPreset] = useState<string | null>('12m')
  const [range, setRange] = useState<Range>(PRESETS[3].range())
  const [missingCcli, setMissingCcli] = useState<{ title: string; times_used: number }[]>([])
  const today = ymd(new Date())
  const rangeValid = !!range.from && !!range.to && range.from <= range.to

  useEffect(() => {
    if (!church || !rangeValid) return
    setLoading(true)
    setMissingCcli([])
    api.get('/api/stats', { params: range })
      .then(r => setStats(r.data))
      .catch(err => console.error('Failed to fetch stats:', err))
      .finally(() => setLoading(false))
  }, [church, range.from, range.to])

  const choosePreset = (id: string) => {
    const p = PRESETS.find(p => p.id === id)
    if (!p) return
    setPreset(id)
    setRange(p.range())
  }

  const setEnd = (key: 'from' | 'to', value: string) => {
    setPreset(null)
    setRange(r => ({ ...r, [key]: value }))
  }

  const exportCCLI = async () => {
    try {
      const { data } = await api.get('/api/stats/ccli-export', { params: range })
      const songs = data?.songs || []
      setMissingCcli(data?.missing_ccli || [])
      if (songs.length === 0) { alert('No songs with a CCLI number were used in this date range.'); return }

      const churchName = church?.name || 'Unknown Church'
      const ccliNumber = church?.ccli_number || 'Not set'
      // The backend echoes the range it used; `to` may have been capped at today.
      const to = data.to < today ? data.to : today

      const header = [
        [`Church: ${churchName}`],
        [`CCLI Licence Number: ${ccliNumber}`],
        [`Reporting period: ${ukDate(data.from)} to ${ukDate(to)}`],
        [`Export date: ${format(new Date(), 'dd/MM/yyyy')}`],
        [],
        ['CCLI Song Number', 'Song Title', 'Author', 'Times Used', 'Last Used'],
      ]

      const rows = songs.map((s: any) => [
        s.ccli_number || '',
        s.title,
        s.author || '',
        s.times_used,
        s.last_used ? format(parseISO(s.last_used), 'dd/MM/yyyy') : '',
      ])

      const allRows = [...header, ...rows]
      const csv = allRows.map((r: any) => r.map((v: any) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')

      const span = `${data.from}-to-${to}`
      const filename = church?.ccli_number
        ? `CCLI-${church.ccli_number}-report-${span}.csv`
        : `ccli-report-${span}.csv`

      const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = filename; a.click()
      URL.revokeObjectURL(url)
    } catch (err) { console.error('Export failed:', err) }
  }

  const rangeLabel = rangeValid ? `${nice(range.from)} – ${nice(range.to < today ? range.to : today)}` : ''

  return (
    <div>
      <div className="page-header stats-page-header">
        <h1 className="page-title">Stats</h1>
        <div className="page-header-actions">
          {isAdmin && <button onClick={exportCCLI} disabled={!rangeValid} className="btn btn-secondary btn-sm">Export CCLI CSV</button>}
        </div>
      </div>

      <div className="card stats-range">
        <div className="stats-filter-chips">
          {PRESETS.map(p => (
            <button key={p.id} className={`filter-chip ${preset === p.id ? 'is-active' : ''}`} onClick={() => choosePreset(p.id)}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="stats-range-dates">
          <label className="stats-range-field">
            <span className="stat-label">From</span>
            <input className="input" type="date" value={range.from} max={range.to || today} onChange={e => setEnd('from', e.target.value)} />
          </label>
          <label className="stats-range-field">
            <span className="stat-label">To</span>
            <input className="input" type="date" value={range.to} min={range.from} max={today} onChange={e => setEnd('to', e.target.value)} />
          </label>
        </div>
        {!rangeValid && <div className="stats-range-error">Choose a From date that is on or before the To date.</div>}
      </div>

      {missingCcli.length > 0 && (
        <div className="card stats-missing-ccli">
          <div className="section-label">Not in the export: no CCLI number</div>
          <p className="text-muted">These songs were used in this date range but have no CCLI number, so they aren&apos;t in the CSV. Add their numbers if they need reporting.</p>
          <ul>
            {missingCcli.map(s => <li key={s.title}>{s.title} <span className="text-muted">({s.times_used}×)</span></li>)}
          </ul>
        </div>
      )}

      {loading ? (
        <div className="dash-loading text-muted">Loading…</div>
      ) : !stats ? (
        <div className="dash-loading text-muted">No data yet.</div>
      ) : (
        <>
          <div className="usage-stats-grid">
            <div className="card card--center">
              <div className="stat-number">{stats.total_songs}</div>
              <div className="stat-label">Songs in library</div>
            </div>
            <div className="card card--center">
              <div className="stat-number">{stats.total_services}</div>
              <div className="stat-label">Services</div>
              <div className="stat-label stats-range-sub">{rangeLabel}</div>
            </div>
          </div>

          <div className="card">
            <div className="section-label">Most sung songs</div>
            {!stats.top_songs || stats.top_songs.length === 0 ? (
              <div className="stats-empty">
                No songs in plans for these dates.
              </div>
            ) : stats.top_songs.map((song: any, i: number) => (
              <div key={song.id} className="stats-song-row" style={{ borderBottom: i < stats.top_songs.length - 1 ? '1px solid var(--color-border)' : 'none' }}>
                <div className="stats-rank">{i + 1}</div>
                <div className="stats-song-info">
                  <div className="song-title">{song.title}</div>
                </div>
                <div className="stats-count-col">
                  <div className="stat-number stat-number--lg">{song.times_sung}</div>
                  <div className="stat-label">times</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
