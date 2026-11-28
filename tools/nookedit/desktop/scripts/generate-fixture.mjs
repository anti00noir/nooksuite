// Generates the 100-page PDF used by the pdf.js benchmark. Run automatically
// before `dev` and `build`, or directly with `npm run spike:fixture`.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'public', 'fixtures');
const outFile = join(outDir, '100-pages.pdf');
const formFile = join(outDir, 'form-sample.pdf');

const pdf = await PDFDocument.create();
const font = await pdf.embedFont(StandardFonts.Helvetica);

for (let pageNumber = 1; pageNumber <= 100; pageNumber += 1) {
  const page = pdf.addPage([612, 792]);

  page.drawText(`NookEdit PDF benchmark — page ${pageNumber}`, {
    x: 48,
    y: 744,
    size: 18,
    font,
    color: rgb(0.1, 0.1, 0.1),
  });

  for (let line = 0; line < 28; line += 1) {
    page.drawText(`Line ${line + 1}: the quick brown fox jumps over the lazy dog.`, {
      x: 48,
      y: 704 - line * 22,
      size: 11,
      font,
      color: rgb(0.2, 0.2, 0.2),
    });
  }
}

await mkdir(outDir, { recursive: true });
await writeFile(outFile, await pdf.save());
console.log(`Wrote ${outFile}`);

// A small interactive form used by the headless form-filling check.
const formPdf = await PDFDocument.create();
const formFont = await formPdf.embedFont(StandardFonts.Helvetica);
const formPage = formPdf.addPage([612, 792]);

formPage.drawText('NookEdit form fixture', {
  x: 48,
  y: 744,
  size: 18,
  font: formFont,
  color: rgb(0.1, 0.1, 0.1),
});

const labels = [
  ['Full name', 668],
  ['Notes', 592],
  ['I agree', 496],
  ['Preferred colour', 452],
  ['Plan', 368],
];

for (const [text, y] of labels) {
  formPage.drawText(text, {
    x: 48,
    y,
    size: 12,
    font: formFont,
    color: rgb(0.2, 0.2, 0.2),
  });
}

const form = formPdf.getForm();

const nameField = form.createTextField('applicant.name');
nameField.addToPage(formPage, {
  x: 48,
  y: 628,
  width: 300,
  height: 24,
  borderWidth: 1,
  font: formFont,
});

const notesField = form.createTextField('applicant.notes');
notesField.enableMultiline();
notesField.addToPage(formPage, {
  x: 48,
  y: 504,
  width: 300,
  height: 80,
  borderWidth: 1,
  font: formFont,
});

const agreeField = form.createCheckBox('applicant.agree');
agreeField.addToPage(formPage, {
  x: 48,
  y: 492,
  width: 18,
  height: 18,
  borderWidth: 1,
});

const colourField = form.createRadioGroup('applicant.colour');
colourField.addOptionToPage('red', formPage, {
  x: 160,
  y: 446,
  width: 18,
  height: 18,
  borderWidth: 1,
});
colourField.addOptionToPage('blue', formPage, {
  x: 230,
  y: 446,
  width: 18,
  height: 18,
  borderWidth: 1,
});

const planField = form.createDropdown('applicant.plan');
planField.addOptions(['free', 'pro', 'team']);
planField.select('free');
planField.addToPage(formPage, {
  x: 48,
  y: 334,
  width: 200,
  height: 24,
  borderWidth: 1,
  font: formFont,
});

await writeFile(formFile, await formPdf.save());
console.log(`Wrote ${formFile}`);
