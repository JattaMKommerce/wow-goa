/**
 * Women's voices only, for everything the website says aloud (Jenny, the hotel assistant, the chatbot).
 * A browser voice counts as a woman's only when its name says so (or it is a Google voice, which are women's
 * unless the name says "Male"). When a browser has no woman's voice for a language, nothing is spoken: the words
 * still show on screen, and a man's voice is never used.
 */
const FEMALE = /(female|heera|neerja|swara|kalpana|veena|lekha|aditi|priya|sonia|libby|maisie|jenny|samantha|victoria|karen|serena|zira|hazel|susan|fiona|moira|tessa|ava|aria|michelle|emma|natasha|clara|sara|aarti|ananya|kavya|shruti|pallavi|divya|meera|anjali|riya|nisha|pooja|tanvi|google)/i;
const MALE = /(\bmale\b|david|mark|george|ravi|hemant|madhur|prabhat|guy|ryan|christopher|eric|roger|steffan|thomas|william|brian|daniel|alex|fred|rishi|aaron|arthur|oliver|james|andrew|liam|aarav|arjun|kunal|rehaan|rohan|rahul|amit|vikram|sanjay|ajay|aditya|karan|vivek|abhishek|prakash|suresh|ramesh|mohan|manohar|\bhari\b|\braj\b)/i;

// Most browsers have no voice for these: a Hindi voice reads Devanagari well enough.
const FALLBACK = { kok: 'hi', mr: 'hi', ne: 'hi', sa: 'hi', mai: 'hi', bho: 'hi', doi: 'hi', awa: 'hi' };

export const isWomanVoice = (v) => Boolean(v && !MALE.test(v.name || '') && FEMALE.test(v.name || ''));

const norm = (t) => String(t || '').toLowerCase().replace('_', '-');

// The language's own name, in English and in itself ("hindi", "हिन्दी"): phones name their voices like that
const langNames = (b) => {
  const out = b === 'hi' ? ['hindi', 'हिन्दी', 'हिंदी'] : [];
  try { out.push(new Intl.DisplayNames(['en'], { type: 'language' }).of(b)); } catch (e) { /* old browser */ }
  try { out.push(new Intl.DisplayNames([b], { type: 'language' }).of(b)); } catch (e) { /* old browser */ }
  return out.filter((x) => x && x.toLowerCase() !== b).map((x) => x.toLowerCase());
};

/**
 * The phone's own voice for a language when its name gives no person at all ("Hindi India", "हिन्दी भारत",
 * "hi-in-x-hia-local"): Android and other phones name their voices like this. Used only when the browser has no
 * voice named as a woman's, and never one named as a man's.
 */
const GENERIC = /^(microsoft|google|apple|samsung|android|online|natural|neural|local|network|offline|voice|language|default|enhanced|premium|compact|standard|x|india|indian|bharat|भारत)$/;
const isPlainVoice = (v, b) => {
  let n = String((v && v.name) || '').toLowerCase();
  if (!n || MALE.test(v.name) || /\bmale\b/.test(n)) return false;
  langNames(b).forEach((x) => { n = n.split(x).join(' '); });
  // what is left must be codes and plain words only ("hi-in-x-hia-local", "Hindi India"): a person's name in it
  // ("Microsoft Aarav Online - Hindi") means a person's voice, whose name this list may not know, so it is never taken
  const words = n.split(/[^a-z\u0900-\u097f]+/).filter(Boolean);
  return words.length > 0 && words.every((w) => GENERIC.test(w) || /^[a-z]{1,2}$/.test(w) || new RegExp(`^${b}[a-z]?$`).test(w));
};

/** The voice can read this language: its own, a language that falls back to it (Marathi -> Hindi), or English. */
export const voiceReads = (v, lang) => {
  const vb = norm(v && v.lang).split('-')[0];
  const b = norm(lang || 'en').split('-')[0];
  return b === 'en' || vb === b || FALLBACK[b] === vb;
};

/**
 * The best woman's voice for a language ("en", "hi", "en-IN", "zh-CN"): a natural ("Online", "Natural") or
 * Google voice first, an Indian one next. With none named as a woman's: the phone's own plain-named voice for it.
 * null when the browser has neither.
 */
export function pickWomanVoice(voices, lang) {
  const list = voices || [];
  const all = list.filter(isWomanVoice);
  const want = norm(lang || 'en');
  const base = want.split('-')[0];
  const score = (v) => (norm(v.lang) === want ? 4 : 0) + (/natural|online|neural/i.test(v.name) ? 3 : 0)
    + (/google/i.test(v.name) ? 2 : 0) + (/-in$/.test(norm(v.lang)) ? 1 : 0);
  const bases = [base, FALLBACK[base]].filter(Boolean);
  for (const b of bases) {
    const of = all.filter((v) => norm(v.lang).split('-')[0] === b);
    if (of.length) return of.sort((x, y) => score(y) - score(x))[0];
  }
  for (const b of bases) {
    const plain = list.filter((v) => norm(v.lang).split('-')[0] === b && isPlainVoice(v, b));
    if (plain.length) return plain.sort((x, y) => score(y) - score(x))[0];
  }
  return null;
}
