// Prints the changelog section for one tool and version, for a release body.
//
// CHANGELOG.md stays the source of truth: a release note that disagrees with it
// is worse than no note, because it is the thing people read after installing.

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [tool, version] = process.argv.slice(2);

if (!tool || !version) {
  console.error('usage: node scripts/release-notes.mjs <nookbin|nookedit> <version>');
  process.exit(2);
}

const headings = {
  nookbin: 'NookBin',
  nookedit: 'NookEdit',
};

const title = headings[tool];

if (!title) {
  console.error(`Unknown tool "${tool}". Use nookbin or nookedit.`);
  process.exit(2);
}

const changelog = await readFile(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'CHANGELOG.md'),
  'utf8',
);

const lines = changelog.split(/\r?\n/);
const start = lines.findIndex(
  (line) => line.startsWith('## ') && line.slice(3).trim() === title,
);

if (start === -1) {
  console.error(`CHANGELOG.md has no "${title}" section.`);
  process.exit(1);
}

const sectionEnd = lines.findIndex(
  (line, index) => index > start && line.startsWith('## '),
);
const section = lines.slice(start + 1, sectionEnd === -1 ? undefined : sectionEnd);

const versionStart = section.findIndex((line) => line.startsWith(`### ${version}`));

if (versionStart === -1) {
  console.error(`CHANGELOG.md has no ${title} ${version} entry.`);
  process.exit(1);
}

const next = section.findIndex(
  (line, index) => index > versionStart && line.startsWith('### '),
);
const body = section.slice(versionStart + 1, next === -1 ? undefined : next);

console.log(`${title} ${version}\n`);
console.log(body.join('\n').trim());
