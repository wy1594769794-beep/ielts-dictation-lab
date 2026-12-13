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

仓库内有 `.github/workflows/deploy.yml`：连接 GitHub 后将项目推送到公开仓库的 `main` 分支，并在仓库 Settings → Pages 中将 Build and deployment 的 Source 设为 GitHub Actions。工作流会自动检查、构建并发布。公开仓库会公开项目源码与打包词库；如不希望公开，请选支持私有源码部署的托管服务。公网地址使用 HTTPS，可在 iPad Safari 打开并添加到主屏幕。未配置 Supabase 时，电脑和 iPad 的学习记录仍各自保存在浏览器。

## 可选的跨设备同步

在 Supabase 创建项目，运行 `supabase/migrations/001_initial.sql`，并在 Authentication 中配置允许的站点 URL 和邮件登录重定向地址。复制项目 URL 与 publishable/anon key 至 `.env.local`：

```text
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_KEY
```

重新构建并部署。用户在设置页通过邮件链接登录后，可同步听写事件、掌握状态、个人词和设置。不要把 service role key 放进前端。离线操作会排队，恢复网络后可手动同步；多设备同一词的掌握状态按事件版本合并。首次使用云同步前，建议导出 JSON 备份。云端服务有其自身的免费额度及可能变化的费用，实际限制请查看 [Supabase 定价](https://supabase.com/pricing)。

## 内容与音频说明

`src/data/vocabulary.json` 保留 PDF 原始词形、中文、词性、音标字形、页码与参考词；源文件缺漏字段不擅自补写。179 个编号词各有打包的美音 WAV。仅 6 个经保守标记的英美读音差异词有打包英音 WAV；播放失败时可使用浏览器语音合成兜底，具体声音取决于设备。音频生成脚本在 `scripts/`。本项目不包含原始 PDF 的再分发。

## 检查

```sh
pnpm check:vocabulary
pnpm test
pnpm build
```

词表检查核对编号连续、来源字段与音频文件；测试涵盖计划、判分、掌握状态、备份及同步数据。跨设备云同步需要自行提供 Supabase 项目才能做端到端验证。
