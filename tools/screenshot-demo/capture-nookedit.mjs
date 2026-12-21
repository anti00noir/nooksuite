import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connect } from './cdp.mjs';

const workDir = process.env.NOOKSUITE_SHOTS_DIR || path.join(os.tmpdir(), 'nooksuite-shots');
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

const snap = async (name) => {
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 600 });
  await sleep(400);
  const shot = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(`${outDir}/${name}`, Buffer.from(shot.data, 'base64'));
  console.log('saved', name, shot.data.length);
};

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

// 1. Library view.
await snap('edit-library.png');

// 2. Open the agreement.
console.log('open', await client.evaluate(`(() => {
  const target = [...document.querySelectorAll('button.doc-open')].find((b) => /Services-Agreement\\.pdf/.test(b.textContent));
  if (!target) return false;
  target.click();
  return true;
})()`));
await wait(`document.querySelectorAll('canvas').length > 0 && /Services-Agreement/.test(document.body.innerText)`);
await sleep(1200);

// 3. Fit width for a crisp, page-filling view.
console.log('fit', await clickButton('Fit width'));
await sleep(1400);
await snap('edit-read.png');

// 4. Edit mode.
console.log('edit', await clickButton('Edit'));
await sleep(900);
await snap('edit-mode.png');

// 5. Page operations: open Insert from PDF with a fictional library PDF.
const demoRoot =
  process.env.NOOKSUITE_DEMO_LIBRARY_ROOT || 'C:\\NookSuite\\Harbor-Pine';
const library = JSON.parse(
  fs.readFileSync(path.join(demoRoot, '.nooksuite', 'library.json'), 'utf8'),
);
const invoiceRecord = Object.values(library.records).find(
  (record) => record.name === 'Invoice-Template.pdf',
);
if (!invoiceRecord) {
  throw new Error('Invoice-Template.pdf is missing from the demo library');
}
console.log('fit page', await clickButton('Fit page'));
await sleep(600);
console.log('insert', await clickButton('Insert'));
await sleep(700);
console.log('from pdf', await clickButton('From PDF'));
await sleep(400);
const dom = await client.send('DOM.getDocument', { depth: -1 });
const input = await client.send('DOM.querySelector', {
  nodeId: dom.root.nodeId,
  selector: 'input[type=file][accept*="pdf"]',
});
await client.send('DOM.setFileInputFiles', {
  nodeId: input.nodeId,
  files: [path.join(demoRoot, ...invoiceRecord.path.split('/'))],
});
await wait(`/Invoice-Template\\.pdf/.test(document.body.innerText)`);
await sleep(400);
await client.evaluate(`(() => {
  const el = document.querySelector('.insert-range input');
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(el, '1');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`);
await sleep(500);
await snap('edit-pages.png');
console.log('cancel insert', await clickButton('Cancel'));
await sleep(500);

// 6. Fit width again, open the annotations panel, select the highlight on page 2.
console.log('fit width', await clickButton('Fit width'));
await sleep(900);
console.log('annotate', await clickButton('Annotate', false));
await wait(`!!document.querySelector('.pdf-annotation-open')`);
await sleep(600);
console.log('select', await client.evaluate(`(() => {
  const row = [...document.querySelectorAll('.pdf-annotation-open')].find((b) => /Deposit confirms/.test(b.textContent));
  if (!row) return false;
  row.click();
  return true;
})()`));
await sleep(1500);
await snap('edit-detail.png');
console.log((await client.evaluate(`document.body.innerText.slice(0, 2000)`)).replace(/\n+/g, ' | '));
client.close();
