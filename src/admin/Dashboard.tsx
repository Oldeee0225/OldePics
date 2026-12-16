import { useState } from 'react'
import type { Album, AlbumKind, Go, OpenAlbum } from '../types'
import { site } from '../data/site'
import { albumKind, deleteAlbum, errorMessage, getAlbumPasswords, listAlbums, updateAlbum } from '../lib/api'
import { PasswordReveal } from './PasswordReveal'
import { invalidateQueries, useQuery } from '../lib/useQuery'
import { publicUrl } from '../lib/supabase'
import { formatMonth } from '../lib/format'
import { Button } from '../components/Button'
import { Icon, type IconName } from '../components/Icon'
import { AdminShell } from './AdminShell'

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 19 ? 'Good afternoon' : 'Good evening'
}

export function Dashboard({ go, email, openAlbum, editAlbum }: { go: Go; email?: string; openAlbum: OpenAlbum; editAlbum: OpenAlbum }) {
  const { data: albums = [], loading, error } = useQuery('admin:albums', () => listAlbums({ includeDrafts: true }))
  const { data: passwords } = useQuery('admin:passwords', getAlbumPasswords)
  const [busyId, setBusyId] = useState<string | null>(null)
  // Pestañas: todas / Collections / Drone
  const [tab, setTab] = useState<'all' | AlbumKind>('all')
  const count = (k: AlbumKind) => albums.filter(a => albumKind(a) === k).length
  const shown = tab === 'all' ? albums : albums.filter(a => albumKind(a) === tab)

  const published = albums.filter(a => a.is_published).length
  const totalPhotos = albums.reduce((n, a) => n + a.photo_count, 0)
  const stats: [IconName, number, string][] = [
    ['image', totalPhotos, 'Photographs'],
    ['folder', albums.length, 'Albums'],
    ['eye', published, 'Published'],
    ['settings', albums.length - published, 'Drafts'],
  ]

  const run = async (a: Album, action: () => Promise<void>) => {
    setBusyId(a.id)
    try { await action(); invalidateQueries() }
    catch (e) { alert(errorMessage(e)) }
    finally { setBusyId(null) }
  }
  const togglePublish = (a: Album) => run(a, () => updateAlbum(a.id, { is_published: !a.is_published }))
  const remove = (a: Album) => {
    if (!confirm(`Delete “${a.title}” and its ${a.photo_count} photos? This cannot be undone.`)) return
    run(a, () => deleteAlbum(a.id))
  }

  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

  return (
    <AdminShell page="admin" go={go} email={email}>
      <div className="admin-top">
        <div>
          <span>{today}</span>
          <h1>{greeting()}, {site.firstName}.</h1>
          <p>Manage your albums and what’s visible on the site.</p>
        </div>
        <div className="admin-top-actions">
          <Button variant="outline" onClick={() => go('adminGallery')} icon="image">Upload to gallery</Button>
          <Button variant="outline" onClick={() => go('uploadDrone')} icon="upload">New drone album</Button>
          <Button onClick={() => go('upload')} icon="upload">New album</Button>
        </div>
      </div>

      <div className="stats">
        {stats.map(([i, n, l]) => (
          <div key={l}>
            <span><Icon name={i}/></span>
            <strong>{n}</strong>
            <p>{l}</p>
          </div>
        ))}
      </div>

      <section className="admin-panel">
        <div className="panel-head">
          <div><h2>Albums</h2><p>Drafts are only visible to you</p></div>
        </div>
        <div className="album-tabs" role="tablist">
          {([['all', 'All', albums.length], ['collection', 'Collections', count('collection')], ['drone', 'Drone', count('drone')]] as const).map(([k, label, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
              {label} <span>{n}</span>
            </button>
          ))}
        </div>

        {loading && <p className="admin-note">Loading…</p>}
        {error && <p className="form-error">{error.message}</p>}
        {!loading && !error && albums.length === 0 && (
          <div className="admin-empty">
            <p>You haven’t uploaded any albums yet.</p>
            <Button onClick={() => go('upload')} icon="upload">Upload your first album</Button>
          </div>
        )}

        <div className="album-list">
          {shown.map(a => (
            <div key={a.id} className={busyId === a.id ? 'is-busy' : ''}>
              {a.cover_thumb_path ? <img src={publicUrl(a.cover_thumb_path)} alt=""/> : <span className="thumb-ph"/>}
              <span>
                <b>
                  {a.title} {a.is_protected && <Icon name="lock" size={11}/>}
                  {albumKind(a) === 'drone' && <i className="kind-tag">Drone</i>}
                </b>
                <small>{[a.location, formatMonth(a.shot_on), `${a.photo_count} photos`].filter(Boolean).join(' · ')}</small>
                {a.is_protected && passwords && <PasswordReveal compact password={passwords.byAlbum[a.id]} ready={passwords.ready}/>}
              </span>
              <em className={a.is_published ? '' : 'draft'}>{a.is_published ? 'Published' : 'Draft'}</em>
              <div className="album-actions-admin">
                <button onClick={() => editAlbum(a.slug)}>Edit</button>
                <button onClick={() => openAlbum(a.slug)}>View</button>
                <button onClick={() => togglePublish(a)}>{a.is_published ? 'Unpublish' : 'Publish'}</button>
                <button className="danger" onClick={() => remove(a)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </AdminShell>
  )
}
