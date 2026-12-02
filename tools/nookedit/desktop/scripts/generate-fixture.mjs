// Generates the 100-page PDF used by the pdf.js benchmark. Run automatically
// before `dev` and `build`, or directly with `npm run spike:fixture`.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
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

// Minimal office fixtures for the read-only preview checks. They are ordinary
// zip containers with the smallest parts each format needs, so the generator
// stays dependency-free beyond fflate.
function zip(entries) {
  return zipSync(
    Object.fromEntries(
      Object.entries(entries).map(([name, content]) => [
        name,
        typeof content === 'string' ? strToU8(content) : content,
      ]),
    ),
  );
}

const docxFile = join(outDir, 'office-sample.docx');
await writeFile(
  docxFile,
  zip({
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
    'word/_rels/document.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`,
    'word/styles.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="Heading 1"/>
    <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
  </w:style>
</w:styles>`,
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>NookEdit office sample</w:t></w:r></w:p>
    <w:p><w:r><w:t>Hello from a DOCX file.</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Bold text</w:t></w:r><w:r><w:t xml:space="preserve"> and plain text.</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>Name</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Alpha</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
  </w:body>
</w:document>`,
  }),
);
console.log(`Wrote ${docxFile}`);

const odtFile = join(outDir, 'office-sample.odt');
await writeFile(
  odtFile,
  zip({
    mimetype: 'application/vnd.oasis.opendocument.text',
    'META-INF/manifest.xml': `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
</manifest:manifest>`,
    'content.xml': `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
  xmlns:xlink="http://www.w3.org/1999/xlink"
  office:version="1.2">
  <office:body>
    <office:text>
      <text:h text:outline-level="1">NookEdit office sample</text:h>
      <text:p>Hello from an ODT file.</text:p>
      <text:list>
        <text:list-item><text:p>First item</text:p></text:list-item>
        <text:list-item><text:p>Second item</text:p></text:list-item>
      </text:list>
      <table:table>
        <table:table-row>
          <table:table-cell><text:p>A</text:p></table:table-cell>
          <table:table-cell><text:p>B</text:p></table:table-cell>
        </table:table-row>
      </table:table>
    </office:text>
  </office:body>
</office:document-content>`,
  }),
);
console.log(`Wrote ${odtFile}`);

const xlsxFile = join(outDir, 'office-sample.xlsx');
await writeFile(
  xlsxFile,
  zip({
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Data" sheetId="1" r:id="rId1"/>
    <sheet name="Notes" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    'xl/sharedStrings.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="6" uniqueCount="6">
  <si><t>Name</t></si>
  <si><t>Value</t></si>
  <si><t>When</t></si>
  <si><t>Alpha</t></si>
  <si><t>Merged heading</t></si>
  <si><t>Second sheet</t></si>
</sst>`,
    'xl/styles.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`,
    'xl/worksheets/sheet1.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="s"><v>1</v></c>
      <c r="C1" t="s"><v>2</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>3</v></c>
      <c r="B2"><v>42</v></c>
      <c r="C2" s="1"><v>45306</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t>Inline</t></is></c>
      <c r="B3" t="b"><v>1</v></c>
    </row>
    <row r="4">
      <c r="A4" t="s"><v>4</v></c>
    </row>
  </sheetData>
  <mergeCells count="1"><mergeCell ref="A4:C4"/></mergeCells>
</worksheet>`,
    'xl/worksheets/sheet2.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>5</v></c>
      <c r="B1"><v>7</v></c>
    </row>
  </sheetData>
</worksheet>`,
  }),
);
console.log(`Wrote ${xlsxFile}`);
