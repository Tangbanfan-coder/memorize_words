import test from "node:test";
import assert from "node:assert/strict";
import {
  GROUP_SIZE,
  normalizeAudioQuery,
  normalizeWordEntry,
  sliceIntoGroups,
  filterAndSortWords,
  createShuffledOrderMap,
  parseImportText
} from "../src/core/models.js";
import {
  __resetMemoryStoreForTests,
  ensureBuiltinSeeded,
  listBooks,
  getWordsByBook,
  updateWordEntry,
  appendWordsToBook,
  createBookWithWords,
  exportFullBackup,
  importFullBackup
} from "../src/core/db.js";
import {
  lookupInOfflineDict,
  resolveChatCompletionsUrl,
  enrichImportedWords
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
