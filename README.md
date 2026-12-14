# IELTS Dictation Lab

公网网址：<https://ielts-dictation-lab.glitteringbream2.chatgpt.site/>

独立运行的雅思听力词汇听写网页。内置来源 PDF 的 179 个编号词条、英音音频、每日听写与复习、风险词表、进度统计、个人词导入和本地备份。核心功能无需账号或云服务；数据保存在当前浏览器的 IndexedDB 中。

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

`src/data/vocabulary.json` 保留 PDF 原始词形、中文、词性、页码与参考词。原 PDF 音标是旧字形编码，不再显示；179 个核心词的美音 IPA 由开放词典数据重建，其中容易误读的词按词性与剑桥词典核对。179 词均配有独立的本地美音和英音 MP3，另有 4 段澳音。默认自动播放美音，失败时提示切换到本地英音。手动指定口音时不回退。发音审核记录在 [逐词清单](public/audio/ATTRIBUTIONS.json)，可从 Words 进入试听与来源页。录音的授权和署名逐条提供。语音构建脚本位于 scripts/voices-v2.py、fix-us.py、fix-uk.py 和 audit-voices.py，常规构建直接使用已检查的静态资源。合成使用 [Kokoro ONNX](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) 的 kokoro-v1.0.int8.onnx 和 voices-v1.0.bin，以及 onnx-community/Kokoro-82M-v1.0-ONNX 的 tokenizer.json，分别保存到 tmp/kokoro.onnx、tmp/voices.npz、tmp/tok.json。词典音频不包含牛津或剑桥受版权保护的录音，本项目也不再分发原始 PDF。

听写时，答错、选择“不认识”或勾选 uncertain，即使拼写正确，也要先看解释，再重新输入同一个词；只有拼对且取消 uncertain 才能进入下一词。“上一词”可查看并标记不熟悉，标记会进入复习及设备同步。

## 检查

```sh
pnpm check:vocabulary
pnpm test
pnpm build
```

词表检查核对编号连续、来源字段与音频文件；测试涵盖计划、判分、掌握状态、备份及同步数据。

## 个人词与复习

个人词使用 [ECDICT](https://github.com/skywind3000/ECDICT) 的释义与 [ipa-dict](https://github.com/open-dict-data/ipa-dict) 的美音音标。短语音标由单词音标组合。授权文件位于 public/lexicon。重建词典时，将 npm ecdict 0.0.4 源包、ECDICT LICENSE 和 ipa-dict 数据分别放在 tmp/ecdict.tgz、tmp/ecdict-license.txt 和 tmp/ipa-dict，然后运行 python scripts/build-lexicon.py。个人词优先使用预生成 MP3，其他受支持的词经 Misaki 词典与 Kokoro v1.0 在本地合成。首次从 Hugging Face 下载约 92 MB 固定版本模型，校验 SHA-256，音频和模型由 Cache Storage 缓存。未生成美音的词显示 Audio Pending，不计入答题。截图在本机由 Tesseract.js 6 识别，使用英文与简体中文语言包。确认后仅同步词汇信息与备注。无需付费密钥。

首次由 Dexie v1 升级至 v2 时，在同一个事务内快照保留原表，增加按用户及规范词形的唯一索引，冲突历史通过别名合并。答题事件保持追加写入，Invalid Audio 通过设置排除无效事件并开放首次计分位置。新增个人词若今天已完成，会在原训练中追加补充词，次日与核心词一起随机打乱。核心掌握率分母为 179。

复习队列与草稿按本机、同步组和训练日保存。上一词改判通过设置记录对应的答题 ID，保留原答题记录。已掌握需勾选并拼对才生效。
