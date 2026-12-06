# 项目局部导航与上下文节约规范 (memorize_words)

1. **先查索引再读代码**：修改功能或排查问题前，先读 [ARCHITECTURE.md](./ARCHITECTURE.md) 第 2–3 节的「模块职责与局部定位速查表」，直接打开对应职责小文件（`src/ui/*.js`、`src/core/*.js`、`src/services/*.js`）修改，禁止盲目遍历通读全部源码。
2. **大文件定向检索**：
   - 修改 `styles/main.css` 时，按 [ARCHITECTURE.md](./ARCHITECTURE.md) 列出的分区注释锚点搜索定位后只读目标区段，禁止全文读取。
   - 严禁直接全文读取 `data/builtin-words.json` 与 `data/offline-dict.json` 大体积词库文件；如需抽检或统计，使用 `node -e` 定向查询。
3. **联动不变量**：新增或重命名 `src/` 模块时必须同步更新 `sw.js` 的 `PRECACHE_URLS` 与 `CACHE_NAME`，并运行 `node --test tests/*.test.mjs` 验证。
