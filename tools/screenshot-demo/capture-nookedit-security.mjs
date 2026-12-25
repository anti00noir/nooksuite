import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { connect } from './cdp.mjs';

const require = createRequire(import.meta.url);
const forge = require('node-forge');
const { pki } = forge;

// Captures NookEdit 0.6.0's Password protection, Document properties, and
// certificate signature dialogs on the fictional Services-Agreement.pdf.
// Run against a freshly launched NookEdit window; see README.md.
const workDir =
  process.env.NOOKSUITE_SHOTS_DIR || path.join(os.tmpdir(), 'nooksuite-shots');
const outDir = path.join(workDir, 'raw');
fs.mkdirSync(outDir, { recursive: true });
const port = process.env.NOOKSUITE_EDIT_CDP_PORT || '9222';
const client = await connect(`http://127.0.0.1:${port}/json/list`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const makeDemoCredentials = () => {
  const keys = pki.rsa.generateKeyPair(2048);
  const cert = pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2027-01-01T00:00:00Z');
  const attrs = [
    { name: 'commonName', value: 'Northwind Studio Demo Signer' },
    { name: 'organizationName', value: 'Northwind Studio' },
    { name: 'countryName', value: 'GB' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const certPath = path.join(workDir, 'demo-signer.crt.pem');
  const keyPath = path.join(workDir, 'demo-signer.key.pem');
  fs.writeFileSync(certPath, pki.certificateToPem(cert));
  fs.writeFileSync(keyPath, pki.privateKeyToPem(keys.privateKey));
  return { certPath, keyPath };
};
const credentials = makeDemoCredentials();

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
  if (!btn) return { ok: false, labels: [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).filter(Boolean).slice(0, 40) };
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

const setInput = (selector, value, index = 0) =>
  client.evaluate(`(() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) return false;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);

const snap = async (name) => {
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 980, y: 720 });
  await sleep(500);
  const shot = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(`${outDir}/${name}`, Buffer.from(shot.data, 'base64'));
  console.log('saved', name, shot.data.length);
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

// Fit page and enter Edit mode; Properties, Security, and Certificate live there.
console.log('fit page', await clickButton('Fit page'));
await sleep(900);
console.log('edit', await clickButton('Edit'));
await sleep(800);

// 1. Password protection dialog with synthetic passwords and default permissions.
console.log('security', await clickButton('Security'));
await wait(`!!document.querySelector('#pdf-security-title')`);
await sleep(500);
await setInput('input[type=password]', 'harbor-pine-2026', 0);
await setInput('input[type=password]', 'northwind-owner-2026', 1);
await sleep(500);
await snap('edit-security.png');
console.log('cancel security', await clickButton('Cancel'));
await wait(`!document.querySelector('#pdf-security-title')`);

// 2. Document properties dialog with a synthetic keyword line.
console.log('properties', await clickButton('Properties'));
await wait(`!!document.querySelector('#pdf-metadata-title')`);
await sleep(500);
const metadataFields = await client.evaluate(`(() => {
  const labels = [...document.querySelectorAll('#pdf-metadata-title ~ .settings-grid label')];
  return labels.map((label, index) => ({ index, text: label.firstChild.textContent.trim(), value: label.querySelector('input')?.value || '' }));
})()`);
console.log('metadata fields', metadataFields);
await setInput('#pdf-metadata-title ~ .settings-grid input[type=text]', 'client, services agreement, harbor & pine', 3);
await sleep(500);
await snap('edit-metadata.png');
console.log('cancel properties', await clickButton('Cancel'));
await wait(`!document.querySelector('#pdf-metadata-title')`);

// 3. Certificate signature dialog with a synthetic self-signed demo signer.
console.log('certificate', await clickButton('Certificate'));
await wait(`!!document.querySelector('#pdf-cert-sign-title')`);
await sleep(500);
const dom = await client.send('DOM.getDocument', { depth: -1 });
const fileInputs = await client.send('DOM.querySelectorAll', {
  nodeId: dom.root.nodeId,
  selector: '#pdf-cert-sign-title ~ .settings-grid input[type=file]',
});
const inputs = fileInputs.nodeIds || [];
if (inputs.length < 2) throw new Error(`Expected two certificate file inputs, got ${inputs.length}`);
await client.send('DOM.setFileInputFiles', {
  nodeId: inputs[0],
  files: [credentials.certPath],
});
await client.send('DOM.setFileInputFiles', {
  nodeId: inputs[1],
  files: [credentials.keyPath],
});
await wait(`/demo-signer\\.crt\\.pem/.test(document.body.innerText) && /demo-signer\\.key\\.pem/.test(document.body.innerText)`);
await sleep(500);
const textInputs = await client.send('DOM.querySelectorAll', {
  nodeId: dom.root.nodeId,
  selector: '#pdf-cert-sign-title ~ .settings-grid input[type=text]',
});
const textIds = textInputs.nodeIds || [];
if (textIds.length >= 2) {
  await client.evaluate(`(() => {
    const inputs = [...document.querySelectorAll('#pdf-cert-sign-title ~ .settings-grid input[type=text]')];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const fill = (el, value) => {
      if (!el) return;
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fill(inputs[0], 'Approved for phase one');
    fill(inputs[1], 'Bristol, United Kingdom');
    return inputs.length;
  })()`);
}
await sleep(400);
console.log('queue signature', await clickButton('Queue signature'));
await wait(`!!document.querySelector('.signature-pending')`);
await sleep(600);
await snap('edit-certificate.png');
console.log((await client.evaluate(`document.body.innerText.slice(0, 2400)`)).replace(/\n+/g, ' | '));
client.close();
