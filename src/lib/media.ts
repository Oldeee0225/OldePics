// Videos en los álbumes (.mp4 y .mov).
// Límite por video (plan Pro de Supabase). Debe ser ≤ al "Upload file size limit"
// configurado en Supabase → Storage → Settings, o la subida será rechazada.
// Los videos se reconocen por la extensión del archivo guardado, así que no
// hace falta ninguna columna nueva en la base de datos.

export const VIDEO_MAX_MB = 1024

const VIDEO_EXT = /\.(mp4|m4v|mov|webm)$/i

/** ¿Es un video? (por la ruta guardada en Supabase o local) */
export const isVideoPath = (path: string | null | undefined) => !!path && VIDEO_EXT.test(path)

/** ¿El archivo elegido es un video que aceptamos? (.mp4 / .mov) */
export const isVideoFile = (f: File) =>
  f.type === 'video/mp4' || f.type === 'video/quicktime' || /\.(mp4|m4v|mov)$/i.test(f.name)

/** Extensión para descargar un archivo según su ruta */
export const extensionOf = (path: string) => (isVideoPath(path) ? 'mp4' : 'jpg')

export interface PreparedVideo {
  file: Blob
  poster: Blob           // fotograma JPEG para miniatura y portada
  width: number
  height: number
  playable: boolean      // false: este navegador no puede leerlo (p. ej. H.265/HEVC)
}

const POSTER_MAX = 900

/** Abre el video en el navegador, lee su tamaño y saca un fotograma como portada. */
export async function prepareVideo(file: File, posterMax = POSTER_MAX): Promise<PreparedVideo> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url

  try {
    // 1) tamaño y duración
    await waitFor(video, 'loadedmetadata', 15000)
    const width = video.videoWidth
    const height = video.videoHeight
    if (!width || !height) throw new Error('no video track')

    // 2) fotograma cerca del principio (1 s o el 10% del video)
    const t = Number.isFinite(video.duration) ? Math.min(1, video.duration * 0.1) : 0
    video.currentTime = t
    await waitFor(video, 'seeked', 15000)

    const poster = await frameToJpeg(video, width, height, posterMax)
    return { file, poster, width, height, playable: true }
  } catch {
    // El navegador no puede leerlo: probablemente H.265/HEVC (habitual en .mov
    // de iPhone y algunos drones). Se sube igual, con una portada genérica.
    return { file, poster: await placeholderPoster(), width: 1920, height: 1080, playable: false }
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

function waitFor(el: HTMLVideoElement, event: string, ms: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('timeout')) }, ms)
    const ok = () => { cleanup(); resolve() }
    const fail = () => { cleanup(); reject(new Error('video error')) }
    const cleanup = () => {
      clearTimeout(timer)
      el.removeEventListener(event, ok)
      el.removeEventListener('error', fail)
    }
    el.addEventListener(event, ok, { once: true })
    el.addEventListener('error', fail, { once: true })
  })
}

function frameToJpeg(video: HTMLVideoElement, w: number, h: number, max: number): Promise<Blob> {
  const scale = Math.min(1, max / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('poster'))), 'image/jpeg', 0.8))
}

/** Portada oscura con un ▶ para videos que el navegador no pudo abrir. */
function placeholderPoster(): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = 900
  canvas.height = 506
  const ctx = canvas.getContext('2d')!
  const g = ctx.createLinearGradient(0, 0, 900, 506)
  g.addColorStop(0, '#1c1c1a')
  g.addColorStop(1, '#0b0b0b')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 900, 506)
  ctx.strokeStyle = 'rgba(242,239,232,0.6)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(450, 253, 54, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = 'rgba(242,239,232,0.85)'
  ctx.beginPath()
  ctx.moveTo(432, 222)
  ctx.lineTo(432, 284)
  ctx.lineTo(484, 253)
  ctx.closePath()
  ctx.fill()
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('poster'))), 'image/jpeg', 0.85))
}

/** "1 GB" / "500 MB" para mostrar el límite */
export const VIDEO_MAX_LABEL = VIDEO_MAX_MB >= 1024 ? `${VIDEO_MAX_MB / 1024} GB` : `${VIDEO_MAX_MB} MB`
