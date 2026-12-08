import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clock, fmtBytes, fmtDuration, fmtSpeed, type LiveStatus, type LogKind, type LogLine, type UploadReporter } from '../lib/uploadLog'

const MAX_LINES = 400

/** Estado de la consola de subida + el "reporter" que se pasa a las funciones de subida. */
export function useUploadConsole() {
  const [lines, setLines] = useState<LogLine[]>([])
  const [live, setLive] = useState<LiveStatus | null>(null)
  const nextId = useRef(1)

  // El progreso llega muchas veces por segundo: se pinta como mucho ~5 veces/s
  const pending = useRef<LiveStatus | null | undefined>(undefined)
  const timer = useRef<number | null>(null)
  const flush = useCallback(() => {
    timer.current = null
    if (pending.current !== undefined) setLive(pending.current)
    pending.current = undefined
  }, [])

  const reporter: UploadReporter = useMemo(() => ({
    log: (text: string, kind: LogKind = 'info') =>
      setLines(prev => [...prev.slice(-(MAX_LINES - 1)), { id: nextId.current++, time: clock(), kind, text }]),
    live: (status: LiveStatus | null) => {
      pending.current = status
      if (status === null || status.phase !== 'uploading') return flush()   // cambios de fase: al momento
      if (timer.current === null) timer.current = window.setTimeout(flush, 200)
    },
  }), [flush])

  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current) }, [])

  const clear = useCallback(() => { setLines([]); setLive(null) }, [])

  // ---- Cancelar la subida ----
  const ctrl = useRef<AbortController | null>(null)
  const [cancelling, setCancelling] = useState(false)
  /** Llamar al empezar una subida: devuelve la señal que la corta. */
  const begin = useCallback(() => {
    ctrl.current = new AbortController()
    setCancelling(false)
    return ctrl.current.signal
  }, [])
  /** Llamar al terminar (bien, mal o cancelada). */
  const end = useCallback(() => { ctrl.current = null; setCancelling(false) }, [])
  const cancel = useCallback(() => {
    if (!ctrl.current || ctrl.current.signal.aborted) return
    if (!confirm('Cancel the upload?\n\nFiles already uploaded stay. The one in progress is discarded and the rest are not uploaded.')) return
    setCancelling(true)
    reporter.log('Cancelling… stopping the current file', 'warn')
    ctrl.current.abort()
  }, [reporter])

  return { lines, live, reporter, clear, begin, end, cancel, cancelling }
}

const PHASE: Record<LiveStatus['phase'], string> = {
  reading: 'reading video',
  resizing: 'resizing',
  uploading: 'uploading',
  saving: 'saving',
}

/** Consola estilo terminal con el registro de la subida y el estado en vivo. */
export function UploadConsole({ lines, live, onClear, busy, onCancel, cancelling }: {
  lines: LogLine[]; live: LiveStatus | null; onClear?: () => void; busy?: boolean
  onCancel?: () => void        // botón "Cancel upload" (solo mientras sube)
  cancelling?: boolean
}) {
  const body = useRef<HTMLDivElement>(null)
  // baja sola al final mientras llegan líneas
  useEffect(() => {
    const el = body.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length, live])

  const fraction = live?.total ? (live.sent ?? 0) / live.total : 0

  return (
    <div className="upload-console" role="log" aria-live="polite" aria-label="Upload log">
      <div className="console-bar">
        <span className="console-dots" aria-hidden="true"><i/><i/><i/></span>
        <span className="console-title">upload.log</span>
        <span className={`console-state ${busy ? 'on' : ''}`}>
          {cancelling ? '■ cancelling…' : busy ? '● uploading' : 'idle'}
        </span>
        {busy && onCancel && (
          <button type="button" className="console-cancel" onClick={onCancel} disabled={cancelling}>
            ■ Cancel upload
          </button>
        )}
        {onClear && !busy && lines.length > 0 && <button type="button" onClick={onClear}>clear</button>}
      </div>
      <div className="console-body" ref={body}>
        {lines.length === 0 && !live && (
          <div className="console-line idle">
            <span className="m">$ waiting for files — drop photos or videos above, then press Upload.<span className="cursor" aria-hidden="true">▍</span></span>
          </div>
        )}
        {lines.map(l => (
          <div key={l.id} className={`console-line ${l.kind}`}>
            <span className="t">{l.time}</span>
            <span className="m">{l.text}</span>
          </div>
        ))}
        {live && (
          <div className="console-live">
            <div>
              <span className="prompt">&gt;</span> [{live.index}/{live.count}] {live.name} <span className="phase">· {PHASE[live.phase]}</span>
            </div>
            {live.phase === 'uploading' && live.total ? (
              <div className="console-progress">
                <span className="console-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, fraction * 100)}%` }}/></span>
                <b>{Math.floor(fraction * 100)}%</b>
                <span>{fmtBytes(live.sent ?? 0)} / {fmtBytes(live.total)}</span>
                {live.speed ? <span>{fmtSpeed(live.speed)}</span> : null}
                {live.eta !== undefined && live.speed ? <span>ETA {fmtDuration(live.eta)}</span> : null}
              </div>
            ) : (
              <div className="console-progress"><span className="spinner" aria-hidden="true"/> working…</div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
