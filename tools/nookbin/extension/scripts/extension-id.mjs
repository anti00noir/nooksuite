// Derives the Chrome extension ID this build is pinned to.
//
// Normally an unpacked extension's ID comes from its absolute path, so it
// changes when the folder moves and differs on every machine. A "key" field in
// the manifest replaces that derivation: Chrome hashes the DER-encoded public
// key, keeps the first 16 bytes, and maps each nibble onto a letter a-p.
//
// That fixed ID is what lets the native host allow exactly one origin, and it
// is why the key must not be regenerated casually: a new key means a new
// chrome-extension:// origin, and any data stored under the old one is
// unreachable.
//
// Usage: node scripts/extension-id.mjs [--json]

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Pinned deliberately. If this check fails, the manifest key changed and every
// host registration and stored record now points at a different origin.
const EXPECTED_ID = 'cnpamhgjbjdgndnbgjjmmhkoajgppnlb';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(rootDir, 'src', 'manifest.json'), 'utf8'));

if (typeof manifest.key !== 'string' || manifest.key.length === 0) {
  console.error('manifest.json has no "key" field, so Chrome derives the ID from the folder path.');
  process.exit(1);
}

const digest = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex');
const id = [...digest.slice(0, 32)]
  .map((nibble) => String.fromCharCode(97 + Number.parseInt(nibble, 16)))
  .join('');

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ id, expected: EXPECTED_ID, version: manifest.version }));
} else {
  console.log(`NookBin ${manifest.version} -> chrome-extension://${id}/`);
}

if (id !== EXPECTED_ID) {
  console.error(`Extension ID changed: expected ${EXPECTED_ID}, derived ${id}.`);
  process.exit(1);
}
