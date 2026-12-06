// UI 共享运行态、本地偏好存取与通用 DOM 辅助原语（底层叶节点，不依赖任何视图模块）

import {
  GROUP_SIZE,
  SMART_SCOPE_META,
  VALID_FILTERS,
  computeStats,
  selectScopeWords
} from "../core/models.js";
import { getWordsByBook } from "../core/db.js";

const PREF_STORAGE_KEY = "memorize_words_prefs_v1";
const AI_STORAGE_KEY = "memorize_words_ai_v1";

let appRenderCallback = () => {};
let studyRenderCallback = () => {};

export function registerViewRenderers({ onAppRender, onStudyRender }) {
  if (typeof onAppRender === "function") appRenderCallback = onAppRender;
  if (typeof onStudyRender === "function") studyRenderCallback = onStudyRender;
}

export function requestAppRender() {
  appRenderCallback();
}

export function requestStudyRender() {
  studyRenderCallback();
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_STORAGE_KEY) || "{}");
    return {
      colorMode: saved.colorMode === "dark" ? "dark" : "light",
      defaultAccent: saved.defaultAccent === 1 ? 1 : 2,
      displayMode: ["show-all", "mask-cn", "mask-en"].includes(saved.displayMode)
        ? saved.displayMode
        : "mask-cn",
      defaultFilterMode: VALID_FILTERS.has(saved.defaultFilterMode) ? saved.defaultFilterMode : "todo",
      lastBookId: saved.lastBookId || ""
    };
  } catch {
    return {
      colorMode: "light",
      defaultAccent: 2,
      displayMode: "mask-cn",
      defaultFilterMode: "todo",
      lastBookId: ""
    };
  }
}

export function savePreferences(prefs) {
  try {
    localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function loadAiConfig() {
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

export function saveAiConfig(cfg) {
  try {
    localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export const state = {
  prefs: loadPreferences(),
  aiConfig: loadAiConfig(),
  books: [],
  currentBookId: "",
  bookWords: [],

  // 视图路由：'home' | 'study' | 'quiz'
  view: "home",
  homeScrollTop: 0,

  // 当前刷词上下文：type = 'group' | 'smart-mastered' | 'smart-unmastered' | 'smart-unmarked' | 'smart-starred'
  studyScope: { type: "group", groupIndex: 1, title: "Group 1" },
  sortMode: "origin",
  filterMode: "todo",
  randomRankMap: null,

  // 组内纯英点亮自测会话状态
  quizSession: null,

  // 当前卡片局部展开与遮罩揭开集合（仅视图瞬态，不污染持久化数据）
  cnRevealedSet: new Set(),
  enRevealedSet: new Set(),
  expandedSet: new Set(),

  // 导入表单状态
  importTarget: "append",
  importEnrichMode: "offline",
  importing: false,

  // 正在查看详情与单点 AI 精编的词条 ID
  activeDetailWordId: null,
  enrichingSingleWordId: null
};

function getScrollEl() {
  const sc = document.getElementById("scrollContainer");
  if (window.innerWidth >= 520 && sc) return sc;
  return document.scrollingElement || document.documentElement;
}

export function setScrollTop(val) {
  const el = getScrollEl();
  if (el) el.scrollTop = val;
}

export function getScrollTop() {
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

export function applyThemeAndDisplayPrefs() {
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

export function getCurrentBook() {
  return state.books.find((b) => b.id === state.currentBookId) || state.books[0] || null;
}

export function getScopeBaseWords() {
  return selectScopeWords(state.bookWords, state.studyScope, GROUP_SIZE);
}

export function formatStudyHeaderSub(scope, stats) {
  if (scope && SMART_SCOPE_META[scope.type]) {
    if (scope.type === "smart-starred" && stats.total > 0) {
      return `共 ${stats.total} 词 · 已掌握 ${stats.mastered} · 待攻克 ${stats.todo}`;
    }
    return `当前词书共 ${stats.total} 词`;
  }
  return `待攻克 ${stats.todo} · 已掌握 ${stats.mastered} · 共 ${stats.total}`;
}

export function resetStudyTransientMasks() {
  state.cnRevealedSet.clear();
  state.enRevealedSet.clear();
  state.expandedSet.clear();
}

export async function switchBook(bookId) {
  state.currentBookId = bookId;
  state.prefs.lastBookId = bookId;
  savePreferences(state.prefs);
  state.bookWords = await getWordsByBook(bookId);
  state.view = "home";
  state.homeScrollTop = 0;
}

export function closeAllSheets() {
  document.getElementById("sheetBackdrop")?.classList.remove("open");
  document.querySelectorAll(".bottom-sheet").forEach((s) => s.classList.remove("open"));
}

export function openSheetById(id) {
  document.querySelectorAll(".bottom-sheet").forEach((s) => s.classList.remove("open"));
  document.getElementById("sheetBackdrop")?.classList.add("open");
  document.getElementById(id)?.classList.add("open");
}

export function updateStudyHeaderAndFilterCounts() {
  const scopeWords = getScopeBaseWords();
  const stats = computeStats(scopeWords);
  const sub = document.getElementById("studyHeaderStats");
  if (sub) {
    sub.textContent = formatStudyHeaderSub(state.studyScope, stats);
  }

  const isSmartStudy = state.view === "study" && Boolean(SMART_SCOPE_META[state.studyScope.type]);
  document.getElementById("filterModeGroup")?.classList.toggle("hidden", isSmartStudy);

  const filterBasisStats = state.view === "home" ? computeStats(state.bookWords) : stats;
  const activeFilterKey = state.view === "home" ? state.prefs.defaultFilterMode : state.filterMode;

  const counts = {
    todo: filterBasisStats.todo,
    unmastered: filterBasisStats.unmastered,
    mastered: filterBasisStats.mastered,
    all: filterBasisStats.total,
    starred: filterBasisStats.starred
  };
  const labels = {
    todo: "待攻克",
    unmastered: "未掌握",
    mastered: "已掌握",
    all: "全部",
    starred: "已收藏"
  };
  document.querySelectorAll("#filterModeOpts .opt-pill").forEach((btn) => {
    const key = btn.dataset.filter;
    if (!labels[key]) return;
    btn.innerHTML = `${labels[key]}<span class="opt-count">${counts[key] ?? 0}</span>`;
    btn.classList.toggle("active", activeFilterKey === key);
  });
  document.querySelectorAll("#studyQuickTabs [data-quick-filter]").forEach((btn) => {
    const key = btn.dataset.quickFilter;
    if (!labels[key]) return;
    btn.textContent = `${labels[key]} ${stats[key === "all" ? "total" : key] ?? 0}`;
    btn.classList.toggle("active", state.filterMode === key);
  });
  document.querySelectorAll("#sortModeOpts .opt-pill").forEach((btn) => {
    btn.classList.toggle("active", state.sortMode === btn.dataset.sort);
  });
}
