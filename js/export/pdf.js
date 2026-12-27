/*
 * A small, dependency-free PDF writer: text in Helvetica / Helvetica-Bold,
 * lines and filled rectangles. Enough for clean financial statements.
 * Coordinates are in points with the origin at the TOP-left of the page.
 */

// Helvetica glyph widths (1/1000 em) for ASCII 32–126.
const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

// Unicode → WinAnsi byte, with the glyph width (same in both weights).
const EXTRA = {
  '\u2212': [0x2d, 333], // minus sign → hyphen
  '\u2014': [0x97, 1000], // em dash
  '\u2013': [0x96, 556], // en dash
  '\u00b7': [0xb7, 278], // middle dot
  '\u2019': [0x92, 222], // right quote
  '\u2018': [0x91, 222],
  '\u201c': [0x93, 333],
  '\u201d': [0x94, 333],
  '\u2026': [0x85, 1000], // ellipsis
  '\u00a0': [0x20, 278],
  '\u00e9': [0xe9, 556],
};

function encodeChar(ch, bold) {
  const c = ch.charCodeAt(0);
  if (c >= 32 && c <= 126) return [c, (bold ? W_BOLD : W_REG)[c - 32]];
  if (EXTRA[ch]) return EXTRA[ch];
  return [0x3f, 556]; // '?'
}

/** Width of a string in points. */
export function textWidth(str, size, bold = false) {
  let w = 0;
  for (const ch of String(str)) w += encodeChar(ch, bold)[1];
  return (w * size) / 1000;
}

/** Shorten a string with an ellipsis so it fits in `max` points. */
export function fit(str, max, size, bold = false) {
  str = String(str ?? '');
  if (textWidth(str, size, bold) <= max) return str;
  while (str.length && textWidth(`${str}\u2026`, size, bold) > max) str = str.slice(0, -1);
  return `${str.trimEnd()}\u2026`;
}

/** Split text into lines no wider than `max` points. */
export function wrap(str, max, size, bold = false) {
  const lines = [];
  for (const para of String(str ?? '').split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, size, bold) <= max || !line) line = next;
      else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
}

function pdfString(str, bold) {
  let out = '(';
  for (const ch of String(str)) {
    const b = encodeChar(ch, bold)[0];
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += `\\${String.fromCharCode(b)}`;
    else if (b < 32 || b > 126) out += `\\${b.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(b);
  }
  return `${out})`;
}

const num = (n) => (Math.round(n * 100) / 100).toString();
const rgb = (c) => c.map((v) => num(v / 255)).join(' ');

class Page {
  constructor(doc) { this.doc = doc; this.ops = []; }

  text(x, y, str, { size = 10, bold = false, color = [0, 0, 0], align = 'left' } = {}) {
    if (str === '' || str == null) return this;
    let tx = x;
    if (align !== 'left') {
      const w = textWidth(str, size, bold);
      tx = align === 'right' ? x - w : x - w / 2;
    }
    const py = this.doc.height - y;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${rgb(color)} rg ${num(tx)} ${num(py)} Td ${pdfString(str, bold)} Tj ET`);
    return this;
  }

  line(x1, y1, x2, y2, { width = 0.5, color = [0, 0, 0] } = {}) {
    const h = this.doc.height;
    this.ops.push(`${num(width)} w ${rgb(color)} RG ${num(x1)} ${num(h - y1)} m ${num(x2)} ${num(h - y2)} l S`);
    return this;
  }

  rect(x, y, w, hgt, { fill = [240, 240, 240] } = {}) {
    const h = this.doc.height;
    this.ops.push(`${rgb(fill)} rg ${num(x)} ${num(h - y - hgt)} ${num(w)} ${num(hgt)} re f`);
    return this;
  }
}

export class PdfDoc {
  /** A4 portrait by default. */
  constructor({ width = 595.28, height = 841.89, title = '', author = '' } = {}) {
    this.width = width;
    this.height = height;
    this.title = title;
    this.author = author;
    this.pages = [];
  }

  addPage() { const p = new Page(this); this.pages.push(p); return p; }

  /** The finished PDF file as bytes. */
  toBytes() {
    const objects = []; // index i holds object number i+1
    const add = (body) => { objects.push(body); return objects.length; };

    const catalog = add(null);
    const pagesObj = add(null);
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    for (const page of this.pages) {
      const stream = page.ops.join('\n');
      const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
    }
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    const info = add(`<< /Title ${pdfString(this.title)} /Author ${pdfString(this.author)} /Producer (Salary Tracker) >>`);

    let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n';
    const offsets = [];
    objects.forEach((body, i) => {
      offsets.push(out.length);
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

    // Every character is a single byte (0–255), so string length == byte offset.
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return bytes;
  }
}
