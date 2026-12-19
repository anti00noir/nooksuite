import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connect } from './cdp.mjs';

const workDir = process.env.NOOKSUITE_SHOTS_DIR || path.join(os.tmpdir(), 'nooksuite-shots');
const outDir = path.join(workDir, 'raw');
fs.mkdirSync(outDir, { recursive: true });
const port = process.env.NOOKSUITE_BIN_CDP_PORT || '9333';
const cdpList = `http://127.0.0.1:${port}/json/list`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listNow = async () => (await (await fetch(cdpList)).json());

let list = await listNow();
const pageIndex = list.findIndex((t) => t.type === 'page' && t.url.startsWith('http://127.0.0.1:4173'));
const page = await connect(cdpList, pageIndex);
await page.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1.5, mobile: false });
await page.send('Page.reload', { ignoreCache: true });
await sleep(2500);

const contexts = new Map();
page.on((message) => {
  if (message.method === 'Runtime.executionContextCreated') {
    const { id, origin, auxData } = message.params.context;
    contexts.set(id, { origin, auxData });
  }
});
await page.send('Runtime.enable');
await sleep(600);

const world = [...contexts.entries()].find(([, c]) => String(c.origin).includes('cnpamhgjbjdgndnbgjjmmhkoajgppnlb'));
console.log('content world', world && world[0]);
if (!world) throw new Error('no content script world');
await page.evaluate(`chrome.storage.local.remove('nookbinPanelPosition').then(() => 'cleared').catch((e) => String(e))`, true, world[0]);

// Wake the service worker and toggle the panel open.
await page.evaluate(`chrome.runtime.sendMessage({ type: 'nookbin:wake' }).then(() => 'sent').catch((e) => 'err ' + e)`, true, world[0]);
await sleep(1000);
list = await listNow();
const sw = list.find((t) => t.type === 'service_worker' && t.url.includes('cnpamhgjbjdgndnbgjjmmhkoajgppnlb'));
console.log('sw', sw && sw.url);
if (!sw) throw new Error('no service worker');
const swClient = await connect(cdpList, sw);
const toggle = await swClient.evaluate(`(async () => {
  const tabs = await chrome.tabs.query({ url: 'http://127.0.0.1:4173/*' });
  const response = await chrome.tabs.sendMessage(tabs[0].id, { action: 'togglePanel' }).catch((e) => ({ error: String(e) }));
  return { tabId: tabs[0].id, response };
})()`);
console.log('toggle', JSON.stringify(toggle));
swClient.close();
await sleep(2500);

list = await listNow();
const fi = list.findIndex((t) => t.type === 'iframe' && t.url.includes('popup.html'));
console.log('iframe idx', fi);
if (fi < 0) throw new Error('no iframe');
const frame = await connect(cdpList, fi);
const info = await frame.evaluate(`(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round); };
  return { inner: [innerWidth, innerHeight, devicePixelRatio], footer: r(document.querySelector('.storage-footer')), status: document.getElementById('status').textContent };
})()`);
console.log('iframe', JSON.stringify(info));
const host = await page.evaluate(`(() => { const h = document.querySelector('#nookbin-panel-host'); const r = h.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); })()`);
console.log('host', host);

await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 260, y: 820 });
await sleep(500);
let shot = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
fs.writeFileSync(`${outDir}/bin-panel.png`, Buffer.from(shot.data, 'base64'));
console.log('saved bin-panel.png');

// Send Services-Agreement.pdf, scroll the list so that row is visible, and capture quickly.
const clicked = await frame.evaluate(`(() => {
  const row = [...document.querySelectorAll('.file-row')].find((r) => /Services-Agreement\\.pdf/.test(r.innerText));
  if (!row) return false;
  row.querySelector('.send-action').click();
  const area = document.querySelector('.list-area');
  area.scrollTop = area.scrollHeight;
  return true;
})()`);
console.log('send clicked', clicked);
await sleep(500);
await frame.evaluate(`(() => { const area = document.querySelector('.list-area'); area.scrollTop = area.scrollHeight; return area.scrollTop; })()`);
await sleep(250);
console.log('status', await frame.evaluate(`document.getElementById('status').textContent + ' / ' + document.getElementById('localStatus').dataset.state`));
console.log('page', await page.evaluate(`(() => {
  const li = document.querySelector('#attached li');
  return li ? li.innerText.replace(/\\n+/g, ' | ') : null;
})()`));
await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 260, y: 820 });
await sleep(200);
shot = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
fs.writeFileSync(`${outDir}/bin-sent.png`, Buffer.from(shot.data, 'base64'));
console.log('saved bin-sent.png');
frame.close();
page.close();
