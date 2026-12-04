// 唯一权威持久化层（IndexedDB + 内存降级支持，兼容无痕模式与 Node 单元测试）

import { VALID_STATUSES, normalizeWordEntry } from "./models.js";

const DB_NAME = "memorize_words_pwa_db";
const DB_VERSION = 1;
export const BUILTIN_BOOK_ID = "builtin-default";
export const BUILTIN_CONTENT_VERSION = 2;

let dbPromise = null;
const memoryFallback = {
  books: new Map(),
  words: new Map()
};

function hasIndexedDB() {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

function openDatabase() {
  if (!hasIndexedDB()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("books")) {
        db.createObjectStore("books", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("words")) {
        const wordStore = db.createObjectStore("words", { keyPath: "id" });
        wordStore.createIndex("by_book", "bookId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

function mergeBuiltinWordUpgrade(oldEntry, freshEntry) {
  const userEdited = Boolean(oldEntry.userEdited);
  return normalizeWordEntry(
    {
      ...freshEntry,
      id: oldEntry.id,
      bookId: oldEntry.bookId,
      order: oldEntry.order,
      status: oldEntry.status,
      starred: oldEntry.starred,
      userEdited,
      meanings: userEdited ? oldEntry.meanings : freshEntry.meanings,
      extraMeanings:
        userEdited && oldEntry.extraMeanings?.length > 0 ? oldEntry.extraMeanings : freshEntry.extraMeanings,
      note: userEdited && oldEntry.note ? oldEntry.note : freshEntry.note
    },
    oldEntry.bookId,
    oldEntry.order
  );
}

/**
 * 首次启动注入内置 775 词生词本；若本地已有旧版内置词库，则自动无损热升级词条内容并完整保留掌握/收藏进度与自定义词条
 */
export async function ensureBuiltinSeeded(loadBuiltinWordsFn) {
  const books = await listBooks();
  if (books.length > 0) {
    const builtinBook = books.find((b) => b.id === BUILTIN_BOOK_ID);
    if (builtinBook && Number(builtinBook.contentVersion || 1) < BUILTIN_CONTENT_VERSION) {
      const rawWords = await loadBuiltinWordsFn();
      const existingWords = await getWordsByBook(BUILTIN_BOOK_ID);
      const oldById = new Map(existingWords.map((w) => [w.id, w]));
      const oldByWord = new Map(existingWords.map((w) => [w.word.toLowerCase(), w]));

      const upgradedWords = [];
      for (let idx = 0; idx < rawWords.length; idx++) {
        const raw = rawWords[idx];
        const fresh = normalizeWordEntry(raw, BUILTIN_BOOK_ID, raw.order || idx + 1);
        const matchedOld = oldById.get(fresh.id) || oldByWord.get(fresh.word.toLowerCase());
        if (matchedOld) {
          upgradedWords.push(mergeBuiltinWordUpgrade(matchedOld, fresh));
        } else {
          upgradedWords.push(fresh);
        }
      }

      const nextBook = {
        ...builtinBook,
        contentVersion: BUILTIN_CONTENT_VERSION,
        updatedAt: new Date().toISOString()
      };

      const db = await openDatabase();
      if (!db) {
        memoryFallback.books.set(nextBook.id, nextBook);
        for (const w of upgradedWords) memoryFallback.words.set(w.id, w);
      } else {
        const tx = db.transaction(["books", "words"], "readwrite");
        tx.objectStore("books").put(nextBook);
        const wStore = tx.objectStore("words");
        for (const w of upgradedWords) wStore.put(w);
        await txDone(tx);
      }
      return listBooks();
    }
    return books;
  }

  const rawWords = await loadBuiltinWordsFn();
  const now = new Date().toISOString();
  const builtinBook = {
    id: BUILTIN_BOOK_ID,
    name: "核心生词本",
    isBuiltin: true,
    contentVersion: BUILTIN_CONTENT_VERSION,
    createdAt: now,
    updatedAt: now
  };

  const normalized = rawWords.map((item, idx) =>
    normalizeWordEntry(item, BUILTIN_BOOK_ID, item.order || idx + 1)
  );

  const db = await openDatabase();
  if (!db) {
    memoryFallback.books.set(builtinBook.id, builtinBook);
    for (const w of normalized) memoryFallback.words.set(w.id, w);
    return [builtinBook];
  }

  const tx = db.transaction(["books", "words"], "readwrite");
  tx.objectStore("books").put(builtinBook);
  const wStore = tx.objectStore("words");
  for (const w of normalized) {
    wStore.put(w);
  }
  await txDone(tx);
  return [builtinBook];
}

export async function listBooks() {
  const db = await openDatabase();
  let list;
  if (!db) {
    list = Array.from(memoryFallback.books.values());
  } else {
    const tx = db.transaction("books", "readonly");
    list = await reqToPromise(tx.objectStore("books").getAll());
  }
  return list.sort((a, b) => {
    if (Boolean(a.isBuiltin) !== Boolean(b.isBuiltin)) {
      return a.isBuiltin ? -1 : 1;
    }
    return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
  });
}

export async function getWordsByBook(bookId) {
  const db = await openDatabase();
  let list;
  if (!db) {
    list = Array.from(memoryFallback.words.values()).filter((w) => w.bookId === bookId);
  } else {
    const tx = db.transaction("words", "readonly");
    const index = tx.objectStore("words").index("by_book");
    list = await reqToPromise(index.getAll(bookId));
  }
  return list.sort((a, b) => a.order - b.order);
}

export async function updateWordEntry(wordId, patch) {
  const db = await openDatabase();
  if (!db) {
    const existing = memoryFallback.words.get(wordId);
    if (!existing) return null;
    const updated = normalizeWordEntry({ ...existing, ...patch, id: existing.id }, existing.bookId, existing.order);
    memoryFallback.words.set(wordId, updated);
    return updated;
  }

  const tx = db.transaction("words", "readwrite");
  const store = tx.objectStore("words");
  const existing = await reqToPromise(store.get(wordId));
  if (!existing) return null;

  const updated = normalizeWordEntry({ ...existing, ...patch, id: existing.id }, existing.bookId, existing.order);
  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function batchUpdateWordStatuses(updates) {
  if (!Array.isArray(updates) || updates.length === 0) return 0;
  const validList = updates.filter((u) => u && u.id && VALID_STATUSES.has(u.status));
  if (validList.length === 0) return 0;

  const db = await openDatabase();
  if (!db) {
    let count = 0;
    for (const { id, status } of validList) {
      const existing = memoryFallback.words.get(id);
      if (existing) {
        memoryFallback.words.set(id, { ...existing, status });
        count++;
      }
    }
    return count;
  }

  const tx = db.transaction("words", "readwrite");
  const store = tx.objectStore("words");
  let count = 0;

  for (const { id, status } of validList) {
    const existing = await reqToPromise(store.get(id));
    if (existing) {
      store.put({ ...existing, status });
      count++;
    }
  }
  await txDone(tx);
  return count;
}

export async function appendWordsToBook(bookId, rawEntries) {
  const existing = await getWordsByBook(bookId);
  const maxOrder = existing.reduce((max, w) => Math.max(max, w.order || 0), 0);
  const stamp = Date.now();

  const toInsert = rawEntries.map((item, idx) => {
    const order = maxOrder + idx + 1;
    return normalizeWordEntry(
      { ...item, id: `${bookId}:${stamp}_${idx + 1}`, order },
      bookId,
      order
    );
  });

  const db = await openDatabase();
  const now = new Date().toISOString();

  if (!db) {
    for (const w of toInsert) memoryFallback.words.set(w.id, w);
    const book = memoryFallback.books.get(bookId);
    if (book) memoryFallback.books.set(bookId, { ...book, updatedAt: now });
    return toInsert;
  }

  const tx = db.transaction(["books", "words"], "readwrite");
  const wStore = tx.objectStore("words");
  for (const w of toInsert) wStore.put(w);

  const bStore = tx.objectStore("books");
  const book = await reqToPromise(bStore.get(bookId));
  if (book) {
    bStore.put({ ...book, updatedAt: now });
  }
  await txDone(tx);
  return toInsert;
}

export async function createBookWithWords(name, rawEntries) {
  const cleanName = String(name || "").trim() || `自定义词本 ${new Date().toLocaleDateString("zh-CN")}`;
  const bookId = `book-${Date.now()}`;
  const now = new Date().toISOString();

  const book = {
    id: bookId,
    name: cleanName,
    isBuiltin: false,
    createdAt: now,
    updatedAt: now
  };

  const normalized = rawEntries.map((item, idx) =>
    normalizeWordEntry({ ...item, id: `${bookId}:${idx + 1}`, order: idx + 1 }, bookId, idx + 1)
  );

  const db = await openDatabase();
  if (!db) {
    memoryFallback.books.set(bookId, book);
    for (const w of normalized) memoryFallback.words.set(w.id, w);
    return { book, words: normalized };
  }

  const tx = db.transaction(["books", "words"], "readwrite");
  tx.objectStore("books").put(book);
  const wStore = tx.objectStore("words");
  for (const w of normalized) wStore.put(w);
  await txDone(tx);
  return { book, words: normalized };
}

export async function deleteBook(bookId) {
  const books = await listBooks();
  if (books.length <= 1) {
    throw new Error("至少保留一本词书");
  }

  const db = await openDatabase();
  if (!db) {
    memoryFallback.books.delete(bookId);
    for (const [id, w] of memoryFallback.words.entries()) {
      if (w.bookId === bookId) memoryFallback.words.delete(id);
    }
    return;
  }

  const words = await getWordsByBook(bookId);
  const tx = db.transaction(["books", "words"], "readwrite");
  tx.objectStore("books").delete(bookId);
  const wStore = tx.objectStore("words");
  for (const w of words) wStore.delete(w.id);
  await txDone(tx);
}

export async function resetBookProgress(bookId) {
  const words = await getWordsByBook(bookId);
  const db = await openDatabase();
  if (!db) {
    for (const w of words) {
      memoryFallback.words.set(w.id, { ...w, status: "unmarked" });
    }
    return;
  }

  const tx = db.transaction("words", "readwrite");
  const wStore = tx.objectStore("words");
  for (const w of words) {
    wStore.put({ ...w, status: "unmarked" });
  }
  await txDone(tx);
}

export async function exportFullBackup(extraPreferences = {}) {
  const books = await listBooks();
  const allWords = [];
  for (const b of books) {
    const bw = await getWordsByBook(b.id);
    allWords.push(...bw);
  }
  return {
    app: "memorize_words_pwa",
    version: 1,
    exportedAt: new Date().toISOString(),
    preferences: extraPreferences,
    books,
    words: allWords
  };
}

export async function importFullBackup(payload) {
  if (!payload || !Array.isArray(payload.books) || !Array.isArray(payload.words) || payload.books.length === 0) {
    throw new Error("备份文件格式无效或不包含词书数据");
  }

  const validBooks = payload.books.map((b) => ({
    id: String(b.id),
    name: String(b.name || "未命名词书"),
    isBuiltin: Boolean(b.isBuiltin),
    contentVersion: Number.isFinite(Number(b.contentVersion)) ? Number(b.contentVersion) : 1,
    createdAt: b.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }));

  const validBookIds = new Set(validBooks.map((b) => b.id));
  const validWords = payload.words
    .filter((w) => validBookIds.has(String(w.bookId)))
    .map((w, idx) => normalizeWordEntry(w, String(w.bookId), w.order || idx + 1));

  const db = await openDatabase();
  if (!db) {
    memoryFallback.books.clear();
    memoryFallback.words.clear();
    for (const b of validBooks) memoryFallback.books.set(b.id, b);
    for (const w of validWords) memoryFallback.words.set(w.id, w);
    return { bookCount: validBooks.length, wordCount: validWords.length, preferences: payload.preferences || null };
  }

  const tx = db.transaction(["books", "words"], "readwrite");
  const bStore = tx.objectStore("books");
  const wStore = tx.objectStore("words");
  bStore.clear();
  wStore.clear();
  for (const b of validBooks) bStore.put(b);
  for (const w of validWords) wStore.put(w);
  await txDone(tx);

  return {
    bookCount: validBooks.length,
    wordCount: validWords.length,
    preferences: payload.preferences || null
  };
}

/** 仅供测试环境清空内存态 */
export function __resetMemoryStoreForTests() {
  memoryFallback.books.clear();
  memoryFallback.words.clear();
}
