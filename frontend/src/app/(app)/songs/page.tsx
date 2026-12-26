'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { format, parseISO } from 'date-fns'
import { Search, Plus, ChevronRight, ArrowUpDown, X, Tag } from 'lucide-react'
import { CategoryBadge, KeyBadge, RetiredBadge, DraftBadge, MatchBadge, SampleBadge } from '@/components/ui/badges'
import { Song } from '@/types'
import { useChurch } from '@/context/ChurchContext'
import api from '@/lib/api'

export default function SongsPage() {
  const { church, loading: churchLoading, canManageSongs } = useChurch()
  const [songs, setSongs] = useState<Song[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const [showRetired, setShowRetired] = useState(false)
  const [showDraftOnly, setShowDraftOnly] = useState(false)
  const [sort, setSort] = useState('title')
  const [showSortMenu, setShowSortMenu] = useState(false)
  const [allTags, setAllTags] = useState<{ id: string; name: string; scope: 'global' | 'church' }[]>([])
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [showTagFilter, setShowTagFilter] = useState(false)
  const [allCategories, setAllCategories] = useState<{ id: string; value: string; label: string; scope: 'global' | 'church' }[]>([])
  const isMasterLibrary = church?.id === process.env.NEXT_PUBLIC_MASTER_CHURCH_ID

  // Each fetch gets a number; only the newest one is allowed to update the list.
  // Without this, typing fires a request per keystroke and whichever reply lands
  // LAST wins — so a slow reply for "Joyful N" could overwrite "Joyful Noise".
  const latestRequest = useRef(0)

  useEffect(() => {
    if (!church) return
    // Wait until typing pauses (300ms) before searching; other filters fire at once.
    const timer = setTimeout(fetchSongs, search ? 300 : 0)
    return () => clearTimeout(timer)
  }, [church, search, activeCategory, selectedTags, showRetired, showDraftOnly, sort])

  useEffect(() => {
    if (!church) return
    api.get('/api/songs/tags/all').then(res => setAllTags(res.data)).catch(() => {})
    api.get('/api/songs/categories/all').then(res => setAllCategories(res.data)).catch(() => {})
  }, [church])

  const fetchSongs = async () => {
    const requestId = ++latestRequest.current
    try {
      setLoading(true)
      const params: Record<string, string> = {}
      if (search) params.search = search
      if (activeCategory !== 'all') params.category = activeCategory
      if (selectedTags.length > 0) params.tags = selectedTags.join(',')
      if (showRetired) params.include_retired = 'true'
      if (showDraftOnly) params.draft_only = 'true'
      if (sort !== 'title') params.sort = sort
      const { data } = await api.get('/api/songs', { params })
      if (requestId !== latestRequest.current) return // a newer search has started
      setSongs(data)
      setLoadError(false)
    } catch (err) {
      if (requestId !== latestRequest.current) return
      console.error('Failed to fetch songs:', err)
      setLoadError(true) // show a message instead of leaving the old list on screen
    } finally {
      if (requestId === latestRequest.current) setLoading(false)
    }
  }

  if (churchLoading) return <div className="text-muted dash-loading">Loading…</div>

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Songs</h1>
        <div className="page-header-actions">
          {canManageSongs && isMasterLibrary && (
            <button
              onClick={() => setShowDraftOnly(v => !v)}
              className={`btn-text${showDraftOnly ? ' is-active' : ''}`}
            >
              {showDraftOnly ? 'All songs' : 'Draft songs'}
            </button>
          )}
          {canManageSongs && (
            <button
              onClick={() => setShowRetired(v => !v)}
              className="btn-text"
            >
              {showRetired ? 'Hide retired' : 'Show retired'}
            </button>
          )}
          {canManageSongs && (
            <Link href="/songs/new" className="btn btn-primary btn-compact">
              <Plus size={16} /> Add new
            </Link>
          )}
        </div>
      </div>

      <div className="songs-search-bar">
        <div className="songs-search-wrap">
          <Search size={16} className="songs-search-icon" />
          <input
            className="input songs-search-input"
            type="text"
            placeholder="Search by title, author, theme or lyric…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button
              className="songs-search-clear"
              onClick={() => setSearch('')}
              aria-label="Clear search"
            >
              <X size={15} />
            </button>
          )}
        </div>
        <div className="songs-sort-wrap">
          <button
            className={`btn btn-secondary songs-sort-btn${sort !== 'title' ? ' is-active' : ''}`}
            onClick={() => setShowSortMenu(v => !v)}
          >
            <ArrowUpDown size={15} />
          </button>
          {showSortMenu && (
            <div className="songs-sort-menu">
              {([
                ['title', 'A – Z'],
                ['most_sung', 'Most sung'],
                ['least_sung', 'Least sung'],
                ['recent', 'Recently sung'],
                ['oldest', 'Sung long ago'],
              ] as [string, string][]).map(([value, label]) => (
                <button
                  key={value}
                  onClick={() => { setSort(value); setShowSortMenu(false) }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '10px 14px', background: sort === value ? 'var(--color-brand-50)' : 'transparent', color: sort === value ? 'var(--color-brand-600)' : 'var(--color-text)', fontWeight: sort === value ? 600 : 400, fontSize: 'var(--text-sm)', border: 'none', cursor: 'pointer' }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="songs-filter-row">
        <button className={`filter-chip ${activeCategory === 'all' ? 'is-active' : ''}`} onClick={() => setActiveCategory('all')}>All</button>
        {allCategories.map(cat => (
          <button key={cat.id} className={`filter-chip ${activeCategory === cat.value ? 'is-active' : ''}`} onClick={() => setActiveCategory(cat.value)}>
            {cat.label}
          </button>
        ))}
      </div>

      <div className="songs-tagfilter">
        <button
          className={`btn btn-secondary songs-tagfilter-toggle${selectedTags.length ? ' is-active' : ''}`}
          onClick={() => setShowTagFilter(v => !v)}
        >
          <Tag size={15} /> Tags{selectedTags.length > 0 ? ` (${selectedTags.length})` : ''}
        </button>
        {selectedTags.length > 0 && (
          <button className="btn-text" onClick={() => setSelectedTags([])}>Clear tags</button>
        )}
        {showTagFilter && (
          <div className="songs-tagfilter-panel">
            {allTags.length === 0 ? (
              <p className="settings-hint">No tags yet.</p>
            ) : (
              <div className="tag-picker">
                {allTags.map(tag => {
                  const sel = selectedTags.includes(tag.id)
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      className={`tag-chip ${sel ? 'tag-chip--selected' : ''}`}
                      onClick={() => setSelectedTags(prev => sel ? prev.filter(t => t !== tag.id) : [...prev, tag.id])}
                    >
                      {tag.name}
                      {sel && <X size={11} className="tag-chip-x" />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="songs-table">
        {loading ? (
          <div className="songs-table-empty">Loading songs…</div>
        ) : loadError ? (
          <div className="songs-table-empty">
            <span className="text-danger">Couldn&apos;t load songs. Check your connection and try again.</span>{' '}
            <button type="button" className="btn-text" onClick={fetchSongs}>Try again</button>
          </div>
        ) : songs.length === 0 ? (
          <div className="songs-table-empty">
            No songs found.{canManageSongs && <> <Link href="/songs/new" className="link">Add one?</Link></>}
          </div>
        ) : songs.map((song, i) => (
          <Link key={song.id} href={`/songs/${song.id}`} className="song-row" style={song.retired ? { opacity: 0.5 } : undefined}>
            <div className="dash-row-content">
              <div className="song-title">
                {song.title}
                {/* +1: the song itself is the main arrangement (see claude/song-arrangements.md) */}
                {!!song.arrangement_count && <span className="badge badge-arrangement">{song.arrangement_count + 1} arrangements</span>}
              </div>
              <div className="song-meta song-meta--col">
                {song.first_line && (
                  <span className="dash-row-meta--italic">{song.first_line}</span>
                )}
                <div className="song-row-badges-mobile">
                  {song.matched_on?.filter(r => r !== 'title').map(r => <MatchBadge key={r} reason={r} />)}
                  {song.default_key && <KeyBadge keyOf={song.default_key} />}
                  {song.category && <CategoryBadge category={song.category} />}
                  {song.retired && <RetiredBadge />}
                  {song.is_sample && <SampleBadge />}
                  {isMasterLibrary && song.is_draft && <DraftBadge />}
                </div>
                <div className="dash-row-dates">
                  {song.last_sung && (
                    <span className="dash-row-meta--xs">
                      <strong>Last sung</strong>{' '}{format(parseISO(song.last_sung as string), 'd MMM yyyy')}
                    </span>
                  )}
                  {song.next_planned && (
                    <span className="dash-row-meta--xs">
                      <strong>Planned</strong>{' '}{format(parseISO(song.next_planned as string), 'd MMM yyyy')}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="song-row-badges-desktop">
              {song.matched_on?.filter(r => r !== 'title').map(r => <MatchBadge key={r} reason={r} />)}
              {song.default_key && <KeyBadge keyOf={song.default_key} />}
              {song.category && <CategoryBadge category={song.category} />}
              {song.retired && <RetiredBadge />}
              {song.is_sample && <SampleBadge />}
              {isMasterLibrary && song.is_draft && <DraftBadge />}
              <ChevronRight size={18} className="text-muted" />
            </div>
          </Link>
        ))}
      </div>
      {/* Tempo & time moved out of the header (2026-11-26): useful for filling in the whole library for the iPad
          metronome, but most people don't need it, so it's a quiet link under the list. */}
      {canManageSongs && songs.length > 0 && (
        <p className="songs-footer-note">
          Using the app&apos;s metronome? <Link href="/songs/tempo" className="link-brand">Fill in tempos and time signatures</Link> for all your songs.
        </p>
      )}
    </div>
  )
}
