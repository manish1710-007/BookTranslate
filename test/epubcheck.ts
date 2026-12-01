
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

// Provide DOM APIs required by BookTranslate's EPUB parser.
const win = new JSDOM('').window;

Object.assign(globalThis, {
  DOMParser: win.DOMParser,
  XMLSerializer: win.XMLSerializer,
});

// Import the real BookTranslate pipeline.
const { openBook } = await import('../src/epub.ts');
const { translateBook } = await import('../src/pipeline.ts');
const { MemoryCache } = await import('../src/cache.ts');
const { byCode, fromOpfLang } = await import('../src/languages.ts');

// EPUBCheck configuration.
const jar = process.env.EPUBCHECK_JAR;

if (!jar) {
  throw new Error(
    'EPUBCHECK_JAR is not set. Example: EPUBCHECK_JAR="$HOME/epubcheck-5.4.0/epubcheck.jar" npm run test:epubcheck',
  );
}

// --------------------------------------------------
// 1. Build a minimal, valid EPUB 3 source fixture.
// --------------------------------------------------

const zip = new JSZip();

// EPUB requirement: mimetype must be first and uncompressed.
zip.file('mimetype', 'application/epub+zip', {
  compression: 'STORE',
});

zip.file(
  'META-INF/container.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
  <rootfiles>
    <rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
);

zip.file(
  'EPUB/package.opf',
  `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf"
         version="3.0"
         unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">urn:uuid:123e4567-e89b-12d3-a456-426614174000</dc:identifier>
    <dc:title>BookTranslate Test Book</dc:title>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-12-01T18:30:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml"
          media-type="application/xhtml+xml" properties="nav"/>
    <item id="chapter" href="chapter.xhtml"
          media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="chapter"/>
  </spine>
</package>`,
);

zip.file(
  'EPUB/nav.xhtml',
  `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"
      xmlns:epub="http://www.idpf.org/2007/ops"
      lang="en" xml:lang="en">
  <head><title>Contents</title></head>
  <body>
    <nav epub:type="toc">
      <h1>Contents</h1>
      <ol>
        <li><a href="chapter.xhtml">Chapter One</a></li>
      </ol>
    </nav>
  </body>
</html>`,
);

zip.file(
  'EPUB/chapter.xhtml',
  `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"
      lang="en" xml:lang="en">
  <head><title>Chapter One</title></head>
  <body>
    <section>
      <h1>Chapter One</h1>
      <p>This is a small EPUB validation fixture.</p>
      <p>It contains <em>emphasis</em> and <strong>bold text</strong>.</p>
    </section>
  </body>
</html>`,
);

// Generate the source EPUB.
const sourceEpub = await zip.generateAsync({
  type: 'uint8array',
  compression: 'DEFLATE',
  compressionOptions: { level: 6 },
});

// --------------------------------------------------
// 2. Pass the source through the actual pipeline.
// --------------------------------------------------

const sourceLanguage = fromOpfLang('en');
const targetLanguage = byCode('hi');

assert.ok(sourceLanguage, 'English language must be available');
assert.ok(targetLanguage, 'Hindi language must be available');

// This translator does not download or load an AI model.
const stubTranslator = {
  id: 'epubcheck-test-stub',

  async translate(texts: string[], _src: string, tgt: string) {
    return texts.map((text) => `[${tgt}] ${text}`);
  },
};

const translatedOutput = await translateBook(
  await openBook(sourceEpub),
  {
    src: sourceLanguage,
    tgt: targetLanguage,
    translator: stubTranslator,
    cache: new MemoryCache(),
  },
);

assert.ok(
  translatedOutput.length > 0,
  'Translated EPUB must not be empty',
);

// --------------------------------------------------
// 3. Validate generated EPUB structure.
// --------------------------------------------------

const tempDir = mkdtempSync(
  join(tmpdir(), 'booktranslate-epubcheck-'),
);

const epubPath = join(tempDir, 'translated-fixture.epub');

try {
  writeFileSync(epubPath, translatedOutput);

  const reopened = await JSZip.loadAsync(
    readFileSync(epubPath),
  );

  assert.ok(reopened.file('mimetype'), 'mimetype must exist');
  assert.ok(
    reopened.file('META-INF/container.xml'),
    'container.xml must exist',
  );
  assert.ok(
    reopened.file('EPUB/package.opf'),
    'package document must exist',
  );
  assert.ok(
    reopened.file('EPUB/chapter.xhtml'),
    'chapter must exist',
  );

  const opf = await reopened.file('EPUB/package.opf')!.async('string');
  const chapter = await reopened.file('EPUB/chapter.xhtml')!.async('string');

  assert.ok(
    opf.includes('<dc:language>hi</dc:language>'),
    'Output package language must be Hindi',
  );

  assert.ok(
    chapter.includes('[hin_Deva]'),
    'Chapter must contain stub translation output',
  );

  assert.ok(
    chapter.includes('<em>') && chapter.includes('</em>'),
    'Emphasis markup must be preserved',
  );

  assert.ok(
    chapter.includes('<strong>') && chapter.includes('</strong>'),
    'Bold markup must be preserved',
  );

  // ------------------------------------------------
  // 4. Run EPUBCheck against the translated output.
  // ------------------------------------------------

  const result = spawnSync(
    'java',
    ['-jar', jar, epubPath],
    {
      encoding: 'utf8',
      timeout: 60_000,
    },
  );

  if (result.error) {
    throw result.error;
  }

  const report = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  process.stdout.write(report);

  assert.equal(
    result.status,
    0,
    'EPUBCheck must exit successfully',
  );

  assert.match(
    report,
    /No errors or warnings detected/i,
    'Translated EPUB must pass EPUBCheck without errors or warnings',
  );

  console.log(
    'OK: BookTranslate generated a valid EPUB with zero EPUBCheck errors and warnings.',
  );
} finally {
  rmSync(tempDir, {
    recursive: true,
    force: true,
  });
}

