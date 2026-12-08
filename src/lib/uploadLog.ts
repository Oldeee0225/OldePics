// Registro de la subida (la "terminal" bajo la lista de archivos del admin).

export type LogKind = 'info' | 'ok' | 'warn' | 'error'

export interface LogLine {
  id: number
  time: string            // 14:03:27
  kind: LogKind
  text: string
}

/** Estado en vivo del archivo que se está subiendo ahora */
export interface LiveStatus {
  index: number           // 1-based
  count: number
  name: string
  phase: 'reading' | 'resizing' | 'uploading' | 'saving'
  sent?: number           // bytes
  total?: number          // bytes
  speed?: number          // bytes/s
  eta?: number            // segundos
}

export interface UploadReporter {
  log: (text: string, kind?: LogKind) => void
  live: (status: LiveStatus | null) => void
}

const MB = 1024 * 1024

export function fmtBytes(b: number): string {
  if (b >= 1024 * MB) return `${(b / (1024 * MB)).toFixed(2)} GB`
  if (b >= MB) return `${(b / MB).toFixed(1)} MB`
  return `${Math.max(1, Math.round(b / 1024))} KB`
}

export const fmtSpeed = (bps: number) => `${(bps / MB).toFixed(bps >= 10 * MB ? 0 : 1)} MB/s`

export function fmtDuration(s: number): string {
  if (!Number.isFinite(s) || s < 0) return '—'
  if (s < 1) return '<1s'
  const m = Math.floor(s / 60)
  const r = Math.round(s % 60)
  return m ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`
}

export const clock = () => new Date().toLocaleTimeString('en-GB', { hour12: false })

/** Velocidad media de los últimos segundos (más estable que instante a instante). */
export class SpeedMeter {
  private samples: { t: number; b: number }[] = []
  constructor(private windowMs = 4000) {}
  push(bytes: number) {
    const t = performance.now()
    this.samples.push({ t, b: bytes })
    while (this.samples.length > 2 && t - this.samples[0].t > this.windowMs) this.samples.shift()
  }
  get bps(): number {
    if (this.samples.length < 2) return 0
    const a = this.samples[0], z = this.samples[this.samples.length - 1]
    const dt = (z.t - a.t) / 1000
    return dt > 0 ? (z.b - a.b) / dt : 0
  }
}
