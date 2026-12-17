import {
  FONT, MARGIN, PAGE_H, PAGE_W, ensureFonts, newPage, pageImage, pdfFromImages, wrapText,
} from '../pos/pdfPages';
import { arabicDate } from '../club/messages';
import { localDay } from './messages';
import type { ReportCell, ReportDoc, ReportTable } from './report';

// A ReportDoc painted on A4 pages: black on white, Arabic shaped by the
// browser (see pos/pdfPages.ts for why the pages are drawn, not typeset).

const RIGHT = PAGE_W - MARGIN;
const WIDTH = PAGE_W - 2 * MARGIN;
const BOTTOM = PAGE_H - MARGIN - 50; // the page number sits below
const PAD = 12;
const LINE_H = 38;
const ROW_PAD = 14;
const TEXT = 28;
const TONE = { red: '#b3261e', green: '#1b5e20' };
const ARABIC = /[\u0600-\u06FF]/;

export interface ReportFile { base64: string; filename: string }

export async function buildReportPdf(doc: ReportDoc, shopName: string): Promise<ReportFile> {
  await ensureFonts();
  const images: string[] = [];
  let { canvas, ctx } = newPage();
  let y = MARGIN;

  const finishPage = () => {
    put(String(images.length + 1), PAGE_W / 2, PAGE_H - MARGIN - 20, 22, false, '#555', 'center');
    images.push(pageImage(canvas));
  };
  const nextPage = () => {
    finishPage();
    ({ canvas, ctx } = newPage());
    y = MARGIN;
  };
  const font = (size: number, bold: boolean) => { ctx.font = `${bold ? 700 : 400} ${size}px ${FONT}`; };
  function put(
    text: string, x: number, top: number, size: number, bold = false, color = '#000', align: CanvasTextAlign = 'right',
  ) {
    font(size, bold);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    // A date or a signed amount must stay left-to-right; words must not.
    ctx.direction = ARABIC.test(text) ? 'rtl' : 'ltr';
    ctx.fillText(text, x, top);
  }
  const rule = (color = '#999') => { ctx.fillStyle = color; ctx.fillRect(MARGIN, y, WIDTH, 2); };

  const drawTable = (t: ReportTable) => {
    const weights = t.columns.reduce((a, c) => a + c.weight, 0);
    let x = RIGHT;
    const cols = t.columns.map((c) => {
      const w = (WIDTH * c.weight) / weights;
      const col = { right: x - PAD, width: w - 2 * PAD };
      x -= w;
      return col;
    });
    const head = () => {
      const h = LINE_H + 2 * ROW_PAD;
      ctx.fillStyle = '#e3efe6';
      ctx.fillRect(MARGIN, y, WIDTH, h);
      t.columns.forEach((c, i) => put(c.title, cols[i].right, y + ROW_PAD, TEXT, true));
      y += h;
    };
    const row = (cells: ReportCell[], bold: boolean) => {
      font(TEXT, bold);
      const lines = cells.map((c, i) => wrapText(ctx, c.text, cols[i].width, 3));
      const h = Math.max(1, ...lines.map((l) => l.length)) * LINE_H + 2 * ROW_PAD;
      if (y + h > BOTTOM) { nextPage(); head(); }
      lines.forEach((ls, i) => {
        const tone = cells[i].tone;
        ls.forEach((l, n) => put(l, cols[i].right, y + ROW_PAD + n * LINE_H, TEXT, bold, tone && TONE[tone]));
      });
      y += h;
      rule();
    };

    // Heading, column titles and one row stay together.
    if (y + 60 + 2 * (LINE_H + 2 * ROW_PAD) > BOTTOM) nextPage();
    if (t.heading) { put(t.heading, RIGHT, y, 34, true); y += 56; }
    head();
    if (t.rows.length === 0) row([{ text: 'لا توجد حركات في هذه الفترة' }], false);
    t.rows.forEach((r) => row(r, false));
    if (t.total) row(t.total, true);
    y += 44;
  };

  put(doc.title, RIGHT, y, 50, true); y += 74;
  if (shopName.trim()) { put(shopName.trim(), RIGHT, y, 32, true); y += 48; }
  put(doc.subtitle, RIGHT, y, 28); y += 42;
  // The month in words: an iPhone's canvas reorders «2026-12-17» inside Arabic.
  put(`تاريخ الطباعة: ${arabicDate(localDay())}`, RIGHT, y, 28); y += 62;

  doc.tables.forEach(drawTable);

  const lineH = 60;
  if (y + doc.summary.length * lineH > BOTTOM) nextPage();
  doc.summary.forEach((s, i) => {
    const last = i === doc.summary.length - 1;
    put(s.label, RIGHT - PAD, y + 12, last ? 36 : 30, last);
    put(s.value, MARGIN + PAD, y + 12, last ? 36 : 30, last, '#000', 'left');
    y += lineH;
    if (!last) rule();
  });

  finishPage();
  const name = doc.title.replace(/[/\\:*?"<>|]/g, '').trim().replace(/\s+/g, '-');
  return { base64: await pdfFromImages(images), filename: `${name}-${localDay()}.pdf` };
}
