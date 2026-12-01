import JSZip from 'jszip';
import type { Lang } from './languages';

export interface Chapter {
  path: string;
  kind: 'html' | 'ncx';
}
export interface Book {
  zip: JSZip;
  opfPath: string;
  opf: Document;
  chapters: Chapter[];
  language?: string;
  title?: string;
}
/** One formatting-preserving text node and its normalized translation input. */
export interface Unit {
  node: Text;
  text: string;
}
export interface ParsedChapter {
  chapter: Chapter;
  doc: Document;
  units: Unit[];
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XML_DECL = '<?xml version="1.0" encoding="utf-8"?>\n';

const tag = (n: Node) => ((n as Element).localName ?? '').toLowerCase();
const els = (root: Document | Element, local: string) => Array.from(root.getElementsByTagNameNS('*', local));
const letters = (s: string) => /\p{L}/u.test(s);

function parseXml(text: string, mime: 'application/xml' | 'application/xhtml+xml'): Document {
  const doc = new DOMParser().parseFromString(text.replace(/^﻿/, ''), mime);
  if (doc.documentElement?.localName === 'parsererror' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('XML parse error');
  }
  return doc;
}

function serialize(doc: Document): string {
  const xml = new XMLSerializer().serializeToString(doc);
  return xml.startsWith('<?xml') ? xml : XML_DECL + xml;
}

function resolve(baseDir: string, href: string): string {
  // EPUB manifest hrefs are URI references relative to the OPF directory.
  const parts = baseDir ? baseDir.split('/') : [];
  let path = href.split(/[?#]/, 1)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep raw path */
  }
  if (path.startsWith('/')) parts.length = 0;
  for (const seg of path.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

export async function openBook(data: ArrayBuffer | Uint8Array | Blob): Promise<Book> {
  const zip = await JSZip.loadAsync(data);
  const container = await zip.file('META-INF/container.xml')?.async('string');
  if (!container) throw new Error('This does not look like an EPUB (META-INF/container.xml is missing).');
  const rawOpfPath = els(parseXml(container, 'application/xml'), 'rootfile')[0]?.getAttribute('full-path');
  let opfPath = rawOpfPath;
  if (opfPath) {
    try { opfPath = decodeURIComponent(opfPath); } catch { /* retain the literal ZIP path */ }
  }
  const opfText = opfPath ? await zip.file(opfPath)?.async('string') : undefined;
  if (!opfPath || !opfText) throw new Error('EPUB package document (OPF) not found.');
  const opf = parseXml(opfText, 'application/xml');
  const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';

  const manifest = new Map<string, { path: string; mime: string; props: string }>();
  for (const it of els(opf, 'item')) {
    manifest.set(it.getAttribute('id') ?? '', {
      path: resolve(baseDir, it.getAttribute('href') ?? ''),
      mime: it.getAttribute('media-type') ?? '',
      props: it.getAttribute('properties') ?? '',
    });
  }

  const chapters: Chapter[] = [];
  const seen = new Set<string>();
  const add = (path: string, kind: Chapter['kind']) => {
    if (!seen.has(path) && zip.file(path)) {
      seen.add(path);
      chapters.push({ path, kind });
    }
  };
  const isHtml = (m: string) => m === 'application/xhtml+xml' || m === 'text/html';

  for (const ref of els(opf, 'itemref')) {
    const item = manifest.get(ref.getAttribute('idref') ?? '');
    if (item && isHtml(item.mime)) add(item.path, 'html');
  }
  // Table of contents: EPUB3 nav document and EPUB2 NCX (often not in the spine).
  for (const item of manifest.values()) {
    if (isHtml(item.mime) && /\bnav\b/.test(item.props)) add(item.path, 'html');
    if (item.mime === 'application/x-dtbncx+xml') add(item.path, 'ncx');
  }

  if (chapters.length === 0) throw new Error('The EPUB package contains no readable XHTML or NCX documents.');

  return {
    zip,
    opfPath,
    opf,
    chapters,
    language: els(opf, 'language')[0]?.textContent ?? undefined,
    title: els(opf, 'title')[0]?.textContent ?? undefined,
  };
}

/* ---------- text extraction ---------- */

const BLOCK = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'td', 'th', 'dt', 'dd',
  'figcaption', 'caption', 'div', 'section', 'article', 'aside', 'header', 'footer', 'body', 'title',
]);
/** Never translated, and not descended into. */
const SKIP = new Set([
  'script', 'style', 'svg', 'math', 'pre', 'code', 'kbd', 'samp', 'var', 'sup', 'sub', 'rt', 'rp',
]);

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

function makeUnit(node: Text): Unit | undefined {
  const text = collapse(node.nodeValue ?? '');
  return letters(text) ? { node, text } : undefined;
}


/**
 * Extract translatable text without merging nodes across inline markup. Each text node is
 * translated independently so applying the result never empties or relocates an <em>,
 * <strong>, <span>, link, or other inline element. This trades some context across inline
 * boundaries for reliable preservation of the original EPUB formatting.
 */
function htmlUnits(doc: Document): Unit[] {
  const units: Unit[] = [];
  const push = (u?: Unit) => u && units.push(u);
  const isBlock = (e: Element) => BLOCK.has(tag(e));

  for (const el of Array.from(doc.getElementsByTagName('*')).filter(isBlock)) {
    const hasBlockDescendant = Array.from(el.getElementsByTagName('*')).some(isBlock);
    const visit = (node: Node) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          push(makeUnit(child as Text));
        } else if (child.nodeType === 1) {
          const childTag = tag(child);
          if (!SKIP.has(childTag)) visit(child);
        }
      }
    };

    if (hasBlockDescendant) {
      // Only direct text belongs to this mixed-content container; nested blocks are
      // visited separately by the outer document traversal.
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === 3) push(makeUnit(child as Text));
      }
    } else {
      visit(el);
    }
  }
  return units;
}

function ncxUnits(doc: Document): Unit[] {
  const units: Unit[] = [];
  for (const label of [...els(doc, 'docTitle'), ...els(doc, 'navLabel')]) {
    for (const t of els(label, 'text')) {
      for (const node of Array.from(t.childNodes)) {
        if (node.nodeType !== 3) continue;
        const u = makeUnit(node as Text);
        if (u) units.push(u);
      }
    }
  }
  return units;
}

export async function loadChapter(book: Book, chapter: Chapter): Promise<ParsedChapter> {
  const text = (await book.zip.file(chapter.path)!.async('string')).replace(/^﻿/, '');
  if (chapter.kind === 'ncx') {
    const doc = parseXml(text, 'application/xml');
    return { chapter, doc, units: ncxUnits(doc) };
  }
  let doc: Document;
  try {
    doc = parseXml(text, 'application/xhtml+xml');
  } catch {
    // Sloppy XHTML (undefined entities such as &nbsp;): fall back to the forgiving HTML parser.
    doc = new DOMParser().parseFromString(text, 'text/html');
  }
  return { chapter, doc, units: htmlUnits(doc) };
}

/** Replace one text node while retaining its original leading/trailing whitespace. */
export function applyUnit(u: Unit, translated: string): void {
  const node = u.node;
  const original = node.nodeValue ?? '';
  const lead = /^\s*/u.exec(original)?.[0] ?? '';
  const trail = /\s*$/u.exec(original)?.[0] ?? '';
  node.nodeValue = lead + translated + trail;
}

export function serializeChapter(p: ParsedChapter, tgt: Lang): string {
  if (p.chapter.kind === 'html') {
    const root = p.doc.documentElement;
    root.setAttribute('lang', tgt.code);
    if (p.doc.contentType.includes('xml')) root.setAttributeNS(XML_NS, 'xml:lang', tgt.code);
    if (tgt.rtl) root.setAttribute('dir', 'rtl');
    else if (root.getAttribute('dir') === 'rtl') root.setAttribute('dir', 'ltr');
  }
  return serialize(p.doc);
}

/** Repack: mimetype first and uncompressed (EPUB requirement), untouched files copied as-is. */
export async function buildEpub(book: Book, changed: Map<string, string>, tgt: Lang): Promise<Uint8Array> {
  for (const l of els(book.opf, 'language')) l.textContent = tgt.code;
  for (const s of els(book.opf, 'spine')) {
    if (tgt.rtl) s.setAttribute('page-progression-direction', 'rtl');
    else if (s.getAttribute('page-progression-direction') === 'rtl') s.setAttribute('page-progression-direction', 'ltr');
  }
  changed.set(book.opfPath, serialize(book.opf));

  const out = new JSZip();
  out.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  book.zip.forEach((path, entry) => {
    if (entry.dir || path === 'mimetype' || changed.has(path)) return;
    out.file(path, entry.async('uint8array'), { date: entry.date });
  });
  for (const [path, content] of changed) out.file(path, content);
  return out.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    mimeType: 'application/epub+zip',
  });
}
