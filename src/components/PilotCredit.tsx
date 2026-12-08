import { site } from '../data/site'
import { Icon } from './Icon'

/** Reconocimiento al piloto del dron (al final de la página Drone). */
export function PilotCredit() {
  const { pilot } = site
  return (
    <section className="pilot-credit section-pad" aria-labelledby="pilot-title">
      <div className="pilot-logo">
        <img src={pilot.logoSrc} alt={`${pilot.brand} logo — drone pilot`} loading="lazy" width={900} height={900}/>
      </div>
      <div className="pilot-copy">
        <span className="eyebrow">Behind the drone</span>
        <h2 id="pilot-title">Flown by <em>{pilot.brand}.</em></h2>
        <p className="lead">
          The aerial photos in this section are flown by {pilot.name}, an amateur drone pilot
          who is still learning — one flight at a time.
        </p>
        <p>
          Every shot from above is teamwork: his flying, my eye behind the frame. Follow his
          work and his first steps as a pilot on Instagram.
        </p>
        <a className="pilot-follow" href={pilot.instagram.url} target="_blank" rel="noopener noreferrer">
          <Icon name="instagram" size={20}/>
          <span>Follow <b>{pilot.instagram.handle}</b></span>
          <Icon name="arrow" size={16}/>
        </a>
      </div>
    </section>
  )
}
