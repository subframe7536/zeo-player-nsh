/**
 * "Metadata" view: filter input, visible-columns dropdown (24 fields in 4 groups),
 * batch toolbar buttons, select/deselect all, pinned filename column,
 * resizable column headers, and right-hand single/batch edit panel.
 */

import { coverPlaceholder } from '../components/cover.js'
import { DEFAULT_VISIBLE_COLUMNS, METADATA_COLUMNS, formatBytes, formatTime } from '../data.js'
import { getLang, t } from '../i18n.js'
import { iconSvg } from '../icons.js'
import { emit, getTrack, showToast, state, updateTrackFields } from '../state.js'

function formatLyricsText(track) {
  if (typeof track.lyricsText === 'string') {
    return track.lyricsText
  }
  if (!track.lyrics || !track.lyrics.length) {
    return ''
  }
  return track.lyrics
    .map((l) => {
      const m = String(Math.floor(l.time / 60)).padStart(2, '0')
      const s = String(Math.floor(l.time % 60)).padStart(2, '0')
      return `[${m}:${s}.00] ${l.text}`
    })
    .join('\n')
}

function tagTypeFor(track) {
  if (track.codec === 'FLAC' || track.codec === 'Opus') {
    return 'VorbisComments'
  }
  if (track.codec === 'MP3') {
    return 'ID3v2.4'
  }
  if (track.codec === 'ALAC') {
    return 'MP4 Ilst'
  }
  if (track.codec === 'WAV') {
    return 'RIFF INFO'
  }
  return 'ID3v2.4'
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function cellText(track, key) {
  if (key === 'lyricsPreview') {
    return track.lyrics.length
      ? t('demo.meta.lyricsPreview', { count: track.lyrics.length, first: track.lyrics[0].text })
      : ''
  }
  if (key === 'rating') {
    const n = Number(track.rating || 0)
    return n > 0 ? '★'.repeat(n) : ''
  }
  return track[key] ?? ''
}

function getDisplayedTracks() {
  const q = state.metaFilter.trim().toLowerCase()
  let list = state.tracks.filter((t) => {
    if (!q) {
      return true
    }
    return (
      t.fileName.toLowerCase().includes(q) ||
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q) ||
      t.album.toLowerCase().includes(q) ||
      t.albumArtist.toLowerCase().includes(q) ||
      t.genre.toLowerCase().includes(q)
    )
  })

  if (state.metaSort) {
    const { key, asc } = state.metaSort
    const col = METADATA_COLUMNS.find((c) => c.key === key)
    const dir = asc ? 1 : -1
    list = [...list].sort((a, b) => {
      const va = cellText(a, key)
      const vb = cellText(b, key)
      if (col && col.numeric) {
        const na = Number.parseFloat(String(va).replace(/[^\d.-]/g, '')) || 0
        const nb = Number.parseFloat(String(vb).replace(/[^\d.-]/g, '')) || 0
        return (na - nb) * dir
      }
      return String(va).localeCompare(String(vb), getLang()) * dir
    })
  }
  return list
}

function renderColumnSelectorPopover() {
  if (!state.metaColSelectorOpen) {
    return ''
  }
  const groups = [
    'demo.meta.groupBasic',
    'demo.meta.groupCredits',
    'demo.meta.groupCoverLyrics',
    'demo.meta.groupReplayGain',
  ]
  const body = groups
    .map((groupKey) => {
      const cols = METADATA_COLUMNS.filter((c) => c.groupKey === groupKey)
      const rows = cols
        .map((c) => {
          const checked = state.metaVisibleCols.has(c.key)
          return `
            <button type="button" class="z-col-opt" data-meta-col-toggle="${c.key}">
              <span class="z-checkbox${checked ? ' is-checked' : ''}">${checked ? iconSvg('check', 11) : ''}</span>
              <span class="z-col-opt-label">${t(`demo.meta.col.${c.key}`)}</span>
            </button>
          `
        })
        .join('')
      return `<div class="z-col-group-title">${t(groupKey)}</div>${rows}`
    })
    .join('')

  return `
    <div class="z-col-popover" role="dialog" aria-label="${t('demo.meta.selectCols')}">
      <div class="z-col-popover-head">
        <span>${t('demo.meta.selectCols')}</span>
        <div class="z-col-popover-actions">
          <button type="button" class="z-ghost-xs" data-meta-cols-preset="all">${t('demo.meta.allCols')}</button>
          <button type="button" class="z-ghost-xs" data-meta-cols-preset="default">${t('demo.meta.defaultCols')}</button>
        </div>
      </div>
      <div class="z-col-popover-body">${body}</div>
    </div>
  `
}

function renderInspector(displayed) {
  const selIds = displayed.map((t) => t.id).filter((id) => state.metaSelected.has(id))
  if (selIds.length === 0) {
    return ''
  }

  if (selIds.length === 1) {
    const track = getTrack(selIds[0])
    if (!track) {
      return ''
    }
    const textRow = (key, label, val) => `
      <label class="z-field-row">
        <span class="z-field-label">${label}</span>
        <input type="text" class="z-input z-field-input" name="${key}" value="${escapeHtml(val)}" />
      </label>
    `
    const narrowRow = (key, label, val, width) => `
      <label class="z-field-row">
        <span class="z-field-label">${label}</span>
        <input type="text" class="z-input z-field-input z-input-narrow" style="width:${width}px" name="${key}" value="${escapeHtml(val)}" />
      </label>
    `
    const pairRow = (label, keyA, valA, keyB, valB) => `
      <div class="z-field-row">
        <span class="z-field-label">${label}</span>
        <div class="z-pair-inputs">
          <input type="text" class="z-input z-field-input z-input-pair" name="${keyA}" value="${escapeHtml(valA)}" aria-label="${t('demo.meta.pairNumAria', { label })}" />
          <span class="z-pair-slash">/</span>
          <input type="text" class="z-input z-field-input z-input-pair" name="${keyB}" value="${escapeHtml(valB)}" aria-label="${t('demo.meta.pairTotalAria', { label })}" />
        </div>
      </div>
    `

    const ratingVal = Number(track.rating || 0)
    const starsHtml = [1, 2, 3, 4, 5]
      .map(
        (n) => `
        <button type="button"
          class="z-star-btn${ratingVal >= n ? ' is-filled' : ''}"
          data-meta-star="${track.id}:${n}"
          aria-label="${t('demo.meta.rateStarAria', { n })}">${ratingVal >= n ? '★' : '☆'}</button>
      `,
      )
      .join('')

    const techItems = [
      [t('demo.meta.techQuality'), track.quality || track.codec],
      [t('demo.meta.techCodec'), track.codec],
      [t('demo.meta.techTagType'), tagTypeFor(track)],
      [
        t('demo.meta.techSampleRate'),
        track.sampleRate ? `${(track.sampleRate / 1000).toFixed(1)} kHz` : '—',
      ],
      [t('demo.meta.techBitDepth'), track.bitDepth ? `${track.bitDepth} bit` : '—'],
      [t('demo.meta.techBitRate'), track.bitRate ? `${track.bitRate} kbps` : '—'],
      [t('demo.meta.techChannels'), track.channels ? String(track.channels) : '—'],
      [t('demo.meta.techDuration'), formatTime(track.duration)],
      [t('demo.meta.techSize'), formatBytes(track.sizeBytes)],
      [t('demo.meta.techMtime'), '2025-11-18 14:22'],
      [t('demo.meta.techAdded'), '2025-11-20 09:15'],
      [t('demo.meta.techFolder'), `/Music/${track.album || t('demo.meta.localLibraryFallback')}`],
    ]
    const techRows = techItems
      .map(
        ([label, val]) => `
        <div class="z-tech-row">
          <span class="z-tech-lbl">${label}</span>
          <span class="z-tech-val" title="${escapeHtml(val)}">${escapeHtml(val)}</span>
          <button type="button" class="z-icon-btn z-icon-btn-xs z-tech-copy" data-meta-copy="${escapeHtml(val)}" title="${t('demo.meta.copyLabel', { label })}" aria-label="${t('demo.meta.copyLabel', { label })}">
            ${iconSvg('copy', 11)}
          </button>
        </div>
      `,
      )
      .join('')

    return `
      <aside class="z-meta-panel" aria-label="${t('demo.meta.singlePanelAria')}">
        <div class="z-meta-panel-head">
          <div class="z-meta-panel-head-left">
            ${track.isCue ? '<span class="z-badge z-badge-cue">CUE</span>' : ''}
            <div class="z-meta-panel-title" title="${escapeHtml(track.fileName)}">${escapeHtml(track.fileName)}</div>
            <button type="button" class="z-icon-btn z-icon-btn-xs" data-meta-tool="${t('demo.meta.toolInlineRename')}" title="${t('demo.meta.renameTitle')}" aria-label="${t('demo.meta.renameTitle')}">
              ${iconSvg('edit', 12)}
            </button>
          </div>
          <div class="z-meta-panel-actions">
            <button type="button" class="z-btn-primary-xs" data-meta-save-single="${track.id}">${t('demo.meta.save')}</button>
            <button type="button" class="z-icon-btn z-icon-btn-xs" data-meta-clear-sel aria-label="${t('demo.meta.closePanel')}">
              ${iconSvg('close', 13)}
            </button>
          </div>
        </div>
        <form class="z-meta-panel-body" data-meta-form="single" data-track-id="${track.id}">
          <div class="z-meta-section">
            <div class="z-meta-sec-title">${t('demo.meta.groupBasic')}</div>
            <div class="z-meta-fields">
              ${textRow('title', t('demo.meta.col.title'), track.title)}
              ${textRow('artist', t('demo.meta.col.artist'), track.artist)}
              ${textRow('album', t('demo.meta.col.album'), track.album)}
              ${textRow('albumArtist', t('demo.meta.col.albumArtist'), track.albumArtist)}
              ${textRow('genre', t('demo.meta.col.genre'), track.genre)}
              ${narrowRow('year', t('demo.meta.col.year'), track.year, 68)}
              ${pairRow(t('demo.meta.fieldTrack'), 'trackNumber', track.trackNumber, 'trackTotal', track.trackTotal)}
              ${pairRow(t('demo.meta.fieldDisc'), 'discNumber', track.discNumber, 'discsTotal', track.discsTotal)}
              <div class="z-field-row z-field-row-cover">
                <span class="z-field-label">${t('demo.meta.coverLabel')}</span>
                <div class="z-cover-edit-row">
                  ${coverPlaceholder({ size: 76, radius: 8 })}
                  <div class="z-cover-edit-btns">
                    <button type="button" class="z-outline-sm" data-meta-tool="${t('demo.meta.toolReplaceCover')}">${t('demo.meta.replaceCover')}</button>
                    <button type="button" class="z-outline-sm" data-meta-remove-cover="${track.id}">${t('demo.meta.removeCover')}</button>
                  </div>
                </div>
              </div>
              <label class="z-field-row z-field-row-top">
                <span class="z-field-label z-field-label-top">${t('demo.meta.col.lyricsPreview')}</span>
                <textarea class="z-textarea z-textarea-lyrics" name="lyricsText" rows="5">${escapeHtml(formatLyricsText(track))}</textarea>
              </label>
              <div class="z-field-row">
                <span class="z-field-label"></span>
                <button type="button" class="z-outline-sm" data-meta-tool="${t('demo.meta.toolImportLyrics')}">${t('demo.meta.importLyrics')}</button>
              </div>
              <label class="z-field-row z-field-row-top">
                <span class="z-field-label z-field-label-top">${t('demo.meta.col.comment')}</span>
                <textarea class="z-textarea z-textarea-comment" name="comment" rows="2">${escapeHtml(track.comment)}</textarea>
              </label>
            </div>
          </div>

          <div class="z-meta-section">
            <div class="z-meta-sec-title">${t('demo.meta.groupCredits')}</div>
            <div class="z-meta-fields">
              ${textRow('composer', t('demo.meta.col.composer'), track.composer)}
              ${textRow('conductor', t('demo.meta.col.conductor'), track.conductor)}
              ${textRow('lyricist', t('demo.meta.col.lyricist'), track.lyricist)}
              ${textRow('publisher', t('demo.meta.col.publisher'), track.publisher)}
              ${textRow('copyright', t('demo.meta.col.copyright'), track.copyright)}
              <div class="z-field-row">
                <span class="z-field-label">${t('demo.meta.col.rating')}</span>
                <div class="z-stars-row">${starsHtml}</div>
              </div>
            </div>
          </div>

          <div class="z-meta-section">
            <div class="z-meta-sec-title">${t('demo.meta.groupReplayGain')}</div>
            <div class="z-meta-fields">
              ${narrowRow('trackReplayGain', t('demo.meta.col.trackReplayGain'), track.trackReplayGain, 88)}
              ${narrowRow('trackReplayPeak', t('demo.meta.col.trackReplayPeak'), track.trackReplayPeak, 88)}
              ${narrowRow('albumReplayGain', t('demo.meta.col.albumReplayGain'), track.albumReplayGain, 88)}
              ${narrowRow('albumReplayPeak', t('demo.meta.col.albumReplayPeak'), track.albumReplayPeak, 88)}
            </div>
          </div>

          <div class="z-meta-section">
            <div class="z-meta-sec-title">${t('demo.meta.groupAudio')}</div>
            <div class="z-tech-grid">${techRows}</div>
          </div>
        </form>
      </aside>
    `
  }

  // Multi-select batch edit panel
  const selectedTracks = selIds.map((id) => getTrack(id)).filter(Boolean)
  const sharedVal = (key) => {
    const first = selectedTracks[0]?.[key] ?? ''
    return selectedTracks.every((t) => (t[key] ?? '') === first) ? first : ''
  }
  const sharedPlaceholder = (key) => {
    const first = selectedTracks[0]?.[key] ?? ''
    return selectedTracks.every((t) => (t[key] ?? '') === first)
      ? t('demo.meta.keepUnchanged')
      : t('demo.meta.multiValues')
  }

  const batchFields = [
    ['artist', t('demo.meta.col.artist')],
    ['album', t('demo.meta.col.album')],
    ['genre', t('demo.meta.col.genre')],
    ['year', t('demo.meta.col.year')],
    ['comment', t('demo.meta.col.comment')],
  ]
    .map(
      ([key, label]) => `
      <label class="z-field-row">
        <span class="z-field-label">${label}</span>
        <input type="text" class="z-input z-field-input" name="${key}" value="${escapeHtml(sharedVal(key))}" placeholder="${sharedPlaceholder(key)}" />
      </label>
    `,
    )
    .join('')

  return `
    <aside class="z-meta-panel" aria-label="${t('demo.meta.batchPanelAria')}">
      <div class="z-meta-panel-head">
        <div class="z-meta-panel-title">${t('demo.meta.batchTitle', { count: selIds.length })}</div>
        <div class="z-meta-panel-actions">
          <button type="button" class="z-btn-primary-xs" data-meta-save-batch>${t('demo.meta.apply')}</button>
          <button type="button" class="z-icon-btn z-icon-btn-xs" data-meta-clear-sel aria-label="${t('demo.meta.closePanel')}">
            ${iconSvg('close', 14)}
          </button>
        </div>
      </div>
      <form class="z-meta-panel-body" data-meta-form="batch">
        <p class="z-meta-batch-hint">${t('demo.meta.batchHint')}</p>
        <div class="z-meta-fields">${batchFields}</div>
      </form>
    </aside>
  `
}

export function renderMetadataView() {
  const displayed = getDisplayedTracks()
  const activeCols = METADATA_COLUMNS.filter((c) => state.metaVisibleCols.has(c.key))
  const hasSel = state.metaSelected.size > 0
  const allSelected = displayed.length > 0 && displayed.every((t) => state.metaSelected.has(t.id))
  const someSelected = !allSelected && displayed.some((t) => state.metaSelected.has(t.id))

  const headerCells = activeCols
    .map((c) => {
      const w = state.metaColWidths[c.key] || c.width
      const isSorted = state.metaSort && state.metaSort.key === c.key
      const arrow = isSorted ? iconSvg(state.metaSort.asc ? 'chevronUp' : 'chevronDown', 11) : ''
      return `
        <th class="z-mt-th${c.fixed ? ' is-fixed' : ''}${isSorted ? ' is-sorted' : ''}"
            style="width:${w}px;min-width:${w}px;max-width:${w}px;text-align:${c.align}"
            data-meta-sort="${c.key}">
          <div class="z-mt-th-inner z-align-${c.align}">
            <span>${t(`demo.meta.col.${c.key}`)}</span>
            ${arrow}
          </div>
          <span class="z-col-resizer" data-meta-resize="${c.key}" aria-hidden="true"></span>
        </th>
      `
    })
    .join('')

  const bodyRows = displayed
    .map((track) => {
      const sel = state.metaSelected.has(track.id)
      const cells = activeCols
        .map((c) => {
          const w = state.metaColWidths[c.key] || c.width
          const val = cellText(track, c.key)
          return `
            <td class="z-mt-td${c.fixed ? ' is-fixed' : ''}${c.numeric ? ' is-num' : ''}"
                style="width:${w}px;min-width:${w}px;max-width:${w}px;text-align:${c.align}"
                title="${escapeHtml(val)}">
              ${escapeHtml(val)}
            </td>
          `
        })
        .join('')
      return `<tr class="z-mt-tr${sel ? ' is-selected' : ''}" data-meta-row="${track.id}">${cells}</tr>`
    })
    .join('')

  return `
    <div class="z-page z-meta-page">
      <div class="z-page-header">
        <div class="z-page-header-left">
          <h3 class="z-page-title">${t('demo.meta.title')}</h3>
          <p class="z-page-subtitle">${t('demo.meta.subtitle', { total: state.tracks.length, sel: state.metaSelected.size })}</p>
        </div>
      </div>

      <div class="z-meta-toolbar">
        <div class="z-meta-filter-wrap">
          <span class="z-meta-filter-icon">${iconSvg('search', 14)}</span>
          <input type="text"
            class="z-input z-meta-filter-input"
            value="${escapeHtml(state.metaFilter)}"
            placeholder="${t('demo.meta.filterPlaceholder')}"
            aria-label="${t('demo.meta.filterAria')}" />
        </div>

        <div class="z-col-selector-wrap">
          <button type="button"
            class="z-outline-btn${state.metaColSelectorOpen ? ' is-open' : ''}"
            data-meta-action="toggle-cols">
            ${iconSvg('columns', 14)}
            <span>${t('demo.meta.columnsBtn', { shown: state.metaVisibleCols.size, total: METADATA_COLUMNS.length })}</span>
            ${iconSvg('chevronDown', 12)}
          </button>
          ${renderColumnSelectorPopover()}
        </div>

        <button type="button" class="z-outline-icon-btn" ${hasSel ? '' : 'disabled'} data-meta-tool="${t('demo.meta.toolMatch')}" title="${t('demo.meta.toolMatch')}" aria-label="${t('demo.meta.toolMatch')}">
          ${iconSvg('smart', 14)}
        </button>
        <button type="button" class="z-outline-icon-btn" ${hasSel ? '' : 'disabled'} data-meta-tool="${t('demo.meta.toolEncoding')}" title="${t('demo.meta.toolEncoding')}" aria-label="${t('demo.meta.toolEncoding')}">
          ${iconSvg('spellCheck', 14)}
        </button>
        <button type="button" class="z-outline-icon-btn" ${hasSel ? '' : 'disabled'} data-meta-tool="${t('demo.meta.toolRename')}" title="${t('demo.meta.toolRename')}" aria-label="${t('demo.meta.toolRename')}">
          ${iconSvg('fileRename', 14)}
        </button>
        <button type="button" class="z-outline-icon-btn" ${hasSel ? '' : 'disabled'} data-meta-tool="${t('demo.meta.toolConvert')}" title="${t('demo.meta.toolConvert')}" aria-label="${t('demo.meta.toolConvert')}">
          ${iconSvg('convert', 14)}
        </button>
        <button type="button" class="z-outline-icon-btn" data-meta-tool="${t('demo.meta.toolHistory')}" title="${t('demo.meta.toolHistory')}" aria-label="${t('demo.meta.toolHistory')}">
          ${iconSvg('history', 14)}
        </button>

        <div class="z-spacer"></div>

        <button type="button" class="z-select-all-btn" data-meta-action="toggle-all">
          <span class="z-checkbox${allSelected ? ' is-checked' : someSelected ? ' is-indeterminate' : ''}">
            ${allSelected ? iconSvg('check', 11) : someSelected ? iconSvg('minus', 11) : ''}
          </span>
          <span>${t('demo.meta.selectAll')}</span>
        </button>

        ${
          hasSel
            ? `<button type="button" class="z-ghost-xs" data-meta-clear-sel>${iconSvg('close', 12)}<span>${t('demo.meta.deselectAll')}</span></button>`
            : ''
        }
      </div>

      <div class="z-meta-split">
        <div class="z-meta-table-card">
          <div class="z-meta-table-scroll">
            <table class="z-meta-table">
              <thead><tr>${headerCells}</tr></thead>
              <tbody>${bodyRows}</tbody>
            </table>
          </div>
          <div class="z-resize-guide" hidden></div>
        </div>
        ${renderInspector(displayed)}
      </div>
    </div>
  `
}

export function bindMetadataEvents(container) {
  container.addEventListener('input', (e) => {
    if (e.target.classList.contains('z-meta-filter-input')) {
      const pos = e.target.selectionStart
      state.metaFilter = e.target.value
      emit('meta-filter')
      requestAnimationFrame(() => {
        const input = container.querySelector('.z-meta-filter-input')
        if (input) {
          input.focus()
          if (typeof pos === 'number') {
            input.setSelectionRange(pos, pos)
          }
        }
      })
    }
  })

  // "Columns" popover: close when clicking anywhere outside the popover and trigger.
  // Use `click` rather than `pointerdown` so rebuilding the DOM before row click
  // doesn't swallow row selection; even if an inner click detaches `target`,
  // its ancestor chain stays intact so `closest` still matches.
  document.addEventListener('click', (e) => {
    if (!state.metaColSelectorOpen || e.target.closest('.z-col-selector-wrap')) {
      return
    }
    state.metaColSelectorOpen = false
    emit('meta-cols')
  })

  container.addEventListener('click', (e) => {
    if (e.target.closest('[data-meta-resize]')) {
      return
    }

    const colToggle = e.target.closest('[data-meta-col-toggle]')
    if (colToggle) {
      const key = colToggle.dataset.metaColToggle
      if (state.metaVisibleCols.has(key)) {
        if (state.metaVisibleCols.size > 1) {
          state.metaVisibleCols.delete(key)
        }
      } else {
        state.metaVisibleCols.add(key)
      }
      emit('meta-cols')
      return
    }

    const preset = e.target.closest('[data-meta-cols-preset]')
    if (preset) {
      if (preset.dataset.metaColsPreset === 'all') {
        state.metaVisibleCols = new Set(METADATA_COLUMNS.map((c) => c.key))
      } else {
        state.metaVisibleCols = new Set(DEFAULT_VISIBLE_COLUMNS)
      }
      emit('meta-cols')
      return
    }

    const actionBtn = e.target.closest('[data-meta-action]')
    if (actionBtn) {
      const act = actionBtn.dataset.metaAction
      if (act === 'toggle-cols') {
        state.metaColSelectorOpen = !state.metaColSelectorOpen
        emit('meta-cols')
      } else if (act === 'toggle-all') {
        const displayed = getDisplayedTracks()
        const all = displayed.length > 0 && displayed.every((t) => state.metaSelected.has(t.id))
        if (all) {
          displayed.forEach((t) => state.metaSelected.delete(t.id))
        } else {
          displayed.forEach((t) => state.metaSelected.add(t.id))
          if (displayed[0]) {
            state.metaAnchor = displayed[0].id
          }
        }
        emit('meta-sel')
      }
      return
    }

    if (e.target.closest('[data-meta-clear-sel]')) {
      state.metaSelected.clear()
      state.metaAnchor = null
      emit('meta-sel')
      return
    }

    const starBtn = e.target.closest('[data-meta-star]')
    if (starBtn) {
      const [id, numStr] = starBtn.dataset.metaStar.split(':')
      const track = getTrack(id)
      if (track) {
        const next = String(track.rating || '') === numStr ? '' : numStr
        updateTrackFields([id], { rating: next })
      }
      return
    }

    const rmCover = e.target.closest('[data-meta-remove-cover]')
    if (rmCover) {
      updateTrackFields([rmCover.dataset.metaRemoveCover], { pictures: t('demo.meta.noPictures') })
      showToast(t('demo.meta.toastRemovedCover'))
      return
    }

    const copyBtn = e.target.closest('[data-meta-copy]')
    if (copyBtn) {
      const val = copyBtn.dataset.metaCopy || ''
      if (navigator.clipboard && val) {
        navigator.clipboard.writeText(val).catch(() => {})
      }
      showToast(t('demo.meta.toastCopied', { val }))
      return
    }

    const toolBtn = e.target.closest('[data-meta-tool]')
    if (toolBtn) {
      const label = toolBtn.dataset.metaTool
      showToast(t('demo.meta.toastTool', { label }))
      return
    }

    const saveSingle = e.target.closest('[data-meta-save-single]')
    if (saveSingle) {
      const form = container.querySelector('[data-meta-form="single"]')
      if (!form) {
        return
      }
      const fd = new FormData(form)
      const patch = {}
      for (const [k, v] of fd.entries()) {
        patch[k] = String(v).trim()
      }
      updateTrackFields([saveSingle.dataset.metaSaveSingle], patch)
      showToast(t('demo.meta.toastSaved'))
      return
    }

    if (e.target.closest('[data-meta-save-batch]')) {
      const form = container.querySelector('[data-meta-form="batch"]')
      if (!form) {
        return
      }
      const fd = new FormData(form)
      const patch = {}
      for (const [k, v] of fd.entries()) {
        const val = String(v).trim()
        if (val) {
          patch[k] = val
        }
      }
      if (Object.keys(patch).length === 0) {
        showToast(t('demo.meta.toastBatchEmpty'))
        return
      }
      updateTrackFields([...state.metaSelected], patch)
      showToast(t('demo.meta.toastBatchApplied', { count: state.metaSelected.size }))
      return
    }

    const sortTh = e.target.closest('[data-meta-sort]')
    if (sortTh) {
      const key = sortTh.dataset.metaSort
      const cur = state.metaSort
      if (cur && cur.key === key && cur.asc) {
        state.metaSort = { key, asc: false }
      } else if (cur && cur.key === key) {
        state.metaSort = null
      } else {
        state.metaSort = { key, asc: true }
      }
      emit('meta-sort')
      return
    }

    const row = e.target.closest('[data-meta-row]')
    if (row) {
      const id = row.dataset.metaRow
      const displayed = getDisplayedTracks()
      if (e.shiftKey && state.metaAnchor) {
        const idxA = displayed.findIndex((t) => t.id === state.metaAnchor)
        const idxB = displayed.findIndex((t) => t.id === id)
        if (idxA !== -1 && idxB !== -1) {
          const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA]
          if (!e.metaKey && !e.ctrlKey) {
            state.metaSelected.clear()
          }
          for (let i = lo; i <= hi; i++) {
            state.metaSelected.add(displayed[i].id)
          }
        }
      } else if (e.metaKey || e.ctrlKey) {
        if (state.metaSelected.has(id)) {
          state.metaSelected.delete(id)
        } else {
          state.metaSelected.add(id)
        }
        state.metaAnchor = id
      } else {
        state.metaSelected.clear()
        state.metaSelected.add(id)
        state.metaAnchor = id
      }
      state.metaColSelectorOpen = false
      emit('meta-sel')
    }
  })

  // App-side column width drag (header handle + guide line, committed on mouse-up)
  container.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('[data-meta-resize]')
    if (!handle) {
      return
    }
    e.preventDefault()
    e.stopPropagation()

    const key = handle.dataset.metaResize
    const card = container.querySelector('.z-meta-table-card')
    const guide = card?.querySelector('.z-resize-guide')
    const startX = e.clientX
    const startW = state.metaColWidths[key] || 120
    let nextW = startW

    const cardRect = card.getBoundingClientRect()
    if (guide) {
      guide.hidden = false
      guide.style.left = `${e.clientX - cardRect.left}px`
    }

    const onMove = (ev) => {
      const dx = ev.clientX - startX
      nextW = Math.max(60, Math.min(360, Math.round(startW + dx)))
      if (guide) {
        guide.style.left = `${Math.max(40, Math.min(cardRect.width - 4, ev.clientX - cardRect.left))}px`
      }
    }

    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      if (guide) {
        guide.hidden = true
      }
      state.metaColWidths[key] = nextW
      emit('meta-cols')
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  })
}
