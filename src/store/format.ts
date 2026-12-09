// Formatting helpers.
import { t } from 'nsh/i18n'

/** Format as `m:ss`. */
export function formatTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** Total duration: e.g. 1 hr 5 min / 42 min. */
export function formatTotal(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60
    ? t('format.hoursMinutes', { h: Math.floor(minutes / 60), m: minutes % 60 })
    : t('format.minutes', { m: minutes })
}

/** Byte count -> 1.20 GB / 34.5 MB / 820 KB. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  }
  return `${Math.round(bytes / 1024)} KB`
}
