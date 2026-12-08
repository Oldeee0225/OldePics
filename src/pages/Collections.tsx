import type { ReactNode } from 'react'
import type { AlbumKind, Go, OpenAlbum } from '../types'
import { listAlbums } from '../lib/api'
import { useQuery } from '../lib/useQuery'
import { publicUrl } from '../lib/supabase'
import { formatMonth, pad2 } from '../lib/format'
import { EmptyState } from '../components/EmptyState'
import { Footer } from '../components/Footer'
import { Icon } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { usePageMeta } from '../lib/meta'
import { PilotCredit } from '../components/PilotCredit'

interface SectionConfig {
  kind: AlbumKind
  metaTitle: string
  metaDescription: string
  eyebrow: string
  title: ReactNode
  intro: string
  emptyTitle: string
  emptyText: string
}

/** Textos de cada sección de álbumes. Cambia aquí lo que se ve en cada página. */
export const SECTIONS: Record<AlbumKind, SectionConfig> = {
  collection: {
    kind: 'collection',
    metaTitle: 'Collections',
    metaDescription: 'Photo albums by Oldemar Gonzalez, grouped by place, subject and a shared feeling.',
    eyebrow: 'Curated narratives',
    title: <>Collections & <em>albums</em></>,
    intro: 'Photographic stories grouped by place, subject, and a shared feeling.',
    emptyTitle: 'No albums yet.',
    emptyText: 'New albums will appear here as soon as they’re published.',
  },
  drone: {
    kind: 'drone',
    metaTitle: 'Drone',
    metaDescription: 'Aerial photography by Oldemar Gonzalez — places seen from above.',
    eyebrow: 'From above',
    title: <>Drone <em>photography</em></>,
    intro: 'Landscapes, coastlines and places seen from the sky.',
    emptyTitle: 'No drone albums yet.',
    emptyText: 'Aerial albums will appear here as soon as they’re published.',
  },
}

/** Página con la lista de álbumes de una sección (Collections o Drone). */
function AlbumIndex({ go, openAlbum, section, after }: {
  go: Go; openAlbum: OpenAlbum; section: SectionConfig
  after?: ReactNode            // contenido extra antes del footer (p. ej. el piloto en Drone)
}) {
  usePageMeta(section.metaTitle, section.metaDescription)
  const { data: albums = [], loading, error } = useQuery(`albums:${section.kind}`, () => listAlbums({ kind: section.kind }))

  return (
    <div className="dark-page">
      <PageHeader go={go} eyebrow={section.eyebrow} title={section.title}>
        <p>{section.intro}</p>
      </PageHeader>

      {albums.length === 0 ? (
        <div className="section-pad page-empty">
          <EmptyState loading={loading} error={error} title={section.emptyTitle} text={section.emptyText}/>
        </div>
      ) : (
        <div className="albums section-pad">
          {albums.map((a, i) => (
            <button className="album-card" onClick={() => openAlbum(a.slug)} key={a.id}>
              <div className="album-image">
                {a.cover_path && <img src={publicUrl(a.cover_path)} alt="" loading="lazy"/>}
                <span>{pad2(i + 1)}</span>
                <i><Icon name="arrow"/></i>
                {a.is_protected && <b className="lock-badge"><Icon name="lock" size={12}/> Private</b>}
              </div>
              <div className="album-info">
                <span>{formatMonth(a.shot_on ?? a.created_at.slice(0, 10), true)}</span>
                <h2>{a.title}</h2>
                {a.description && <p>{a.description}</p>}
                <small>{a.photo_count} photographs</small>
              </div>
            </button>
          ))}
        </div>
      )}
      {after}
      <Footer go={go}/>
    </div>
  )
}

export function Collections({ go, openAlbum }: { go: Go; openAlbum: OpenAlbum }) {
  return <AlbumIndex go={go} openAlbum={openAlbum} section={SECTIONS.collection}/>
}

export function Drone({ go, openAlbum }: { go: Go; openAlbum: OpenAlbum }) {
  return <AlbumIndex go={go} openAlbum={openAlbum} section={SECTIONS.drone} after={<PilotCredit/>}/>
}
