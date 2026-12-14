// Packages the built extension for a GitHub release.
//
// `npm run build` leaves sourcemaps beside each bundle for debugging. They are
// stripped here: a release zip should contain what Chrome loads and nothing
// that lets someone read the sources back out.

import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(rootDir, 'dist');
const releaseDir = join(rootDir, 'release');

const manifest = JSON.parse(await readFile(join(distDir, 'manifest.json'), 'utf8'));
const version = manifest.version;

const SKIPPED = /\.map$/;

async function collect(directory, files = {}) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);

    if (entry.isDirectory()) {
      await collect(full, files);
      continue;
    }

    if (SKIPPED.test(entry.name)) continue;

    const name = relative(distDir, full).split(sep).join('/');
    files[name] = new Uint8Array(await readFile(full));
  }

  return files;
}

const files = await collect(distDir);

if (!files['manifest.json']) {
  console.error('dist/manifest.json is missing. Run `npm run build` first.');
  process.exit(1);
}

const archive = zipSync(files, { level: 9 });
const name = `NookBin_${version}.zip`;
const target = join(releaseDir, name);

await mkdir(releaseDir, { recursive: true });
await writeFile(target, archive);

const digest = createHash('sha256').update(archive).digest('hex');
const count = Object.keys(files).length;

console.log(`Packaged ${count} files into ${target}`);
console.log(`sha256 ${digest}  ${name}`);
