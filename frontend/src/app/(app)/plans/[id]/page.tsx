'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { format, parseISO } from 'date-fns'
import { ArrowLeft, Share2, Plus, Trash2, ChevronDown, ChevronUp, FileText, ExternalLink, X, PlayCircle, Mail, LayoutTemplate, Split } from 'lucide-react'
import { KeyBadge, CategoryBadge } from '@/components/ui/badges'
import { useAuth } from '@clerk/nextjs'
import { useChurch } from '@/context/ChurchContext'
import api from '@/lib/api'
import { sameKey } from '@/lib/keys'
import { parseStructure } from '@/lib/structure'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { PlanMusicianModal } from '@/components/ui/PlanMusicianModal'
import { GuestLinkDialog } from '@/components/ui/GuestLinkDialog'
import { PlanEmailModal } from '@/components/ui/PlanEmailModal'
import { SaveAsTemplateModal } from '@/components/ui/SaveAsTemplateModal'
import type { PlanMusician } from '@/types'
import { StructureBuilder } from '@/components/ui/StructureBuilder'
import { LyricsDisplay } from '@/components/ui/LyricsDisplay'
import { RichTextDisplay, LITURGY_ALLOWED_TAGS } from '@/components/ui/RichTextDisplay'
import { isSongSlot, nonSongLabel, withSongDefaultDurations } from '@/lib/planItems'
import { planTimeLabel, formatClock, isAtService, serviceOnlyLabel } from '@/lib/planTimes'
import ServiceTimePills from '@/components/ui/ServiceTimePills'
import { RecordingsSection } from '@/components/ui/RecordingsSection'
import { HookDisplay } from '@/components/ui/HookDisplay'
import type { SongFile as Recording } from '@/types'

interface SongFile {
  id: string
  label: string
  file_type: string
  key_of: string | null
  url: string
}

function renderNotes(text: string) {
  return text.split('\n').map((line, i) => {
    const parts = line.split(/(\*\*[^*]+\*\*|_[^_]+_)/g).map((part, j) => {
      if (part.startsWith('**') && part.endsWith('**')) return <strong key={j}>{part.slice(2, -2)}</strong>
      if (part.startsWith('_') && part.endsWith('_')) return <em key={j}>{part.slice(1, -1)}</em>
      return part
    })
    return <span key={i}>{parts}{i < text.split('\n').length - 1 && <br />}</span>
  })
}

function SongItem({ item, index, planId, canAnnotate, showTimings, showDurations, calculatedStart, onlyLabel, otherService }: { item: any; index: number; planId: string; canAnnotate: boolean; showTimings?: boolean; showDurations?: boolean; calculatedStart?: string | null; onlyLabel?: string | null; otherService?: boolean }) {
  const { isGuest } = useChurch()   // guests can't open song pages (only their plans)
  const [expanded, setExpanded] = useState(false)
  const [files, setFiles] = useState<SongFile[] | null>(null)
  const [recordings, setRecordings] = useState<Recording[]>([])
  const [loadingFiles, setLoadingFiles] = useState(false)
  const [editingNotes, setEditingNotes] = useState(false)
  const [notes, setNotes] = useState(item.notes || '')
  const [savingNotes, setSavingNotes] = useState(false)
  const [editingStructure, setEditingStructure] = useState(false)
  const [customStructure, setCustomStructure] = useState(item.custom_structure || '')
  const [savingStructure, setSavingStructure] = useState(false)
  const [showLyrics, setShowLyrics] = useState(false)

  const handleSaveStructure = async () => {
    setSavingStructure(true)
    try {
      await api.patch(`/api/plans/${planId}/items/${item.id}/structure`, { custom_structure: customStructure })
      item.custom_structure = customStructure
      setEditingStructure(false)
    } catch {
      // leave editing open on error
    } finally {
      setSavingStructure(false)
    }
  }

  const handleSaveNotes = async () => {
    setSavingNotes(true)
    try {
      await api.patch(`/api/plans/${planId}/items/${item.id}/notes`, { notes })
      item.notes = notes
      setEditingNotes(false)
    } catch {
      // leave editing open on error
    } finally {
      setSavingNotes(false)
    }
  }

  const handleExpand = async () => {
    if (!expanded && item.song_id && files === null) {
      setLoadingFiles(true)
      try {
        // Rehearsal recordings come from their own endpoint (audio is kept out of /files).
        const [res, rec] = await Promise.all([
          // Only the arrangement chosen for this plan (see claude/song-arrangements.md).
          api.get(`/api/uploads/songs/${item.song_id}/files`, { params: { arrangement: item.arrangement_id || 'main' } }),
          api.get(`/api/uploads/songs/${item.song_id}/recordings`, { params: { arrangement: item.arrangement_id || 'main' } }).catch(() => ({ data: [] })),
        ])
        setFiles(res.data)
        setRecordings(rec.data)
      } catch {
        setFiles([])
      } finally {
        setLoadingFiles(false)
      }
    }
    setExpanded(!expanded)
  }

  const isSong = item.type === 'song'
  const hasContent = !isSong && !!item.content
  const canExpand = isSong || hasContent

  // Files split by the key this plan uses (override, else the song's default).
  // Files with no key count as "this key" — same rule as the song page.
  const planKey: string | null = item.key_override || item.song_default_key || null
  const planKeyFiles = (files || []).filter(f => !planKey || !f.key_of || sameKey(f.key_of, planKey))
  const otherKeyFiles = (files || []).filter(f => planKey && f.key_of && !sameKey(f.key_of, planKey))
  const renderFileLink = (file: SongFile, showKey: boolean) => (
    <a
      key={file.id}
      href={file.url}
      target="_blank"
      rel="noopener noreferrer"
      className="file-download-btn"
    >
      <FileText size={14} />
      <span className="file-list-label">{file.label}</span>
      {showKey && file.key_of && <span className="badge-key">{file.key_of}</span>}
      <ExternalLink size={12} className="icon-faded" />
    </a>
  )

  return (
    <div className={`list-box-row${isSong ? ' list-box-row--tinted' : ''}${expanded ? ' list-box-row--open' : ''}${otherService ? ' list-box-row--faded' : ''}`}>
      <div
        className="plan-item-row list-box-row-head" style={{ cursor: canExpand ? 'pointer' : 'default' }}
        onClick={canExpand ? handleExpand : undefined}
      >
        {(showTimings || showDurations) && (
          <div className="item-timing-col">
            {showTimings && calculatedStart && (
              <span className="item-timing-time">{calculatedStart}</span>
            )}
            {showDurations && item.duration_minutes && (
              <span className="item-timing-duration-label">{item.duration_minutes} mins</span>
            )}
          </div>
        )}
        <div className="dash-row-content">
          <p className={isSongSlot(item) ? 'song-slot-label' : undefined} style={{ fontSize: 'var(--text-md)', fontWeight: isSong ? 600 : 400, color: isSong ? 'var(--color-text-primary)' : 'var(--color-text-secondary)', marginBottom: 0 }}>
            {isSong && item.song_title
              ? (item.arrangement_name
                  ? <>{item.song_base_title}<span className="badge badge-arrangement">{item.arrangement_name}</span></>
                  : item.song_title)
              : nonSongLabel(item)}
            {onlyLabel && <span className="badge badge-service-only">{onlyLabel}</span>}
          </p>
          {editingNotes ? (
            <div style={{ marginTop: 4 }} onClick={e => e.stopPropagation()}>
              <textarea
                className="input notes-input"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={3}
                autoFocus
                onKeyDown={e => {
                  if (e.key === 'Escape') { setNotes(item.notes || ''); setEditingNotes(false) }
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') handleSaveNotes()
                }}
              />
              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <button className="btn btn-primary btn-xs" onClick={handleSaveNotes} disabled={savingNotes}>
                  {savingNotes ? 'Saving…' : 'Save'}
                </button>
                <button className="btn btn-secondary btn-xs" onClick={() => { setNotes(item.notes || ''); setEditingNotes(false) }}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              {notes && <p className="item-notes">{renderNotes(notes)}</p>}
              {canAnnotate && (
                <button
                  className="btn-inline-link"
                  onClick={e => { e.stopPropagation(); setEditingNotes(true) }}
                >
                  {notes ? 'Edit note' : '+ Add note'}
                </button>
              )}
            </>
          )}
        </div>
        {isSong && (
          <div className="plan-item-pills">
            {(item.key_override || item.song_default_key) && (
              <KeyBadge keyOf={item.key_override || item.song_default_key} />
            )}
            {item.song_category && (
              <CategoryBadge category={item.song_category} />
            )}
            <span className="item-chevron">
              {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            </span>
          </div>
        )}
        {hasContent && (
          <div className="plan-item-pills">
            <span className="item-chevron">
              {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            </span>
          </div>
        )}
      </div>

      {isSong && expanded && (
        <div className="item-expanded">
          {loadingFiles ? (
            <p className="item-detail-text">Loading files...</p>
          ) : files && files.length > 0 ? (
            <div className={`file-columns${planKeyFiles.length > 0 && otherKeyFiles.length > 0 ? ' file-columns--two' : ''}`}>
              {planKeyFiles.length > 0 && (
                <div className="file-list-group">
                  <p className="sub-section-label">
                    {planKey ? <>This plan&apos;s key — <KeyBadge keyOf={planKey} /></> : 'Sheet music'}
                  </p>
                  <div className="file-list">
                    {planKeyFiles.map(file => renderFileLink(file, !planKey))}
                  </div>
                </div>
              )}
              {otherKeyFiles.length > 0 && (
                <div className="file-list-group">
                  <p className="sub-section-label">Other keys</p>
                  <div className="file-list">
                    {otherKeyFiles.map(file => renderFileLink(file, true))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="form-empty-note text-muted">
              No sheet music uploaded for this song yet.
            </p>
          )}
          {!loadingFiles && recordings.length > 0 && (
            <div className="song-section" onClick={e => e.stopPropagation()}>
              <RecordingsSection
                songId={item.song_id}
                recordings={recordings}
                canManage={false}
                deletingId={null}
                compact
              />
            </div>
          )}
          {Array.isArray(item.song_links) && item.song_links.length > 0 && (
            <div className="song-section">
              <p className="sub-section-label">Links</p>
              <div className="file-list">
                {item.song_links.map((link: { url: string; label: string | null; link_type: string | null }, i: number) => {
                  const typeLabel = link.link_type === 'spotify' ? 'Spotify'
                    : link.link_type === 'apple_music' ? 'Apple Music'
                    : link.link_type === 'other' ? 'Link'
                    : 'YouTube'
                  return (
                    <a
                      key={i}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="file-download-btn"
                    >
                      <PlayCircle size={14} />
                      <span className="file-list-label">{link.label || typeLabel}</span>
                      <ExternalLink size={12} className="icon-faded" />
                    </a>
                  )
                })}
              </div>
            </div>
          )}
          {Array.isArray(item.song_hooks) && item.song_hooks.length > 0 && (
            <div className="song-section" onClick={e => e.stopPropagation()}>
              <p className="sub-section-label">Hooks</p>
              {item.song_hooks.map((h: { id: string; name: string; abc: string }) => (
                <div key={h.id} className="hook-item">
                  <span className="hook-name">{h.name}</span>
                  <HookDisplay abc={h.abc} displayKey={item.key_override || item.song_default_key} />
                </div>
              ))}
            </div>
          )}
          {editingStructure ? (
            <div className="song-section" onClick={e => e.stopPropagation()}>
              <p className="sub-section-label">Structure for this plan</p>
              <StructureBuilder
                value={customStructure}
                onChange={setCustomStructure}
              />
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button className="btn btn-primary btn-xs" onClick={handleSaveStructure} disabled={savingStructure}>
                  {savingStructure ? 'Saving…' : 'Save'}
                </button>
                <button className="btn btn-secondary btn-xs" onClick={() => { setCustomStructure(item.custom_structure || ''); setEditingStructure(false) }}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              {(customStructure || item.song_suggested_structure) && (() => {
                const raw = customStructure || item.song_suggested_structure
                const parts = parseStructure(raw)
                if (parts) return (
                  <div className="song-section">
                    <p className="sub-section-label">
                      Structure{customStructure ? <span className="label-note-inline"> (custom)</span> : ''}
                    </p>
                    <div className="pill-row">
                      {parts.map((label, i) => (
                        <span key={i} className="structure-pill structure-pill-sm">{label}</span>
                      ))}
                    </div>
                  </div>
                )
                return <p className="item-detail-xs">{raw}</p>
              })()}
              {canAnnotate && (
                <button
                  className="btn-inline-link"
                  onClick={e => { e.stopPropagation(); setEditingStructure(true) }}
                >
                  {customStructure ? 'Edit structure' : '+ Add structure'}
                </button>
              )}
            </>
          )}
          {item.song_ccli_number && (
            <p className="item-detail-xs">
              CCLI {item.song_ccli_number}
            </p>
          )}
          {item.song_lyrics && (
            <div className="song-section" onClick={e => e.stopPropagation()}>
              <button
                className="btn-inline-link"
                onClick={() => setShowLyrics(v => !v)}
              >
                {showLyrics ? 'Hide lyrics' : 'Show lyrics'}
              </button>
              {showLyrics && (
                <div className="lyrics-wrap" style={{ marginTop: 8 }}>
                  <LyricsDisplay lyrics={item.song_lyrics} />
                </div>
              )}
            </div>
          )}
          {item.song_id && !isGuest && (
            <div className="song-section">
              <Link href={`/songs/${item.song_id}${item.arrangement_id ? `?arrangement=${item.arrangement_id}` : ''}`} className="btn-inline-link">
                Open full song page →
              </Link>
            </div>
          )}
        </div>
      )}

      {hasContent && expanded && (
        <div className="item-expanded">
          <RichTextDisplay html={item.content} className="liturgy-text" allowedTags={LITURGY_ALLOWED_TAGS} />
        </div>
      )}
    </div>
  )
}

export default function PlanDetailPage() {
  const { id } = useParams()
  const router = useRouter()
  const { userId } = useAuth()
  const { church, isAdmin, canAddPlans, canAnnotatePlans, loading: churchLoading } = useChurch()
  const [plan, setPlan] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [copied, setCopied] = useState(false)
  const [showDeletePlan, setShowDeletePlan] = useState(false)
  const [musicians, setMusicians] = useState<PlanMusician[]>([])
  const [unavailableUserIds, setUnavailableUserIds] = useState<Set<string>>(new Set())

  const checkUnavailability = async (musicianList: PlanMusician[], planDate: string) => {
    if (!isAdmin && !canAddPlans) return
    const userIds = [...new Set<string>(musicianList.map(m => m.user_id).filter(Boolean) as string[])]
    const results = await Promise.all(
      userIds.map(uid =>
        api.get('/api/unavailability/check', { params: { userId: uid, date: planDate } })
          .then(res => res.data.unavailable ? uid : null)
          .catch(() => null)
      )
    )
    setUnavailableUserIds(new Set(results.filter(Boolean) as string[]))
  }
  const [showMusicianModal, setShowMusicianModal] = useState(false)
  // Guest musicians: a re-issued invite link, shown once (see claude/guest-mode.md).
  const [guestLink, setGuestLink] = useState<{ name: string; link: string } | null>(null)
  const [guestLinkError, setGuestLinkError] = useState('')
  const [showEmailModal, setShowEmailModal] = useState(false)
  const [showTemplateModal, setShowTemplateModal] = useState(false)
  // Multi-service plans: "Split into separate plans" (multi-service-plans.md)
  const [showSplit, setShowSplit] = useState(false)
  const [splitPlans, setSplitPlans] = useState<{ id: string; plan_start_time: string }[]>([])
  const [splitError, setSplitError] = useState('')

  useEffect(() => {
    if (!id || churchLoading) return
    setLoading(true)
    api.get(`/api/plans/${id}`)
      .then(r => {
        setPlan(withSongDefaultDurations(r.data))
        const planDate = r.data.plan_date
        api.get(`/api/plans/${id}/musicians`)
          .then(async mr => {
            setMusicians(mr.data)
            if (planDate) {
              const userIds = [...new Set<string>(mr.data.map((m: PlanMusician) => m.user_id).filter(Boolean))]
              if (isAdmin || canAddPlans) {
                const results = await Promise.all(
                  userIds.map(uid =>
                    api.get('/api/unavailability/check', { params: { userId: uid, date: planDate } })
                      .then(res => res.data.unavailable ? uid : null)
                      .catch(() => null)
                  )
                )
                setUnavailableUserIds(new Set(results.filter(Boolean) as string[]))
              }
            }
          })
          .catch(() => {})
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false))
  }, [id, churchLoading])

  const handleShare = async () => {
    if (!plan) return
    const url = `${window.location.origin}/s/${plan.public_token}`
    if (navigator.share) {
      try {
        await navigator.share({
          title: plan.title,
          url,
          text: `Here's the service plan${plan.plan_date ? ` for ${format(parseISO(plan.plan_date), 'EEEE d MMMM')}` : ''}:`,
        })
      } catch (_) {
        // user dismissed — do nothing
      }
    } else {
      navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const [showTimings, setShowTimings] = useState(() => {
    if (typeof window === 'undefined') return false
    return localStorage.getItem('plan_show_timings') === 'true'
  })
  const [showDurations, setShowDurations] = useState(() => {
    if (typeof window === 'undefined') return false
    return localStorage.getItem('plan_show_durations') === 'true'
  })
  const [serviceTime, setServiceTime] = useState<string | null>(null)

  if (loading || churchLoading) return <p className="text-muted dash-loading">Loading…</p>
  if (notFound || !plan) return (
    <div className="page-loading-wrap">
      <p className="text-muted page-error-msg">Plan not found.</p>
      <Link href="/plans" className="back-link"><ArrowLeft size={14} /> Back to plans</Link>
    </div>
  )

  // Multi-service plans: one time pill per service; running-order timings follow the chosen one (first by default).
  const serviceTimes: string[] = plan.plan_start_time
    ? [plan.plan_start_time, ...(plan.extra_times ?? [])].map((t: string) => t.slice(0, 5))
    : []
  const activeStart = serviceTimes.find(t => t === serviceTime) ?? serviceTimes[0] ?? null
  const timingsAvailable = !!activeStart && (plan.items ?? []).some((item: any) => item.duration_minutes)

  // Same rule the backend uses (canEditPlan): admin, "Add & edit plans", or the plan's creator.
  const canEditThisPlan = isAdmin || canAddPlans || plan.created_by === userId

  return (
    <div>
      <Link href="/plans" className="back-link"><ArrowLeft size={14} /> Back to plans</Link>

      {/* Header */}
      <div className="card card--spaced">
        <div className="plan-detail-header">
          <div className="plan-header-left">
            <h1 className="plan-detail-title">
              {format(parseISO(plan.plan_date), 'd MMMM yyyy')}
            </h1>
            {planTimeLabel(plan) && (
              <p className="plan-detail-meta">{planTimeLabel(plan)}</p>
            )}
            {plan.title && (
              <p className="plan-detail-meta text-muted">{plan.title}</p>
            )}
            {plan.items?.length > 0 && plan.items.some((item: any) => item.duration_minutes) && (
              <div className="timing-toggles">
                <label className="timing-toggle-label">
                  <input type="checkbox" checked={showTimings} onChange={e => {
                    setShowTimings(e.target.checked)
                    localStorage.setItem('plan_show_timings', String(e.target.checked))
                  }} disabled={!plan.plan_start_time} title={!plan.plan_start_time ? 'No start time set for this plan' : ''} /> Show timings
                </label>
                <label className="timing-toggle-label">
                  <input type="checkbox" checked={showDurations} onChange={e => {
                    setShowDurations(e.target.checked)
                    localStorage.setItem('plan_show_durations', String(e.target.checked))
                  }} /> Show item duration
                </label>
              </div>
            )}
          </div>
          <div className="plan-detail-actions">
            {plan.status === 'draft' && (isAdmin || canAddPlans || plan.created_by === userId) && (
              <span className="badge badge-draft badge-draft--header">DRAFT</span>
            )}
            <button
              onClick={handleShare}
              className="btn btn-secondary btn-compact-icon"
              title="Share plan"
            >
              <Share2 size={14} />
              <span>{copied ? 'Copied!' : 'Share'}</span>
            </button>
            <Link
              href={`/plans/${id}/set`}
              className="btn btn-secondary btn-compact-icon"
              title="Open set mode"
            >
              <PlayCircle size={14} />
              <span>Set mode</span>
            </Link>
            {(isAdmin || canAddPlans || plan.created_by === userId) && (
              <button
                onClick={() => setShowEmailModal(true)}
                className="btn btn-secondary btn-compact-icon"
                title="Send plan email"
              >
                <Mail size={14} />
                <span>Email</span>
              </button>
            )}
            {(isAdmin || canAddPlans || plan.created_by === userId) && (
              <Link href={`/plans/${id}/edit`} className="btn btn-primary btn-sm">
                Edit
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Musicians — slim tags that wrap (CSS .musician-tags). Add sits in the card header. */}
      <div className="card card--spaced">
        <div className="card-header-row">
          <div className="section-label section-label--flush">Musicians</div>
          {canEditThisPlan && (
            <button
              onClick={() => setShowMusicianModal(true)}
              className="btn btn-secondary btn-xs"
            >
              <Plus size={13} /> Add
            </button>
          )}
        </div>
        {musicians.length === 0 ? (
          <p className="form-empty-note text-muted">
            No musicians added yet.
          </p>
        ) : (
          <div className="musician-tags">
            {Object.values(
              musicians.reduce((acc, m) => {
                const key = m.user_id || m.name
                if (!acc[key]) acc[key] = { name: m.name, user_id: m.user_id, roles: [], ids: [], isGuest: false, joined: false, linkRowId: null }
                acc[key].roles.push(m.role)
                acc[key].ids.push(m.id)
                if (m.is_guest) acc[key].isGuest = true
                if (m.guest_claimed_at) acc[key].joined = true
                if (m.guest_has_link && !m.guest_claimed_at) acc[key].linkRowId = m.id
                return acc
              }, {} as Record<string, { name: string; user_id: string | null; roles: string[]; ids: string[]; isGuest: boolean; joined: boolean; linkRowId: string | null }>)
            ).map(group => {
              const unavailable = !!group.user_id && unavailableUserIds.has(group.user_id)
              const notJoined = group.isGuest && !(group.joined || group.user_id)
              return (
                <div
                  key={group.ids[0]}
                  className={`musician-tag${group.isGuest ? ' musician-tag--guest' : ''}${unavailable ? ' musician-tag--unavailable' : ''}`}
                  title={unavailable ? `${group.name} has marked themselves unavailable on this date` : undefined}
                >
                  <span className="musician-tag-name">{group.name}</span>
                  <span className="musician-tag-roles">{group.roles.join(', ')}</span>
                  {unavailable && <span className="musician-tag-note musician-tag-note--unavailable">· unavailable</span>}
                  {group.isGuest && (
                    <span className="musician-tag-note">
                      <span className="badge-guest" title="Guest musician — sees only the plans they’re on">Guest</span>
                      {notJoined && <>not joined{group.linkRowId && canEditThisPlan && (
                        <>
                          {' · '}
                          <button
                            onClick={async () => {
                              setGuestLinkError('')
                              try {
                                const { data } = await api.post(`/api/plans/${id}/musicians/${group.linkRowId}/guest-link`)
                                setGuestLink({ name: group.name, link: data.link })
                              } catch {
                                setGuestLinkError(`Couldn’t make a new link for ${group.name}. Please try again.`)
                              }
                            }}
                            className="btn-inline-link"
                            title="Make a new invite link (the old one stops working)"
                          >
                            New link
                          </button>
                        </>
                      )}</>}
                    </span>
                  )}
                  {canEditThisPlan && (
                    <button
                      onClick={async () => {
                        await Promise.all(group.ids.map(rid => api.delete(`/api/plans/${id}/musicians/${rid}`)))
                        setMusicians(prev => prev.filter(m => !group.ids.includes(m.id)))
                      }}
                      className="musician-tag-remove"
                      aria-label={`Remove ${group.name}`}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
        {guestLinkError && <p className="error-text">{guestLinkError}</p>}
      </div>

      {/* Running order */}
      <div className="card">
        <div className="section-label">Running order</div>
        {!plan.items || plan.items.length === 0 ? (
          <div className="card-empty">
            <p className="text-muted empty-message">No items added yet.</p>
            {(isAdmin || canAddPlans || plan.created_by === userId) && (
              <Link href={`/plans/${id}/edit`} className="btn btn-primary btn-sm">
                <Plus size={14} /> Build the running order
              </Link>
            )}
          </div>
        ) : (
          <>
            <p className="plan-hint">Tap a song to view sheet music</p>
            {plan.pre_service_notes && plan.plan_start_time && (
              <p className="item-notes" style={{ marginBottom: 8, whiteSpace: 'pre-line' }}>{plan.pre_service_notes}</p>
            )}
            {activeStart && (
              <ServiceTimePills
                times={serviceTimes}
                selected={activeStart}
                onSelect={setServiceTime}
                interactive={showTimings && timingsAvailable}
              />
            )}
            <div className="list-box">
            {(() => {
              const startTime = activeStart
              const anyDurations = plan.items.some((item: any) => item.duration_minutes)
              let h = startTime ? parseInt(startTime.split(':')[0]) : 0
              let m = startTime ? parseInt(startTime.split(':')[1]) : 0
              // Per-service items: with timings on, items not at the chosen service are dimmed and
              // don't count towards its running-order times.
              const dimOthers = showTimings && timingsAvailable && serviceTimes.length > 1
              return plan.items.map((item: any, i: number) => {
                const here = isAtService(item, serviceTimes, startTime)
                const calcStart = (startTime && anyDurations && here) ? `${h}:${String(m).padStart(2, '0')}` : null
                const dur = here ? (item.duration_minutes ?? 0) : 0
                m += dur; h += Math.floor(m / 60); m = m % 60
                return (
                  <SongItem
                    key={item.id}
                    item={item}
                    index={i}
                    planId={id as string}
                    canAnnotate={canAnnotatePlans && !isAdmin && !canAddPlans && plan.created_by !== userId}
                    showTimings={showTimings && !!startTime && anyDurations}
                    showDurations={showDurations}
                    calculatedStart={calcStart}
                    onlyLabel={serviceOnlyLabel(item, serviceTimes)}
                    otherService={dimOthers && !here}
                  />
                )
              })
            })()}
            </div>
          </>
        )}
      </div>

      {splitError && <div className="error-box">{splitError}</div>}
      {splitPlans.length > 0 && (
        <div className="info-box">
          <p className="info-box-text">
            Split done. This plan is now just {formatClock(plan.plan_start_time)}.{' '}
            {splitPlans.map((p, i) => (
              <span key={p.id}>
                {i > 0 && ', '}
                <Link href={`/plans/${p.id}`} className="link">Open the {formatClock(p.plan_start_time)} plan</Link>
              </span>
            ))}
            . Each plan has its own share link, so send the new link to anyone playing at {splitPlans.length === 1 ? 'that service' : 'those services'}.
          </p>
        </div>
      )}
      {(isAdmin || canAddPlans || plan.created_by === userId) && (
        <div className="song-actions-footer">
          {(isAdmin || canAddPlans) && (
            <button
              onClick={() => setShowTemplateModal(true)}
              className="btn btn-secondary"
            >
              <LayoutTemplate size={14} /> Save as template
            </button>
          )}
          {(isAdmin || canAddPlans) && (plan.extra_times?.length ?? 0) > 0 && (
            <button
              onClick={() => { setSplitError(''); setShowSplit(true) }}
              className="btn btn-secondary"
            >
              <Split size={14} /> Split into separate plans
            </button>
          )}
          {/* Same rule as DELETE /api/plans/:id — admins and the plan's creator only. */}
          {(isAdmin || plan.created_by === userId) && (
            <button
              onClick={() => setShowDeletePlan(true)}
              className="btn btn-secondary btn-danger-text"
            >
              <Trash2 size={14} /> Delete plan
            </button>
          )}
        </div>
      )}
      {showTemplateModal && (
        <SaveAsTemplateModal
          plan={plan}
          onClose={() => setShowTemplateModal(false)}
        />
      )}
      {showEmailModal && (
        <PlanEmailModal
          planId={id as string}
          onClose={() => setShowEmailModal(false)}
        />
      )}
      {guestLink && (
        <GuestLinkDialog title="New guest link" name={guestLink.name} link={guestLink.link}
          churchName={church?.name} planDate={plan?.plan_date} onClose={() => setGuestLink(null)} />
      )}
      {showMusicianModal && (
        <PlanMusicianModal
          planId={id as string}
          planDate={plan?.plan_date ?? ''}
          churchId={church!.id}
          onAdd={newMusicians => {
            setMusicians(prev => {
              const updated = [...prev, ...newMusicians]
              if (plan?.plan_date) checkUnavailability(updated, plan.plan_date)
              return updated
            })
          }}
          onClose={() => setShowMusicianModal(false)}
        />
      )}
      {showSplit && (
        <ConfirmModal
          title="Split into separate plans?"
          message={`${(plan.extra_times ?? []).map(formatClock).join(' and ')} will become ${(plan.extra_times?.length ?? 0) === 1 ? 'its own plan' : 'separate plans'}, each with a copy of everything in this one: songs, keys, notes and musicians. This plan stays at ${formatClock(plan.plan_start_time)}. After this, changes to one plan won't affect the other, and each plan has its own share link.`}
          confirmLabel="Split plan"
          onConfirm={async () => {
            try {
              const { data } = await api.post(`/api/plans/${id}/split`)
              setPlan((p: any) => ({ ...p, ...data.plan }))
              setSplitPlans(data.new_plans)
              setShowSplit(false)
            } catch (err: any) {
              setShowSplit(false)
              setSplitError(err?.response?.data?.error || 'Split failed. Please try again.')
            }
          }}
          onCancel={() => setShowSplit(false)}
        />
      )}
      {showDeletePlan && (
        <ConfirmModal
          title="Delete plan"
          message="Are you sure you want to delete this plan? This cannot be undone."
          confirmLabel="Delete plan"
          danger
          onConfirm={async () => {
            try {
              await api.delete(`/api/plans/${id}`)
              router.push('/plans')
            } catch (err: any) {
              setShowDeletePlan(false)
              alert(err?.response?.data?.error || 'Delete failed. Please try again.')
            }
          }}
          onCancel={() => setShowDeletePlan(false)}
        />
      )}
    </div>
  )
}
