import { pinyin } from 'pinyin-pro';

const CJK_RUN = /[\u3400-\u9fff]+/g;
const CJK = /[\u3400-\u9fff]/;

/**
 * English-only display for names in the English invoice.
 * Latin text is preserved. Chinese runs are transliterated to pinyin, so an
 * invoice ATTN never falls back to Chinese when the English alias is missing.
 */
export function toEnglishText(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (!CJK.test(s)) return s;
  const converted = s.replace(CJK_RUN, (run) => ` ${pinyin(run, { toneType: 'none', separator: ' ' })} `);
  return converted
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(^|[\s-])([a-z])/g, (_, lead, ch) => `${lead}${ch.toUpperCase()}`);
}

export function containsChinese(value) {
  return CJK.test(String(value ?? ''));
}

/** The name used in the invoice ATTN and the commitment letter. */
export function invoiceAttnName(value) {
  return toEnglishText(value);
}
