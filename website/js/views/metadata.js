/**
 * 「元数据」视图：参照 crates/ui-view-metadata/src/{lib,columns,table/table,panel/single,panel/batch}.rs。
 * 包含筛选框、显示列下拉（24 字段 4 分组）、批量工具栏按钮、全选/取消选择、
 * 固定文件名列与可拖宽列头的标签大表，以及右侧单选/批量编辑面板。
 */

import { DEFAULT_VISIBLE_COLUMNS, METADATA_COLUMNS, formatBytes, formatTime } from "../data.js";
import { iconSvg } from "../icons.js";
import { emit, getTrack, showToast, state, updateTrackFields } from "../state.js";
import { coverPlaceholder } from "../components/cover.js";

function formatLyricsText(track) {
  if (typeof track.lyricsText === "string") return track.lyricsText;
  if (!track.lyrics || !track.lyrics.length) return "";
  return track.lyrics
    .map((l) => {
      const m = String(Math.floor(l.time / 60)).padStart(2, "0");
      const s = String(Math.floor(l.time % 60)).padStart(2, "0");
      return `[${m}:${s}.00] ${l.text}`;
    })
    .join("\n");
}

function tagTypeFor(track) {
  if (track.codec === "FLAC" || track.codec === "Opus") return "VorbisComments";
  if (track.codec === "MP3") return "ID3v2.4";
  if (track.codec === "ALAC") return "MP4 Ilst";
  if (track.codec === "WAV") return "RIFF INFO";
  return "ID3v2.4";
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cellText(track, key) {
  if (key === "lyricsPreview") {
    return track.lyrics.length ? `${track.lyrics.length} 行 · ${track.lyrics[0].text}` : "";
  }
  if (key === "rating") {
    const n = Number(track.rating || 0);
    return n > 0 ? "★".repeat(n) : "";
  }
  return track[key] ?? "";
}

function getDisplayedTracks() {
  const q = state.metaFilter.trim().toLowerCase();
  let list = state.tracks.filter((t) => {
    if (!q) return true;
    return (
      t.fileName.toLowerCase().includes(q) ||
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q) ||
      t.album.toLowerCase().includes(q) ||
      t.albumArtist.toLowerCase().includes(q) ||
      t.genre.toLowerCase().includes(q)
    );
  });

  if (state.metaSort) {
    const { key, asc } = state.metaSort;
    const col = METADATA_COLUMNS.find((c) => c.key === key);
    const dir = asc ? 1 : -1;
    list = [...list].sort((a, b) => {
      const va = cellText(a, key);
      const vb = cellText(b, key);
      if (col && col.numeric) {
        const na = parseFloat(String(va).replace(/[^\d.-]/g, "")) || 0;
        const nb = parseFloat(String(vb).replace(/[^\d.-]/g, "")) || 0;
        return (na - nb) * dir;
      }
      return String(va).localeCompare(String(vb), "zh-CN") * dir;
    });
  }
  return list;
}

function renderColumnSelectorPopover() {
  if (!state.metaColSelectorOpen) return "";
  const groups = ["基本信息", "人员与版权", "封面与歌词", "ReplayGain"];
  const body = groups
    .map((group) => {
      const cols = METADATA_COLUMNS.filter((c) => c.group === group);
      const rows = cols
        .map((c) => {
          const checked = state.metaVisibleCols.has(c.key);
          return `
            <button type="button" class="z-col-opt" data-meta-col-toggle="${c.key}">
              <span class="z-checkbox${checked ? " is-checked" : ""}">${checked ? iconSvg("check", 11) : ""}</span>
              <span class="z-col-opt-label">${c.title}</span>
            </button>
          `;
        })
        .join("");
      return `<div class="z-col-group-title">${group}</div>${rows}`;
    })
    .join("");

  return `
    <div class="z-col-popover" role="dialog" aria-label="选择显示列">
      <div class="z-col-popover-head">
        <span>选择显示列</span>
        <div class="z-col-popover-actions">
          <button type="button" class="z-ghost-xs" data-meta-cols-preset="all">全选</button>
          <button type="button" class="z-ghost-xs" data-meta-cols-preset="default">默认</button>
        </div>
      </div>
      <div class="z-col-popover-body">${body}</div>
    </div>
  `;
}

function renderInspector(displayed) {
  const selIds = displayed.map((t) => t.id).filter((id) => state.metaSelected.has(id));
  if (selIds.length === 0) return "";

  if (selIds.length === 1) {
    const t = getTrack(selIds[0]);
    if (!t) return "";
    const textRow = (key, label, val) => `
      <label class="z-field-row">
        <span class="z-field-label">${label}</span>
        <input type="text" class="z-input z-field-input" name="${key}" value="${escapeHtml(val)}" />
      </label>
    `;
    const narrowRow = (key, label, val, width) => `
      <label class="z-field-row">
        <span class="z-field-label">${label}</span>
        <input type="text" class="z-input z-field-input z-input-narrow" style="width:${width}px" name="${key}" value="${escapeHtml(val)}" />
      </label>
    `;
    const pairRow = (label, keyA, valA, keyB, valB) => `
      <div class="z-field-row">
        <span class="z-field-label">${label}</span>
        <div class="z-pair-inputs">
          <input type="text" class="z-input z-field-input z-input-pair" name="${keyA}" value="${escapeHtml(valA)}" aria-label="${label}号" />
          <span class="z-pair-slash">/</span>
          <input type="text" class="z-input z-field-input z-input-pair" name="${keyB}" value="${escapeHtml(valB)}" aria-label="${label}总数" />
        </div>
      </div>
    `;

    const ratingVal = Number(t.rating || 0);
    const starsHtml = [1, 2, 3, 4, 5]
      .map(
        (n) => `
        <button type="button"
          class="z-star-btn${ratingVal >= n ? " is-filled" : ""}"
          data-meta-star="${t.id}:${n}"
          aria-label="评分 ${n} 星">${ratingVal >= n ? "★" : "☆"}</button>
      `
      )
      .join("");

    const techItems = [
      ["品质", t.quality || t.codec],
      ["编码", t.codec],
      ["标签类型", tagTypeFor(t)],
      ["采样率", t.sampleRate ? `${(t.sampleRate / 1000).toFixed(1)} kHz` : "—"],
      ["位深", t.bitDepth ? `${t.bitDepth} bit` : "—"],
      ["比特率", t.bitRate ? `${t.bitRate} kbps` : "—"],
      ["声道", t.channels ? String(t.channels) : "—"],
      ["时长", formatTime(t.duration)],
      ["大小", formatBytes(t.sizeBytes)],
      ["修改时间", "2025-11-18 14:22"],
      ["入库时间", "2025-11-20 09:15"],
      ["文件夹", `/Music/${t.album || "本地曲库"}`],
    ];
    const techRows = techItems
      .map(
        ([label, val]) => `
        <div class="z-tech-row">
          <span class="z-tech-lbl">${label}</span>
          <span class="z-tech-val" title="${escapeHtml(val)}">${escapeHtml(val)}</span>
          <button type="button" class="z-icon-btn z-icon-btn-xs z-tech-copy" data-meta-copy="${escapeHtml(val)}" title="复制${label}" aria-label="复制${label}">
            ${iconSvg("copy", 11)}
          </button>
        </div>
      `
      )
      .join("");

    return `
      <aside class="z-meta-panel" aria-label="单曲元数据编辑">
        <div class="z-meta-panel-head">
          <div class="z-meta-panel-head-left">
            ${t.isCue ? '<span class="z-badge z-badge-cue">CUE</span>' : ""}
            <div class="z-meta-panel-title" title="${escapeHtml(t.fileName)}">${escapeHtml(t.fileName)}</div>
            <button type="button" class="z-icon-btn z-icon-btn-xs" data-meta-tool="内联重命名" title="重命名" aria-label="重命名">
              ${iconSvg("edit", 12)}
            </button>
          </div>
          <div class="z-meta-panel-actions">
            <button type="button" class="z-btn-primary-xs" data-meta-save-single="${t.id}">保存</button>
            <button type="button" class="z-icon-btn z-icon-btn-xs" data-meta-clear-sel aria-label="关闭面板">
              ${iconSvg("close", 13)}
            </button>
          </div>
        </div>
        <form class="z-meta-panel-body" data-meta-form="single" data-track-id="${t.id}">
          <div class="z-meta-section">
            <div class="z-meta-sec-title">基本信息</div>
            <div class="z-meta-fields">
              ${textRow("title", "标题", t.title)}
              ${textRow("artist", "艺术家", t.artist)}
              ${textRow("album", "专辑", t.album)}
              ${textRow("albumArtist", "专辑艺术家", t.albumArtist)}
              ${textRow("genre", "流派", t.genre)}
              ${narrowRow("year", "年份", t.year, 68)}
              ${pairRow("音轨", "trackNumber", t.trackNumber, "trackTotal", t.trackTotal)}
              ${pairRow("碟号", "discNumber", t.discNumber, "discsTotal", t.discsTotal)}
              <div class="z-field-row z-field-row-cover">
                <span class="z-field-label">封面</span>
                <div class="z-cover-edit-row">
                  ${coverPlaceholder({ size: 76, radius: 8 })}
                  <div class="z-cover-edit-btns">
                    <button type="button" class="z-outline-sm" data-meta-tool="更换封面图片">更换图片…</button>
                    <button type="button" class="z-outline-sm" data-meta-remove-cover="${t.id}">移除封面</button>
                  </div>
                </div>
              </div>
              <label class="z-field-row z-field-row-top">
                <span class="z-field-label z-field-label-top">歌词</span>
                <textarea class="z-textarea z-textarea-lyrics" name="lyricsText" rows="5">${escapeHtml(formatLyricsText(t))}</textarea>
              </label>
              <div class="z-field-row">
                <span class="z-field-label"></span>
                <button type="button" class="z-outline-sm" data-meta-tool="从文件导入歌词">从文件导入歌词…</button>
              </div>
              <label class="z-field-row z-field-row-top">
                <span class="z-field-label z-field-label-top">注释</span>
                <textarea class="z-textarea z-textarea-comment" name="comment" rows="2">${escapeHtml(t.comment)}</textarea>
              </label>
            </div>
          </div>

          <div class="z-meta-section">
            <div class="z-meta-sec-title">人员与版权</div>
            <div class="z-meta-fields">
              ${textRow("composer", "作曲", t.composer)}
              ${textRow("conductor", "指挥", t.conductor)}
              ${textRow("lyricist", "作词", t.lyricist)}
              ${textRow("publisher", "发行商", t.publisher)}
              ${textRow("copyright", "版权", t.copyright)}
              <div class="z-field-row">
                <span class="z-field-label">评分</span>
                <div class="z-stars-row">${starsHtml}</div>
              </div>
            </div>
          </div>

          <div class="z-meta-section">
            <div class="z-meta-sec-title">ReplayGain</div>
            <div class="z-meta-fields">
              ${narrowRow("trackReplayGain", "音轨增益", t.trackReplayGain, 88)}
              ${narrowRow("trackReplayPeak", "音轨峰值", t.trackReplayPeak, 88)}
              ${narrowRow("albumReplayGain", "专辑增益", t.albumReplayGain, 88)}
              ${narrowRow("albumReplayPeak", "专辑峰值", t.albumReplayPeak, 88)}
            </div>
          </div>

          <div class="z-meta-section">
            <div class="z-meta-sec-title">音频参数</div>
            <div class="z-tech-grid">${techRows}</div>
          </div>
        </form>
      </aside>
    `;
  }

  // 多选批量编辑面板
  const selectedTracks = selIds.map((id) => getTrack(id)).filter(Boolean);
  const sharedVal = (key) => {
    const first = selectedTracks[0]?.[key] ?? "";
    return selectedTracks.every((t) => (t[key] ?? "") === first) ? first : "";
  };
  const sharedPlaceholder = (key) => {
    const first = selectedTracks[0]?.[key] ?? "";
    return selectedTracks.every((t) => (t[key] ?? "") === first) ? "保持不变" : "多个值（输入以统一覆盖）";
  };

  const batchFields = [
    ["artist", "艺术家"],
    ["album", "专辑"],
    ["genre", "流派"],
    ["year", "年份"],
    ["comment", "注释"],
  ]
    .map(
      ([key, label]) => `
      <label class="z-field-row">
        <span class="z-field-label">${label}</span>
        <input type="text" class="z-input z-field-input" name="${key}" value="${escapeHtml(sharedVal(key))}" placeholder="${sharedPlaceholder(key)}" />
      </label>
    `
    )
    .join("");

  return `
    <aside class="z-meta-panel" aria-label="批量元数据编辑">
      <div class="z-meta-panel-head">
        <div class="z-meta-panel-title">批量编辑 · 已选 ${selIds.length} 首</div>
        <div class="z-meta-panel-actions">
          <button type="button" class="z-btn-primary-xs" data-meta-save-batch>应用</button>
          <button type="button" class="z-icon-btn z-icon-btn-xs" data-meta-clear-sel aria-label="关闭面板">
            ${iconSvg("close", 14)}
          </button>
        </div>
      </div>
      <form class="z-meta-panel-body" data-meta-form="batch">
        <p class="z-meta-batch-hint">填写需要统一修改的字段，留空项将保持每首曲目原有标签不变。</p>
        <div class="z-meta-fields">${batchFields}</div>
      </form>
    </aside>
  `;
}

export function renderMetadataView() {
  const displayed = getDisplayedTracks();
  const activeCols = METADATA_COLUMNS.filter((c) => state.metaVisibleCols.has(c.key));
  const hasSel = state.metaSelected.size > 0;
  const allSelected = displayed.length > 0 && displayed.every((t) => state.metaSelected.has(t.id));
  const someSelected = !allSelected && displayed.some((t) => state.metaSelected.has(t.id));

  const headerCells = activeCols
    .map((c) => {
      const w = state.metaColWidths[c.key] || c.width;
      const isSorted = state.metaSort && state.metaSort.key === c.key;
      const arrow = isSorted ? iconSvg(state.metaSort.asc ? "chevronUp" : "chevronDown", 11) : "";
      return `
        <th class="z-mt-th${c.fixed ? " is-fixed" : ""}${isSorted ? " is-sorted" : ""}"
            style="width:${w}px;min-width:${w}px;max-width:${w}px;text-align:${c.align}"
            data-meta-sort="${c.key}">
          <div class="z-mt-th-inner z-align-${c.align}">
            <span>${c.title}</span>
            ${arrow}
          </div>
          <span class="z-col-resizer" data-meta-resize="${c.key}" aria-hidden="true"></span>
        </th>
      `;
    })
    .join("");

  const bodyRows = displayed
    .map((t) => {
      const sel = state.metaSelected.has(t.id);
      const cells = activeCols
        .map((c) => {
          const w = state.metaColWidths[c.key] || c.width;
          const val = cellText(t, c.key);
          return `
            <td class="z-mt-td${c.fixed ? " is-fixed" : ""}${c.numeric ? " is-num" : ""}"
                style="width:${w}px;min-width:${w}px;max-width:${w}px;text-align:${c.align}"
                title="${escapeHtml(val)}">
              ${escapeHtml(val)}
            </td>
          `;
        })
        .join("");
      return `<tr class="z-mt-tr${sel ? " is-selected" : ""}" data-meta-row="${t.id}">${cells}</tr>`;
    })
    .join("");

  return `
    <div class="z-page z-meta-page">
      <div class="z-page-header">
        <div class="z-page-header-left">
          <h3 class="z-page-title">元数据</h3>
          <p class="z-page-subtitle">${state.tracks.length} 首曲目 · 已选 ${state.metaSelected.size} 首</p>
        </div>
      </div>

      <div class="z-meta-toolbar">
        <div class="z-meta-filter-wrap">
          <span class="z-meta-filter-icon">${iconSvg("search", 14)}</span>
          <input type="text"
            class="z-input z-meta-filter-input"
            value="${escapeHtml(state.metaFilter)}"
            placeholder="筛选文件名、标题、艺术家、专辑、标签"
            aria-label="筛选元数据" />
        </div>

        <div class="z-col-selector-wrap">
          <button type="button"
            class="z-outline-btn${state.metaColSelectorOpen ? " is-open" : ""}"
            data-meta-action="toggle-cols">
            ${iconSvg("columns", 14)}
            <span>显示列 (${state.metaVisibleCols.size}/${METADATA_COLUMNS.length})</span>
            ${iconSvg("chevronDown", 12)}
          </button>
          ${renderColumnSelectorPopover()}
        </div>

        <button type="button" class="z-outline-icon-btn" ${hasSel ? "" : "disabled"} data-meta-tool="自动匹配元数据" title="自动匹配元数据" aria-label="自动匹配元数据">
          ${iconSvg("smart", 14)}
        </button>
        <button type="button" class="z-outline-icon-btn" ${hasSel ? "" : "disabled"} data-meta-tool="乱码修复" title="乱码修复" aria-label="乱码修复">
          ${iconSvg("spellCheck", 14)}
        </button>
        <button type="button" class="z-outline-icon-btn" ${hasSel ? "" : "disabled"} data-meta-tool="批量重命名" title="批量重命名" aria-label="批量重命名">
          ${iconSvg("fileRename", 14)}
        </button>
        <button type="button" class="z-outline-icon-btn" ${hasSel ? "" : "disabled"} data-meta-tool="转换格式" title="转换格式" aria-label="转换格式">
          ${iconSvg("convert", 14)}
        </button>
        <button type="button" class="z-outline-icon-btn" data-meta-tool="标签历史" title="标签历史" aria-label="标签历史">
          ${iconSvg("history", 14)}
        </button>

        <div class="z-spacer"></div>

        <button type="button" class="z-select-all-btn" data-meta-action="toggle-all">
          <span class="z-checkbox${allSelected ? " is-checked" : someSelected ? " is-indeterminate" : ""}">
            ${allSelected ? iconSvg("check", 11) : someSelected ? iconSvg("minus", 11) : ""}
          </span>
          <span>全选</span>
        </button>

        ${
          hasSel
            ? `<button type="button" class="z-ghost-xs" data-meta-clear-sel>${iconSvg("close", 12)}<span>取消选择</span></button>`
            : ""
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
  `;
}

export function bindMetadataEvents(container) {
  container.addEventListener("input", (e) => {
    if (e.target.classList.contains("z-meta-filter-input")) {
      const pos = e.target.selectionStart;
      state.metaFilter = e.target.value;
      emit("meta-filter");
      requestAnimationFrame(() => {
        const input = container.querySelector(".z-meta-filter-input");
        if (input) {
          input.focus();
          if (typeof pos === "number") input.setSelectionRange(pos, pos);
        }
      });
    }
  });

  // 「显示列」弹层：点击弹层与触发按钮之外的任意位置收起。
  // 用 click 而非 pointerdown，避免在点击行之前重建 DOM 吞掉行选择；
  // 弹层内点击触发重渲染后 target 已脱离文档，但其祖先链仍保留，closest 依然命中。
  document.addEventListener("click", (e) => {
    if (!state.metaColSelectorOpen || e.target.closest(".z-col-selector-wrap")) return;
    state.metaColSelectorOpen = false;
    emit("meta-cols");
  });

  container.addEventListener("click", (e) => {
    if (e.target.closest("[data-meta-resize]")) return;

    const colToggle = e.target.closest("[data-meta-col-toggle]");
    if (colToggle) {
      const key = colToggle.dataset.metaColToggle;
      if (state.metaVisibleCols.has(key)) {
        if (state.metaVisibleCols.size > 1) state.metaVisibleCols.delete(key);
      } else {
        state.metaVisibleCols.add(key);
      }
      emit("meta-cols");
      return;
    }

    const preset = e.target.closest("[data-meta-cols-preset]");
    if (preset) {
      if (preset.dataset.metaColsPreset === "all") {
        state.metaVisibleCols = new Set(METADATA_COLUMNS.map((c) => c.key));
      } else {
        state.metaVisibleCols = new Set(DEFAULT_VISIBLE_COLUMNS);
      }
      emit("meta-cols");
      return;
    }

    const actionBtn = e.target.closest("[data-meta-action]");
    if (actionBtn) {
      const act = actionBtn.dataset.metaAction;
      if (act === "toggle-cols") {
        state.metaColSelectorOpen = !state.metaColSelectorOpen;
        emit("meta-cols");
      } else if (act === "toggle-all") {
        const displayed = getDisplayedTracks();
        const all = displayed.length > 0 && displayed.every((t) => state.metaSelected.has(t.id));
        if (all) {
          displayed.forEach((t) => state.metaSelected.delete(t.id));
        } else {
          displayed.forEach((t) => state.metaSelected.add(t.id));
          if (displayed[0]) state.metaAnchor = displayed[0].id;
        }
        emit("meta-sel");
      }
      return;
    }

    if (e.target.closest("[data-meta-clear-sel]")) {
      state.metaSelected.clear();
      state.metaAnchor = null;
      emit("meta-sel");
      return;
    }

    const starBtn = e.target.closest("[data-meta-star]");
    if (starBtn) {
      const [id, numStr] = starBtn.dataset.metaStar.split(":");
      const t = getTrack(id);
      if (t) {
        const next = String(t.rating || "") === numStr ? "" : numStr;
        updateTrackFields([id], { rating: next });
      }
      return;
    }

    const rmCover = e.target.closest("[data-meta-remove-cover]");
    if (rmCover) {
      updateTrackFields([rmCover.dataset.metaRemoveCover], { pictures: "无" });
      showToast("已移除内嵌封面标记");
      return;
    }

    const copyBtn = e.target.closest("[data-meta-copy]");
    if (copyBtn) {
      const val = copyBtn.dataset.metaCopy || "";
      if (navigator.clipboard && val) {
        navigator.clipboard.writeText(val).catch(() => {});
      }
      showToast(`已复制：${val}`);
      return;
    }

    const toolBtn = e.target.closest("[data-meta-tool]");
    if (toolBtn) {
      const label = toolBtn.dataset.metaTool;
      showToast(`${label}：在桌面端支持预览差异、写回标签与快照还原`);
      return;
    }

    const saveSingle = e.target.closest("[data-meta-save-single]");
    if (saveSingle) {
      const form = container.querySelector('[data-meta-form="single"]');
      if (!form) return;
      const fd = new FormData(form);
      const patch = {};
      for (const [k, v] of fd.entries()) patch[k] = String(v).trim();
      updateTrackFields([saveSingle.dataset.metaSaveSingle], patch);
      showToast("已保存标签修改");
      return;
    }

    if (e.target.closest("[data-meta-save-batch]")) {
      const form = container.querySelector('[data-meta-form="batch"]');
      if (!form) return;
      const fd = new FormData(form);
      const patch = {};
      for (const [k, v] of fd.entries()) {
        const val = String(v).trim();
        if (val) patch[k] = val;
      }
      if (Object.keys(patch).length === 0) {
        showToast("未填写需要覆盖的字段");
        return;
      }
      updateTrackFields([...state.metaSelected], patch);
      showToast(`已批量应用到 ${state.metaSelected.size} 首曲目`);
      return;
    }

    const sortTh = e.target.closest("[data-meta-sort]");
    if (sortTh) {
      const key = sortTh.dataset.metaSort;
      const cur = state.metaSort;
      if (cur && cur.key === key && cur.asc) state.metaSort = { key, asc: false };
      else if (cur && cur.key === key) state.metaSort = null;
      else state.metaSort = { key, asc: true };
      emit("meta-sort");
      return;
    }

    const row = e.target.closest("[data-meta-row]");
    if (row) {
      const id = row.dataset.metaRow;
      const displayed = getDisplayedTracks();
      if (e.shiftKey && state.metaAnchor) {
        const idxA = displayed.findIndex((t) => t.id === state.metaAnchor);
        const idxB = displayed.findIndex((t) => t.id === id);
        if (idxA !== -1 && idxB !== -1) {
          const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
          if (!e.metaKey && !e.ctrlKey) state.metaSelected.clear();
          for (let i = lo; i <= hi; i++) state.metaSelected.add(displayed[i].id);
        }
      } else if (e.metaKey || e.ctrlKey) {
        if (state.metaSelected.has(id)) state.metaSelected.delete(id);
        else state.metaSelected.add(id);
        state.metaAnchor = id;
      } else {
        state.metaSelected.clear();
        state.metaSelected.add(id);
        state.metaAnchor = id;
      }
      state.metaColSelectorOpen = false;
      emit("meta-sel");
    }
  });

  // 应用侧列宽拖拽（对应 AGENTS.md：header handle + guide_line_x，松手提交）
  container.addEventListener("pointerdown", (e) => {
    const handle = e.target.closest("[data-meta-resize]");
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();

    const key = handle.dataset.metaResize;
    const card = container.querySelector(".z-meta-table-card");
    const guide = card?.querySelector(".z-resize-guide");
    const startX = e.clientX;
    const startW = state.metaColWidths[key] || 120;
    let nextW = startW;

    const cardRect = card.getBoundingClientRect();
    if (guide) {
      guide.hidden = false;
      guide.style.left = `${e.clientX - cardRect.left}px`;
    }

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      nextW = Math.max(60, Math.min(360, Math.round(startW + dx)));
      if (guide) {
        guide.style.left = `${Math.max(40, Math.min(cardRect.width - 4, ev.clientX - cardRect.left))}px`;
      }
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (guide) guide.hidden = true;
      state.metaColWidths[key] = nextW;
      emit("meta-cols");
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
}
