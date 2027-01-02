/**
 * Women's voices only, for everything the website says aloud (Jenny, the hotel assistant, the chatbot).
 * A browser voice counts as a woman's only when its name says so (or it is a Google voice, which are women's
 * unless the name says "Male"). When a browser has no woman's voice for a language, nothing is spoken: the words
 * still show on screen, and a man's voice is never used.
 */
const FEMALE = /(female|heera|neerja|swara|kalpana|veena|lekha|aditi|priya|sonia|libby|maisie|jenny|samantha|victoria|karen|serena|zira|hazel|susan|fiona|moira|tessa|ava|aria|michelle|emma|natasha|clara|sara|google)/i;
const MALE = /(\bmale\b|david|mark|george|ravi|hemant|madhur|prabhat|guy|ryan|christopher|eric|roger|steffan|thomas|william|brian|daniel|alex|fred|rishi|aaron|arthur|oliver|james|andrew|liam)/i;

// Most browsers have no voice for these: a Hindi voice reads Devanagari well enough.
const FALLBACK = { kok: 'hi', mr: 'hi', ne: 'hi', sa: 'hi', mai: 'hi', bho: 'hi', doi: 'hi', awa: 'hi' };

export const isWomanVoice = (v) => Boolean(v && !MALE.test(v.name || '') && FEMALE.test(v.name || ''));

const norm = (t) => String(t || '').toLowerCase().replace('_', '-');

/**
 * The best woman's voice for a language ("en", "hi", "en-IN", "zh-CN"): a natural ("Online", "Natural") or
 * Google voice first, an Indian one next. null when the browser has none.
 */
export function pickWomanVoice(voices, lang) {
  const all = (voices || []).filter(isWomanVoice);
  const want = norm(lang || 'en');
  const base = want.split('-')[0];
  const score = (v) => (norm(v.lang) === want ? 4 : 0) + (/natural|online|neural/i.test(v.name) ? 3 : 0)
    + (/google/i.test(v.name) ? 2 : 0) + (/-in$/.test(norm(v.lang)) ? 1 : 0);
  for (const b of [base, FALLBACK[base]].filter(Boolean)) {
    const of = all.filter((v) => norm(v.lang).split('-')[0] === b);
    if (of.length) return of.sort((x, y) => score(y) - score(x))[0];
  }
  return null;
}
