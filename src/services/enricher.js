// 自定义生词导入双层补全服务：
// Tier 1: 本地离线高频词典毫秒级查词（含基础词形还原兜底与正面/详情释义自动分层）
// Tier 2: 可选用户自配 OpenAI 兼容接口精编（自动补全精简核心义、考试常见熟词僻义、延伸释义、派生词族、常见词组与双语例句）

import {
  cleanPhonetic,
  normalizeAudioQuery,
  parsePosLine,
  splitConciseAndExtraMeanings
} from "../core/models.js";

let cachedOfflineDict = null;

export async function loadOfflineDictionary(url = "./data/offline-dict.json", fetchImpl = fetch) {
  if (cachedOfflineDict) return cachedOfflineDict;
  try {
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    cachedOfflineDict = await res.json();
    return cachedOfflineDict;
  } catch {
    return {};
  }
}

/**
 * 基础英文词形还原候选生成（复数、过去式、进行时、副词后缀）
 */
export function getStemCandidates(word) {
  const lower = String(word || "").trim().toLowerCase();
  const candidates = [];
  if (!lower || lower.includes(" ")) return candidates;

  if (lower.endsWith("ies") && lower.length > 4) candidates.push(lower.slice(0, -3) + "y");
  if (lower.endsWith("ied") && lower.length > 4) candidates.push(lower.slice(0, -3) + "y");
  if (lower.endsWith("es") && lower.length > 4) {
    candidates.push(lower.slice(0, -2));
    candidates.push(lower.slice(0, -1));
  }
  if (lower.endsWith("s") && !lower.endsWith("ss") && lower.length > 3) {
    candidates.push(lower.slice(0, -1));
  }
  if (lower.endsWith("ed") && lower.length > 4) {
    candidates.push(lower.slice(0, -2));
    candidates.push(lower.slice(0, -1));
    if (lower.length > 5 && lower.at(-3) === lower.at(-4)) {
      candidates.push(lower.slice(0, -3));
    }
  }
  if (lower.endsWith("ing") && lower.length > 5) {
    candidates.push(lower.slice(0, -3));
    candidates.push(lower.slice(0, -3) + "e");
    if (lower.length > 6 && lower.at(-4) === lower.at(-5)) {
      candidates.push(lower.slice(0, -4));
    }
  }
  if (lower.endsWith("ly") && lower.length > 4) {
    candidates.push(lower.slice(0, -2));
    if (lower.endsWith("ily") && lower.length > 5) {
      candidates.push(lower.slice(0, -3) + "y");
    }
  }

  return [...new Set(candidates)];
}

/**
 * 在离线词典对象中查找词条
 * 词典紧凑格式：{ [lowerWord]: { u?: ukIpa, a?: usIpa, t: ["n. ...", "v. ..."] } }
 */
export function lookupInOfflineDict(item, dict = {}) {
  const word = String(item.word || "").trim();
  const lower = word.toLowerCase();
  const cleanedKey = lower.replace(/\.\.\.|…/g, "").replace(/\s+/g, " ").trim();

  let hit = dict[lower] || dict[cleanedKey] || null;
  let matchedStem = "";

  if (!hit) {
    for (const stem of getStemCandidates(lower)) {
      if (dict[stem]) {
        hit = dict[stem];
        matchedStem = stem;
        break;
      }
    }
  }

  const uk = cleanPhonetic(hit?.u || hit?.a || "");
  const us = cleanPhonetic(hit?.a || hit?.u || "");

  let meanings = item.customMeanings || null;
  let extraMeanings = [];

  if (!meanings && hit && Array.isArray(hit.t) && hit.t.length > 0) {
    const rawParsed = hit.t.map((line) => parsePosLine(line)).filter(Boolean);
    const split = splitConciseAndExtraMeanings(rawParsed);
    meanings = split.meanings;
    extraMeanings = split.extraMeanings;
  }

  const isPhrase = word.includes(" ");
  if (!meanings || meanings.length === 0) {
    meanings = [
      {
        pos: isPhrase ? "phr." : "",
        text: "本地精简词典暂未收录，可在设置中启用 AI 补全或手动编辑释义",
        uncommon: false
      }
    ];
  }

  return {
    word,
    uk: matchedStem ? "" : uk,
    us: matchedStem ? "" : us,
    audioQuery: normalizeAudioQuery(word),
    meanings,
    extraMeanings,
    derivatives: [],
    phrases: [],
    note: matchedStem ? `离线词库自动关联词根「${matchedStem}」释义` : "",
    examples: [],
    matchedOffline: Boolean(hit) || Boolean(item.customMeanings)
  };
}

/**
 * 规范化用户填写的 OpenAI 兼容 Base URL
 */
export function resolveChatCompletionsUrl(baseUrl) {
  const trimmed = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  if (/\/v\d+$/.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

function extractJsonArray(rawContent) {
  const text = String(rawContent || "").trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf("[");
  const end = candidate.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("模型返回内容未包含有效 JSON 数组");
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

async function enrichBatchWithAI(batchItems, aiConfig, fetchImpl = fetch) {
  const endpoint = resolveChatCompletionsUrl(aiConfig.baseUrl);
  if (!endpoint || !aiConfig.apiKey) {
    throw new Error("未配置完整的 AI 接口地址或 API Key");
  }

  const model = String(aiConfig.model || "gpt-4o-mini").trim();
  const wordListPayload = batchItems.map((it) =>
    it.customMeanings
      ? `${it.word} (用户指定释义参考: ${it.customMeanings.map((m) => m.text).join("；")})`
      : it.word
  );

  const systemPrompt = [
    "你是一名面向考研、雅思、托福与外刊阅读的专业英语词典编纂专家。请将输入的英文单词或短语列表精编为 JSON 数组返回。",
    "严格遵守以下字段规范（数组顺序必须与输入一致）：",
    "1. word: 原输入单词或短语。",
    "2. uk / us: 英式/美式国际音标（纯音标字符，不含 [] 或 //）。",
    "3. audioQuery: 仅当短语含 ... / oneself / sb. / sth. 时填自然可读英文短语，否则省略。",
    "4. meanings: 正面卡片遮罩核对用的【极简核心义 + 必考熟词僻义】数组 [{pos, text, uncommon}]。",
    "   - 必须短促精炼（每项 <= 15 字，总计 1~3 项），供用户揭开遮罩 1 秒内扫读确认，禁止堆砌冗长词典解释句！",
    "   - 若存在考研/雅思/外刊高频熟词僻义（如 yield 产出/屈服、fine 罚金/纤细的、board 董事会/食宿、address 解决处理、account 解释说明、spot 认出、project 预测投射等），必须单独列出或包含该僻义并设 uncommon: true。",
    "5. extraMeanings: 详情抽屉展示的【延伸与补充释义】数组 [{pos, text}]，收录次常见义项、引申义或细分用法（0~3 项，无则 []）。",
    "6. derivatives: 详情抽屉展示的【其余词性派生词】数组 [{word, pos, cn}]，列出该词高频同根名/动/形/副词形式及简明中文释义（1~4 项；若输入本身为多词短语或无常见派生词则填 []）。",
    "7. phrases: 详情抽屉展示的【常见词组与固定搭配】数组 [{phrase, cn}]，列出真题与外刊高频搭配及中文释义（如 account -> account for: 占…比例；解释说明，1~4 项；若输入本身已是短语或无固定搭配则填 []）。",
    "8. note: 1 句精炼记忆点拨（词根拆解、易混辨析或僻义用法提示，无则空串）。",
    "9. examples: 【地道双语例句】数组 [{en, cn}]（1~2 句，英文短句必须附带准确自然的中文翻译 cn，禁止漏掉中文翻译；若有僻义或重点搭配优先在例句中体现）。",
    "仅输出纯 JSON 数组，不要输出任何额外说明文字。"
  ].join("\n");

  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${aiConfig.apiKey.trim()}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify(wordListPayload) }
      ]
    })
  });

  if (!res.ok) {
    throw new Error(`AI 接口响应异常 (HTTP ${res.status})`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  const parsed = extractJsonArray(content);
  if (!Array.isArray(parsed)) {
    throw new Error("AI 返回格式非数组");
  }
  return parsed;
}

/**
 * 批量补全导入词条（离线词典兜底 + 可选 AI 批量精编）
 */
export async function enrichImportedWords(
  items,
  {
    useAi = false,
    aiConfig = null,
    offlineDict = null,
    fetchImpl = fetch,
    onProgress = () => {}
  } = {}
) {
  const dict = offlineDict || (await loadOfflineDictionary("./data/offline-dict.json", fetchImpl));
  const total = items.length;
  const results = items.map((item) => lookupInOfflineDict(item, dict));

  if (!useAi || !aiConfig?.apiKey || !aiConfig?.baseUrl || total === 0) {
    onProgress({ completed: total, total, mode: "offline" });
    return { entries: results, aiWarning: "" };
  }

  const BATCH_SIZE = 10;
  let aiWarning = "";

  for (let start = 0; start < total; start += BATCH_SIZE) {
    const slice = items.slice(start, start + BATCH_SIZE);
    onProgress({ completed: start, total, mode: "ai" });

    try {
      const aiEntries = await enrichBatchWithAI(slice, aiConfig, fetchImpl);
      const byLower = new Map(
        aiEntries
          .filter((x) => x && x.word)
          .map((x) => [String(x.word).trim().toLowerCase(), x])
      );

      for (let offset = 0; offset < slice.length; offset++) {
        const idx = start + offset;
        const origWord = slice[offset].word;
        const aiHit = byLower.get(origWord.toLowerCase()) || aiEntries[offset];
        if (aiHit && Array.isArray(aiHit.meanings) && aiHit.meanings.length > 0) {
          results[idx] = {
            word: origWord,
            uk: cleanPhonetic(aiHit.uk || results[idx].uk),
            us: cleanPhonetic(aiHit.us || results[idx].us),
            audioQuery: normalizeAudioQuery(origWord, aiHit.audioQuery),
            meanings: slice[offset].customMeanings || aiHit.meanings,
            extraMeanings: Array.isArray(aiHit.extraMeanings) ? aiHit.extraMeanings : [],
            derivatives: Array.isArray(aiHit.derivatives) ? aiHit.derivatives : [],
            phrases: Array.isArray(aiHit.phrases) ? aiHit.phrases : [],
            note: String(aiHit.note || results[idx].note || "").trim(),
            examples: Array.isArray(aiHit.examples)
              ? aiHit.examples.filter((ex) => ex && ex.en && ex.cn)
              : []
          };
        }
      }
    } catch (err) {
      aiWarning = `部分批次 AI 精编未成功（${err.message}），已自动使用内置离线词典补全。`;
    }
  }

  onProgress({ completed: total, total, mode: "ai" });
  return { entries: results, aiWarning };
}

/**
 * 针对单个已有词条调用 AI 深度精编刷新
 */
export async function enrichSingleWordWithAI(word, aiConfig, fetchImpl = fetch) {
  const aiEntries = await enrichBatchWithAI([{ word }], aiConfig, fetchImpl);
  const aiHit =
    aiEntries.find((x) => x && String(x.word || "").trim().toLowerCase() === word.toLowerCase()) ||
    aiEntries[0];

  if (!aiHit || !Array.isArray(aiHit.meanings) || aiHit.meanings.length === 0) {
    throw new Error("AI 未返回有效的词条释义结构");
  }

  return {
    uk: cleanPhonetic(aiHit.uk || ""),
    us: cleanPhonetic(aiHit.us || ""),
    audioQuery: normalizeAudioQuery(word, aiHit.audioQuery),
    meanings: aiHit.meanings,
    extraMeanings: Array.isArray(aiHit.extraMeanings) ? aiHit.extraMeanings : [],
    derivatives: Array.isArray(aiHit.derivatives) ? aiHit.derivatives : [],
    phrases: Array.isArray(aiHit.phrases) ? aiHit.phrases : [],
    note: String(aiHit.note || "").trim(),
    examples: Array.isArray(aiHit.examples) ? aiHit.examples.filter((ex) => ex && ex.en && ex.cn) : []
  };
}
