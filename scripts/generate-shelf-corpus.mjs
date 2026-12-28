#!/usr/bin/env node
/**
 * Deterministic labeled shelf-scan corpus.
 * Regenerates evals/shelf-corpus/{images,labels,catalog} from a fixed seed.
 *
 *   node scripts/generate-shelf-corpus.mjs
 */
import { PNG } from 'pngjs';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const OUT = join(ROOT, 'evals', 'shelf-corpus');
const FONT = JSON.parse(readFileSync(join(OUT, 'font5x7.json'), 'utf8'));

const CORPUS_VERSION = 1;
const SHELF_BG = [214, 198, 168];
const WOOD = [92, 64, 40];

/** @typedef {{ title: string, author: string, isbn: string, spineTitle?: string, spineAuthor?: string, pages?: number }} Book */

/** @type {Record<string, Book>} */
const BOOKS = {
  dune: { title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719', pages: 412 },
  duneMessiah: { title: 'Dune Messiah', author: 'Frank Herbert', isbn: '9780593098233', pages: 331 },
  duneSecrets: { title: "The Secrets of Frank Herbert's Dune", author: 'SparkNotes', isbn: '9781586632690', pages: 120 },
  kindred: { title: 'Kindred', author: 'Octavia E. Butler', isbn: '9780807083697', pages: 264 },
  leftHand: { title: 'The Left Hand of Darkness', author: 'Ursula K. Le Guin', isbn: '9780441478125', pages: 304 },
  nineteen: { title: 'Nineteen Eighty-Four', author: 'George Orwell', isbn: '9780141036144', pages: 328 },
  brave: { title: 'Brave New World', author: 'Aldous Huxley', isbn: '9780060850524', pages: 288 },
  braveNotes: { title: 'Brave New World SparkNotes', author: 'SparkNotes', isbn: '9781586633512', pages: 96 },
  gatsby: { title: 'The Great Gatsby', author: 'F. Scott Fitzgerald', isbn: '9780743273565', pages: 180 },
  gatsbyNotes: { title: "CliffsNotes on Fitzgerald's The Great Gatsby", author: 'CliffsNotes', isbn: '9780764586172', pages: 104 },
  pride: { title: 'Pride and Prejudice', author: 'Jane Austen', isbn: '9780141439518', pages: 435 },
  hobbit: { title: 'The Hobbit', author: 'J.R.R. Tolkien', isbn: '9780547928227', pages: 300 },
  neuro: { title: 'Neuromancer', author: 'William Gibson', isbn: '9780441569595', pages: 271 },
  foundation: { title: 'Foundation', author: 'Isaac Asimov', isbn: '9780553293357', pages: 244 },
  foundationEmpire: { title: 'Foundation and Empire', author: 'Isaac Asimov', isbn: '9780553293371', pages: 247 },
  beloved: { title: 'Beloved', author: 'Toni Morrison', isbn: '9781400033416', pages: 324 },
  catcher: { title: 'The Catcher in the Rye', author: 'J.D. Salinger', isbn: '9780316769488', pages: 277 },
  mockingbird: { title: 'To Kill a Mockingbird', author: 'Harper Lee', isbn: '9780061120084', pages: 336 },
  fahrenheit: { title: 'Fahrenheit 451', author: 'Ray Bradbury', isbn: '9781451673319', pages: 194 },
  handmaid: { title: "The Handmaid's Tale", author: 'Margaret Atwood', isbn: '9780385490818', pages: 311 },
  dispossessed: { title: 'The Dispossessed', author: 'Ursula K. Le Guin', isbn: '9780061054884', pages: 387 },
  hyperion: { title: 'Hyperion', author: 'Dan Simmons', isbn: '9780553283686', pages: 482 },
  ender: { title: "Ender's Game", author: 'Orson Scott Card', isbn: '9780812550702', pages: 324 },
  hitchhiker: { title: "The Hitchhiker's Guide to the Galaxy", author: 'Douglas Adams', isbn: '9780345391803', pages: 193 },
  slaughter: { title: 'Slaughterhouse-Five', author: 'Kurt Vonnegut', isbn: '9780385333849', pages: 275 },
  beloved2: { title: 'Song of Solomon', author: 'Toni Morrison', isbn: '9781400033423', pages: 337 },
  miserables: { title: 'Les Misérables', author: 'Victor Hugo', isbn: '9780451419439', pages: 1463 },
  solitude: { title: 'One Hundred Years of Solitude', author: 'Gabriel García Márquez', isbn: '9780060883287', pages: 417 },
  lightness: { title: 'The Unbearable Lightness of Being', author: 'Milan Kundera', isbn: '9780061148521', pages: 314 },
  nameRose: { title: 'The Name of the Rose', author: 'Umberto Eco', isbn: '9780156001311', pages: 536 },
  crime: { title: 'Crime and Punishment', author: 'Fyodor Dostoevsky', isbn: '9780486415871', pages: 430 },
  anna: { title: 'Anna Karenina', author: 'Leo Tolstoy', isbn: '9780143035008', pages: 864 },
};

const PALETTE = [
  [168, 42, 48], [36, 72, 168], [36, 130, 72], [120, 48, 150], [200, 140, 40],
  [28, 90, 150], [170, 70, 40], [48, 48, 52], [210, 210, 206], [90, 30, 70],
  [20, 110, 120], [180, 90, 30], [60, 90, 40], [140, 40, 90], [40, 40, 110],
  [190, 170, 80], [80, 20, 20], [30, 80, 80], [100, 100, 40], [50, 50, 90],
  [160, 50, 90], [70, 120, 50], [30, 60, 100], [150, 80, 50],
];

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function createImage(width, height, color) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = color[0];
    data[i * 4 + 1] = color[1];
    data[i * 4 + 2] = color[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function setPixel(img, x, y, color, alpha = 1) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const i = (Math.floor(y) * img.width + Math.floor(x)) * 4;
  img.data[i] = Math.round(img.data[i] * (1 - alpha) + color[0] * alpha);
  img.data[i + 1] = Math.round(img.data[i + 1] * (1 - alpha) + color[1] * alpha);
  img.data[i + 2] = Math.round(img.data[i + 2] * (1 - alpha) + color[2] * alpha);
  img.data[i + 3] = 255;
}

function fillRect(img, x, y, w, h, color) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w));
  const y1 = Math.min(img.height, Math.ceil(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) setPixel(img, xx, yy, color);
  }
}

function luminance(color) {
  return color[0] * 0.299 + color[1] * 0.587 + color[2] * 0.114;
}

function textColor(bg) {
  return luminance(bg) > 150 ? [18, 18, 18] : [245, 245, 240];
}

function foldChar(ch) {
  const map = {
    á: 'a', à: 'a', ä: 'a', â: 'a', Á: 'A', À: 'A', Ä: 'A',
    é: 'e', è: 'e', ë: 'e', ê: 'e', É: 'E', È: 'E',
    í: 'i', ì: 'i', ï: 'i', Í: 'I',
    ó: 'o', ò: 'o', ö: 'o', ô: 'o', Ó: 'O',
    ú: 'u', ù: 'u', ü: 'u', Ú: 'U',
    ñ: 'n', Ñ: 'N', ç: 'c', Ç: 'C',
    '’': "'", '‘': "'", '“': '"', '”': '"',
  };
  return map[ch] ?? ch;
}

function glyph(ch) {
  const folded = foldChar(ch);
  return FONT[folded] || FONT[folded.toUpperCase()] || FONT['?'];
}

function drawGlyph(img, ch, x, y, scale, color) {
  const rows = glyph(ch);
  const h = rows.length;
  const w = rows[0].length;
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      if (rows[row][col] !== '1') continue;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          setPixel(img, x + col * scale + sx, y + row * scale + sy, color);
        }
      }
    }
  }
  if (/[áéíóúÁÉÍÓÚàèìòù]/.test(ch)) {
    const cx = x + Math.floor((w * scale) / 2);
    setPixel(img, cx, y - scale, color);
    setPixel(img, cx + 1, y - scale - 1, color);
  }
  if (/[äëïöüÄËÏÖÜ]/.test(ch)) {
    setPixel(img, x + scale, y - scale, color);
    setPixel(img, x + (w - 2) * scale, y - scale, color);
  }
  if (/[ñÑ]/.test(ch)) {
    for (let i = 0; i < w * scale; i++) setPixel(img, x + i, y - scale, color);
  }
}

function measureText(text, scale) {
  return Math.max(0, text.length * 6 * scale - scale);
}

function drawText(img, text, x, y, scale, color) {
  let cursor = 0;
  for (const ch of text) {
    drawGlyph(img, ch, x + cursor, y, scale, color);
    cursor += 6 * scale;
  }
}

function renderTextBitmap(text, scale, color) {
  const width = Math.max(1, measureText(text, scale));
  const height = 8 * scale;
  const data = Array.from({ length: width * height }, () => null);
  const fake = {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
  };
  drawText(fake, text, 0, scale, scale, color);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (fake.data[i + 3] === 255 && (fake.data[i] !== 0 || fake.data[i + 1] !== 0 || fake.data[i + 2] !== 0 || color[0] + color[1] + color[2] === 0)) {
        if (fake.data[i] === color[0] && fake.data[i + 1] === color[1] && fake.data[i + 2] === color[2]) {
          data[y * width + x] = color;
        }
      }
    }
  }
  return { width, height, data };
}

function blitRotated(img, bitmap, destX, destY, rotate) {
  for (let y = 0; y < bitmap.height; y++) {
    for (let x = 0; x < bitmap.width; x++) {
      const color = bitmap.data[y * bitmap.width + x];
      if (!color) continue;
      if (rotate === 90) {
        // Clockwise: text reads bottom-to-top.
        setPixel(img, destX + (bitmap.height - 1 - y), destY + x, color);
      } else if (rotate === 270) {
        setPixel(img, destX + y, destY + (bitmap.width - 1 - x), color);
      } else {
        setPixel(img, destX + x, destY + y, color);
      }
    }
  }
}

function drawShelfBackdrop(img) {
  fillRect(img, 0, 0, img.width, img.height, SHELF_BG);
  fillRect(img, 0, img.height - 18, img.width, 18, WOOD);
  fillRect(img, 0, 0, img.width, 10, WOOD);
}

function aabbFromQuad(points) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.max(0, Math.min(...xs));
  const y = Math.max(0, Math.min(...ys));
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(Math.max(...xs) - x),
    height: Math.round(Math.max(...ys) - y),
  };
}

function fillQuad(img, points, color) {
  const box = aabbFromQuad(points);
  const [p0, p1, p2, p3] = points;
  const minX = box.x;
  const minY = box.y;
  const maxX = box.x + box.width;
  const maxY = box.y + box.height;
  const sign = (ax, ay, bx, by, cx, cy) => (ax - cx) * (by - cy) - (bx - cx) * (ay - cy);
  const inside = (x, y) => {
    const b1 = sign(x, y, p0[0], p0[1], p1[0], p1[1]) < 0;
    const b2 = sign(x, y, p1[0], p1[1], p2[0], p2[1]) < 0;
    const b3 = sign(x, y, p2[0], p2[1], p3[0], p3[1]) < 0;
    const b4 = sign(x, y, p3[0], p3[1], p0[0], p0[1]) < 0;
    return (b1 === b2) && (b2 === b3) && (b3 === b4);
  };
  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) {
      if (inside(x + 0.5, y + 0.5)) setPixel(img, x, y, color);
    }
  }
}

function spineLabel(book, style) {
  const title = book.spineTitle ?? (style === 'allcaps' ? book.title.toUpperCase() : book.title);
  const author = book.spineAuthor ?? (style === 'allcaps' ? book.author.toUpperCase() : book.author);
  return { title, author };
}

function drawVerticalSpine(img, spec) {
  const {
    x, y, width, height, color, book, style = 'mixed', rotate = 90, tilt = 0, scale = 3,
  } = spec;
  const rad = (tilt * Math.PI) / 180;
  const dx = Math.tan(rad) * height;
  const points = [
    [x, y + height],
    [x + width, y + height],
    [x + width + dx, y],
    [x + dx, y],
  ];
  fillQuad(img, points, color);
  const ink = textColor(color);
  const labels = spineLabel(book, style);
  const title = labels.title;
  const author = labels.author;
  let textScale = Math.max(2, Math.min(3, Math.floor((width - 10) / 8)));
  while (textScale > 2 && measureText(title, textScale) > height - 48) textScale -= 1;
  if (rotate === 0) {
    const maxChars = Math.max(4, Math.floor((width - 10) / (6 * textScale)));
    drawText(img, title.slice(0, maxChars), x + 6, y + 16, textScale, ink);
    drawText(img, author.slice(0, maxChars), x + 6, y + 20 + 10 * textScale, Math.max(2, textScale - 1), ink);
  } else {
    const titleBmp = renderTextBitmap(title, textScale, ink);
    const authorScale = Math.max(2, textScale - 1);
    const authorBmp = renderTextBitmap(author, authorScale, ink);
    const titleLen = rotate === 90 || rotate === 270 ? titleBmp.width : titleBmp.height;
    const startAlong = y + Math.max(12, Math.floor((height - titleLen) / 2));
    const titleAcross = x + Math.max(3, Math.floor((width - titleBmp.height) / 2) + Math.floor(dx / 2));
    if (rotate === 90) blitRotated(img, titleBmp, titleAcross, startAlong, 90);
    else blitRotated(img, titleBmp, titleAcross, startAlong, 270);
    if (width >= titleBmp.height + authorBmp.height + 8) {
      const authorAcross = titleAcross + titleBmp.height + 3;
      const authorLen = authorBmp.width;
      const authorAlong = y + Math.max(12, Math.floor((height - authorLen) / 2));
      blitRotated(img, authorBmp, authorAcross, authorAlong, rotate);
    }
  }
  return {
    box: aabbFromQuad(points),
    title: book.title,
    author: book.author,
    isbn: book.isbn,
    spineText: `${labels.title}\n${labels.author}`,
    legible: spec.legible !== false,
    trap: spec.trap ?? null,
  };
}

function drawHorizontalBook(img, spec) {
  const { x, y, width, height, color, book, style = 'mixed' } = spec;
  fillRect(img, x, y, width, height, color);
  const ink = textColor(color);
  const labels = spineLabel(book, style);
  const scale = Math.max(2, Math.min(3, Math.floor((height - 8) / 8)));
  drawText(img, labels.title.slice(0, 22), x + 8, y + 6, scale, ink);
  drawText(img, labels.author.slice(0, 22), x + 8, y + 8 + 8 * scale, Math.max(2, scale - 1), ink);
  return {
    box: { x, y, width, height },
    title: book.title,
    author: book.author,
    isbn: book.isbn,
    spineText: `${labels.title}\n${labels.author}`,
    legible: spec.legible !== false,
    trap: spec.trap ?? null,
  };
}

function applyLowLight(img, factor) {
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = Math.round(img.data[i] * factor);
    img.data[i + 1] = Math.round(img.data[i + 1] * factor);
    img.data[i + 2] = Math.round(img.data[i + 2] * factor);
  }
}

function applyGlare(img, rng) {
  const cx = Math.floor(img.width * (0.35 + rng() * 0.3));
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const d = Math.abs(x - cx - (y - img.height / 2) * 0.15);
      if (d < 28) {
        const alpha = (1 - d / 28) * 0.55;
        setPixel(img, x, y, [255, 255, 255], alpha);
      }
    }
  }
}

function applyOcclusion(img, box) {
  fillRect(img, box.x + Math.floor(box.width * 0.15), box.y, Math.floor(box.width * 0.9), Math.floor(box.height * 0.28), [46, 92, 48]);
}

function drawPlant(img, x, y) {
  fillRect(img, x + 10, y + 70, 28, 50, [120, 72, 40]);
  for (let i = 0; i < 18; i++) {
    const lx = x + 8 + (i % 6) * 6;
    const ly = y + 10 + Math.floor(i / 6) * 18;
    fillRect(img, lx, ly, 10, 22, [34, 120 + (i % 3) * 20, 48]);
  }
}

function drawBookend(img, x, y, h) {
  fillRect(img, x, y, 18, h, [70, 70, 74]);
  fillRect(img, x + 4, y + 8, 10, h - 16, [110, 110, 116]);
}

function writePng(img, path) {
  const png = new PNG({ width: img.width, height: img.height, filterType: -1 });
  png.data = img.data;
  writeFileSync(path, PNG.sync.write(png));
}

function googleVolume(book, extra = {}) {
  return {
    volumeInfo: {
      title: extra.title ?? book.title,
      authors: extra.authors ?? [book.author],
      pageCount: extra.pages ?? book.pages ?? 240,
      imageLinks: { thumbnail: `https://books.google.com/cover/${book.isbn}.jpg` },
      industryIdentifiers: [{ type: 'ISBN_13', identifier: extra.isbn ?? book.isbn }],
    },
  };
}

function openLibraryDoc(book, extra = {}) {
  return {
    title: extra.title ?? book.title,
    author_name: extra.authors ?? [book.author],
    number_of_pages_median: extra.pages ?? book.pages ?? 240,
    cover_i: 1000 + (book.isbn.charCodeAt(12) || 1),
    isbn: [extra.isbn ?? book.isbn],
  };
}

function catalogEntry(book, traps = []) {
  const googleItems = [...traps.map((trap) => googleVolume(trap)), googleVolume(book)];
  const olDocs = [...traps.map((trap) => openLibraryDoc(trap)), openLibraryDoc(book)];
  return {
    title: book.title,
    author: book.author,
    isbn: book.isbn,
    google: { totalItems: googleItems.length, items: googleItems },
    openLibrary: { numFound: olDocs.length, docs: olDocs },
    traps: traps.map((trap) => ({ title: trap.title, author: trap.author, isbn: trap.isbn })),
  };
}

function layoutRow(books, options) {
  const {
    width, height, gap = 6, margin = 16, style = 'mixed', rotate = 90,
    tilt = 0, sameColor = false, varyWidth = true, scale = 3, y = 22, spineH,
  } = options;
  const imgH = height;
  const tiltPad = Math.ceil(Math.abs(Math.tan((tilt * Math.PI) / 180)) * (spineH ?? (imgH - 48))) + 8;
  const usable = width - margin * 2 - tiltPad - gap * (books.length - 1);
  const spines = [];
  let x = margin + (tilt < 0 ? tiltPad : 0);
  const rng = options.rng ?? mulberry32(1);
  const even = Math.max(24, Math.floor(usable / books.length));
  books.forEach((book, index) => {
    const widthJitter = varyWidth ? 0.82 + rng() * 0.36 : 1;
    const remaining = books.length - index;
    const maxW = width - margin - tiltPad - x - gap * (remaining - 1) - 24 * (remaining - 1);
    const spineW = Math.max(24, Math.min(maxW, 118, Math.round(even * widthJitter)));
    const color = sameColor ? PALETTE[2] : PALETTE[index % PALETTE.length];
    spines.push({
      x, y, width: spineW, height: spineH ?? (imgH - 48),
      color, book, style, rotate, tilt, scale, trap: book.trap ?? null, legible: book.legible,
    });
    x += spineW + gap;
  });
  return spines;
}

function renderCase(def) {
  const img = createImage(def.width, def.height, SHELF_BG);
  drawShelfBackdrop(img);
  const labels = [];
  if (def.clutter === 'bookends-plant') {
    drawBookend(img, 10, 22, def.height - 48);
    drawPlant(img, def.width - 70, def.height - 150);
  }
  for (const spec of def.draw) {
    if (spec.kind === 'horizontal') labels.push(drawHorizontalBook(img, spec));
    else if (spec.kind === 'gap') continue;
    else labels.push(drawVerticalSpine(img, spec));
  }
  if (def.lowLight) applyLowLight(img, def.lowLight);
  if (def.glare) applyGlare(img, mulberry32(def.seed));
  if (def.occlude && labels[1]) applyOcclusion(img, labels[1].box);
  return { img, labels };
}

function pick(keys) {
  return keys.map((key) => BOOKS[key]);
}

function makeCases() {
  const cases = [];

  const cleanDefs = [
    { id: 'clean-4-mixed', books: pick(['dune', 'kindred', 'leftHand', 'nineteen']), style: 'mixed', seed: 11 },
    { id: 'clean-6-allcaps', books: pick(['brave', 'gatsby', 'pride', 'hobbit', 'neuro', 'foundation']), style: 'allcaps', seed: 12 },
    { id: 'clean-8-mixed', books: pick(['beloved', 'catcher', 'mockingbird', 'fahrenheit', 'handmaid', 'dispossessed', 'hyperion', 'ender']), style: 'mixed', seed: 13 },
    { id: 'clean-10-varied', books: pick(['dune', 'kindred', 'gatsby', 'pride', 'hobbit', 'beloved', 'fahrenheit', 'hyperion', 'hitchhiker', 'slaughter']), style: 'mixed', seed: 14 },
    { id: 'clean-12-colors', books: pick(['dune', 'kindred', 'leftHand', 'nineteen', 'brave', 'gatsby', 'pride', 'hobbit', 'neuro', 'foundation', 'beloved', 'catcher']), style: 'mixed', seed: 15 },
    { id: 'clean-15-row', books: pick(['dune', 'kindred', 'leftHand', 'nineteen', 'brave', 'gatsby', 'pride', 'hobbit', 'neuro', 'foundation', 'beloved', 'catcher', 'mockingbird', 'fahrenheit', 'handmaid']), style: 'mixed', seed: 16 },
    { id: 'clean-5-allcaps', books: pick(['neuromancer', 'foundation', 'hyperion', 'ender', 'hitchhiker'].map((k) => (k === 'neuromancer' ? 'neuro' : k))), style: 'allcaps', seed: 17 },
    { id: 'clean-7-mixed-authors', books: pick(['dispossessed', 'handmaid', 'slaughter', 'beloved2', 'crime', 'anna', 'nameRose']), style: 'mixed', seed: 18 },
  ];

  for (const def of cleanDefs) {
    const width = Math.max(720, 48 + def.books.length * 62);
    const height = 500;
    const rng = mulberry32(def.seed);
    const draw = layoutRow(def.books, { width, height, style: def.style, rng, rotate: 90, scale: 3 });
    cases.push({
      id: def.id, bucket: 'clean', width, height, seed: def.seed, draw,
      books: def.books,
    });
  }

  const stressBooks = pick(['dune', 'kindred', 'leftHand', 'nineteen', 'brave', 'gatsby']);
  cases.push({
    id: 'stress-tilt-pos-11', bucket: 'stress', width: 780, height: 500, seed: 21,
    draw: layoutRow(stressBooks, { width: 780, height: 500, tilt: 11, rng: mulberry32(21), rotate: 90 }),
    books: stressBooks,
  });
  cases.push({
    id: 'stress-tilt-neg-12', bucket: 'stress', width: 780, height: 500, seed: 22,
    draw: layoutRow(stressBooks, { width: 780, height: 500, tilt: -12, rng: mulberry32(22), rotate: 90 }),
    books: stressBooks,
  });
  cases.push({
    id: 'stress-same-color', bucket: 'stress', width: 780, height: 500, seed: 23,
    draw: layoutRow(stressBooks, { width: 780, height: 500, sameColor: true, rng: mulberry32(23), gap: 3, rotate: 90 }),
    books: stressBooks,
  });

  const stackBooks = pick(['hobbit', 'pride', 'foundation', 'beloved']);
  const stackDraw = stackBooks.map((book, i) => ({
    kind: 'horizontal',
    x: 80, y: 36 + i * 78, width: 520, height: 70,
    color: PALETTE[i + 3], book, style: 'mixed',
  }));
  cases.push({
    id: 'stress-horizontal-stack', bucket: 'stress', width: 700, height: 380, seed: 24,
    draw: stackDraw, books: stackBooks,
  });

  cases.push({
    id: 'stress-low-light', bucket: 'stress', width: 780, height: 500, seed: 25, lowLight: 0.38,
    draw: layoutRow(stressBooks, { width: 780, height: 500, rng: mulberry32(25), rotate: 90 }),
    books: stressBooks,
  });
  cases.push({
    id: 'stress-glare', bucket: 'stress', width: 780, height: 500, seed: 26, glare: true,
    draw: layoutRow(stressBooks, { width: 780, height: 500, rng: mulberry32(26), rotate: 90 }),
    books: stressBooks,
  });
  cases.push({
    id: 'stress-occlusion', bucket: 'stress', width: 780, height: 500, seed: 27, occlude: true,
    draw: layoutRow(stressBooks, { width: 780, height: 500, rng: mulberry32(27), rotate: 90 }).map((spec, i) => (
      i === 1 ? { ...spec, legible: false } : spec
    )),
    books: stressBooks,
  });

  const denseKeys = ['dune', 'kindred', 'leftHand', 'nineteen', 'brave', 'gatsby', 'pride', 'hobbit', 'neuro', 'foundation', 'beloved', 'catcher', 'mockingbird', 'fahrenheit', 'handmaid', 'dispossessed', 'hyperion', 'ender', 'hitchhiker', 'slaughter', 'crime', 'anna'];
  const denseBooks = pick(denseKeys);
  cases.push({
    id: 'stress-dense-22', bucket: 'stress', width: 1320, height: 500, seed: 28,
    draw: layoutRow(denseBooks, { width: 1320, height: 500, rng: mulberry32(28), gap: 3, rotate: 90, varyWidth: true }),
    books: denseBooks,
  });
  cases.push({
    id: 'stress-rotate-90', bucket: 'stress', width: 780, height: 500, seed: 29,
    draw: layoutRow(stressBooks, { width: 780, height: 500, rng: mulberry32(29), rotate: 90 }),
    books: stressBooks,
  });
  cases.push({
    id: 'stress-rotate-270', bucket: 'stress', width: 780, height: 500, seed: 30,
    draw: layoutRow(stressBooks, { width: 780, height: 500, rng: mulberry32(30), rotate: 270 }),
    books: stressBooks,
  });
  const diaBooks = pick(['miserables', 'solitude', 'lightness', 'nameRose', 'crime']);
  cases.push({
    id: 'stress-diacritics', bucket: 'stress', width: 760, height: 500, seed: 31,
    draw: layoutRow(diaBooks, { width: 760, height: 500, rng: mulberry32(31), rotate: 90 }),
    books: diaBooks,
  });
  cases.push({
    id: 'stress-leaning-mixed', bucket: 'stress', width: 800, height: 500, seed: 32,
    draw: layoutRow(stressBooks, { width: 800, height: 500, tilt: 10, rng: mulberry32(32), rotate: 90, varyWidth: true }),
    books: stressBooks,
  });

  const trapDune = [{ ...BOOKS.dune, spineTitle: 'FRANK HERBERT DUNE', spineAuthor: 'FRANK HERBERT', trap: 'companion' }];
  cases.push({
    id: 'trap-dune-companion', bucket: 'adversarial', width: 520, height: 500, seed: 41,
    draw: layoutRow(trapDune, { width: 520, height: 500, rng: mulberry32(41), rotate: 90, varyWidth: false }),
    books: trapDune,
    traps: { [BOOKS.dune.isbn]: [BOOKS.duneSecrets] },
  });

  const trapSequel = [
    { ...BOOKS.dune, spineTitle: 'DUNE', spineAuthor: 'FRANK HERBERT', trap: 'subset' },
    { ...BOOKS.duneMessiah, spineTitle: 'DUNE MESSIAH', spineAuthor: 'FRANK HERBERT', trap: 'sequel' },
  ];
  cases.push({
    id: 'trap-dune-sequel', bucket: 'adversarial', width: 420, height: 500, seed: 42,
    draw: layoutRow(trapSequel, { width: 420, height: 500, rng: mulberry32(42), rotate: 90 }),
    books: trapSequel,
    traps: { [BOOKS.dune.isbn]: [BOOKS.duneMessiah], [BOOKS.duneMessiah.isbn]: [BOOKS.dune] },
  });

  const trapBrave = [{ ...BOOKS.brave, spineTitle: 'BRAVE NEW WORLD', spineAuthor: 'ALDOUS HUXLEY', trap: 'ambiguous' }];
  cases.push({
    id: 'trap-brave-new-world', bucket: 'adversarial', width: 420, height: 500, seed: 43,
    draw: layoutRow(trapBrave, { width: 420, height: 500, rng: mulberry32(43), rotate: 90, varyWidth: false }),
    books: trapBrave,
    traps: { [BOOKS.brave.isbn]: [BOOKS.braveNotes] },
  });

  const trapGatsby = [{ ...BOOKS.gatsby, spineTitle: 'THE GREAT GATSBY', spineAuthor: 'F SCOTT FITZGERALD', trap: 'ambiguous' }];
  cases.push({
    id: 'trap-great-gatsby', bucket: 'adversarial', width: 420, height: 500, seed: 44,
    draw: layoutRow(trapGatsby, { width: 420, height: 500, rng: mulberry32(44), rotate: 90, varyWidth: false }),
    books: trapGatsby,
    traps: { [BOOKS.gatsby.isbn]: [BOOKS.gatsbyNotes] },
  });

  const trapKindred = [{ ...BOOKS.kindred, spineTitle: 'KINDRED', spineAuthor: 'OCTAVIABUTLER', trap: 'merged-ocr' }];
  cases.push({
    id: 'trap-merged-ocr-kindred', bucket: 'adversarial', width: 420, height: 500, seed: 45,
    draw: layoutRow(trapKindred, { width: 420, height: 500, rng: mulberry32(45), rotate: 90, varyWidth: false }),
    books: trapKindred,
  });

  const clutterBooks = pick(['nineteen', 'hobbit', 'fahrenheit', 'ender']);
  cases.push({
    id: 'trap-clutter-plants-bookends', bucket: 'adversarial', width: 820, height: 500, seed: 46,
    clutter: 'bookends-plant',
    draw: layoutRow(clutterBooks, { width: 700, height: 500, margin: 48, rng: mulberry32(46), rotate: 90 }),
    books: clutterBooks,
  });

  const trapSpark = [
    { ...BOOKS.gatsby, spineTitle: 'THE GREAT GATSBY', spineAuthor: 'F SCOTT FITZGERALD', trap: 'companion' },
    { ...BOOKS.brave, spineTitle: 'BRAVE NEW WORLD', spineAuthor: 'ALDOUS HUXLEY', trap: 'companion' },
  ];
  cases.push({
    id: 'trap-sparknotes-pair', bucket: 'adversarial', width: 480, height: 500, seed: 47,
    draw: layoutRow(trapSpark, { width: 480, height: 500, rng: mulberry32(47), rotate: 90 }),
    books: trapSpark,
    traps: { [BOOKS.gatsby.isbn]: [BOOKS.gatsbyNotes], [BOOKS.brave.isbn]: [BOOKS.braveNotes] },
  });

  const trapFoundation = [
    { ...BOOKS.foundation, spineTitle: 'FOUNDATION', spineAuthor: 'ISAAC ASIMOV', trap: 'subset' },
    { ...BOOKS.foundationEmpire, spineTitle: 'FOUNDATION AND EMPIRE', spineAuthor: 'ISAAC ASIMOV', trap: 'sequel' },
  ];
  cases.push({
    id: 'trap-subset-foundation', bucket: 'adversarial', width: 460, height: 500, seed: 48,
    draw: layoutRow(trapFoundation, { width: 460, height: 500, rng: mulberry32(48), rotate: 90 }),
    books: trapFoundation,
    traps: { [BOOKS.foundation.isbn]: [BOOKS.foundationEmpire], [BOOKS.foundationEmpire.isbn]: [BOOKS.foundation] },
  });

  return cases;
}

function main() {
  mkdirSync(join(OUT, 'images'), { recursive: true });
  mkdirSync(join(OUT, 'labels'), { recursive: true });
  mkdirSync(join(OUT, 'catalog'), { recursive: true });

  const cases = makeCases();
  const catalog = { version: CORPUS_VERSION, books: {}, queries: {} };

  for (const book of Object.values(BOOKS)) {
    catalog.books[book.isbn] = catalogEntry(book);
  }

  const manifestCases = [];
  for (const def of cases) {
    const { img, labels } = renderCase(def);
    const imageRel = `images/${def.id}.png`;
    writePng(img, join(OUT, imageRel));
    const label = {
      id: def.id,
      bucket: def.bucket,
      image: imageRel,
      width: def.width,
      height: def.height,
      spines: labels.map((spine, index) => ({
        id: `${def.id}-spine-${index + 1}`,
        ...spine,
      })),
    };
    writeFileSync(join(OUT, 'labels', `${def.id}.json`), `${JSON.stringify(label, null, 2)}\n`);
    for (const spine of labels) {
      const traps = def.traps?.[spine.isbn] ?? [];
      const book = Object.values(BOOKS).find((entry) => entry.isbn === spine.isbn);
      if (book) catalog.books[book.isbn] = catalogEntry(book, traps);
      const queryKeys = [
        spine.title,
        `${spine.title} ${spine.author}`,
        spine.spineText.replace(/\n/g, ' '),
        spine.author,
      ];
      for (const key of queryKeys) {
        catalog.queries[key.toLowerCase()] = spine.isbn;
      }
    }
    manifestCases.push({
      id: def.id,
      bucket: def.bucket,
      image: imageRel,
      labels: `labels/${def.id}.json`,
      spineCount: labels.length,
    });
  }

  writeFileSync(join(OUT, 'catalog', 'replay.json'), `${JSON.stringify(catalog, null, 2)}\n`);
  writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify({
    version: CORPUS_VERSION,
    generatedBy: 'scripts/generate-shelf-corpus.mjs',
    caseCount: manifestCases.length,
    cases: manifestCases,
  }, null, 2)}\n`);
  writeFileSync(join(OUT, 'VERSION'), `${CORPUS_VERSION}\n`);
  console.log(`Wrote ${manifestCases.length} shelf eval cases to ${OUT}`);
}

main();
