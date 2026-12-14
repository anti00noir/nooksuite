// Writes SHA256SUMS.txt for the release assets.
//
// The builds are unsigned, so the checksum is the only thing a downloader can
// verify. Uses the same `<hash>  <name>` format as sha256sum, and lowercase so
// the output is stable across tools.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const directory = process.argv[2] ?? '.';

const entries = (await readdir(directory, { withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name)
  .filter((name) => name !== 'SHA256SUMS.txt')
  .sort();

if (entries.length === 0) {
  console.error(`No files to checksum in ${directory}.`);
  process.exit(1);
}

const lines = [];

for (const name of entries) {
  const hash = createHash('sha256');

  for await (const chunk of createReadStream(join(directory, name))) {
    hash.update(chunk);
  }

  lines.push(`${hash.digest('hex')}  ${basename(name)}`);
}

const text = `${lines.join('\n')}\n`;
await writeFile(join(directory, 'SHA256SUMS.txt'), text, 'utf8');

console.log(text.trim());
