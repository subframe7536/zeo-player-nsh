/**
 * 通用滑条：播放条进度、播放条音量与全屏音量共用同一套标记、原地 patch 与拖拽逻辑。
 * 拖动期间只 patch 填充与拇指位置、不重建 DOM，配合指针捕获保证拖出滑条范围后仍连续。
 */

function pct(frac) {
  return `${(Math.max(0, Math.min(1, frac)) * 100).toFixed(2)}%`;
}

/** attrs：附加在根节点上的 data 属性等原样字符串 */
export function renderSlider({ frac, label, attrs = "", className = "" }) {
  const p = pct(frac);
  return `
    <div class="z-slider${className ? ` ${className}` : ""}" ${attrs} role="slider" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(frac * 100)}">
      <div class="z-slider-track">
        <div class="z-slider-fill" style="width:${p}"></div>
        <div class="z-slider-thumb" style="left:${p}"></div>
      </div>
    </div>
  `;
}

export function patchSlider(slider, frac) {
  if (!slider) return;
  const p = pct(frac);
  slider.querySelector(".z-slider-fill").style.width = p;
  slider.querySelector(".z-slider-thumb").style.left = p;
  slider.setAttribute("aria-valuenow", String(Math.round(frac * 100)));
}

export function startSliderDrag(e, slider, onFrac) {
  e.preventDefault();
  slider.setPointerCapture(e.pointerId);
  slider.classList.add("is-dragging");
  const update = (clientX) => {
    const rect = slider.getBoundingClientRect();
    onFrac(Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))));
  };
  const onMove = (ev) => update(ev.clientX);
  const onEnd = () => {
    slider.classList.remove("is-dragging");
    slider.removeEventListener("pointermove", onMove);
    slider.removeEventListener("lostpointercapture", onEnd);
  };
  update(e.clientX);
  slider.addEventListener("pointermove", onMove);
  slider.addEventListener("lostpointercapture", onEnd);
}
