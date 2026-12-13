# IELTS Dictation Lab

公网网址：<https://ielts-dictation-lab.glitteringbream2.chatgpt.site/>

独立运行的雅思听力词汇听写网页。内置来源 PDF 的 179 个编号词条、离线美音音频、每日听写与复习、风险词表、进度统计、个人词导入和本地备份。核心功能无需账号或云服务；数据保存在当前浏览器的 IndexedDB 中。

## 运行

需要 Node.js 20.19+ 或 22.12+，以及 pnpm。

```sh
pnpm install
pnpm dev
```

打开终端显示的本地地址。发布前运行 `pnpm check`；`pnpm build` 产出可静态托管的 `dist/`。首次在线访问后，PWA 会缓存应用和音频，之后可离线使用。浏览器清除站点数据会移除本地进度，请定期在设置页导出 JSON 备份。

## 部署

将 `dist/` 上传至支持 HTTPS 的静态站点即可，例如 GitHub Pages、Cloudflare Pages 或 Netlify。Vite 使用相对资源路径，应用采用 hash 路由，可放在子目录。静态站点本身不需要服务器、OpenAI API 或 ChatGPT。

仓库内有 `.github/workflows/deploy.yml`，可将前端发布到 GitHub Pages。当前主网址由 ChatGPT Sites 托管，使用 HTTPS，可在 iPad Safari 打开并添加到主屏幕。公开仓库会公开项目源码与打包词库。跨设备同步另需部署 `sync-backend/worker/index.js` 为带 R2 `BUCKET` 绑定的 Sites Worker；前端可通过 `VITE_PAIR_API_URL` 指向其他兼容服务。

## 配对码跨设备同步

在第一台设备的“设置 → 多设备同步”点击“生成配对码”。在另一台设备打开同一公网网址，进入设置页输入码。配对码 10 分钟有效、只能使用一次；新增设备可在已配对设备上生成新码。答题、掌握状态、个人词和设置会自动同步，也可点击“立即同步”。离线操作先保存在本机，联网后继续同步。

浏览器保存的是各设备独立的访问凭据，配对码仅用来新增设备。清除某设备的浏览器数据后，该设备需使用另一台已配对设备生成的新码重新加入。建议定期导出 JSON 备份。

## 内容与音频说明

`src/data/vocabulary.json` 保留 PDF 原始词形、中文、词性、音标字形、页码与参考词；源文件缺漏字段不擅自补写。179 个编号词各有打包的美音 WAV。仅 6 个经保守标记的英美读音差异词有打包英音 WAV；播放失败时可使用浏览器语音合成兜底，具体声音取决于设备。音频生成脚本在 `scripts/`。本项目不包含原始 PDF 的再分发。

## 检查

```sh
pnpm check:vocabulary
pnpm test
pnpm build
```

词表检查核对编号连续、来源字段与音频文件；测试涵盖计划、判分、掌握状态、备份及同步数据。
