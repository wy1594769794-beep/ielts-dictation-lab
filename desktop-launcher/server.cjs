const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');

const root = path.resolve(__dirname, 'app');
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.wav': 'audio/wav', '.png': 'image/png', '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  let name;
  try { name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400).end(); return; }
  const file = path.resolve(root, '.' + name);
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(403).end(); return;
  }
  const target = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(root, 'index.html');
  fs.readFile(target, (err, data) => {
    if (err) { res.writeHead(404).end('App files missing'); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(target)] || 'application/octet-stream',
      'X-Lab-App': 'IELTS-Dictation-Lab',
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  });
});

const port = 4173;
server.listen(port, '0.0.0.0', () => {
  const url = `http://127.0.0.1:${port}/`;
  const addresses = Object.values(os.networkInterfaces()).flat()
    .filter(item => item && item.family === 'IPv4' && !item.internal)
    .map(item => `http://${item.address}:${port}/`);
  const note = `Computer: ${url}\r\niPad on the same Wi-Fi: ${addresses.join(' or ') || 'No Wi-Fi address found'}\r\nKeep the computer on and the app running. The Wi-Fi address can change.\r\n`;
  fs.writeFileSync(path.join(__dirname, 'iPad URL.txt'), note);
  if (!process.argv.includes('--no-open')) execFile('cmd.exe', ['/c', 'start', '', url]);
});
server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    http.get(`http://127.0.0.1:${port}/`, response => {
      response.resume();
      if (response.headers['x-lab-app'] === 'IELTS-Dictation-Lab') {
        if (!process.argv.includes('--no-open')) execFile('cmd.exe', ['/c', 'start', '', `http://127.0.0.1:${port}/`]);
      } else fs.writeFileSync(path.join(__dirname, 'startup-error.txt'), 'Port 4173 is occupied by another app.');
    }).on('error', err => fs.writeFileSync(path.join(__dirname, 'startup-error.txt'), err.message));
    return;
  }
  fs.writeFileSync(path.join(__dirname, 'startup-error.txt'), error.message);
  process.exitCode = 1;
});
