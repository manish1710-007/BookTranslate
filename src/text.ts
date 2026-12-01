export const hasLetter = (s: string) => /\p{L}/u.test(s);

const segmenters = new Map<string, Intl.Segmenter>();

/** Split a paragraph into sentences (NLLB is trained on sentences), then cap very long ones. */
export function splitSentences(text: string, lang: string): string[] {
  let seg = segmenters.get(lang);
  if (!seg) {
    seg = new Intl.Segmenter(lang, { granularity: 'sentence' });
    segmenters.set(lang, seg);
  }
  const out: string[] = [];
  for (const { segment } of seg.segment(text)) {
    const s = segment.trim();
    if (s) out.push(...chunkLong(s));
  }
  return out;
}

const MAX = 400;

function chunkLong(s: string): string[] {
  if (s.length <= MAX) return [s];
  const out: string[] = [];
  let cur = '';
  for (const part of s.split(/(?<=[,;:—–])\s+/)) {
    if (cur && cur.length + part.length + 1 > MAX) {
      out.push(cur);
      cur = part;
    } else {
      cur = cur ? `${cur} ${part}` : part;
    }
  }
  if (cur) out.push(cur);
  return out.flatMap((c) => (c.length > MAX * 1.5 ? hardSplit(c) : [c]));
}

function hardSplit(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of s.split(/(\s+)/)) {
    if (cur && (cur + w).length > MAX) {
      out.push(cur.trim());
      cur = '';
    }
    cur += w;
    while (cur.length > MAX * 1.5) {
      out.push(cur.slice(0, MAX));
      cur = cur.slice(MAX);
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
