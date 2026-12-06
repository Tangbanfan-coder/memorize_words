// 词条详细释义半屏抽屉：分层展示（延伸释义/词组搭配/派生词/双语例句）、在线编辑与单点 AI 精编

import { parsePosLine } from "../core/models.js";
import { updateWordEntry } from "../core/db.js";
import { playWordAudio } from "../services/audio.js";
import { enrichSingleWordWithAI } from "../services/enricher.js";
import {
  state,
  escapeHtml,
  showToast,
  openSheetById,
  requestStudyRender
} from "./state.js";
import { openAiConfigSheet } from "./sheets.js";

export function openDetailSheet(item, editMode = false) {
  state.activeDetailWordId = item.id;
  const body = document.getElementById("detailBody");
  const titleEl = document.getElementById("detailSheetTitle");
  if (!body) return;

  if (editMode) {
    if (titleEl) titleEl.textContent = "编辑词条释义与搭配";
    const meaningsLines = item.meanings
      .map((m) => `${m.pos ? m.pos + " " : ""}${m.text}`)
      .join("\n");
    const extraLines = (item.extraMeanings || [])
      .map((m) => `${m.pos ? m.pos + " " : ""}${m.text}`)
      .join("\n");
    const phraseLines = (item.phrases || [])
      .map((p) => `${p.phrase} | ${p.cn}`)
      .join("\n");

    body.innerHTML = `
      <div class="setting-group">
        <div class="setting-label">单词 / 短语</div>
        <div style="font-weight:700; font-size:17px;">${escapeHtml(item.word)}</div>
      </div>
      <div class="setting-group">
        <div class="setting-label">正面遮罩核心释义（每行一条，建议精简）</div>
        <textarea id="editMeaningsInput" class="field-textarea" style="min-height:78px;">${escapeHtml(meaningsLines)}</textarea>
      </div>
      <div class="setting-group">
        <div class="setting-label">详情页延伸补充释义（选填，每行一条）</div>
        <textarea id="editExtraMeaningsInput" class="field-textarea" style="min-height:66px;">${escapeHtml(extraLines)}</textarea>
      </div>
      <div class="setting-group">
        <div class="setting-label">常见词组搭配（选填，每行格式：account for | 占…比例；解释）</div>
        <textarea id="editPhrasesInput" class="field-textarea" style="min-height:66px;">${escapeHtml(phraseLines)}</textarea>
      </div>
      <div class="setting-group">
        <div class="setting-label">个人记忆与辨析笔记</div>
        <input type="text" id="editNoteInput" class="field-input" value="${escapeHtml(item.note)}" placeholder="添加词根或熟词僻义提醒" />
      </div>
      <div style="display:flex; gap:8px;">
        <button class="secondary-btn" style="flex:1;" id="cancelEditWordBtn" type="button">取消</button>
        <button class="full-btn" style="flex:2;" id="saveEditWordBtn" type="button">保存修改</button>
      </div>
    `;

    document.getElementById("cancelEditWordBtn")?.addEventListener("click", () => openDetailSheet(item, false));
    document.getElementById("saveEditWordBtn")?.addEventListener("click", async () => {
      const rawLines = document.getElementById("editMeaningsInput")?.value || "";
      const rawExtra = document.getElementById("editExtraMeaningsInput")?.value || "";
      const rawPhrases = document.getElementById("editPhrasesInput")?.value || "";
      const noteVal = document.getElementById("editNoteInput")?.value || "";

      const uncommonMap = new Map(item.meanings.map((m) => [m.text, Boolean(m.uncommon)]));
      const parsedMeanings = rawLines
        .split(/\r?\n/)
        .map((line) => {
          const parsed = parsePosLine(line);
          if (!parsed) return null;
          return { ...parsed, uncommon: uncommonMap.get(parsed.text) || false };
        })
        .filter(Boolean);

      if (parsedMeanings.length === 0) {
        showToast("请至少保留一条正面核心释义");
        return;
      }

      const parsedExtra = rawExtra
        .split(/\r?\n/)
        .map((line) => parsePosLine(line))
        .filter(Boolean)
        .map(({ pos, text }) => ({ pos, text }));

      const parsedPhrases = rawPhrases
        .split(/\r?\n/)
        .map((line) => {
          const match = line.match(/^([^|｜\t]+)[|｜\t]+(.+)$/);
          if (!match) return null;
          return { phrase: match[1].trim(), cn: match[2].trim() };
        })
        .filter(Boolean);

      const updated = await updateWordEntry(item.id, {
        userEdited: true,
        meanings: parsedMeanings,
        extraMeanings: parsedExtra,
        phrases: parsedPhrases,
        note: noteVal.trim()
      });
      if (updated) {
        const idx = state.bookWords.findIndex((w) => w.id === item.id);
        if (idx >= 0) state.bookWords[idx] = updated;
        if (state.view === "study") requestStudyRender();
        openDetailSheet(updated, false);
        showToast("词条已更新");
      }
    });
    return;
  }

  if (titleEl) titleEl.textContent = "详细释义与搭配";
  const ukLabel = item.uk ? `[${escapeHtml(item.uk)}]` : "🔊";
  const usLabel = item.us ? `[${escapeHtml(item.us)}]` : "🔊";
  const isAiBusy = state.enrichingSingleWordId === item.id;

  const extraMeanings = item.extraMeanings || [];
  const phrases = item.phrases || [];
  const derivatives = item.derivatives || [];

  body.innerHTML = `
    <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px; flex-wrap:wrap;">
      <div class="detail-headword">${escapeHtml(item.word)}</div>
      <div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">
        <button class="phonetic-pill" id="detailPlayUkBtn" type="button">🇬🇧 英 ${ukLabel}</button>
        <button class="phonetic-pill" id="detailPlayUsBtn" type="button">🇺🇸 美 ${usLabel}</button>
        <button class="secondary-btn" id="detailAiEnrichBtn" type="button" style="padding:4px 8px; font-size:11.5px;" ${isAiBusy ? "disabled" : ""}>
          ${isAiBusy ? "精编中..." : "✨ AI精编"}
        </button>
        <button class="secondary-btn" id="detailEditBtn" type="button" style="padding:4px 8px; font-size:11.5px;">✏️ 编辑</button>
      </div>
    </div>

    <div style="margin-top:9px; display:flex; flex-direction:column; gap:5px;">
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
      extraMeanings.length > 0
        ? `
      <div class="detail-section">
        <div class="detail-sec-title">📖 延伸与补充释义</div>
        <div style="display:flex; flex-direction:column; gap:4px;">
          ${extraMeanings
            .map(
              (m) => `
              <div class="cn-line" style="font-size:13px; color:var(--text-secondary);">
                ${m.pos ? `<span class="pos-badge">${escapeHtml(m.pos)}</span>` : ""}
                <span>${escapeHtml(m.text)}</span>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `
        : ""
    }

    ${
      phrases.length > 0
        ? `
      <div class="detail-section">
        <div class="detail-sec-title">🔗 常见词组与固定搭配</div>
        <div class="detail-kv-list">
          ${phrases
            .map(
              (p) => `
              <div class="detail-kv-row">
                <span class="detail-kv-en">${escapeHtml(p.phrase)}</span>
                <span class="detail-kv-cn">${escapeHtml(p.cn)}</span>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `
        : ""
    }

    ${
      derivatives.length > 0
        ? `
      <div class="detail-section">
        <div class="detail-sec-title">🌿 单词其余词性形式（派生词）</div>
        <div class="detail-kv-list">
          ${derivatives
            .map(
              (d) => `
              <div class="detail-kv-row">
                <span class="detail-kv-en">${escapeHtml(d.word)} ${d.pos ? `<span class="pos-badge" style="font-weight:500;">${escapeHtml(d.pos)}</span>` : ""}</span>
                <span class="detail-kv-cn">${escapeHtml(d.cn)}</span>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `
        : ""
    }

    ${
      item.note
        ? `
      <div class="detail-section">
        <div class="detail-sec-title">💡 记忆与辨析提示</div>
        <div style="font-size:13px; line-height:1.55; color:var(--text-secondary);">${escapeHtml(item.note)}</div>
      </div>
    `
        : ""
    }

    ${
      item.examples && item.examples.length > 0
        ? `
      <div class="detail-section">
        <div class="detail-sec-title">📝 语境双语例句</div>
        <div>
          ${item.examples
            .map(
              (ex) => `
              <div class="example-box">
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
  document.getElementById("detailAiEnrichBtn")?.addEventListener("click", () => handleSingleWordAiEnrich(item));

  openSheetById("detailSheet");
}

async function handleSingleWordAiEnrich(item) {
  if (!state.aiConfig.apiKey || !state.aiConfig.baseUrl) {
    showToast("请先配置本地 AI 接口与 API Key");
    openAiConfigSheet();
    return;
  }
  if (state.enrichingSingleWordId) return;

  state.enrichingSingleWordId = item.id;
  openDetailSheet(item, false);

  try {
    const patch = await enrichSingleWordWithAI(item.word, state.aiConfig);
    const updated = await updateWordEntry(item.id, {
      ...patch,
      uk: patch.uk || item.uk,
      us: patch.us || item.us
    });
    if (updated) {
      const idx = state.bookWords.findIndex((w) => w.id === item.id);
      if (idx >= 0) state.bookWords[idx] = updated;
      state.enrichingSingleWordId = null;
      if (state.view === "study") requestStudyRender();
      if (state.activeDetailWordId === item.id) {
        openDetailSheet(updated, false);
      }
      showToast(`已完成「${item.word}」AI 深度精编`);
      return;
    }
  } catch (err) {
    showToast(`AI 精编失败：${err.message}`);
  }

  state.enrichingSingleWordId = null;
  const latest = state.bookWords.find((w) => w.id === item.id) || item;
  if (state.activeDetailWordId === item.id) {
    openDetailSheet(latest, false);
  }
}
