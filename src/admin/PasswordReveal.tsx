import { useState } from 'react'
import { Icon } from '../components/Icon'

/**
 * Contraseña de un álbum en el admin: oculta (••••) con botones para
 * mostrarla y copiarla. Solo el admin puede leerla (ver album-password-reveal.sql).
 */
export function PasswordReveal({ password, ready = true, compact = false }: {
  password: string | null | undefined
  ready?: boolean            // false: falta ejecutar el SQL en Supabase
  compact?: boolean          // versión pequeña para la lista de álbumes
}) {
  const [show, setShow] = useState(false)
  const [copied, setCopied] = useState(false)

  if (!ready) {
    return <span className={`pw-reveal muted ${compact ? 'compact' : ''}`}>Run album-password-reveal.sql to see passwords</span>
  }
  if (!password) {
    return (
      <span className={`pw-reveal muted ${compact ? 'compact' : ''}`} title="This password was set before passwords were saved. Set it again in Edit to see it here.">
        <Icon name="lock" size={11}/> Not saved — set it again in Edit
      </span>
    )
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setShow(true) // sin portapapeles: al menos se muestra para copiarla a mano
    }
  }

  return (
    <span className={`pw-reveal ${compact ? 'compact' : ''}`}>
      <Icon name="lock" size={11}/>
      <code aria-label={show ? 'Album password' : 'Hidden album password'}>{show ? password : '•'.repeat(Math.min(password.length, 10))}</code>
      <button type="button" onClick={e => { e.stopPropagation(); setShow(s => !s) }} title={show ? 'Hide password' : 'Show password'} aria-label={show ? 'Hide password' : 'Show password'}>
        <Icon name="eye" size={13}/>
      </button>
      <button type="button" onClick={e => { e.stopPropagation(); copy() }} title="Copy password" aria-label="Copy password">
        {copied ? <Icon name="check" size={13}/> : 'Copy'}
      </button>
    </span>
  )
}
