import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { fmtBytes } from '../lib/uploadLog'
import type { AlbumKind, Go } from '../types'
import { createAlbum, errorMessage, setAlbumPassword, setDedication, updateAlbum } from '../lib/api'
import { countLabel, makePreviews, skippedMessage, toItems, uploadItems, warnBeforeUnload, type UploadItem, type UploadStatus } from '../lib/upload'
import { invalidateQueries } from '../lib/useQuery'
import { Icon } from '../components/Icon'
import { AdminShell } from './AdminShell'
import { UploadConsole, useUploadConsole } from './UploadConsole'
import { AccessPicker, AlbumPasswordField, CoverPreview, DedicationFields, Dropzone, emptyDedication, PhotoPickerGrid, type AlbumAccess } from './UploadParts'

export function Upload({ go, email }: { go: Go; email?: string }) {
  const [items, setItems] = useState<UploadItem[]>([])
  const [coverId, setCoverId] = useState<string | null>(null)
  // Sección del álbum: /admin/new?section=drone abre directamente con Drone elegido
  const [params] = useSearchParams()
  const [kind, setKind] = useState<AlbumKind>(params.get('section') === 'drone' ? 'drone' : 'collection')
  // si se llega desde el botón “New drone album” estando ya en esta página
  useEffect(() => { if (params.get('section') === 'drone') setKind('drone') }, [params])
  const [form, setForm] = useState({ title: '', description: '', location: '', shot_on: '', is_published: true })
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [message, setMessage] = useState('')
  const [password, setPassword] = useState('')
  const [access, setAccess] = useState<AlbumAccess>('password')
  const [dedicationOn, setDedicationOn] = useState(false)
  const [dedication, setDedicationDraft] = useState(emptyDedication)
  const [finished, setFinished] = useState(false)
  const [cancelledSlug, setCancelledSlug] = useState<string | null>(null)   // álbum creado pero subida cancelada
  const navigate = useNavigate()
  const uc = useUploadConsole()

  // Libera las previsualizaciones al salir y quita el aviso de cierre
  const itemsRef = useRef(items)
  itemsRef.current = items
  useEffect(() => () => { itemsRef.current.forEach(i => URL.revokeObjectURL(i.preview)); warnBeforeUnload(false) }, [])

  const add = (list: FileList) => {
    const { items: next, skipped, tooBigVideos } = toItems(list, { allowVideo: true })
    const skippedMsg = skippedMessage(skipped, tooBigVideos)
    setMessage(skippedMsg)
    if (skippedMsg) uc.reporter.log(skippedMsg, 'warn')
    if (next.length) {
      uc.reporter.log(`Added ${countLabel(next)} · ${fmtBytes(next.reduce((n, i) => n + i.file.size, 0))}`)
    }
    setItems(prev => [...prev, ...next])
    makePreviews(next, (id, url, warning) => {
      setItems(prev => prev.map(i => (i.id === id ? { ...i, preview: url, warning } : i)))
      if (warning) uc.reporter.log(`${next.find(i => i.id === id)?.file.name ?? 'A video'}: ${warning}`, 'warn')
    })
    if (!coverId && next[0]) setCoverId(next[0].id)
  }

  const removeItem = (id: string) => {
    const item = items.find(i => i.id === id)
    if (item) URL.revokeObjectURL(item.preview)
    const rest = items.filter(i => i.id !== id)
    setItems(rest)
    if (coverId === id) setCoverId(rest[0]?.id ?? null)
  }

  const setStatus = (id: string, status: UploadStatus, error?: string) =>
    setItems(prev => prev.map(i => (i.id === id ? { ...i, status, error } : i)))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) return setMessage('Give the album a title.')
    if (items.length === 0) return setMessage('Add at least one photo.')
    if (access === 'password' && password.trim().length < 4) return setMessage('Set a password of at least 4 characters.')
    if (dedicationOn && !dedication.message.trim()) return setMessage('Write the dedication message, or turn Dedication off.')
    setBusy(true)
    warnBeforeUnload(true)
    setMessage('Creating album…')
    try {
      // Se crea como borrador, se protege con la contraseña (si se eligió) y solo
      // entonces se publica: así un álbum con contraseña nunca queda visible sin ella.
      const signal = uc.begin()
      uc.reporter.log(`Creating album “${form.title.trim()}” (${kind === 'drone' ? 'Drone' : 'Collections'})…`)
      const album = await createAlbum({ ...form, kind, is_published: false })
      uc.reporter.log(`Album created · /albums/${album.slug}`, 'ok')
      if (access === 'password') { await setAlbumPassword(album.id, password.trim()); uc.reporter.log('Password set', 'ok') }
      else uc.reporter.log('Access: free (no password)')
      if (dedicationOn) {
        await setDedication(album.id, dedication)
        uc.reporter.log('Dedication added', 'ok')
      }
      if (form.is_published) { await updateAlbum(album.id, { is_published: true }); uc.reporter.log('Published', 'ok') }
      else uc.reporter.log('Saved as draft')
      const { failed, cancelled, uploaded } = await uploadItems(album.id, items, {
        signal,
        coverId,
        onStatus: setStatus,
        reporter: uc.reporter,
        onItemProgress: (id, progress) => setItems(prev => prev.map(i => (i.id === id ? { ...i, progress } : i))),
        onProgress: (done, total) => { setProgress(done / total); setMessage(`Uploading photo ${Math.min(done + 1, total)} of ${total}…`) },
      })
      invalidateQueries()
      if (cancelled) {
        setMessage(`Upload cancelled. The album was created with ${uploaded.length} file(s): add the rest from Edit.`)
        setCancelledSlug(album.slug)
      } else if (failed) {
        setMessage(`Album created, but ${failed} photo(s) failed. Open it in “Edit” to add them again.`)
      } else {
        setMessage('Album uploaded!')
        setFinished(true)
      }
    } catch (err) {
      setMessage(errorMessage(err, 'Could not create the album'))
    } finally {
      setBusy(false)
      uc.end()
      warnBeforeUnload(false)
    }
  }

  const done = items.filter(i => i.status === 'done').length
  const cover = items.find(i => i.id === coverId)
  const field = (key: 'title' | 'description' | 'location' | 'shot_on') => ({
    value: form[key],
    disabled: busy,
    onChange: (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value })),
  })

  return (
    <AdminShell page="upload" go={go} email={email}>
      <div className="admin-top">
        <div>
          <button className="back-admin" onClick={() => go('admin')}>← Albums</button>
          <h1>{kind === 'drone' ? 'New drone album' : 'New album'}</h1>
          <p>Upload a complete album. Photos are resized automatically before uploading.</p>
        </div>
      </div>

      <form className="upload-layout" onSubmit={submit}>
        <section>
          <Dropzone onFiles={add} disabled={busy} compact={items.length > 0} allowVideo/>
          {items.length > 0 && (
            <>
              <div className="upload-summary">
                <span>{countLabel(items)}{busy || done ? ` · ${done} uploaded` : ''}</span>
                {busy && <i style={{ ['--p' as string]: `${progress * 100}%` }}/>}
              </div>
              <PhotoPickerGrid
                photos={items.map(i => ({ id: i.id, src: i.preview, status: i.status, error: i.error, isVideo: i.isVideo, warning: i.warning, progress: i.progress }))}
                coverId={coverId}
                onCover={setCoverId}
                onRemove={removeItem}
                disabled={busy}
              />
            </>
          )}
          <UploadConsole lines={uc.lines} live={uc.live} busy={busy} onClear={uc.clear} onCancel={uc.cancel} cancelling={uc.cancelling}/>
        </section>

        <aside className="upload-details">
          <CoverPreview src={cover?.preview ?? null}/>
          <h2>Album details</h2>
          <label>Section
            <select value={kind} disabled={busy} onChange={e => setKind(e.target.value as AlbumKind)}>
              <option value="collection">Collections</option>
              <option value="drone">Drone</option>
            </select>
            <small className="field-hint">Where the album appears on the site.</small>
          </label>
          <label>Title *<input required placeholder="e.g. Rainy season" {...field('title')}/></label>
          <label>Description<textarea rows={3} placeholder="A few words about this album…" {...field('description')}/></label>
          <DedicationFields enabled={dedicationOn} onEnabled={setDedicationOn} value={dedication} onChange={setDedicationDraft} disabled={busy}/>
          <label>Location<input placeholder="e.g. Boquete, Panamá" {...field('location')}/></label>
          <label>Date<input type="date" {...field('shot_on')}/></label>
          <div className="field-group">
            <span className="field-label">Access</span>
            <AccessPicker value={access} onChange={setAccess} disabled={busy}/>
          </div>
          {access === 'password' ? (
            <label>Album password *
              <AlbumPasswordField value={password} onChange={setPassword} disabled={busy} required/>
              <small className="field-hint">Visitors need it to open the album. Share it with the people in the photos.</small>
            </label>
          ) : (
            <p className="field-hint access-note">Free album: anyone can see and download the photos. You can add a password later in Edit.</p>
          )}
          <label className="toggle-row">
            <span><b>Publish now</b><small>If off, the album is saved as a draft</small></span>
            <input type="checkbox" checked={form.is_published} disabled={busy}
              onChange={e => setForm(f => ({ ...f, is_published: e.target.checked }))}/>
          </label>
          {message && <p className="upload-message" role="status">{message}</p>}
          {busy && <p className="upload-warning">Keep this tab open until the upload finishes.</p>}
          <div className="publish-actions">
            {cancelledSlug ? (
              <button type="button" className="btn btn-solid" onClick={() => navigate(`/admin/albums/${cancelledSlug}`)}>Continue in Edit →</button>
            ) : finished ? (
              <button type="button" className="btn btn-solid" onClick={() => go('admin')}>← Back to albums</button>
            ) : busy ? (
              <button type="button" className="btn btn-danger" onClick={uc.cancel} disabled={uc.cancelling}>
                {uc.cancelling ? 'Cancelling…' : '■ Cancel upload'}
              </button>
            ) : (
              <button type="submit" className="btn btn-solid" disabled={busy}>
                {busy ? 'Uploading…' : 'Upload album'} <Icon name="upload" size={17}/>
              </button>
            )}
          </div>
        </aside>
      </form>
    </AdminShell>
  )
}
