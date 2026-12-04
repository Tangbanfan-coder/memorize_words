# 清词本 (memorize_words)

面向手机端（PWA）的轻量个人背单词工具——**零付费墙自定义导入 · 中英遮罩自测 · 有道真人英美双发音 · 熟词僻义高亮**。

## 核心特性

- **清爽原韵移动端交互**：默认每 **60 词** 自动切分一组，左侧红/绿/灰状态边条直观区分「未掌握 / 已掌握 / 待测」。
- **点读与遮罩解耦**：点击左侧英文或 `英` / `美` 音标胶囊直接播放真人读音（不破坏中文遮罩，断网自动降级系统语音）；点击右侧遮罩丝滑揭晓中文并展开标记栏，再点可重新盖回遮罩。
- **初始 775 词精编内置**：已内置全部 775 条生词及 38 条多词短语，标注 **236 个高频熟词僻义** 与 **620+ 条语境例句**。
- **双层无限制自定义导入**：支持在手机端直接粘贴多行生词或上传 `.txt` 文件（自动去重）：
  - **内置离线词典秒查**：内置 20,900+ 核心词汇（四六级/考研/雅思/托福/牛津/COCA），免配置离线毫秒级补全；
  - **可选 AI 深度精编**：在设置中填入兼容 OpenAI 格式的 API Key（仅保存在手机本地浏览器，绝不上传 GitHub），可对新导入的生僻短语与熟词僻义自动生成例句和提示。
- **纯本地隐私存储与备份**：学习进度存储于手机浏览器 `IndexedDB`，支持一键导出/恢复 `.json` 备份与深色护眼模式。

---

## 部署到 GitHub Pages 只需 3 步

### 第一步：在 GitHub 创建空仓库并推送代码

1. 登录 GitHub，点击右上角 **`+` -> `New repository`**，创建一个仓库（例如命名为 `memorize-words`，设为 **Public** 即可免费开启 GitHub Pages，不要勾选自动生成 README）。
2. 在本项目根目录 `d:\agent\memorize_words` 打开终端，依次执行（将仓库地址替换为你自己的）：

```powershell
git init
git add .
git commit -m "feat: initial mobile vocabulary PWA"
git branch -M main
git remote add origin https://github.com/<你的用户名>/<你的仓库名>.git
git push -u origin main
```

### 第二步：开启 GitHub Pages 自动部署

1. 进入该 GitHub 仓库页面，点击顶部 **`Settings`** -> 左侧菜单 **`Pages`**。
2. 在 **Build and deployment -> Source** 下拉框中，选择 **`GitHub Actions`**（仓库内已配好 `.github/workflows/deploy-pages.yml`）。
3. 等待约 30 秒 Action 变绿，页面顶部就会显示你的专属访问链接：`https://<你的用户名>.github.io/<你的仓库名>/`。

### 第三步：在手机上安装为全屏 App（PWA）

1. 用手机浏览器（Android 推荐 Chrome / Edge / 系统浏览器，iOS 使用 Safari）打开上面的链接。
2. 点击浏览器菜单中的 **「添加到主屏幕」 / 「安装应用」**。
3. 从手机桌面图标打开，即可获得无地址栏的全屏原生级刷词体验。

---

## 本地预览与运行测试

- **运行自动化测试**：
  ```powershell
  node --test tests/*.test.mjs
  ```
- **本地启动预览服务**（因浏览器安全策略限制 ES Modules 与 `fetch` 不能直接双击 `file://` 打开，本地预览请通过静态服务访问）：
  ```powershell
  python -m http.server 8080
  ```
  随后浏览器访问 `http://localhost:8080` 即可。
