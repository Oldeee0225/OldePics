import type { Photo } from '../types'
import { coverFor, errorMessage, updateAlbum, uploadGalleryPhoto, uploadPhoto, uploadVideo } from './api'
import { prepareImage } from './image'
import { isVideoFile, prepareVideo, VIDEO_MAX_LABEL, VIDEO_MAX_MB } from './media'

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
  opts: Pick<Options, 'onStatus' | 'onProgress'>,
) {
  let failed = 0
  for (const [i, item] of items.entries()) {
    opts.onProgress?.(i, items.length)
    try {
      opts.onStatus(item.id, 'processing')
      const prepared = await prepareImage(item.file)
      opts.onStatus(item.id, 'uploading')
      await uploadGalleryPhoto(prepared, meta)
      opts.onStatus(item.id, 'done')
    } catch (err) {
      failed++
      opts.onStatus(item.id, 'error', errorMessage(err, 'Upload failed'))
    }
  }
  opts.onProgress?.(items.length, items.length)
  return { failed }
}

interface Options {
  startOrder?: number
  coverId?: string | null          // item elegido como portada
  hasCover?: boolean               // el álbum ya tiene portada (al añadir fotos)
  onStatus: (id: string, status: UploadStatus, error?: string) => void
  onProgress?: (done: number, total: number) => void
  onItemProgress?: (id: string, fraction: number) => void   // progreso de cada video
}

/**
 * Sube los items uno a uno (redimensionar → subir → guardar fila).
 * La portada se guarda en cuanto su foto termina de subir, así el álbum
 * nunca queda sin portada aunque la subida se interrumpa después.
 */
export async function uploadItems(albumId: string, items: UploadItem[], opts: Options) {
  const { startOrder = 0, coverId = null, onStatus, onProgress } = opts
  let hasCover = opts.hasCover ?? false
  let coverIsFinal = false
  const uploaded: Photo[] = []
  let failed = 0

  for (const [i, item] of items.entries()) {
    onProgress?.(i, items.length)
    try {
      onStatus(item.id, 'processing')
      let photo: Photo
      if (item.isVideo) {
        const video = await prepareVideo(item.file)
        onStatus(item.id, 'uploading')
        photo = await uploadVideo(albumId, video, startOrder + i, f => opts.onItemProgress?.(item.id, f))
      } else {
        const prepared = await prepareImage(item.file)
        onStatus(item.id, 'uploading')
        photo = await uploadPhoto(albumId, prepared, startOrder + i)
      }
      uploaded.push(photo)
      onStatus(item.id, 'done')

      const isChosen = item.id === coverId
      if (isChosen || (!hasCover && !coverIsFinal)) {
        // si la portada es un video, se usa su fotograma
        await updateAlbum(albumId, coverFor(photo))
        hasCover = true
        if (isChosen) coverIsFinal = true
      }
    } catch (err) {
      failed++
      onStatus(item.id, 'error', errorMessage(err, 'Upload failed'))
    }
  }
  onProgress?.(items.length, items.length)
  return { uploaded, failed }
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
