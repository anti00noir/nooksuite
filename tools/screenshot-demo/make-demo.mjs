import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Resolve pdf-lib through the desktop workspace, where it is installed.
const require = createRequire(
  new URL('../nookedit/desktop/package.json', import.meta.url),
);
const {
  PDFDocument,
  StandardFonts,
  rgb,
  PDFName,
  PDFString,
  PDFHexString,
  PDFNumber,
} = require('pdf-lib');

// Keep the seeded library outside any user profile so no personal path can
// appear in NookEdit's library view or in native-host metadata.
const ROOT =
  process.env.NOOKSUITE_DEMO_LIBRARY_ROOT ||
  (process.platform === 'win32'
    ? 'C:\\NookSuite\\Harbor-Pine'
    : path.join(os.homedir(), 'NookSuite-Harbor-Pine'));
const WORK = process.env.NOOKSUITE_SHOTS_DIR || path.join(os.tmpdir(), 'nooksuite-shots');
const STAGE = path.join(WORK, 'stage');

const INK = rgb(0.08, 0.12, 0.14);
const BODY = rgb(0.18, 0.21, 0.23);
const MUTED = rgb(0.42, 0.46, 0.48);
const ACCENT = rgb(0.05, 0.35, 0.32);
const SAND = rgb(0.72, 0.58, 0.36);
const RULE = rgb(0.82, 0.84, 0.83);
const PAPER = rgb(0.99, 0.985, 0.975);

function wrap(text, font, size, maxWidth) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawWrapped(page, text, { x, y, width, font, size, color = BODY, lineHeight = 1.45 }) {
  const lines = wrap(text, font, size, width);
  let cursor = y;
  for (const line of lines) {
    page.drawText(line, { x, y: cursor, size, font, color });
    cursor -= size * lineHeight;
  }
  return cursor;
}

function drawRule(page, x, y, width, color = RULE, thickness = 0.7) {
  page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness, color });
}

function drawFooter(page, pageNumber, total, font) {
  drawRule(page, 64, 54, 467);
  page.drawText('NORTHWIND STUDIO', { x: 64, y: 38, size: 7, font, color: MUTED });
  page.drawText(`SERVICES AGREEMENT  /  ${String(pageNumber).padStart(2, '0')} OF ${String(total).padStart(2, '0')}`, {
    x: 64,
    y: 38,
    size: 7,
    font,
    color: MUTED,
  });
  page.drawText('CONFIDENTIAL', { x: 452, y: 38, size: 7, font, color: MUTED });
}

function addAnnotation(page, doc, dict) {
  const ref = doc.context.register(doc.context.obj(dict));
  page.node.addAnnot(ref);
}

async function makeAgreement() {
  const doc = await PDFDocument.create();
  doc.setTitle('Services Agreement - Northwind Studio');
  doc.setAuthor('Northwind Studio');
  doc.setSubject('Website refresh services agreement');
  doc.setCreator('NookSuite demo library');
  doc.setProducer('NookSuite demo library');

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);

  const page1 = doc.addPage([595.28, 841.89]);
  page1.drawRectangle({ x: 0, y: 0, width: 595.28, height: 841.89, color: PAPER });

  // Letterhead
  page1.drawRectangle({ x: 0, y: 792, width: 595.28, height: 50, color: rgb(0.08, 0.15, 0.15) });
  page1.drawText('NORTHWIND', { x: 64, y: 808, size: 13, font: bold, color: rgb(0.98, 0.97, 0.93) });
  page1.drawText('STUDIO', { x: 151, y: 808, size: 13, font: regular, color: rgb(0.72, 0.80, 0.76) });
  page1.drawText('BRAND  /  DIGITAL  /  EDITORIAL', { x: 372, y: 810, size: 6.5, font: regular, color: rgb(0.68, 0.75, 0.72) });

  page1.drawText('SERVICES AGREEMENT', { x: 64, y: 735, size: 22, font: bold, color: INK });
  page1.drawText('Website refresh  /  Phase one', { x: 64, y: 713, size: 10, font: regular, color: MUTED });
  drawRule(page1, 64, 695, 467, SAND, 1.4);

  // Meta grid
  const meta = [
    ['PREPARED FOR', 'Harbor & Pine Coffee Co.'],
    ['PROJECT', 'Website refresh, phase one'],
    ['AGREEMENT NO.', 'NW-2026-014'],
    ['DATE', '12 March 2026'],
  ];
  const metaX = [64, 196, 368, 472];
  for (let i = 0; i < meta.length; i += 1) {
    const [label, value] = meta[i];
    page1.drawText(label, { x: metaX[i], y: 663, size: 6.4, font: bold, color: MUTED });
    page1.drawText(value, { x: metaX[i], y: 648, size: 8.2, font: regular, color: INK });
  }

  let y = 608;
  page1.drawText('1.  SCOPE OF SERVICES', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 20;
  y = drawWrapped(
    page1,
    'Northwind Studio will audit the current Harbor & Pine site, define a focused content model, and design and build a responsive storefront for the spring menu launch. The engagement covers discovery, interface design, front-end implementation, and a handover session for the Harbor & Pine team.',
    { x: 64, y, width: 467, font: regular, size: 9.4, color: BODY },
  );
  y -= 10;
  page1.drawText('2.  DELIVERABLES', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 18;
  const deliverables = [
    ['01', 'Discovery summary and sitemap', 'A short written audit, content inventory, and agreed page structure.'],
    ['02', 'Design system and page designs', 'Core type, color, spacing, and responsive layouts for six page templates.'],
    ['03', 'Build and launch support', 'Production build, accessibility pass, analytics check, and a 45-minute handover.'],
  ];
  for (const [n, title, copy] of deliverables) {
    page1.drawText(n, { x: 64, y, size: 7, font: mono, color: SAND });
    page1.drawText(title, { x: 88, y, size: 9, font: bold, color: INK });
    y -= 13;
    y = drawWrapped(page1, copy, { x: 88, y, width: 440, font: regular, size: 8.4, color: BODY, lineHeight: 1.35 });
    y -= 11;
  }

  y -= 2;
  page1.drawText('3.  SCHEDULE', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 16;
  const rows = [
    ['Kickoff and discovery', '16 Mar 2026', '20 Mar 2026'],
    ['Design review', '23 Mar 2026', '03 Apr 2026'],
    ['Build and QA', '06 Apr 2026', '24 Apr 2026'],
    ['Launch window', '27 Apr 2026', '30 Apr 2026'],
  ];
  page1.drawText('PHASE', { x: 64, y, size: 6.4, font: bold, color: MUTED });
  page1.drawText('START', { x: 360, y, size: 6.4, font: bold, color: MUTED });
  page1.drawText('FINISH', { x: 460, y, size: 6.4, font: bold, color: MUTED });
  y -= 5;
  drawRule(page1, 64, y, 467);
  y -= 12;
  for (const [phase, start, finish] of rows) {
    page1.drawText(phase, { x: 64, y, size: 8.4, font: regular, color: BODY });
    page1.drawText(start, { x: 360, y, size: 8.4, font: regular, color: BODY });
    page1.drawText(finish, { x: 460, y, size: 8.4, font: regular, color: BODY });
    y -= 16;
    drawRule(page1, 64, y + 4, 467, rgb(0.91, 0.92, 0.91), 0.4);
  }

  drawFooter(page1, 1, 3, regular);

  // Page 2
  const page2 = doc.addPage([595.28, 841.89]);
  page2.drawRectangle({ x: 0, y: 0, width: 595.28, height: 841.89, color: PAPER });
  page2.drawRectangle({ x: 0, y: 792, width: 595.28, height: 50, color: rgb(0.08, 0.15, 0.15) });
  page2.drawText('NORTHWIND', { x: 64, y: 808, size: 13, font: bold, color: rgb(0.98, 0.97, 0.93) });
  page2.drawText('STUDIO', { x: 151, y: 808, size: 13, font: regular, color: rgb(0.72, 0.80, 0.76) });
  page2.drawText('AGREEMENT  /  NW-2026-014', { x: 386, y: 810, size: 6.5, font: regular, color: rgb(0.68, 0.75, 0.72) });

  y = 735;
  page2.drawText('4.  FEES AND PAYMENT', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 20;
  const feeRows = [
    ['Discovery and content audit', '1', '1,400.00', '1,400.00'],
    ['Interface design', '1', '3,600.00', '3,600.00'],
    ['Front-end build and QA', '1', '4,200.00', '4,200.00'],
    ['Handover and launch support', '1', '800.00', '800.00'],
  ];
  page2.drawText('ITEM', { x: 64, y, size: 6.4, font: bold, color: MUTED });
  page2.drawText('QTY', { x: 350, y, size: 6.4, font: bold, color: MUTED });
  page2.drawText('RATE', { x: 395, y, size: 6.4, font: bold, color: MUTED });
  page2.drawText('AMOUNT', { x: 470, y, size: 6.4, font: bold, color: MUTED });
  y -= 5;
  drawRule(page2, 64, y, 467);
  y -= 14;
  for (const [item, qty, rate, amount] of feeRows) {
    page2.drawText(item, { x: 64, y, size: 8.4, font: regular, color: BODY });
    page2.drawText(qty, { x: 350, y, size: 8.4, font: regular, color: BODY });
    page2.drawText(rate, { x: 395, y, size: 8.4, font: regular, color: BODY });
    page2.drawText(amount, { x: 470, y, size: 8.4, font: regular, color: BODY });
    y -= 17;
  }
  drawRule(page2, 64, y + 5, 467);
  page2.drawText('TOTAL', { x: 395, y: y - 10, size: 8, font: bold, color: INK });
  page2.drawText('10,000.00', { x: 470, y: y - 10, size: 10, font: bold, color: INK });
  page2.drawText('USD', { x: 522, y: y - 10, size: 7, font: regular, color: MUTED });

  y -= 46;
  const paymentLine = 'A deposit of 50% is due on signature. The balance is due within 14 days of the final invoice.';
  const paymentWidth = regular.widthOfTextAtSize(paymentLine, 9.4);
  const paymentStart = y;
  y = drawWrapped(page2, paymentLine, { x: 64, y, width: 467, font: regular, size: 9.4, color: BODY });
  // Highlight the first sentence of the payment paragraph.
  const firstSentence = 'A deposit of 50% is due on signature.';
  const firstWidth = regular.widthOfTextAtSize(firstSentence, 9.4);
  addAnnotation(page2, doc, {
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Highlight'),
    Rect: [64, paymentStart - 2, 64 + firstWidth, paymentStart + 11],
    QuadPoints: [64, paymentStart + 11, 64 + firstWidth, paymentStart + 11, 64, paymentStart - 2, 64 + firstWidth, paymentStart - 2],
    C: [1, 0.83, 0.29],
    CA: PDFNumber.of(0.45),
    F: PDFNumber.of(4),
    T: PDFHexString.fromText('NookEdit'),
    Contents: PDFHexString.fromText('Deposit confirms the kickoff date.'),
    NM: PDFHexString.fromText('demo-highlight-payment'),
    P: page2.ref,
  });
  // A note pinned beside the fees heading.
  addAnnotation(page2, doc, {
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Text'),
    Rect: [522, 731, 540, 749],
    C: [0.95, 0.76, 0.31],
    F: PDFNumber.of(4),
    Name: PDFName.of('Comment'),
    T: PDFHexString.fromText('NookEdit'),
    Contents: PDFHexString.fromText('Confirm the deposit date with finance before sending.'),
    NM: PDFHexString.fromText('demo-note-fees'),
    P: page2.ref,
  });

  y -= 26;
  page2.drawText('5.  CLIENT RESPONSIBILITIES', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 18;
  const duties = [
    'Provide brand assets, product photography, and approved copy by 18 March 2026.',
    'Nominate one decision-maker for consolidated feedback.',
    'Review each milestone within three business days.',
  ];
  for (const duty of duties) {
    page2.drawText('•', { x: 64, y, size: 9, font: regular, color: SAND });
    y = drawWrapped(page2, duty, { x: 78, y, width: 450, font: regular, size: 9.2, color: BODY });
    y -= 8;
  }

  y -= 6;
  page2.drawText('6.  CONFIDENTIALITY', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 18;
  y = drawWrapped(
    page2,
    'Each party will keep the other party\'s non-public business information confidential and use it only to perform this agreement. This obligation survives the end of the engagement for two years.',
    { x: 64, y, width: 467, font: regular, size: 9.2, color: BODY },
  );

  y -= 8;
  page2.drawText('7.  INTELLECTUAL PROPERTY', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 18;
  y = drawWrapped(
    page2,
    'On final payment, Harbor & Pine receives a perpetual licence to use the delivered designs, code, and content for its own business. Northwind Studio retains ownership of its underlying tools and may show the work in its portfolio.',
    { x: 64, y, width: 467, font: regular, size: 9.2, color: BODY },
  );

  drawFooter(page2, 2, 3, regular);

  // Page 3
  const page3 = doc.addPage([595.28, 841.89]);
  page3.drawRectangle({ x: 0, y: 0, width: 595.28, height: 841.89, color: PAPER });
  page3.drawRectangle({ x: 0, y: 792, width: 595.28, height: 50, color: rgb(0.08, 0.15, 0.15) });
  page3.drawText('NORTHWIND', { x: 64, y: 808, size: 13, font: bold, color: rgb(0.98, 0.97, 0.93) });
  page3.drawText('STUDIO', { x: 151, y: 808, size: 13, font: regular, color: rgb(0.72, 0.80, 0.76) });
  page3.drawText('AGREEMENT  /  NW-2026-014', { x: 386, y: 810, size: 6.5, font: regular, color: rgb(0.68, 0.75, 0.72) });

  y = 735;
  page3.drawText('8.  REVISIONS AND CHANGE REQUESTS', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 20;
  y = drawWrapped(
    page3,
    'The fee includes two rounds of consolidated revisions per milestone. Additional rounds or new scope are quoted in writing before work begins and may move the schedule.',
    { x: 64, y, width: 467, font: regular, size: 9.2, color: BODY },
  );

  y -= 10;
  page3.drawText('9.  TERM AND TERMINATION', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 18;
  y = drawWrapped(
    page3,
    'Either party may end this agreement with 14 days\' written notice. Work completed to that date is payable. If Harbor & Pine ends the project without cause after design approval, the deposit is non-refundable.',
    { x: 64, y, width: 467, font: regular, size: 9.2, color: BODY },
  );

  y -= 10;
  page3.drawText('10.  LIMITATION OF LIABILITY', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 18;
  y = drawWrapped(
    page3,
    'Neither party is liable for indirect or consequential loss. Northwind Studio\'s total liability under this agreement is limited to the fees paid for the affected milestone.',
    { x: 64, y, width: 467, font: regular, size: 9.2, color: BODY },
  );

  y -= 10;
  page3.drawText('11.  GOVERNING LAW', { x: 64, y, size: 9, font: bold, color: ACCENT });
  y -= 18;
  y = drawWrapped(
    page3,
    'This agreement is governed by the laws of England and Wales. The parties will try to resolve any dispute in good faith before starting formal proceedings.',
    { x: 64, y, width: 467, font: regular, size: 9.2, color: BODY },
  );

  y -= 26;
  drawRule(page3, 64, y, 467, SAND, 1.2);
  y -= 24;
  page3.drawText('ACCEPTANCE', { x: 64, y, size: 9, font: bold, color: INK });
  y -= 22;
  page3.drawText('For Northwind Studio', { x: 64, y, size: 7.5, font: bold, color: MUTED });
  page3.drawText('For Harbor & Pine Coffee Co.', { x: 318, y, size: 7.5, font: bold, color: MUTED });
  y -= 42;
  page3.drawLine({ start: { x: 64, y }, end: { x: 250, y }, thickness: 0.8, color: INK });
  page3.drawLine({ start: { x: 318, y }, end: { x: 504, y }, thickness: 0.8, color: INK });
  page3.drawText('Avery Lane, Studio Director', { x: 64, y: y - 14, size: 8, font: regular, color: BODY });
  page3.drawText('Morgan Reyes, Founder', { x: 318, y: y - 14, size: 8, font: regular, color: BODY });
  page3.drawText('Date: 12 March 2026', { x: 64, y: y - 28, size: 7.5, font: regular, color: MUTED });
  page3.drawText('Date: ____________________', { x: 318, y: y - 28, size: 7.5, font: regular, color: MUTED });

  // A free-text annotation in the acceptance area.
  addAnnotation(page3, doc, {
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('FreeText'),
    Rect: [318, y - 74, 318 + 186, y - 44],
    C: [0.08, 0.12, 0.14],
    F: PDFNumber.of(4),
    T: PDFHexString.fromText('NookEdit'),
    Contents: PDFHexString.fromText('Approved for phase one — 12 Mar 2026'),
    DA: PDFString.of('/Helv 12 Tf 0 g'),
    Q: PDFNumber.of(0),
    NM: PDFHexString.fromText('demo-textbox-approval'),
    P: page3.ref,
  });

  drawFooter(page3, 3, 3, regular);

  return doc.save();
}

async function makeInvoice() {
  const doc = await PDFDocument.create();
  doc.setTitle('Invoice template - Northwind Studio');
  doc.setAuthor('Northwind Studio');
  doc.setCreator('NookSuite demo library');

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);

  const page = doc.addPage([595.28, 841.89]);
  page.drawRectangle({ x: 0, y: 0, width: 595.28, height: 841.89, color: PAPER });
  page.drawRectangle({ x: 0, y: 792, width: 595.28, height: 50, color: rgb(0.08, 0.15, 0.15) });
  page.drawText('NORTHWIND', { x: 64, y: 808, size: 13, font: bold, color: rgb(0.98, 0.97, 0.93) });
  page.drawText('STUDIO', { x: 151, y: 808, size: 13, font: regular, color: rgb(0.72, 0.80, 0.76) });
  page.drawText('INVOICE TEMPLATE', { x: 404, y: 810, size: 6.5, font: regular, color: rgb(0.68, 0.75, 0.72) });

  page.drawText('INVOICE', { x: 64, y: 735, size: 24, font: bold, color: INK });
  page.drawText('NW-2026-041', { x: 64, y: 716, size: 9, font: mono, color: ACCENT });
  page.drawText('ISSUED', { x: 386, y: 735, size: 6.4, font: bold, color: MUTED });
  page.drawText('20 April 2026', { x: 386, y: 720, size: 8.4, font: regular, color: INK });
  page.drawText('DUE', { x: 386, y: 702, size: 6.4, font: bold, color: MUTED });
  page.drawText('04 May 2026', { x: 386, y: 687, size: 8.4, font: regular, color: INK });
  drawRule(page, 64, 670, 467, SAND, 1.4);

  page.drawText('BILLED TO', { x: 64, y: 642, size: 6.4, font: bold, color: MUTED });
  page.drawText('Harbor & Pine Coffee Co.', { x: 64, y: 625, size: 9.4, font: bold, color: INK });
  page.drawText('14 Quay Street', { x: 64, y: 611, size: 8.4, font: regular, color: BODY });
  page.drawText('Bristol BS1 4QA', { x: 64, y: 598, size: 8.4, font: regular, color: BODY });
  page.drawText('accounts@harborandpine.example', { x: 64, y: 585, size: 8.4, font: regular, color: BODY });

  page.drawText('PROJECT', { x: 318, y: 642, size: 6.4, font: bold, color: MUTED });
  page.drawText('Website refresh, phase one', { x: 318, y: 625, size: 9.4, font: bold, color: INK });
  page.drawText('PO reference: HP-2041', { x: 318, y: 611, size: 8.4, font: regular, color: BODY });
  page.drawText('Agreement: NW-2026-014', { x: 318, y: 598, size: 8.4, font: regular, color: BODY });

  let y = 530;
  page.drawText('DESCRIPTION', { x: 64, y, size: 6.4, font: bold, color: MUTED });
  page.drawText('QTY', { x: 350, y, size: 6.4, font: bold, color: MUTED });
  page.drawText('RATE', { x: 395, y, size: 6.4, font: bold, color: MUTED });
  page.drawText('AMOUNT', { x: 470, y, size: 6.4, font: bold, color: MUTED });
  y -= 5;
  drawRule(page, 64, y, 467);
  y -= 16;
  const items = [
    ['Discovery and content audit', '1', '1,400.00', '1,400.00'],
    ['Interface design', '1', '3,600.00', '3,600.00'],
    ['Front-end build and QA', '1', '4,200.00', '4,200.00'],
    ['Handover and launch support', '1', '800.00', '800.00'],
  ];
  for (const [desc, qty, rate, amount] of items) {
    page.drawText(desc, { x: 64, y, size: 8.6, font: regular, color: BODY });
    page.drawText(qty, { x: 350, y, size: 8.6, font: regular, color: BODY });
    page.drawText(rate, { x: 395, y, size: 8.6, font: regular, color: BODY });
    page.drawText(amount, { x: 470, y, size: 8.6, font: regular, color: BODY });
    y -= 18;
    drawRule(page, 64, y + 6, 467, rgb(0.91, 0.92, 0.91), 0.4);
  }

  y -= 2;
  page.drawText('SUBTOTAL', { x: 395, y, size: 7.5, font: regular, color: MUTED });
  page.drawText('10,000.00', { x: 470, y, size: 8.6, font: regular, color: BODY });
  y -= 16;
  page.drawText('TAX (0%)', { x: 395, y, size: 7.5, font: regular, color: MUTED });
  page.drawText('0.00', { x: 470, y, size: 8.6, font: regular, color: BODY });
  y -= 20;
  drawRule(page, 380, y + 10, 151, INK, 0.8);
  page.drawText('TOTAL DUE', { x: 395, y, size: 7.5, font: bold, color: INK });
  page.drawText('10,000.00', { x: 470, y, size: 11, font: bold, color: INK });
  page.drawText('USD', { x: 522, y, size: 7, font: regular, color: MUTED });

  y -= 70;
  page.drawText('PAYMENT DETAILS', { x: 64, y, size: 6.4, font: bold, color: MUTED });
  page.drawText('Northwind Studio Ltd  /  Sort code 04-00-04  /  Account 1234 5678', { x: 64, y: y - 14, size: 8.4, font: regular, color: BODY });
  page.drawText('Please include the invoice number as the payment reference.', { x: 64, y: y - 28, size: 8.4, font: regular, color: BODY });

  page.drawRectangle({ x: 64, y: 104, width: 467, height: 68, color: rgb(0.95, 0.95, 0.92) });
  page.drawText('A NOTE FROM THE STUDIO', { x: 80, y: 150, size: 6.4, font: bold, color: ACCENT });
  drawWrapped(
    page,
    'Thank you for the clear brief and the quick reviews. The final files, component notes, and handover recording are in the shared project folder.',
    { x: 80, y: 134, width: 430, font: regular, size: 8.4, color: BODY, lineHeight: 1.4 },
  );

  drawFooter(page, 1, 1, regular);
  return doc.save();
}

function makeMarkdown() {
  return `# Client onboarding checklist

A short, repeatable path from signed agreement to kickoff.

## Before kickoff

- [x] Countersigned services agreement
- [x] Deposit invoice sent
- [ ] Brand assets collected
- [ ] Product photography shortlist approved
- [ ] Kickoff call booked

## First week

1. Confirm the decision-maker and review rhythm.
2. Walk through the content inventory.
3. Agree the launch window and rollback plan.

## Notes

Keep the library tidy: one folder per client, names in sentence case, no dates in the file name.

> The goal is a calm handoff, not a perfect checklist.
`;
}

function makeBrief() {
  return `PROJECT BRIEF
Harbor & Pine Coffee Co. — Website refresh, phase one

THE SHORT VERSION
A warm, fast storefront for the spring menu. Fewer pages, clearer paths to
wholesale enquiries and store visits, and a content model the team can edit
without calling a developer.

AUDIENCE
1. Regulars checking the menu and opening hours.
2. Wholesale buyers looking for beans and a contact.
3. Event planners checking the private hire options.

WHAT SUCCESS LOOKS LIKE
- Menu updates take under five minutes.
- Wholesale enquiries arrive through one form.
- The site loads comfortably on a mid-range phone.
- Every page has a clear next step.

OUT OF SCOPE
Online ordering, loyalty accounts, and a full e-commerce checkout. Phase two
can revisit those once the content model has settled.

OPEN QUESTIONS
- Do we keep the journal, or fold it into the story page?
- Who owns photography for the spring menu?
- Is the existing domain moving, or staying put?

Last updated: 18 December 2026
`;
}

function makeIntakeForm() {
  return (async () => {
    const doc = await PDFDocument.create();
    doc.setTitle('New Client Intake - Harbor & Pine Coffee Co.');
    doc.setAuthor('Northwind Studio');
    doc.setCreator('NookSuite demo library');
    doc.setProducer('NookSuite demo library');

    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const page = doc.addPage([612, 792]);
    page.drawRectangle({ x: 0, y: 0, width: 612, height: 792, color: PAPER });
    page.drawRectangle({ x: 0, y: 742, width: 612, height: 50, color: rgb(0.08, 0.15, 0.15) });
    page.drawText('NORTHWIND', { x: 64, y: 760, size: 13, font: bold, color: rgb(0.98, 0.97, 0.93) });
    page.drawText('STUDIO', { x: 151, y: 760, size: 13, font: regular, color: rgb(0.72, 0.80, 0.76) });
    page.drawText('CLIENT INTAKE  /  NW-2026-014', { x: 400, y: 762, size: 6.5, font: regular, color: rgb(0.68, 0.75, 0.72) });

    page.drawText('NEW CLIENT INTAKE', { x: 64, y: 692, size: 20, font: bold, color: INK });
    page.drawText('Harbor & Pine Coffee Co.  /  Website refresh, phase one', { x: 64, y: 670, size: 9.4, font: regular, color: MUTED });
    drawRule(page, 64, 654, 484, SAND, 1.2);

    page.drawText('1.  CONTACT', { x: 64, y: 624, size: 9, font: bold, color: ACCENT });
    page.drawText('2.  PROJECT SCOPE', { x: 64, y: 474, size: 9, font: bold, color: ACCENT });
    page.drawText('3.  NOTES FOR THE STUDIO', { x: 64, y: 376, size: 9, font: bold, color: ACCENT });

    const label = (text, x, y) => {
      page.drawText(text, { x, y, size: 6.8, font: bold, color: MUTED });
    };
    const fieldStyle = {
      borderColor: rgb(0.72, 0.76, 0.76),
      backgroundColor: rgb(1, 1, 1),
      borderWidth: 0.8,
      textColor: INK,
      font: regular,
      fontSize: 10,
    };

    const form = doc.getForm();

    label('PRIMARY CONTACT', 64, 600);
    const contact = form.createTextField('client.contact');
    contact.setText('Maya Castellano');
    contact.addToPage(page, { ...fieldStyle, x: 64, y: 568, width: 228, height: 24 });

    label('EMAIL', 320, 600);
    const email = form.createTextField('client.email');
    email.setText('maya@harborpine.example');
    email.addToPage(page, { ...fieldStyle, x: 320, y: 568, width: 228, height: 24 });

    label('PHONE', 64, 542);
    const phone = form.createTextField('client.phone');
    phone.setText('555 0142');
    phone.addToPage(page, { ...fieldStyle, x: 64, y: 510, width: 150, height: 24 });

    label('TARGET START', 242, 542);
    const start = form.createTextField('client.start');
    start.setText('16 March 2026');
    start.addToPage(page, { ...fieldStyle, x: 242, y: 510, width: 140, height: 24 });

    label('PRIMARY SERVICE', 410, 542);
    const service = form.createDropdown('client.service');
    service.addOptions(['Website refresh', 'Brand identity', 'Both']);
    service.select('Website refresh');
    service.addToPage(page, { ...fieldStyle, x: 410, y: 510, width: 138, height: 24 });

    label('DELIVERABLES IN SCOPE', 64, 452);
    const scopeOptions = [
      ['scope.menu', 'Spring menu launch', 64, 424, true],
      ['scope.wholesale', 'Wholesale page', 230, 424, true],
      ['scope.journal', 'Journal / story', 380, 424, false],
    ];
    for (const [id, text, x, y, checked] of scopeOptions) {
      const box = form.createCheckBox(`client.${id}`);
      box.addToPage(page, {
        x,
        y,
        width: 13,
        height: 13,
        borderColor: rgb(0.55, 0.6, 0.6),
        backgroundColor: rgb(1, 1, 1),
        textColor: INK,
        font: regular,
        fontSize: 10,
      });
      if (checked) box.check();
      page.drawText(text, { x: x + 20, y: y + 3, size: 9, font: regular, color: BODY });
    }

    label('INVOICE DELIVERY', 64, 412);
    const invoice = form.createRadioGroup('client.invoice');
    for (const [text, x, selected] of [
      ['Email', 175, true],
      ['Post', 255, false],
      ['Portal', 320, false],
    ]) {
      invoice.addOptionToPage(text, page, {
        x,
        y: 406,
        width: 13,
        height: 13,
        borderColor: rgb(0.55, 0.6, 0.6),
        backgroundColor: rgb(1, 1, 1),
        textColor: INK,
        font: regular,
        fontSize: 10,
      });
      if (selected) invoice.select(text);
      page.drawText(text, { x: x + 20, y: 408, size: 9, font: regular, color: BODY });
    }

    const notes = form.createTextField('client.notes');
    notes.enableMultiline();
    notes.setText('Please include the wholesale page in the first design review. Launch is targeted for late April.');
    notes.addToPage(page, {
      ...fieldStyle,
      x: 64,
      y: 230,
      width: 484,
      height: 118,
    });

    drawRule(page, 64, 190, 484);
    page.drawText('INTERNAL USE ONLY', { x: 64, y: 170, size: 6.4, font: bold, color: MUTED });
    page.drawText('Scope confirmed by both parties before kickoff. Store signed copy in the shared client folder.', {
      x: 64,
      y: 154,
      size: 8,
      font: regular,
      color: BODY,
    });
    drawRule(page, 64, 40, 484);
    page.drawText('NORTHWIND STUDIO', { x: 64, y: 24, size: 7, font: regular, color: MUTED });
    page.drawText('CLIENT INTAKE  /  01 OF 01', { x: 250, y: 24, size: 7, font: regular, color: MUTED });
    page.drawText('CONFIDENTIAL', { x: 505, y: 24, size: 7, font: regular, color: MUTED });

    form.updateFieldAppearances(regular);
    return doc.save();
  })();
}

async function main() {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });

  const agreement = await makeAgreement();
  const invoice = await makeInvoice();
  const intake = await makeIntakeForm();
  fs.writeFileSync(path.join(STAGE, 'Services-Agreement.pdf'), agreement);
  fs.writeFileSync(path.join(STAGE, 'Invoice-Template.pdf'), invoice);
  fs.writeFileSync(path.join(STAGE, 'Harbor-Pine-Intake.pdf'), intake);
  fs.writeFileSync(path.join(STAGE, 'Onboarding-Checklist.md'), makeMarkdown(), 'utf8');
  fs.writeFileSync(path.join(STAGE, 'Project-Brief.txt'), makeBrief(), 'utf8');

  // The PNG is produced by a separate PowerShell script; fail loudly if absent.
  const pngSource = path.join(WORK, 'Brand-Notes.png');
  if (fs.existsSync(pngSource)) {
    fs.copyFileSync(pngSource, path.join(STAGE, 'Brand-Notes.png'));
  } else {
    throw new Error(`Missing ${pngSource}. Run make-brand-notes.ps1 first.`);
  }

  const files = [
    ['Services-Agreement.pdf', 'application/pdf', '2026-12-15T09:12:00.000Z'],
    ['Invoice-Template.pdf', 'application/pdf', '2026-12-15T09:13:00.000Z'],
    ['Harbor-Pine-Intake.pdf', 'application/pdf', '2026-12-16T11:20:00.000Z'],
    ['Onboarding-Checklist.md', 'text/markdown', '2026-12-17T14:26:00.000Z'],
    ['Project-Brief.txt', 'text/plain', '2026-12-18T10:04:00.000Z'],
    ['Brand-Notes.png', 'image/png', '2026-12-18T10:06:00.000Z'],
  ];

  // Rebuild the demo library from scratch. This path is deliberately outside
  // the real Documents\NookSuite library.
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.mkdirSync(path.join(ROOT, '.nooksuite'), { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'documents'), { recursive: true });

  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  const id = (prefix) => {
    let value = '';
    for (let i = 0; i < 10; i += 1) value += alphabet[Math.floor(Math.random() * alphabet.length)];
    return `${prefix}${value}`;
  };
  const libraryId = id('lib_');
  const records = {};
  const now = '2026-12-18T10:10:00.000Z';

  for (const [name, mediaType, createdAt] of files) {
    const bytes = fs.readFileSync(path.join(STAGE, name));
    const docId = id('doc_');
    const directory = path.join(ROOT, 'documents', docId);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, name), bytes);
    records[docId] = {
      id: docId,
      name,
      mediaType,
      size: bytes.length,
      path: `documents/${docId}/${name}`,
      createdAt,
      updatedAt: createdAt,
    };
  }

  const library = {
    schemaVersion: 1,
    libraryId,
    createdAt: now,
    updatedAt: now,
    records,
  };
  fs.writeFileSync(
    path.join(ROOT, '.nooksuite', 'library.json'),
    `${JSON.stringify(library, null, 2)}\n`,
    'utf8',
  );

  console.log(`Demo library: ${ROOT}`);
  for (const record of Object.values(records)) {
    console.log(`  ${record.name} (${record.size} bytes)`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
