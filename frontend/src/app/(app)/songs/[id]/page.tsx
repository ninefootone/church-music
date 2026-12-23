'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { format, parseISO } from 'date-fns'
import { ArrowLeft, ExternalLink, Edit, Plus, Trash2 } from 'lucide-react'
import { FileRow } from '@/components/ui/FileRow'
import { ChordProViewer } from '@/components/ui/ChordProViewer'
import { ChordProEditor } from '@/components/ui/ChordProEditor'
import { CategoryBadge, KeyBadge } from '@/components/ui/badges'
import { sameKey } from '@/lib/keys'
import { LyricsDisplay } from '@/components/ui/LyricsDisplay'
import { FileUploadModal } from '@/components/ui/FileUploadModal'
import { RecordingsSection } from '@/components/ui/RecordingsSection'
import { AddLinkModal } from '@/components/ui/AddLinkModal'
import { Song, SongArrangement, SongHook } from '@/types'
import { ArrangementModal } from '@/components/ui/ArrangementModal'
import { HookDisplay } from '@/components/ui/HookDisplay'
import { HookEditorModal } from '@/components/ui/HookEditorModal'
import { hookEditingEnabled } from '@/lib/introHook'
import api from '@/lib/api'
import { parseStructure } from '@/lib/structure'
import { useChurch } from '@/context/ChurchContext'
import { AddToPlanModal } from '@/components/ui/AddToPlanModal'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { planTimeLabel } from '@/lib/planTimes'
import { isCompound } from '@/lib/tempoNote'

export default function SongDetailPage() {
  const { id } = useParams()
  const router = useRouter()
  const { canManageSongs, loading: churchLoading, church } = useChurch()
  const isMasterLibrary = church?.id === process.env.NEXT_PUBLIC_MASTER_CHURCH_ID
  const [song, setSong] = useState<Song | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [showFullLyrics, setShowFullLyrics] = useState(false)
  const [showUploadModal, setShowUploadModal] = useState(false)
  const [uploadMode, setUploadMode] = useState<'files' | 'recordings'>('files')
  const openUpload = (mode: 'files' | 'recordings') => { setUploadMode(mode); setShowUploadModal(true) }
  const [chordProFile, setChordProFile] = useState<{ content: string; label: string; key: string | null } | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [showAddToPlan, setShowAddToPlan] = useState(false)
  const [showDeleteSong, setShowDeleteSong] = useState(false)
  const [retiring, setRetiring] = useState(false)
  const [showDeleteFile, setShowDeleteFile] = useState<string | null>(null)
  const [showAddLink, setShowAddLink] = useState(false)
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null)
  const [editingLinkForm, setEditingLinkForm] = useState<{ url: string; label: string; link_type: string }>({ url: '', label: '', link_type: 'youtube' })
  const [showDeleteLink, setShowDeleteLink] = useState<string | null>(null)
  const [discoverImageUrl, setDiscoverImageUrl] = useState<string | null>(null)
  const [chordProEdit, setChordProEdit] = useState<{ fileId: string; content: string; originalContent: string; hasEdits: boolean } | null>(null)
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  // Arrangements (versions). null = the song's main arrangement. See claude/song-arrangements.md.
  const [arrId, setArrId] = useState<string | null>(null)
  const [arrModal, setArrModal] = useState<'add' | SongArrangement | null>(null)
  const [deleteArr, setDeleteArr] = useState<SongArrangement | null>(null)
  const [arrError, setArrError] = useState<string | null>(null)
  // Hook editor (trial churches only — see lib/introHook.ts): 'add', or the hook being edited
  const [hookEditor, setHookEditor] = useState<'add' | SongHook | null>(null)
  // ?arrangement=<id> opens that arrangement (links from plans).
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('arrangement')
    if (fromUrl) setArrId(fromUrl)
  }, [])
  const selectArrangement = (next: string | null) => {
    setArrId(next)
    setArrError(null)
    window.history.replaceState(null, '', next ? `?arrangement=${next}` : window.location.pathname)
  }

  const startEditLink = (v: { id: string; url: string; label: string | null; link_type: string | null }) => {
    setEditingLinkId(v.id)
    setEditingLinkForm({ url: v.url, label: v.label || '', link_type: v.link_type || 'youtube' })
  }

  const saveEditLink = async () => {
    if (!song || !editingLinkId) return
    try {
      await api.put(`/api/songs/${song.id}/videos/${editingLinkId}`, editingLinkForm)
      setEditingLinkId(null)
      fetchSong()
    } catch (err) {
      console.error('Failed to update link:', err)
    }
  }

  const confirmDeleteLink = async () => {
    if (!song || !showDeleteLink) return
    try {
      await api.delete(`/api/songs/${song.id}/videos/${showDeleteLink}`)
      fetchSong()
    } catch (err) {
      console.error('Failed to delete link:', err)
    } finally {
      // Close on failure too (ConfirmModal keeps its button disabled after the action returns).
      setShowDeleteLink(null)
    }
  }

  const fetchSong = useCallback(() => {
    if (!id || churchLoading || !church) return
    setLoading(true)
    setNotFound(false)
    api.get(`/api/songs/${id}`)
      .then(r => {
        setSong(r.data)
        if (r.data.discover_image_key) {
          ;(async () => {
            try {
              const imgRes = await api.get(`/api/uploads/songs/${id}/discover-image-url`)
              setDiscoverImageUrl(imgRes.data.url)
            } catch {}
          })()
        }
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false))
  }, [id, churchLoading])

  useEffect(() => { fetchSong() }, [fetchSong])

  const handleEditChordPro = async (fileId: string) => {
    if (!song) return
    try {
      const { data } = await api.get(`/api/uploads/songs/${song.id}/files/${fileId}/url`)
      const response = await fetch(data.url)
      const text = await response.text()
      setEditError(null)
      setChordProEdit({ fileId, content: text, originalContent: text, hasEdits: !!data.has_edits })
    } catch (err) {
      console.error('Failed to load ChordPro file for editing', err)
    }
  }

  const handleViewChordPro = async (fileId: string, label: string, key: string | null) => {
    if (!song) return
    try {
      const { data } = await api.get(`/api/uploads/songs/${song.id}/files/${fileId}/url`)
      const response = await fetch(data.url)
      const text = await response.text()
      setChordProFile({ content: text, label, key })
    } catch (err) {
      console.error('Failed to load ChordPro file', err)
    }
  }

  const handleDownload = async (fileId: string, label: string) => {
    if (!song) return
    setDownloadingId(fileId)
    // Open blank window immediately before async call to satisfy iOS Safari popup policy
    const newWindow = window.open('', '_blank')
    try {
      const { data } = await api.get(`/api/uploads/songs/${song.id}/files/${fileId}/url`)
      if (newWindow) {
        newWindow.location.href = data.url
      } else {
        window.location.href = data.url
      }
    } catch (err) {
      console.error('Download failed:', err)
      if (newWindow) newWindow.close()
    } finally {
      setDownloadingId(null)
    }
  }

  const handleRetire = async () => {
    if (!song) return
    setRetiring(true)
    try {
      const { data } = await api.patch(`/api/songs/${song.id}/retire`, { retired: !song.retired })
      setSong(prev => prev ? { ...prev, retired: data.retired } : prev)
    } catch (err) {
      console.error('Failed to update retired status:', err)
    } finally {
      setRetiring(false)
    }
  }

  const handleDelete = (fileId: string) => {
    setShowDeleteFile(fileId)
  }

  const confirmDeleteFile = async () => {
    if (!song || !showDeleteFile) return
    setDeletingId(showDeleteFile)
    setShowDeleteFile(null)
    try {
      await api.delete(`/api/uploads/songs/${song.id}/files/${showDeleteFile}`)
      fetchSong()
    } catch (err) {
      console.error('Delete failed:', err)
    } finally {
      setDeletingId(null)
    }
  }

  const saveChordPro = async () => {
    if (!song || !chordProEdit) return
    setEditSaving(true)
    setEditError(null)
    try {
      await api.put(
        `/api/uploads/songs/${song.id}/files/${chordProEdit.fileId}/chordpro`,
        { content: chordProEdit.content }
      )
      setChordProEdit(null)
    } catch {
      setEditError('Save failed. Please try again.')
    } finally {
      setEditSaving(false)
    }
  }

  // Throws away the edited ChordPro copy and reloads the original into the editor.
  // Confirmed inside ChordProEditor (its ConfirmModal must render inside the editor to stack above it).
  const revertChordPro = async () => {
    if (!song || !chordProEdit) return
    try {
      await api.delete(`/api/uploads/songs/${song.id}/files/${chordProEdit.fileId}/chordpro-edits`)
      const { data } = await api.get(`/api/uploads/songs/${song.id}/files/${chordProEdit.fileId}/url`)
      const response = await fetch(data.url)
      const text = await response.text()
      setChordProEdit({ fileId: chordProEdit.fileId, content: text, originalContent: text, hasEdits: false })
    } catch {
      alert('Revert failed. Please try again.')
    }
  }

  if (loading || churchLoading) return <p className="text-muted dash-loading">Loading…</p>
  if (notFound || !song) return (
    <div className="dash-loading">
      <p className="text-muted page-error-msg">Song not found.</p>
      <Link href="/songs" className="back-link"><ArrowLeft size={14} /> Back to songs</Link>
    </div>
  )

  function renderStructure(value: string) {
    if (!value) return null
    const parts = parseStructure(value)
    if (parts) {
      return (
        <div className="structure-pills">
          {parts.map((label, i) => (
            <span key={i} className="structure-pill">{label}</span>
          ))}
        </div>
      )
    }
    // Legacy plain text fallback
    return <p className="detail-text">{value}</p>
  }

  // The selected arrangement decides key, tempo, time, notes, structure, files and recordings.
  const arrangements = song.arrangements || []
  const arr = arrangements.find(a => a.id === arrId) || null
  const mainArrangementName = song.main_arrangement_name || 'Standard'
  const view = arr
    ? { key: arr.default_key, tempo: arr.tempo, time: arr.time_signature, notes: arr.notes, structure: arr.suggested_structure }
    : { key: song.default_key, tempo: song.tempo, time: song.time_signature, notes: song.notes, structure: song.suggested_structure }
  const canEditHook = canManageSongs && hookEditingEnabled(church?.id)
  const arrHooks = (song.hooks || []).filter(h => (h.arrangement_id || null) === (arr ? arr.id : null))
  // An arrangement with alternate lyrics (other verses of the same song) shows its own; otherwise the song's.
  const viewLyrics = arr?.lyrics || song.lyrics
  const inThisArrangement = (f: { arrangement_id?: string | null }) => (f.arrangement_id || null) === (arr ? arr.id : null)
  const arrFiles = (song.files || []).filter(inThisArrangement)
  const arrRecordings = (song.recordings || []).filter(inThisArrangement)
  const arrLinks = (song.videos || []).filter(inThisArrangement)
  const mainFiles = arrFiles.filter(f => !f.key_of || sameKey(f.key_of, view.key))
  const otherFiles = arrFiles.filter(f => f.key_of && !sameKey(f.key_of, view.key))

  const confirmDeleteArrangement = async () => {
    if (!deleteArr) return
    try {
      await api.delete(`/api/songs/${song.id}/arrangements/${deleteArr.id}`)
      setDeleteArr(null)
      selectArrangement(null)
      fetchSong()
    } catch (err: any) {
      setDeleteArr(null)
      setArrError(err.response?.data?.error || 'Failed to delete the arrangement')
    }
  }

  return (
    <div className="page-constrained">
      {chordProFile && (
        <ChordProViewer
          content={chordProFile.content}
          originalKey={chordProFile.key}
          songKey={view.key || song.default_key}
          label={chordProFile.label}
          onClose={() => setChordProFile(null)}
        />
      )}

      {chordProEdit && song && (
        <ChordProEditor
          title={song.title}
          content={chordProEdit.content}
          originalContent={chordProEdit.originalContent}
          hasEdits={chordProEdit.hasEdits}
          saving={editSaving}
          error={editError}
          onChange={content => setChordProEdit(prev => prev ? { ...prev, content } : null)}
          onSave={saveChordPro}
          onClose={() => { setChordProEdit(null); setEditError(null) }}
          onRevert={revertChordPro}
        />
      )}

      {showAddLink && (
        <AddLinkModal
          songId={song.id}
          arrangementId={arr ? arr.id : null}
          onClose={() => setShowAddLink(false)}
          onSaved={fetchSong}
        />
      )}

      {showUploadModal && (
        <FileUploadModal
          songId={song.id}
          defaultKey={view.key || song.default_key}
          arrangementId={arr ? arr.id : null}
          onClose={() => setShowUploadModal(false)}
          onUploaded={fetchSong}
          mode={uploadMode}
        />
      )}

      {showAddToPlan && song && (
        <AddToPlanModal
          song={song}
          initialArrangementId={arr ? arr.id : null}
          onClose={() => setShowAddToPlan(false)}
        />
      )}

      <Link href="/songs" className="back-link"><ArrowLeft size={14} /> Back to songs</Link>

      {/* Header */}
      <div className="card card--spaced">
        <div className="song-detail-header">
          <h1 className="song-detail-title">
            {song.title}
            {song.retired && (
              <span className="song-retired-badge">Retired</span>
            )}
          </h1>
          {canManageSongs && (
            <div className="song-detail-actions">
              <Link href={`/songs/${song.id}/edit${arr ? `?from=${arr.id}` : ''}`} className="btn btn-sm btn-secondary"><Edit size={14} /> {arrangements.length > 0 ? 'Edit song' : 'Edit'}</Link>
              <button onClick={() => setShowAddToPlan(true)} className="btn btn-sm btn-primary"><Plus size={14} /> Add to plan</button>
            </div>
          )}
        </div>
        <p className="song-detail-author">{song.author}</p>

        {/* Arrangement switcher — shown when the song has arrangements, or to people who can add one. */}
        {(arrangements.length > 0 || canManageSongs) && (
          <div className="arrangement-switcher">
            <div className="arrangement-tabs" role="tablist" aria-label="Arrangements">
              <button type="button" role="tab" aria-selected={!arr}
                className={`arrangement-tab${!arr ? ' arrangement-tab--active' : ''}`}
                onClick={() => selectArrangement(null)}>
                {mainArrangementName}
              </button>
              {arrangements.map(a => (
                <button key={a.id} type="button" role="tab" aria-selected={arr?.id === a.id}
                  className={`arrangement-tab${arr?.id === a.id ? ' arrangement-tab--active' : ''}`}
                  onClick={() => selectArrangement(a.id)}>
                  {a.name}
                </button>
              ))}
              {canManageSongs && (
                <button type="button" className="arrangement-tab arrangement-tab--add" onClick={() => setArrModal('add')}>
                  <Plus size={12} /> Add arrangement
                </button>
              )}
            </div>
            {arr && (
              <div className="arrangement-bar">
                <span className="text-muted text-sm">
                  Key, tempo, notes, structure, files, recordings and links below are for this arrangement.
                </span>
                {canManageSongs && (
                  <span className="arrangement-bar-actions">
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => setArrModal(arr)}><Edit size={14} /> Edit arrangement</button>
                    <button type="button" className="btn btn-sm btn-secondary btn-danger-text" onClick={() => { setArrError(null); setDeleteArr(arr) }}><Trash2 size={14} /> Delete</button>
                  </span>
                )}
              </div>
            )}
            {arrError && <p className="input-error">{arrError}</p>}
          </div>
        )}

        <div className="meta-block">
          {song.category && (
            <div className="meta-row">
              <span className="meta-label">Category</span>
              <CategoryBadge category={song.category} />
            </div>
          )}
          {view.key && (
            <div className="meta-row">
              <span className="meta-label">Key</span>
              <KeyBadge keyOf={view.key} />
            </div>
          )}
          {song.first_line && (
            <div className="meta-row">
              <span className="meta-label">First line</span>
              <span className="first-line-text">&ldquo;{song.first_line}&rdquo;</span>
            </div>
          )}
          {song.tags && song.tags.length > 0 && (
            <div className="meta-row">
              <span className="meta-label">Tags</span>
              <div className="tag-list">
                {song.tags.map(t => <span key={t.id} className="tag">{t.name}</span>)}
              </div>
            </div>
          )}
          {song.bible_references && (
            <div className="meta-row">
              <span className="meta-label">Bible</span>
              <span className="meta-value">{song.bible_references}</span>
            </div>
          )}
          {view.time && (
            <div className="meta-row">
              <span className="meta-label">Time</span>
              <span className="meta-value">{view.time}</span>
            </div>
          )}
          {view.tempo && (
            <div className="meta-row">
              <span className="meta-label">Tempo</span>
              <span className="meta-value">{view.tempo} {isCompound(view.time) ? 'dotted ♩ per min' : 'BPM'}</span>
            </div>
          )}
          {song.ccli_number && (
            <div className="meta-row">
              <span className="meta-label">CCLI</span>
              <span className="ccli-number">{song.ccli_number}</span>
              <a href={`https://songselect.ccli.com/songs/${song.ccli_number}`} target="_blank" rel="noopener noreferrer" className="ccli-link">
                View on SongSelect <ExternalLink size={12} />
              </a>
            </div>
          )}
        </div>

        {/* Notes */}
        {view.notes && (
          <div className="song-notes-block">
            <span className="section-label section-label--tight">Notes</span>
            <p className="detail-text">{view.notes}</p>
          </div>
        )}

        {/* Lyrics */}
        <div>
          <div className="card-header-row">
            <span className="section-label section-label--flush">
              Lyrics{arr?.lyrics ? ` — ${arr.name}` : ''}
            </span>
            {viewLyrics && (
              <button onClick={() => setShowFullLyrics(!showFullLyrics)} className="btn btn-ghost">
                {showFullLyrics ? 'Collapse' : 'Show full lyrics'}
              </button>
            )}
          </div>
          {viewLyrics ? (
            <div className="lyrics-wrap">
              <div style={{ maxHeight: showFullLyrics ? 'none' : 140, overflow: 'hidden' }}>
                <LyricsDisplay lyrics={viewLyrics} />
              </div>
              {!showFullLyrics && (
                <div className="lyrics-fade" />
              )}
            </div>
          ) : (
            <p className="text-muted text-italic">
              No lyrics added yet.{' '}
              {song.ccli_number && (
                <a href={`https://songselect.ccli.com/songs/${song.ccli_number}`} target="_blank" rel="noopener noreferrer" className="link">
                  Find them on SongSelect ↗
                </a>
              )}
            </p>
          )}
        </div>

        {view.structure && (
          <div className="song-section">
            <span className="section-label section-label--tight">Structure</span>
            {renderStructure(view.structure)}
          </div>
        )}

        {(arrHooks.length > 0 || canEditHook) && (
          <div className="song-section">
            <div className="hook-section-head">
              <span className="section-label section-label--tight">Hooks</span>
              {canEditHook && (
                <button className="btn btn-ghost" onClick={() => setHookEditor('add')}>+ Add hook</button>
              )}
            </div>
            {arrHooks.length === 0 && (
              <p className="text-muted text-sm">Write an intro riff, link or outro so the band can see and hear it.</p>
            )}
            {arrHooks.map(h => (
              <div key={h.id} className="hook-item">
                <div className="hook-section-head">
                  <span className="hook-name">{h.name}</span>
                  {canEditHook && (
                    <button className="btn btn-ghost btn-xs" onClick={() => setHookEditor(h)}>Edit</button>
                  )}
                </div>
                <HookDisplay abc={h.abc} />
              </div>
            ))}
          </div>
        )}

        {song.copyright_info && (
          <div className="song-section--bordered">
            <span className="section-label section-label--tight">Copyright</span>
            <p className="detail-text">
              {song.copyright_info}
            </p>
            {song.copyright_link && (
                <a href={song.copyright_link}
                target="_blank"
                rel="noopener noreferrer"
                className="copyright-link"
              >
                {song.copyright_link}
              </a>
            )}
          </div>
        )}

        {isMasterLibrary && (song.in_discover || song.share_all_data || song.in_library || song.is_draft) && (
          <div className="song-section--bordered">
            <span className="section-label section-label--tight">Master library</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', marginTop: '0.25rem' }}>
              {song.is_draft && (
                <span className="text-muted" style={{ fontSize: '0.85rem' }}>⚑ Draft — not yet visible in public library</span>
              )}
              {song.share_all_data && (
                <span className="text-muted" style={{ fontSize: '0.85rem' }}>✓ Share all data enabled</span>
              )}
              {song.in_library && (
                <span className="text-muted" style={{ fontSize: '0.85rem' }}>✓ Added to public library</span>
              )}
              {song.in_discover && (
                <span className="text-muted" style={{ fontSize: '0.85rem' }}>✓ Added to Discover carousel</span>
              )}
              {song.in_discover && discoverImageUrl && (
                <img src={discoverImageUrl} alt="Discover artwork" style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 8, marginTop: '0.5rem', display: 'block' }} />
              )}
              {song.in_discover && song.discover_description && (
                <p className="detail-text" style={{ marginTop: '0.5rem' }}>{song.discover_description}</p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Files */}
      <div className="card card--spaced">
        <div className="card-header-row">
          <span className="section-label section-label--flush">Files</span>
          {canManageSongs && (
            <button onClick={() => openUpload('files')} className="btn btn-primary btn-sm">
              <Plus size={14} /> Upload file
            </button>
          )}
        </div>

        {arrFiles.length > 0 ? (
          <div className={`file-columns${mainFiles.length > 0 && otherFiles.length > 0 ? ' file-columns--two' : ''}`}>
            {mainFiles.length > 0 && (
              <div className="file-list-group">
                <p className="downloads-group-label">
                  Main key{view.key && <> — <KeyBadge keyOf={view.key} /></>}
                </p>
                <div className="file-list">
                  {mainFiles.map(f => (
                    <FileRow key={f.id} file={f} songId={song.id} defaultKey={view.key || song.default_key} isAdmin={canManageSongs} downloadingId={downloadingId} deletingId={deletingId} onDownload={handleDownload} onDelete={handleDelete} onSaved={fetchSong} onView={f.file_type === 'chordpro' ? handleViewChordPro : undefined} onEdit={canManageSongs ? handleEditChordPro : undefined} arrangements={arrangements} mainArrangementName={mainArrangementName} />
                  ))}
                </div>
              </div>
            )}
            {otherFiles.length > 0 && (
              <>
                <div className="file-list-group">
                  <p className="downloads-group-label">Other keys</p>
                  <div className="file-list">
                  {otherFiles.map(f => (
                    <FileRow key={f.id} file={f} songId={song.id} defaultKey={view.key || song.default_key} isAdmin={canManageSongs} downloadingId={downloadingId} deletingId={deletingId} onDownload={handleDownload} onDelete={handleDelete} onSaved={fetchSong} onView={f.file_type === 'chordpro' ? handleViewChordPro : undefined} onEdit={canManageSongs ? handleEditChordPro : undefined} arrangements={arrangements} mainArrangementName={mainArrangementName} />
                  ))}
                </div>
                </div>
              </>
            )}
          </div>
        ) : (
          <p className="text-muted text-italic">
            {arr ? 'No files for this arrangement yet.' : 'No files uploaded yet.'}
            {canManageSongs && <> <button onClick={() => openUpload('files')} className="btn-inline-link">Upload a chord chart or sheet music.</button></>}
          </p>
        )}

        {/* Rehearsal recordings */}
        <RecordingsSection
          songId={song.id}
          recordings={arrRecordings}
          canManage={canManageSongs}
          deletingId={deletingId}
          onUpload={() => openUpload('recordings')}
          onDelete={handleDelete}
        />

        {/* Links */}
        {(arrLinks.length > 0 || canManageSongs) && (
          <>
            <div className="divider" />
            <div className="card-header-row">
              <p className="downloads-group-label">Links</p>
              {canManageSongs && (
                <button onClick={() => setShowAddLink(true)} className="btn btn-primary btn-sm">
                  <Plus size={14} /> Add link
                </button>
              )}
            </div>
            <div className="link-list file-list">
              {arrLinks.map(v => {
                const typeLabel = v.link_type === 'spotify' ? 'Spotify'
                  : v.link_type === 'apple_music' ? 'Apple Music'
                  : v.link_type === 'other' ? 'Link'
                  : 'YouTube'
                const displayLabel = v.label || typeLabel

                if (canManageSongs && editingLinkId === v.id) {
                  return (
                    <div key={v.id} className="link-edit-form">
                      <select className="input input--sm" value={editingLinkForm.link_type} onChange={e => setEditingLinkForm(f => ({ ...f, link_type: e.target.value }))}>
                        <option value="youtube">YouTube</option>
                        <option value="spotify">Spotify</option>
                        <option value="apple_music">Apple Music</option>
                        <option value="other">Other</option>
                      </select>
                      <input className="input input--sm" placeholder="URL" value={editingLinkForm.url} onChange={e => setEditingLinkForm(f => ({ ...f, url: e.target.value }))} />
                      <input className="input input--sm" placeholder="Label (optional)" value={editingLinkForm.label} onChange={e => setEditingLinkForm(f => ({ ...f, label: e.target.value }))} />
                      <div className="link-edit-footer">
                        <button onClick={() => setShowDeleteLink(v.id)} className="btn btn-secondary btn-sm btn-danger-text"><Trash2 size={13} /> Delete</button>
                        <div className="btn-group">
                          <button onClick={() => setEditingLinkId(null)} className="btn btn-secondary btn-sm">Cancel</button>
                          <button onClick={saveEditLink} className="btn btn-primary btn-sm">Save</button>
                        </div>
                      </div>
                    </div>
                  )
                }

                return (
                  <div key={v.id} className="link-row">
                    <a href={v.url} target="_blank" rel="noopener noreferrer" className="youtube-link link-row-anchor">
                      <ExternalLink size={14} />
                      <span className="link-label">{displayLabel}</span>
                      <span className="link-type-label">({typeLabel})</span>
                    </a>
                    {canManageSongs && (
                      <button onClick={() => startEditLink(v)} className="btn btn-secondary btn-sm link-edit-btn"><Edit size={13} /></button>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>

      {/* Usage */}
      <div className="card">
        <div className="section-label">Usage</div>
        <div className="usage-stats-grid">
          <div className="stat-box">
            <div className="stat-number">{song.usage?.times_sung || 0}</div>
            <div className="stat-label">Times sung</div>
          </div>
          <div className="stat-box">
            <div className="stat-number">{song.usage?.times_planned || 0}</div>
            <div className="stat-label">Planned</div>
          </div>
          <div className="stat-box">
            <div className="stat-number">{song.usage?.last_sung ? format(parseISO(song.usage.last_sung), 'd MMMM yyyy') : '—'}</div>
            <div className="stat-label">Last sung</div>
          </div>
          <div className="stat-box">
            <div className="stat-number">{song.usage?.next_planned ? format(parseISO(song.usage.next_planned), 'd MMMM yyyy') : '—'}</div>
            <div className="stat-label">Next planned</div>
          </div>
        </div>
        {song.recent_plans && song.recent_plans.length > 0 && (
          <>
            <p className="downloads-group-label">Recent plans</p>
            {song.recent_plans.map((s: any, i: number) => (
              <Link key={s.id} href={`/plans/${s.id}`} className="recent-plan-row" style={{ borderBottom: i < song.recent_plans!.length - 1 ? '1px solid var(--color-border)' : 'none' }}>
                <span className="recent-plan-date">
                  {s.plan_date ? format(parseISO(s.plan_date), 'd MMMM yyyy') : ''}
                </span>
                {s.key_override && <KeyBadge keyOf={s.key_override} />}
                <span className="text-muted recent-plan-time">{planTimeLabel(s)}</span>
              </Link>
            ))}
          </>
        )}
      </div>
      {canManageSongs && (
        <div className="song-actions-footer">
          <button
            onClick={handleRetire}
            className="btn btn-secondary"
            disabled={retiring}
          >
            {song?.retired ? 'Restore song' : 'Retire song'}
          </button>
          <button
            onClick={() => setShowDeleteSong(true)}
            className="btn btn-secondary btn-danger-text"
          >
            <Trash2 size={14} /> Delete song
          </button>
        </div>
      )}
      {showDeleteSong && (
        <ConfirmModal
          title="Delete song"
          message="Are you sure you want to delete this song? This cannot be undone."
          confirmLabel="Delete song"
          danger
          onConfirm={async () => {
            try {
              await api.delete(`/api/songs/${song.id}`)
              router.push('/songs')
            } catch (err: any) {
              setShowDeleteSong(false)
              alert(err?.response?.data?.error || 'Delete failed. Please try again.')
            }
          }}
          onCancel={() => setShowDeleteSong(false)}
        />
      )}
      {arrModal && (
        <ArrangementModal
          songId={song.id}
          arrangement={arrModal === 'add' ? undefined : arrModal}
          songLyrics={song.lyrics}
          onClose={() => setArrModal(null)}
          onSaved={saved => { setArrModal(null); selectArrangement(saved.id); fetchSong() }}
        />
      )}
      {hookEditor && (
        <HookEditorModal
          songId={song.id}
          arrangementId={arr ? arr.id : null}
          arrangementName={arr ? arr.name : mainArrangementName}
          hook={hookEditor === 'add' ? undefined : hookEditor}
          usedNames={arrHooks.map(h => h.name)}
          defaults={{ key: view.key, timeSignature: view.time, tempo: view.tempo }}
          onClose={() => setHookEditor(null)}
          onSaved={() => { setHookEditor(null); fetchSong() }}
        />
      )}
      {deleteArr && (
        <ConfirmModal
          title="Delete arrangement"
          message={`Delete the "${deleteArr.name}" arrangement? Its files and recordings will move to ${mainArrangementName}.`}
          confirmLabel="Delete arrangement"
          danger
          onConfirm={confirmDeleteArrangement}
          onCancel={() => setDeleteArr(null)}
        />
      )}
      {showDeleteFile && (
        <ConfirmModal
          title="Delete file"
          message="Are you sure you want to delete this file?"
          confirmLabel="Delete file"
          danger
          onConfirm={confirmDeleteFile}
          onCancel={() => setShowDeleteFile(null)}
        />
      )}
      {showDeleteLink && (
        <ConfirmModal
          title="Delete link"
          message="Are you sure you want to delete this link?"
          confirmLabel="Delete link"
          danger
          onConfirm={confirmDeleteLink}
          onCancel={() => setShowDeleteLink(null)}
        />
      )}
    </div>
  )
}
