// 清爽原韵移动端 PWA 主视图与交互状态控制器

import {
  GROUP_SIZE,
  computeStats,
  sliceIntoGroups,
  createShuffledOrderMap,
  filterAndSortWords,
  parseImportText,
  parsePosLine
} from "../core/models.js";
import {
  ensureBuiltinSeeded,
  listBooks,
  getWordsByBook,
  updateWordEntry,
  appendWordsToBook,
  createBookWithWords,
  deleteBook,
  exportFullBackup,
  importFullBackup
} from "../core/db.js";
import {
  playWordAudio,
  playSentenceAudio,
  subscribeAudioState,
  stopAudio
} from "../services/audio.js";
import { enrichImportedWords } from "../services/enricher.js";

const PREF_STORAGE_KEY = "memorize_words_prefs_v1";
const AI_STORAGE_KEY = "memorize_words_ai_v1";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_STORAGE_KEY) || "{}");
    return {
      colorMode: saved.colorMode === "dark" ? "dark" : "light",
      defaultAccent: saved.defaultAccent === 1 ? 1 : 2,
      displayMode: ["show-all", "mask-cn", "mask-en"].includes(saved.displayMode)
        ? saved.displayMode
        : "mask-cn",
      lastBookId: saved.lastBookId || ""
    };
  } catch {
    return { colorMode: "light", defaultAccent: 2, displayMode: "mask-cn", lastBookId: "" };
  }
}

function savePreferences(prefs) {
  try {
    localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

function loadAiConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(AI_STORAGE_KEY) || "{}");
    return {
      baseUrl: String(saved.baseUrl || ""),
      apiKey: String(saved.apiKey || ""),
      model: String(saved.model || "gpt-4o-mini")
    };
  } catch {
    return { baseUrl: "", apiKey: "", model: "gpt-4o-mini" };
  }
}

function saveAiConfig(cfg) {
  try {
    localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

const state = {
  prefs: loadPreferences(),
  aiConfig: loadAiConfig(),
  books: [],
  currentBookId: "",
  bookWords: [],

  // 视图路由：'home' | 'study'
  view: "home",
  homeScrollTop: 0,

  // 当前刷词上下文：type = 'group' | 'smart-unmastered' | 'smart-starred'
  studyScope: { type: "group", groupIndex: 1, title: "Group 1" },
  sortMode: "origin",
  filterMode: "all",
  randomRankMap: null,

  // 当前卡片局部展开与遮罩揭开集合（仅视图瞬态，不污染持久化数据）
  cnRevealedSet: new Set(),
  enRevealedSet: new Set(),
  expandedSet: new Set(),

  // 导入表单状态
  importTarget: "append",
  importEnrichMode: "offline",
  importing: false,

  // 正在查看详情的词条 ID
  activeDetailWordId: null
};

function getScrollEl() {
  const sc = document.getElementById("scrollContainer");
  if (window.innerWidth >= 520 && sc) return sc;
  return document.scrollingElement || document.documentElement;
}

function setScrollTop(val) {
  const el = getScrollEl();
  if (el) el.scrollTop = val;
}

function getScrollTop() {
  const el = getScrollEl();
  return el ? el.scrollTop : 0;
}

export function showToast(msg, duration = 2200) {
  const el = document.getElementById("appToast");
  if (!el) return;
  el.textContent = msg;
  el.style.opacity = "1";
  clearTimeout(el._timer);
  el._timer = setTimeout(() => {
    el.style.opacity = "0";
  }, duration);
}

function applyThemeAndDisplayPrefs() {
  const mode = state.prefs.colorMode;
  document.documentElement.dataset.colorMode = mode;
  const metaTheme = document.getElementById("metaThemeColor");
  if (metaTheme) {
    metaTheme.setAttribute("content", mode === "dark" ? "#11141B" : "#F4F5F9");
  }
  const toggleBtn = document.getElementById("toggleThemeBtn");
  if (toggleBtn) {
    toggleBtn.textContent = mode === "dark" ? "☀️ 切换浅色" : "🌙 深色护眼";
  }

  const root = document.getElementById("appRoot");
  if (root) {
    root.dataset.displayMode = state.prefs.displayMode;
  }

  document.querySelectorAll("#displayModeOpts .opt-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.display === state.prefs.displayMode);
  });
  document.querySelectorAll("#accentModeOpts .opt-pill").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.accent) === state.prefs.defaultAccent);
  });
}

function getCurrentBook() {
  return state.books.find((b) => b.id === state.currentBookId) || state.books[0] || null;
}

function getScopeBaseWords() {
  if (state.studyScope.type === "smart-unmastered") {
    return state.bookWords.filter((w) => w.status === "unmastered");
  }
  if (state.studyScope.type === "smart-starred") {
    return state.bookWords.filter((w) => w.starred);
  }
  const groups = sliceIntoGroups(state.bookWords, GROUP_SIZE);
  const target = groups.find((g) => g.index === state.studyScope.groupIndex) || groups[0];
  return target ? target.words : [];
}

function resetStudyTransientMasks() {
  state.cnRevealedSet.clear();
  state.enRevealedSet.clear();
  state.expandedSet.clear();
}

/* ==================== 渲染顶栏 ==================== */
function renderHeader() {
  const header = document.getElementById("appHeader");
  if (!header) return;

  if (state.view === "home") {
    const book = getCurrentBook();
    header.innerHTML = `
      <div class="header-row">
        <button class="book-selector-btn" id="openBookSheetBtn" type="button" title="切换或管理词书">
          <span>📚 ${escapeHtml(book ? book.name : "生词本")}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        <div style="display:flex; align-items:center; gap:6px;">
          <button class="primary-pill-btn" id="openImportSheetBtn" type="button">
            <span>＋ 导入生词</span>
          </button>
          <button class="icon-btn" id="homeSettingsBtn" type="button" title="设置与备份">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>
          </button>
        </div>
      </div>
    `;
    document.getElementById("openBookSheetBtn")?.addEventListener("click", openBookSheet);
    document.getElementById("openImportSheetBtn")?.addEventListener("click", openImportSheet);
    document.getElementById("homeSettingsBtn")?.addEventListener("click", openSettingsSheet);
  } else {
    const scopeWords = getScopeBaseWords();
    const stats = computeStats(scopeWords);
    header.innerHTML = `
      <div class="header-row">
        <button class="icon-btn" id="backToHomeBtn" type="button" title="返回分组">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
        <div class="header-center">
          <div class="header-title">${escapeHtml(state.studyScope.title)}</div>
          <div class="header-sub" id="studyHeaderStats">
            已掌握 ${stats.mastered} · 未掌握 ${stats.unmastered} · 待测 ${stats.unmarked}
          </div>
        </div>
        <button class="icon-btn" id="studySettingsBtn" type="button" title="显示与筛选设置">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>
        </button>
      </div>
    `;
    document.getElementById("backToHomeBtn")?.addEventListener("click", () => {
      stopAudio();
      state.view = "home";
      renderApp();
      requestAnimationFrame(() => setScrollTop(state.homeScrollTop));
    });
    document.getElementById("studySettingsBtn")?.addEventListener("click", openSettingsSheet);
  }
}

function updateStudyHeaderAndFilterCounts() {
  const scopeWords = getScopeBaseWords();
  const stats = computeStats(scopeWords);
  const sub = document.getElementById("studyHeaderStats");
  if (sub) {
    sub.textContent = `已掌握 ${stats.mastered} · 未掌握 ${stats.unmastered} · 待测 ${stats.unmarked}`;
  }

  const counts = {
    all: stats.total,
    unmastered: stats.unmastered,
    mastered: stats.mastered,
    starred: stats.starred
  };
  const labels = { all: "全部", unmastered: "未掌握", mastered: "已掌握", starred: "已收藏" };
  document.querySelectorAll("#filterModeOpts .opt-pill").forEach((btn) => {
    const key = btn.dataset.filter;
    btn.innerHTML = `${labels[key]}<span class="opt-count">${counts[key] ?? 0}</span>`;
    btn.classList.toggle("active", state.filterMode === key);
  });
  document.querySelectorAll("#sortModeOpts .opt-pill").forEach((btn) => {
    btn.classList.toggle("active", state.sortMode === btn.dataset.sort);
  });
}

/* ==================== 渲染分组主页 (HomeView) ==================== */
function renderHomeView() {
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

function enterStudyScope(scope) {
  state.homeScrollTop = getScrollTop();
  state.studyScope = scope;
  state.filterMode = "all";
  state.sortMode = "origin";
  state.randomRankMap = null;
  resetStudyTransientMasks();
  state.view = "study";
  renderApp();
  setScrollTop(0);
}

/* ==================== 渲染刷词列表页 (StudyView) ==================== */
function renderStudyView() {
  const mount = document.getElementById("mainMount");
  if (!mount) return;

  updateStudyHeaderAndFilterCounts();

  const scopeWords = getScopeBaseWords();
  if (state.sortMode === "random" && !state.randomRankMap) {
    state.randomRankMap = createShuffledOrderMap(scopeWords);
  }

  const visibleWords = filterAndSortWords(scopeWords, {
    filterMode: state.filterMode,
    sortMode: state.sortMode,
    randomRankMap: state.randomRankMap
  });

  const cardsHtml = visibleWords
    .map((item, idx) => {
      const isLongWord = !item.word.includes(" ") && item.word.length >= 15;
      const showCn =
        state.prefs.displayMode === "show-all" ||
        state.prefs.displayMode === "mask-en" ||
        state.cnRevealedSet.has(item.id);
      const showEn = state.enRevealedSet.has(item.id);
      const isExpanded = state.expandedSet.has(item.id);

      const meaningsHtml = item.meanings
        .map(
          (m) => `
            <div class="cn-line">
              ${m.pos ? `<span class="pos-badge">${escapeHtml(m.pos)}</span>` : ""}
              <span>${m.uncommon ? '<span class="uncommon-tag">僻义</span>' : ""}${escapeHtml(m.text)}</span>
            </div>
          `
        )
        .join("");

      const hasUkIpa = Boolean(item.uk);
      const hasUsIpa = Boolean(item.us);
      const phoneticsHtml =
        !hasUkIpa && !hasUsIpa
          ? `
            <button class="phonetic-pill" data-action="play-accent" data-accent="1" type="button">
              <span class="phonetic-tag">英</span><span>🔊</span>
            </button>
            <button class="phonetic-pill" data-action="play-accent" data-accent="2" type="button">
              <span class="phonetic-tag">美</span><span>🔊</span>
            </button>
          `
          : `
            <button class="phonetic-pill" data-action="play-accent" data-accent="1" type="button" title="点击播放英音">
              <span class="phonetic-tag">英</span><span class="phonetic-ipa">[${escapeHtml(item.uk || item.us)}]</span>
            </button>
            <button class="phonetic-pill" data-action="play-accent" data-accent="2" type="button" title="点击播放美音">
              <span class="phonetic-tag">美</span><span class="phonetic-ipa">[${escapeHtml(item.us || item.uk)}]</span>
            </button>
          `;

      return `
        <article
          class="word-card ${showCn ? "cn-revealed" : ""} ${showEn ? "en-revealed" : ""} ${isExpanded ? "is-expanded" : ""} ${item.starred ? "is-starred" : ""}"
          data-id="${escapeHtml(item.id)}"
          data-status="${escapeHtml(item.status)}"
          style="animation-delay:${Math.min(idx * 16, 160)}ms"
        >
          <div class="status-strip">${idx + 1}</div>
          <div class="card-body">
            <div class="card-main-row">
              <div class="word-left">
                <div class="word-left-inner">
                  <div class="word-trigger" data-action="play-default" title="点击播放发音">
                    <span class="word-text ${isLongWord ? "is-long" : ""}">${escapeHtml(item.word)}</span>
                    <span class="fav-dot">★</span>
                    <span class="sound-wave"><span></span><span></span><span></span></span>
                  </div>
                  <div class="phonetic-row">
                    ${phoneticsHtml}
                  </div>
                </div>
                <div class="en-mask-box" data-action="toggle-en">
                  <span>点击显示英文</span>
                  <span class="en-audio-hint" data-action="play-default">🔊 听音</span>
                </div>
              </div>

              <div class="meaning-zone" data-action="toggle-cn">
                <div class="cn-mask">点击显示</div>
                <div class="cn-content">
                  ${meaningsHtml}
                </div>
              </div>
            </div>

            <div class="card-drawer">
              <div class="card-drawer-inner">
                <div class="action-bar">
                  <button class="act-btn act-mastered" data-action="set-status" data-status-val="mastered" type="button">
                    <span class="act-icon">⚑</span>
                    <span>已掌握</span>
                  </button>
                  <button class="act-btn act-star" data-action="toggle-star" type="button">
                    <span class="act-icon">★</span>
                    <span>收藏</span>
                  </button>
                  <button class="act-btn act-unmastered" data-action="set-status" data-status-val="unmastered" type="button">
                    <span class="act-icon">✕</span>
                    <span>未掌握</span>
                  </button>
                  <button class="detail-btn" data-action="open-detail" type="button">
                    <span>📄 查看详细释义</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join("");

  let pagerHtml = "";
  if (state.studyScope.type === "group") {
    const totalGroups = Math.ceil(state.bookWords.length / GROUP_SIZE);
    const cur = state.studyScope.groupIndex;
    if (totalGroups > 1) {
      pagerHtml = `
        <div class="group-pager">
          <button class="pager-btn" id="prevGroupBtn" type="button" ${cur <= 1 ? "disabled" : ""}>‹ 上一组 (Group ${cur - 1})</button>
          <button class="pager-btn" id="nextGroupBtn" type="button" ${cur >= totalGroups ? "disabled" : ""}>下一组 (Group ${cur + 1}) ›</button>
        </div>
      `;
    }
  }

  mount.innerHTML = `
    <div class="word-list" id="wordListMount">
      ${cardsHtml || '<div class="empty-state">当前筛选条件下没有匹配的单词 ✨</div>'}
      ${pagerHtml}
    </div>
    <div class="floating-bar">
      <button class="float-action" id="quickShuffleBtn" type="button">🔀 随机乱序</button>
      <div class="float-divider"></div>
      <button class="float-action" id="quickRemaskBtn" type="button">🙈 全部恢复遮罩</button>
    </div>
  `;

  document.getElementById("wordListMount")?.addEventListener("click", handleCardClick);

  document.getElementById("prevGroupBtn")?.addEventListener("click", () => {
    const prev = state.studyScope.groupIndex - 1;
    if (prev >= 1) {
      state.studyScope = { type: "group", groupIndex: prev, title: `Group ${prev}` };
      resetStudyTransientMasks();
      state.randomRankMap = null;
      renderApp();
      setScrollTop(0);
    }
  });

  document.getElementById("nextGroupBtn")?.addEventListener("click", () => {
    const next = state.studyScope.groupIndex + 1;
    state.studyScope = { type: "group", groupIndex: next, title: `Group ${next}` };
    resetStudyTransientMasks();
    state.randomRankMap = null;
    renderApp();
    setScrollTop(0);
  });

  document.getElementById("quickShuffleBtn")?.addEventListener("click", () => {
    state.sortMode = "random";
    state.randomRankMap = createShuffledOrderMap(getScopeBaseWords());
    renderStudyView();
    showToast("已随机打乱当前组顺序");
  });

  document.getElementById("quickRemaskBtn")?.addEventListener("click", () => {
    resetStudyTransientMasks();
    renderStudyView();
    showToast("已恢复全部遮罩");
  });
}

async function handleCardClick(e) {
  const actionEl = e.target.closest("[data-action]");
  if (!actionEl) return;
  const cardEl = e.target.closest(".word-card");
  if (!cardEl) return;

  const wordId = cardEl.dataset.id;
  const item = state.bookWords.find((w) => w.id === wordId);
  if (!item) return;

  const action = actionEl.dataset.action;

  if (action === "play-default") {
    e.stopPropagation();
    playWordAudio(item, state.prefs.defaultAccent);
    return;
  }

  if (action === "play-accent") {
    e.stopPropagation();
    playWordAudio(item, Number(actionEl.dataset.accent));
    return;
  }

  if (action === "toggle-cn") {
    if (state.prefs.displayMode === "mask-cn") {
      const next = !state.cnRevealedSet.has(wordId);
      if (next) {
        state.cnRevealedSet.add(wordId);
        state.expandedSet.add(wordId);
      } else {
        state.cnRevealedSet.delete(wordId);
        state.expandedSet.delete(wordId);
      }
      cardEl.classList.toggle("cn-revealed", next);
      cardEl.classList.toggle("is-expanded", next);
    } else {
      const next = !state.expandedSet.has(wordId);
      if (next) state.expandedSet.add(wordId);
      else state.expandedSet.delete(wordId);
      cardEl.classList.toggle("is-expanded", next);
    }
    return;
  }

  if (action === "toggle-en") {
    state.enRevealedSet.add(wordId);
    state.expandedSet.add(wordId);
    cardEl.classList.add("en-revealed", "is-expanded");
    return;
  }

  if (action === "set-status") {
    const targetVal = actionEl.dataset.statusVal;
    const nextStatus = item.status === targetVal ? "unmarked" : targetVal;
    item.status = nextStatus;
    cardEl.dataset.status = nextStatus;
    updateStudyHeaderAndFilterCounts();
    await updateWordEntry(wordId, { status: nextStatus });

    const shouldRemoveFromView =
      (state.filterMode === "mastered" && nextStatus !== "mastered") ||
      (state.filterMode === "unmastered" && nextStatus !== "unmastered") ||
      (state.studyScope.type === "smart-unmastered" && nextStatus !== "unmastered");

    if (shouldRemoveFromView) {
      setTimeout(() => renderStudyView(), 220);
    }
    return;
  }

  if (action === "toggle-star") {
    const nextStarred = !item.starred;
    item.starred = nextStarred;
    cardEl.classList.toggle("is-starred", nextStarred);
    updateStudyHeaderAndFilterCounts();
    await updateWordEntry(wordId, { starred: nextStarred });

    if (
      (state.filterMode === "starred" && !nextStarred) ||
      (state.studyScope.type === "smart-starred" && !nextStarred)
    ) {
      setTimeout(() => renderStudyView(), 220);
    }
    return;
  }

  if (action === "open-detail") {
    openDetailSheet(item);
  }
}

/* ==================== 抽屉管理与详情/导入/AI 配置 ==================== */
function closeAllSheets() {
  document.getElementById("sheetBackdrop")?.classList.remove("open");
  document.querySelectorAll(".bottom-sheet").forEach((s) => s.classList.remove("open"));
}

function openSheetById(id) {
  document.querySelectorAll(".bottom-sheet").forEach((s) => s.classList.remove("open"));
  document.getElementById("sheetBackdrop")?.classList.add("open");
  document.getElementById(id)?.classList.add("open");
}

function openSettingsSheet() {
  updateStudyHeaderAndFilterCounts();
  openSheetById("settingsSheet");
}

function openDetailSheet(item, editMode = false) {
  state.activeDetailWordId = item.id;
  const body = document.getElementById("detailBody");
  const titleEl = document.getElementById("detailSheetTitle");
  if (!body) return;

  if (editMode) {
    if (titleEl) titleEl.textContent = "编辑词条释义与笔记";
    const meaningsLines = item.meanings
      .map((m) => `${m.pos ? m.pos + " " : ""}${m.text}`)
      .join("\n");

    body.innerHTML = `
      <div class="setting-group">
        <div class="setting-label">单词 / 短语</div>
        <div style="font-weight:700; font-size:17px;">${escapeHtml(item.word)}</div>
      </div>
      <div class="setting-group">
        <div class="setting-label">中文释义（每行一条，支持 n. / v. / adj. 前缀）</div>
        <textarea id="editMeaningsInput" class="field-textarea" style="min-height:96px;">${escapeHtml(meaningsLines)}</textarea>
      </div>
      <div class="setting-group">
        <div class="setting-label">个人记忆与搭配笔记</div>
        <input type="text" id="editNoteInput" class="field-input" value="${escapeHtml(item.note)}" placeholder="添加搭配、词根或熟词僻义提醒" />
      </div>
      <div style="display:flex; gap:8px;">
        <button class="secondary-btn" style="flex:1;" id="cancelEditWordBtn" type="button">取消</button>
        <button class="full-btn" style="flex:2;" id="saveEditWordBtn" type="button">保存修改</button>
      </div>
    `;

    document.getElementById("cancelEditWordBtn")?.addEventListener("click", () => openDetailSheet(item, false));
    document.getElementById("saveEditWordBtn")?.addEventListener("click", async () => {
      const rawLines = document.getElementById("editMeaningsInput")?.value || "";
      const noteVal = document.getElementById("editNoteInput")?.value || "";
      const parsedMeanings = rawLines
        .split(/\r?\n/)
        .map((line) => parsePosLine(line))
        .filter(Boolean);

      if (parsedMeanings.length === 0) {
        showToast("请至少保留一条中文释义");
        return;
      }

      const updated = await updateWordEntry(item.id, {
        meanings: parsedMeanings,
        note: noteVal.trim()
      });
      if (updated) {
        const idx = state.bookWords.findIndex((w) => w.id === item.id);
        if (idx >= 0) state.bookWords[idx] = updated;
        if (state.view === "study") renderStudyView();
        openDetailSheet(updated, false);
        showToast("词条已更新");
      }
    });
    return;
  }

  if (titleEl) titleEl.textContent = "详细释义与搭配";
  const ukLabel = item.uk ? `[${escapeHtml(item.uk)}]` : "🔊";
  const usLabel = item.us ? `[${escapeHtml(item.us)}]` : "🔊";

  body.innerHTML = `
    <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px; flex-wrap:wrap;">
      <div class="detail-headword">${escapeHtml(item.word)}</div>
      <div style="display:flex; gap:6px; align-items:center;">
        <button class="phonetic-pill" id="detailPlayUkBtn" type="button">🇬🇧 英 ${ukLabel}</button>
        <button class="phonetic-pill" id="detailPlayUsBtn" type="button">🇺🇸 美 ${usLabel}</button>
        <button class="secondary-btn" id="detailEditBtn" type="button" style="padding:4px 8px; font-size:11.5px;">✏️ 编辑</button>
      </div>
    </div>

    <div style="margin-top:8px; display:flex; flex-direction:column; gap:5px;">
      ${item.meanings
        .map(
          (m) => `
          <div class="cn-line" style="font-size:14.5px;">
            ${m.pos ? `<span class="pos-badge">${escapeHtml(m.pos)}</span>` : ""}
            <span>${m.uncommon ? '<span class="uncommon-tag">高频僻义</span>' : ""}${escapeHtml(m.text)}</span>
          </div>
        `
        )
        .join("")}
    </div>

    ${
      item.note
        ? `
      <div class="detail-section">
        <div class="detail-sec-title">💡 记忆与搭配提示</div>
        <div style="font-size:13px; line-height:1.55; color:var(--text-secondary);">${escapeHtml(item.note)}</div>
      </div>
    `
        : ""
    }

    ${
      item.examples && item.examples.length > 0
        ? `
      <div class="detail-section">
        <div class="detail-sec-title">🔊 语境例句（点击例句可直接朗读）</div>
        <div id="detailExamplesList">
          ${item.examples
            .map(
              (ex, i) => `
              <div class="example-box" data-ex-idx="${i}">
                <div class="example-en">${escapeHtml(ex.en)}</div>
                ${ex.cn ? `<div class="example-cn">${escapeHtml(ex.cn)}</div>` : ""}
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `
        : ""
    }
  `;

  document.getElementById("detailPlayUkBtn")?.addEventListener("click", () => playWordAudio(item, 1));
  document.getElementById("detailPlayUsBtn")?.addEventListener("click", () => playWordAudio(item, 2));
  document.getElementById("detailEditBtn")?.addEventListener("click", () => openDetailSheet(item, true));
  document.getElementById("detailExamplesList")?.addEventListener("click", (e) => {
    const box = e.target.closest("[data-ex-idx]");
    if (!box) return;
    const ex = item.examples[Number(box.dataset.exIdx)];
    if (ex?.en) playSentenceAudio(ex.en, state.prefs.defaultAccent);
  });

  openSheetById("detailSheet");
}

function openBookSheet() {
  const body = document.getElementById("bookListBody");
  if (!body) return;

  body.innerHTML = state.books
    .map(
      (b) => `
      <div class="book-item ${b.id === state.currentBookId ? "active" : ""}" data-select-book="${escapeHtml(b.id)}">
        <div>
          <div style="font-weight:650; font-size:14.5px;">${escapeHtml(b.name)}</div>
          <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">
            ${b.isBuiltin ? "内置初始生词库" : "自定义导入词书"}
          </div>
        </div>
        <div style="display:flex; align-items:center; gap:8px;">
          ${
            !b.isBuiltin && state.books.length > 1
              ? `<button class="secondary-btn" data-delete-book="${escapeHtml(b.id)}" type="button" style="color:var(--color-unmastered); padding:4px 8px;">删除</button>`
              : ""
          }
          ${b.id === state.currentBookId ? '<span style="color:var(--accent); font-weight:700;">✓</span>' : ""}
        </div>
      </div>
    `
    )
    .join("");

  body.onclick = async (e) => {
    const delBtn = e.target.closest("[data-delete-book]");
    if (delBtn) {
      e.stopPropagation();
      const targetId = delBtn.dataset.deleteBook;
      if (!confirm("确定删除这本自定义词书及其学习记录吗？")) return;
      await deleteBook(targetId);
      state.books = await listBooks();
      if (state.currentBookId === targetId) {
        await switchBook(state.books[0].id);
      }
      openBookSheet();
      renderApp();
      showToast("词书已删除");
      return;
    }

    const itemEl = e.target.closest("[data-select-book]");
    if (!itemEl) return;
    const bookId = itemEl.dataset.selectBook;
    await switchBook(bookId);
    closeAllSheets();
    renderApp();
  };

  openSheetById("bookSheet");
}

function openImportSheet() {
  updateImportAiHint();
  openSheetById("importSheet");
}

function updateImportAiHint() {
  const hint = document.getElementById("importAiHint");
  if (!hint) return;
  if (state.importEnrichMode === "ai") {
    if (state.aiConfig.apiKey && state.aiConfig.baseUrl) {
      hint.innerHTML = `已配置 AI 模型 <strong>${escapeHtml(state.aiConfig.model || "gpt-4o-mini")}</strong>，导入时将自动生成熟词僻义与双语例句。`;
    } else {
      hint.innerHTML = `尚未配置 API Key，<a href="#" id="inlineGoAiCfg" style="color:var(--accent); font-weight:600;">点此填写 AI 接口</a>（不填则自动降级为内置离线词典）。`;
      document.getElementById("inlineGoAiCfg")?.addEventListener("click", (e) => {
        e.preventDefault();
        openAiConfigSheet();
      });
    }
  } else {
    hint.textContent = "内置离线词库涵盖四六级/考研/雅思/COCA高频词，免费零延迟；读音统一走有道真人发音。";
  }
}

function openAiConfigSheet() {
  const baseEl = document.getElementById("aiBaseUrlInput");
  const keyEl = document.getElementById("aiApiKeyInput");
  const modelEl = document.getElementById("aiModelInput");
  if (baseEl) baseEl.value = state.aiConfig.baseUrl;
  if (keyEl) keyEl.value = state.aiConfig.apiKey;
  if (modelEl) modelEl.value = state.aiConfig.model || "gpt-4o-mini";
  openSheetById("aiConfigSheet");
}

async function switchBook(bookId) {
  state.currentBookId = bookId;
  state.prefs.lastBookId = bookId;
  savePreferences(state.prefs);
  state.bookWords = await getWordsByBook(bookId);
  state.view = "home";
  state.homeScrollTop = 0;
}

function renderApp() {
  applyThemeAndDisplayPrefs();
  renderHeader();
  if (state.view === "home") {
    renderHomeView();
  } else {
    renderStudyView();
  }
}

/* ==================== 全局事件初始化 ==================== */
function bindGlobalSheetEvents() {
  document.getElementById("sheetBackdrop")?.addEventListener("click", closeAllSheets);
  document.querySelectorAll("[data-close-sheet]").forEach((btn) => {
    btn.addEventListener("click", closeAllSheets);
  });

  // 音频播放状态同步至当前屏幕卡片音波
  subscribeAudioState(({ wordId, accent }) => {
    document.querySelectorAll(".word-card").forEach((card) => {
      const active = card.dataset.id === wordId;
      card.classList.toggle("is-playing", active);
      card.querySelectorAll(".phonetic-pill").forEach((pill) => {
        pill.classList.toggle("playing-this", active && Number(pill.dataset.accent) === accent);
      });
    });
  });

  // 设置面板：显示模式
  document.getElementById("displayModeOpts")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-display]");
    if (!btn) return;
    state.prefs.displayMode = btn.dataset.display;
    savePreferences(state.prefs);
    resetStudyTransientMasks();
    applyThemeAndDisplayPrefs();
    if (state.view === "study") renderStudyView();
  });

  // 设置面板：排序模式
  document.getElementById("sortModeOpts")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sort]");
    if (!btn) return;
    state.sortMode = btn.dataset.sort;
    state.randomRankMap = state.sortMode === "random" ? createShuffledOrderMap(getScopeBaseWords()) : null;
    if (state.view === "study") renderStudyView();
    else updateStudyHeaderAndFilterCounts();
  });

  // 设置面板：筛选模式
  document.getElementById("filterModeOpts")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    state.filterMode = btn.dataset.filter;
    if (state.view === "study") renderStudyView();
    else updateStudyHeaderAndFilterCounts();
  });

  // 设置面板：默认口音
  document.getElementById("accentModeOpts")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-accent]");
    if (!btn) return;
    state.prefs.defaultAccent = Number(btn.dataset.accent);
    savePreferences(state.prefs);
    applyThemeAndDisplayPrefs();
  });

  // 深色模式切换
  document.getElementById("toggleThemeBtn")?.addEventListener("click", () => {
    state.prefs.colorMode = state.prefs.colorMode === "dark" ? "light" : "dark";
    savePreferences(state.prefs);
    applyThemeAndDisplayPrefs();
  });

  // 打开 AI 配置
  document.getElementById("openAiConfigBtn")?.addEventListener("click", openAiConfigSheet);

  document.getElementById("saveAiConfigBtn")?.addEventListener("click", () => {
    state.aiConfig = {
      baseUrl: (document.getElementById("aiBaseUrlInput")?.value || "").trim(),
      apiKey: (document.getElementById("aiApiKeyInput")?.value || "").trim(),
      model: (document.getElementById("aiModelInput")?.value || "gpt-4o-mini").trim()
    };
    saveAiConfig(state.aiConfig);
    closeAllSheets();
    showToast("AI 接口配置已保存在本机");
  });

  // 备份导出与恢复（不含任何密钥）
  document.getElementById("exportBackupBtn")?.addEventListener("click", async () => {
    const data = await exportFullBackup({
      defaultAccent: state.prefs.defaultAccent,
      colorMode: state.prefs.colorMode
    });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `清词本备份_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("学习进度备份已导出");
  });

  const backupInput = document.getElementById("backupFileInput");
  document.getElementById("importBackupBtn")?.addEventListener("click", () => backupInput?.click());
  backupInput?.addEventListener("change", async () => {
    const file = backupInput.files?.[0];
    backupInput.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await importFullBackup(parsed);
      state.books = await listBooks();
      await switchBook(state.books[0].id);
      closeAllSheets();
      renderApp();
      showToast(`恢复成功：${res.bookCount} 本词书，共 ${res.wordCount} 词`);
    } catch (err) {
      showToast(`恢复失败：${err.message}`);
    }
  });

  // 自定义生词导入抽屉逻辑
  const txtInput = document.getElementById("txtFileInput");
  document.getElementById("pickTxtFileBtn")?.addEventListener("click", () => txtInput?.click());
  txtInput?.addEventListener("change", async () => {
    const file = txtInput.files?.[0];
    txtInput.value = "";
    if (!file) return;
    const content = await file.text();
    const area = document.getElementById("importTextarea");
    if (area) {
      area.value = area.value.trim() ? `${area.value.trim()}\n${content}` : content;
    }
    const nameInput = document.getElementById("newBookNameInput");
    if (nameInput && !nameInput.value.trim()) {
      nameInput.value = file.name.replace(/\.[^.]+$/, "");
    }
  });

  document.getElementById("importTargetOpts")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-target]");
    if (!btn) return;
    state.importTarget = btn.dataset.target;
    document.querySelectorAll("#importTargetOpts .opt-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.target === state.importTarget);
    });
    document.getElementById("newBookNameInput")?.classList.toggle("hidden", state.importTarget !== "new-book");
  });

  document.getElementById("importEnrichOpts")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-enrich]");
    if (!btn) return;
    state.importEnrichMode = btn.dataset.enrich;
    document.querySelectorAll("#importEnrichOpts .opt-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.enrich === state.importEnrichMode);
    });
    updateImportAiHint();
  });

  document.getElementById("confirmImportBtn")?.addEventListener("click", handleConfirmImport);
}

async function handleConfirmImport() {
  if (state.importing) return;
  const area = document.getElementById("importTextarea");
  const btn = document.getElementById("confirmImportBtn");
  const rawText = area?.value || "";

  const baselineWords = state.importTarget === "append" ? state.bookWords : [];
  const { toImport, skippedDuplicates } = parseImportText(rawText, baselineWords);

  if (toImport.length === 0) {
    showToast(
      skippedDuplicates.length > 0
        ? `全部 ${skippedDuplicates.length} 个词已存在于当前词书中`
        : "请先输入或选择要导入的英文生词"
    );
    return;
  }

  state.importing = true;
  if (btn) btn.disabled = true;

  try {
    const useAi = state.importEnrichMode === "ai" && Boolean(state.aiConfig.apiKey && state.aiConfig.baseUrl);
    const { entries, aiWarning } = await enrichImportedWords(toImport, {
      useAi,
      aiConfig: state.aiConfig,
      onProgress: ({ completed, total, mode }) => {
        if (btn) {
          btn.textContent =
            mode === "ai" ? `正在 AI 精编 (${completed}/${total})...` : `正在匹配离线词典 (${completed}/${total})...`;
        }
      }
    });

    if (state.importTarget === "new-book") {
      const bookName = document.getElementById("newBookNameInput")?.value || "";
      const { book } = await createBookWithWords(bookName, entries);
      state.books = await listBooks();
      await switchBook(book.id);
    } else {
      await appendWordsToBook(state.currentBookId, entries);
      state.bookWords = await getWordsByBook(state.currentBookId);
    }

    if (area) area.value = "";
    closeAllSheets();
    renderApp();

    const dupMsg = skippedDuplicates.length > 0 ? `（跳过重复 ${skippedDuplicates.length} 词）` : "";
    showToast(aiWarning || `成功导入 ${entries.length} 个生词${dupMsg}`, 2800);
  } catch (err) {
    showToast(`导入出错：${err.message}`);
  } finally {
    state.importing = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = "开始导入";
    }
  }
}

async function initApp() {
  bindGlobalSheetEvents();
  applyThemeAndDisplayPrefs();

  const books = await ensureBuiltinSeeded(async () => {
    const res = await fetch("./data/builtin-words.json");
    if (!res.ok) throw new Error("内置词库加载失败");
    return res.json();
  });

  state.books = books;
  const preferredBook = books.find((b) => b.id === state.prefs.lastBookId) || books[0];
  await switchBook(preferredBook.id);
  renderApp();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

initApp();
