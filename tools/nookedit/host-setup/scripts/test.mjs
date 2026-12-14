// Tests the setup executable end to end without touching the real profile.
//
// The unit tests in the crate cover parsing, the manifest, and staging. This
// script then runs the actual binary against a temporary install directory and
// a temporary library, so a regression in file placement, the pinned origin, or
// the ping handshake fails here instead of on a user's machine.

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const setupDir = path.join(here, '..');
const hostDir = path.join(setupDir, '..', 'host');

const failures = [];

function cargoBinary() {
  const name = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
  const local = path.join(os.homedir(), '.cargo', 'bin', name);
  return fs.existsSync(local) ? local : name;
}

function run(label, command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error || result.status !== 0) {
    failures.push(`${label} (exit ${result.status ?? 'spawn error'})`);
  }
  return result;
}

function check(label, condition) {
  if (!condition) failures.push(label);
}

// The setup's build script embeds the host from target/<profile>. cargo test
// uses the debug profile, so the host has to exist there first.
run('host debug build', cargoBinary(), ['build'], { cwd: hostDir });
run('unit tests', cargoBinary(), ['test'], { cwd: setupDir });
// `cargo test` builds a test harness, not the plain executable, so the
// end-to-end run needs a normal debug build as well.
run('setup debug build', cargoBinary(), ['build'], { cwd: setupDir });

const setup = path.join(
  setupDir,
  'target',
  'debug',
  process.platform === 'win32' ? 'nooksuite-host-setup.exe' : 'nooksuite-host-setup',
);

if (!fs.existsSync(setup)) {
  console.error(`\nNo setup executable at ${setup}.`);
  process.exit(1);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nooksuite-setup-e2e-'));
const installDir = path.join(root, 'install');
const libraryDir = path.join(root, 'library');
const env = { ...process.env, NOOKSUITE_LIBRARY_ROOT: libraryDir };

try {
  console.log('\nInstalling into a temporary directory...');
  run(
    'install',
    setup,
    ['--dir', installDir, '--no-register', '--silent'],
    { env },
  );

  const host = path.join(installDir, 'nooksuite-host.exe');
  const manifestPath = path.join(installDir, 'dev.nooksuite.host.json');

  check('the host binary was written', fs.existsSync(host));
  check('the manifest was written', fs.existsSync(manifestPath));

  if (fs.existsSync(host)) {
    // Embedding a stale binary is the failure mode that would be hardest to
    // notice: everything installs, and only Chrome's side misbehaves.
    const built = path.join(hostDir, 'target', 'debug', 'nooksuite-host.exe');
    const digest = (file) =>
      crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    check(
      'the embedded host is the build that was just made',
      fs.existsSync(built) && digest(host) === digest(built),
    );
  }

  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    check('the manifest names the host', manifest.name === 'dev.nooksuite.host');
    check('the manifest is stdio', manifest.type === 'stdio');
    check(
      'the manifest path is the installed binary',
      path.resolve(manifest.path) === path.resolve(host),
    );
    check(
      'the manifest trusts exactly one pinned origin',
      Array.isArray(manifest.allowed_origins) &&
        manifest.allowed_origins.length === 1 &&
        /^chrome-extension:\/\/[a-p]{32}\/$/.test(manifest.allowed_origins[0]),
    );
  }

  console.log('\nChecking the installed helper...');
  run('check', setup, ['--check', '--dir', installDir], { env });
  check(
    'the helper opened the library when pinged',
    fs.existsSync(path.join(libraryDir, '.nooksuite', 'library.json')),
  );

  // A running helper holds its own executable open. That is the normal state
  // during an upgrade, and setup is expected to stop it rather than fail.
  console.log('\nInstalling again while the helper is running...');
  const running = spawn(host, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = new Promise((resolve) => running.once('exit', resolve));
  await new Promise((resolve) => setTimeout(resolve, 400));

  check('the helper is running before the upgrade', running.exitCode === null);

  const upgrade = run(
    'upgrade over a running helper',
    setup,
    ['--dir', installDir, '--no-register', '--silent'],
    { env },
  );
  check('the upgrade succeeded', upgrade.status === 0);

  if (running.exitCode === null) {
    running.kill();
  }
  await exited;

  check('the installed host is still the current build', (() => {
    const built = path.join(hostDir, 'target', 'debug', 'nooksuite-host.exe');
    const digest = (file) =>
      crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    return fs.existsSync(built) && digest(host) === digest(built);
  })());


  console.log('\nRemoving it again, with the helper running...');
  const beforeUninstall = spawn(host, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const uninstallExit = new Promise((resolve) => beforeUninstall.once('exit', resolve));
  await new Promise((resolve) => setTimeout(resolve, 400));

  const removed = run(
    'uninstall',
    setup,
    ['--uninstall', '--dir', installDir, '--no-register', '--silent'],
    { env },
  );
  check('the uninstall succeeded', removed.status === 0);

  if (beforeUninstall.exitCode === null) {
    beforeUninstall.kill();
  }
  await uninstallExit;

  check('the install directory is gone', !fs.existsSync(installDir));
  check('the library was left alone', fs.existsSync(libraryDir));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error('\nSetup checks failed:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('\nAll setup checks passed.');
