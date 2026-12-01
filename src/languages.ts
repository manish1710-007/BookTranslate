export interface Lang {
  /** BCP-47 tag written into the output EPUB */
  code: string;
  /** FLORES-200 code used by NLLB */
  nllb: string;
  name: string;
  rtl?: boolean;
  /** Target writes sentences without a separating space (Chinese, Japanese) */
  noSpace?: boolean;
}

export const LANGUAGES: Lang[] = [
  { code: 'en', nllb: 'eng_Latn', name: 'English' },
  { code: 'es', nllb: 'spa_Latn', name: 'Spanish' },
  { code: 'fr', nllb: 'fra_Latn', name: 'French' },
  { code: 'de', nllb: 'deu_Latn', name: 'German' },
  { code: 'it', nllb: 'ita_Latn', name: 'Italian' },
  { code: 'pt', nllb: 'por_Latn', name: 'Portuguese' },
  { code: 'nl', nllb: 'nld_Latn', name: 'Dutch' },
  { code: 'pl', nllb: 'pol_Latn', name: 'Polish' },
  { code: 'ru', nllb: 'rus_Cyrl', name: 'Russian' },
  { code: 'uk', nllb: 'ukr_Cyrl', name: 'Ukrainian' },
  { code: 'tr', nllb: 'tur_Latn', name: 'Turkish' },
  { code: 'ar', nllb: 'arb_Arab', name: 'Arabic', rtl: true },
  { code: 'he', nllb: 'heb_Hebr', name: 'Hebrew', rtl: true },
  { code: 'fa', nllb: 'pes_Arab', name: 'Persian', rtl: true },
  { code: 'ur', nllb: 'urd_Arab', name: 'Urdu', rtl: true },
  { code: 'hi', nllb: 'hin_Deva', name: 'Hindi' },
  { code: 'bn', nllb: 'ben_Beng', name: 'Bengali' },
  { code: 'mr', nllb: 'mar_Deva', name: 'Marathi' },
  { code: 'gu', nllb: 'guj_Gujr', name: 'Gujarati' },
  { code: 'pa', nllb: 'pan_Guru', name: 'Punjabi' },
  { code: 'ta', nllb: 'tam_Taml', name: 'Tamil' },
  { code: 'te', nllb: 'tel_Telu', name: 'Telugu' },
  { code: 'kn', nllb: 'kan_Knda', name: 'Kannada' },
  { code: 'ml', nllb: 'mal_Mlym', name: 'Malayalam' },
  { code: 'ne', nllb: 'npi_Deva', name: 'Nepali' },
  { code: 'si', nllb: 'sin_Sinh', name: 'Sinhala' },
  { code: 'zh-Hans', nllb: 'zho_Hans', name: 'Chinese (Simplified)', noSpace: true },
  { code: 'zh-Hant', nllb: 'zho_Hant', name: 'Chinese (Traditional)', noSpace: true },
  { code: 'ja', nllb: 'jpn_Jpan', name: 'Japanese', noSpace: true },
  { code: 'ko', nllb: 'kor_Hang', name: 'Korean' },
  { code: 'vi', nllb: 'vie_Latn', name: 'Vietnamese' },
  { code: 'th', nllb: 'tha_Thai', name: 'Thai' },
  { code: 'id', nllb: 'ind_Latn', name: 'Indonesian' },
  { code: 'ms', nllb: 'zsm_Latn', name: 'Malay' },
  { code: 'tl', nllb: 'tgl_Latn', name: 'Filipino' },
  { code: 'sw', nllb: 'swh_Latn', name: 'Swahili' },
  { code: 'sv', nllb: 'swe_Latn', name: 'Swedish' },
  { code: 'el', nllb: 'ell_Grek', name: 'Greek' },
  { code: 'cs', nllb: 'ces_Latn', name: 'Czech' },
  { code: 'ro', nllb: 'ron_Latn', name: 'Romanian' },
];

export const byCode = (code: string): Lang | undefined => LANGUAGES.find((l) => l.code === code);

/** Map a dc:language value (e.g. "en-US", "zh-TW") onto one of our languages. */
export function fromOpfLang(tag: string | null | undefined): Lang | undefined {
  if (!tag) return undefined;
  const t = tag.trim().toLowerCase();
  if (t.startsWith('zh')) return byCode(/tw|hk|mo|hant/.test(t) ? 'zh-Hant' : 'zh-Hans');
  return byCode(t.split(/[-_]/)[0]);
}
