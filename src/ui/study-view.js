// 刷词列表页 (StudyView)：卡片渲染、中英遮罩揭晓、发音点读与单卡平滑折叠退场动画

import {
  GROUP_SIZE,
  SMART_SCOPE_META,
  computeStats,
  createShuffledOrderMap,
  filterAndSortWords,
  matchesFilterMode,
  matchesStudyScope
} from "../core/models.js";
import { updateWordEntry } from "../core/db.js";
import { playWordAudio, stopAudio } from "../services/audio.js";
import {
  state,
  escapeHtml,
  showToast,
  setScrollTop,
  getScrollTop,
  getScopeBaseWords,
  resetStudyTransientMasks,
  updateStudyHeaderAndFilterCounts,
  requestAppRender
} from "./state.js";
import { openDetailSheet } from "./detail-sheet.js";
import { startGroupQuiz } from "./quiz-view.js";

export function enterStudyScope(scope) {
  state.homeScrollTop = getScrollTop();
  state.studyScope = scope;
  state.filterMode = scope.type === "group" ? state.prefs.defaultFilterMode || "todo" : "all";
  state.sortMode = "origin";
  state.randomRankMap = null;
  state.quizSession = null;
  resetStudyTransientMasks();
  state.view = "study";
  requestAppRender();
  setScrollTop(0);
}

export function renderStudyView() {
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

  let toolbarHtml = "";
  const stats = computeStats(scopeWords);
  if (state.studyScope.type === "group") {
    toolbarHtml = `
      <div class="study-toolbar">
        <div class="filter-tabs" id="studyQuickTabs">
          <button class="filter-tab-btn ${state.filterMode === "todo" ? "active" : ""}" data-quick-filter="todo" type="button">待攻克 ${stats.todo}</button>
          <button class="filter-tab-btn ${state.filterMode === "mastered" ? "active" : ""}" data-quick-filter="mastered" type="button">已掌握 ${stats.mastered}</button>
          <button class="filter-tab-btn ${state.filterMode === "all" ? "active" : ""}" data-quick-filter="all" type="button">全部 ${stats.total}</button>
        </div>
        <button class="quiz-entry-btn" id="startGroupQuizBtn" type="button">🎯 开始自测</button>
      </div>
    `;
  }

  const smartMeta = SMART_SCOPE_META[state.studyScope.type];
  let emptyHtml = '<div class="empty-state">当前筛选条件下没有匹配的单词 ✨</div>';
  if (visibleWords.length === 0 && smartMeta) {
    emptyHtml = `
      <div class="group-done-card">
        <div style="font-size:15px; font-weight:650; color:var(--text-primary);">${escapeHtml(smartMeta.emptyText)}</div>
        <div class="group-done-actions" style="margin-top:12px;">
          <button class="secondary-btn" id="emptyBackHomeBtn" type="button">‹ 返回分组主页</button>
        </div>
      </div>
    `;
  } else if (visibleWords.length === 0 && state.filterMode === "todo" && scopeWords.length > 0) {
    emptyHtml = `
      <div class="group-done-card">
        <div style="font-size:28px; margin-bottom:6px;">🎉</div>
        <div style="font-size:16px; font-weight:700; color:var(--text-primary);">本组 ${scopeWords.length} 词已全部掌握！</div>
        <div style="font-size:12.5px; color:var(--text-secondary); margin-top:6px; line-height:1.5;">
          已掌握单词已自动从组内隐藏。想检验记忆或把忘掉的词退回待攻克，可随时自测或查看已掌握列表。
        </div>
        <div class="group-done-actions">
          <button class="quiz-entry-btn" id="emptyStartQuizBtn" type="button">🎯 开始自测复盘</button>
          <button class="secondary-btn" id="emptyShowMasteredBtn" type="button">👁 查看已掌握 (${stats.mastered})</button>
        </div>
      </div>
    `;
  }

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
    ${toolbarHtml}
    <div class="word-list" id="wordListMount">
      ${cardsHtml || emptyHtml}
      ${pagerHtml}
    </div>
    <div class="floating-bar">
      <button class="float-action" id="quickShuffleBtn" type="button">🔀 随机乱序</button>
      <div class="float-divider"></div>
      <button class="float-action" id="quickRemaskBtn" type="button">🙈 全部恢复遮罩</button>
    </div>
  `;

  document.getElementById("studyQuickTabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quick-filter]");
    if (!btn) return;
    state.filterMode = btn.dataset.quickFilter;
    renderStudyView();
  });

  document.getElementById("startGroupQuizBtn")?.addEventListener("click", startGroupQuiz);
  document.getElementById("emptyStartQuizBtn")?.addEventListener("click", startGroupQuiz);
  document.getElementById("emptyShowMasteredBtn")?.addEventListener("click", () => {
    state.filterMode = "mastered";
    renderStudyView();
  });
  document.getElementById("emptyBackHomeBtn")?.addEventListener("click", () => {
    stopAudio();
    state.view = "home";
    requestAppRender();
    requestAnimationFrame(() => setScrollTop(state.homeScrollTop));
  });

  document.getElementById("wordListMount")?.addEventListener("click", handleCardClick);

  document.getElementById("prevGroupBtn")?.addEventListener("click", () => {
    const prev = state.studyScope.groupIndex - 1;
    if (prev >= 1) {
      state.studyScope = { type: "group", groupIndex: prev, title: `Group ${prev}` };
      resetStudyTransientMasks();
      state.randomRankMap = null;
      requestAppRender();
      setScrollTop(0);
    }
  });

  document.getElementById("nextGroupBtn")?.addEventListener("click", () => {
    const next = state.studyScope.groupIndex + 1;
    state.studyScope = { type: "group", groupIndex: next, title: `Group ${next}` };
    resetStudyTransientMasks();
    state.randomRankMap = null;
    requestAppRender();
    setScrollTop(0);
  });

  document.getElementById("quickShuffleBtn")?.addEventListener("click", () => {
    state.sortMode = "random";
    state.randomRankMap = createShuffledOrderMap(getScopeBaseWords());
    renderStudyView();
    showToast("已随机打乱当前列表顺序");
  });

  document.getElementById("quickRemaskBtn")?.addEventListener("click", () => {
    resetStudyTransientMasks();
    renderStudyView();
    showToast("已恢复全部遮罩");
  });
}

export function animateRemoveCardFromList(cardEl, wordId) {
  if (!cardEl || cardEl.dataset.removing === "1") return;
  cardEl.dataset.removing = "1";

  // 停留 150ms 让用户看清左侧绿条/红条点亮反馈，随后平滑向右滑出并收拢高度
  setTimeout(() => {
    if (!cardEl.isConnected) return;
    const startHeight = cardEl.getBoundingClientRect().height;
    cardEl.style.animation = "none";
    cardEl.style.height = `${startHeight}px`;
    cardEl.style.opacity = "1";
    cardEl.style.transform = "translateX(0) scale(1)";
    cardEl.classList.add("is-collapsing");

    // 必须在挂载 .is-collapsing 过渡规则后强制同步布局，锁定过渡起点帧
    void cardEl.offsetHeight;

    cardEl.style.height = "0px";
    cardEl.style.marginBottom = "0px";
    cardEl.style.borderTopWidth = "0px";
    cardEl.style.borderBottomWidth = "0px";
    cardEl.style.opacity = "0";
    cardEl.style.transform = "translateX(28px) scale(0.96)";

    setTimeout(() => {
      state.cnRevealedSet.delete(wordId);
      state.enRevealedSet.delete(wordId);
      state.expandedSet.delete(wordId);
      cardEl.remove();

      const listEl = document.getElementById("wordListMount");
      if (!listEl) return;
      const remainingCards = listEl.querySelectorAll(".word-card");
      if (remainingCards.length === 0) {
        renderStudyView();
        return;
      }
      remainingCards.forEach((el, idx) => {
        const strip = el.querySelector(".status-strip");
        if (strip) strip.textContent = String(idx + 1);
      });
    }, 310);
  }, 150);
}

async function handleCardClick(e) {
  const cardEl = e.target.closest(".word-card");
  if (!cardEl) return;

  const wordId = cardEl.dataset.id;
  const item = state.bookWords.find((w) => w.id === wordId);
  if (!item) return;

  const actionEl = e.target.closest("[data-action]");
  if (!actionEl) {
    // 点击卡片左侧状态边条或非发音空白区时，展开/收起底部操作抽屉，便于随时改标「已掌握 / 未掌握 / 收藏」
    if (!e.target.closest(".card-drawer")) {
      const next = !state.expandedSet.has(wordId);
      if (next) state.expandedSet.add(wordId);
      else state.expandedSet.delete(wordId);
      cardEl.classList.toggle("is-expanded", next);
    }
    return;
  }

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
    if (cardEl.dataset.removing === "1") return;
    const targetVal = actionEl.dataset.statusVal;
    const nextStatus = item.status === targetVal ? "unmarked" : targetVal;
    item.status = nextStatus;
    cardEl.dataset.status = nextStatus;
    updateStudyHeaderAndFilterCounts();

    const shouldRemoveFromView =
      !matchesStudyScope(item, state.studyScope) ||
      !matchesFilterMode(item, state.filterMode);

    if (shouldRemoveFromView) {
      animateRemoveCardFromList(cardEl, wordId);
    }
    await updateWordEntry(wordId, { status: nextStatus });
    return;
  }

  if (action === "toggle-star") {
    if (cardEl.dataset.removing === "1") return;
    const nextStarred = !item.starred;
    item.starred = nextStarred;
    cardEl.classList.toggle("is-starred", nextStarred);
    updateStudyHeaderAndFilterCounts();

    const shouldRemoveFromView =
      !matchesStudyScope(item, state.studyScope) ||
      !matchesFilterMode(item, state.filterMode);

    if (shouldRemoveFromView) {
      animateRemoveCardFromList(cardEl, wordId);
    }
    await updateWordEntry(wordId, { starred: nextStarred });
    return;
  }

  if (action === "open-detail") {
    openDetailSheet(item);
  }
}
