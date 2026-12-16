import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { AlbumKind, Go, Photo } from '../types'
import { albumKind, coverFor, deletePhoto, errorMessage, getAlbum, getAlbumPasswords, getDedication, setAlbumPassword, setDedication, updateAlbum } from '../lib/api'
import { PasswordReveal } from './PasswordReveal'
import { publicUrl } from '../lib/supabase'
import { isVideoPath } from '../lib/media'
import { countLabel, makePreviews, skippedMessage, toItems, uploadItems, warnBeforeUnload, type UploadItem, type UploadStatus } from '../lib/upload'
import { invalidateQueries, useQuery } from '../lib/useQuery'
import { Button } from '../components/Button'
import { AdminShell } from './AdminShell'
import { UploadConsole, useUploadConsole } from './UploadConsole'
import { fmtBytes } from '../lib/uploadLog'
import { AlbumPasswordField, CoverPreview, DedicationFields, Dropzone, emptyDedication, PhotoPickerGrid } from './UploadParts'
import { Icon } from '../components/Icon'

interface Props { go: Go; email?: string; slug: string | null; openAlbum: (slug: string) => void }

export function AlbumEdit({ go, email, slug, openAlbum }: Props) {
  const { data, loading, error } = useQuery(`album:${slug}`, () => (slug ? getAlbum(slug) : Promise.resolve(null)))
  const album = data?.album
  const photos = data?.photos ?? []

  const [form, setForm] = useState({ title: '', description: '', location: '', shot_on: '', is_published: false, kind: 'collection' as AlbumKind })
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [newItems, setNewItems] = useState<UploadItem[]>([])
  const [newPassword, setNewPassword] = useState('')
  const uc = useUploadConsole()

  // Dedicatoria actual (el admin con sesión la lee sin contraseña)
  const savedDedication = useQuery(`admin:dedication:${slug}`, () => (slug ? getDedication(slug) : Promise.resolve(null)))
  const passwords = useQuery('admin:passwords', getAlbumPasswords)
  const [dedicationOn, setDedicationOn] = useState(false)
  const [dedicationDraft, setDedicationDraft] = useState(emptyDedication)
  useEffect(() => {
    const d = savedDedication.data
    setDedicationOn(!!d)
    setDedicationDraft(d ? { title: d.title ?? '', message: d.message, signature: d.signature ?? '' } : emptyDedication)
  }, [savedDedication.data])

  // Rellena el formulario cuando llega el álbum
  useEffect(() => {
    if (album) setForm({
      title: album.title,
      description: album.description ?? '',
      location: album.location ?? '',
      shot_on: album.shot_on ?? '',
      is_published: album.is_published,
      kind: albumKind(album),
    })
  }, [album?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const itemsRef = useRef(newItems)
  itemsRef.current = newItems
  useEffect(() => () => { itemsRef.current.forEach(i => URL.revokeObjectURL(i.preview)); warnBeforeUnload(false) }, [])

  if (!album) {
    return (
      <AdminShell page="admin" go={go} email={email}>
        <p className="admin-note">{loading ? 'Loading…' : error ? error.message : 'Album not found.'}</p>
      </AdminShell>
    )
  }

  const coverPhoto = photos.find(p => p.path === album.cover_path)

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true)
    setMessage(label)
    try { await fn(); invalidateQueries(); setMessage('Saved.') }
    catch (e) { setMessage(errorMessage(e)) }
    finally { setBusy(false) }
  }

  const saveDetails = (e: FormEvent) => {
    e.preventDefault()
    act('Saving…', () => updateAlbum(album.id, {
      title: form.title.trim(),
      description: form.description.trim() || null,
      location: form.location.trim() || null,
      shot_on: form.shot_on || null,
      is_published: form.is_published,
      // la sección solo se envía si cambió (así funciona aunque falte la columna)
      ...(form.kind !== albumKind(album) && { kind: form.kind }),
    }))
  }

  const savePassword = () =>
    act('Saving password…', async () => {
      await setAlbumPassword(album.id, newPassword.trim())
      setNewPassword('')
    })

  // Contraseña vacía = quitarla: el álbum pasa a ser libre
  const removePassword = () => {
    if (!confirm(`Remove the password from “${album.title}”? Anyone will be able to see and download its photos.`)) return
    act('Removing password…', () => setAlbumPassword(album.id, ''))
  }

  const saveDedication = () => {
    if (dedicationOn) {
      if (!dedicationDraft.message.trim()) return setMessage('Write the dedication message, or turn Dedication off.')
      act('Saving dedication…', () => setDedication(album.id, dedicationDraft))
    } else if (savedDedication.data) {
      if (!confirm('Remove the dedication from this album?')) return
      act('Removing dedication…', () => setDedication(album.id, null))
    }
  }

  const setCover = (p: Photo) =>
    act('Updating cover…', () => updateAlbum(album.id, coverFor(p)))

  const removePhoto = (p: Photo) => {
    if (!confirm('Delete this photo from the album?')) return
    act('Deleting photo…', async () => {
      await deletePhoto(p)
      // si era la portada, pasa a la primera que quede
      if (p.path === album.cover_path) {
        const next = photos.find(x => x.id !== p.id)
        await updateAlbum(album.id, { cover_path: next?.path ?? null, cover_thumb_path: next?.thumb_path ?? null })
      }
    })
  }

  // ---- Añadir fotos al álbum existente ----
  const addFiles = (list: FileList) => {
    const { items, skipped, tooBigVideos } = toItems(list, { allowVideo: true })
    const skippedMsg = skippedMessage(skipped, tooBigVideos)
    if (skippedMsg) { setMessage(skippedMsg); uc.reporter.log(skippedMsg, 'warn') }
    if (items.length) {
      uc.reporter.log(`Added ${countLabel(items)} · ${fmtBytes(items.reduce((n, i) => n + i.file.size, 0))}`)
    }
    setNewItems(prev => [...prev, ...items])
    makePreviews(items, (id, url, warning) => {
      setNewItems(prev => prev.map(i => (i.id === id ? { ...i, preview: url, warning } : i)))
      if (warning) uc.reporter.log(`${items.find(i => i.id === id)?.file.name ?? 'A video'}: ${warning}`, 'warn')
    })
  }
  const setStatus = (id: string, status: UploadStatus, err?: string) =>
    setNewItems(prev => prev.map(i => (i.id === id ? { ...i, status, error: err } : i)))

  const uploadNew = async () => {
    setBusy(true)
    const signal = uc.begin()
    warnBeforeUnload(true)
    try {
      const startOrder = photos.reduce((m, p) => Math.max(m, p.sort_order), -1) + 1
      const { failed, cancelled } = await uploadItems(album.id, newItems, {
        signal,
        startOrder,
        hasCover: !!album.cover_path,
        onStatus: setStatus,
        reporter: uc.reporter,
        onItemProgress: (id, progress) => setNewItems(prev => prev.map(i => (i.id === id ? { ...i, progress } : i))),
        onProgress: (d, t) => setMessage(`Uploading photo ${Math.min(d + 1, t)} of ${t}…`),
      })
      invalidateQueries()
      if (cancelled || failed) {
        // quedan en la lista las que no subieron, para reintentar
        setNewItems(prev => prev.filter(i => i.status !== 'done').map(i => ({ ...i, status: 'ready' as UploadStatus, progress: undefined })))
        setMessage(cancelled ? 'Upload cancelled. Files not uploaded stay in the list: press Upload to continue.' : `${failed} file(s) failed to upload. Press Upload to retry them.`)
      } else {
        newItems.forEach(i => URL.revokeObjectURL(i.preview))
        setNewItems([])
        setMessage('Files added.')
      }
    } finally {
      setBusy(false)
      uc.end()
      warnBeforeUnload(false)
    }
  }

  const field = (key: 'title' | 'description' | 'location' | 'shot_on') => ({
    value: form[key],
    disabled: busy,
    onChange: (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value })),
  })

  return (
    <AdminShell page="admin" go={go} email={email}>
      <div className="admin-top">
        <div>
          <button className="back-admin" onClick={() => go('admin')}>← Albums</button>
          <h1>{album.title}</h1>
          <p>{albumKind(album) === 'drone' ? 'Drone' : 'Collections'} · {photos.length} photos · {album.is_published ? 'Published' : 'Draft'}</p>
        </div>
        <Button variant="outline" onClick={() => openAlbum(album.slug)} icon="eye">View album</Button>
      </div>

      <div className="upload-layout">
        <section>
          <div className="panel-head edit-head">
            <div><h2>Photos</h2><p>Pick the cover or remove photos</p></div>
          </div>
          {photos.length === 0 && <p className="admin-note">This album has no photos yet.</p>}
          <PhotoPickerGrid
            photos={photos.map(p => ({ id: p.id, src: publicUrl(p.thumb_path), isVideo: isVideoPath(p.path) }))}
            coverId={coverPhoto?.id ?? null}
            onCover={id => { const p = photos.find(x => x.id === id); if (p) setCover(p) }}
            onRemove={id => { const p = photos.find(x => x.id === id); if (p) removePhoto(p) }}
            disabled={busy}
          />

          <div className="edit-add">
            <Dropzone onFiles={addFiles} disabled={busy} compact allowVideo/>
            {newItems.length > 0 && (
              <>
                <PhotoPickerGrid
                  photos={newItems.map(i => ({ id: i.id, src: i.preview, status: i.status, error: i.error, isVideo: i.isVideo, warning: i.warning, progress: i.progress }))}
                  coverId={null}
                  onCover={() => {}}
                  onRemove={id => setNewItems(prev => prev.filter(i => i.id !== id))}
                  disabled
                />
                <div className="publish-actions">
                  {busy
                    ? <button type="button" className="btn btn-danger" onClick={uc.cancel} disabled={uc.cancelling}>{uc.cancelling ? 'Cancelling…' : '■ Cancel upload'}</button>
                    : <Button onClick={uploadNew} icon="upload">{`Upload ${countLabel(newItems)}`}</Button>}
                </div>
              </>
            )}
            <UploadConsole lines={uc.lines} live={uc.live} busy={busy} onClear={uc.clear} onCancel={uc.cancel} cancelling={uc.cancelling}/>
          </div>
        </section>

        <form className="upload-details" onSubmit={saveDetails}>
          <CoverPreview src={album.cover_path ? publicUrl(album.cover_thumb_path ?? album.cover_path) : null}/>
          <h2>Album details</h2>
          <label>Section
            <select value={form.kind} disabled={busy} onChange={e => setForm(f => ({ ...f, kind: e.target.value as AlbumKind }))}>
              <option value="collection">Collections</option>
              <option value="drone">Drone</option>
            </select>
          </label>
          <label>Title *<input required {...field('title')}/></label>
          <label>Description<textarea rows={3} {...field('description')}/></label>
          <label>Location<input {...field('location')}/></label>
          <label>Date<input type="date" {...field('shot_on')}/></label>
          <label className="toggle-row">
            <span><b>Published</b><small>Visible on the public site</small></span>
            <input type="checkbox" checked={form.is_published} disabled={busy}
              onChange={e => setForm(f => ({ ...f, is_published: e.target.checked }))}/>
          </label>
          {message && <p className="upload-message" role="status">{message}</p>}
          <div className="publish-actions">
            <button type="submit" className="btn btn-solid" disabled={busy}>Save changes</button>
          </div>

          <div className="password-box">
            <h3>Access</h3>
            <p className={album.is_protected ? 'pw-status on' : 'pw-status free'}>
              <Icon name={album.is_protected ? 'lock' : 'eye'} size={13}/>
              {album.is_protected ? 'Password — visitors need the password' : 'Free — anyone can see the photos'}
            </p>
            {album.is_protected && passwords.data && (
              <div className="current-password">
                <span className="field-label">Current password</span>
                <PasswordReveal password={passwords.data.byAlbum[album.id]} ready={passwords.data.ready}/>
              </div>
            )}
            <AlbumPasswordField
              value={newPassword}
              onChange={setNewPassword}
              disabled={busy}
              placeholder={album.is_protected ? 'New password' : 'Set a password'}
            />
            <button type="button" className="btn btn-outline" disabled={busy || newPassword.trim().length < 4} onClick={savePassword}>
              <Icon name="lock" size={15}/> {album.is_protected ? 'Change password' : 'Add password'}
            </button>
            {album.is_protected && (
              <button type="button" className="btn btn-ghost make-free" disabled={busy} onClick={removePassword}>
                Remove password (make it free)
              </button>
            )}
          </div>

          <div className="password-box dedication-box">
            <h3>Dedication</h3>
            <p className={savedDedication.data ? 'pw-status on' : 'pw-status free'}>
              {savedDedication.data ? 'Shown at the start of the album' : 'No dedication'}
            </p>
            <DedicationFields
              enabled={dedicationOn}
              onEnabled={setDedicationOn}
              value={dedicationDraft}
              onChange={setDedicationDraft}
              disabled={busy}
            />
            <button
              type="button"
              className="btn btn-outline"
              disabled={busy || (!dedicationOn && !savedDedication.data)}
              onClick={saveDedication}
            >
              {dedicationOn ? 'Save dedication' : 'Remove dedication'}
            </button>
          </div>
        </form>
      </div>
    </AdminShell>
  )
}
