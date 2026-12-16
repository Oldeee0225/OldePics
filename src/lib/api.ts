import { BUCKET, supabase } from './supabase'
import type { Album, AlbumKind, Dedication, GalleryPhoto, Photo } from '../types'
import { isVideoPath } from './media'
import { uploadResumable } from './resumable'

// ---------------------------------------------------------------------
//  Lectura (web pública y admin)
// ---------------------------------------------------------------------

type AlbumRow = Album & { first?: { path: string; thumb_path: string }[] }
/**
 * Rutas de portada para una foto o video del álbum. Un video no se puede
 * mostrar como imagen: su portada es el fotograma guardado como miniatura.
 */
export const coverFor = (p: { path: string; thumb_path: string }) => ({
  cover_path: isVideoPath(p.path) ? p.thumb_path : p.path,
  cover_thumb_path: p.thumb_path,
})

// Si el álbum no tiene portada, usa su primera foto (solo visible si no tiene contraseña)
const withCover = (row: AlbumRow): Album => {
  const { first, ...album } = row
  const fallback = first?.[0] ? coverFor(first[0]) : null
  return {
    ...album,
    cover_path: album.cover_path ?? fallback?.cover_path ?? null,
    cover_thumb_path: album.cover_thumb_path ?? fallback?.cover_thumb_path ?? null,
  }
}

/** Sección de un álbum ('collection' si la columna aún no existe en Supabase). */
export const albumKind = (a: Pick<Album, 'kind'>): AlbumKind => a.kind ?? 'collection'

export const DRONE_NOT_SET_UP =
  'The Drone section is not set up in Supabase yet: run supabase/drone.sql in the SQL Editor, then try again.'
// columna 'kind' inexistente (falta ejecutar supabase/drone.sql)
const isMissingKind = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === 'PGRST204' || e.code === '42703') && /kind/.test(e.message ?? '')

/** Álbumes de una sección (o de todas si no se indica). Por defecto solo los publicados. */
export async function listAlbums({ includeDrafts = false, kind }: { includeDrafts?: boolean; kind?: AlbumKind } = {}): Promise<Album[]> {
  const all = await listAllAlbums(includeDrafts)
  return kind ? all.filter(a => albumKind(a) === kind) : all
}

async function listAllAlbums(includeDrafts: boolean): Promise<Album[]> {
  if (!supabase) return []
  let q = supabase
    .from('albums')
    .select('*, first:photos(path, thumb_path)')
    .order('sort_order', { referencedTable: 'first', ascending: true })
    .limit(1, { referencedTable: 'first' })
    .order('sort_order', { ascending: true })
    .order('shot_on', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
  if (!includeDrafts) q = q.eq('is_published', true)
  const { data, error } = await q
  if (error) throw error
  return (data as AlbumRow[]).map(withCover)
}

export class WrongPasswordError extends Error {
  constructor() { super('Wrong password') }
}

/**
 * Un álbum por su slug, con sus fotos en orden.
 * - Álbum sin contraseña, o admin con sesión: devuelve las fotos.
 * - Álbum con contraseña y visitante: `photos` es null hasta que se da la contraseña
 *   correcta (la comprueba la base de datos; si falla lanza WrongPasswordError).
 */
export async function getAlbum(slug: string, password?: string): Promise<{ album: Album; photos: Photo[] | null } | null> {
  if (!supabase) return null
  const { data: album, error } = await supabase.from('albums').select('*').eq('slug', slug).maybeSingle<Album>()
  if (error) throw error
  if (!album) return null

  const { data: { session } } = await supabase.auth.getSession()
  let photos: Photo[] | null

  if (album.is_protected && !session) {
    if (!password) {
      photos = null
    } else {
      const res = await supabase.rpc('get_album_photos', { p_slug: slug, p_password: password })
      if (res.error) {
        if (res.error.message.includes('invalid_password')) throw new WrongPasswordError()
        throw res.error
      }
      photos = res.data as Photo[]
    }
  } else {
    const res = await supabase.from('photos').select('*').eq('album_id', album.id).order('sort_order')
    if (res.error) throw res.error
    photos = res.data as Photo[]
  }

  const meta = { title: album.title, slug: album.slug, location: album.location, shot_on: album.shot_on }
  return {
    album: {
      ...album,
      cover_path: album.cover_path ?? (photos?.[0] ? coverFor(photos[0]).cover_path : null),
      cover_thumb_path: album.cover_thumb_path ?? photos?.[0]?.thumb_path ?? null,
    },
    photos: photos?.map(p => ({ ...p, album: meta })) ?? null,
  }
}

/**
 * Admin: contraseñas legibles de los álbumes protegidos (album_id → contraseña).
 * `null` = el álbum tiene contraseña pero se puso antes de guardar copia legible.
 * `ready: false` = falta ejecutar supabase/album-password-reveal.sql.
 */
export async function getAlbumPasswords(): Promise<{ ready: boolean; byAlbum: Record<string, string | null> }> {
  if (!supabase) return { ready: false, byAlbum: {} }
  const { data, error } = await supabase.from('album_secrets').select('album_id, password_plain')
  if (error) {
    // 42501: sin permiso (SQL sin ejecutar) · 42703/PGRST204: columna inexistente
    if (['42501', '42703', 'PGRST204'].includes(error.code ?? '')) return { ready: false, byAlbum: {} }
    throw error
  }
  const byAlbum: Record<string, string | null> = {}
  for (const row of data as { album_id: string; password_plain: string | null }[]) byAlbum[row.album_id] = row.password_plain
  return { ready: true, byAlbum }
}

/** Admin: poner, cambiar o quitar (cadena vacía) la contraseña de un álbum. */
export async function setAlbumPassword(albumId: string, password: string) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.rpc('set_album_password', { p_album_id: albumId, p_password: password })
  if (error) throw error
}

/** Todas las fotos de álbumes publicados (galería y búsqueda), más recientes primero. */
export async function listPhotos(): Promise<Photo[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('photos')
    .select('*, album:albums!inner(title, slug, location, shot_on, is_published, is_protected)')
    .eq('album.is_published', true)
    // Nunca fotos de álbumes con contraseña, aunque quien mire sea el admin
    // (con sesión iniciada la base de datos le deja leerlas todas).
    .eq('album.is_protected', false)
    .order('created_at', { ascending: false })
    .order('sort_order', { ascending: true })
  if (error) throw error
  return data as Photo[]
}

// ---------------------------------------------------------------------
//  Escritura (solo admin autenticado; lo garantiza RLS en Supabase)
// ---------------------------------------------------------------------

export function slugify(text: string): string {
  return text
    .normalize('NFD').replace(/[̀-ͯ]/g, '')   // quita acentos
    .toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'album'
}

export interface NewAlbum {
  title: string
  description?: string
  location?: string
  shot_on?: string
  is_published: boolean
  kind?: AlbumKind
}

export async function createAlbum(input: NewAlbum): Promise<Album> {
  if (!supabase) throw new Error('Supabase is not configured')
  // slug único: si ya existe, añade un sufijo corto
  let slug = slugify(input.title)
  const { data: existing } = await supabase.from('albums').select('slug').eq('slug', slug).maybeSingle()
  if (existing) slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`

  const { data, error } = await supabase
    .from('albums')
    .insert({
      slug,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      location: input.location?.trim() || null,
      shot_on: input.shot_on || null,
      is_published: input.is_published,
      // solo se envía para Drone: así Collections funciona aunque falte la columna
      ...(input.kind === 'drone' && { kind: 'drone' }),
    })
    .select()
    .single()
  if (error) throw isMissingKind(error) ? new Error(DRONE_NOT_SET_UP) : error
  return { ...(data as Omit<Album, 'photo_count'>), photo_count: 0 }
}

export async function updateAlbum(id: string, patch: Partial<Omit<Album, 'id' | 'photo_count'>>) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.from('albums').update(patch).eq('id', id)
  if (error) throw isMissingKind(error) ? new Error(DRONE_NOT_SET_UP) : error
}

/**
 * Sube un video (.mp4 / .mov) y su fotograma de portada, y crea su fila.
 * Se guarda siempre como .mp4 (video/mp4): los .mov H.264 son el mismo formato
 * por dentro y así Chrome y Android también los reproducen.
 */
export async function uploadVideo(
  albumId: string,
  video: { file: Blob; poster: Blob; width: number; height: number },
  sortOrder: number,
  onProgress?: (sent: number, total: number) => void,
  onEvent?: (text: string, kind: 'info' | 'warn') => void,
  signal?: AbortSignal,
): Promise<Photo> {
  if (!supabase) throw new Error('Supabase is not configured')
  const name = crypto.randomUUID()
  const path = `albums/${albumId}/${name}.mp4`
  const thumbPath = `albums/${albumId}/${name}-thumb.jpg`

  // El video va por subida "resumable" (por partes, con progreso y reintentos)
  await uploadResumable(path, video.file, 'video/mp4', onProgress, onEvent, signal)
  const up2 = await supabase.storage.from(BUCKET).upload(thumbPath, video.poster, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false })
  if (up2.error) {
    await supabase.storage.from(BUCKET).remove([path])
    throw up2.error
  }

  const { data, error } = await supabase
    .from('photos')
    .insert({ album_id: albumId, path, thumb_path: thumbPath, width: video.width, height: video.height, sort_order: sortOrder })
    .select()
    .single()
  if (error) {
    await supabase.storage.from(BUCKET).remove([path, thumbPath])
    throw error
  }
  return data as Photo
}

/** Sube las dos versiones de una foto a Storage y crea su fila. */
export async function uploadPhoto(
  albumId: string,
  files: { full: Blob; thumb: Blob; width: number; height: number },
  sortOrder: number,
): Promise<Photo> {
  if (!supabase) throw new Error('Supabase is not configured')
  const name = crypto.randomUUID()
  const path = `albums/${albumId}/${name}.jpg`
  const thumbPath = `albums/${albumId}/${name}-thumb.jpg`
  const opts = { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false }

  const up1 = await supabase.storage.from(BUCKET).upload(path, files.full, opts)
  if (up1.error) throw up1.error
  const up2 = await supabase.storage.from(BUCKET).upload(thumbPath, files.thumb, opts)
  if (up2.error) {
    await supabase.storage.from(BUCKET).remove([path])
    throw up2.error
  }

  const { data, error } = await supabase
    .from('photos')
    .insert({ album_id: albumId, path, thumb_path: thumbPath, width: files.width, height: files.height, sort_order: sortOrder })
    .select()
    .single()
  if (error) {
    // sin fila no sirven los archivos: se borran para no dejar basura en Storage
    await supabase.storage.from(BUCKET).remove([path, thumbPath])
    throw error
  }
  return data as Photo
}

/** Borra una foto (archivos + fila). */
export async function deletePhoto(photo: Pick<Photo, 'id' | 'path' | 'thumb_path'>) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error: e1 } = await supabase.storage.from(BUCKET).remove([photo.path, photo.thumb_path])
  if (e1) throw e1
  const { error } = await supabase.from('photos').delete().eq('id', photo.id)
  if (error) throw error
}

// ---------------------------------------------------------------------
//  Gallery: fotos sueltas y públicas (tabla gallery_photos)
// ---------------------------------------------------------------------

// La tabla aún no existe (falta ejecutar supabase/gallery.sql en Supabase)
const isMissingTable = (e: { code?: string } | null) => e?.code === 'PGRST205' || e?.code === '42P01'
export const GALLERY_NOT_SET_UP =
  'The gallery is not set up in Supabase yet: run supabase/gallery.sql in the SQL Editor, then try again.'

/** ¿Existe la tabla de la Gallery? (para avisar en el admin) */
export async function galleryIsSetUp(): Promise<boolean> {
  if (!supabase) return false
  const { error } = await supabase.from('gallery_photos').select('id', { head: true, count: 'exact' }).limit(1)
  return !isMissingTable(error)
}

/** Fotos de la Gallery subidas desde el admin, más recientes primero. */
export async function listGalleryPhotos(): Promise<GalleryPhoto[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('gallery_photos')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) {
    if (isMissingTable(error)) return [] // web pública: simplemente sin estas fotos
    throw error
  }
  return data as GalleryPhoto[]
}

/** Convierte una foto de la Gallery al formato que usan las tarjetas y el visor. */
export const galleryToPhoto = (g: GalleryPhoto, i: number): Photo => ({
  id: `g-${g.id}`,
  album_id: 'gallery',
  path: g.path,
  thumb_path: g.thumb_path,
  title: g.title,
  width: g.width,
  height: g.height,
  sort_order: i,
  created_at: g.created_at,
  album: { title: g.category || 'Gallery', slug: 'gallery', location: null, shot_on: null },
})

/** Sube las dos versiones de una foto a gallery/ y crea su fila. */
export async function uploadGalleryPhoto(
  files: { full: Blob; thumb: Blob; width: number; height: number },
  meta: { title?: string | null; category?: string | null },
): Promise<GalleryPhoto> {
  if (!supabase) throw new Error('Supabase is not configured')
  const name = crypto.randomUUID()
  const path = `gallery/${name}.jpg`
  const thumbPath = `gallery/${name}-thumb.jpg`
  const opts = { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false }

  const up1 = await supabase.storage.from(BUCKET).upload(path, files.full, opts)
  if (up1.error) throw up1.error
  const up2 = await supabase.storage.from(BUCKET).upload(thumbPath, files.thumb, opts)
  if (up2.error) {
    await supabase.storage.from(BUCKET).remove([path])
    throw up2.error
  }

  const { data, error } = await supabase
    .from('gallery_photos')
    .insert({
      path, thumb_path: thumbPath, width: files.width, height: files.height,
      title: meta.title?.trim() || null, category: meta.category?.trim() || null,
    })
    .select()
    .single()
  if (error) {
    // sin fila no sirven los archivos: se borran para no dejar basura en Storage
    await supabase.storage.from(BUCKET).remove([path, thumbPath])
    throw isMissingTable(error) ? new Error(GALLERY_NOT_SET_UP) : error
  }
  return data as GalleryPhoto
}

export async function updateGalleryPhoto(id: string, patch: { title?: string | null; category?: string | null }) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.from('gallery_photos').update(patch).eq('id', id)
  if (error) throw error
}

export async function deleteGalleryPhoto(photo: Pick<GalleryPhoto, 'id' | 'path' | 'thumb_path'>) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error: e1 } = await supabase.storage.from(BUCKET).remove([photo.path, photo.thumb_path])
  if (e1) throw e1
  const { error } = await supabase.from('gallery_photos').delete().eq('id', photo.id)
  if (error) throw error
}

// ---------------------------------------------------------------------
//  Dedicatoria del álbum (tabla album_dedications)
// ---------------------------------------------------------------------

export const DEDICATION_NOT_SET_UP =
  'Dedications are not set up in Supabase yet: run supabase/dedication.sql in the SQL Editor, then try again.'
// función o tabla inexistente (falta ejecutar supabase/dedication.sql)
const isMissingDedication = (e: { code?: string } | null) =>
  !!e && ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e.code ?? '')

/**
 * Dedicatoria de un álbum, o null si no tiene. La base de datos comprueba la
 * contraseña en los álbumes protegidos (el admin con sesión no la necesita).
 */
export async function getDedication(slug: string, password?: string): Promise<Dedication | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('get_album_dedication', { p_slug: slug, p_password: password ?? null })
  if (error) {
    if (isMissingDedication(error)) return null          // aún sin configurar: sin dedicatoria
    if (error.message.includes('invalid_password')) return null
    throw error
  }
  const row = (data as Dedication[] | null)?.[0]
  return row?.message ? row : null
}

/** Admin: guarda la dedicatoria (o la quita con null). */
export async function setDedication(albumId: string, d: Dedication | null) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = d
    ? await supabase.from('album_dedications').upsert({
        album_id: albumId,
        title: d.title?.trim() || null,
        message: d.message.trim(),
        signature: d.signature?.trim() || null,
        updated_at: new Date().toISOString(),
      })
    : await supabase.from('album_dedications').delete().eq('album_id', albumId)
  if (error) throw isMissingDedication(error) ? new Error(DEDICATION_NOT_SET_UP) : error
}

/** Texto legible de cualquier error (los de Supabase no siempre son `Error`). */
export function errorMessage(e: unknown, fallback = 'Something went wrong'): string {
  if (e instanceof Error && e.message) return e.message
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') {
    return (e as { message: string }).message
  }
  return fallback
}

/** Borra un álbum, sus fotos (cascade) y sus archivos en Storage. */
export async function deleteAlbum(id: string) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data: files } = await supabase.storage.from(BUCKET).list(`albums/${id}`, { limit: 1000 })
  if (files?.length) {
    const { error } = await supabase.storage.from(BUCKET).remove(files.map(f => `albums/${id}/${f.name}`))
    if (error) throw error
  }
  const { error } = await supabase.from('albums').delete().eq('id', id)
  if (error) throw error
}
