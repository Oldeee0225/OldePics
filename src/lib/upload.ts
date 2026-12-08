import type { Photo } from '../types'
import { coverFor, errorMessage, updateAlbum, uploadGalleryPhoto, uploadPhoto, uploadVideo } from './api'
import { prepareImage } from './image'
import { isVideoFile, prepareVideo, VIDEO_MAX_LABEL, VIDEO_MAX_MB } from './media'
import { fmtBytes, fmtDuration, fmtSpeed, SpeedMeter, type UploadReporter } from './uploadLog'
import { isCancelled } from './resumable'

export type UploadStatus = 'ready' | 'processing' | 'uploading' | 'done' | 'error'

export interface UploadItem {
  id: string
  file: File
  preview: string          // URL local para previsualizar
  status: UploadStatus
  error?: string
  isVideo: boolean
  progress?: number        // 0–1 mientras sube un video grande
  warning?: string         // p. ej. video H.265 que muchos navegadores no reproducen
}

export const VIDEO_WARNING =
  'This browser can’t read this video (probably H.265/HEVC). It may not play for most visitors: export it as MP4 (H.264) for best results.'

export const MAX_MB = 40

/**
 * Convierte una selección de archivos en items listos para subir.
 * `preview` empieza vacío: llama a makePreviews() para generar miniaturas ligeras.
 */
export function toItems(
  list: FileList | File[],
  { allowVideo = false } = {},
): { items: UploadItem[]; skipped: number; tooBigVideos: number } {
  const files = Array.from(list)
  const MB = 1024 * 1024
  let tooBigVideos = 0
  const ok = files.filter(f => {
    if (allowVideo && isVideoFile(f)) {
      if (f.size > VIDEO_MAX_MB * MB) { tooBigVideos++; return false }
      return true
    }
    return f.type.startsWith('image/') && f.size < MAX_MB * MB
  })
  return {
    items: ok.map(file => ({ id: crypto.randomUUID(), file, preview: '', status: 'ready', isVideo: allowVideo && isVideoFile(file) })),
    skipped: files.length - ok.length - tooBigVideos,
    tooBigVideos,
  }
}

/** Mensaje de los archivos descartados al elegirlos (vacío si no hay). */
export function skippedMessage(skipped: number, tooBigVideos: number) {
  const parts: string[] = []
  if (tooBigVideos) parts.push(`${tooBigVideos} video(s) over ${VIDEO_MAX_LABEL} skipped (upload limit)`)
  if (skipped) parts.push(`${skipped} file(s) skipped (not a supported image/video or too large)`)
  return parts.length ? parts.join('. ') + '.' : ''
}

/**
 * Genera miniaturas pequeñas (360px) de una en una, en segundo plano.
 * Así la página no tiene que mostrar 100 originales de 10 MB (lo que puede
 * colgar el navegador, sobre todo en móviles). Llama a onReady por cada una.
 */
export async function makePreviews(
  items: UploadItem[],
  onReady: (id: string, url: string, warning?: string) => void,
) {
  for (const item of items) {
    if (item.isVideo) {
      // fotograma del video como miniatura; si no se puede leer, se avisa
      const v = await prepareVideo(item.file, 360)
      onReady(item.id, URL.createObjectURL(v.poster), v.playable ? undefined : VIDEO_WARNING)
      continue
    }
    try {
      const bitmap = await createImageBitmap(item.file, { imageOrientation: 'from-image' })
      const scale = Math.min(1, 360 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(bitmap.width * scale)
      canvas.height = Math.round(bitmap.height * scale)
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      bitmap.close()
      const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.75))
      if (blob) onReady(item.id, URL.createObjectURL(blob))
    } catch {
      // formato que el navegador no puede leer: se queda sin miniatura (y fallará al subir)
    }
  }
}

/** Sube varias fotos sueltas a la Gallery (una a una), con el mismo título/categoría opcional. */
export async function uploadGalleryItems(
  items: UploadItem[],
  meta: { title?: string; category?: string },
  opts: Pick<Options, 'onStatus' | 'onProgress' | 'reporter' | 'signal'>,
) {
  const r = opts.reporter ?? noReporter
  let failed = 0
  let cancelled = false
  let sentBytes = 0
  const t0 = performance.now()
  const count = items.length
  r.log(`Starting upload: ${countLabel(items)} · ${fmtBytes(items.reduce((n, i) => n + i.file.size, 0))} selected`)
  for (const [i, item] of items.entries()) {
    if (opts.signal?.aborted) { cancelled = true; break }
    opts.onProgress?.(i, count)
    const tag = `[${i + 1}/${count}]`
    const name = item.file.name
    const started = performance.now()
    try {
      opts.onStatus(item.id, 'processing')
      r.live({ index: i + 1, count, name, phase: 'resizing' })
      const prepared = await prepareImage(item.file)
      opts.onStatus(item.id, 'uploading')
      const size = prepared.full.size + prepared.thumb.size
      r.live({ index: i + 1, count, name, phase: 'uploading' })
      await uploadGalleryPhoto(prepared, meta)
      sentBytes += size
      opts.onStatus(item.id, 'done')
      r.log(`${tag} ✓ ${name} · ${fmtBytes(item.file.size)} → ${fmtBytes(size)} · ${fmtDuration((performance.now() - started) / 1000)}`, 'ok')
    } catch (err) {
      if (isCancelled(err)) {
        opts.onStatus(item.id, 'ready')
        r.log(`${tag} ⏹ ${name}: cancelled`, 'warn')
        cancelled = true
        break
      }
      failed++
      const msg = errorMessage(err, 'Upload failed')
      opts.onStatus(item.id, 'error', msg)
      r.log(`${tag} ✗ ${name}: ${msg}`, 'error')
    }
  }
  opts.onProgress?.(count, count)
  r.live(null)
  const total = (performance.now() - t0) / 1000
  if (cancelled) r.log(`Upload cancelled · ${fmtBytes(sentBytes)} sent in ${fmtDuration(total)} · files not uploaded stay in the list`, 'warn')
  else r.log(`Finished: ${count - failed} uploaded${failed ? `, ${failed} failed` : ''} · ${fmtBytes(sentBytes)} in ${fmtDuration(total)}`, failed ? 'warn' : 'ok')
  return { failed, cancelled }
}

interface Options {
  startOrder?: number
  coverId?: string | null          // item elegido como portada
  hasCover?: boolean               // el álbum ya tiene portada (al añadir fotos)
  onStatus: (id: string, status: UploadStatus, error?: string) => void
  onProgress?: (done: number, total: number) => void
  onItemProgress?: (id: string, fraction: number) => void   // progreso de cada video
  reporter?: UploadReporter                                  // registro tipo terminal
  signal?: AbortSignal                                       // botón "Cancel upload"
}

const noReporter: UploadReporter = { log: () => {}, live: () => {} }

/**
 * Sube los items uno a uno (redimensionar → subir → guardar fila).
 * La portada se guarda en cuanto su foto termina de subir, así el álbum
 * nunca queda sin portada aunque la subida se interrumpa después.
 */
export async function uploadItems(albumId: string, items: UploadItem[], opts: Options) {
  const { startOrder = 0, coverId = null, onStatus, onProgress } = opts
  const r = opts.reporter ?? noReporter
  let hasCover = opts.hasCover ?? false
  let coverIsFinal = false
  const uploaded: Photo[] = []
  let failed = 0
  let cancelled = false
  let sentBytes = 0
  const t0 = performance.now()
  const count = items.length

  r.log(`Starting upload: ${countLabel(items)} · ${fmtBytes(items.reduce((n, i) => n + i.file.size, 0))} selected`)

  for (const [i, item] of items.entries()) {
    if (opts.signal?.aborted) { cancelled = true; break }
    onProgress?.(i, count)
    const tag = `[${i + 1}/${count}]`
    const name = item.file.name
    const started = performance.now()
    try {
      onStatus(item.id, 'processing')
      let photo: Photo
      if (item.isVideo) {
        r.log(`${tag} ${name} · video · ${fmtBytes(item.file.size)}`)
        r.live({ index: i + 1, count, name, phase: 'reading' })
        const video = await prepareVideo(item.file)
        if (!video.playable) r.log(`${tag} ${name}: this browser can’t decode it (H.265/HEVC?) — it may not play for visitors`, 'warn')
        else r.log(`${tag} poster captured · ${video.width}×${video.height}`)

        onStatus(item.id, 'uploading')
        const meter = new SpeedMeter()
        let lastMilestone = 0
        photo = await uploadVideo(
          albumId, video, startOrder + i,
          (sent, total) => {
            meter.push(sent)
            const speed = meter.bps
            opts.onItemProgress?.(item.id, total ? sent / total : 0)
            r.live({ index: i + 1, count, name, phase: 'uploading', sent, total, speed, eta: speed ? (total - sent) / speed : undefined })
            const pct = total ? Math.floor((sent / total) * 4) * 25 : 0   // hitos 25/50/75%
            if (pct > lastMilestone && pct < 100) {
              lastMilestone = pct
              r.log(`${tag} ${pct}% · ${fmtBytes(sent)} / ${fmtBytes(total)} · ${fmtSpeed(speed)}`)
            }
          },
          (text, kind) => r.log(`${tag} ${text}`, kind),
          opts.signal,
        )
        const secs = (performance.now() - started) / 1000
        sentBytes += item.file.size
        r.log(`${tag} ✓ ${name} uploaded in ${fmtDuration(secs)} · avg ${fmtSpeed(item.file.size / Math.max(secs, 0.001))}`, 'ok')
      } else {
        r.live({ index: i + 1, count, name, phase: 'resizing' })
        const prepared = await prepareImage(item.file)
        onStatus(item.id, 'uploading')
        const size = prepared.full.size + prepared.thumb.size
        r.live({ index: i + 1, count, name, phase: 'uploading' })
        photo = await uploadPhoto(albumId, prepared, startOrder + i)
        sentBytes += size
        r.log(`${tag} ✓ ${name} · ${fmtBytes(item.file.size)} → ${fmtBytes(size)} · ${fmtDuration((performance.now() - started) / 1000)}`, 'ok')
      }
      uploaded.push(photo)
      onStatus(item.id, 'done')

      const isChosen = item.id === coverId
      if (isChosen || (!hasCover && !coverIsFinal)) {
        // si la portada es un video, se usa su fotograma
        r.live({ index: i + 1, count, name, phase: 'saving' })
        await updateAlbum(albumId, coverFor(photo))
        r.log(`${tag} set as album cover`)
        hasCover = true
        if (isChosen) coverIsFinal = true
      }
    } catch (err) {
      if (isCancelled(err)) {
        // el archivo a medias se descarta en el servidor; vuelve a "listo" para reintentar
        onStatus(item.id, 'ready')
        r.log(`${tag} ⏹ ${name}: cancelled — the partial upload was discarded`, 'warn')
        cancelled = true
        break
      }
      failed++
      const msg = errorMessage(err, 'Upload failed')
      onStatus(item.id, 'error', msg)
      r.log(`${tag} ✗ ${name}: ${msg}`, 'error')
    }
  }
  onProgress?.(count, count)
  r.live(null)
  const total = (performance.now() - t0) / 1000
  if (cancelled) {
    r.log(`Upload cancelled · ${uploaded.length} uploaded, ${count - uploaded.length - failed} not uploaded · ${fmtBytes(sentBytes)} sent in ${fmtDuration(total)}`, 'warn')
  } else {
    r.log(
      `Finished: ${count - failed} uploaded${failed ? `, ${failed} failed` : ''} · ${fmtBytes(sentBytes)} in ${fmtDuration(total)}`
        + (total > 0 ? ` · avg ${fmtSpeed(sentBytes / total)}` : ''),
      failed ? 'warn' : 'ok',
    )
  }
  return { uploaded, failed, cancelled }
}

/** Mientras `active` sea true, el navegador avisa antes de cerrar o recargar la pestaña. */
export function warnBeforeUnload(active: boolean) {
  window.onbeforeunload = active ? (e: BeforeUnloadEvent) => { e.preventDefault(); return '' } : null
}

/** "12 photos · 3 videos" para los contadores de las páginas de subida */
export function countLabel(items: Pick<UploadItem, 'isVideo'>[]) {
  const videos = items.filter(i => i.isVideo).length
  const photos = items.length - videos
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
  return [photos && plural(photos, 'photo'), videos && plural(videos, 'video')].filter(Boolean).join(' · ') || '0 photos'
}
