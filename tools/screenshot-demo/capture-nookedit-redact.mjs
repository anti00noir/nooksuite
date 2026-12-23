import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connect } from './cdp.mjs';

// Captures Edit mode's Redact tool with pending marks on the fictional
// Services-Agreement.pdf. Run against a freshly launched NookEdit window;
// see README.md.
const workDir =
  process.env.NOOKSUITE_SHOTS_DIR || path.join(os.tmpdir(), 'nooksuite-shots');
const outDir = path.join(workDir, 'raw');
fs.mkdirSync(outDir, { recursive: true });
const port = process.env.NOOKSUITE_EDIT_CDP_PORT || '9222';
const client = await connect(`http://127.0.0.1:${port}/json/list`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await client.send('Emulation.setDeviceMetricsOverride', {
  width: 1600,
  height: 1000,
  deviceScaleFactor: 2,
  mobile: false,
});
await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 600 });
await sleep(900);

const clickButton = (label, exact = true) => client.evaluate(`(() => {
  const re = new RegExp(${JSON.stringify(exact ? '^' + label + '$' : label)});
  const btn = [...document.querySelectorAll('button')].find((b) => re.test((b.textContent || '').trim().replace(/\\s+/g, ' ')));
  if (!btn) return { ok: false, labels: [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).filter(Boolean).slice(0, 30) };
  btn.click();
  return { ok: true };
})()`);

const wait = async (predicate, tries = 40, interval = 500) => {
  for (let i = 0; i < tries; i += 1) {
    await sleep(interval);
    if (await client.evaluate(predicate)) return true;
  }
  return false;
};

console.log('open', await client.evaluate(`(() => {
  const target = [...document.querySelectorAll('button.doc-open')].find((b) => /Services-Agreement\\.pdf/.test(b.textContent));
  if (!target) return false;
  target.click();
  return true;
})()`));
await wait(
  `document.querySelectorAll('canvas').length > 0 && /Services-Agreement/.test(document.body.innerText)`,
);
await sleep(1200);

// Fit page shows the whole first page; Edit reveals the Redact tool.
console.log('fit page', await clickButton('Fit page'));
await sleep(900);
console.log('edit', await clickButton('Edit'));
await sleep(700);
console.log('redact', await clickButton('Redact'));
await wait(`!!document.querySelector('.pdf-redaction-layer .pdf-redaction-box, .pdf-redaction-layer')`);
await sleep(900);

// Drag two pending marks over fictional agreement details on page one.
const boxes = await client.evaluate(`(() => {
  const layer = document.querySelector('.pdf-redaction-layer');
  if (!layer) return null;
  const rect = layer.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
})()`);
if (!boxes) throw new Error('Redaction layer not found');
console.log('layer', boxes);

const drag = async (from, to) => {
  await client.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: from.x,
    y: from.y,
  });
  await client.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: from.x,
    y: from.y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  for (let i = 1; i <= 8; i += 1) {
    await client.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: from.x + ((to.x - from.x) * i) / 8,
      y: from.y + ((to.y - from.y) * i) / 8,
      button: 'left',
      buttons: 1,
    });
    await sleep(25);
  }
  await client.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: to.x,
    y: to.y,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
  await sleep(350);
};

const at = (fx, fy) => ({
  x: boxes.left + boxes.width * fx,
  y: boxes.top + boxes.height * fy,
});

// Cover the "Harbor & Pine Coffee Co." recipient value and the agreement number.
await drag(at(0.108, 0.216), at(0.299, 0.242));
await drag(at(0.611, 0.216), at(0.741, 0.242));
await wait(`document.querySelectorAll('.pdf-redaction-box:not(.is-drag)').length >= 2`);
await sleep(600);
await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1220, y: 850 });
await sleep(500);

const shot = await client.send('Page.captureScreenshot', {
  format: 'png',
  fromSurface: true,
});
fs.writeFileSync(path.join(outDir, 'edit-redact.png'), Buffer.from(shot.data, 'base64'));
console.log('saved', 'edit-redact.png', shot.data.length);
console.log(
  (await client.evaluate(`document.body.innerText.slice(0, 1200)`)).replace(/\n+/g, ' | '),
);
client.close();
