// 清爽原韵移动端 PWA 顶层入口：顶栏路由、三视图分发（Home / Study / Quiz）与 Service Worker 生命周期接管

import { computeStats } from "../core/models.js";
import { ensureBuiltinSeeded } from "../core/db.js";
import { stopAudio } from "../services/audio.js";
import {
  state,
  escapeHtml,
  showToast,
  setScrollTop,
  applyThemeAndDisplayPrefs,
  getCurrentBook,
  getScopeBaseWords,
  formatStudyHeaderSub,
  switchBook,
  registerViewRenderers
} from "./state.js";
import { renderHomeView } from "./home-view.js";
import { renderStudyView } from "./study-view.js";
import { renderQuizView, finishGroupQuiz } from "./quiz-view.js";
import {
  openSettingsSheet,
  openBookSheet,
  openImportSheet,
  bindGlobalSheetEvents
} from "./sheets.js";

export { showToast };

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
    return;
  }

  if (state.view === "quiz") {
    const scopeWords = getScopeBaseWords();
    const total = scopeWords.length;
    const litCount = state.quizSession ? state.quizSession.masteredIds.size : 0;
    header.innerHTML = `
      <div class="header-row">
        <button class="secondary-btn" id="cancelQuizBtn" type="button" style="padding:6px 10px;">取消</button>
        <div class="header-center">
          <div class="header-title">${escapeHtml(state.studyScope.title)} · 自测</div>
          <div class="header-sub" id="quizHeaderStats">
            已点亮 ${litCount} / ${total} · 待攻克 ${total - litCount}
          </div>
        </div>
        <button class="primary-pill-btn" id="finishQuizTopBtn" type="button" style="background:var(--strip-mastered); box-shadow:none; padding:6px 11px;">
          结束自测
        </button>
      </div>
    `;
    document.getElementById("cancelQuizBtn")?.addEventListener("click", () => {
      state.quizSession = null;
      state.view = "study";
      renderApp();
    });
    document.getElementById("finishQuizTopBtn")?.addEventListener("click", finishGroupQuiz);
    return;
  }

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
          ${escapeHtml(formatStudyHeaderSub(state.studyScope, stats))}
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

export function renderApp() {
  applyThemeAndDisplayPrefs();
  renderHeader();
  if (state.view === "home") {
    renderHomeView();
  } else if (state.view === "quiz") {
    renderQuizView();
  } else {
    renderStudyView();
  }
}

async function initApp() {
  registerViewRenderers({
    onAppRender: renderApp,
    onStudyRender: renderStudyView
  });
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
    const hadController = Boolean(navigator.serviceWorker.controller);
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController && !refreshing) {
        refreshing = true;
        window.location.reload();
      }
    });
    navigator.serviceWorker
      .register("./sw.js", { updateViaCache: "none" })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  }
}

initApp();
