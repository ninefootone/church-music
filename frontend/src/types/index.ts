export type Role = 'admin' | 'member'
export type TemplateStatus = 'pending' | 'approved' | 'rejected'
export type FileType = 'chords' | 'lead' | 'vocal' | 'full_score' | 'chordpro' | 'other' | 'audio'

// A song's category value. The valid categories live in the database
// (the `categories` table — global + per-church), not hardcoded here.
export type Category = string

export interface Church {
  id: string
  name: string
  slug: string
  invite_code: string
  role: 'admin' | 'member'
  created_at: string
  logo_url?: string
  ccli_number?: string
  subscription_status?: string
}

export interface User {
  id: string
  clerk_id: string
  email: string
  name: string
  created_at: string
}

export interface Membership {
  id: string
  church_id: string
  user_id: string
  role: Role
  joined_at: string
  name?: string
  email?: string
}

export interface SongFile {
  id: string
  song_id: string
  file_type: FileType
  label: string
  key_of: string | null
  r2_key: string
  url?: string
  uploaded_at: string
  has_edits?: boolean
  file_size?: number | null
  uploaded_by_name?: string | null
  arrangement_id?: string | null // NULL = the song's main arrangement
}

// A version of a song (own key, tempo, time signature, notes, structure, files). The song itself is the main
// arrangement. See claude/song-arrangements.md.
export interface SongArrangement {
  id: string
  song_id: string
  name: string
  default_key: string | null
  tempo: number | null
  time_signature: string | null
  notes: string | null
  suggested_structure: string | null
  /** Alternate lyrics (other verses of the same song). NULL = same as the song's. */
  lyrics?: string | null
  position: number
  plan_count?: number
}

/** A short notated riff on an arrangement, saved as ABC text (lib/introHook.ts). */
export interface SongHook {
  id: string
  arrangement_id: string | null
  name: string
  abc: string
  position: number
}

export interface Song {
  id: string
  church_id: string | null
  title: string
  author: string | null
  default_key: string
  category: Category
  first_line: string | null
  lyrics: string | null
  ccli_number: string | null
  ccli_url: string | null
  notes: string | null
  bible_references: string | null
  suggested_structure: string | null
  time_signature: string | null
  tempo: number | null
  default_duration: number | null
  videos?: {
    id: string
    url: string
    label: string | null
    sort_order: number
    link_type: string | null
    arrangement_id?: string | null // NULL = the song's main arrangement
  }[]
  is_template: boolean
  template_status: TemplateStatus | null
  share_all_data: boolean
  copyright_info: string | null
  copyright_link: string | null
  in_discover: boolean
  discover_description: string | null
  discover_image_key: string | null
  retired: boolean
  is_draft: boolean
  in_library: boolean
  is_sample?: boolean
  contributed_by: string | null
  created_at: string
  last_sung?: string | null
  next_planned?: string | null
  tags?: { id: string; name: string }[]
  matched_on?: string[]
  files?: SongFile[]
  recordings?: SongFile[] // rehearsal recordings (audio) — kept out of `files`
  arrangements?: SongArrangement[]
  arrangement_count?: number
  main_arrangement_name?: string | null
  /** Hooks (Intro, Link, Outro…) of every arrangement; arrangement_id NULL = the main one. See lib/introHook.ts. */
  hooks?: SongHook[]
  usage?: {
    times_sung: number
    times_planned: number
    last_sung: string | null
    next_planned: string | null
  }
  recent_plans?: {
    id: string
    plan_date: string
    key_override: string | null
    plan_time: string | null
  }[]
}

export interface PlanItem {
  id: string
  plan_id: string
  type: string
  song_id: string | null
  arrangement_id?: string | null // song arrangement chosen for this plan; NULL = the song's main one
  arrangement_name?: string | null
  song_base_title?: string | null // song title without the arrangement name
  title: string | null
  notes: string | null
  key_override: string | null
  position: number
  song?: Song
}

export interface PlanMusician {
  id: string
  plan_id?: string
  user_id: string | null
  name: string
  role: string
  created_at?: string
  /** Guest musician (invite link, see claude/guest-mode.md). */
  is_guest?: boolean
  /** This row holds the invite link (the guest's first role) — the one to re-issue. */
  guest_has_link?: boolean
  guest_claimed_at?: string | null
  guest_token_expires_at?: string | null
}

export interface Plan {
  id: string
  church_id: string
  plan_date: string
  plan_time: string | null
  plan_start_time?: string | null
  extra_times?: string[]          // further start times for an identical repeat (multi-service-plans.md)
  title: string | null
  public_token: string
  created_at: string
  is_sample?: boolean
  items?: PlanItem[]
}

export interface StatsData {
  top_songs: {
    song_id: string
    title: string
    author: string | null
    category: Category
    count: number
    last_sung: string
  }[]
  total_plans: number
  total_songs: number
  period_days: number
}
