import type { Dedication } from '../types'

/** Dedicatoria al principio de un álbum (la escribe el admin). */
export function DedicationSection({ dedication }: { dedication: Dedication }) {
  // Respeta los saltos de línea del texto: un párrafo por bloque
  const paragraphs = dedication.message.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
  return (
    <section className="dedication section-pad" aria-label="Dedication">
      <div className="dedication-inner">
        <span className="eyebrow">Dedication</span>
        {dedication.title && <h2>{dedication.title}</h2>}
        <div className="dedication-message">
          {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        </div>
        {dedication.signature && <p className="dedication-signature">{dedication.signature}</p>}
      </div>
    </section>
  )
}
