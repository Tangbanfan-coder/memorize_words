// 组内纯英点亮自测视图 (GroupQuizView)：整组原序词块点选高亮与原子批量结算

import { batchUpdateWordStatuses } from "../core/db.js";
import { stopAudio } from "../services/audio.js";
import {
  state,
  escapeHtml,
  showToast,
  setScrollTop,
  getScopeBaseWords,
  resetStudyTransientMasks,
  closeAllSheets,
  requestAppRender
} from "./state.js";

export function startGroupQuiz() {
  stopAudio();
  closeAllSheets();
  const scopeWords = getScopeBaseWords();
  if (scopeWords.length === 0) {
    showToast("当前组暂无单词");
    return;
  }
  const masteredIds = new Set(scopeWords.filter((w) => w.status === "mastered").map((w) => w.id));
  state.quizSession = { masteredIds };
  state.view = "quiz";
  requestAppRender();
  setScrollTop(0);
}

function updateQuizLiveCounts() {
  const scopeWords = getScopeBaseWords();
  const total = scopeWords.length;
  const litCount = state.quizSession ? state.quizSession.masteredIds.size : 0;
  const todoCount = total - litCount;

  const headerSub = document.getElementById("quizHeaderStats");
  if (headerSub) {
    headerSub.textContent = `已点亮 ${litCount} / ${total} · 待攻克 ${todoCount}`;
  }
  const bottomBtn = document.getElementById("finishQuizBottomBtn");
  if (bottomBtn) {
    bottomBtn.textContent = `✓ 结束自测（已掌握 ${litCount} · 未掌握 ${todoCount}）`;
  }
}

export function renderQuizView() {
  const mount = document.getElementById("mainMount");
  if (!mount) return;

  const scopeWords = getScopeBaseWords();
  if (!state.quizSession) {
    state.quizSession = {
      masteredIds: new Set(scopeWords.filter((w) => w.status === "mastered").map((w) => w.id))
    };
  }

  const { masteredIds } = state.quizSession;
  const total = scopeWords.length;
  const litCount = masteredIds.size;
  const todoCount = total - litCount;

  const chipsHtml = scopeWords
    .map((item, idx) => {
      const isLit = masteredIds.has(item.id);
      const spanFull = item.word.length >= 19 || item.word.split(" ").length >= 4;
      return `
        <button
          class="quiz-chip ${isLit ? "is-lit" : ""} ${spanFull ? "span-full" : ""}"
          data-quiz-id="${escapeHtml(item.id)}"
          type="button"
        >
          <span class="quiz-chip-idx">${idx + 1}</span>
          <span class="quiz-chip-word">${escapeHtml(item.word)}</span>
          <span class="quiz-chip-check">✓</span>
        </button>
      `;
    })
    .join("");

  mount.innerHTML = `
    <div class="quiz-view">
      <div class="quiz-banner">
        <div class="quiz-banner-text">
          点击认识的单词<strong>点亮归入已掌握</strong>，再次点击可取消点亮；结束时未点亮词统一归入未掌握。
        </div>
        <button class="secondary-btn" id="quizClearAllBtn" type="button" style="flex-shrink:0; padding:6px 10px;">
          全部熄灭
        </button>
      </div>
      <div class="quiz-grid" id="quizGridMount">
        ${chipsHtml}
      </div>
    </div>
    <div class="quiz-finish-bar">
      <button class="quiz-finish-btn" id="finishQuizBottomBtn" type="button">
        ✓ 结束自测（已掌握 ${litCount} · 未掌握 ${todoCount}）
      </button>
    </div>
  `;

  document.getElementById("quizGridMount")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-quiz-id]");
    if (!chip || !state.quizSession) return;
    const wordId = chip.dataset.quizId;
    const nextLit = !state.quizSession.masteredIds.has(wordId);
    if (nextLit) state.quizSession.masteredIds.add(wordId);
    else state.quizSession.masteredIds.delete(wordId);
    chip.classList.toggle("is-lit", nextLit);
    updateQuizLiveCounts();
  });

  document.getElementById("quizClearAllBtn")?.addEventListener("click", () => {
    if (!state.quizSession) return;
    state.quizSession.masteredIds.clear();
    document.querySelectorAll("#quizGridMount .quiz-chip").forEach((el) => el.classList.remove("is-lit"));
    updateQuizLiveCounts();
  });

  document.getElementById("finishQuizBottomBtn")?.addEventListener("click", finishGroupQuiz);
}

export async function finishGroupQuiz() {
  if (!state.quizSession) return;
  const scopeWords = getScopeBaseWords();
  const { masteredIds } = state.quizSession;

  let litCount = 0;
  let unlitCount = 0;
  const updates = scopeWords.map((w) => {
    const nextStatus = masteredIds.has(w.id) ? "mastered" : "unmastered";
    w.status = nextStatus;
    if (nextStatus === "mastered") litCount++;
    else unlitCount++;
    return { id: w.id, status: nextStatus };
  });

  await batchUpdateWordStatuses(updates);

  state.quizSession = null;
  state.view = "study";
  if (state.studyScope.type === "group") {
    state.filterMode = state.prefs.defaultFilterMode || "todo";
  }
  resetStudyTransientMasks();
  requestAppRender();
  setScrollTop(0);
  showToast(`自测完成：已掌握 ${litCount} 词，${unlitCount} 词归入未掌握`, 2600);
}
