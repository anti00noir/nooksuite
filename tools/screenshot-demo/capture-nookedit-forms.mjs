import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connect } from './cdp.mjs';

// Captures the inline AcroForm overlay on the fictional Harbor-Pine-Intake.pdf.
// Run against a freshly launched NookEdit window; see README.md.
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
  const target = [...document.querySelectorAll('button.doc-open')].find((b) => /Harbor-Pine-Intake\\.pdf/.test(b.textContent));
  if (!target) return false;
  target.click();
  return true;
})()`));
await wait(
  `document.querySelectorAll('canvas').length > 0 && /Harbor-Pine-Intake/.test(document.body.innerText)`,
);
await sleep(1200);

// Fit page keeps the whole form on screen so every overlay widget is visible.
console.log('fit page', await clickButton('Fit page'));
await sleep(900);
console.log('edit', await clickButton('Edit'));
await wait(`document.querySelectorAll('.pdf-form-overlay input, .pdf-form-overlay select, .pdf-form-overlay textarea').length >= 10`);
await sleep(900);

// Focus the primary contact field to show the overlay controls as active.
await client.evaluate(`(() => {
  const input = document.querySelector('.pdf-form-overlay input[type="text"]');
  if (input) input.focus({ preventScroll: true });
  return Boolean(input);
})()`);
await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1200, y: 850 });
await sleep(500);

const shot = await client.send('Page.captureScreenshot', {
  format: 'png',
  fromSurface: true,
});
fs.writeFileSync(path.join(outDir, 'edit-forms.png'), Buffer.from(shot.data, 'base64'));
console.log('saved', 'edit-forms.png', shot.data.length);
client.close();
