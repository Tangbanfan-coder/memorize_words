// 核心纯逻辑模型：词条标准化、60词分组、筛选排序、自定义导入解析与去重

export const GROUP_SIZE = 60;
export const VALID_STATUSES = new Set(["unmarked", "unmastered", "mastered"]);
export const VALID_FILTERS = new Set(["todo", "all", "unmastered", "mastered", "starred"]);

export const SMART_SCOPE_META = Object.freeze({
  "smart-mastered": {
    type: "smart-mastered",
    statKey: "mastered",
    title: "已掌握",
    emptyText: "当前还没有标记为「已掌握」的单词"
  },
  "smart-unmastered": {
    type: "smart-unmastered",
    statKey: "unmastered",
    title: "未掌握",
    emptyText: "当前还没有标记为「未掌握」的单词"
  },
  "smart-unmarked": {
    type: "smart-unmarked",
    statKey: "unmarked",
    title: "待自测",
    emptyText: "当前没有「待自测」的单词"
  },
  "smart-starred": {
    type: "smart-starred",
    statKey: "starred",
    title: "已收藏",
    emptyText: "当前还没有收藏的单词"
  }
});

const POS_PREFIX_RE = /^([a-zA-Z]{1,6}\.(?:\/[a-zA-Z]{1,6}\.)?)\s*(.+)$/;
const POS_SUFFIX_RE = /^(.+?)\s*[（(]([a-zA-Z]{1,6}\.)[)）]$/;

/**
 * 将短语中的省略号、oneself/sb./sth. 转换为自然可朗读的英文查询串
 */
export function normalizeAudioQuery(word, explicitQuery = "") {
  if (explicitQuery && String(explicitQuery).trim()) {
    return String(explicitQuery).trim();
  }
  const raw = String(word || "").trim();
  if (!raw) return "";
  return raw
    .replace(/\.\.\.|…/g, " something ")
    .replace(/\boneself\b/gi, "yourself")
    .replace(/\bsb\.?\b/gi, "somebody")
    .replace(/\bsth\.?\b/gi, "something")
    .replace(/\s*\/\s*-\w+/g, "") // 如 utilize/-ise -> utilize
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 解析单行释义字符串为 { pos, text, uncommon }
 */
export function parsePosLine(rawText, defaultPos = "") {
  const cleaned = String(rawText || "").trim();
  if (!cleaned) return null;

  const prefixMatch = cleaned.match(POS_PREFIX_RE);
  if (prefixMatch) {
    return { pos: prefixMatch[1], text: prefixMatch[2].trim(), uncommon: false };
  }

  const suffixMatch = cleaned.match(POS_SUFFIX_RE);
  if (suffixMatch) {
    return { pos: suffixMatch[2], text: suffixMatch[1].trim(), uncommon: false };
  }

  return { pos: defaultPos, text: cleaned, uncommon: false };
}

/**
 * 清理音标字符串外围多余括号或斜杠
 */
export function cleanPhonetic(ipa) {
  return String(ipa || "")
    .trim()
    .replace(/^[\[\/]+|[\]\/]+$/g, "")
    .trim();
}

/**
 * 标准化词条结构，确保所有视图与存储层消费统一契约
 */
export function normalizeWordEntry(raw, bookId = "builtin-default", fallbackOrder = 1) {
  const word = String(raw?.word || "").trim();
  const order = Number.isFinite(Number(raw?.order)) ? Number(raw.order) : fallbackOrder;
  const id = raw?.id ? String(raw.id) : `${bookId}:${order}`;
  const status = VALID_STATUSES.has(raw?.status) ? raw.status : "unmarked";

  let meanings = [];
  if (Array.isArray(raw?.meanings)) {
    meanings = raw.meanings
      .map((m) => {
        if (typeof m === "string") return parsePosLine(m);
        if (m && typeof m === "object" && String(m.text || "").trim()) {
          return {
            pos: String(m.pos || "").trim(),
            text: String(m.text || "").trim(),
            uncommon: Boolean(m.uncommon)
          };
        }
        return null;
      })
      .filter(Boolean);
  }

  if (meanings.length === 0) {
    const isPhrase = word.includes(" ");
    meanings = [{ pos: isPhrase ? "phr." : "", text: "（待补充释义，可点击详细释义编辑）", uncommon: false }];
  }

  const extraMeanings = Array.isArray(raw?.extraMeanings)
    ? raw.extraMeanings
        .map((m) => {
          if (typeof m === "string") {
            const parsed = parsePosLine(m);
            return parsed ? { pos: parsed.pos, text: parsed.text } : null;
          }
          if (m && typeof m === "object" && String(m.text || "").trim()) {
            return {
              pos: String(m.pos || "").trim(),
              text: String(m.text || "").trim()
            };
          }
          return null;
        })
        .filter(Boolean)
    : [];

  const derivatives = Array.isArray(raw?.derivatives)
    ? raw.derivatives
        .map((d) => ({
          word: String(d?.word || "").trim(),
          pos: String(d?.pos || "").trim(),
          cn: String(d?.cn || d?.text || "").trim()
        }))
        .filter((d) => d.word.length > 0 && d.cn.length > 0)
    : [];

  const phrases = Array.isArray(raw?.phrases)
    ? raw.phrases
        .map((p) => ({
          phrase: String(p?.phrase || p?.en || "").trim(),
          cn: String(p?.cn || p?.text || "").trim()
        }))
        .filter((p) => p.phrase.length > 0 && p.cn.length > 0)
    : [];

  const examples = Array.isArray(raw?.examples)
    ? raw.examples
        .map((ex) => ({
          en: String(ex?.en || "").trim(),
          cn: String(ex?.cn || "").trim()
        }))
        .filter((ex) => ex.en.length > 0)
    : [];

  return {
    id,
    bookId: String(raw?.bookId || bookId),
    order,
    word,
    uk: cleanPhonetic(raw?.uk),
    us: cleanPhonetic(raw?.us),
    audioQuery: normalizeAudioQuery(word, raw?.audioQuery),
    status,
    starred: Boolean(raw?.starred),
    userEdited: Boolean(raw?.userEdited),
    meanings,
    extraMeanings,
    derivatives,
    phrases,
    note: String(raw?.note || "").trim(),
    examples
  };
}

/**
 * 按括号外分号/逗号切分原始词典义项，将精简核心义留在正面，冗长延伸义归入详情页
 */
export function splitConciseAndExtraMeanings(rawMeanings) {
  if (!Array.isArray(rawMeanings) || rawMeanings.length === 0) {
    return { meanings: [], extraMeanings: [] };
  }

  const splitOutsideParens = (str) => {
    const parts = [];
    let buf = "";
    let depth = 0;
    for (const ch of String(str || "")) {
      if (ch === "(" || ch === "（" || ch === "[") depth++;
      else if ((ch === ")" || ch === "）" || ch === "]") && depth > 0) depth--;

      if (depth === 0 && (ch === "；" || ch === ";" || ch === "，" || ch === ",")) {
        if (buf.trim()) parts.push(buf.trim());
        buf = "";
      } else {
        buf += ch;
      }
    }
    if (buf.trim()) parts.push(buf.trim());
    return parts;
  };

  const concise = [];
  const extra = [];

  rawMeanings.slice(0, 3).forEach((m, idx) => {
    const pos = String(m?.pos || "").trim();
    const uncommon = Boolean(m?.uncommon);
    const segments = splitOutsideParens(m?.text || "");
    if (segments.length === 0) return;

    const head = [];
    const tail = [];
    let charCount = 0;

    for (const seg of segments) {
      const limit = idx === 0 ? 18 : 14;
      if (head.length === 0 || (head.length < 3 && seg.length <= 9 && charCount + seg.length <= limit)) {
        head.push(seg);
        charCount += seg.length;
      } else {
        tail.push(seg);
      }
    }

    if (concise.length < 2 || uncommon) {
      concise.push({ pos, text: head.join("；"), uncommon });
      if (tail.length > 0) {
        extra.push({ pos, text: tail.join("；") });
      }
    } else {
      extra.push({ pos, text: segments.join("；") });
    }
  });

  for (const rest of rawMeanings.slice(3)) {
    if (rest?.text) {
      extra.push({ pos: String(rest.pos || "").trim(), text: String(rest.text).trim() });
    }
  }

  return { meanings: concise, extraMeanings: extra };
}

/**
 * 统计一组词条的各状态数量
 */
export function computeStats(words) {
  let mastered = 0;
  let unmastered = 0;
  let unmarked = 0;
  let starred = 0;

  for (const w of words) {
    if (w.status === "mastered") mastered++;
    else if (w.status === "unmastered") unmastered++;
    else unmarked++;
    if (w.starred) starred++;
  }

  return {
    total: words.length,
    todo: unmastered + unmarked,
    mastered,
    unmastered,
    unmarked,
    starred
  };
}

/**
 * 按固定每组数量（默认 60 词）切分分组，组号与统计实时派生，避免冗余存储状态不同步
 */
export function sliceIntoGroups(words, groupSize = GROUP_SIZE) {
  const sorted = [...words].sort((a, b) => a.order - b.order);
  const groups = [];

  for (let i = 0; i < sorted.length; i += groupSize) {
    const chunk = sorted.slice(i, i + groupSize);
    const groupIndex = groups.length + 1;
    const stats = computeStats(chunk);
    groups.push({
      index: groupIndex,
      id: `group-${groupIndex}`,
      title: `Group ${groupIndex}`,
      rangeLabel: `${i + 1}–${i + chunk.length}`,
      ...stats,
      words: chunk
    });
  }

  return groups;
}

/**
 * 生成稳定的洗牌 ID 顺序列表（Fisher-Yates）
 */
export function createShuffledOrderMap(words, rng = Math.random) {
  const ids = words.map((w) => w.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  const rank = new Map();
  ids.forEach((id, idx) => rank.set(id, idx));
  return rank;
}

/**
 * 判断单个词条是否属于指定的刷词作用域（60词分组或主页四类状态词集）
 */
export function matchesStudyScope(word, scope) {
  if (!word || !scope) return false;
  switch (scope.type) {
    case "smart-mastered":
      return word.status === "mastered";
    case "smart-unmastered":
      return word.status === "unmastered";
    case "smart-unmarked":
      return word.status === "unmarked";
    case "smart-starred":
      return Boolean(word.starred);
    default:
      return true;
  }
}

/**
 * 提取指定刷词作用域下的基准词条集合
 */
export function selectScopeWords(words, scope, groupSize = GROUP_SIZE) {
  if (!Array.isArray(words) || words.length === 0) return [];
  if (scope && SMART_SCOPE_META[scope.type]) {
    return words.filter((w) => matchesStudyScope(w, scope));
  }
  const groups = sliceIntoGroups(words, groupSize);
  const target = groups.find((g) => g.index === scope?.groupIndex) || groups[0];
  return target ? target.words : [];
}

/**
 * 判断单个词条是否命中组内筛选模式
 */
export function matchesFilterMode(word, filterMode = "todo") {
  if (!word) return false;
  if (filterMode === "todo") return word.status !== "mastered";
  if (filterMode === "unmastered") return word.status === "unmastered";
  if (filterMode === "mastered") return word.status === "mastered";
  if (filterMode === "starred") return Boolean(word.starred);
  return true;
}

/**
 * 对当前视图词条执行筛选与排序（不修改输入数组）
 */
export function filterAndSortWords(words, { filterMode = "todo", sortMode = "origin", randomRankMap = null } = {}) {
  const result =
    filterMode === "all" || !VALID_FILTERS.has(filterMode)
      ? [...words]
      : words.filter((w) => matchesFilterMode(w, filterMode));

  if (sortMode === "alpha") {
    result.sort((a, b) => a.word.localeCompare(b.word, "en", { sensitivity: "base" }));
  } else if (sortMode === "random" && randomRankMap instanceof Map) {
    result.sort((a, b) => {
      const ra = randomRankMap.has(a.id) ? randomRankMap.get(a.id) : Number.MAX_SAFE_INTEGER;
      const rb = randomRankMap.has(b.id) ? randomRankMap.get(b.id) : Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  } else {
    result.sort((a, b) => a.order - b.order);
  }

  return result;
}

/**
 * 解析用户自定义导入的 TXT / 粘贴多行文本
 * 支持格式：
 *   1. 纯英文词或短语（每行一个）：assumption / cater to / as far as ... is concerned
 *   2. 带自定义中文释义（制表符或竖线分隔）：fine \t n.罚金；adj.精美的  或  yield | v.产出；屈服
 *   3. 自动剥离行首序号（如 "1. assumption"、"02、postpone"）并忽略空行与 # 注释行
 */
export function parseImportText(rawText, existingWords = []) {
  const existingSet = new Set(
    existingWords.map((w) => String(typeof w === "string" ? w : w.word || "").trim().toLowerCase()).filter(Boolean)
  );
  const seenInBatch = new Set();
  const toImport = [];
  const skippedDuplicates = [];

  const lines = String(rawText || "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/);

  let totalParsed = 0;

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;

    // 剥离行首常见编号，如 "1. abandon" / "12、cater to"
    line = line.replace(/^\d+\s*[.、)\]]\s*(?=[a-zA-Z'])/, "").trim();
    if (!line) continue;

    let wordPart = line;
    let customMeaning = "";

    // 检测 Tab 或 | 分隔的自带释义
    const sepMatch = line.match(/^([^\t|｜]+?)[\t|｜]+(.+)$/);
    if (sepMatch) {
      wordPart = sepMatch[1].trim();
      customMeaning = sepMatch[2].trim();
    } else {
      // 检测英文词/短语后直接跟中文（如 "cater to 迎合；满足"）
      const inlineCnMatch = line.match(/^([a-zA-Z][a-zA-Z0-9\s'.,/-]*?[a-zA-Z.])\s+([\u4e00-\u9fa5a-zA-Z.;；，,（）()\s]*[\u4e00-\u9fa5].*)$/);
      if (inlineCnMatch) {
        wordPart = inlineCnMatch[1].trim();
        customMeaning = inlineCnMatch[2].trim();
      }
    }

    wordPart = wordPart.replace(/\s+/g, " ").trim();
    if (!wordPart || !/[a-zA-Z]/.test(wordPart)) continue;

    totalParsed++;
    const lower = wordPart.toLowerCase();

    if (existingSet.has(lower) || seenInBatch.has(lower)) {
      skippedDuplicates.push(wordPart);
      continue;
    }

    seenInBatch.add(lower);
    const customMeanings = customMeaning
      ? customMeaning
          .split(/[；;\n]+/)
          .map((seg) => parsePosLine(seg))
          .filter(Boolean)
      : null;

    toImport.push({
      word: wordPart,
      customMeanings: customMeanings && customMeanings.length > 0 ? customMeanings : null
    });
  }

  return {
    toImport,
    skippedDuplicates,
    totalParsed
  };
}
