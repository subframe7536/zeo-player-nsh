// Formatting helpers.
import { t } from 'nsh/i18n'
import type { TechJs } from 'zeo-native'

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

/** Local date and time as `YYYY-MM-DD HH:MM` (matches the Rust formatter it replaced). */
export function formatDateTime(seconds: number): string {
  const d = new Date((Number.isFinite(seconds) ? Math.max(0, seconds) : 0) * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Audio property rows for the metadata panel (localized as `meta.tech.*`). */
export function techRows(tech: TechJs | null | undefined): Array<{ key: string; value: string }> {
  if (!tech) {
    return []
  }
  const quality =
    tech.quality === 'Lossless' && ((tech.bitDepth ?? 0) > 16 || (tech.sampleRate ?? 0) > 48_000)
      ? 'Hi-Res'
      : tech.quality === 'Lossless'
        ? 'SQ'
        : tech.quality === 'Lossy' && (tech.bitRate ?? 0) >= 320
          ? 'HQ'
          : (tech.codec ?? tech.quality ?? '')
  const khz = tech.sampleRate ? `${(tech.sampleRate / 1000).toFixed(1)} kHz` : ''
  const rows = [
    { key: 'quality', value: quality },
    { key: 'codec', value: tech.codec ?? '' },
    { key: 'sampleRate', value: khz },
    { key: 'bitDepth', value: tech.bitDepth ? `${tech.bitDepth} bit` : '' },
    { key: 'bitrate', value: tech.bitRate ? `${tech.bitRate} kbps` : '' },
    { key: 'channels', value: tech.channels ? String(tech.channels) : '' },
    { key: 'duration', value: formatTime(tech.duration) },
    { key: 'size', value: `${(tech.size / 1_048_576).toFixed(1)} MB` },
    { key: 'modified', value: tech.modified > 0 ? formatDateTime(tech.modified) : '' },
  ]
  return rows.filter((row) => row.value !== '')
}

/** Technical summary for the Edit Info dialog: `FLAC · 44.1 kHz · 16 bit · 3:45 · 29.2 MB`. */
export function techSummary(tech: TechJs | null | undefined): string {
  if (!tech) {
    return ''
  }
  return [
    tech.codec ?? '',
    tech.sampleRate ? `${(tech.sampleRate / 1000).toFixed(1)} kHz` : '',
    tech.bitDepth ? `${tech.bitDepth} bit` : '',
    tech.duration > 0 ? formatTime(tech.duration) : '',
    `${(tech.size / 1_048_576).toFixed(1)} MB`,
  ]
    .filter((part) => part !== '')
    .join(' · ')
}
