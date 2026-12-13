// Builds the setup executable, which embeds the host binary.
//
// Cargo cannot express "build that crate before this one", and the setup's
// build script fails loudly if the host is missing. Doing the two steps here
// keeps the ordering in one place for people and CI.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const setupDir = path.join(here, '..');
const hostDir = path.join(setupDir, '..', 'host');

function cargoBinary() {
  const name = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
  const local = path.join(os.homedir(), '.cargo', 'bin', name);
  return fs.existsSync(local) ? local : name;
}

function build(directory, label) {
  console.log(`\n${label}`);
  const result = spawnSync(cargoBinary(), ['build', '--release'], {
    cwd: directory,
    stdio: 'inherit',
  });

  if (result.error) {
    console.error(`Could not run cargo: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`\n${label} failed.`);
    process.exit(result.status ?? 1);
  }
}

build(hostDir, 'Building the native host (cargo build --release)...');
build(setupDir, 'Building the setup executable (cargo build --release)...');

const binary = path.join(
  setupDir,
  'target',
  'release',
  process.platform === 'win32' ? 'nooksuite-host-setup.exe' : 'nooksuite-host-setup',
);

if (!fs.existsSync(binary)) {
  console.error(`\nExpected a setup executable at ${binary}.`);
  process.exit(1);
}

const size = (fs.statSync(binary).size / (1024 * 1024)).toFixed(2);
console.log(`\nBuilt ${binary} (${size} MiB).`);
