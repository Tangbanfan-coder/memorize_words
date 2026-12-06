# 架构说明与局部修改导航索引 (ARCHITECTURE.md)

## 1. 系统定位与技术选型

本项目是面向手机端（PWA）的个人生词记忆应用，托管于纯静态 **GitHub Pages**。
采用 **原生 ES Modules + 相对路径资源引用 + Service Worker（应用壳 Network-First + 大词典懒缓存）** 架构，兼容任意 GitHub 仓库子路径与本地静态服务。

---

## 2. 目录、模块职责与单向依赖拓扑

```text
src/ui/app.js (顶层路由与启动)
  ├── src/ui/home-view.js   ──┐
  ├── src/ui/study-view.js  ──┼──► src/ui/detail-sheet.js ──► src/ui/sheets.js
  ├── src/ui/quiz-view.js   ──┘                                     │
  └─────────────────────────────────────────────────────────────────┴──► src/ui/state.js
                                                                              │
                                                ┌─────────────────────────────┴───────────────────────────┐
                                                ▼                                                         ▼
                                    src/core/ (models.js, db.js)                          src/services/ (audio.js, enricher.js)
```

### 各文件单一职责清单

| 文件路径 | 职责边界 | 核心导出符号 / 锚点 |
| :--- | :--- | :--- |
| `index.html` | PWA 页面壳与 5 个底部抽屉静态骨架 | `#appHeader`, `#mainMount`, `#settingsSheet`, `#detailSheet`, `#importSheet`, `#bookSheet`, `#aiConfigSheet` |
| `sw.js` | 离线缓存与版本升级控制 | `CACHE_NAME`, `PRECACHE_URLS`（新增/重命名 `src/` 模块时必须同步更新） |
| `styles/main.css` | 浅/深色令牌、三视图与抽屉样式系统 | 见第 3 节 CSS 分区注释锚点表（修改样式时按注释标题检索，勿全文通读） |
| `src/core/models.js` | 纯函数模型（无 DOM 依赖） | `SMART_SCOPE_META`, `normalizeWordEntry`, `splitConciseAndExtraMeanings`, `computeStats`, `sliceIntoGroups`, `selectScopeWords`, `matchesStudyScope`, `matchesFilterMode`, `filterAndSortWords`, `parseImportText` |
| `src/core/db.js` | `IndexedDB` 唯一权威持久化层 | `BUILTIN_CONTENT_VERSION`, `ensureBuiltinSeeded`, `getWordsByBook`, `updateWordEntry`, `batchUpdateWordStatuses`, `appendWordsToBook`, `createBookWithWords`, `exportFullBackup`, `importFullBackup` |
| `src/services/audio.js` | 有道英/美真人单词点读 + 离线语音降级 | `playWordAudio`, `stopAudio`, `subscribeAudioState` |
| `src/services/enricher.js` | 离线词典秒查瘦身 + AI 批量/单词精编 | `lookupInOfflineDict`, `enrichImportedWords`, `enrichSingleWordWithAI` |
| `src/ui/state.js` | 视图运行态、本地偏好存取与 DOM 基础原语 | `state`, `loadPreferences`, `savePreferences`, `getScopeBaseWords`, `formatStudyHeaderSub`, `switchBook`, `updateStudyHeaderAndFilterCounts`, `showToast` |
| `src/ui/home-view.js` | 分组主页（总进度、四类状态直达入口、60 词分组卡） | `renderHomeView` |
| `src/ui/study-view.js` | 刷词列表页、遮罩揭晓、点读与单卡折叠退场动画 | `enterStudyScope`, `renderStudyView`, `animateRemoveCardFromList` |
| `src/ui/quiz-view.js` | 组内纯英文双列点亮自测与批量结算 | `startGroupQuiz`, `renderQuizView`, `finishGroupQuiz` |
| `src/ui/detail-sheet.js` | 词条分层详情抽屉、在线编辑与单点 AI 精编 | `openDetailSheet` |
| `src/ui/sheets.js` | 设置、词书管理、TXT/粘贴导入、AI 配置与备份抽屉 | `openSettingsSheet`, `openBookSheet`, `openImportSheet`, `openAiConfigSheet`, `bindGlobalSheetEvents` |
| `src/ui/app.js` | 顶栏导航渲染、三视图分发与 SW 热更新接管 | `renderApp`（内部含 `renderHeader`, `initApp`） |
| `data/builtin-words.json` | 预精编的初始 775 词结构化词库（大文件，禁全文读取） | 仅通过 `node` 脚本按字段抽检或校验 |
| `data/offline-dict.json` | 20,998 词离线兜底词典（大文件，禁全文读取） | 仅在用户点击导入时懒加载缓存 |

---

## 3. 常见需求 -> 局部定位速查表（免全文通读）

| 要修改的功能场景 | 只需读取的 JS 模块 | 对应 `styles/main.css` 检索注释锚点 |
| :--- | :--- | :--- |
| 分组主页卡片、进度条、顶部四类状态词集直达入口 | `src/ui/home-view.js`, `src/core/models.js` (`SMART_SCOPE_META`) | `视图 1：分组主页 (HomeView)` / `.stat-cell-btn` / `60 词分组卡片列表` |
| 刷词卡片排版、中英遮罩、默认待攻克切换条 | `src/ui/study-view.js` | `视图 2：刷词列表页 (StudyView)` / `右侧中文与遮罩` / `组内顶栏快捷操作条` |
| 标为已掌握/取消收藏时的卡片收起退场动画 | `src/ui/study-view.js` (`animateRemoveCardFromList`) | `.word-card.is-collapsing` |
| 组内「开始自测」纯英网格点亮与结算规则 | `src/ui/quiz-view.js`, `src/core/db.js` (`batchUpdateWordStatuses`) | `组内纯英点亮自测视图 (GroupQuizView)` |
| 详细释义抽屉（延伸义/常见词组/派生词/例句/编辑） | `src/ui/detail-sheet.js` | `详细释义卡片内容` / `详情抽屉扩展模块样式` |
| 自定义生词 TXT/粘贴导入与 AI Prompt 调整 | `src/ui/sheets.js`, `src/services/enricher.js`, `src/core/models.js` | `底部半屏抽屉系统` / `表单输入与按钮` |
| 浅色/深色护眼配色令牌 | `src/ui/state.js` (`applyThemeAndDisplayPrefs`) | `[data-color-mode="light"]` / `[data-color-mode="dark"]` |
| 离线缓存策略与发版热更新 | `sw.js`, `src/ui/app.js` (`initApp`) | — |

### 跨模块改动联动检查表

1. **新增 / 删除 / 重命名任何 `src/` 或静态资源文件**：必须同步更新 `sw.js` 中的 `PRECACHE_URLS` 并递增 `CACHE_NAME` 版本号（`tests/pwa-integration.test.mjs` 会自动拦截漏配）。
2. **调整 `WordEntry` 字段契约**：统一在 `src/core/models.js` 的 `normalizeWordEntry` 收口默认值与归一化，禁止在各 UI 文件散落空值兜底分支。
3. **修改内置词库 `data/builtin-words.json` 内容**：需递增 `src/core/db.js` 中的 `BUILTIN_CONTENT_VERSION`，以触发老用户本地 `IndexedDB` 无损热合并。

---

## 4. 核心数据契约与系统不变量

### 词条对象 (`WordEntry`)

```json
{
  "id": "builtin-default:18",
  "bookId": "builtin-default",
  "order": 18,
  "word": "anticipate",
  "uk": "æn'tɪsɪpeɪt",
  "us": "æn'tɪsə'pet",
  "audioQuery": "anticipate",
  "status": "unmarked",
  "starred": false,
  "userEdited": false,
  "meanings": [
    { "pos": "v.", "text": "预料，预期；期盼；先于…行动", "uncommon": false }
  ],
  "extraMeanings": [
    { "pos": "vt.", "text": "预支，提前使用" }
  ],
  "derivatives": [
    { "word": "anticipation", "pos": "n.", "cn": "预期，预料；期盼" },
    { "word": "anticipatory", "pos": "adj.", "cn": "预期的，预先的" }
  ],
  "phrases": [
    { "phrase": "anticipate doing sth.", "cn": "预期/期盼做某事" },
    { "phrase": "in anticipation of", "cn": "预料到…；期待着…" }
  ],
  "note": "词根 anti-（前）+ cip（拿）→ 提前把握 → 预料。",
  "examples": [
    { "en": "Carrie anticipated the arrival of her baby.", "cn": "凯莉满怀期盼地等待宝宝的降生。" }
  ]
}
```

- **正反信息分层不变量**：正面卡片遮罩区仅渲染精炼 `meanings`（1 秒核对核心义与高频僻义）；`extraMeanings`、`phrases`、`derivatives` 与 `examples` 仅在 `src/ui/detail-sheet.js` 渲染。
- **分组与过滤不变量**：同一 `bookId` 下按 `order` 升序每 **60 词** 派生切分为一组，词条不冗余存储组号；组内默认采用 `"todo"` 视图过滤隐藏 `"mastered"` 词条，物理分组边界恒定不变。
- **UI 依赖方向不变量**：`src/ui/` 内部必须保持单向无环依赖（`state.js` 为底层叶节点，不得反向 import 任何视图或抽屉模块）。
