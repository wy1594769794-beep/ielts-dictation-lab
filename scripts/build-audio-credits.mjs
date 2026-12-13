import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const credits = JSON.parse(readFileSync(resolve('public/audio/ATTRIBUTIONS.json'), 'utf8'));
const escape = (text) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const rows = credits.map((item) => `<li><strong>${escape(item.term)}</strong> (${escape(item.accent)}) — ${escape(item.artist)}. <a href="${escape(item.sourceUrl)}">原始录音</a> · <a href="${escape(item.licenseUrl)}">${escape(item.license)}</a>. ${escape(item.modification)}</li>`).join('\n');
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>音频来源与授权 · IELTS Dictation Lab</title><style>body{font:16px/1.65 system-ui,sans-serif;max-width:850px;margin:auto;padding:24px;color:#193b36}a{color:#126c59}li{margin-bottom:12px}h1{line-height:1.25}</style></head><body><h1>音频来源与授权</h1><p>179 个核心词的美音及 below、refurbish 的英音由 <a href="https://huggingface.co/hexgrad/Kokoro-82M">Kokoro</a> 合成，分别使用 af_heart 和 bf_emma 音色。下列英音真人录音由 Wikimedia Commons 原作者按各自开放授权提供。本站使用 Wikimedia 的 MP3 转码版本，未修改录音内容。本地美音包含 0.5 秒前导静音。其余词条的本地英音由 Microsoft Hazel 合成。</p><ol>${rows}</ol></body></html>`;
writeFileSync(resolve('public/audio/ATTRIBUTIONS.html'), html);
console.log(`Built credits page for ${credits.length} recordings.`);
