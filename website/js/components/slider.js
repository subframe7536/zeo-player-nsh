/**
 * Shared slider: player-bar progress, player-bar volume, and full-screen volume
 * share the same markup, in-place patching, and pointer drag logic.
 * Only fill and thumb position are patched during drag (no DOM rebuild), using
 * pointer capture so dragging outside the track stays continuous.
 */

function pct(frac) {
  return `${(Math.max(0, Math.min(1, frac)) * 100).toFixed(2)}%`;
}

/** `attrs`: raw attribute string (such as `data-*`) attached to the root element */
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
