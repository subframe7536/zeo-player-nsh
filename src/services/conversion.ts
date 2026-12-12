import { signal, cleanup } from 'nsh'
import { MetaTools } from 'zeo-core'

import { scan } from '../stores/library'

export interface ConvertOpts {
  format: string
  bitrateKbps: number
  bitDepth: string
  toFolder: boolean
  folder: string
  overwrite: boolean
  copyTags: boolean
}

export function createConversion() {
  const convertOpts = signal<ConvertOpts>({
    format: 'Flac',
    bitrateKbps: MetaTools.convertFormats().find((f) => f.id === 'Flac')?.defaultBitrate ?? 320,
    bitDepth: 'Source',
    toFolder: false,
    folder: '',
    overwrite: false,
    copyTags: true,
  })

  const convertStatus = signal(MetaTools.convertStatus())
  let timer: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(timer))
  function pollConvert(): void {
    if (timer !== undefined) {
      return
    }
    const tick = () => {
      const st = MetaTools.convertStatus()
      convertStatus.set(st)
      // Written into a library folder: trigger a scan so new files enter the library.
      if (st.rescan) {
        scan()
      }
      if (st.running) {
        timer = setTimeout(tick, 200)
      } else {
        timer = undefined
      }
    }
    tick()
  }

  return { convertOpts, convertStatus, pollConvert }
}
