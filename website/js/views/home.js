/**
 * 「首页」视图：参照 crates/ui-view-home/src/{lib,widgets,grid,sections}.rs。
 * 包含时段问候 + 三项统计指标、随机推荐卡（含右侧 5 首编号列表）、
 * 最近播放卡片网格、热门艺术家头像网格与新添加曲目表。
 */

import { HOME_STATS, formatTime } from "../data.js";
import { iconSvg } from "../icons.js";
import {
  getTrack,
  playTrack,
  rerollFeatured,
  showToast,
  state,
  toggleLike,
  togglePlay,
} from "../state.js";
import { avatarPlaceholder, coverPlaceholder, qualityBadgeHtml } from "../components/cover.js";

function getGreetingInfo() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour <= 10) return { title: "早上好", sub: "新的一天，从一首喜欢的歌开始" };
  if (hour >= 11 && hour <= 13) return { title: "中午好", sub: "歇一会儿，听点轻松的" };
  if (hour >= 14 && hour <= 17) return { title: "下午好", sub: "下午困倦的时候，来点提神的" };
  if (hour >= 18 && hour <= 22) return { title: "晚上好", sub: "戴上耳机，让世界安静一会儿" };
  return { title: "夜深了", sub: "适合听点慢的，别熬太晚" };
}

function getHotArtists() {
  const map = new Map();
  for (const t of state.tracks) {
    const entry = map.get(t.artist) || { name: t.artist, plays: 0, count: 0 };
    entry.plays += t.plays;
    entry.count += 1;
    map.set(t.artist, entry);
  }
  return [...map.values()].sort((a, b) => b.plays - a.plays).slice(0, 6);
}

export function renderHomeView() {
  const greet = getGreetingInfo();
  const featuredTracks = state.featuredIds.map((id) => getTrack(id)).filter(Boolean);
  const firstFeatured = featuredTracks[0] || state.tracks[0];
  const recentTracks = [...state.tracks].sort((a, b) => b.plays - a.plays).slice(0, 6);
  const artists = getHotArtists();
  const newAdded = state.tracks.slice(0, 5);

  const featuredRows = featuredTracks
    .map((t, idx) => {
      const active = t.id === state.currentId;
      return `
        <button type="button" class="z-feat-row${active ? " is-current" : ""}" data-home-play-featured="${t.id}">
          <span class="z-feat-num">${String(idx + 1).padStart(2, "0")}</span>
          <span class="z-feat-name">${t.title}</span>
          <span class="z-feat-artist">${t.artist}</span>
        </button>
      `;
    })
    .join("");

  const recentCards = recentTracks
    .map((t) => {
      const active = t.id === state.currentId;
      return `
        <button type="button" class="z-media-card${active ? " is-current" : ""}" data-home-play-recent="${t.id}">
          ${coverPlaceholder({ size: null, radius: 8 })}
          <div class="z-media-card-meta">
            <div class="z-media-card-title">${t.title}</div>
            <div class="z-media-card-sub">${t.artist}</div>
          </div>
        </button>
      `;
    })
    .join("");

  const artistCards = artists
    .map((a) => `
      <button type="button" class="z-media-card z-artist-card" data-home-artist="${a.name}">
        ${avatarPlaceholder()}
        <div class="z-media-card-meta z-center">
          <div class="z-media-card-title">${a.name}</div>
          <div class="z-media-card-sub">${a.count} 首</div>
        </div>
      </button>
    `)
    .join("");

  const newRows = newAdded
    .map((t) => {
      const current = t.id === state.currentId;
      return `
        <div class="z-track-row z-home-track-row${current ? " is-selected" : ""}" data-home-track="${t.id}" role="button" tabindex="0">
          ${coverPlaceholder({ size: 40, radius: 6 })}
          <div class="z-track-main">
            <div class="z-track-title${current ? " is-primary" : ""}">${t.title}</div>
            <div class="z-track-sub">
              ${qualityBadgeHtml(t)}
              <span class="z-track-artist">${t.artist}</span>
            </div>
          </div>
          <div class="z-track-album">${t.album}</div>
          <div class="z-track-dur">${formatTime(t.duration)}</div>
          <button type="button" class="z-icon-btn z-like-btn${t.liked ? " is-liked" : ""}" data-home-like="${t.id}" aria-label="喜欢">
            ${iconSvg(t.liked ? "heartFilled" : "heart", 14)}
          </button>
        </div>
      `;
    })
    .join("");

  return `
    <div class="z-page z-home-page">
      <div class="z-home-hero">
        <div class="z-home-greeting">
          <h3 class="z-page-title">${greet.title}</h3>
          <p class="z-page-subtitle">${greet.sub}</p>
        </div>
        <div class="z-home-metrics">
          <div class="z-metric">
            <div class="z-metric-val"><strong>${HOME_STATS.weekHours}</strong><span>h</span></div>
            <div class="z-metric-lbl">本周时长</div>
          </div>
          <div class="z-metric">
            <div class="z-metric-val"><strong>${HOME_STATS.weekLikes}</strong><span>首</span></div>
            <div class="z-metric-lbl">新增收藏</div>
          </div>
          <div class="z-metric">
            <div class="z-metric-val"><strong>${HOME_STATS.streakDays}</strong><span>天</span></div>
            <div class="z-metric-lbl">连续收听</div>
          </div>
        </div>
      </div>

      <div class="z-scroll-area z-home-scroll">
        <section class="z-featured-card">
          <div class="z-featured-cover-wrap">
            ${coverPlaceholder({ size: 164, radius: 12, className: "z-featured-cover" })}
          </div>
          <div class="z-featured-info">
            <span class="z-featured-pill">本地曲库</span>
            <h4 class="z-featured-title">随机翻到了「${firstFeatured.title}」</h4>
            <div class="z-featured-actions">
              <button type="button" class="z-pill-btn z-pill-primary" data-home-action="play-featured">
                ${iconSvg("play", 14)}
                <span>立即播放</span>
              </button>
              <button type="button" class="z-pill-btn z-pill-secondary" data-home-action="queue-featured">
                ${iconSvg("plus", 14)}
                <span>添加到队列</span>
              </button>
              <button type="button" class="z-icon-btn" data-home-action="reroll" title="换一批" aria-label="换一批">
                ${iconSvg("shuffle", 15)}
              </button>
            </div>
          </div>
          <div class="z-featured-rows">${featuredRows}</div>
        </section>

        <section class="z-home-section">
          <h4 class="z-section-heading">最近播放</h4>
          <div class="z-card-grid">${recentCards}</div>
        </section>

        <section class="z-home-section">
          <h4 class="z-section-heading">热门艺术家</h4>
          <div class="z-card-grid">${artistCards}</div>
        </section>

        <section class="z-home-section">
          <h4 class="z-section-heading">新添加</h4>
          <div class="z-home-table">
            <div class="z-track-head z-home-track-head">
              <div class="z-th-cover"></div>
              <div class="z-th-title">标题</div>
              <div class="z-th-album">专辑</div>
              <div class="z-th-dur">时长</div>
              <div class="z-th-like"></div>
            </div>
            ${newRows}
          </div>
        </section>
      </div>
    </div>
  `;
}

export function bindHomeEvents(container) {
  container.addEventListener("click", (e) => {
    const likeBtn = e.target.closest("[data-home-like]");
    if (likeBtn) {
      e.stopPropagation();
      toggleLike(likeBtn.dataset.homeLike);
      return;
    }

    const featRow = e.target.closest("[data-home-play-featured]");
    if (featRow) {
      playTrack(featRow.dataset.homePlayFeatured, state.featuredIds);
      return;
    }

    const recCard = e.target.closest("[data-home-play-recent]");
    if (recCard) {
      const ids = [...state.tracks].sort((a, b) => b.plays - a.plays).slice(0, 6).map((t) => t.id);
      playTrack(recCard.dataset.homePlayRecent, ids);
      return;
    }

    const artistCard = e.target.closest("[data-home-artist]");
    if (artistCard) {
      const name = artistCard.dataset.homeArtist;
      const list = state.tracks.filter((t) => t.artist === name).map((t) => t.id);
      if (list.length) {
        playTrack(list[0], list);
        showToast(`正在播放 ${name} 的热门曲目`);
      }
      return;
    }

    const actionBtn = e.target.closest("[data-home-action]");
    if (actionBtn) {
      const act = actionBtn.dataset.homeAction;
      if (act === "play-featured") {
        playTrack(state.featuredIds[0], state.featuredIds);
      } else if (act === "queue-featured") {
        const merged = [...state.queueIds];
        state.featuredIds.forEach((id) => {
          if (!merged.includes(id)) merged.push(id);
        });
        state.queueIds = merged;
        showToast(`已将 ${state.featuredIds.length} 首随机推荐加入队列`);
      } else if (act === "reroll") {
        rerollFeatured();
      }
      return;
    }
  });

  container.addEventListener("dblclick", (e) => {
    const row = e.target.closest("[data-home-track]");
    if (!row) return;
    const id = row.dataset.homeTrack;
    if (id === state.currentId) togglePlay();
    else playTrack(id, state.tracks.slice(0, 5).map((t) => t.id));
  });
}
