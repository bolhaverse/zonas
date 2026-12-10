// Screenshots of page sections through the Chrome DevTools Protocol (node 22: fetch + WebSocket).
// node shoot.mjs <out dir> <base url>: the pages report-<lang>.html and hist-<lang>.html must be there.
// CHROME overrides the browser path.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const OUT = process.argv[2];
const BASE = process.argv[3] || 'http://127.0.0.1:8765';
const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=9333', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'zonas-chrome-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 50 && !ws; i++) {
  await sleep(200);
  try { const l = await (await fetch('http://127.0.0.1:9333/json')).json(); const p = l.find((x) => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { }
}
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const wait = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } });
const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const shots = {
  report: [['races', 'section.races'], ['curve', 'section.curve'], ['limits', 'section[aria-labelledby=lines-h]'], ['week', 'section[aria-labelledby=when-h]'], ['intervals', 'section.myth']],
  hist: [['history', 'section.trend', 'section[aria-labelledby=list-h]']],
};
await cdp('Page.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 2, mobile: false });
for (const lang of ['pt', 'en']) for (const theme of ['dark', 'light']) for (const [page, list] of Object.entries(shots)) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await cdp('Page.navigate', { url: `${BASE}/${page}-${lang}.html` });
  await sleep(2500);
  for (const [name, ...sels] of list) {
    const r = await cdp('Runtime.evaluate', { returnByValue: true, expression: `(() => { const rs = ${JSON.stringify(sels)}.map((s) => document.querySelector(s).getBoundingClientRect()); const top = Math.min(...rs.map((r) => r.top)) + scrollY, bottom = Math.max(...rs.map((r) => r.bottom)) + scrollY, left = Math.min(...rs.map((r) => r.left)), right = Math.max(...rs.map((r) => r.right)); return { x: left - 16, y: top - 16, width: right - left + 32, height: bottom - top + 32 }; })()` });
    const clip = { ...r.result.result.value, scale: 1 };
    const s = await cdp('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true });
    writeFileSync(`${OUT}/${name}-${lang}-${theme}.png`, Buffer.from(s.result.data, 'base64'));
    console.log(name, lang, theme, Math.round(clip.width), Math.round(clip.height));
  }
}
ws.close(); chrome.kill();
