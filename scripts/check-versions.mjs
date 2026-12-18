// Checks that versions which ship together agree, before a tag is cut.
//
// The release workflow already refuses a tag that disagrees with the packaged
// manifest, but only after the tag exists. These pairs drift earlier and
// silently:
//
//   - NookBin's manifest.json and its package.json (the zip is named from the
//     package version while the installed version comes from the manifest)
//   - NookEdit's tauri.conf.json, its package.json, its Tauri Cargo.toml, and
//     the two helper crates that are versioned alongside NookEdit

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

const readCargoVersion = (path) => {
  const toml = readFileSync(join(root, path), 'utf8');
  const match = toml.match(/^version\s*=\s*"([^"]+)"/m);
  if (!match) throw new Error(`${path} has no package version`);
  return match[1];
};

const groups = [
  {
    name: 'NookBin',
    versions: [
      ['manifest.json', readJson('tools/nookbin/extension/src/manifest.json').version],
      ['extension package.json', readJson('tools/nookbin/extension/package.json').version],
    ],
  },
  {
    name: 'NookEdit',
    versions: [
      ['tauri.conf.json', readJson('tools/nookedit/desktop/src-tauri/tauri.conf.json').version],
      ['desktop package.json', readJson('tools/nookedit/desktop/package.json').version],
      ['desktop Cargo.toml', readCargoVersion('tools/nookedit/desktop/src-tauri/Cargo.toml')],
      ['host Cargo.toml', readCargoVersion('tools/nookedit/host/Cargo.toml')],
      ['host-setup Cargo.toml', readCargoVersion('tools/nookedit/host-setup/Cargo.toml')],
    ],
  },
];

let failed = false;

for (const group of groups) {
  const expected = group.versions[0][1];
  const disagree = group.versions.filter(([, version]) => version !== expected);
  const summary = group.versions.map(([name, version]) => `${name}=${version}`).join(', ');

  if (disagree.length === 0) {
    console.log(`ok   ${group.name} ${expected} (${summary})`);
  } else {
    failed = true;
    console.error(`FAIL ${group.name} versions disagree: ${summary}`);
    for (const [name, version] of disagree) {
      console.error(`     ${name} is ${version}, expected ${expected}`);
    }
  }
}

if (failed) process.exit(1);
