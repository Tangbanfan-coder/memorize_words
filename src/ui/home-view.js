// 分组主页视图 (HomeView)：总进度看板、未掌握攻坚本/收藏夹入口与 60 词分组列表

import { GROUP_SIZE, computeStats, sliceIntoGroups } from "../core/models.js";
import { state, escapeHtml, showToast } from "./state.js";
import { enterStudyScope } from "./study-view.js";

export function renderHomeView() {
  const mount = document.getElementById("mainMount");
  if (!mount) return;

  const stats = computeStats(state.bookWords);
  const groups = sliceIntoGroups(state.bookWords, GROUP_SIZE);
  const masteredPct = stats.total > 0 ? Math.round((stats.mastered / stats.total) * 100) : 0;
  const masteredWidth = stats.total > 0 ? (stats.mastered / stats.total) * 100 : 0;
  const unmasteredWidth = stats.total > 0 ? (stats.unmastered / stats.total) * 100 : 0;

  const groupsHtml = groups
    .map((g) => {
      const mPct = g.total > 0 ? (g.mastered / g.total) * 100 : 0;
      const uPct = g.total > 0 ? (g.unmastered / g.total) * 100 : 0;
      const previewWords = g.words
        .slice(0, 4)
        .map((w) => escapeHtml(w.word))
        .join(" · ");
      const statusCls =
        g.total > 0 && g.mastered === g.total
          ? "all-done"
          : g.unmastered > 0
          ? "has-unmastered"
          : "";

      return `
        <button class="group-card ${statusCls}" data-enter-group="${g.index}" type="button">
          <div class="group-strip">${g.total > 0 && g.mastered === g.total ? "✓" : g.index}</div>
          <div class="group-body">
            <div class="group-info">
              <div class="group-title-row">
                <span class="group-name">${escapeHtml(g.title)}</span>
                <span class="group-range">#${escapeHtml(g.rangeLabel)}（${g.total} 词）</span>
              </div>
              <div class="group-preview">${previewWords}</div>
            </div>
            <div class="group-right">
              <span class="group-counts">掌握 ${g.mastered}/${g.total}</span>
              <div class="group-mini-bar">
                <div class="progress-seg-mastered" style="width:${mPct}%"></div>
                <div class="progress-seg-unmastered" style="width:${uPct}%"></div>
              </div>
            </div>
          </div>
        </button>
      `;
    })
    .join("");

  mount.innerHTML = `
    <div class="home-view">
      <section class="hero-card">
        <div class="hero-top">
          <div class="hero-total">${stats.total}<small>词 · 共 ${groups.length} 组</small></div>
          <div class="hero-pct">已掌握 ${masteredPct}%</div>
        </div>
        <div class="progress-track">
          <div class="progress-seg-mastered" style="width:${masteredWidth}%"></div>
          <div class="progress-seg-unmastered" style="width:${unmasteredWidth}%"></div>
        </div>
        <div class="hero-stats-row">
          <div>
            <div class="stat-cell-val" style="color:var(--color-mastered)">${stats.mastered}</div>
            <div class="stat-cell-lbl">已掌握</div>
          </div>
          <div>
            <div class="stat-cell-val" style="color:var(--color-unmastered)">${stats.unmastered}</div>
            <div class="stat-cell-lbl">未掌握</div>
          </div>
          <div>
            <div class="stat-cell-val">${stats.unmarked}</div>
            <div class="stat-cell-lbl">待自测</div>
          </div>
          <div>
            <div class="stat-cell-val" style="color:var(--color-star)">${stats.starred}</div>
            <div class="stat-cell-lbl">已收藏</div>
          </div>
        </div>
      </section>

      <section class="smart-collections">
        <button class="smart-card ${stats.unmastered === 0 ? "is-empty" : ""}" id="enterUnmasteredBtn" type="button">
          <div>
            <div class="smart-title">未掌握攻坚</div>
            <div class="smart-sub">${stats.unmastered} 个重点词</div>
          </div>
          <div class="smart-badge" style="background:var(--color-unmastered-soft); color:var(--color-unmastered);">✕</div>
        </button>
        <button class="smart-card ${stats.starred === 0 ? "is-empty" : ""}" id="enterStarredBtn" type="button">
          <div>
            <div class="smart-title">我的收藏夹</div>
            <div class="smart-sub">${stats.starred} 个收藏词</div>
          </div>
          <div class="smart-badge" style="background:var(--color-star-soft); color:var(--color-star);">★</div>
        </button>
      </section>

      <div class="section-heading">
        <span>分组列表（${GROUP_SIZE} 词 / 组）</span>
      </div>

      <section class="group-grid" id="groupGrid">
        ${groupsHtml || '<div class="empty-state">当前词书暂无词条，点击右上角「导入生词」添加</div>'}
      </section>
    </div>
  `;

  document.getElementById("groupGrid")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-enter-group]");
    if (!btn) return;
    enterStudyScope({
      type: "group",
      groupIndex: Number(btn.dataset.enterGroup),
      title: `Group ${btn.dataset.enterGroup}`
    });
  });

  document.getElementById("enterUnmasteredBtn")?.addEventListener("click", () => {
    if (stats.unmastered === 0) {
      showToast("当前还没有标记为「未掌握」的单词");
      return;
    }
    enterStudyScope({ type: "smart-unmastered", groupIndex: 0, title: "未掌握攻坚本" });
  });

  document.getElementById("enterStarredBtn")?.addEventListener("click", () => {
    if (stats.starred === 0) {
      showToast("当前还没有收藏的单词");
      return;
    }
    enterStudyScope({ type: "smart-starred", groupIndex: 0, title: "我的收藏夹" });
  });
}
