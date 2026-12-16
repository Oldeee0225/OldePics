import { useRef, useState } from 'react'

export interface DedicationDraft { title: string; message: string; signature: string }
export const emptyDedication: DedicationDraft = { title: '', message: '', signature: '' }

/** Interruptor "Dedication" + campos (título, mensaje, firma). Solo en el admin. */
export function DedicationFields({ enabled, onEnabled, value, onChange, disabled }: {
  enabled: boolean
  onEnabled: (on: boolean) => void
  value: DedicationDraft
  onChange: (v: DedicationDraft) => void
  disabled?: boolean
}) {
  const set = (k: keyof DedicationDraft) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value })
  return (
    <div className={`dedication-fields dedication-card ${enabled ? 'is-on' : ''}`}>
      <label className="dedication-switch-row">
        <span className="dedication-icon" aria-hidden="true"><Icon name="quote" size={18}/></span>
        <span className="dedication-switch-text">
          <b>Add a dedication</b>
          <small>A personal message shown at the start of the album</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={enabled}
          disabled={disabled}
          onChange={e => onEnabled(e.target.checked)}
          aria-label="Add a dedication"
        />
      </label>
      {enabled && (
        <div className="dedication-inputs">
          <label>Title (optional)
            <input value={value.title} onChange={set('title')} disabled={disabled} placeholder="e.g. For Ana & Luis"/>
          </label>
          <label>Message *
            <textarea value={value.message} onChange={set('message')} disabled={disabled} rows={6}
              placeholder="Write your dedication… (leave an empty line between paragraphs)"/>
          </label>
          <label>Signature (optional)
            <input value={value.signature} onChange={set('signature')} disabled={disabled} placeholder="e.g. — Oldemar"/>
          </label>
        </div>
      )}
    </div>
  )
}

export type AlbumAccess = 'free' | 'password'

/** Selector de acceso del álbum: libre o con contraseña. */
export function AccessPicker({ value, onChange, disabled }: {
  value: AlbumAccess; onChange: (v: AlbumAccess) => void; disabled?: boolean
}) {
  const options: [AlbumAccess, string, string][] = [
    ['free', 'Free', 'Anyone can see the photos'],
    ['password', 'Password', 'Visitors need the password'],
  ]
  return (
    <div className="access-picker" role="radiogroup" aria-label="Album access">
      {options.map(([v, label, hint]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          className={value === v ? 'active' : ''}
          disabled={disabled}
          onClick={() => onChange(v)}
        >
          <b>{v === 'password' && <Icon name="lock" size={12}/>} {label}</b>
          <small>{hint}</small>
        </button>
      ))}
    </div>
  )
}

/** Campo de contraseña del álbum, con botón para mostrarla y generar una. */
export function AlbumPasswordField({ value, onChange, disabled, required, placeholder }: {
  value: string; onChange: (v: string) => void; disabled?: boolean; required?: boolean; placeholder?: string
}) {
  const [show, setShow] = useState(false)
  const generate = () => {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789'
    const bytes = crypto.getRandomValues(new Uint8Array(8))
    onChange(Array.from(bytes, b => chars[b % chars.length]).join(''))
    setShow(true)
  }
  return (
    <div className="album-password">
      <span className="pw-input">
        <input
          type={show ? 'text' : 'password'}
          value={value}
          onChange={e => onChange(e.target.value)}
          disabled={disabled}
          required={required}
          minLength={4}
          autoComplete="new-password"
          placeholder={placeholder ?? 'At least 4 characters'}
        />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>
          <Icon name="eye" size={16}/>
        </button>
      </span>
      <button type="button" className="pw-generate" onClick={generate} disabled={disabled}>Generate</button>
    </div>
  )
}
import { MAX_MB, type UploadItem } from '../lib/upload'
import { VIDEO_MAX_LABEL } from '../lib/media'
import { Icon } from '../components/Icon'

/** Zona para soltar o elegir fotos. */
export function Dropzone({ onFiles, disabled, compact = false, allowVideo = false }: {
  onFiles: (f: FileList) => void; disabled?: boolean; compact?: boolean
  allowVideo?: boolean       // álbumes: también .mp4 / .mov
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div
      className={`dropzone ${compact ? 'compact' : ''} ${disabled ? 'is-disabled' : ''}`}
      onDragOver={e => e.preventDefault()}
      onDrop={e => { e.preventDefault(); if (!disabled) onFiles(e.dataTransfer.files) }}
      onClick={() => !disabled && input.current?.click()}
    >
      <input ref={input} type="file" accept={allowVideo ? 'image/*,video/mp4,video/quicktime,.mp4,.mov' : 'image/*'} multiple hidden
        onChange={e => { if (e.target.files) onFiles(e.target.files); e.target.value = '' }}/>
      <span><Icon name="upload" size={compact ? 20 : 26}/></span>
      <h3>{compact ? (allowVideo ? 'Add more photos or videos' : 'Add more photos') : (allowVideo ? 'Drop your photos and videos here' : 'Drop your photographs here')}</h3>
      <p>or <u>browse files</u> from your computer</p>
      {!compact && <small>{allowVideo ? `Photos: JPEG or PNG up to ${MAX_MB} MB · Videos: MP4 or MOV up to ${VIDEO_MAX_LABEL}` : `JPEG or PNG · up to ${MAX_MB} MB each`}</small>}
    </div>
  )
}

interface GridPhoto {
  id: string; src: string; status?: UploadItem['status']; error?: string
  isVideo?: boolean; warning?: string
  progress?: number          // 0–1 mientras sube un video
}

/**
 * Cuadrícula de fotos con selector de portada.
 * Sirve para fotos locales (antes de subir) y para fotos ya subidas.
 */
export function PhotoPickerGrid({
  photos, coverId, onCover, onRemove, disabled, pickCover = true,
}: {
  photos: GridPhoto[]
  coverId: string | null
  onCover: (id: string) => void
  onRemove?: (id: string) => void
  disabled?: boolean
  pickCover?: boolean        // false en la Gallery (no hay portada)
}) {
  return (
    <div className="upload-grid">
      {photos.map(p => {
        const isCover = coverId === p.id
        return (
          <div key={p.id} className={`upload-thumb ${p.status ?? ''} ${isCover ? 'is-cover' : ''}`}>
            {p.src ? <img src={p.src} alt="" loading="lazy"/> : <span className="thumb-loading"><i className="mini-loader"/></span>}
            {p.isVideo && <span className="video-badge" aria-label="Video"><Icon name="play" size={11}/> Video</span>}
            {p.warning && <span className="video-warning" title={p.warning}>Format may not play</span>}
            {pickCover && (isCover
              ? <span className="cover-badge"><Icon name="check" size={12}/> Cover</span>
              : !disabled && <button type="button" className="set-cover" onClick={() => onCover(p.id)}>Set as cover</button>)}
            {p.status && p.status !== 'ready' && (
              <span className="thumb-status" title={p.error}>
                {p.status === 'done' ? <Icon name="check" size={14}/> : p.status === 'error' ? '!'
                  : p.status === 'uploading' && p.progress !== undefined ? <b className="thumb-pct">{Math.round(p.progress * 100)}%</b>
                  : <i className="mini-loader"/>}
              </span>
            )}
            {onRemove && !disabled && (!p.status || p.status === 'ready') && (
              <button type="button" className="thumb-remove" onClick={() => onRemove(p.id)} aria-label="Remove photo">
                <Icon name="close" size={14}/>
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Vista grande de la portada elegida (columna lateral). */
export function CoverPreview({ src }: { src: string | null }) {
  return (
    <div className="cover-preview">
      <span className="cover-label">Cover photo</span>
      {src
        ? <img src={src} alt="Selected cover"/>
        : <div className="cover-empty">Add photos and pick one as the cover</div>}
      <small>Click “Set as cover” on any photo to change it.</small>
    </div>
  )
}
