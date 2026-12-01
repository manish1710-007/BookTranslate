import { cacheKey, type Cache } from './cache';
import { applyUnit, buildEpub, loadChapter, serializeChapter, type Book, type ParsedChapter } from './epub';
import type { Lang } from './languages';
import { hasLetter, splitSentences } from './text';

export interface Translator {
  /** Identifies the model; part of the cache key. */
  id: string;
  translate(texts: string[], src: string, tgt: string): Promise<string[]>;
}
export interface Progress {
  chapter: number;
  chapters: number;
  done: number;
  total: number;
  cached: number;
}
export interface Pair {
  src: string;
  out: string;
}
export interface Options {
  src: Lang;
  tgt: Lang;
  translator: Translator;
  cache: Cache;
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
  onChapter?: (index: number, pairs: Pair[]) => void;
}

function check(signal?: AbortSignal) {
  if (signal?.aborted) {
    const e = new Error('Cancelled');
    e.name = 'AbortError';
    throw e;
  }
}

function* batches(items: string[], maxItems = 16, maxChars = 1800) {
  let cur: string[] = [];
  let chars = 0;
  for (const s of items) {
    if (cur.length && (cur.length >= maxItems || chars + s.length > maxChars)) {
      yield cur;
      cur = [];
      chars = 0;
    }
    cur.push(s);
    chars += s.length;
  }
  if (cur.length) yield cur;
}

export async function translateBook(book: Book, o: Options): Promise<Uint8Array> {
  // Parse, translate, and serialize one chapter at a time. This avoids retaining every
  // chapter DOM simultaneously, which matters for large EPUBs. The total grows as each
  // chapter is inspected, so progress remains accurate for work discovered so far.
  const prog: Progress = { chapter: 0, chapters: book.chapters.length, done: 0, total: 0, cached: 0 };
  const report = () => o.onProgress?.({ ...prog });
  const key = (s: string) => cacheKey(o.translator.id, o.src.nllb, o.tgt.nllb, s);
  const changed = new Map<string, string>();

  for (let i = 0; i < book.chapters.length; i++) {
    check(o.signal);
    const parsed: ParsedChapter = await loadChapter(book, book.chapters[i]);
    const plan = parsed.units.map((u) => splitSentences(u.text, o.src.code));
    const uniq = [...new Set(plan.flat().filter(hasLetter))];
    const hits = await o.cache.get(uniq.map(key));
    const map = new Map<string, string>();
    const todo: string[] = [];

    prog.chapter = i + 1;
    prog.total += uniq.length;
    uniq.forEach((sentence, j) => {
      const hit = hits[j];
      if (hit !== undefined) map.set(sentence, hit);
      else todo.push(sentence);
    });
    prog.done += map.size;
    prog.cached += map.size;
    report();

    todo.sort((a, b) => a.length - b.length);
    for (const batch of batches(todo, 1, 400)) {
      check(o.signal);
      const out = await o.translator.translate(batch, o.src.nllb, o.tgt.nllb);
      check(o.signal);
      if (out.length !== batch.length) throw new Error('Translator returned a different number of results.');
      if (out.some((value) => typeof value !== 'string')) throw new Error('Translator returned an invalid result.');
      batch.forEach((sentence, j) => map.set(sentence, out[j]));
      await o.cache.put(batch.map((sentence, j): [string, string] => [key(sentence), out[j]]));
      prog.done += batch.length;
      report();
    }

    const pairs: Pair[] = [];
    parsed.units.forEach((unit, j) => {
      const translated = plan[j].map((sentence) => map.get(sentence) ?? sentence).join(o.tgt.noSpace ? '' : ' ');
      applyUnit(unit, translated);
      pairs.push({ src: unit.text, out: translated });
    });

    changed.set(parsed.chapter.path, serializeChapter(parsed, o.tgt));
    o.onChapter?.(i, pairs.slice(0, 60));
  }

  check(o.signal);
  return buildEpub(book, changed, o.tgt);
}
