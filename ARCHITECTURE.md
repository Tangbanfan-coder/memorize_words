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
  - `models.js`：词条数据结构标准化、60 词固定分组切分（`sliceIntoGroups`）、筛选与排序纯函数、自定义导入文本解析与去重（`parseImportText`）。
  - `db.js`：唯一权威持久化层（基于 `IndexedDB`），管理词书（`books`）、词条及学习状态（`words`）与备份导入导出。
- `src/services/`（外部能力适配层）
  - `audio.js`：有道词典英/美真人语音流点读（自动清洗短语中的省略号等符号）+ Web Speech API 离线降级。
  - `enricher.js`：新词导入双层补全管线——Tier 1 本地离线词典毫秒级查词（含基础词形还原兜底）；Tier 2 可选用户自配 OpenAI 兼容接口批量精编（API Key 仅存用户手机本地 `localStorage`）。
- `src/ui/`
  - `app.js`：单页视图状态机（分组主页 / 刷词列表页）与底部抽屉交互绑定（显示/排序/筛选设置、详细释义与自定义编辑、TXT/粘贴导入、AI 接口配置与进度备份）。

## 3. 核心数据契约

### 词条对象 (`WordEntry`)

```json
{
  "id": "book1:1",
  "bookId": "builtin-default",
  "order": 1,
  "word": "yield",
  "uk": "jiːld",
  "us": "jiːld",
  "audioQuery": "yield",
  "status": "unmarked",
  "starred": false,
  "meanings": [
    { "pos": "v.", "text": "产出，产生（收益/结果）；屈服，让步", "uncommon": true },
    { "pos": "n.", "text": "产量；投资收益，回报率", "uncommon": true }
  ],
  "note": "既可表示产生结果，也可表示向压力屈服（yield to）。",
  "examples": [
    { "en": "The investigation yielded unexpected insights.", "cn": "调查得出了意想不到的洞见。" }
  ]
}
```

- `status` 枚举：`"unmarked"`（未标记/灰条）| `"unmastered"`（未掌握/红条）| `"mastered"`（已掌握/绿条）。
- 分组不变量：同一 `bookId` 下按 `order` 升序每 **60 词** 切分为一组（`Group 1..N`），不在词条上冗余存储组号，避免增删词条时产生双状态同步错误。
