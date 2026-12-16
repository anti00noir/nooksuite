// Inspects the packaged NookBin zip before it can be published.
//
// Reads the same archive the release workflow uploads and rejects the mistakes
// that would break an installed profile or ship build noise:
//
//   - the zip for the current package version is missing
//   - sourcemaps leaked into the archive
//   - the manifest disagrees with package.json
//   - the pinned key is gone (the extension id would change on every machine)

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const extensionDir = join(root, 'tools/nookbin/extension');

const pkg = JSON.parse(readFileSync(join(extensionDir, 'package.json'), 'utf8'));
const zipName = `NookBin_${pkg.version}.zip`;
const zipPath = join(extensionDir, 'release', zipName);

const fail = (message) => {
  console.error(`FAIL ${message}`);
  process.exit(1);
};

let archive;
try {
  archive = readFileSync(zipPath);
} catch {
  fail(`release/${zipName} is missing. Run the package script after building.`);
}

const entries = unzipSync(archive);
const names = Object.keys(entries);

const maps = names.filter((name) => name.endsWith('.map'));
if (maps.length > 0) fail(`${zipName} contains sourcemaps: ${maps.join(', ')}`);

const required = [
  'manifest.json',
  'background.js',
  'content.js',
  'popup.js',
  'popup/popup.html',
  'popup/popup.css',
];
for (const name of required) {
  if (!names.includes(name)) fail(`${zipName} is missing ${name}`);
}

const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString('utf8'));

if (manifest.version !== pkg.version) {
  fail(`manifest is ${manifest.version} but package.json is ${pkg.version}`);
}

if (typeof manifest.key !== 'string' || manifest.key.length === 0) {
  fail(`${zipName} has no pinned manifest key`);
}

console.log(
  `ok   ${zipName}: ${names.length} files, no sourcemaps, manifest ${manifest.version}, key pinned`,
);
