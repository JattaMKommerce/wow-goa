import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Loader2, Mic, MicOff, PhoneOff, Sparkles, Square, Volume2, VolumeX, X } from 'lucide-react';
import * as api from '../../../services/api';
import { canRecord, sendVoiceCmd, voiceCtx } from './voiceBus';
import { toQuery } from '../flight/flightQuery';
import { LANGS, getSiteLanguage } from '../../../utils/siteLanguage';
import { pickWomanVoice } from '../../../utils/womanVoice';
import { SELF_DRIVE_LAUNCHING_SOON } from '../../../config/selfDriveLaunch';

const SPEAK_KEY = 'wg_voice_speak';
const VOICE_LANG = 'en-IN';  // English voice (site in English, and the pages' own notes)
const MAX_MS = 30000;        // one question is at most 30 seconds
const QUIET_MS = 1500;       // a question ends after 1.5 s of quiet once the customer has spoken
const NO_SPEECH_MS = 8000;   // nothing said for 8 s: start a fresh listen (the mic stays on)
const IDLE_OFF_MS = 300000;  // safety: nobody spoke for 5 minutes -> mic off (a forgotten tab, a noisy room)
const NEXT_MS = 450;         // pause between the reply and listening again
const SPEECH_RMS = 0.045;    // loudness that counts as speaking (in a quiet room less is enough, down to SPEECH_MIN_RMS)
const SPEECH_MIN_RMS = 0.018; // a quiet laptop mic: speech this loud still counts when the room is silent
const DEAD_MIC_RMS = 0.004;  // quieter than this for a whole listen = no sound reaches the page (mic muted or the wrong mic)
const SPEECH_MIN_MS = 400;   // at least this much loud sound before it counts as a question (not a cough, a fan, a click)
const BARGE_RMS = 0.07;      // Jenny's call: the customer talks over her this loud -> she stops and listens
const BARGE_ECHO_X = 2.5;    // ... and this many times louder than her own voice coming back through the mic
const BARGE_MS = 550;        // ... for at least this long (her own voice coming back through the mic stays below it)
const BARGE_WAIT_MS = 700;   // ... but not in the first moment of her line (the speakers start up)

/** What the page shows now, small enough for the AI (sent with every question). */
function pageContext() {
  const c = voiceCtx();
  // the self-drive car pages (Jenny only, once Self Drive has launched): the booking form, a car's page, the cars list
  const cars = jennyServices.cars;
  const page = c.flight_checkout ? 'flight_checkout' : cars && c.car_booking ? 'car_booking' : c.review ? 'booking' : cars && c.car ? 'car' : cars && c.cars ? 'cars'
    : c.hotel ? 'hotel' : c.flights ? 'flights' : 'list';
  const carPage = page === 'cars' || page === 'car' || page === 'car_booking';
  const list = (c.list && c.list.stays) || [];
  return {
    page,
    list_count: c.list && !carPage ? c.list.count : 0,
    list: carPage ? [] : page === 'list' ? list : list.slice(0, 5).map((h) => ({ n: h.n, name: h.name })),
    hotel: carPage ? null : (c.hotel || null),
    booking: c.review || null,
    // the hotel search now (dates, guests), so "change the dates" knows what is there
    stay: page === 'flights' || page === 'flight_checkout' || carPage ? null : (c.stay || null),
    flights: page === 'flight_checkout' || carPage ? null : (c.flights || null),
    flight_checkout: c.flight_checkout || null,
    ...(carPage ? { cars: page === 'cars' ? c.cars : null, car: page === 'cars' ? null : (c.car || null), car_booking: c.car_booking || null } : {}),
  };
}

/**
 * Jenny's video call uses this same assistant. While her call is on: she speaks (clip or voice + talking video),
 * replies come in the language the customer last spoke, and the hotels section's own assistant stays quiet.
 * speaker(text, onEnd, langCode), busy() -> she is still talking, stop() -> stop talking now.
 */
// audible / audibleAt: her voice is really coming out of the speakers now (since when) — set by her call screen,
// so the "customer talks over her" check knows when the mic is hearing her own voice.
export const jennyMode = { on: false, lang: '', speaker: null, busy: null, stop: null, prefetch: null, audible: false, audibleAt: 0 };
/**
 * What Jenny handles now (same as HotelVoiceAI::JENNY_SERVICES on the server): hotels + flights; others one by one.
 * Self-drive cars follow the website's Launching Soon switch: while it is on, she only says "launching soon".
 * At launch: SELF_DRIVE_LAUNCHING_SOON = false AND add 'cars' to JENNY_SERVICES on the server.
 */
export const jennyServices = { flights: true, services: false, cars: !SELF_DRIVE_LAUNCHING_SOON };

const talking = () => {
  if (jennyMode.on && jennyMode.busy && jennyMode.busy()) return true;
  const ss = window.speechSynthesis;
  return Boolean(ss && (ss.speaking || ss.pending));
};

/** "scroll down / up / top / bottom" by voice: about 80% of a screen per step, smooth. */
function scrollPage(dir) {
  const step = Math.round(window.innerHeight * 0.8);
  if (dir === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
  else if (dir === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  else window.scrollBy({ top: dir === 'up' ? -step : step, behavior: 'smooth' });
}

const NAMES = Object.fromEntries(LANGS);

// The greeting when a call opens (same words as the server's introText). English and Hindi are built in so the
// greeting starts at once; other languages are put into the site's language by the server.
const INTRO = {
  en: {
    list: "Namaste! I'm the WOW GOA hotel assistant. Tell me where in Goa you want to stay, your budget, or what you are looking for, and I'll show you the best hotels.",
    hotel: "Namaste! I'm the WOW GOA hotel assistant. I can tell you about this hotel, show you the photos and rooms, or book a room for you. What would you like?",
    booking: "Namaste! I'm the WOW GOA hotel assistant. Tell me your name, mobile number and email, and I'll fill in the booking for you.",
  },
  hi: {
    list: 'नमस्ते! मैं WOW GOA होटल असिस्टेंट हूँ। बताइए आप गोवा में कहाँ रुकना चाहते हैं, आपका बजट क्या है, या आपको कैसा होटल चाहिए, मैं आपको सबसे अच्छे होटल दिखाऊँगी।',
    hotel: 'नमस्ते! मैं WOW GOA होटल असिस्टेंट हूँ। मैं आपको इस होटल के बारे में बता सकती हूँ, फ़ोटो और रूम दिखा सकती हूँ, या आपके लिए रूम बुक कर सकती हूँ। आप क्या चाहेंगे?',
    booking: 'नमस्ते! मैं WOW GOA होटल असिस्टेंट हूँ। अपना नाम, मोबाइल नंबर और ईमेल बताइए, मैं आपकी बुकिंग भर दूँगी।',
  },
};
// Google's language codes -> the codes browser voices use (a Hindi voice stands in for Konkani, Marathi, ...).
const TTS_CODE = { iw: 'he', jw: 'jv', gom: 'kok', 'mni-Mtei': 'mni', pt: 'pt-BR' };

/** The website's language (globe button at the top or in the Smart Search box): { code, name }, or null for English. */
/** The language picked on the website (null for English). Jenny's speech check uses this, never her last guess. */
function siteReplyLang() {
  const code = getSiteLanguage();
  if (!code || code === 'en') return null;
  return { code, name: NAMES[code] || code };
}

function replyLang() {
  if (jennyMode.on) {
    const c = jennyMode.lang || getSiteLanguage() || 'en';
    return c === 'en' ? null : { code: c, name: NAMES[c] || c };
  }
  const code = getSiteLanguage();
  if (!code || code === 'en') return null;
  return { code, name: NAMES[code] || code };
}

/**
 * Speaks text with the browser's own voice. english = the pages' own notes (always English); other replies are
 * in the site's language and get a voice for it. If the browser has no voice for that language nothing is
 * spoken (the reply still shows on screen), so it is never read out in the wrong language.
 */
function speakOut(text, onEnd, english = false) {
  if (jennyMode.on && jennyMode.speaker) {
    const site = english ? null : replyLang();
    jennyMode.speaker(text, onEnd, site ? site.code : 'en');
    return;
  }
  const ss = window.speechSynthesis;
  if (!ss || !text) { onEnd(); return; }
  // No cancel here: a results summary waits for the line before it to finish (a new question stops both).
  const u = new SpeechSynthesisUtterance(text);
  const voices = ss.getVoices() || [];
  const site = english ? null : replyLang();
  // Always a woman's voice: with none for this language in this browser, nothing is spoken (the words still show)
  const tag = site ? (TTS_CODE[site.code] || site.code) : VOICE_LANG;
  const v = pickWomanVoice(voices, tag);
  if (!v) { setTimeout(onEnd, Math.min(7000, 1500 + String(text).length * 45)); return; } // time to read it
  u.voice = v;
  u.lang = v.lang || tag;
  u.onend = onEnd;
  u.onerror = onEnd;
  ss.speak(u);
}

/**
 * WOW GOA voice assistant (lives in the hotels section, so it keeps going from the list to a hotel and its
 * booking page). Conversation mode: one tap turns the mic ON and it stays on. The customer speaks in any
 * language, the AI answers in English, or in the language picked in the website's language menu (spoken, unless voice is switched off) and moves the page, then the
 * mic listens again by itself. A second tap turns it OFF. It never listens while it is talking, so it does
 * not hear itself. It never pays: the customer presses Pay.
 */
export function useVoiceAssistant(ready = true, opts = {}) {
  const isJenny = Boolean(opts.jenny);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  // Only one assistant reacts to the pages: Jenny's while her call is on, else the hotels section's own.
  const mine = () => (isJenny ? jennyMode.on : !jennyMode.on);
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const [msgs, setMsgs] = useState([]); // { role: 'me' | 'ai' | 'note', text }
  const [status, setStatusState] = useState('idle'); // idle | listening | thinking | speaking
  const [live, setLive] = useState(false); // conversation mode ("call"): mic stays on until ended
  const [muted, setMuted] = useState(false); // call on, but not listening
  const [callStart, setCallStart] = useState(0);
  const [level, setLevel] = useState(0);
  const [err, setErr] = useState('');
  const [speakOn, setSpeakOn] = useState(() => {
    try { return localStorage.getItem(SPEAK_KEY) !== 'off'; } catch (e) { return true; }
  });
  const speakRef = useRef(speakOn);
  speakRef.current = speakOn;
  const rec = useRef(null);        // this listen: { mr, ac, timer, spoke, discard }
  const stream = useRef(null);     // the microphone, kept open while the mic is on
  const liveRef = useRef(false);
  const muteRef = useRef(false);
  const statusRef = useRef('idle');
  const nextT = useRef(null);
  const lastVoice = useRef(0);     // when the customer last spoke (for the 5-minute safety)
  const deadMic = useRef(0);       // listens in a row with no sound at all (mic muted / wrong mic)
  const hangUp = useRef(false);    // the customer said bye: the call ends once her goodbye is done
  const typingRef = useRef(false); // the customer is typing: the mic does not listen (key clicks are not questions)
  const [typing, setTyping] = useState(false);
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;
  const waitHotel = useRef(null);  // after "open": describe the hotel once its page has loaded
  const listenRef = useRef(null);
  // Jenny + the website's assistant (Luzia) for everything that is not hotels: her chat, her context, the topic now
  const luziaMsgs = useRef([]);
  const luziaCtx = useRef(null);
  const serviceTopic = useRef('');

  const add = (m) => setMsgs((old) => [...old.slice(-30), m]);
  const tourRef = useRef(0);       // the guided tour now playing (a new question or Stop ends it)
  const tourT = useRef(null);
  const stopTour = () => { tourRef.current += 1; clearTimeout(tourT.current); };
  const stopSpeaking = () => {
    stopTour();
    if (isJenny && jennyMode.stop) jennyMode.stop();
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
  };

  const releaseMic = () => {
    if (stream.current) stream.current.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };

  // Mic on: after every answer, listen again (once the assistant has finished talking).
  const scheduleNext = () => {
    clearTimeout(nextT.current);
    if (!liveRef.current || muteRef.current || typingRef.current) return;
    nextT.current = setTimeout(() => {
      if (!liveRef.current || muteRef.current || typingRef.current || rec.current || statusRef.current !== 'idle') return;
      if (talking()) { scheduleNext(); return; }
      if (listenRef.current) listenRef.current();
    }, NEXT_MS);
  };

  const setStatus = (s) => {
    statusRef.current = s;
    setStatusState(s);
    if (s === 'idle') scheduleNext();
  };

  /** Ends this listen without sending it (the assistant is about to talk, or the mic is turned off). */
  const abortListen = () => {
    const r = rec.current;
    if (!r) return;
    r.discard = true;
    clearTimeout(r.timer);
    try { if (r.mr.state !== 'inactive') r.mr.stop(); } catch (e) { /* ignore */ }
  };

  /** Ends this listen and sends what was said. */
  const finishListen = () => {
    const r = rec.current;
    if (!r) return;
    clearTimeout(r.timer);
    try { if (r.mr.state !== 'inactive') r.mr.stop(); } catch (e) { /* ignore */ }
  };

  const micOff = (note) => {
    liveRef.current = false;
    setLive(false);
    muteRef.current = false;
    setMuted(false);
    clearTimeout(nextT.current);
    const r = rec.current;
    if (r) { if (r.spoke) finishListen(); else abortListen(); } // something was said: still answer it
    else releaseMic();
    if (note) add({ role: 'note', text: note });
  };

  // spoken: what is said aloud when it differs from what is shown (Jenny says a recorded line, the screen shows the details)
  const say = (text, act = '', spoken = '') => {
    if (!text && !spoken) { setStatus('idle'); return; }
    add({ role: 'ai', text: text || spoken, act }); // act: the server checks "confirm" against the read-back turn by it
    if (!speakRef.current || (!window.speechSynthesis && !isJenny)) { setStatus('idle'); return; }
    setStatus('speaking');
    speakOut(spoken || text, () => {
      if (statusRef.current !== 'speaking') return;
      if (talking()) return; // another line is still queued: its own end will continue
      setStatus('idle');
    });
  };

  /**
   * Guided tour: speaks the lines one after another. Before each line the page scrolls to the stay (n) or the
   * part of the hotel page (section) it is about and lights it up. With the voice off, each line shows for a
   * few seconds. A new question, Stop or End call ends the tour.
   */
  const sayLines = (lines) => {
    stopTour();
    const id = tourRef.current;
    let i = 0;
    const next = () => {
      if (tourRef.current !== id) return;
      if (i >= lines.length) { setStatus('idle'); return; }
      const line = lines[i];
      i += 1;
      if (line.n || line.room || line.section || line.fare) sendVoiceCmd({ type: 'focus', n: line.n || 0, room: line.room || 0, section: line.section || '', fare: line.fare || 0 });
      add({ role: 'ai', text: line.text, act: i === lines.length ? 'tour_end' : 'tour' });
      // Jenny: the next line's voice is fetched now, so it starts right after this one (no gap, her face keeps moving)
      if (isJenny && jennyMode.prefetch && lines[i] && speakRef.current) { const s = replyLang(); jennyMode.prefetch(lines[i].text, s ? s.code : 'en'); }
      setStatus('speaking');
      if (!speakRef.current || (!window.speechSynthesis && !isJenny)) {
        tourT.current = setTimeout(next, Math.min(7000, 1800 + line.text.length * 45));
        return;
      }
      speakOut(line.text, () => {
        if (tourRef.current !== id) return;
        tourT.current = setTimeout(next, 300);
      });
    };
    next();
  };

  // Summaries the pages ask for (results found, the hotel now open): a guided tour when the server sends lines.
  const summarise = (kind, facts, turn) => {
    if (rec.current && !rec.current.spoke) abortListen();
    setStatus('thinking');
    api.liteapiVoiceSay({ kind, facts, english: (turn && turn.english) || '', reply_lang: replyLang() }).catch(() => null).then((res) => {
      const tl = optsRef.current.tourLines;
      if (res && res.success && Array.isArray(res.lines) && res.lines.length) sayLines(tl ? tl(kind, res.lines, facts) : res.lines);
      else if (tl && kind === 'results' && facts && !facts.found) sayLines(tl(kind, [], facts));
      else if (res && res.success && res.reply) say(res.reply);
      else setStatus('idle');
    });
  };

  useEffect(() => {
    const onSay = (e) => { if (!mine()) return; const d = e.detail || {}; summarise(d.kind, d.facts, d.turn); };
    // Notes from the pages ("Booking done", "Please give your email first") are also spoken when voice is on.
    const onNote = (e) => {
      const text = e.detail && e.detail.text;
      if (!text || !mine()) return;
      // Jenny is still saying her line (or thinking): the note waits for it, then she says it (at most 15 s)
      const d = e.detail;
      if (isJenny && d.wait && (talking() || statusRef.current === 'thinking') && (d.tries || 0) < 50) {
        setTimeout(() => onNote({ detail: { ...d, tries: (d.tries || 0) + 1 } }), 300);
        return;
      }
      add({ role: 'note', text });
      if (!speakRef.current || !window.speechSynthesis || statusRef.current === 'thinking') return;
      if (rec.current && !rec.current.spoke) abortListen();
      else if (rec.current) return; // the customer is talking: show it only
      const lg = isJenny ? replyLang() : null;
      if (lg) {
        // Jenny is talking Hindi (or the site's language): the note is said in that language too, never English
        setStatus('thinking');
        api.liteapiVoiceSay({ kind: 'note', facts: { text }, reply_lang: lg }).catch(() => null).then((res) => {
          if (statusRef.current !== 'thinking') return;
          say(res && res.success && res.reply ? res.reply : text);
        });
        return;
      }
      setStatus('speaking');
      speakOut(text, () => { if (statusRef.current === 'speaking' && !talking()) setStatus('idle'); }, true);
    };
    const onCtx = (e) => {
      if (!mine()) return;
      const w = waitHotel.current;
      if (!w || !e.detail || e.detail.key !== 'hotel') return;
      const h = voiceCtx().hotel;
      if (!h) return;
      if (w.rooms) {
        // the customer asked for the rooms: wait until the room prices have loaded, then the room tour
        if (!w.since) w.since = Date.now();
        if (!(h.rooms && h.rooms.length) && Date.now() - w.since < 15000) return;
        waitHotel.current = null;
        if (h.rooms && h.rooms.length) {
          sendVoiceCmd({ type: 'rooms' });
          setTimeout(() => summarise('rooms', { name: h.name, nights: h.nights, rooms: h.rooms }, w), 400);
          return;
        }
      }
      waitHotel.current = null;
      summarise('hotel', h, w);
    };
    window.addEventListener('wowgoa:voice-say', onSay);
    window.addEventListener('wowgoa:voice-note', onNote);
    window.addEventListener('wowgoa:voice-ctx', onCtx);
    return () => {
      window.removeEventListener('wowgoa:voice-say', onSay);
      window.removeEventListener('wowgoa:voice-note', onNote);
      window.removeEventListener('wowgoa:voice-ctx', onCtx);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the hotels pages: microphone off, voice quiet.
  useEffect(() => () => {
    liveRef.current = false;
    clearTimeout(nextT.current);
    const r = rec.current;
    rec.current = null;
    if (r) {
      clearTimeout(r.timer);
      try { if (r.mr.state !== 'inactive') { r.mr.onstop = null; r.mr.stop(); } } catch (e) { /* ignore */ }
      if (r.ac) r.ac.close().catch(() => {});
    }
    releaseMic();
    stopSpeaking();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Opens a page of this website (same as a link click: no reload, Jenny stays). True when it moved. */
  const openPage = (url) => {
    try {
      if (typeof url !== 'string' || !/^\/(?!\/)/.test(url)) return false;
      if (window.location.pathname + window.location.search === url) return true;
      window.history.pushState({ wgJenny: true }, '', url);
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
      return true;
    } catch (e) { return false; }
  };

  /**
   * Jenny, other services: the question goes to Luzia (the website chat's brain: cars, bikes, packages, tours, guides,
   * taxi, visa, flights, trip plans, rules, with real prices). The page for the answer opens, and Jenny says it in a few
   * words in the customer's language. Luzia's chat and context are kept, so follow-ups ("15 January", "4 people") continue.
   */
  const askLuzia = (res, topic) => {
    serviceTopic.current = topic || 'other';
    setStatus('thinking'); setErr('');
    const heard = String(res.heard || '');
    const text = heard && !/[^\x00-\x7F]/.test(heard) ? heard : (res.english || heard);
    const msgs = [...luziaMsgs.current, { role: 'user', content: text }].slice(-12);
    api.chatWithAI(msgs, luziaCtx.current).catch(() => null).then((r) => {
      if (statusRef.current !== 'thinking') return;
      if (!r || !r.reply) { say('Sorry, I could not get that just now. Please ask again.'); return; }
      luziaMsgs.current = [...msgs, { role: 'assistant', content: r.reply }].slice(-12);
      luziaCtx.current = r.context || null;
      const cards = Array.isArray(r.cards) ? r.cards : [];
      let url = '';
      if (cards.length === 1 && cards[0].url) url = cards[0].url;
      else if (r.cards_more && r.cards_more.url) url = r.cards_more.url;
      else if (cards.length && cards[0].url) url = cards[0].url;
      if (!url) { const m = String(r.reply).match(/\]\((\/[^)\s]*)\)/); if (m) url = m[1]; }
      const opened = url ? openPage(url) : false;
      const plain = String(r.reply).replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
      const items = cards.slice(0, 6).map((c) => ({ title: c.title, price: c.price, price_prefix: c.price_prefix, unit: c.unit }));
      api.liteapiVoiceSay({ kind: 'service', facts: { text: plain, items, opened }, reply_lang: replyLang() }).catch(() => null).then((sv) => {
        if (statusRef.current !== 'thinking') return;
        const first = plain.split('\n').map((x) => x.trim()).filter(Boolean)[0] || '';
        say(sv && sv.success && sv.reply ? sv.reply : first.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').trim());
      });
    });
  };

  /**
   * Jenny, flights: a new search (route + date) runs on the flights results page, and the sort / filters she heard are
   * set when the flights arrive; on the results page she sorts, filters or opens a flight's fares. The flights page
   * then reads out the top flights (voiceSay 'flights').
   */
  const runFlight = (a, res) => {
    serviceTopic.current = '';
    const turn = { english: res.english };
    const fl = voiceCtx().flights;
    if (a.from && a.to) {
      const date = a.date || (fl && fl.date) || '';
      if (!date) { say(res.reply, 'flight'); return; }
      const pt = (iata, city) => ({ iata, label: `${city || iata} (${iata})` });
      const detail = {
        from: pt(a.from, a.from_city), to: pt(a.to, a.to_city), date,
        return_date: a.return_date && a.return_date >= date ? a.return_date : '',
        adults: a.adults || 1, child_ages: Array.from({ length: Math.min(5, a.children || 0) }, () => 6), infant_ages: [],
        cabin: 'ECONOMY', direct: /non[- ]?stop|direct/i.test(a.wish || ''),
      };
      window.__wowgoaFlightVoice = { sort: a.sort || '', wish: a.wish || '', turn };
      window.__wowgoaFlightSearch = detail;
      // the flights page is open: it runs this search now (and clears __wowgoaFlightSearch); else it runs it when it opens
      if (fl) window.dispatchEvent(new CustomEvent('wowgoa:flight-search', { detail }));
      // always show the results page on the left (slim header + results), like Search Flights in the search box
      const onResults = /^\/flights/i.test(window.location.pathname) && new URLSearchParams(window.location.search).get('from');
      if (!fl || !onResults) {
        try {
          window.history.pushState({ wgResults: true, wgFlightView: 'results' }, '', `/flights?${toQuery(detail)}`);
          window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
        } catch (e) { /* ignore */ }
      }
      setTimeout(() => window.dispatchEvent(new CustomEvent('wowgoa:flight-search-sync', { detail })), fl ? 0 : 700);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      say(res.reply || 'Searching flights.', 'flight');
      return;
    }
    sendVoiceCmd({ type: 'flight_apply', sort: a.sort || '', wish: a.wish || '', clear: Boolean(a.clear), view: a.view || 0, fare: a.fare || 0, ...turn });
    if (res.reply) say(res.reply, 'flight');
    // no reply: the flights page reads out the new list next
  };

  /**
   * Jenny, self-drive cars: filters, "open the second car" or "show me cars" need the cars list: it opens first (from
   * any page, or back from a car's page), then gets the command. On a car's page "book it" and new dates go to that page.
   * The pages then read out what they show (voiceSay 'cars' / 'car'), so she only says what the screen really has.
   */
  const runCar = (a, res) => {
    serviceTopic.current = '';
    const turn = { english: res.english };
    const c = voiceCtx();
    if (res.reply) say(res.reply, 'car');
    // no reply: the page reads out what it shows next; if it never does (nothing changed), she listens again
    const unstick = () => setTimeout(() => { if (!res.reply && statusRef.current === 'thinking') setStatus('idle'); }, 8000);
    const listWish = Boolean(a.fuel || a.gear || a.body || a.seats || a.max_price || a.sort || a.clear || a.open || a.name);
    if (c.cars || (c.car && !listWish)) { sendVoiceCmd({ ...a, ...turn }); unstick(); return; }
    // the cars list is not on screen: open it, wait for it (at most 6 s), then send the command there
    try { sessionStorage.setItem('tg_activeTab', 'cars'); } catch (e) { /* ignore */ }
    if (window.location.pathname + window.location.search === '/cars') window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    else openPage('/cars');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const since = Date.now();
    const wait = () => {
      if (voiceCtx().cars) { sendVoiceCmd({ ...a, ...turn, fresh: true }); unstick(); return; }
      if (Date.now() - since < 6000) { setTimeout(wait, 150); return; }
      if (!res.reply) setStatus('idle');
    };
    setTimeout(wait, 150);
  };

  const ask = (payload) => {
    hangUp.current = false;
    stopTour();
    setStatus('thinking'); setErr('');
    const history = msgsRef.current.filter((m) => m.role !== 'note').slice(-6).map((m) => ({ role: m.role === 'ai' ? 'ai' : 'customer', text: m.text, act: m.act || '' }));
    const body = { ...payload, ctx: pageContext(), history, reply_lang: isJenny ? siteReplyLang() : replyLang(),
      ...(isJenny ? { match_spoken: 1, conv_lang: jennyMode.lang || '', service_topic: serviceTopic.current, jenny_lines: optsRef.current.recordedLines ? optsRef.current.recordedLines() : [] } : {}) };
    const lost = (r) => !r || (!r.success && /cannot reach the server/i.test(r.error || ''));
    // the connection dropped for a moment: send the same question once more before saying anything
    api.liteapiVoice(body).catch(() => null)
      .then((r) => (lost(r) ? new Promise((ok) => setTimeout(ok, 1200)).then(() => api.liteapiVoice({ ...body, ctx: pageContext() }).catch(() => null)) : r))
      .then((res) => {
      if (!res || !res.success) {
        const code = res && res.http_code;
        const msg = lost(res) ? 'Sorry, my connection dropped for a moment. Please say that again.'
          : ((res && res.error) || 'The assistant did not answer. Please try again.');
        // The mic only heard her own voice from the speakers: just listen again, quietly
        if (liveRef.current && /own voice|only noise/i.test(msg)) { setStatus('idle'); return; }
        // Mic on and it only heard noise: listen again (Jenny shows that she did not catch it, so it never looks stuck)
        if (liveRef.current && /did not catch|didn't catch|too short/i.test(msg)) {
          const sorry = jennyMode.lang === 'hi' ? 'माफ़ कीजिए, मैं सुन नहीं पाई। कृपया फिर से बोलिए।' : "Sorry, I didn't catch that. Please say it again.";
          const lastMsg = msgsRef.current[msgsRef.current.length - 1];
          if (isJenny && !(lastMsg && lastMsg.text === sorry)) add({ role: 'note', text: sorry });
          setStatus('idle');
          return;
        }
        setErr(msg);
        // Busy / switched off on the server: stop, so it does not keep failing.
        if (liveRef.current && (code === 429 || code === 503 || /limit|not available|too many/i.test(msg))) micOff();
        else if (isJenny) {
          // Jenny says what went wrong (never silent); the mic stays on so the customer can ask again
          const busy = /many questions|few seconds/i.test(msg);
          const drop = /connection dropped/i.test(msg);
          say(jennyMode.lang === 'hi' && busy ? 'अभी बहुत सवाल आ रहे हैं। कुछ सेकंड बाद फिर से पूछिए।'
            : jennyMode.lang === 'hi' && drop ? 'माफ़ कीजिए, कनेक्शन एक पल के लिए टूट गया। कृपया फिर से बोलिए।' : msg);
          return;
        }
        setStatus('idle');
        return;
      }
      // Jenny answers in the language the customer just spoke (also the tours that follow).
      if (isJenny && res.lang) {
        // any language she speaks (the server has already checked Whisper's guess); tours and notes follow it
        const l = String(res.lang).split('-')[0].toLowerCase();
        jennyMode.lang = /^[a-z]{2,3}$/.test(l) ? l : 'en';
      }
      // What the customer said is shown in English only.
      add({ role: 'me', text: res.english || res.heard });
      const a = res.action || { type: 'none' };
      const turn = { english: res.english };
      if (optsRef.current.onTurn) optsRef.current.onTurn(a, res);
      // Not about hotels (cars, bikes, packages, tours, taxi, visa, a trip plan...): Luzia's brain answers, Jenny says it
      if (isJenny && a.type === 'service') { askLuzia(res, a.topic); return; }
      if (isJenny && a.type === 'flight') { runFlight(a, res); return; }
      if (isJenny && a.type === 'car') { runCar(a, res); return; }
      // "bye" / "end the call": the mic stops at once, she says goodbye, then the call ends
      if (a.type === 'end') {
        micOff();
        hangUp.current = true;
        say(res.reply || 'Thank you for calling WOW GOA. Goodbye!', 'end');
        return;
      }
      if (a.type !== 'none') serviceTopic.current = '';
      if (a.type === 'scroll') {
        // move the page, no talking (a booking window that scrolls on its own, like the car form, scrolls itself)
        if (jennyServices.cars && voiceCtx().car_booking) sendVoiceCmd({ type: 'scroll_in', dir: a.dir }); else scrollPage(a.dir);
        setStatus('idle');
        return;
      }
      // "Show the rooms of this hotel" while the list is still showing: open the hotel first, then go to its rooms
      if (a.type === 'rooms' && !voiceCtx().hotel && (a.n || a.name)) a.type = 'open';
      if (a.type === 'open') {
        const w = { ...turn, rooms: Boolean(a.rooms_after) || /\brooms?\b|कमर|kamr/i.test(`${res.english || ''} ${res.heard || ''}`) };
        waitHotel.current = w;
        // the hotel page or its room prices never came (network): stop waiting after 20 s, say what is known
        setTimeout(() => {
          if (waitHotel.current !== w) return;
          waitHotel.current = null;
          const h = voiceCtx().hotel;
          if (h) summarise('hotel', h, w);
        }, 20000);
      }
      // Jenny: a plain answer that has a recorded line shows that line's own words (nothing guessed on screen)
      const spoken = isJenny && optsRef.current.lineFor ? optsRef.current.lineFor(a, res) : '';
      // the screen shows the mobile number and email as written (9916..., raj@gmail.com); she says them digit by digit
      const shown = res.show && res.show !== res.reply ? String(res.show) : '';
      if (shown) say(shown, a.type, res.reply);
      else say(a.type === 'none' && spoken ? spoken : res.reply, a.type, spoken);
      // Jenny may first open the right page (e.g. hotels from the home page), then send the command
      const handled = a.type !== 'none' && optsRef.current.beforeCmd ? optsRef.current.beforeCmd({ ...a, ...turn }) : false;
      if (a.type !== 'none' && !handled) sendVoiceCmd({ ...a, ...turn });
      // "Show the rooms": the page goes to the rooms, then a tour reads each room while it is lit up
      if (a.type === 'rooms') {
        const h = voiceCtx().hotel;
        if (h && h.rooms && h.rooms.length) setTimeout(() => summarise('rooms', { name: h.name, nights: h.nights, rooms: h.rooms }, turn), 400);
      }
      // The stay, room or part of the hotel page the answer is about: the page scrolls to it and highlights it
      if (res.focus && (res.focus.n || res.focus.room || res.focus.section)) sendVoiceCmd({ type: 'focus', ...res.focus });
    });
  };

  const send = (blob, mime) => {
    if (!blob || blob.size < 800) {
      if (!liveRef.current) setErr('I did not hear anything. Tap the mic and speak.');
      setStatus('idle');
      return;
    }
    const fr = new FileReader();
    fr.onload = () => ask({ audio: String(fr.result || ''), mime });
    fr.onerror = () => { setStatus('idle'); setErr('Could not read the recording.'); };
    fr.readAsDataURL(blob);
  };

  /** Starts recording the open microphone: { mr, chunks, mime }, or null when it cannot. */
  const startRecorder = (st) => {
    const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
    const mime = types.find((t) => window.MediaRecorder.isTypeSupported && window.MediaRecorder.isTypeSupported(t)) || '';
    try {
      const mr = new window.MediaRecorder(st, mime ? { mimeType: mime } : undefined);
      const chunks = [];
      mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      mr.start(250);
      return { mr, chunks, mime };
    } catch (e) { return null; }
  };
  /** Throws away a recording that was started in advance. */
  const dropRecorder = (p) => {
    if (!p) return;
    try { p.mr.ondataavailable = null; if (p.mr.state !== 'inactive') p.mr.stop(); } catch (e) { /* ignore */ }
  };

  /**
   * One listen on the open microphone: ends by itself after a short quiet and sends the question.
   * pre: a recording already running (the customer started talking over Jenny: their first words are kept).
   */
  const listen = (barge = false, pre = null) => {
    const st = stream.current;
    if (!st || !st.active) { dropRecorder(pre); micOff(); return; }
    if (barge) lastVoice.current = Date.now();
    if (Date.now() - lastVoice.current > IDLE_OFF_MS) { dropRecorder(pre); micOff('The mic turned off because nobody spoke for 5 minutes. Tap the mic to talk again.'); return; }
    const got = (pre && pre.mr.state === 'recording') ? pre : startRecorder(st);
    if (got !== pre) dropRecorder(pre);
    if (!got) { micOff(); setErr('The microphone could not start. Please type your search.'); return; }
    const { mr, chunks, mime } = got;
    const r = { mr, ac: null, timer: null, spoke: barge, discard: false };
    mr.onstop = () => {
      const type = mr.mimeType || mime || 'audio/webm';
      if (rec.current === r) rec.current = null;
      if (r.ac) r.ac.close().catch(() => {});
      setLevel(0);
      if (!liveRef.current && !r.spoke) releaseMic();
      else if (!liveRef.current) setTimeout(releaseMic, 0);
      if (r.discard || !r.spoke) { if (statusRef.current === 'listening') setStatus('idle'); return; }
      send(new Blob(chunks, { type }), type);
    };
    rec.current = r; // (the recorder is already running)
    setStatus('listening');
    r.timer = setTimeout(finishListen, MAX_MS);
    // Loudness: moves the ring round the mic, ends the question after a short quiet.
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ac = new AC();
      r.ac = ac;
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      const an = ac.createAnalyser();
      an.fftSize = 1024;
      ac.createMediaStreamSource(st).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const t0 = Date.now();
      let quietFrom = t0;
      let last = t0;
      let loudMs = 0; // how long it has been loud: speech, not a single bang
      let floor = 0.02; // the room's own sound (learnt as it listens): in a quiet room a soft voice still counts
      let peak = 0;
      const loop = () => {
        if (rec.current !== r || mr.state !== 'recording') return;
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i += 1) { const x = (buf[i] - 128) / 128; sum += x * x; }
        const rms = Math.sqrt(sum / buf.length);
        setLevel(Math.min(1, rms * 10));
        if (rms > peak) peak = rms;
        floor = rms < floor ? rms : floor + (rms - floor) * 0.002;
        const need = Math.min(SPEECH_RMS, Math.max(SPEECH_MIN_RMS, floor * 3));
        const now = Date.now();
        if (rms > need) {
          loudMs += Math.min(100, now - last);
          quietFrom = now;
          if (loudMs >= SPEECH_MIN_MS) { r.spoke = true; lastVoice.current = now; deadMic.current = 0; }
        }
        last = now;
        if (r.spoke && now - quietFrom > QUIET_MS) { finishListen(); return; }
        if (!r.spoke && now - t0 > NO_SPEECH_MS) { // silence: start a fresh listen
          // no sound at all twice in a row: the mic is muted or the wrong one is picked -> say so once
          deadMic.current = peak < DEAD_MIC_RMS ? deadMic.current + 1 : 0;
          if (deadMic.current === 2) {
            add({ role: 'note', text: "I can't hear your microphone. Please check it is switched on and not muted. In Chrome, click the icon left of the web address, then Microphone, and pick the right mic." });
          }
          abortListen();
          return;
        }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    } catch (e) { r.spoke = true; /* no meter: sends when the 30 s are up or the mic is tapped */ }
  };
  listenRef.current = listen;

  /** Mic button: first tap = mic ON (stays on, conversation); second tap = mic OFF. */
  const mic = async () => {
    if (liveRef.current) {
      micOff();
      if (statusRef.current === 'speaking') { stopSpeaking(); setStatus('idle'); }
      return;
    }
    stopSpeaking(); setErr('');
    // The server has no AI key yet (e.g. a test computer): say so instead of recording for nothing.
    if (!readyRef.current) { setErr('Voice search will work once the AI key is added on this server. You can type your search.'); return; }
    if (!canRecord()) { setErr('This browser cannot use the microphone. Please type your search.'); return; }
    let st;
    try { st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (e) {
      setErr(isJenny ? 'Microphone not allowed. You can type your question in the box below.' : 'Please allow the microphone to speak your search.'); return;
    }
    stream.current = st;
    liveRef.current = true;
    setLive(true);
    muteRef.current = false;
    setMuted(false);
    setCallStart(Date.now());
    lastVoice.current = Date.now();
    if (statusRef.current === 'thinking') return; // it listens again once the answer has been given
    // Introduce itself first (in the site's language, for the page the customer is on), then listen.
    statusRef.current = 'idle';
    const page = pageContext().page;
    const lang = replyLang();
    if (optsRef.current.intro) { sayLines([{ text: optsRef.current.intro(lang ? lang.code : 'en', page) }]); return; }
    const built = INTRO[lang ? lang.code : 'en'];
    if (built) { sayLines([{ text: built[page] || built.list }]); return; }
    summarise('intro', { page });
  };

  // Safety: never stuck on "Thinking…" (a slow network, a server error): after 25 s it gives up and listens again
  useEffect(() => {
    if (status !== 'thinking') return undefined;
    const t = setTimeout(() => {
      if (statusRef.current !== 'thinking') return;
      setErr('Sorry, that took too long. Please ask again.');
      setStatus('idle');
    }, 25000);
    return () => clearTimeout(t);
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  // After her goodbye has been said (or shown, with the sound off): the call ends
  useEffect(() => {
    if (status !== 'idle' || !hangUp.current) return undefined;
    const t = setTimeout(() => {
      if (!hangUp.current || statusRef.current !== 'idle') return;
      hangUp.current = false;
      if (optsRef.current.onHangUp) optsRef.current.onHangUp(); else end();
    }, 900);
    return () => clearTimeout(t);
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Jenny's call: stop talking now and listen to the customer (they talked over her, or tapped "Let me speak"). */
  const interrupt = (barge = false, pre = null) => {
    if (!liveRef.current || muteRef.current || typingRef.current || statusRef.current !== 'speaking') { dropRecorder(pre); return; }
    stopSpeaking();
    clearTimeout(nextT.current);
    statusRef.current = 'idle';
    setStatusState('idle');
    listen(barge, pre);
  };
  const interruptRef = useRef(interrupt);
  interruptRef.current = interrupt;

  // While Jenny talks, keep an ear open: if the customer speaks over her, she stops and listens (no button).
  // Her own voice also comes back through the mic, so the check learns how loud that echo is, but only while her
  // voice is really playing (jennyMode.audible): the customer must be clearly louder than it, for about half a
  // second. Recording starts at the first loud sound, so the customer's first words are kept.
  useEffect(() => {
    if (!isJenny || status !== 'speaking' || !live || muted || typing) return undefined;
    const st = stream.current;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!st || !st.active || !AC) return undefined;
    let ac;
    let stopped = false;
    let cand = null; // the recording started at the first loud sound (thrown away if it was only a noise)
    const dropCand = () => { dropRecorder(cand); cand = null; };
    try {
      ac = new AC();
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      const an = ac.createAnalyser();
      an.fftSize = 1024;
      ac.createMediaStreamSource(st).connect(an);
      const buf = new Uint8Array(an.fftSize);
      let last = Date.now();
      let loudMs = 0;
      let echo = 0; // how loud her own voice comes back through the mic
      const loop = () => {
        if (stopped) return;
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i += 1) { const x = (buf[i] - 128) / 128; sum += x * x; }
        const rms = Math.sqrt(sum / buf.length);
        const now = Date.now();
        const step = Math.min(100, now - last);
        last = now;
        const on = jennyMode.audible;
        // her voice has just started: learn how loud it comes back (nothing counts yet)
        if (on && now - jennyMode.audibleAt < BARGE_WAIT_MS) {
          echo = Math.max(echo, rms); loudMs = 0; dropCand();
          requestAnimationFrame(loop);
          return;
        }
        const need = on ? Math.max(BARGE_RMS, echo * BARGE_ECHO_X) : BARGE_RMS;
        if (rms > need) {
          if (!cand) cand = startRecorder(st);
          loudMs += step;
        } else {
          loudMs = Math.max(0, loudMs - step * 2);
          if (on) echo = echo * 0.98 + rms * 0.02;
          if (!loudMs) dropCand();
        }
        if (loudMs >= BARGE_MS) { stopped = true; const c = cand; cand = null; interruptRef.current(true, c); return; }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    } catch (e) { /* no meter: the "Let me speak" button still works */ }
    return () => { stopped = true; dropCand(); if (ac) ac.close().catch(() => {}); };
  }, [isJenny, status, live, muted, typing]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * The customer is typing (on) or stopped (off): while typing the mic does not listen and talking over her is not
   * checked, so key clicks and the room are never sent as a question. Off: it listens again once she is quiet.
   */
  const holdMic = (on) => {
    const v = Boolean(on);
    if (typingRef.current === v) return;
    typingRef.current = v;
    setTyping(v);
    if (v) {
      clearTimeout(nextT.current);
      abortListen(); // a listen that is open now holds key clicks, not a question
    } else {
      lastVoice.current = Date.now();
      if (statusRef.current === 'idle') scheduleNext();
    }
  };

  /**
   * A typed question (the customer cannot talk now): the same brain and the same answers as speaking.
   * Works with the mic on, muted or not allowed. Returns false when it was not sent (empty, or still thinking).
   */
  const askText = (text) => {
    const t = String(text || '').trim().slice(0, 300);
    if (t.length < 2 || statusRef.current === 'thinking') return false;
    stopSpeaking();
    clearTimeout(nextT.current);
    abortListen(); // a listen that is open would otherwise send the room's noise as well
    lastVoice.current = Date.now(); // typing counts as the customer being there (the 5-minute mic safety)
    setErr('');
    ask({ text: t });
    return true;
  };

  /** Call screen: Mute stops listening (the call stays on); Unmute listens again. */
  const toggleMute = () => {
    if (!liveRef.current) return;
    if (muteRef.current) {
      muteRef.current = false; setMuted(false);
      lastVoice.current = Date.now();
      if (statusRef.current === 'idle') scheduleNext();
      return;
    }
    muteRef.current = true; setMuted(true);
    clearTimeout(nextT.current);
    const r = rec.current;
    if (r) { if (r.spoke) finishListen(); else abortListen(); }
  };
  /** Call screen: End call = mic off and quiet. */
  const end = () => {
    if (!liveRef.current) return;
    micOff();
    stopSpeaking();
    if (statusRef.current === 'speaking') setStatus('idle');
  };

  const toggleSpeak = () => {
    const v = !speakOn;
    setSpeakOn(v);
    try { localStorage.setItem(SPEAK_KEY, v ? 'on' : 'off'); } catch (e) { /* ignore */ }
    if (!v) { stopSpeaking(); if (statusRef.current === 'speaking') setStatus('idle'); }
  };
  const reset = () => {
    stopSpeaking(); setMsgs([]); setErr('');
    typingRef.current = false; setTyping(false);
    if (statusRef.current === 'speaking') setStatus('idle');
  };

  const lastAi = [...msgs].reverse().find((m) => m.role !== 'me') || null;
  const lastMe = [...msgs].reverse().find((m) => m.role === 'me') || null;
  return {
    status, live, muted, callStart, level, err, speakOn, toggleSpeak, toggleMute, end, mic, reset, interrupt: () => interrupt(false), askText,
    holdMic, typing,
    used: msgs.length > 0, lastAi, lastMe, available: canRecord(), msgs,
  };
}

/** Mic button with the listening ring (used in the smart search box and on the hotel page). */
export function VoiceMicButton({ v, className = '' }) {
  if (!v.available) return null;
  const listening = v.status === 'listening';
  const on = v.live;
  const tip = on ? 'Mic is on: tap to turn it off' : 'Tap to talk, in any language (the mic stays on until you tap again)';
  return (
    <button type="button" className={`wgv-mic${on ? ' on' : ''}${listening ? ' rec' : ''} ${className}`} onClick={v.mic}
      disabled={!on && v.status === 'thinking'} style={{ '--lv': listening ? v.level : 0 }} title={tip} aria-label={tip} aria-pressed={on}>
      {on ? <Square size={14} fill="currentColor" /> : <Mic size={17} />}
      <span className="wgv-mic-l">{on ? 'Stop' : 'Speak'}</span>
      <span className="wg-tip" aria-hidden="true">{on ? 'Mic is on: tap to stop' : 'Tap and speak in your language'}</span>
    </button>
  );
}

/** The assistant's last exchange, shown inside the smart search box (and on the hotel page). */
export function VoiceLine({ v, compact = false }) {
  if (v.live) return null; // during a call the call screen shows everything
  const busy = v.status === 'thinking';
  const listening = v.status === 'listening';
  if (!v.used && !busy && !listening && !v.err) return null;
  const tools = v.used || busy || listening || v.live; // "Voice on/off" only once the voice is in use
  return (
    <div className={`wgv-line${compact ? ' compact' : ''}`}>
      <div className="wgv-msgs">
        {listening && <div className="wgv-st rec"><i /> Listening… speak now, in any language</div>}
        {v.live && !listening && !busy && v.status !== 'speaking' && !v.lastAi && <div className="wgv-st rec"><i /> Mic is on</div>}
        {!listening && v.lastMe && <div className="wgv-me"><Mic size={13} /> <span>{v.lastMe.text}</span></div>}
        {busy && <div className="wgv-st"><Loader2 size={13} className="la-spin" /> Thinking…</div>}
        {!busy && !listening && v.lastAi && (
          <div className={`wgv-ai${v.lastAi.role === 'note' ? ' note' : ''}`}><Sparkles size={13} /> <span className={v.lastAi.role === 'ai' ? 'notranslate' : undefined}>{v.lastAi.text}</span></div>
        )}
        {v.err && <div className="wgv-err">{v.err}</div>}
      </div>
      {tools && <div className="wgv-tools">
        {v.live && <span className="wgv-live" title="The mic stays on. Tap the mic button to turn it off."><i /> Mic on</span>}
        <button type="button" className={`wgv-sp${v.speakOn ? ' on' : ''}`} onClick={v.toggleSpeak} aria-pressed={v.speakOn}
          title={v.speakOn ? 'Voice replies are on: tap to turn off' : 'Voice replies are off: tap to turn on'}>
          {v.speakOn ? <Volume2 size={14} /> : <VolumeX size={14} />} Voice {v.speakOn ? 'on' : 'off'}
        </button>
        {!compact && v.used && <button type="button" className="wgv-clr" onClick={v.reset} aria-label="Clear the assistant"><X size={14} /></button>}
      </div>}
    </div>
  );
}

/**
 * The "voice call" mini screen, shown while the mic is on (like a phone audio call): small avatar with rings that
 * follow the voice, name, status + call timer, the last caption, and Speaker / Mute / End buttons.
 * Rendered into <body> (the results list animates, which would pin a fixed box to the list instead of the screen).
 * It can be shrunk to an "On call" pill.
 */
export function VoiceCall({ v }) {
  const [small, setSmall] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!v.live) { setSmall(false); return undefined; }
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [v.live]);
  if (!v.live || typeof document === 'undefined') return null;
  const secs = Math.max(0, Math.floor((now - (v.callStart || now)) / 1000));
  const time = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
  const state = v.muted ? 'muted' : v.status;
  const label = { muted: 'Muted', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' }[state] || 'Connected';
  const caption = v.err || (v.lastAi && v.lastAi.text) || (v.lastMe && `“${v.lastMe.text}”`) || 'Speak in any language, e.g. “best 5 star hotels near the beach”';

  const ui = small ? (
    <button type="button" className={`wgvc-pill ${state}`} onClick={() => setSmall(false)} aria-label="Open the voice call">
      <i /> On call · {time} <span>{label}</span>
    </button>
  ) : (
    <div className={`wgvc ${state}`} role="region" aria-label="Voice call with the WOW GOA assistant">
      <div className="wgvc-head">
        <div className="wgvc-av" style={{ '--lv': state === 'listening' ? v.level : 0 }}>
          <span className="wgvc-r r1" /><span className="wgvc-r r2" />
          <div className="wgvc-face"><Sparkles size={20} /></div>
        </div>
        <div className="wgvc-who">
          <b>WOW GOA Assistant</b>
          <span className="wgvc-st">{label} · <em>{time}</em></span>
        </div>
        <button type="button" className="wgvc-min" onClick={() => setSmall(true)} aria-label="Make the call small" title="Minimise"><ChevronDown size={16} /></button>
      </div>
      <p className={`wgvc-cap${v.err ? ' err' : ''}${!v.lastAi && !v.lastMe && !v.err ? ' hint' : ''}${!v.err && v.lastAi && v.lastAi.role === 'ai' ? ' notranslate' : ''}`} aria-live="polite">{caption}</p>
      <div className="wgvc-btns">
        <button type="button" className={`wgvc-b${v.speakOn ? ' on' : ''}`} onClick={v.toggleSpeak} aria-pressed={v.speakOn}
          title={v.speakOn ? 'Speaker on' : 'Speaker off'} aria-label={v.speakOn ? 'Speaker on: tap to mute the assistant' : 'Speaker off: tap to hear the assistant'}>
          {v.speakOn ? <Volume2 size={17} /> : <VolumeX size={17} />}
        </button>
        <button type="button" className={`wgvc-b${v.muted ? ' on' : ''}`} onClick={v.toggleMute} aria-pressed={v.muted}
          title={v.muted ? 'Unmute' : 'Mute'} aria-label={v.muted ? 'Microphone muted: tap to talk again' : 'Mute the microphone'}>
          {v.muted ? <MicOff size={17} /> : <Mic size={17} />}
        </button>
        <button type="button" className="wgvc-b end" onClick={v.end} title="End call" aria-label="End the voice call">
          <PhoneOff size={17} />
        </button>
      </div>
    </div>
  );
  return createPortal(ui, document.body);
}
