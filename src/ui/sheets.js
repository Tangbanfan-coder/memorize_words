// 全局底部半屏抽屉：显示与筛选设置、词书切换、TXT/粘贴生词导入、AI 配置与进度备份

import { createShuffledOrderMap, parseImportText } from "../core/models.js";
import {
  listBooks,
  getWordsByBook,
  appendWordsToBook,
  createBookWithWords,
  deleteBook,
  exportFullBackup,
  importFullBackup
} from "../core/db.js";
import { subscribeAudioState } from "../services/audio.js";
import { enrichImportedWords } from "../services/enricher.js";
import {
  state,
  escapeHtml,
  showToast,
  savePreferences,
  saveAiConfig,
  applyThemeAndDisplayPrefs,
  getScopeBaseWords,
  resetStudyTransientMasks,
  switchBook,
  closeAllSheets,
  openSheetById,
  updateStudyHeaderAndFilterCounts,
  requestAppRender,
  requestStudyRender
} from "./state.js";

export function openSettingsSheet() {
  updateStudyHeaderAndFilterCounts();
  openSheetById("settingsSheet");
}

export function openAiConfigSheet() {
  const baseEl = document.getElementById("aiBaseUrlInput");
  const keyEl = document.getElementById("aiApiKeyInput");
  const modelEl = document.getElementById("aiModelInput");
  if (baseEl) baseEl.value = state.aiConfig.baseUrl;
  if (keyEl) keyEl.value = state.aiConfig.apiKey;
  if (modelEl) modelEl.value = state.aiConfig.model || "gpt-4o-mini";
  openSheetById("aiConfigSheet");
}

export function openBookSheet() {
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
      requestAppRender();
      showToast("词书已删除");
      return;
    }

    const itemEl = e.target.closest("[data-select-book]");
    if (!itemEl) return;
    const bookId = itemEl.dataset.selectBook;
    await switchBook(bookId);
    closeAllSheets();
    requestAppRender();
  };

  openSheetById("bookSheet");
}

export function openImportSheet() {
  updateImportAiHint();
  openSheetById("importSheet");
}

function updateImportAiHint() {
  const hint = document.getElementById("importAiHint");
  if (!hint) return;
  if (state.importEnrichMode === "ai") {
    if (state.aiConfig.apiKey && state.aiConfig.baseUrl) {
      hint.innerHTML = `已配置 AI 模型 <strong>${escapeHtml(state.aiConfig.model || "gpt-4o-mini")}</strong>，导入时将自动精编核心义、考试常见僻义、延伸释义、常见词组、其余词性形式与双语例句。`;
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

export function bindGlobalSheetEvents() {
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
    if (state.view === "study") requestStudyRender();
  });

  // 设置面板：排序模式
  document.getElementById("sortModeOpts")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sort]");
    if (!btn) return;
    state.sortMode = btn.dataset.sort;
    state.randomRankMap = state.sortMode === "random" ? createShuffledOrderMap(getScopeBaseWords()) : null;
    if (state.view === "study") requestStudyRender();
    else updateStudyHeaderAndFilterCounts();
  });

  // 设置面板：筛选模式（组内同步记忆为默认筛选偏好；主页仅设置组内默认偏好）
  document.getElementById("filterModeOpts")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    if (state.view === "home") {
      state.prefs.defaultFilterMode = btn.dataset.filter;
      savePreferences(state.prefs);
      updateStudyHeaderAndFilterCounts();
      return;
    }
    if (state.studyScope.type !== "group") return;
    state.filterMode = btn.dataset.filter;
    state.prefs.defaultFilterMode = state.filterMode;
    savePreferences(state.prefs);
    if (state.view === "study") requestStudyRender();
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

  // 打开与保存 AI 配置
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
      colorMode: state.prefs.colorMode,
      defaultFilterMode: state.prefs.defaultFilterMode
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
      requestAppRender();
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
    requestAppRender();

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
