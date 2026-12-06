import test from "node:test";
import assert from "node:assert/strict";
import {
  GROUP_SIZE,
  SMART_SCOPE_META,
  normalizeAudioQuery,
  normalizeWordEntry,
  splitConciseAndExtraMeanings,
  sliceIntoGroups,
  selectScopeWords,
  matchesStudyScope,
  matchesFilterMode,
  filterAndSortWords,
  createShuffledOrderMap,
  parseImportText
} from "../src/core/models.js";
import {
  BUILTIN_BOOK_ID,
  __resetMemoryStoreForTests,
  ensureBuiltinSeeded,
  listBooks,
  getWordsByBook,
  updateWordEntry,
  batchUpdateWordStatuses,
  appendWordsToBook,
  createBookWithWords,
  exportFullBackup,
  importFullBackup
} from "../src/core/db.js";
import {
  lookupInOfflineDict,
  resolveChatCompletionsUrl,
  enrichImportedWords,
  enrichSingleWordWithAI
} from "../src/services/enricher.js";

test("normalizeAudioQuery cleans ellipsis, oneself and variant suffixes", () => {
  assert.equal(normalizeAudioQuery("as far as ... is concerned"), "as far as something is concerned");
  assert.equal(normalizeAudioQuery("pick oneself up"), "pick yourself up");
  assert.equal(normalizeAudioQuery("utilize/-ise"), "utilize");
  assert.equal(normalizeAudioQuery("cater to", "custom audio"), "custom audio");
});

test("sliceIntoGroups slices 130 words into 60 + 60 + 10 and computes stats", () => {
  const words = Array.from({ length: 130 }, (_, i) =>
    normalizeWordEntry(
      {
        word: `word-${i + 1}`,
        order: i + 1,
        status: i < 20 ? "mastered" : i < 50 ? "unmastered" : "unmarked",
        starred: i % 10 === 0
      },
      "b1",
      i + 1
    )
  );

  const groups = sliceIntoGroups(words, GROUP_SIZE);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].total, 60);
  assert.equal(groups[0].rangeLabel, "1–60");
  assert.equal(groups[0].mastered, 20);
  assert.equal(groups[0].unmastered, 30);
  assert.equal(groups[0].unmarked, 10);
  assert.equal(groups[1].total, 60);
  assert.equal(groups[1].rangeLabel, "61–120");
  assert.equal(groups[2].total, 10);
  assert.equal(groups[2].rangeLabel, "121–130");
});

test("parseImportText handles phrases, inline Chinese, numbering, and deduplication", () => {
  const raw = `
    # 生词本导入测试
    1. assumption
    2、cater to\tphr. 迎合；满足
    as far as ... is concerned | 就…而言
    ASSUMPTION
    fine  n. 罚金；adj. 精美的
    existingWord
  `;

  const res = parseImportText(raw, [{ word: "existingWord" }]);
  assert.equal(res.toImport.length, 4);
  assert.equal(res.skippedDuplicates.length, 2);
  assert.equal(res.toImport[0].word, "assumption");
  assert.equal(res.toImport[1].word, "cater to");
  assert.equal(res.toImport[1].customMeanings[0].pos, "phr.");
  assert.equal(res.toImport[2].word, "as far as ... is concerned");
  assert.equal(res.toImport[3].word, "fine");
  assert.equal(res.toImport[3].customMeanings.length, 2);
});

test("filterAndSortWords keeps stable random order across status updates", () => {
  const words = [
    normalizeWordEntry({ id: "1", word: "zeta", order: 1, status: "unmastered" }),
    normalizeWordEntry({ id: "2", word: "alpha", order: 2, status: "mastered", starred: true }),
    normalizeWordEntry({ id: "3", word: "beta", order: 3, status: "unmastered" })
  ];
  const rankMap = createShuffledOrderMap(words, () => 0.1);
  const r1 = filterAndSortWords(words, { sortMode: "random", randomRankMap: rankMap });
  const r2 = filterAndSortWords(words, { sortMode: "random", randomRankMap: rankMap });
  assert.deepEqual(r1.map((w) => w.id), r2.map((w) => w.id));

  const alpha = filterAndSortWords(words, { filterMode: "unmastered", sortMode: "alpha" });
  assert.deepEqual(alpha.map((w) => w.word), ["beta", "zeta"]);

  // 默认 todo 模式自动隐藏已掌握词，保留未标记与未掌握词
  const withUnmarked = [
    ...words,
    normalizeWordEntry({ id: "4", word: "gamma", order: 4, status: "unmarked" })
  ];
  const todoList = filterAndSortWords(withUnmarked, { filterMode: "todo", sortMode: "origin" });
  assert.deepEqual(todoList.map((w) => w.word), ["zeta", "beta", "gamma"]);
});

test("HomeView four smart scopes isolate exact word entries and re-marking mastered -> unmastered updates membership", () => {
  const words = [
    normalizeWordEntry({ id: "1", word: "abandon", order: 1, status: "mastered", starred: false }),
    normalizeWordEntry({ id: "2", word: "benefit", order: 2, status: "unmastered", starred: true }),
    normalizeWordEntry({ id: "3", word: "candid", order: 3, status: "unmarked", starred: false }),
    normalizeWordEntry({ id: "4", word: "deduce", order: 4, status: "mastered", starred: true })
  ];

  assert.equal(Object.keys(SMART_SCOPE_META).length, 4);
  assert.deepEqual(
    selectScopeWords(words, { type: "smart-mastered" }).map((w) => w.word),
    ["abandon", "deduce"]
  );
  assert.deepEqual(
    selectScopeWords(words, { type: "smart-unmastered" }).map((w) => w.word),
    ["benefit"]
  );
  assert.deepEqual(
    selectScopeWords(words, { type: "smart-unmarked" }).map((w) => w.word),
    ["candid"]
  );
  assert.deepEqual(
    selectScopeWords(words, { type: "smart-starred" }).map((w) => w.word),
    ["benefit", "deduce"]
  );

  // 将「已掌握」词改标为「未掌握」后：应立即脱离 smart-mastered 并进入 smart-unmastered
  words[0].status = "unmastered";
  assert.equal(matchesStudyScope(words[0], { type: "smart-mastered" }), false);
  assert.equal(matchesStudyScope(words[0], { type: "smart-unmastered" }), true);
  assert.equal(matchesFilterMode(words[0], "all"), true);
  assert.deepEqual(
    selectScopeWords(words, { type: "smart-mastered" }).map((w) => w.word),
    ["deduce"]
  );
  assert.deepEqual(
    selectScopeWords(words, { type: "smart-unmastered" }).map((w) => w.word),
    ["abandon", "benefit"]
  );
});

test("splitConciseAndExtraMeanings trims verbose dictionary lines into concise front and detail extra", () => {
  const verbose = [
    { pos: "vt.", text: "预感，预见，预料，先于…行动", uncommon: false },
    { pos: "vi.", text: "过早地提出，过早地考虑（或说、做）一件事，（在口头或用文字）预言，预测", uncommon: false }
  ];
  const { meanings, extraMeanings } = splitConciseAndExtraMeanings(verbose);
  assert.equal(meanings.length, 2);
  assert.ok(meanings[0].text.length <= 18);
  assert.ok(extraMeanings.length >= 1);
});

test("db persistence flow: seed, update, append, create book, backup & restore", async () => {
  __resetMemoryStoreForTests();
  await ensureBuiltinSeeded(async () => [
    { order: 1, word: "yield", uk: "jiːld", us: "jiːld", meanings: [{ pos: "v.", text: "产出；屈服", uncommon: true }] },
    { order: 2, word: "postpone", uk: "pəˈspəʊn", us: "poʊˈspoʊn", meanings: [{ pos: "v.", text: "推迟" }] }
  ]);

  const books = await listBooks();
  assert.equal(books.length, 1);
  let words = await getWordsByBook(books[0].id);
  assert.equal(words.length, 2);

  await updateWordEntry(words[0].id, { status: "mastered", starred: true });
  await appendWordsToBook(books[0].id, [{ word: "refrain", meanings: [{ pos: "v.", text: "克制" }] }]);
  words = await getWordsByBook(books[0].id);
  assert.equal(words.length, 3);
  assert.equal(words[0].status, "mastered");
  assert.equal(words[0].starred, true);
  assert.equal(words[2].order, 3);

  const { book: customBook } = await createBookWithWords("外刊词本", [{ word: "shed light on" }]);
  assert.equal((await listBooks()).length, 2);

  const backup = await exportFullBackup({ defaultAccent: 1 });
  __resetMemoryStoreForTests();
  assert.equal((await listBooks()).length, 0);

  const restored = await importFullBackup(backup);
  assert.equal(restored.bookCount, 2);
  assert.equal(restored.wordCount, 4);
  assert.equal((await getWordsByBook(customBook.id))[0].word, "shed light on");
});

test("enricher offline lookup with stem fallback & AI graceful fallback", async () => {
  const mockDict = {
    yield: { u: "jiːld", a: "jiːld", t: ["v. 产出；屈服", "n. 收益"] },
    adapt: { u: "əˈdæpt", a: "əˈdæpt", t: ["v. 适应；改编"] }
  };

  const exact = lookupInOfflineDict({ word: "yield" }, mockDict);
  assert.equal(exact.matchedOffline, true);
  assert.equal(exact.meanings.length, 2);

  const stemmed = lookupInOfflineDict({ word: "adapting" }, mockDict);
  assert.equal(stemmed.matchedOffline, true);
  assert.match(stemmed.note, /adapt/);

  assert.equal(resolveChatCompletionsUrl("https://api.example.com"), "https://api.example.com/v1/chat/completions");
  assert.equal(resolveChatCompletionsUrl("https://api.example.com/v1/"), "https://api.example.com/v1/chat/completions");

  const fallbackRes = await enrichImportedWords(
    [{ word: "yield" }],
    {
      useAi: true,
      aiConfig: { baseUrl: "https://api.example.com", apiKey: "sk-test", model: "gpt-4o-mini" },
      offlineDict: mockDict,
      fetchImpl: async () => ({ ok: false, status: 500 })
    }
  );
  assert.equal(fallbackRes.entries[0].meanings[0].text, "产出；屈服");
  assert.ok(fallbackRes.aiWarning.length > 0);
});

test("hot upgrade preserves progress, user edits, appended words while refreshing builtin lexicon & batch quiz status", async () => {
  __resetMemoryStoreForTests();

  // 模拟旧版 v1 备份数据导入本地存储
  await importFullBackup({
    books: [{ id: BUILTIN_BOOK_ID, name: "核心生词本", isBuiltin: true, contentVersion: 1 }],
    words: [
      {
        id: `${BUILTIN_BOOK_ID}:1`,
        bookId: BUILTIN_BOOK_ID,
        order: 1,
        word: "account",
        status: "mastered",
        starred: true,
        meanings: [{ pos: "n.", text: "旧版冗长释义" }]
      },
      {
        id: `${BUILTIN_BOOK_ID}:2`,
        bookId: BUILTIN_BOOK_ID,
        order: 2,
        word: "anticipate",
        status: "unmastered",
        userEdited: true,
        meanings: [{ pos: "v.", text: "我手动精简的专属释义" }],
        note: "我的专属笔记"
      },
      {
        id: `${BUILTIN_BOOK_ID}:custom_99`,
        bookId: BUILTIN_BOOK_ID,
        order: 3,
        word: "custom-added",
        status: "unmarked",
        meanings: [{ pos: "n.", text: "用户自己追加的词" }]
      }
    ]
  });

  // 触发 v2 热升级合并
  await ensureBuiltinSeeded(async () => [
    {
      order: 1,
      word: "account",
      uk: "əˈkaʊnt",
      us: "əˈkaʊnt",
      meanings: [{ pos: "n./v.", text: "账户；解释，说明", uncommon: true }],
      extraMeanings: [{ pos: "n.", text: "叙述，报道；理由" }],
      derivatives: [{ word: "accountable", pos: "adj.", cn: "负有责任的" }],
      phrases: [{ phrase: "account for", cn: "占（一定比例）；解释原因" }],
      examples: [{ en: "Exports account for 40% of revenue.", cn: "出口占收入的40%。" }]
    },
    {
      order: 2,
      word: "anticipate",
      uk: "ænˈtɪsɪpeɪt",
      us: "ænˈtɪsɪpeɪt",
      meanings: [{ pos: "v.", text: "预料，预期；期盼" }],
      phrases: [{ phrase: "anticipate doing sth.", cn: "预期做某事" }],
      examples: [{ en: "We anticipate strong growth.", cn: "我们预期会有强劲增长。" }]
    }
  ]);

  const upgraded = await getWordsByBook(BUILTIN_BOOK_ID);
  assert.equal(upgraded.length, 3);

  // 第 1 词：掌握与收藏进度保留，内容升级为新版精编
  assert.equal(upgraded[0].status, "mastered");
  assert.equal(upgraded[0].starred, true);
  assert.equal(upgraded[0].phrases[0].phrase, "account for");
  assert.equal(upgraded[0].derivatives[0].word, "accountable");
  assert.equal(upgraded[0].extraMeanings.length, 1);

  // 第 2 词：userEdited 保护用户手写核心释义与笔记，同时补齐新增词组与双语例句
  assert.equal(upgraded[1].meanings[0].text, "我手动精简的专属释义");
  assert.equal(upgraded[1].note, "我的专属笔记");
  assert.equal(upgraded[1].phrases[0].phrase, "anticipate doing sth.");

  // 第 3 词：用户追加词完好无损
  assert.equal(upgraded[2].word, "custom-added");

  // 批量整组自测状态更新：点亮归入 mastered，未点亮归入 unmastered
  const updatedCount = await batchUpdateWordStatuses([
    { id: upgraded[0].id, status: "unmastered" },
    { id: upgraded[2].id, status: "mastered" }
  ]);
  assert.equal(updatedCount, 2);
  const afterQuiz = await getWordsByBook(BUILTIN_BOOK_ID);
  assert.equal(afterQuiz[0].status, "unmastered");
  assert.equal(afterQuiz[2].status, "mastered");
});

test("AI enrichment parses uncommon meanings, extraMeanings, phrases, derivatives and bilingual examples", async () => {
  const mockAiPayload = [
    {
      word: "account",
      uk: "əˈkaʊnt",
      us: "əˈkaʊnt",
      meanings: [
        { pos: "n.", text: "账户；账目", uncommon: false },
        { pos: "v./n.", text: "解释，说明；重要性", uncommon: true }
      ],
      extraMeanings: [{ pos: "n.", text: "描述，报道" }],
      derivatives: [{ word: "accountable", pos: "adj.", cn: "负有责任的；可解释的" }],
      phrases: [
        { phrase: "account for", cn: "占（一定比例）；解释说明" },
        { phrase: "take ... into account", cn: "把…考虑在内" }
      ],
      note: "外刊常考 account for 两个核心义项。",
      examples: [{ en: "Renewables account for half of power generation.", cn: "可再生能源占发电量的一半。" }]
    }
  ];

  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: "```json\n" + JSON.stringify(mockAiPayload) + "\n```" } }]
    })
  });

  const aiCfg = { baseUrl: "https://api.example.com/v1", apiKey: "sk-test", model: "gpt-4o-mini" };
  const batchRes = await enrichImportedWords([{ word: "account" }], {
    useAi: true,
    aiConfig: aiCfg,
    offlineDict: {},
    fetchImpl: fakeFetch
  });

  const entry = batchRes.entries[0];
  assert.equal(entry.meanings[1].uncommon, true);
  assert.equal(entry.extraMeanings.length, 1);
  assert.equal(entry.derivatives[0].word, "accountable");
  assert.equal(entry.phrases.length, 2);
  assert.equal(entry.examples[0].cn, "可再生能源占发电量的一半。");

  const singlePatch = await enrichSingleWordWithAI("account", aiCfg, fakeFetch);
  assert.equal(singlePatch.phrases[0].phrase, "account for");
});
