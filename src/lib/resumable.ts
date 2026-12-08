import * as tus from 'tus-js-client'
import { BUCKET, supabase } from './supabase'

/**
 * Subida "resumable" (protocolo TUS) para archivos grandes, como videos.
 * Envía el archivo en trozos de 6 MB (el tamaño que exige Supabase); si la
 * conexión se corta, reintenta y continúa donde iba en vez de empezar de cero.
 */

const url = import.meta.env.VITE_SUPABASE_URL ?? ''
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? ''
// https://<ref>.supabase.co → https://<ref>.storage.supabase.co (host directo, más rápido para archivos grandes)
const projectRef = url.match(/^https:\/\/([^.]+)\.supabase\.co/)?.[1]
const ENDPOINT = projectRef
  ? `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`
  : `${url}/storage/v1/upload/resumable`

export async function uploadResumable(
  path: string,
  file: Blob,
  contentType: string,
  onProgress?: (sent: number, total: number) => void,
  onEvent?: (text: string, kind: 'info' | 'warn') => void,   // reintentos / reanudación (para el registro)
  signal?: AbortSignal,                                        // botón "Cancel upload"
): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured')
  if (signal?.aborted) throw new UploadCancelledError()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Your session expired: sign in again and retry.')

  await new Promise<void>((resolve, reject) => {
    // Cancelar: corta la subida y pide al servidor que borre lo subido a medias (abort(true))
    const onAbort = () => {
      upload.abort(true).catch(() => { /* si el servidor ya no la tiene, da igual */ })
      reject(new UploadCancelledError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const done = () => signal?.removeEventListener('abort', onAbort)
    const upload = new tus.Upload(file, {
      endpoint: ENDPOINT,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: {
        authorization: `Bearer ${session.access_token}`,
        apikey: anonKey,
        'x-upsert': 'false',
      },
      // false: la petición inicial va SIN datos. Así, si el archivo supera el límite de
      // Supabase, el servidor responde un 413 limpio al momento (con datos, cortaba la
      // conexión a mitad y el navegador lo veía como un "fallo de red" que reintentaba).
      uploadDataDuringCreation: false,
      removeFingerprintOnSuccess: true,
      metadata: { bucketName: BUCKET, objectName: path, contentType, cacheControl: '31536000' },
      chunkSize: 6 * 1024 * 1024, // Supabase exige exactamente 6 MB
      onProgress: (sent, total) => onProgress?.(sent, total),
      // Reintenta cortes de red y errores del servidor (5xx); no los 4xx (permisos, tamaño…)
      onShouldRetry: (err, attempt) => {
        const status = (err as tus.DetailedError).originalResponse?.getStatus?.()
        // nunca reintentar "demasiado grande": no se va a arreglar solo
        if (status === 413 || /413|Maximum size exceeded/i.test(String(err.message))) return false
        const retry = !status || status >= 500 || status === 409 || status === 423
        if (retry) onEvent?.(`Connection problem${status ? ` (HTTP ${status})` : ''} — retrying, attempt ${attempt + 1}/5…`, 'warn')
        return retry
      },
      onSuccess: () => { done(); resolve() },
      onError: err => { done(); reject(friendlyError(err, file.size)) },
    })
    // si una subida anterior de este mismo archivo se cortó, continúa desde ahí
    upload.findPreviousUploads().then(previous => {
      if (previous.length) {
        onEvent?.('Found an interrupted upload of this file — resuming where it stopped', 'info')
        upload.resumeFromPreviousUpload(previous[0])
      }
      if (!signal?.aborted) upload.start()
    })
  })
}

/** La subida se canceló a petición del usuario (no es un error). */
export class UploadCancelledError extends Error {
  constructor() { super('Upload cancelled') }
}
export const isCancelled = (e: unknown) => e instanceof UploadCancelledError

function friendlyError(err: Error, size: number): Error {
  const msg = err.message ?? ''
  if (/413|too large|exceed|maximum allowed size/i.test(msg)) {
    const mb = Math.round(size / (1024 * 1024))
    return new Error(
      `This video (${mb} MB) is larger than the upload limit set in Supabase. ` +
      'Raise it in Supabase → Storage → Settings → “Upload file size limit” (e.g. 1 GB) and try again.',
    )
  }
  if (/401|403|jwt|unauthor/i.test(msg)) return new Error('Not allowed to upload: sign in again and retry.')
  return new Error(msg.split('\n')[0] || 'Upload failed')
}
