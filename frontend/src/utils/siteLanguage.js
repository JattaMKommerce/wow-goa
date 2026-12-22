// frontend/src/utils/siteLanguage.js
import { useSyncExternalStore } from 'react';
// Whole-site machine translation (Google Translate website element) with our own picker.
// English visitors load nothing extra; the script loads only after someone picks another language.

// All 249 Google Translate languages: [code, English name].
export const LANGS = [
  ["ab", "Abkhaz"],
  ["ace", "Acehnese"],
  ["ach", "Acholi"],
  ["aa", "Afar"],
  ["af", "Afrikaans"],
  ["sq", "Albanian"],
  ["alz", "Alur"],
  ["am", "Amharic"],
  ["ar", "Arabic"],
  ["hy", "Armenian"],
  ["as", "Assamese"],
  ["av", "Avar"],
  ["awa", "Awadhi"],
  ["ay", "Aymara"],
  ["az", "Azerbaijani"],
  ["ban", "Balinese"],
  ["bal", "Baluchi"],
  ["bm", "Bambara"],
  ["bci", "Baoulé"],
  ["ba", "Bashkir"],
  ["eu", "Basque"],
  ["btx", "Batak Karo"],
  ["bts", "Batak Simalungun"],
  ["bbc", "Batak Toba"],
  ["be", "Belarusian"],
  ["bem", "Bemba"],
  ["bn", "Bengali"],
  ["bew", "Betawi"],
  ["bho", "Bhojpuri"],
  ["bik", "Bikol"],
  ["bs", "Bosnian"],
  ["br", "Breton"],
  ["bg", "Bulgarian"],
  ["bua", "Buryat"],
  ["yue", "Cantonese"],
  ["ca", "Catalan"],
  ["ceb", "Cebuano"],
  ["ch", "Chamorro"],
  ["ce", "Chechen"],
  ["ny", "Chichewa"],
  ["zh-CN", "Chinese (Simplified)"],
  ["zh-TW", "Chinese (Traditional)"],
  ["chk", "Chuukese"],
  ["cv", "Chuvash"],
  ["co", "Corsican"],
  ["crh", "Crimean Tatar (Cyrillic)"],
  ["crh-Latn", "Crimean Tatar (Latin)"],
  ["hr", "Croatian"],
  ["cs", "Czech"],
  ["da", "Danish"],
  ["fa-AF", "Dari"],
  ["dv", "Dhivehi"],
  ["din", "Dinka"],
  ["doi", "Dogri"],
  ["dov", "Dombe"],
  ["nl", "Dutch"],
  ["dyu", "Dyula"],
  ["dz", "Dzongkha"],
  ["en", "English"],
  ["eo", "Esperanto"],
  ["et", "Estonian"],
  ["ee", "Ewe"],
  ["fo", "Faroese"],
  ["fj", "Fijian"],
  ["tl", "Filipino"],
  ["fi", "Finnish"],
  ["fon", "Fon"],
  ["fr", "French"],
  ["fr-CA", "French (Canada)"],
  ["fy", "Frisian"],
  ["fur", "Friulian"],
  ["ff", "Fulani"],
  ["gaa", "Ga"],
  ["gl", "Galician"],
  ["ka", "Georgian"],
  ["de", "German"],
  ["el", "Greek"],
  ["gn", "Guarani"],
  ["gu", "Gujarati"],
  ["ht", "Haitian Creole"],
  ["cnh", "Hakha Chin"],
  ["ha", "Hausa"],
  ["haw", "Hawaiian"],
  ["iw", "Hebrew"],
  ["hil", "Hiligaynon"],
  ["hi", "Hindi"],
  ["hmn", "Hmong"],
  ["hu", "Hungarian"],
  ["hrx", "Hunsrik"],
  ["iba", "Iban"],
  ["is", "Icelandic"],
  ["ig", "Igbo"],
  ["ilo", "Ilocano"],
  ["id", "Indonesian"],
  ["iu-Latn", "Inuktut (Latin)"],
  ["iu", "Inuktut (Syllabics)"],
  ["ga", "Irish"],
  ["it", "Italian"],
  ["jam", "Jamaican Patois"],
  ["ja", "Japanese"],
  ["jw", "Javanese"],
  ["kac", "Jingpo"],
  ["kl", "Kalaallisut"],
  ["kn", "Kannada"],
  ["kr", "Kanuri"],
  ["pam", "Kapampangan"],
  ["kk", "Kazakh"],
  ["kha", "Khasi"],
  ["km", "Khmer"],
  ["cgg", "Kiga"],
  ["kg", "Kikongo"],
  ["rw", "Kinyarwanda"],
  ["ktu", "Kituba"],
  ["trp", "Kokborok"],
  ["kv", "Komi"],
  ["gom", "Konkani"],
  ["ko", "Korean"],
  ["kri", "Krio"],
  ["ku", "Kurdish (Kurmanji)"],
  ["ckb", "Kurdish (Sorani)"],
  ["ky", "Kyrgyz"],
  ["lo", "Lao"],
  ["ltg", "Latgalian"],
  ["la", "Latin"],
  ["lv", "Latvian"],
  ["lij", "Ligurian"],
  ["li", "Limburgish"],
  ["ln", "Lingala"],
  ["lt", "Lithuanian"],
  ["lmo", "Lombard"],
  ["lg", "Luganda"],
  ["luo", "Luo"],
  ["lb", "Luxembourgish"],
  ["mk", "Macedonian"],
  ["mad", "Madurese"],
  ["mai", "Maithili"],
  ["mak", "Makassar"],
  ["mg", "Malagasy"],
  ["ms", "Malay"],
  ["ms-Arab", "Malay (Jawi)"],
  ["ml", "Malayalam"],
  ["mt", "Maltese"],
  ["mam", "Mam"],
  ["gv", "Manx"],
  ["mi", "Maori"],
  ["mr", "Marathi"],
  ["mh", "Marshallese"],
  ["mwr", "Marwadi"],
  ["mfe", "Mauritian Creole"],
  ["chm", "Meadow Mari"],
  ["mni-Mtei", "Meiteilon (Manipuri)"],
  ["min", "Minang"],
  ["lus", "Mizo"],
  ["mn", "Mongolian"],
  ["my", "Myanmar (Burmese)"],
  ["nhe", "Nahuatl (Eastern Huasteca)"],
  ["ndc-ZW", "Ndau"],
  ["nr", "Ndebele (South)"],
  ["new", "Nepalbhasa (Newari)"],
  ["ne", "Nepali"],
  ["bm-Nkoo", "NKo"],
  ["no", "Norwegian"],
  ["nus", "Nuer"],
  ["oc", "Occitan"],
  ["or", "Odia (Oriya)"],
  ["om", "Oromo"],
  ["os", "Ossetian"],
  ["pag", "Pangasinan"],
  ["pap", "Papiamento"],
  ["ps", "Pashto"],
  ["fa", "Persian"],
  ["pl", "Polish"],
  ["pt", "Portuguese (Brazil)"],
  ["pt-PT", "Portuguese (Portugal)"],
  ["pa", "Punjabi (Gurmukhi)"],
  ["pa-Arab", "Punjabi (Shahmukhi)"],
  ["qu", "Quechua"],
  ["kek", "Qʼeqchiʼ"],
  ["rom", "Romani"],
  ["ro", "Romanian"],
  ["rn", "Rundi"],
  ["ru", "Russian"],
  ["se", "Sami (North)"],
  ["sm", "Samoan"],
  ["sg", "Sango"],
  ["sa", "Sanskrit"],
  ["sat-Latn", "Santali (Latin)"],
  ["sat", "Santali (Ol Chiki)"],
  ["gd", "Scots Gaelic"],
  ["nso", "Sepedi"],
  ["sr", "Serbian"],
  ["st", "Sesotho"],
  ["crs", "Seychellois Creole"],
  ["shn", "Shan"],
  ["sn", "Shona"],
  ["scn", "Sicilian"],
  ["szl", "Silesian"],
  ["sd", "Sindhi"],
  ["si", "Sinhala"],
  ["sk", "Slovak"],
  ["sl", "Slovenian"],
  ["so", "Somali"],
  ["es", "Spanish"],
  ["su", "Sundanese"],
  ["sus", "Susu"],
  ["sw", "Swahili"],
  ["ss", "Swati"],
  ["sv", "Swedish"],
  ["ty", "Tahitian"],
  ["tg", "Tajik"],
  ["ber-Latn", "Tamazight"],
  ["ber", "Tamazight (Tifinagh)"],
  ["ta", "Tamil"],
  ["tt", "Tatar"],
  ["te", "Telugu"],
  ["tet", "Tetum"],
  ["th", "Thai"],
  ["bo", "Tibetan"],
  ["ti", "Tigrinya"],
  ["tiv", "Tiv"],
  ["tpi", "Tok Pisin"],
  ["to", "Tongan"],
  ["lua", "Tshiluba"],
  ["ts", "Tsonga"],
  ["tn", "Tswana"],
  ["tcy", "Tulu"],
  ["tum", "Tumbuka"],
  ["tr", "Turkish"],
  ["tk", "Turkmen"],
  ["tyv", "Tuvan"],
  ["ak", "Twi"],
  ["udm", "Udmurt"],
  ["uk", "Ukrainian"],
  ["ur", "Urdu"],
  ["ug", "Uyghur"],
  ["uz", "Uzbek"],
  ["ve", "Venda"],
  ["vec", "Venetian"],
  ["vi", "Vietnamese"],
  ["war", "Waray"],
  ["cy", "Welsh"],
  ["wo", "Wolof"],
  ["xh", "Xhosa"],
  ["sah", "Yakut"],
  ["yi", "Yiddish"],
  ["yo", "Yoruba"],
  ["yua", "Yucatec Maya"],
  ["zap", "Zapotec"],
  ["zu", "Zulu"],
];

// Shown first in the picker: Goa / India first, then the languages Goa's visitors use most.
export const SUGGESTED = ['en', 'hi', 'gom', 'mr', 'kn', 'ta', 'te', 'ml', 'bn', 'gu', 'pa', 'ur', 'or',
  'ru', 'iw', 'de', 'fr', 'es', 'it', 'nl', 'uk', 'pl', 'ar', 'zh-CN', 'ja', 'pt'];

// Google uses old codes for a few languages; Intl wants the modern ones.
const INTL_CODE = { iw: 'he', jw: 'jv', 'mni-Mtei': 'mni', gom: 'kok' };

const FIXED = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', 'pt': 'Português (Brasil)', 'pt-PT': 'Português (Portugal)' };
const cache = { ...FIXED };
/** Name of the language in that language ("मराठी"), when the browser knows it. */
export function nativeName(code, english) {
  if (cache[code] !== undefined) return cache[code];
  let name = '';
  try {
    const c = INTL_CODE[code] || code;
    const n = new Intl.DisplayNames([c], { type: 'language' }).of(c);
    if (n && n.toLowerCase() !== c.toLowerCase()) name = n.charAt(0).toLocaleUpperCase(c) + n.slice(1);
  } catch (e) { /* unknown to this browser */ }
  cache[code] = name && name !== english ? name : '';
  return cache[code];
}

const readCookie = () => {
  const m = document.cookie.match(/(?:^|;\s*)googtrans=\/[^/]*\/([^;]+)/);
  return m ? decodeURIComponent(m[1]) : 'en';
};

/** Current site language code ('en' when not translated). */
export const getSiteLanguage = () => {
  try { return readCookie(); } catch (e) { return 'en'; }
};

/** Short label for the top bar: "EN", "HI", "ZH". */
export const shortCode = (code) => String(code || 'en').split('-')[0].replace(/^iw$/, 'he').toUpperCase().slice(0, 3);

function writeCookie(value) {
  const host = location.hostname;
  const parts = host.split('.');
  const domains = ['', host, parts.length > 1 ? '.' + parts.slice(-2).join('.') : null].filter((d) => d !== null);
  const expire = 'expires=Thu, 01 Jan 1970 00:00:00 GMT';
  domains.forEach((d) => {
    const dom = d ? `; domain=${d}` : '';
    document.cookie = value ? `googtrans=${value}; path=/${dom}` : `googtrans=; ${expire}; path=/${dom}`;
  });
}

/** Switch the whole site to this language (reloads the page). The assistant follows it again. */
export function setSiteLanguage(code) {
  if (!code || code === getSiteLanguage()) return;
  try { localStorage.removeItem(VOICE_KEY); } catch (e) { /* blocked */ }
  writeCookie(null);
  if (code !== 'en') writeCookie(`/en/${code}`);
  location.reload();
}

// The voice assistant's language: the site language, unless the customer picked another one
// in the Smart Search box (no page reload; only the assistant changes).
const VOICE_KEY = 'wg_voice_lang';
const voiceSubs = new Set();
const known = (c) => LANGS.some(([x]) => x === c);

export function getVoiceLanguage() {
  try { const v = localStorage.getItem(VOICE_KEY); if (v && known(v)) return v; } catch (e) { /* blocked */ }
  return getSiteLanguage();
}

export function setVoiceLanguage(code) {
  try {
    if (!code || code === getSiteLanguage()) localStorage.removeItem(VOICE_KEY);
    else if (known(code)) localStorage.setItem(VOICE_KEY, code);
  } catch (e) { /* blocked */ }
  voiceSubs.forEach((f) => f());
}

export const useVoiceLanguage = () => useSyncExternalStore(
  (f) => { voiceSubs.add(f); return () => voiceSubs.delete(f); }, getVoiceLanguage, () => 'en');

// Google Translate swaps text nodes under React; without this React can crash with
// "Failed to execute 'removeChild' on 'Node'". Known fix (facebook/react#11538).
function guardReactDom() {
  if (typeof Node !== 'function' || Node.prototype.__wgGuard) return;
  Node.prototype.__wgGuard = true;
  const remove = Node.prototype.removeChild;
  Node.prototype.removeChild = function (child) {
    if (child.parentNode !== this) return child;
    return remove.call(this, child);
  };
  const insert = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function (node, ref) {
    if (ref && ref.parentNode !== this) return node;
    return insert.call(this, node, ref);
  };
}

let started = false;
/** Call once at start-up: loads the translator only when a non-English language is chosen. */
export function startSiteTranslation() {
  if (started || typeof document === 'undefined' || getSiteLanguage() === 'en') return;
  started = true;
  guardReactDom();
  document.documentElement.classList.add('wg-translated');
  const box = document.createElement('div');
  box.id = 'google_translate_element';
  box.style.display = 'none';
  document.body.appendChild(box);
  window.wgGoogleTranslateInit = () => {
    try {
      // eslint-disable-next-line no-new
      new window.google.translate.TranslateElement({ pageLanguage: 'en', autoDisplay: false }, 'google_translate_element');
    } catch (e) { /* script blocked */ }
  };
  const s = document.createElement('script');
  s.src = 'https://translate.google.com/translate_a/element.js?cb=wgGoogleTranslateInit';
  s.async = true;
  document.body.appendChild(s);
}
