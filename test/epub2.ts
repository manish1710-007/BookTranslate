
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

const win = new JSDOM('').window;

Object.assign(globalThis, {
  DOMParser: win.DOMParser,
  XMLSerializer: win.XMLSerializer,
});

const { openBook } = await import('../src/epub.ts');
const { translateBook } = await import('../src/pipeline.ts');
const { MemoryCache } = await import('../src/cache.ts');
const { byCode, fromOpfLang } = await import('../src/languages.ts');

const jar = process.env.EPUBCHECK_JAR;

if (!jar) {
  throw new Error('Set EPUBCHECK_JAR before running this test.');
}

// --------------------------------------------------
// 1. Create a minimal EPUB 2.0.1 fixture.
// --------------------------------------------------

const zip = new JSZip();

zip.file('mimetype', 'application/epub+zip', {
  compression: 'STORE',
});

zip.file(
  'META-INF/container.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
           version="1.0">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf"
              media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
);

zip.file(
  'OEBPS/content.opf',
  `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf"
         version="2.0"
         unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">urn:uuid:123e4567-e89b-12d3-a456-426614174001</dc:identifier>
    <dc:title>BookTranslate EPUB 2 Test</dc:title>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx"
          media-type="application/x-dtbncx+xml"/>
    <item id="chapter" href="chapter.xhtml"
          media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="chapter"/>
  </spine>
</package>`,
);

zip.file(
  'OEBPS/toc.ncx',
  `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"
     version="2005-1">
  <head>
    <meta name="dtb:uid"
          content="urn:uuid:123e4567-e89b-12d3-a456-426614174001"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle>
    <text>BookTranslate EPUB 2 Test</text>
  </docTitle>
  <navMap>
    <navPoint id="chapter1" playOrder="1">
      <navLabel>
        <text>Chapter One</text>
      </navLabel>
      <content src="chapter.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`,
);

zip.file(
  'OEBPS/chapter.xhtml',
  `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"
      xml:lang="en">
  <head>
    <title>Chapter One</title>
  </head>
  <body>
    <h1>Chapter One</h1>
    <p>This is an EPUB 2 compatibility test.</p>
    <p>It preserves <em>emphasis</em> and <strong>bold text</strong>.</p>
  </body>
</html>`,
);

const sourceEpub = await zip.generateAsync({
  type: 'uint8array',
  compression: 'DEFLATE',
  compressionOptions: { level: 6 },
});

// --------------------------------------------------
// 2. Translate using BookTranslate's actual pipeline.
// --------------------------------------------------

const sourceLanguage = fromOpfLang('en');
const targetLanguage = byCode('hi');

assert.ok(sourceLanguage);
assert.ok(targetLanguage);

const stubTranslator = {
  id: 'epub2-test-stub',

  async translate(texts: string[], _src: string, tgt: string) {
    return texts.map((text) => `[${tgt}] ${text}`);
  },
};

const sourceBook = await openBook(sourceEpub);

assert.equal(
  sourceBook.chapters.length,
  2,
  'EPUB 2 should expose the spine chapter and NCX',
);

const translatedOutput = await translateBook(sourceBook, {
  src: sourceLanguage,
  tgt: targetLanguage,
  translator: stubTranslator,
  cache: new MemoryCache(),
});

assert.ok(translatedOutput.length > 0);

// --------------------------------------------------
// 3. Verify EPUB 2 export.
// --------------------------------------------------

const outputZip = await JSZip.loadAsync(translatedOutput);

const opf = await outputZip.file('OEBPS/content.opf')!.async('string');
const chapter = await outputZip.file('OEBPS/chapter.xhtml')!.async('string');
const ncx = await outputZip.file('OEBPS/toc.ncx')!.async('string');

assert.match(opf, /version="2\.0"/, 'EPUB 2 version must be preserved');

assert.ok(
  opf.includes('<dc:language>hi</dc:language>'),
  'EPUB 2 language metadata must be Hindi',
);

assert.ok(
  chapter.includes('[hin_Deva]'),
  'Chapter must contain translated text',
);

assert.ok(
  chapter.includes('<em>') && chapter.includes('</em>'),
  'Emphasis must be preserved',
);

assert.ok(
  chapter.includes('<strong>') && chapter.includes('</strong>'),
  'Bold formatting must be preserved',
);

assert.ok(
  ncx.includes('[hin_Deva]'),
  'NCX navigation labels must be translated',
);

// --------------------------------------------------
// 4. Run EPUBCheck on the generated EPUB.
// --------------------------------------------------

const tempDir = mkdtempSync(join(tmpdir(), 'booktranslate-epub2-'));
const epubPath = join(tempDir, 'translated-epub2.epub');

try {
  writeFileSync(epubPath, translatedOutput);

  const reopened = await JSZip.loadAsync(readFileSync(epubPath));

  assert.ok(reopened.file('mimetype'));
  assert.ok(reopened.file('OEBPS/content.opf'));
  assert.ok(reopened.file('OEBPS/toc.ncx'));
  assert.ok(reopened.file('OEBPS/chapter.xhtml'));

  const result = spawnSync('java', ['-jar', jar, epubPath], {
    encoding: 'utf8',
    timeout: 60_000,
  });

  if (result.error) throw result.error;

  const report = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  process.stdout.write(report);

  assert.equal(result.status, 0, 'EPUBCheck must exit successfully');

  assert.match(
    report,
    /No errors or warnings detected/i,
    'Translated EPUB 2 must pass EPUBCheck',
  );

  console.log(
    'OK: BookTranslate generated a valid EPUB 2.0.1 with zero EPUBCheck errors and warnings.',
  );
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
