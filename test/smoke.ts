// End-to-end check of the EPUB pipeline with a stub translator (no model download needed).
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

const win = new JSDOM('').window;
Object.assign(globalThis, { DOMParser: win.DOMParser, XMLSerializer: win.XMLSerializer });

const { openBook } = await import('../src/epub.ts');
const { translateBook } = await import('../src/pipeline.ts');
const { MemoryCache } = await import('../src/cache.ts');
const { byCode, fromOpfLang } = await import('../src/languages.ts');

const XHTML = (title: string, body: string) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${title}</title><style>p{margin:0}</style></head><body>${body}</body></html>`;

const ch1 = XHTML(
  'Chapter One',
  `<h1>Loomings</h1>
<p>Call me <em>Ishmael</em>. Some years ago, never mind how long precisely.<a href="#n1">1</a></p>
<p>Keep <strong>this bold phrase</strong> and <span>this span</span>.</p>
<p>Read the <a href="http://example.com/x">full story online</a> today.</p>
<p>Roses are red<br/>Violets are blue</p>
<p>* * *</p>
<pre>let x = 1;</pre>
<div>Loose text in div<p>Nested para here.</p></div>
<p>The same sentence repeats here.</p><p>The same sentence repeats here.</p>`,
);
const longSentence = Array.from({ length: 60 }, (_, i) => `clause number ${i}`).join(', ') + '.';
const ch2 = XHTML('Chapter Two', `<p>${longSentence}</p><p>Final words.</p>`);

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const src = new JSZip();
src.file('mimetype', 'application/epub+zip');
src.file('META-INF/container.xml', `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
src.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier><dc:title>Test Book</dc:title><dc:language>en-US</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/><item id="img" href="cover.png" media-type="image/png"/></manifest><spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine></package>`);
src.file('OEBPS/ch1.xhtml', ch1);
src.file('OEBPS/ch2.xhtml', ch2);
src.file('OEBPS/nav.xhtml', XHTML('Contents', `<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol><li><a href="ch1.xhtml">Loomings</a></li></ol></nav>`));
src.file('OEBPS/toc.ncx', `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><docTitle><text>Test Book</text></docTitle><navMap><navPoint id="n"><navLabel><text>Loomings</text></navLabel><content src="ch1.xhtml"/></navPoint></navMap></ncx>`);
src.file('OEBPS/cover.png', png);
const epub = await src.generateAsync({ type: 'uint8array' });

let calls = 0;
let items = 0;
const stub = {
  id: 'stub',
  async translate(texts: string[], _s: string, t: string) {
    calls++;
    items += texts.length;
    assert.ok(texts.every((x) => x.length < 700), 'long sentences must be chunked');
    return texts.map((x) => `«${t}» ${x.toUpperCase()}`);
  },
};

const text = async (zip: JSZip, path: string) => (await zip.file(path)!.async('string'));
const cache = new MemoryCache();

// ---- run 1: English -> Hindi
const en = fromOpfLang('en-US')!;
assert.equal(en.code, 'en');
const hi = byCode('hi')!;
const book1 = await openBook(epub);
assert.equal(book1.chapters.length, 4, 'two spine chapters + nav + ncx');
const out1 = await translateBook(book1, { src: en, tgt: hi, translator: stub, cache });
const z1 = await JSZip.loadAsync(out1);

assert.equal(Buffer.from(out1.subarray(30, 38)).toString(), 'mimetype', 'mimetype must be the first entry');
assert.equal(Buffer.from(out1.subarray(38, 58)).toString(), 'application/epub+zip', 'mimetype must be stored uncompressed');
assert.deepEqual([...(await z1.file('OEBPS/cover.png')!.async('uint8array'))], [...png], 'binary files pass through untouched');

const c1 = await text(z1, 'OEBPS/ch1.xhtml');
for (const expected of [
  '«hin_Deva» LOOMINGS', 'CALL ME', '<em>«hin_Deva» ISHMAEL</em>', '<strong>«hin_Deva» THIS BOLD PHRASE</strong>', '<span>«hin_Deva» THIS SPAN</span>', 'SOME YEARS AGO, NEVER MIND', 'ROSES ARE RED', 'VIOLETS ARE BLUE',
  'LOOSE TEXT IN DIV', 'NESTED PARA HERE.', 'FULL STORY ONLINE', 'CHAPTER ONE', 'lang="hi"',
]) assert.ok(c1.includes(expected), `ch1 should contain: ${expected}`);
assert.ok(c1.includes('href="#n1">1</a>'), 'footnote link kept intact');
assert.ok(c1.includes('<em>') && c1.includes('</em>'), 'emphasis element is preserved');
assert.ok(c1.includes('<strong>') && c1.includes('</strong>'), 'strong element is preserved');
assert.ok(c1.includes('href="http://example.com/x"'), 'hyperlink kept');
assert.equal((c1.match(/<br ?\/>/g) ?? []).length, 1, '<br/> kept');
assert.ok(c1.includes('* * *') && c1.includes('let x = 1;'), 'non-text and <pre> untouched');
assert.ok(!c1.includes('dir="rtl"'));
assert.ok((await text(z1, 'OEBPS/ch2.xhtml')).includes('FINAL WORDS.'));
assert.ok((await text(z1, 'OEBPS/nav.xhtml')).includes('«hin_Deva» LOOMINGS'), 'nav translated');
assert.ok((await text(z1, 'OEBPS/toc.ncx')).includes('«hin_Deva» LOOMINGS'), 'ncx translated');
const opf1 = await text(z1, 'OEBPS/content.opf');
assert.ok(opf1.includes('<dc:language>hi</dc:language>'));

// output is itself a readable EPUB
assert.equal((await openBook(out1)).chapters.length, 4);

// ---- run 2: same target again -> everything served from cache
const callsBefore = calls;
const progress: number[] = [];
await translateBook(await openBook(epub), { src: en, tgt: hi, translator: stub, cache, onProgress: (p) => progress.push(p.cached) });
assert.equal(calls, callsBefore, 'second run must not call the translator');
assert.ok(progress.at(-1)! > 0, 'progress reports cache hits');

// ---- run 3: Arabic -> RTL
const ar = byCode('ar')!;
const out3 = await JSZip.loadAsync(await translateBook(await openBook(epub), { src: en, tgt: ar, translator: stub, cache }));
assert.ok((await text(out3, 'OEBPS/ch1.xhtml')).includes('dir="rtl"'), 'RTL set on root');
assert.ok((await text(out3, 'OEBPS/content.opf')).includes('page-progression-direction="rtl"'), 'RTL spine');

// ---- cancellation
const ac = new AbortController();
ac.abort();
await assert.rejects(translateBook(await openBook(epub), { src: en, tgt: byCode('fr')!, translator: stub, cache: new MemoryCache(), signal: ac.signal }), { name: 'AbortError' });


// ---- cancellation while a translation batch is in flight must not cache late results
const delayedMemory = new MemoryCache();
let delayedPuts = 0;
const delayedCache = {
  get: (keys: string[]) => delayedMemory.get(keys),
  async put(entries: [string, string][]) { delayedPuts++; await delayedMemory.put(entries); },
};
const delayedController = new AbortController();
let releaseTranslation!: () => void;
const delayedTranslator = {
  id: 'delayed-stub',
  async translate(texts: string[]) {
    await new Promise<void>((resolve) => { releaseTranslation = resolve; });
    return texts.map((x) => `late:${x}`);
  },
};
const delayedRun = translateBook(await openBook(epub), {
  src: en, tgt: byCode('fr')!, translator: delayedTranslator, cache: delayedCache, signal: delayedController.signal,
});
while (!releaseTranslation) await new Promise((resolve) => setTimeout(resolve, 0));
delayedController.abort();
releaseTranslation();
await assert.rejects(delayedRun, { name: 'AbortError' });
assert.equal(delayedPuts, 0, 'aborted in-flight translation must not be cached');

console.log(`OK: all pipeline checks passed (${items} sentences sent to the stub in total, ${calls} batches)`);
