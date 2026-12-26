'use client'

import { useEffect, useState } from 'react'
import { Mail } from 'lucide-react'
import { useChurch } from '@/context/ChurchContext'
import api from '@/lib/api'
import FeedbackForm from '@/components/ui/FeedbackForm'

interface Member {
  id: string
  user_id: string
  name: string
  email: string
  image_url?: string
  role: string
}

interface HelpTopic {
  id: string
  title: string
  content: () => React.ReactNode
}

interface HelpSection {
  section: string
  topics: HelpTopic[]
}

function GetHelpContent({ admins, loading, showForm, onShowForm, onFormSuccess }: {
  admins: Member[]
  loading: boolean
  showForm: boolean | 'sent'
  onShowForm: () => void
  onFormSuccess: () => void
}) {
  return (
    <div>
      <div className="help-content-block">
        <h3 className="help-content-subheading">Your church admins</h3>
        <p className="help-content-body">
          For questions about your song library, plans, or access — get in touch with one of your church admins directly.
        </p>
        {loading ? (
          <p className="text-muted">Loading…</p>
        ) : admins.length === 0 ? (
          <p className="text-muted">No admins found.</p>
        ) : (
          <div className="help-admin-list">
            {admins.map(admin => (
              <div key={admin.id} className="help-admin-row">
                <div className="member-avatar-wrap">
                  {admin.image_url ? (
                    <img src={admin.image_url} alt={admin.name || admin.email} className="member-avatar-img" />
                  ) : (
                    <div className="member-avatar-placeholder">
                      {(admin.name || admin.email || '?').charAt(0).toUpperCase()}
                    </div>
                  )}
                </div>
                <div className="help-admin-info">
                  <p className="help-admin-name">{admin.name || admin.email}</p>
                  {admin.name && admin.email && (
                    <a href={`mailto:${admin.email}`} className="help-admin-email">
                      <Mail size={13} />{admin.email}
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="help-content-block">
        <h3 className="help-content-subheading">SongStack support</h3>
        <p className="help-content-body">
          Found a bug, got a feature request, or just want to say hello? Get in touch with the SongStack team below.
        </p>
        {showForm === 'sent' ? (
          <p className="help-content-body" style={{ color: 'var(--color-brand-500)', fontWeight: 600 }}>Thanks! We&apos;ll get back to you as soon as we can.</p>
        ) : showForm ? (
          <FeedbackForm onSuccess={onFormSuccess} />
        ) : (
          <button className="btn btn-ghost" onClick={onShowForm}>
            Contact SongStack →
          </button>
        )}
      </div>
    </div>
  )
}

export default function HelpPage() {
  const { church } = useChurch()
  const [admins, setAdmins] = useState<Member[]>([])
  const [loading, setLoading] = useState(true)
  const [activeId, setActiveId] = useState('what-is-song-stack')
  const [showContactForm, setShowContactForm] = useState<boolean | 'sent'>(false)
  const [openSections, setOpenSections] = useState<Set<string>>(
    new Set(['Getting started'])
  )

  const toggleSection = (section: string, topics: HelpTopic[]) => {
    if (topics.length === 1) {
      selectTopic(section, topics[0].id)
      return
    }
    setOpenSections(prev => {
      const next = new Set(prev)
      if (next.has(section)) { next.delete(section) } else { next.add(section) }
      return next
    })
  }

  const selectTopic = (sectionName: string, topicId: string) => {
    setActiveId(topicId)
    setOpenSections(prev => new Set(prev).add(sectionName))
  }

  useEffect(() => {
    if (!church) return
    api.get('/api/members')
      .then(r => setAdmins(r.data.filter((m: Member) => m.role === 'admin')))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [church])

  const helpSections: HelpSection[] = [
    {
      section: 'Getting started',
      topics: [
        {
          id: 'what-is-song-stack',
          title: 'What is SongStack?',
          content: () => (
            <div>
              <p className="help-content-body">
                SongStack is a tool for churches to manage their song library and plan worship services. It gives your whole team — musicians, band leaders, and admins — a shared space to organise music, build service plans, and share resources.
              </p>
              <p className="help-content-body">
                There are two main areas:
              </p>
              <p className="help-content-body">
                <strong>Songs:</strong> your church&apos;s full song library. Each song can hold lyrics, chord charts, PDFs, key information, tags, CCLI details, and more.
              </p>
              <p className="help-content-body">
                <strong>Plans:</strong> individual service plans, each with a running order of songs, assigned musicians, a shared set viewer, and options to download or email the plan.
              </p>
              <p className="help-content-body">
                Your role determines what you can do. Admins have full access. Members can view the library and plans they&apos;re part of. Admins can grant additional permissions to individual members from the Team page.
              </p>
              <p className="help-content-body">
                <strong>Getting around:</strong> on a computer, every page is in the bar along the top. On a phone, use the tabs along the bottom (Home, Songs, Plans and Discover). <strong>Stats</strong> (and, for admins, <strong>Team</strong> and <strong>Church settings</strong>) are in the menu under your picture, top right, along with your account and sign out. You can also reach Stats from <strong>Song stats</strong> on the home page.
              </p>
            </div>
          ),
        },
        {
          id: 'sample-content',
          title: 'The sample songs and plan',
          content: () => (
            <div>
              <p className="help-content-body">
                When you set up a new church, SongStack adds three sample songs and a sample plan so you can see straight away how everything fits together. The songs come with lyrics, chord charts and sheet music, and are shared with permission from Joyful Noise, Awesome Cutlery and Ben Slee Music.
              </p>
              <p className="help-content-body">
                The sample plan is a <strong>draft</strong> for a Sunday a week or two ahead, so only admins and members who can add &amp; edit plans see it. It shows a running order with songs and service items you can open, edit or try in the set viewer.
              </p>
              <p className="help-content-body">
                Samples are marked <strong>Sample</strong> in your lists. They don&apos;t count towards the free plan&apos;s limit of 5 songs and 1 plan, so you can still add your own. Edit them, keep them or delete them whenever you like.
              </p>
            </div>
          ),
        },
        {
          id: 'signing-in',
          title: 'Signing in and your account',
          content: () => (
            <div>
              <p className="help-content-body">
                You can sign in with an email and password, or with your Google or Apple account. The same account works on the website and in the SongStack app for iPad, iPhone and Mac. The app needs iPadOS or iOS 16.4 or later (an iPad from 2017 or newer, or an iPhone 8 or newer), or a Mac with Apple silicon. On an older device, use the website instead.
              </p>
              <p className="help-content-body">
                Your account is tied to a church. If you&apos;ve been invited to join a church on SongStack, follow the invite link in the message you received — this connects your account to that church automatically.
              </p>
              <p className="help-content-body">
                If you need to join a church and don&apos;t have an invite link, ask one of your church admins. They can find the invite link on the Team page.
              </p>
              <p className="help-content-body">
                You can belong to more than one church — for example if you play at two churches. Open the menu (your picture, top right) and choose <strong>Join or create another church</strong>, or just open another church&apos;s invite link. When you&apos;re in more than one, the same menu lists <strong>Your churches</strong>: pick one to switch. SongStack remembers your choice on each browser. In the app, switch churches in <strong>Settings → Account → Church</strong> (tap <strong>Change</strong>).
              </p>
              <p className="help-content-body">
                <strong>Invited as a guest musician?</strong> Open the link you were sent, sign in or create a free account, and tap <strong>Open the plan</strong>. You&apos;ll see the plans you&apos;re playing in — on the website or in the app — and nothing else in that church. See <strong>Plans → Guest musicians</strong>.
              </p>
              <p className="help-content-body">
                <strong>Using Apple&apos;s Hide My Email?</strong> Apple then gives SongStack a private relay address instead of your real one, which creates a separate account that isn&apos;t connected to your church yet. Enter your church&apos;s invite code to join it (on the website, or on the <strong>Join your church</strong> screen in the app), or sign in with the email address you were invited with.
              </p>
            </div>
          ),
        },
        {
          id: 'your-account',
          title: 'Your account',
          content: () => (
            <div>
              <p className="help-content-body">
                Open the avatar menu in the top navigation and choose <strong>Account</strong>. There you can change your name and photo, update your email address and password, and connect or disconnect Google or Apple sign-in.
              </p>
              <p className="help-content-body">
                Your name is what other people see on the Team page and on plans where you&apos;re listed as a musician. If you change it on the Account page, it updates across SongStack automatically.
              </p>
              <p className="help-content-body">
                Our <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-brand-500)', fontWeight: 600 }}>privacy policy</a> explains what we store about you and how long we keep it.
              </p>
            </div>
          ),
        },
        {
          id: 'deleting-your-account',
          title: 'Deleting your account',
          content: () => (
            <div>
              <p className="help-content-body">
                You can delete your own account at any time, on the website or in the app. It is immediate and can&apos;t be undone.
              </p>
              <p className="help-content-body">
                <strong>On the website:</strong> open the avatar menu, choose <strong>Account</strong>, scroll below your profile to <strong>Delete account</strong>, and click <strong>Delete my account</strong>. You&apos;ll be asked to type DELETE to confirm.
              </p>
              <p className="help-content-body">
                <strong>In the app (iPad, iPhone or Mac):</strong> go to <strong>Settings</strong> and use the red <strong>Delete account</strong> card at the very bottom. If you haven&apos;t joined a church yet, there&apos;s a <strong>Delete my account</strong> link on the Join your church screen.
              </p>
              <p className="help-content-body">
                <strong>What happens:</strong> your account and personal details are removed. Your name on past plans becomes &ldquo;Former member&rdquo;. Shared PDF markings you drew stay for the church but are no longer attributed to you. Your personal markings are deleted, and the app clears your markings, downloads and custom sets from the device you delete from. Copies can remain in our nightly backups for up to 14 days.
              </p>
              <p className="help-content-body">
                <strong>When it&apos;s blocked:</strong> you&apos;ll see a message explaining why, and nothing is changed. This happens if you&apos;re the only admin of a church that still has other members (make someone else an admin from the Team page first), or if your church has an active subscription (cancel it under <strong>Settings → Billing</strong> first).
              </p>
              <p className="help-content-body">
                <strong>If you&apos;re the last member</strong> of your church, deleting your account also deletes the church, its songs, plans and files. The confirmation names the church so you can see this before you go ahead.
              </p>
            </div>
          ),
        },
      ],
    },
    {
      section: 'Songs',
      topics: [
        {
          id: 'browsing-songs',
          title: 'Browsing the song library',
          content: () => (
            <div>
              <p className="help-content-body">
                The Songs page lists every song in your church&apos;s library. You can search by title, author, or lyric, and filter by tag or category using the controls at the top of the page.
              </p>
              <p className="help-content-body">
                Songs can be sorted by title, most sung, least sung, recently sung, or sung long ago — useful for spotting songs that haven't been used in a while.
              </p>
              <p className="help-content-body">
                Retired songs are hidden by default. Use the <strong>Show retired</strong> toggle to include them in the list.
              </p>
            </div>
          ),
        },
        {
          id: 'finding-songs-in-discover',
          title: 'Finding songs in Discover',
          content: () => (
            <div>
              <p className="help-content-body">
                <strong>Discover</strong> is a shared library of songs — public-domain hymns and songs SongStack has permission to share — kept separate from your church&apos;s own library. It&apos;s where you find new material and add it to your library in one tap.
              </p>
              <p className="help-content-body">
                The page has two parts: a short list of <strong>curated highlights</strong> at the top, and a searchable <strong>Song library</strong> below. In the Song library you can search by title or author, filter by category, and filter by <strong>tag</strong> to browse by theme.
              </p>
              <p className="help-content-body">
                Open the <strong>Tags</strong> filter and pick one or more tags — the list narrows to songs carrying every tag you choose, so combine tags to focus in, and use <strong>Clear tags</strong> to start over. Only tags that appear on songs in the shared library are shown, so every tag returns results.
              </p>
              <p className="help-content-body">
                To add a song, use <strong>Add to library</strong> — this copies it into your church&apos;s library. Some songs include lyrics and files ready to use; others you&apos;ll complete yourself or access through SongSelect. Adding songs needs the <strong>Manage songs</strong> permission; members without it see a note to ask an admin.
              </p>
            </div>
          ),
        },
        {
          id: 'categories-and-tags',
          title: 'Categories and tags',
          content: () => (
            <div>
              <p className="help-content-body">
                <strong>Categories</strong> and <strong>tags</strong> organise your library in two different ways. Each song has exactly <strong>one category</strong> (chosen from a dropdown) and can carry <strong>any number of tags</strong>. Categories are broad buckets like Praise, Assurance or Response; tags describe themes like Grace, Advent or Communion, so songs are findable by subject.
              </p>
              <p className="help-content-body">
                Both come in two kinds: a set of <strong>suggested</strong> options shared across SongStack, plus your church&apos;s <strong>own</strong> options. Your church&apos;s categories and tags are private to your church — they never appear in Discover or in other churches&apos; libraries.
              </p>
              <p className="help-content-body">
                On the Songs page, use the category chips and the <strong>Tags</strong> filter to narrow the list. You can pick one category and combine it with several tags at once.
              </p>
              <p className="help-content-body">
                Admins can add and remove the church&apos;s own categories and tags in <strong>Settings</strong>, where each shows how many songs use it. Deleting a tag removes it from those songs; deleting a category leaves those songs uncategorised. The suggested (shared) categories and tags can&apos;t be edited or deleted.
              </p>
            </div>
          ),
        },
        {
          id: 'adding-a-song',
          title: 'Adding a new song',
          content: () => (
            <div>
              <p className="help-content-body">
                From the Songs page, click <strong>Add song</strong>. Title and category are required — everything else is optional but recommended.
              </p>
              <p className="help-content-body">
                Key fields to fill in:
              </p>
              <p className="help-content-body">
                <strong>Title:</strong> how the song appears across SongStack and in exported plans.
              </p>
              <p className="help-content-body">
                <strong>Default key:</strong> the key your church typically plays the song in. This can be overridden per plan.
              </p>
              <p className="help-content-body">
                <strong>Category:</strong> pick one from the dropdown — a broad bucket like Praise or Response (required). <strong>Tags:</strong> add as many as you like to describe the song&apos;s themes. Both drive filtering across the library and plan builder. See <em>Categories and tags</em> for how your church adds its own.
              </p>
              <p className="help-content-body">
                <strong>CCLI number:</strong> enter the song&apos;s CCLI number for licence reporting.
              </p>
              <p className="help-content-body">
                <strong>Lyrics:</strong> paste lyrics directly. These appear on the song page and, while planning, via the <strong>Show lyrics</strong> button on a plan&apos;s running order. They are not shown on the public share link.
              </p>
              <p className="help-content-body">
                <strong>Structure:</strong> set a default structure (e.g. Intro, Verse, Chorus, Bridge) using the structure builder. This can be customised per plan.
              </p>
              <p className="help-content-body">
                Once saved, you can upload files (chord charts, PDFs) from the song detail page.
              </p>
            </div>
          ),
        },
        {
          id: 'editing-a-song',
          title: 'Editing a song',
          content: () => (
            <div>
              <p className="help-content-body">
                Open the song from your library and click <strong>Edit</strong>. You can update any field — title, author, key, lyrics, tags, CCLI details, structure, and more.
              </p>
              <p className="help-content-body">
                Changes are saved when you click <strong>Save changes</strong>. Edits to a song&apos;s default structure don&apos;t affect structures that have already been customised on individual plans.
              </p>
              <p className="help-content-body">
                If the song has more than one arrangement, the button reads <strong>Edit song</strong>, and the key, time signature, tempo, notes and structure on that page are the <strong>Standard</strong> arrangement&apos;s. To change another arrangement, select it on the song page and click <strong>Edit arrangement</strong> — see <strong>Songs → Arrangements</strong>.
              </p>
            </div>
          ),
        },
        {
          id: 'arrangements',
          title: 'Arrangements',
          content: () => (
            <div>
              <p className="help-content-body">
                An <strong>arrangement</strong> is another version of the same song — for example a contemporary version of a hymn, or a slower version you use at evening services. Each arrangement has its own key, tempo, time signature, notes, structure, files, rehearsal recordings and links. The lyrics, CCLI number, tags and copyright are shared by every arrangement.
              </p>
              <p className="help-content-body">
                <strong>Adding one:</strong> on the song page, click <strong>+ Add arrangement</strong> under the author and give it a name. It starts with the song&apos;s key, tempo, time signature and notes; its structure and files start empty. The song&apos;s original version is called <strong>Standard</strong>.
              </p>
              <p className="help-content-body">
                <strong>Switching:</strong> the pills under the author (e.g. <strong>Standard · Contemporary</strong>) switch between arrangements. Everything below them — key, tempo, notes, structure, files, recordings and links — is for the selected arrangement. To add files, recordings or links to an arrangement, select it first and then upload or add them as normal.
              </p>
              <p className="help-content-body">
                <strong>Editing:</strong> select the arrangement and click <strong>Edit arrangement</strong>. To move a file to a different arrangement, edit the file and change its <strong>Arrangement</strong>.
              </p>
              <p className="help-content-body">
                <strong>Deleting:</strong> select it and click <strong>Delete</strong>. You can&apos;t delete an arrangement while a plan uses it — change those plans first. When you delete one, its files, recordings and links move to Standard rather than being lost.
              </p>
              <p className="help-content-body">
                In the song list, a song with arrangements shows a small label such as <strong>2 arrangements</strong>. Arrangements can be managed by admins and members with <strong>Add &amp; edit songs</strong>.
              </p>
            </div>
          ),
        },
        {
          id: 'uploading-files',
          title: 'Uploading files (PDF & ChordPro)',
          content: () => (
            <div>
              <p className="help-content-body">
                SongStack supports two file types for each song:
              </p>
              <p className="help-content-body">
                <strong>PDF:</strong> chord charts, sheet music, or any printable document. PDFs can be merged and downloaded as a single file from a plan&apos;s set picker.
              </p>
              <p className="help-content-body">
                <strong>ChordPro (.cho / .chordpro):</strong> a plain-text format for chord charts that renders in the browser. ChordPro files support key transposition in the set viewer.
              </p>
              <p className="help-content-body">
                To upload, open the song and click <strong>Upload file</strong>, then drag files into the box or click it to choose them. You can upload multiple files at once and give each one a label (e.g. &quot;Guitar chart&quot;, &quot;Full score&quot;). Labels can be edited after upload.
              </p>
              <p className="help-content-body">
                Audio files go in <strong>Rehearsal recordings</strong> instead — see <strong>Songs → Rehearsal recordings</strong>.
              </p>
              <p className="help-content-body">
                Give each file the key it&apos;s written in. On the song page files are listed under <strong>Main key</strong> and <strong>Other keys</strong>, and on a plan the files in that plan&apos;s key are listed first.
              </p>
              <p className="help-content-body">
                <strong>Editing a ChordPro file:</strong> admins and members with <strong>Add &amp; edit songs</strong> can click <strong>Edit ChordPro content</strong> on a ChordPro file&apos;s row on the song page. The editor shows the text on the left and a live preview on the right (on a phone or narrow window, switch between them with the <strong>Edit</strong> and <strong>Preview</strong> tabs). Mistakes are listed underneath with a link to the line: an unclosed chord bracket or an unfinished <code>{'{…}'}</code> must be fixed before you can save, while likely typos are only warnings. Your edited version is kept separately from the file you uploaded, and <strong>Revert to original</strong> puts the uploaded version back.
              </p>
              <p className="help-content-body">
                A note on copyright: uploading files doesn&apos;t grant you the right to reproduce them. Make sure your church holds a valid CCLI licence that covers the songs you&apos;re uploading charts for.
              </p>
            </div>
          ),
        },
        {
          id: 'rehearsal-recordings',
          title: 'Rehearsal recordings',
          content: () => (
            <div>
              <p className="help-content-body">
                Each song can have recordings for your team to practise with — for example a voice memo of the guitar or piano and vocal, played in the key your church uses. You&apos;ll find them on the song page under <strong>Rehearsal recordings</strong>, and when you expand a song on a plan — anyone in your church can play or download them.
              </p>
              <p className="help-content-body">
                <strong>Only upload recordings your own team has made</strong> (or that you have permission to share). Please don&apos;t upload album tracks or backing tracks you&apos;ve bought or downloaded. To point people to the original song, use <strong>Add link</strong> on the song page for Spotify, Apple Music or YouTube instead.
              </p>
              <p className="help-content-body">
                <strong>Uploading:</strong> admins and members with <strong>Add &amp; edit songs</strong> can click <strong>Upload recording</strong> on the song page. You can upload m4a, mp3, aac or wav files, up to 50MB each, and confirm they&apos;re your own recordings. Each church has 1GB for recordings — the upload box shows how much you&apos;ve used. Deleting a recording frees up its space.
              </p>
              <p className="help-content-body">
                <strong>Recording on an iPhone:</strong> record in the Voice Memos app, then tap the recording, tap Share and choose <strong>Save to Files</strong>. On the SongStack website, click Upload recording and pick it from Files.
              </p>
              <p className="help-content-body">
                <strong>Asking for a recording to be removed:</strong> if you&apos;re on a recording and would rather it wasn&apos;t shared, click <strong>Ask to remove</strong> next to it. This emails your church&apos;s admins, who can reply to you and delete it.
              </p>
              <p className="help-content-body">
                Recordings can only be played by signed-in members of your church. They aren&apos;t included in shared plan links or plan emails. In the app, tap <strong>Listen</strong> in the song viewer to play them; they also download with your plans for offline use.
              </p>
            </div>
          ),
        },
        {
          id: 'tempo-and-time',
          title: 'Tempo & time',
          content: () => (
            <div>
              <p className="help-content-body">
                The metronome in the SongStack app (iPad, iPhone and Mac) starts at each song&apos;s <strong>tempo</strong>, and uses the <strong>time signature</strong> to click the quavers (in threes for 6/8, 9/8 and 12/8) and to accent the first beat. To fill these in quickly for your whole library, go to <strong>Songs</strong> and click <strong>Fill in tempos and time signatures</strong> under the list (admins and members with <strong>Add &amp; edit songs</strong>).
              </p>
              <p className="help-content-body">
                The page starts on <strong>Missing something</strong>: every song (and each extra arrangement) that&apos;s missing a tempo or time signature. Type a tempo and press Tab or Enter, or pick a time signature — each change saves straight away and shows <strong>✓ Saved</strong>. Songs you finish stay on the list until you reload, so it doesn&apos;t jump about while you work. <strong>All songs</strong> shows everything, and you can search by title or author.
              </p>
              <p className="help-content-body">
                Where the song has a CCLI number, <strong>CCLI ↗</strong> opens it on SongSelect, which often shows the tempo and time signature. Some songs also offer a <strong>Use …</strong> button with values from the SongStack library&apos;s copy of the song — check they suit how your church plays it.
              </p>
              <p className="help-content-body">
                <strong>Which beat is the tempo?</strong> Use the beat you count: in 6/8, 9/8 and 12/8 that&apos;s the dotted crotchet (two, three or four per bar), and in 2/2 and 3/2 it&apos;s the minim. If SongSelect gives a different beat, convert it — for example a 2/2 song listed at 140 crotchets a minute is 70.
              </p>
            </div>
          ),
        },
        {
          id: 'retiring-a-song',
          title: 'Retiring a song',
          content: () => (
            <div>
              <p className="help-content-body">
                Retiring a song hides it from the main library and plan builder without deleting it. This is useful for songs you no longer use but want to keep for reference.
              </p>
              <p className="help-content-body">
                To retire a song, open it and click <strong>Retire song</strong>. The song will disappear from the default library view but remains in the database. You can restore it at any time using the same button.
              </p>
              <p className="help-content-body">
                To see retired songs, use the <strong>Show retired</strong> toggle on the Songs page.
              </p>
              <p className="help-content-body">
                A song that&apos;s been used in a plan can&apos;t be deleted, because deleting it would remove it from those plans too. Retire it instead — it disappears from your library but your past plans stay intact.
              </p>
            </div>
          ),
        },
      ],
    },
    {
      section: 'Plans',
      topics: [
        {
          id: 'creating-a-plan',
          title: 'Creating a plan',
          content: () => (
            <div>
              <p className="help-content-body">
                From the Plans page, click <strong>New plan</strong>. Give the plan a date — this is the only required field. You can also add a title (e.g. &quot;Sunday Morning&quot;) and a time. The time is helpful for ordering plans when you have more than one on a single day.
              </p>
              <p className="help-content-body">
                If your church has <strong>plan templates</strong>, a <strong>Start from</strong> row appears at the top of the form. Choose <strong>Blank plan</strong> or one of your templates — a template fills in the time and title and brings in its running order. See <strong>Plan templates and song slots</strong> below.
              </p>
              <p className="help-content-body">
                Once created, you&apos;ll land on the plan detail page where you can add songs, assign musicians, and manage the running order. (When you start from a template with song slots, you go straight into editing the plan so you can add the songs.)
              </p>
              <p className="help-content-body">
                Plans are listed on the Plans page split into upcoming and past. The dashboard also shows your next few upcoming plans at a glance. To see several upcoming plans side by side, use the <strong>Overview</strong> button on the Plans page — see <strong>Planning several weeks at once</strong> below.
              </p>
            </div>
          ),
        },
        {
          id: 'repeated-services',
          title: 'One plan for repeated services',
          content: () => (
            <div>
              <p className="help-content-body">
                If you run the same service more than once on a day — say 9.15am and 11am, with the same songs, order and musicians — you only need one plan. Everyone sees the same plan, and notes for the band only need adding once.
              </p>
              <p className="help-content-body">
                <strong>Adding the times:</strong> on <strong>New plan</strong> or <strong>Edit plan details</strong>, set the start time of the first service, then click <strong>Same service again later</strong> and enter the next time. You can add up to three extra times, and each must be later than the start time. The plan then shows as &quot;9:15 am &amp; 11:00 am&quot; everywhere, including the share link and emails.
              </p>
              <p className="help-content-body">
                <strong>CCLI reporting:</strong> each song counts once for every service time it&apos;s at, so a plan at 9:15 and 11:00 counts each of its songs twice in your Stats and CCLI report (a song marked for one service only counts once — see below). Don&apos;t also keep a separate 11am plan for the same service, or its songs will be counted three times.
              </p>
              <p className="help-content-body">
                The plan page and share link show a time pill for each service above the running order. With <strong>Show timings</strong> on, tap a time to see the running-order times for that service (it starts on the first one).
              </p>
              <p className="help-content-body">
                <strong>Something only at one service:</strong> if an item only happens at one of the times — a baptism at 9:15, say — open the plan builder, tap the arrow on that item and untick the other time under <strong>Services</strong>. It&apos;s then labelled &quot;9:15 am only&quot; on the plan, the share link, the Plans overview, emails and the app. With <strong>Show timings</strong> on, picking the other time greys it out and leaves it out of that service&apos;s times. This works for songs too. If you change the plan&apos;s start time later, items marked for the old time go back to being at every service, so check them.
              </p>
              <p className="help-content-body">
                <strong>When the services stop being the same:</strong> open the plan and click <strong>Split into separate plans</strong> at the bottom of the page. Each extra time becomes its own plan with a copy of everything at that time — songs, keys, notes and musicians — and the original keeps the first time. Anything marked for one service only goes into that service&apos;s plan alone. From then on, changes to one plan don&apos;t affect the other. Each plan has its own share link, so send the new link to anyone playing at the later service. Splitting needs the <strong>Add &amp; edit plans</strong> permission and isn&apos;t available on the free plan.
              </p>
            </div>
          ),
        },
        {
          id: 'adding-songs-to-plan',
          title: 'Adding songs to a plan',
          content: () => (
            <div>
              <p className="help-content-body">
                From the plan detail page, click <strong>Edit</strong> and then add songs and other items (welcome, prayer, sermon etc.). Search songs by title then click + to add it to the plan.
              </p>
              <p className="help-content-body">
                Alongside songs you can add <strong>service items</strong> — non-song elements such as a welcome, prayer, reading or offering. Under <strong>Other items</strong> you&apos;ll find quick buttons drawn from your church&apos;s <strong>Service items</strong> library (set up in Settings), plus <strong>+ Other</strong> for a one-off. Each can carry a <strong>title</strong>, a block of <strong>content</strong> — full text such as a prayer or creed, with bold and italic — and a short <strong>note</strong>. Expand the item to add or edit these.
              </p>
              <p className="help-content-body">
                On the plan, the public share link and the emailed plan, a service item that has content shows as a single line you click to reveal the full text (the email prints it in full) — so the running order stays tidy but the words are there when you need them.
              </p>
              <p className="help-content-body">
                Songs appear in the running order in the sequence you add them. You can drag and drop to reorder them using the dots on the left.
              </p>
              <p className="help-content-body">
                If the plan has empty <strong>song slots</strong> (usually from a template), each song you add fills the next empty slot instead of going to the end. Once the slots are full, songs are added to the end as normal. Adding a song from a song page with <strong>Add to plan</strong> fills the next slot too.
              </p>
              <p className="help-content-body">
                To remove a song from a plan, open the plan and use the x button next to the song. This only removes it from the plan — the song stays in your library.
              </p>
              <p className="help-content-body">
                Click a song in the running order to expand it. This reveals its sheet music, any <strong>rehearsal recordings</strong> (play or download them right there), structure, CCLI details and any <strong>links</strong> saved on the song (YouTube, Spotify, Apple Music and so on) — click a link to open it in a new tab. Files in the plan&apos;s key are listed first, with other keys underneath. If the song has lyrics saved in the library, a <strong>Show lyrics</strong> button appears here too — handy for checking the words while planning, without opening the song separately. <strong>Open full song page →</strong> at the bottom takes you to the song itself.
              </p>
              <p className="help-content-body">
                <strong>Arrangements:</strong> if a song has more than one arrangement, choose which one in the dropdown next to its key while editing the plan (or in <strong>Add to plan</strong> on the song page, or when adding from <strong>Planning several weeks at once</strong>). The plan then shows the arrangement&apos;s name, and its key, structure, files, recordings and links. See <strong>Songs → Arrangements</strong>.
              </p>
            </div>
          ),
        },
        {
          id: 'custom-arrangements',
          title: 'Custom structures per plan',
          content: () => (
            <div>
              <p className="help-content-body">
                Each song has a default structure (if set on the song itself). When you add a song to a plan, it uses that default.
              </p>
              <p className="help-content-body">
                You can override this for a specific plan without affecting the song&apos;s default. Click the structure on the plan to open the structure builder and customise the order and sections for that plan only.
              </p>
              <p className="help-content-body">
                Custom structures are shown in the set viewer and included when you email or share the plan.
              </p>
            </div>
          ),
        },
        {
          id: 'adding-musicians',
          title: 'Adding musicians',
          content: () => (
            <div>
              <p className="help-content-body">
                On the plan page, click <strong>Add</strong> next to <strong>Musicians</strong>. Search for a church member by name, or type the name of someone who isn&apos;t a member to add them by name only.
              </p>
              <p className="help-content-body">
                Each musician can be given one or more roles for that plan (e.g. &quot;Guitar&quot;, &quot;Vocals&quot;). Roles are drawn from the list you&apos;ve set up in Settings, but you can type any role with <strong>Other…</strong>.
              </p>
              <p className="help-content-body">
                Members on a plan see it at the top of their dashboard under <strong>My upcoming plans</strong>, with a <strong>MINE</strong> label on the Plans page. If the plan is still a draft, it shows as pencilled in until it&apos;s published.
              </p>
              <p className="help-content-body">
                Someone playing who isn&apos;t in your church — a visiting bassist, say — can be given their own access to the plan: see <strong>Plans → Guest musicians</strong>.
              </p>
            </div>
          ),
        },
        {
          id: 'guest-musicians',
          title: 'Guest musicians',
          content: () => (
            <div>
              <p className="help-content-body">
                A guest musician gets their own SongStack sign-in for the plans they&apos;re playing in — the running order, the music files and any rehearsal recordings — without joining your church as a member.
              </p>
              <p className="help-content-body">
                <strong>Inviting a guest:</strong> on the plan page, click <strong>Add</strong> next to <strong>Musicians</strong>, type their name, pick their roles and tick <strong>Give them guest access</strong>, then click <strong>Invite guest</strong>. Copy the message (or just the link) and send it to them. Admins, members with <strong>Add &amp; edit plans</strong>, and whoever made the plan can invite guests.
              </p>
              <p className="help-content-body">
                The link works once, only for that person, and until a week after the plan. It&apos;s only shown when you create it — if it gets lost, click <strong>New link</strong> next to their name on the plan (the old link then stops working). On the plan they show as <strong>Guest (not joined yet)</strong> until they&apos;ve used it.
              </p>
              <p className="help-content-body">
                <strong>What the guest does:</strong> they open the link, sign in or create a free account, and tap <strong>Open the plan</strong>. They can use the website or the SongStack app (iPad, iPhone or Mac) with the same account.
              </p>
              <p className="help-content-body">
                <strong>What guests can see:</strong> only the published plans they&apos;re on, from now until a week after each plan — not your song library, other plans, Discover, stats or your team. They can view shared markings in the app but not add them. Once a week has passed since their last plan, they see nothing.
              </p>
              <p className="help-content-body">
                <strong>Another plan:</strong> to add someone who has already joined as a guest to another plan, pick them in the musician search like a member (they&apos;re labelled <strong>Guest</strong>).
              </p>
              <p className="help-content-body">
                Admins can see every guest — and make one a full member or remove them — on the <strong>Team</strong> page. See <strong>Team &amp; permissions → Managing guests</strong>.
              </p>
            </div>
          ),
        },
        {
          id: 'set-viewer',
          title: 'The set viewer',
          content: () => (
            <div>
              <p className="help-content-body">
                The set viewer is a full-screen view of all the files attached to songs in a plan. Open it from the plan page using the <strong>Set mode</strong> button.
              </p>
              <p className="help-content-body">
                You can navigate between files using the left and right keyboard arrow keys on desktop, a swipe on a touch device a Bluetooth footswitch. Controls auto-hide after a few seconds to maximise screen space.
              </p>
              <p className="help-content-body">
                For ChordPro files, you can transpose the key directly in the viewer using the key selector in the toolbar. This only affects your current session — it doesn&apos;t change the file itself.
              </p>
              <p className="help-content-body">
                The set viewer needs a reasonably recent browser — on an iPad that means iPadOS 16.4 or later. On an older iPad you&apos;ll see a short message instead; you can still open each song&apos;s music from the plan page.
              </p>
              <p className="help-content-body">
                The set viewer shows licensed content (sheet music, chord charts and lyrics), so it requires signing in. On a plan&apos;s public share link, Set mode is available to members of your church who are signed in — visitors without an account see the plan outline but not the music.
              </p>
            </div>
          ),
        },
        {
          id: 'sharing-a-plan',
          title: 'Sharing a plan',
          content: () => (
            <div>
              <p className="help-content-body">
                Every plan has a public share link that gives read-only access — useful for sharing with musicians who aren&apos;t on SongStack. Anyone with the link can see the plan outline: the running order, song titles, authors, keys and capo, CCLI numbers, structures, the song&apos;s links (YouTube, Spotify, Apple Music and so on), and your team&apos;s notes. No account is needed for that.
              </p>
              <p className="help-content-body">
                Sheet music, chord charts, full lyrics and Set mode are only shown to members of your church who are signed in. A visitor opening the same link sees the outline and a prompt to sign in. This keeps licensed material behind a team login — your CCL licence lets you reproduce it for your own team, not publish it openly on the web.
              </p>
              <p className="help-content-body">
                Find the share link on the plan detail page. The link is unique to each plan and doesn&apos;t expire.
              </p>
              <p className="help-content-body">
                If the plan is still a <strong>draft</strong>, anyone opening the link sees &quot;This plan isn&apos;t published yet&quot;. Publish the plan before sending the link round.
              </p>
            </div>
          ),
        },
        {
          id: 'downloading-pdf',
          title: 'Downloading a merged PDF',
          content: () => (
            <div>
              <p className="help-content-body">
                From a plan&apos;s set mode, click <strong>Download PDF</strong>. This merges all the PDF files attached to songs in the plan into a single downloadable PDF — useful for printing a full set&apos;s worth of music.
              </p>
              <p className="help-content-body">
                Only PDF files are included in the merge — ChordPro files are not. If a song has multiple PDFs, all of them are included.
              </p>
              <p className="help-content-body">
                The download is generated on the fly, so it always reflects the current state of the plan.
              </p>
            </div>
          ),
        },
        {
          id: 'emailing-a-plan',
          title: 'Emailing a plan',
          content: () => (
            <div>
              <p className="help-content-body">
                From the plan detail page, click <strong>Email plan</strong>. This sends a formatted email with the full running order — song titles, keys, structures, and musicians — along with links to any attached files (rehearsal recordings aren&apos;t included).
              </p>
              <p className="help-content-body">
                You can send to all church members, or enter a custom list of email addresses. This is useful for distributing the plan to musicians before a service.
              </p>
            </div>
          ),
        },
        {
          id: 'duplicating-a-plan',
          title: 'Duplicating a plan',
          content: () => (
            <div>
              <p className="help-content-body">
                To reuse a plan as a starting point, duplicate it — the copy includes its running order, service items and assigned musicians. On the Plans page, click the copy icon next to the plan (<strong>Duplicate plan</strong>), then set the new date and time.
              </p>
              <p className="help-content-body">
                The duplicate dialog also has a <strong>Title</strong> field, pre-filled with the original plan&apos;s title, so you can rename the copy as you create it.
              </p>
              <p className="help-content-body">
                If the plan repeats at other times (see <strong>One plan for repeated services</strong>), the dialog shows those times too, so you can keep, change or remove them for the copy.
              </p>
              <p className="help-content-body">
                On the free plan, a duplicate counts as your one plan — including a copy of the sample plan.
              </p>
            </div>
          ),
        },
        {
          id: 'plan-templates',
          title: 'Plan templates and song slots',
          content: () => (
            <div>
              <p className="help-content-body">
                If your services follow the same pattern each week — say a 9.15am, an 11am and a 7pm — save each one as a <strong>plan template</strong>. A template holds the time, title, pre-service notes and running order, so a new plan only needs a date and the week&apos;s songs.
              </p>
              <p className="help-content-body">
                If two of those services are identical, one template can cover both: a template saved from a plan that repeats at other times keeps those times, and new plans made from it get them too. See <strong>One plan for repeated services</strong>.
              </p>
              <p className="help-content-body">
                <strong>Saving a template:</strong> build a plan the way you want it, open it and click <strong>Save as template</strong> at the bottom of the page. Give it a name (e.g. &quot;Sunday 9.15am&quot;), or choose <strong>Replace an existing template</strong> to update one you already have. Songs in the plan are saved as empty <strong>song slots</strong>; the date and musicians aren&apos;t saved.
              </p>
              <p className="help-content-body">
                <strong>Using a template:</strong> on <strong>New plan</strong>, pick the template under <strong>Start from</strong>, set the date and create the plan. If the template has song slots you&apos;ll go straight into editing it — add your songs and they fill the slots in order.
              </p>
              <p className="help-content-body">
                <strong>Song slots</strong> are placeholders in the running order. While editing a plan you can add one with <strong>+ Song slot</strong> under Other items and give it an optional label such as &quot;Response song&quot;. An empty slot shows as <em>Song to be chosen</em> on the plan, the share link and the email, and you&apos;ll be asked to confirm if you publish while any are still empty.
              </p>
              <p className="help-content-body">
                A template keeps each item&apos;s minutes (songs without any use the song&apos;s default length). To change a template&apos;s durations, set them on a plan and use <strong>Save as template → Replace an existing template</strong>.
              </p>
              <p className="help-content-body">
                Changing a template doesn&apos;t affect plans already made from it. To rename, edit or delete templates, go to <strong>Plans → Templates</strong> (admins can also use <strong>Settings → Plan templates</strong>). Saving and managing templates needs the <strong>Add &amp; edit plans</strong> permission.
              </p>
            </div>
          ),
        },
        {
          id: 'plans-overview',
          title: 'Planning several weeks at once',
          content: () => (
            <div>
              <p className="help-content-body">
                The <strong>Overview</strong> button on the Plans page shows your upcoming plans side by side, so you can plan songs and rotas across several weeks rather than one service at a time. It&apos;s available to admins and members who can add &amp; edit plans, and it&apos;s designed for a laptop, desktop or an iPad held sideways (the button is hidden on phones and smaller screens).
              </p>
              <p className="help-content-body">
                Each column is one plan (so three services on a Sunday are three columns), including drafts. It shows the running order with keys, any empty song slots, the number of songs and total minutes, and the musicians — one line per person with their roles combined. A musician who has marked themselves unavailable for that date is shown in red with <strong>Unavailable</strong>.
              </p>
              <p className="help-content-body">
                With <strong>Song repeats</strong> switched on, songs get a note such as &quot;Sung 2 weeks ago&quot; or &quot;Also planned 2 Nov&quot;. Choose how far to look with the <strong>within</strong> menu (2 to 12 weeks, default 4); it&apos;s measured from each plan&apos;s own date. Songs repeated on the same day aren&apos;t flagged, since morning and evening services often share songs on purpose.
              </p>
              <p className="help-content-body">
                With <strong>Rota counts</strong> switched on, a line above the columns shows how many of the plans on screen each person is on. It&apos;s a count, not a warning — in a small church the same people may well play every week.
              </p>
              <p className="help-content-body">
                Use <strong>Earlier</strong> and <strong>Later</strong> to move one plan at a time, <strong>From</strong> to jump to a date, and <strong>Today</strong> to come back. <strong>Plans shown</strong> sets how many columns you see. Your choices for Plans shown, Song repeats and Rota counts are remembered in your browser.
              </p>
              <p className="help-content-body">
                You can make quick changes right in a column, and they save straight away. <strong>Add song</strong> opens a song picker where each song shows when it was last sung before that plan and when it&apos;s next planned, so you can avoid repeats as you choose; the song goes at the end of the plan. Click a <strong>song</strong> to swap it for another (its key and structure for that plan are cleared; notes are kept), or a <strong>Song to be chosen</strong> slot to fill it.
              </p>
              <p className="help-content-body">
                <strong>Add item</strong> adds a service item from your church&apos;s list, an item with a title of your own, or a song slot. Drag the grip on the left of any row to change the order, and use the <strong>×</strong> on a row to remove it from that plan (you&apos;ll be asked to confirm). In the Musicians box, <strong>Add</strong> adds someone, clicking a name changes the person or their roles, and <strong>×</strong> removes them.
              </p>
              <p className="help-content-body">
                Keys, structures, notes and the wording of service items are changed in the plan itself — click a plan&apos;s heading to open it, or <strong>Edit plan</strong> at the bottom of the column. If you have the same plan open for editing in another tab, save or close it before making changes in the overview: saving the plan editor afterwards puts back the version it had open.
              </p>
            </div>
          ),
        },
      ],
    },
    {
      section: 'Your availability',
      topics: [
        {
          id: 'availability',
          title: 'Marking yourself unavailable',
          content: () => (
            <div>
              <p className="help-content-body">
                If you know you&apos;re unavailable for a period — a holiday, a work trip, or anything else — you can log it in SongStack so the people who plan services know not to schedule you.
              </p>
              <p className="help-content-body">
                Go to <strong>Manage my availability</strong> on the dashboard. Enter a start date, end date, and an optional note, then click <strong>Add</strong>. Your dates and note will be visible to church admins and members who can add &amp; edit plans when they add musicians to a plan.
              </p>
              <p className="help-content-body">
                To remove an entry, click the delete button next to it. You can add as many periods as you need.
              </p>
            </div>
          ),
        },
      ],
    },
    {
      section: 'Playlists',
      topics: [
        {
          id: 'playlists',
          title: 'Adding and managing playlists',
          content: () => (
            <div>
              <p className="help-content-body">
                Playlists let you save links to external music resources — a Spotify, YouTube or Apple Music playlist for example — and keep them in one place on your dashboard.
              </p>
              <p className="help-content-body">
                To add a playlist, use the <strong>Playlists</strong> section on the dashboard. Give it a name, paste the URL, and save. Playlists are visible to all church members as a read-only list of links.
              </p>
              <p className="help-content-body">
                Admins and members with the <strong>Manage playlists</strong> permission can add, edit, and delete entries. If you need access and don&apos;t have it, ask an admin to update your permissions on the Team page.
              </p>
            </div>
          ),
        },
      ],
    },
    {
      section: 'Team & permissions',
      topics: [
        {
          id: 'inviting-members',
          title: 'Inviting members',
          content: () => (
            <div>
              <p className="help-content-body">
                Go to the <strong>Team</strong> page and click <strong>Invite member</strong>. It shows a ready-written message with your church&apos;s invite link — copy it and send it by email, text or WhatsApp. The person opens the link, signs in or creates a free account, and taps <strong>Join church</strong>. The message also includes your invite code, in case they&apos;re asked to type it. This works for people who already use SongStack with another church too.
              </p>
              <p className="help-content-body">
                New members join as standard members with no extra permissions. You can adjust their permissions after they&apos;ve joined.
              </p>
            </div>
          ),
        },
        {
          id: 'roles-and-permissions',
          title: 'Roles and permissions',
          content: () => (
            <div>
              <p className="help-content-body">
                There are two roles in SongStack:
              </p>
              <p className="help-content-body">
                <strong>Admin:</strong> full access to everything, including team management, settings, and all songs and plans. A church always needs at least one admin — if you&apos;re the only admin and other members remain, make someone else an admin from the Team page before you delete your account.
              </p>
              <p className="help-content-body">
                <strong>Member:</strong> read-only access by default, with specific capabilities granted individually.
              </p>
              <p className="help-content-body">
                <strong>Guest:</strong> a guest musician invited from a plan. They only see the plans they&apos;re on, until a week after each one. See <strong>Plans → Guest musicians</strong>.
              </p>
              <p className="help-content-body">
                Admins can grant members the following additional permissions from the Team page:
              </p>
              <p className="help-content-body">
                <strong>Add &amp; edit songs:</strong> can add and edit songs in the library, and upload and delete their files and rehearsal recordings.
              </p>
              <p className="help-content-body">
                <strong>Add &amp; edit plans:</strong> can create new plans and edit the plans they created.
              </p>
              <p className="help-content-body">
                <strong>Manage playlists:</strong> can add, edit, and delete playlist links on the dashboard.
              </p>
              <p className="help-content-body">
                <strong>Add notes to plan items:</strong> can add notes to items in a plan. In the SongStack app on iPad or Mac, it also lets them draw shared markings on a PDF — markings the whole church can see (everyone can hide or show them).
              </p>
              <p className="help-content-body">
                To change a member&apos;s role or permissions, go to the <strong>Team</strong> page and click on their name.
              </p>
            </div>
          ),
        },
        {
          id: 'removing-a-member',
          title: 'Removing a member',
          content: () => (
            <div>
              <p className="help-content-body">
                Go to the <strong>Team</strong> page and click on the member you want to remove. At the bottom of their details, click <strong>Remove from church</strong>. You&apos;ll be asked to confirm before anything is deleted.
              </p>
              <p className="help-content-body">
                Removing a member revokes their access to your church&apos;s SongStack. It doesn&apos;t delete their account — they could join a different church in future if invited.
              </p>
            </div>
          ),
        },
        {
          id: 'managing-guests',
          title: 'Managing guests',
          content: () => (
            <div>
              <p className="help-content-body">
                Guest musicians who have joined are listed under <strong>Guests</strong> on the <strong>Team</strong> page, below your members, with the plans they can see at the moment.
              </p>
              <p className="help-content-body">
                <strong>Make full member:</strong> for someone who becomes a regular. They then see your whole song library and every published plan, like any member, and you can give them permissions as usual.
              </p>
              <p className="help-content-body">
                <strong>Remove:</strong> takes away their access to all your plans straight away. They stay listed on plans as a musician (by name) unless you remove them there too.
              </p>
              <p className="help-content-body">
                You don&apos;t have to remove guests: a week after their last plan they can&apos;t see anything anyway. Inviting is done from a plan — see <strong>Plans → Guest musicians</strong>.
              </p>
            </div>
          ),
        },
      ],
    },
    {
      section: 'Settings',
      topics: [
        {
          id: 'church-settings',
          title: 'Church name & CCLI number',
          content: () => (
            <div>
              <p className="help-content-body">
                Go to <strong>Settings</strong> to update your church name and CCLI licence number. The church name appears across SongStack and in exported plans and emails.
              </p>
              <p className="help-content-body">
                Your CCLI number is included in the header of any CCLI usage report you export from the Stats page. If you don&apos;t have a CCLI licence, leave this field blank — you can add it later.
              </p>
              <p className="help-content-body">
                The report counts each song once per service it&apos;s at: once per plan, multiplied by the plan&apos;s number of service times — or fewer if the song is marked for only some of them. A song that appears twice in the same plan (a reprise, say) still counts once for that service.
              </p>
            </div>
          ),
        },
        {
          id: 'logo-upload',
          title: 'Logo upload',
          content: () => (
            <div>
              <p className="help-content-body">
                You can upload your church&apos;s logo in <strong>Settings</strong>. This appears on the public plan share page, so musicians who receive a share link see your church branding.
              </p>
              <p className="help-content-body">
                Upload a PNG or JPG. A square or landscape logo works best. There&apos;s no strict size limit but keep it under 1MB for best performance.
              </p>
            </div>
          ),
        },
        {
          id: 'invite-link',
          title: 'Invite link',
          content: () => (
            <div>
              <p className="help-content-body">
                Your church has an invite code. You&apos;ll find it in <strong>Settings → Invite</strong>, where you can copy it or <strong>Regenerate</strong> it — regenerating makes a new code and stops the old code and link working, which is useful if one has been shared too widely.
              </p>
              <p className="help-content-body">
                The easiest way to invite someone is <strong>Team → Invite member</strong>, which gives you a message with the link to copy (see <strong>Team &amp; permissions → Inviting members</strong>). People who join this way become standard members; you can change their permissions afterwards.
              </p>
            </div>
          ),
        },
        {
          id: 'service-items',
          title: 'Service items library',
          content: () => (
            <div>
              <p className="help-content-body">
                <strong>Service items</strong> are your church&apos;s reusable non-song service elements — the things that appear in a plan alongside songs. An item can be just a <strong>title</strong> (Welcome, Offering, Notices) or a title with full <strong>content</strong> and a <strong>note</strong> — a prayer, a creed, a call to worship, communion words, a benediction.
              </p>
              <p className="help-content-body">
                Manage them in <strong>Settings → Service items</strong> (admins only). Add an item with a title and, optionally, its full text (with bold and italic) and a note. Items that carry text show a small <strong>text</strong> badge in the list.
              </p>
              <p className="help-content-body">
                When building a plan, your saved service items appear as quick buttons under <strong>Other items</strong>. Adding one drops in a <strong>copy</strong> — so editing it on a plan doesn&apos;t change your library, and editing the library later doesn&apos;t change plans that already use it.
              </p>
            </div>
          ),
        },
        {
          id: 'settings-plan-templates',
          title: 'Plan templates',
          content: () => (
            <div>
              <p className="help-content-body">
                <strong>Settings → Plan templates</strong> (also at <strong>Plans → Templates</strong>, for anyone who can add &amp; edit plans) lists your church&apos;s templates with how many service items and song slots each has. Click <strong>Edit</strong> to change a template&apos;s name, plan title, start time, extra service times or pre-service notes, or the <strong>x</strong> to delete it.
              </p>
              <p className="help-content-body">
                Templates are created from a plan, not here: open a plan and use <strong>Save as template</strong>. To change a template&apos;s running order, build it in a plan and save it over the existing template. See <strong>Plans → Plan templates and song slots</strong>.
              </p>
            </div>
          ),
        },
      ],
    },
    {
      section: 'Get help',
      topics: [
        {
          id: 'get-help',
          title: 'Contact & support',
          content: () => <GetHelpContent admins={admins} loading={loading} onShowForm={() => setShowContactForm(true)} showForm={showContactForm} onFormSuccess={() => setShowContactForm('sent')} />,
        },
      ],
    },
  ]

  const allTopics = helpSections.flatMap(s => s.topics)
  const activeTopic = allTopics.find(t => t.id === activeId) ?? allTopics[0]
  const activeContent = activeTopic.content()

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Help &amp; Support</h1>
      </div>

      {/* Mobile topic picker */}
      <div className="help-mobile-select-wrap">
        <select
          className="input help-mobile-select"
          value={activeId}
          onChange={e => setActiveId(e.target.value)}
        >
          {helpSections.map(s => (
            <optgroup key={s.section} label={s.section}>
              {s.topics.map(t => (
                <option key={t.id} value={t.id}>{t.title}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      <div className="help-layout">
        {/* Sidebar */}
        <nav className="help-sidebar">
          {helpSections.map(s => {
            const isOpen = openSections.has(s.section)
            return (
              <div key={s.section} className="help-sidebar-section">
                <button
                  className="help-sidebar-heading-btn"
                  onClick={() => toggleSection(s.section, s.topics)}
                  aria-expanded={isOpen}
                >
                  <span>{s.section}</span>
                  <svg
                    className={`help-sidebar-chevron${isOpen ? ' help-sidebar-chevron--open' : ''}`}
                    width="12" height="12" viewBox="0 0 12 12" fill="none"
                  >
                    <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                </button>
                {isOpen && (
                  <div className="help-sidebar-items">
                    {s.topics.map(t => (
                      <button
                        key={t.id}
                        className={`help-sidebar-item${activeId === t.id ? ' help-sidebar-item--active' : ''}`}
                        onClick={() => selectTopic(s.section, t.id)}
                      >
                        {t.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </nav>

        {/* Content pane */}
        <div className="help-content">
          <h2 className="help-content-title">{activeTopic.title}</h2>
          {activeContent}
        </div>
      </div>
    </div>
  )
}