# 架构说明 (ARCHITECTURE.md)

## 1. 系统定位与技术选型

本项目是面向手机端（PWA）的个人生词记忆应用，托管于纯静态 **GitHub Pages**。
为确保在任意 GitHub 仓库名子路径（`https://<user>.github.io/<repo>/`）及本地静态服务下均零配置运行，采用 **原生 ES Modules + 相对路径资源引用 + Service Worker 离线缓存** 架构，无构建期路径硬编码依赖。

## 2. 目录与模块职责边界

- `index.html` / `manifest.webmanifest` / `sw.js` / `.nojekyll`
  - PWA 应用入口、桌面图标安装清单与离线缓存策略（核心壳与应用词库预缓存，大型离线兜底词典按需懒加载缓存）。
- `styles/main.css`
  - 定稿的「清爽原韵」设计系统（含浅色与深色护眼模式令牌）、卡片 `0fr -> 1fr` 展开动画、遮罩模糊消融与底部半屏抽屉样式。
- `data/`
  - `initial-words.txt`：用户原始 775 词生词表归档（只读事实源）。
  - `builtin-words.json`：预精编的初始 775 词完整结构化词库（含英美双音标、多词性释义、熟词僻义标记、记忆提示与双语例句）。
  - `offline-dict.json`：基于开源 MIT 词典（ECDICT）裁剪的高频离线查词索引，仅在用户触发「自定义导入新词」时按需加载。
- `src/core/`（纯逻辑与持久化层，无 DOM 依赖，可由 `node --test` 直接测试）
  - `models.js`：词条数据结构标准化（含正面核心义/僻义与详情延伸义分层、常见词组、派生词族）、60 词固定分组切分（`sliceIntoGroups`）、默认「待攻克（隐藏已掌握）」筛选与稳定排序纯函数、自定义导入文本解析与去重（`parseImportText`）。
  - `db.js`：唯一权威持久化层（基于 `IndexedDB`），管理词书（`books`）、词条及学习状态（`words`）、整组自测原子批量更新（`batchUpdateWordStatuses`）、内置词库版本无损热升级合并（`BUILTIN_CONTENT_VERSION`，完整保留学习状态、收藏、自定义词及 `userEdited` 手改内容）与备份导入导出。
- `src/services/`（外部能力适配层）
  - `audio.js`：有道词典英/美真人语音流点读（仅针对单词/短语发音，自动清洗省略号等符号）+ Web Speech API 离线降级。
  - `enricher.js`：新词导入双层补全管线——Tier 1 本地离线词典毫秒级查词（含基础词形还原兜底与正面/详情释义自动瘦身拆分）；Tier 2 可选用户自配 OpenAI 兼容接口精编（支持批量导入 `10 词/批` 防截断与详情页单词重编，输出精简核心义、考试常见熟词僻义、延伸释义、常见词组、其余词性形式与双语例句；API Key 仅存用户手机本地 `localStorage`）。
- `src/ui/`
  - `app.js`：单页三视图状态机（分组主页 `home` / 刷词列表页 `study` / 组内纯英点亮自测页 `quiz`）与底部抽屉交互绑定（组内默认隐藏已掌握词、一键切回已掌握恢复、分层详细释义与在线编辑、TXT/粘贴导入、AI 接口配置与进度备份）。

## 3. 核心数据契约

### 词条对象 (`WordEntry`)

```json
{
  "id": "builtin-default:162",
  "bookId": "builtin-default",
  "order": 162,
  "word": "account",
  "uk": "əˈkaʊnt",
  "us": "əˈkaʊnt",
  "audioQuery": "account",
  "status": "unmarked",
  "starred": false,
  "userEdited": false,
  "meanings": [
    { "pos": "n.", "text": "账户；账目；描述", "uncommon": false },
    { "pos": "v./n.", "text": "解释，说明；重要性", "uncommon": true }
  ],
  "extraMeanings": [
    { "pos": "n.", "text": "报道，叙述；理由，根据" }
  ],
  "derivatives": [
    { "word": "accountable", "pos": "adj.", "cn": "负有责任的；可解释的" },
    { "word": "accountability", "pos": "n.", "cn": "责任制；有责性" }
  ],
  "phrases": [
    { "phrase": "account for", "cn": "占（一定比例）；解释，说明（原因）" },
    { "phrase": "take ... into account", "cn": "把…考虑在内" }
  ],
  "note": "阅读高频搭配 account for 兼具「占比」与「解释原因」双重核心义。",
  "examples": [
    { "en": "Renewables now account for over a third of power output.", "cn": "可再生能源目前占发电量的三分之一以上。" }
  ]
}
```

- **正反信息分层不变量**：正面卡片遮罩区仅渲染精炼 `meanings`（1 秒核对核心义与高频僻义）；延伸补充义 `extraMeanings`、常见词组 `phrases`、其余词性形式 `derivatives` 与双语例句 `examples` 仅在详情抽屉渲染，避免正面视觉过载与双重释义同步冲突。
- `status` 枚举：`"unmarked"`（未标记/灰条）| `"unmastered"`（未掌握/红条）| `"mastered"`（已掌握/绿条）。
- 分组不变量：同一 `bookId` 下按 `order` 升序每 **60 词** 切分为一组（`Group 1..N`），不在词条上冗余存储组号；组内默认采用 `"todo"` 视图过滤隐藏 `"mastered"` 词条，物理分组边界恒定不变。
