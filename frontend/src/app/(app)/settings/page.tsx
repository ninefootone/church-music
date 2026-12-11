'use client'

import { useState, useEffect, useRef } from 'react'
import { useAuth, useUser } from '@clerk/nextjs'
import { useChurch } from '@/context/ChurchContext'
import api, { setAuthToken } from '@/lib/api'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { LiturgySnippetsManager } from '@/components/ui/LiturgySnippetsManager'
import { PlanTemplatesManager } from '@/components/ui/PlanTemplatesManager'
import { ChurchSuitePanel } from '@/components/ui/ChurchSuitePanel'
import { Copy, Check, RefreshCw, Plus, X } from 'lucide-react'
import { isOnFreePlan } from '@/lib/freePlan'

interface RoleItem {
  id?: string
  name: string
  originalName?: string
}

interface WarningModal {
  type: 'delete' | 'rename'
  role: RoleItem
  index: number
  count: number
  newName?: string
}

export default function SettingsPage() {
  const { getToken } = useAuth()
  const { user } = useUser()
  const { church, isAdmin, refetch } = useChurch()

  const isMasterLibrary = church?.id === process.env.NEXT_PUBLIC_MASTER_CHURCH_ID

  const [churchName, setChurchName] = useState('')
  const [ccliNumber, setCcliNumber] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [showRegenConfirm, setShowRegenConfirm] = useState(false)
  const [subscribed, setSubscribed] = useState<boolean | null>(null)
  const [mailingLoading, setMailingLoading] = useState(false)
  const [logoUploading, setLogoUploading] = useState(false)
  const [logoError, setLogoError] = useState('')

  // Global tags (master library only)
  const [globalTags, setGlobalTags] = useState<{ id: string; name: string }[]>([])
  const [newTagName, setNewTagName] = useState('')
  const [tagsSaving, setTagsSaving] = useState(false)
  const [tagsError, setTagsError] = useState('')
  // Church's own tags (all admins) — view + delete
  const [churchTags, setChurchTags] = useState<{ id: string; name: string; scope: 'global' | 'church'; count: number }[]>([])
  const [churchTagsLoaded, setChurchTagsLoaded] = useState(false)
  const [churchTagsError, setChurchTagsError] = useState('')
  const [pendingDeleteTag, setPendingDeleteTag] = useState<{ id: string; name: string; count: number } | null>(null)

  // Roles
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [rolesLoaded, setRolesLoaded] = useState(false)
  const [newRoleName, setNewRoleName] = useState('')
  const [rolesSaving, setRolesSaving] = useState(false)
  const [rolesSaved, setRolesSaved] = useState(false)
  const [rolesError, setRolesError] = useState('')
  const [warningModal, setWarningModal] = useState<WarningModal | null>(null)
  const dragIndex = useRef<number | null>(null)

  const [categories, setCategories] = useState<{ id: string; value: string; label: string; scope: 'global' | 'church'; count: number }[]>([])
  const [categoriesLoaded, setCategoriesLoaded] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [categorySaving, setCategorySaving] = useState(false)
  const [categoryError, setCategoryError] = useState('')
  const [pendingDeleteCategory, setPendingDeleteCategory] = useState<{ id: string; label: string; count: number } | null>(null)

  useEffect(() => {
    if (church) {
      setChurchName(church.name)
      setCcliNumber(church.ccli_number || '')
      if (!rolesLoaded) {
        api.get(`/api/churches/${church.id}/roles`).then(r => {
          setRoles(r.data.map((role: { id: string; name: string }) => ({ id: role.id, name: role.name, originalName: role.name })))
          setRolesLoaded(true)
        }).catch(() => {})
      }
      if (!categoriesLoaded) {
        api.get('/api/songs/categories/usage').then(r => {
          setCategories(r.data)
          setCategoriesLoaded(true)
        }).catch(() => {})
      }
      if (!churchTagsLoaded) {
        api.get('/api/songs/tags/usage').then(r => {
          setChurchTags(r.data)
          setChurchTagsLoaded(true)
        }).catch(() => {})
      }
      if (church.id === process.env.NEXT_PUBLIC_MASTER_CHURCH_ID) {
        api.get('/api/songs/tags/all').then(r => setGlobalTags(r.data)).catch(() => {})
      }
    }
  }, [church, rolesLoaded])

  useEffect(() => {
    if (!user) return
    // Signed-in route: the backend checks the account's own email.
    getAuthenticatedApi()
      .then(client => client.get('/api/mailing/status'))
      .then(r => setSubscribed(r.data.subscribed))
      .catch(() => {})
  }, [user])

  async function getAuthenticatedApi() {
    const token = await getToken()
    setAuthToken(token)
    return api
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      const client = await getAuthenticatedApi()
      await client.patch(`/api/churches/${church!.id}`, {
        name: churchName,
        ccli_number: ccliNumber || null,
      })
      await refetch()
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to save settings.')
    } finally {
      setSaving(false)
    }
  }

  // Confirmed with the app's ConfirmModal (was the browser's confirm() popup).
  async function handleRegenerateInvite() {
    setShowRegenConfirm(false)
    setRegenerating(true)
    try {
      const client = await getAuthenticatedApi()
      await client.post(`/api/churches/${church!.id}/regenerate-invite`)
      await refetch()
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to regenerate invite code.')
    } finally {
      setRegenerating(false)
    }
  }

  function handleCopy() {
    if (!church) return
    navigator.clipboard.writeText(church.invite_code)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  async function handleUpgrade(priceId: string) {
    if (!church) return
    try {
      const client = await getAuthenticatedApi()
      const { data } = await client.post('/api/stripe/create-checkout-session', { priceId, churchId: church.id })
      window.location.href = data.url
    } catch {
      alert('Something went wrong. Please try again.')
    }
  }

  async function handleManageBilling() {
    if (!church) return
    try {
      const client = await getAuthenticatedApi()
      const { data } = await client.post('/api/stripe/create-portal-session', { churchId: church.id })
      window.location.href = data.url
    } catch {
      alert('Something went wrong. Please try again.')
    }
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !church) return
    setLogoUploading(true)
    setLogoError('')
    try {
      const client = await getAuthenticatedApi()
      const formData = new FormData()
      formData.append('logo', file)
      await client.post(`/api/churches/${church.id}/logo`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      await refetch()
    } catch (err: any) {
      setLogoError(err.response?.data?.error || 'Upload failed.')
    } finally {
      setLogoUploading(false)
      e.target.value = ''
    }
  }

  async function handleMailingToggle() {
    if (!user) return
    setMailingLoading(true)
    try {
      const client = await getAuthenticatedApi()
      if (subscribed) {
        await client.post('/api/mailing/unsubscribe')
        setSubscribed(false)
      } else {
        await client.post('/api/mailing/subscribe')
        setSubscribed(true)
      }
    } catch {
      setError('Failed to update mailing preference.')
    } finally {
      setMailingLoading(false)
    }
  }

  // Roles
  function handleAddRole() {
    const trimmed = newRoleName.trim()
    if (!trimmed) return
    if (roles.some(r => r.name.toLowerCase() === trimmed.toLowerCase())) return
    setRoles(prev => [...prev, { name: trimmed }])
    setNewRoleName('')
  }

  async function handleDeleteRole(index: number) {
    const role = roles[index]
    if (role.id && role.originalName) {
      try {
        const client = await getAuthenticatedApi()
        const { data } = await client.get(`/api/churches/${church!.id}/roles/usage?name=${encodeURIComponent(role.originalName)}`)
        if (data.count > 0) {
          setWarningModal({ type: 'delete', role, index, count: data.count })
          return
        }
      } catch { /* proceed */ }
    }
    setRoles(prev => prev.filter((_, i) => i !== index))
  }

  function confirmDelete(index: number) {
    setRoles(prev => prev.filter((_, i) => i !== index))
    setWarningModal(null)
  }

  async function handleSaveRoles() {
    setRolesSaving(true)
    setRolesError('')
    setRolesSaved(false)
    try {
      const client = await getAuthenticatedApi()
      const { data } = await client.put(`/api/churches/${church!.id}/roles`, {
        roles: roles.map((r, i) => ({ id: r.id, name: r.name.trim(), sort_order: i }))
      })
      setRoles(data.map((role: { id: string; name: string }) => ({ id: role.id, name: role.name, originalName: role.name })))
      setRolesSaved(true)
      setTimeout(() => setRolesSaved(false), 3000)
    } catch {
      setRolesError('Failed to save roles.')
    } finally {
      setRolesSaving(false)
    }
  }

  // Drag and drop (roles)
  function handleDragStart(index: number) {
    dragIndex.current = index
  }

  function handleDragOver(e: React.DragEvent, index: number) {
    e.preventDefault()
    if (dragIndex.current === null || dragIndex.current === index) return
    setRoles(prev => {
      const next = [...prev]
      const [moved] = next.splice(dragIndex.current!, 1)
      next.splice(index, 0, moved)
      dragIndex.current = index
      return next
    })
  }

  function handleDragEnd() {
    dragIndex.current = null
  }

  // Plan item types handlers
  async function handleAddCategory() {
    const label = newCategoryName.trim()
    if (!label || categorySaving) return
    setCategorySaving(true)
    setCategoryError('')
    try {
      const client = await getAuthenticatedApi()
      const { data } = await client.post('/api/songs/categories/church', { label })
      setCategories(prev => prev.some(c => c.id === data.id) ? prev : [...prev, { ...data, count: 0 }])
      setNewCategoryName('')
    } catch (err: any) {
      setCategoryError(err?.response?.data?.error || 'Could not add category.')
    } finally {
      setCategorySaving(false)
    }
  }

  async function handleDeleteCategory() {
    if (!pendingDeleteCategory) return
    const cat = pendingDeleteCategory
    setCategoryError('')
    try {
      const client = await getAuthenticatedApi()
      await client.delete(`/api/songs/categories/church/${cat.id}`)
      setCategories(prev => prev.filter(c => c.id !== cat.id))
    } catch (err: any) {
      setCategoryError(err?.response?.data?.error || 'Could not delete category.')
    } finally {
      setPendingDeleteCategory(null)
    }
  }

  async function handleAddTag() {
    const trimmed = newTagName.trim()
    if (!trimmed) return
    if (globalTags.some(t => t.name.toLowerCase() === trimmed.toLowerCase())) {
      setTagsError('That tag already exists.')
      return
    }
    setTagsSaving(true)
    setTagsError('')
    try {
      const client = await getAuthenticatedApi()
      const { data } = await client.post('/api/songs/tags', { name: trimmed })
      setGlobalTags(prev => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)))
      setNewTagName('')
    } catch (err: any) {
      setTagsError(err.response?.data?.error || 'Failed to add tag.')
    } finally {
      setTagsSaving(false)
    }
  }

  async function handleDeleteTag(id: string) {
    setTagsError('')
    try {
      const client = await getAuthenticatedApi()
      await client.delete(`/api/songs/tags/${id}`)
      setGlobalTags(prev => prev.filter(t => t.id !== id))
    } catch (err: any) {
      setTagsError(err.response?.data?.error || 'Failed to delete tag.')
    }
  }

  async function handleDeleteChurchTag() {
    if (!pendingDeleteTag) return
    const tag = pendingDeleteTag
    setChurchTagsError('')
    try {
      const client = await getAuthenticatedApi()
      await client.delete(`/api/songs/tags/church/${tag.id}`)
      setChurchTags(prev => prev.filter(t => t.id !== tag.id))
    } catch (err: any) {
      setChurchTagsError(err?.response?.data?.error || 'Could not delete tag.')
    } finally {
      setPendingDeleteTag(null)
    }
  }

  const [activeTab, setActiveTab] = useState('church')
  // ChurchSuite tab: only for churches the ChurchSuite sync runs for (it has run at least once). ?tab=churchsuite
  // (the link in the sync email) opens it directly.
  const [csStatus, setCsStatus] = useState<{ enabled: boolean; open: number } | null>(null)
  useEffect(() => {
    if (!church || !isAdmin) return
    ;(async () => {
      try {
        setAuthToken(await getToken())
        const r = await api.get('/api/churchsuite/status')
        setCsStatus(r.data)
        if (r.data.enabled && new URLSearchParams(window.location.search).get('tab') === 'churchsuite') setActiveTab('churchsuite')
      } catch { /* no tab */ }
    })()
    // Once per church — getToken isn't a dependency on purpose (a new function each render would re-fetch).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [church?.id, isAdmin])
  const TABS: { id: string; label: string; masterOnly?: boolean }[] = [
    { id: 'church', label: 'Church' },
    { id: 'billing', label: 'Billing' },
    { id: 'invite', label: 'Invite' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'roles', label: 'Roles' },
    { id: 'servicetext', label: 'Service items' },
    { id: 'plantemplates', label: 'Plan templates' },
    { id: 'categories', label: 'Categories' },
    { id: 'tags', label: 'Tags' },
    ...(csStatus?.enabled ? [{ id: 'churchsuite', label: csStatus.open ? `ChurchSuite (${csStatus.open})` : 'ChurchSuite' }] : []),
  ]

  if (!isAdmin) {
    return (
      <div className="settings-restricted">
        <p className="settings-restricted-text">Only admins can access settings.</p>
      </div>
    )
  }

  return (
    <div>
      <div className="settings-page-header">
        <h1 className="settings-title">Settings</h1>
        <p className="settings-subtitle">Manage your church details</p>
      </div>

      {error && (
        <div className="settings-error">
          {error}
        </div>
      )}

      <div className="help-mobile-select-wrap">
        <select className="input help-mobile-select" value={activeTab} onChange={e => setActiveTab(e.target.value)}>
          {TABS.filter(t => !t.masterOnly || isMasterLibrary).map(t => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
        </select>
      </div>

      <div className="help-layout">
        <nav className="help-sidebar">
          {TABS.filter(t => !t.masterOnly || isMasterLibrary).map(t => (
            <button key={t.id} type="button" className={`help-sidebar-item${activeTab === t.id ? ' help-sidebar-item--active' : ''}`} onClick={() => setActiveTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>

        <div className="help-content">

      {/* Church details */}
      {activeTab === 'church' && (
      <form onSubmit={handleSave}>
        <div className="settings-card settings-card--spaced">
          <h2 className="settings-section-heading">Church details</h2>
          <div className="settings-form-grid">
            <div>
              <label className="settings-label">Church name</label>
              <input className="settings-input" value={churchName} onChange={e => setChurchName(e.target.value)} required />
            </div>
            <div>
              <label className="settings-label">
                CCLI Licence Number <span className="label-note">(optional)</span>
              </label>
              <input className="settings-input" placeholder="e.g. 123456" value={ccliNumber} onChange={e => setCcliNumber(e.target.value)} />
              <p className="settings-hint">
                Used in usage reports. Don't have one?{' '}
                <a href="https://uk.ccli.com" target="_blank" rel="noopener noreferrer" className="link">Get licensed at ccli.com</a>
              </p>
            </div>
          </div>

          <div className="settings-logo-section">
            <label className="settings-label">Church logo <span className="label-note">(optional)</span></label>
            <div className="settings-logo-row">
              {church?.logo_url && (
                <img src={church.logo_url} alt="Church logo" className="settings-logo-preview" />
              )}
              <div>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml,image/webp"
                  className="visually-hidden-input"
                  id="logo-upload"
                  onChange={handleLogoUpload}
                />
                <label htmlFor="logo-upload" className="btn btn-ghost btn-upload-label">
                  {logoUploading ? 'Uploading…' : church?.logo_url ? 'Replace logo' : 'Upload logo'}
                </label>
                {logoError && <p className="settings-hint settings-hint--error">{logoError}</p>}
                <p className="settings-hint">PNG, JPG, SVG or WebP. Max 2MB. Wide/horizontal logos work best — tall or square images will be cropped to fit the nav bar.</p>
              </div>
            </div>
          </div>

          <div className="settings-save-row">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : saved ? <><Check size={15} className="icon-mr" />Saved</> : 'Save changes'}
            </button>
          </div>
        </div>
      </form>
      )}

      {/* Billing */}
      {activeTab === 'billing' && (
        <div className="settings-card">
          <h2 className="settings-section-heading settings-section-heading--tight">Billing</h2>
          <p className="settings-section-desc">Manage your SongStack subscription.</p>
          {church?.free_access && church?.complimentary ? (
            <p className="settings-body-text settings-body-text--spaced">Your church has <strong>complimentary access</strong> to SongStack. There&apos;s nothing to pay.</p>
          ) : isOnFreePlan(church) || (church?.free_access && !['active', 'trialing', 'past_due'].includes(String(church?.subscription_status))) ? (
            <div>
              {church?.free_access ? (
                <p className="settings-body-text settings-body-text--spaced">You have <strong>free access</strong> to SongStack. Subscribe whenever you're ready. Your songs and plans stay exactly as they are.</p>
              ) : (
                <p className="settings-body-text settings-body-text--spaced">You're on the <strong>free plan</strong> — limited to 5 songs and 1 plan.</p>
              )}
              <div className="btn-group">
                <button onClick={() => handleUpgrade(process.env.NEXT_PUBLIC_STRIPE_PRICE_MONTHLY!)} className="btn btn-ghost">£10 / month</button>
                <button onClick={() => handleUpgrade(process.env.NEXT_PUBLIC_STRIPE_PRICE_ANNUAL!)} className="btn btn-primary">£100 / year</button>
              </div>
            </div>
          ) : (
            <div>
              <p className="settings-body-text settings-body-text--spaced">
                Status: <strong style={{ textTransform: 'capitalize' }}>{String(church?.subscription_status) === 'canceled' ? 'Cancelled' : (church?.subscription_status ?? '')}</strong>
              </p>
              <button onClick={handleManageBilling} className="btn btn-ghost">Manage subscription →</button>
            </div>
          )}
        </div>
      )}

      {/* Invite code */}
      {activeTab === 'invite' && (
        <div className="settings-card">
          <h2 className="settings-section-heading settings-section-heading--tight">Invite code</h2>
          <p className="settings-section-desc">Share this code with people you want to join your church.</p>
          <div className="invite-col">
            <div className="invite-code-display">
              {church?.invite_code}
            </div>
            <div className="btn-group">
              <button type="button" className="btn btn-ghost btn-icon-label" onClick={handleCopy}>
                {copied ? <><Check size={15} />Copied</> : <><Copy size={15} />Copy</>}
              </button>
              <button type="button" className="btn btn-ghost btn-icon-label" onClick={() => setShowRegenConfirm(true)} disabled={regenerating}>
                <RefreshCw size={15} />{regenerating ? 'Regenerating…' : 'Regenerate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Email updates */}
      {activeTab === 'notifications' && (
        <div className="settings-grid-mailing settings-card">
          <h2 className="settings-section-heading settings-section-heading--tight">Email updates</h2>
          <p className="settings-section-desc">Occasional news and updates about SongStack. No spam, unsubscribe any time.</p>
          {subscribed === null ? (
            <p className="settings-subtitle">Loading…</p>
          ) : (
            <div className="mailing-col">
              <p className="settings-body-text">
                {subscribed ? 'You\'re subscribed to SongStack updates.' : 'You\'re not currently subscribed.'}
              </p>
              <div>
                <button onClick={handleMailingToggle} disabled={mailingLoading} className="btn btn-ghost btn-link-inline">
                  {mailingLoading ? 'Updating…' : subscribed ? 'Unsubscribe' : 'Subscribe'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Musician roles */}
      {activeTab === 'roles' && (
      <div className="settings-card settings-card--spaced">
        <h2 className="settings-section-heading settings-section-heading--tight">Musician roles</h2>
        <p className="settings-section-desc">
          Customise the roles shown when adding a musician to a plan. Drag to reorder. If none are set, a default list is used.
        </p>

        {rolesError && (
          <div className="settings-error">
            {rolesError}
          </div>
        )}

        <div className="role-chip-list">
          {roles.length === 0 && (
            <p className="form-empty-note">No custom roles yet — defaults will be used.</p>
          )}
          {roles.map((role, i) => (
            <div
              key={role.id || role.name}
              draggable
              onDragStart={() => handleDragStart(i)}
              onDragOver={e => handleDragOver(e, i)}
              onDragEnd={handleDragEnd}
              className="role-chip"
            >
              {role.name}
              <button
                type="button"
                onClick={() => handleDeleteRole(i)}
                className="btn-icon-remove"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>

        <div className="role-add-row">
          <input
            type="text"
            placeholder="New role, e.g. Violin"
            value={newRoleName}
            onChange={e => setNewRoleName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddRole() } }}
            className="role-input"
          />
          <button type="button" onClick={handleAddRole} className="btn btn-ghost btn-icon-label">
            <Plus size={15} />Add
          </button>
        </div>

        <div className="settings-footer-row">
          <button type="button" onClick={handleSaveRoles} className="btn btn-primary" disabled={rolesSaving}>
            {rolesSaving ? 'Saving…' : rolesSaved ? <><Check size={15} className="icon-mr" />Saved</> : 'Save roles'}
          </button>
        </div>
      </div>
      )}

      {activeTab === 'servicetext' && (
        <LiturgySnippetsManager />
      )}

      {activeTab === 'plantemplates' && (
        <PlanTemplatesManager />
      )}

      {activeTab === 'churchsuite' && (
        <ChurchSuitePanel onCountChange={n => setCsStatus(s => (s ? { ...s, open: n } : s))} />
      )}

      {/* Categories */}
      {activeTab === 'categories' && (
      <div className="settings-card settings-card--spaced">
        <h2 className="settings-section-heading settings-section-heading--tight">Categories</h2>
        <p className="settings-section-desc">
          Every song has one category. Praise, Assurance, Response and Other are provided for all churches; add your own below to suit how your church organises its songs.
        </p>

        {categoryError && (
          <div className="settings-error">
            {categoryError}
          </div>
        )}

        <div className="role-chip-list">
          {categories.filter(c => c.scope === 'church').length === 0 && (
            <p className="form-empty-note">No custom categories yet.</p>
          )}
          {categories.filter(c => c.scope === 'church').map(c => (
            <div key={c.id} className="role-chip">
              {c.label}
              <button
                type="button"
                onClick={() => setPendingDeleteCategory({ id: c.id, label: c.label, count: c.count })}
                className="btn-icon-remove"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>

        <div className="role-add-row">
          <input
            type="text"
            placeholder="New category, e.g. Youth"
            value={newCategoryName}
            maxLength={40}
            onChange={e => setNewCategoryName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddCategory() } }}
            className="role-input"
          />
          <button type="button" onClick={handleAddCategory} className="btn btn-ghost btn-icon-label" disabled={categorySaving}>
            <Plus size={15} />{categorySaving ? 'Adding…' : 'Add'}
          </button>
        </div>

        {pendingDeleteCategory && (
          <ConfirmModal
            title="Delete category"
            message={
              pendingDeleteCategory.count > 0
                ? `Delete "${pendingDeleteCategory.label}"? ${pendingDeleteCategory.count} song${pendingDeleteCategory.count === 1 ? '' : 's'} will become uncategorised. This can't be undone.`
                : `Delete "${pendingDeleteCategory.label}"? This can't be undone.`
            }
            confirmLabel="Delete"
            danger
            onConfirm={handleDeleteCategory}
            onCancel={() => setPendingDeleteCategory(null)}
          />
        )}
      </div>
      )}

      {/* Tags */}
      {activeTab === 'tags' && (
      <>
        <div className="settings-card settings-card--spaced">
          <h2 className="settings-section-heading settings-section-heading--tight">Your church&apos;s tags</h2>
          <p className="settings-section-desc">
            Tags your church has added. Add new ones while editing a song; here you can review them and remove any you no longer need. The number shows how many songs use each.
          </p>

          {churchTagsError && (
            <div className="settings-error">{churchTagsError}</div>
          )}

          <div className="role-chip-list">
            {churchTags.filter(t => t.scope === 'church').length === 0 && (
              <p className="form-empty-note">No custom tags yet — add them while editing a song.</p>
            )}
            {churchTags.filter(t => t.scope === 'church').map(t => (
              <div key={t.id} className="role-chip">
                {t.name} · {t.count}
                <button
                  type="button"
                  onClick={() => setPendingDeleteTag({ id: t.id, name: t.name, count: t.count })}
                  className="btn-icon-remove"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>

          {pendingDeleteTag && (
            <ConfirmModal
              title="Delete tag"
              message={
                pendingDeleteTag.count > 0
                  ? `Delete "${pendingDeleteTag.name}"? It will be removed from ${pendingDeleteTag.count} song${pendingDeleteTag.count === 1 ? '' : 's'}. This can't be undone.`
                  : `Delete "${pendingDeleteTag.name}"? This can't be undone.`
              }
              confirmLabel="Delete"
              danger
              onConfirm={handleDeleteChurchTag}
              onCancel={() => setPendingDeleteTag(null)}
            />
          )}
        </div>

        {isMasterLibrary && (
        <div className="settings-card settings-card--spaced">
          <h2 className="settings-section-heading settings-section-heading--tight">Song tags</h2>
          <p className="settings-section-desc">
            Manage the approved tag vocabulary available to all churches. All churches pick from this list — none can create their own.
          </p>

          {tagsError && <div className="settings-error">{tagsError}</div>}

          <div className="role-chip-list">
            {globalTags.length === 0 && (
              <p className="form-empty-note">No tags yet.</p>
            )}
            {globalTags.map(tag => (
              <div key={tag.id} className="role-chip">
                {tag.name}
                <button
                  type="button"
                  onClick={() => handleDeleteTag(tag.id)}
                  className="btn-icon-remove"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>

          <div className="role-add-row">
            <input
              type="text"
              placeholder="e.g. God's Faithfulness"
              value={newTagName}
              onChange={e => setNewTagName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddTag() } }}
              className="role-input"
            />
            <button type="button" onClick={handleAddTag} disabled={tagsSaving} className="btn btn-ghost btn-icon-label">
              <Plus size={15} />{tagsSaving ? 'Adding…' : 'Add'}
            </button>
          </div>
        </div>
        )}
      </>
      )}

        </div>
      </div>

      {/* Warning modal */}
      {warningModal && (
        <div
          className="modal-overlay"
          onClick={e => { if (e.target === e.currentTarget) setWarningModal(null) }}
        >
          <div className="warning-modal-box">
            <h3 className="modal-title">
              {warningModal.type === 'delete' ? 'Delete role?' : 'Rename role?'}
            </h3>
            <p className="modal-body">
              {warningModal.type === 'delete'
                ? `"${warningModal.role.originalName}" is currently assigned to ${warningModal.count} musician${warningModal.count !== 1 ? 's' : ''} in your plans. Deleting it won't remove those existing assignments, but it will no longer appear in the role picker.`
                : `"${warningModal.role.originalName}" is currently assigned to ${warningModal.count} musician${warningModal.count !== 1 ? 's' : ''} in your plans. Renaming it here won't update those existing assignments.`
              }
            </p>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setWarningModal(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => confirmDelete(warningModal.index)}
              >
                {warningModal.type === 'delete' ? 'Delete anyway' : 'Rename anyway'}
              </button>
            </div>
          </div>
        </div>
      )}
      {showRegenConfirm && (
        <ConfirmModal
          title="Regenerate invite code"
          message="Are you sure? The old invite code will stop working immediately."
          confirmLabel="Regenerate"
          onConfirm={handleRegenerateInvite}
          onCancel={() => setShowRegenConfirm(false)}
        />
      )}
    </div>
  )
}
