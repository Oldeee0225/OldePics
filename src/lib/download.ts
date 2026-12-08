import { zipSync, type Zippable } from 'fflate'
import type { Photo } from '../types'
import { downloadUrl, imageUrl } from './supabase'
import { extensionOf, isVideoPath } from './media'

/** Guarda un Blob como archivo en el dispositivo del visitante. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  // pequeña espera: algunos navegadores (Safari) necesitan la URL viva un momento
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

interface Item { photo: Photo; name: string }

/**
 * Descarga varias fotos (versión grande).
 * - 1 foto → se guarda directamente como .jpg
 * - varias → un único .zip (sin recomprimir: las JPG ya están comprimidas)
 * Descarga 4 a la vez y avisa del progreso con onProgress(hechas, total).
 */
export async function downloadPhotos(
  allItems: Item[],
  zipName: string,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  if (allItems.length === 0) return

  // Los videos (pueden pesar cientos de MB) se descargan directamente del
  // servidor, uno a uno, sin pasar por la memoria del navegador. El ZIP lleva solo fotos.
  const videos = allItems.filter(i => isVideoPath(i.photo.path))
  const items = allItems.filter(i => !isVideoPath(i.photo.path))
  for (const [n, v] of videos.entries()) {
    triggerDownload(downloadUrl(v.photo.path, v.name))
    onProgress?.(n + 1, allItems.length)
    // pequeña pausa: algunos navegadores bloquean varias descargas seguidas
    await new Promise(r => setTimeout(r, 900))
  }
  if (items.length === 0) return
  const offset = videos.length
  const report = onProgress && ((done: number) => onProgress(offset + done, allItems.length))
  const fetchBytes = async (p: Photo) => {
    const res = await fetch(imageUrl(p.path))
    if (!res.ok) throw new Error(`Could not download a photo (${res.status})`)
    return new Uint8Array(await res.arrayBuffer())
  }

  if (items.length === 1) {
    report?.(0)
    const bytes = await fetchBytes(items[0].photo)
    report?.(1)
    saveBlob(new Blob([bytes], { type: items[0].name.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg' }), items[0].name)
    return
  }

  const files: Zippable = {}
  let done = 0
  let next = 0
  report?.(0)

  const worker = async () => {
    while (next < items.length) {
      const item = items[next++]
      files[item.name] = [await fetchBytes(item.photo), { level: 0 }]
      report?.(++done)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker))

  const zipped = zipSync(files)
  saveBlob(new Blob([zipped], { type: 'application/zip' }), `${zipName}.zip`)
}

/** Nombre de archivo dentro de un álbum: thanksgiving-007.jpg (o .mp4 si es video) */
export const photoFileName = (albumSlug: string, index: number, path = '') =>
  `${albumSlug}-${String(index + 1).padStart(3, '0')}.${extensionOf(path)}`

/** Descarga directa de un archivo (sin cargarlo en memoria). */
export function triggerDownload(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}
