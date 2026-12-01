import './style.css';
import { IdbCache } from './cache';
import { openBook, type Book } from './epub';
import { byCode, fromOpfLang, LANGUAGES } from './languages';
import { translateBook, type Pair } from './pipeline';
import { WorkerTranslator } from './translator';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const drop = $('drop');
const fileIn = $<HTMLInputElement>('file');
const setup = $('setup');
const info = $('info');
const srcSel = $<HTMLSelectElement>('src');
const tgtSel = $<HTMLSelectElement>('tgt');
const go = $<HTMLButtonElement>('go');
const stop = $<HTMLButtonElement>('stop');
const statusEl = $('status');
const phase = $('phase');
const bar = $<HTMLProgressElement>('bar');
const detail = $('detail');
const preview = $('preview');
const pairsEl = $('pairs');
const done = $('done');
const dl = $<HTMLAnchorElement>('dl');

for (const sel of [srcSel, tgtSel]) for (const l of LANGUAGES) sel.add(new Option(l.name, l.code));
srcSel.value = 'en';
const browserLang = byCode(navigator.language.split('-')[0]);
tgtSel.value = browserLang && browserLang.code !== 'en' ? browserLang.code : 'es';

let book: Book | undefined;
let fileName = 'book';
let translator: WorkerTranslator | undefined;
let controller: AbortController | undefined;
const cache = new IdbCache();

const show = (el: HTMLElement, on: boolean) => (el.hidden = !on);
const busy = (on: boolean) => {
  go.disabled = on;
  srcSel.disabled = tgtSel.disabled = on;
  show(stop, on);
};
const fail = (e: unknown) => {
  phase.textContent = `Error: ${e instanceof Error ? e.message : String(e)}`;
  bar.hidden = true;
  detail.textContent = '';
  show(statusEl, true);
  busy(false);
};

async function load(f: File) {
  show(done, false);
  show(preview, false);
  show(statusEl, false);
  try {
    book = await openBook(f);
  } catch (e) {
    show(setup, false);
    return fail(e);
  }
  fileName = f.name.replace(/\.epub$/i, '');
  const detected = fromOpfLang(book.language);
  if (detected) srcSel.value = detected.code;
  info.textContent = `${book.title ?? f.name} · ${book.chapters.length} sections · source language: ${detected?.name ?? 'unknown, please choose'}`;
  show(setup, true);
}

drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const f = e.dataTransfer?.files[0];
  if (f) void load(f);
});
fileIn.addEventListener('change', () => {
  const f = fileIn.files?.[0];
  if (f) void load(f);
});

function renderPairs(pairs: Pair[], rtl: boolean) {
  pairsEl.replaceChildren(
    ...pairs.map((p) => {
      const row = document.createElement('div');
      row.className = 'pair';
      const a = document.createElement('p');
      const b = document.createElement('p');
      a.textContent = p.src;
      b.textContent = p.out;
      b.dir = rtl ? 'rtl' : 'ltr';
      row.append(a, b);
      return row;
    }),
  );
  show(preview, pairs.length > 0);
}

go.addEventListener('click', async () => {
  if (!book) return;
  const src = byCode(srcSel.value)!;
  const tgt = byCode(tgtSel.value)!;
  if (src.code === tgt.code) {
    phase.textContent = 'Choose two different languages.';
    bar.hidden = true;
    return show(statusEl, true);
  }

  controller = new AbortController();
  busy(true);
  show(done, false);
  show(preview, false);
  show(statusEl, true);
  bar.hidden = false;
  bar.value = 0;

  try {
    translator ??= new WorkerTranslator();
    const files = new Map<string, { loaded: number; total: number }>();
    translator.onLoadProgress = (p) => {
      if (p.status !== 'progress' || !p.file) return;
      files.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 });
      let loaded = 0;
      let total = 0;
      for (const f of files.values()) {
        loaded += f.loaded;
        total += f.total;
      }
      bar.value = total ? loaded / total : 0;
      detail.textContent = `${(loaded / 1e6).toFixed(0)} / ${(total / 1e6).toFixed(0)} MB`;
    };
    phase.textContent = 'Loading the translation model (the first run downloads it, later runs use the cache)…';
    const device = await translator.load();

    phase.textContent = `Translating on your ${device === 'webgpu' ? 'GPU' : 'CPU'}…`;
    const bytes = await translateBook(book, {
      src,
      tgt,
      translator,
      cache,
      signal: controller.signal,
      onProgress: (p) => {
        bar.value = p.total ? p.done / p.total : 1;
        detail.textContent = `Section ${p.chapter}/${p.chapters} · ${p.done}/${p.total} sentences · ${p.cached} from cache`;
      },
      onChapter: (_i, pairs) => {
        if (pairs.length > 0) renderPairs(pairs.slice(0, 40), !!tgt.rtl);
      },
    });

    if (dl.href.startsWith('blob:')) URL.revokeObjectURL(dl.href);
    dl.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/epub+zip' }));
    dl.download = `${fileName}.${tgt.code}.epub`;
    phase.textContent = 'Done.';
    show(done, true);
    busy(false);
  } catch (e) {
    if ((e as Error).name === 'AbortError') {
      phase.textContent = 'Cancelled. Sentences already translated are cached, so running again resumes quickly.';
      busy(false);
    } else fail(e);
  }
});

stop.addEventListener('click', () => controller?.abort());
