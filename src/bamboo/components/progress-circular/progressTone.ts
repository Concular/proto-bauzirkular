export type ProgressTone = 'error' | 'warning' | 'success' | 'info'

/** Tone model shared by Progress / Circular and Progress / Linear. */
export function progressTone(value: number, running: boolean): ProgressTone {
  if (running) return value >= 100 ? 'success' : 'info'
  if (value < 50) return 'error'
  if (value < 80) return 'warning'
  return 'success'
}
