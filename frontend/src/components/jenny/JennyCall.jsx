import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Hand, Languages, Maximize2, Mic, MicOff, PanelRightOpen, Phone, PhoneOff, SendHorizontal, Volume2, VolumeX } from 'lucide-react';
import * as api from '../../services/api';
import { jennyMode, useVoiceAssistant } from '../liteapi/hotel/VoiceAssistant';
import { sendVoiceCmd, voiceCtx } from '../liteapi/hotel/voiceBus';
import { hotelResultsQuery } from '../liteapi/hotel/hotelQuery';
import { getSiteLanguage } from '../../utils/siteLanguage';
import { pickWomanVoice, voiceReads } from '../../utils/womanVoice';
import './jenny.css';

/**
 * Jenny, the WOW GOA voice guide (hotels + flights; other services are added one by one).
 * A voice call with her photo (no video). It opens FULL SCREEN and greets. As soon as she opens a page (hotels,
 * flights, a hotel, fares, booking) the screen splits: the website on the LEFT (it shrinks, nothing is hidden),
 * Jenny's panel on the RIGHT with her photo and everything said so far (screens under 1200 px: a small floating
 * window). While she reads the results, each hotel, flight, fare or form field is lit up on the page.
 * Her brain is the hotel voice assistant (live Nuitee data), so every price comes from the real data.
 * She replies in the language the customer speaks, always in a woman's voice: English = Groq "Orpheus" voice from
 * our server (browser voice when it is not available), Hindi and other languages = the best woman's voice in the
 * visitor's browser (none -> words on screen only, never a man's voice).
 * The mic stays on: when the customer talks over her, she stops and listens, with no button.
 * She never presses Pay.
 */

const PHOTO = '/jenny/jenny.jpg';
const AVATAR = '/jenny/avatar.jpg'; // her face only, for the round pictures
const TRY = ['Hotels in Baga with a pool','Flights from Goa to Mumbai on 10 January', 'मुझे सस्ते होटल दिखाओ'];
const PAGE_ACTIONS = ['search', 'open', 'photos', 'rooms', 'room_info', 'book', 'guest', 'back', 'confirm_ask', 'confirm', 'service', 'flight', 'dates',
  'car', 'car_form', 'car_ask', 'car_continue'];
const GREET = {
  en: "Hello, and welcome to WOW GOA! I'm Jenny, your holiday guide. How can I help you today?",
  hi: 'नमस्ते, WOW GOA में आपका स्वागत है! मैं जेनी हूँ, आपकी हॉलिडे गाइड। बताइए, मैं आपकी क्या मदद करूँ?',
};
const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };

/** Where the site is: hotels list shown (with results)? */
const hotelsShown = () => Boolean(window.location.pathname.toLowerCase().startsWith('/hotels') && voiceCtx().list);

/** The browser loads its voices a moment after the page opens: wait for them (at most 1.5 s). */
function voicesReady() {
  const ss = window.speechSynthesis;
  if (!ss || (ss.getVoices() || []).length) return Promise.resolve();
  return new Promise((ok) => {
    const t = setTimeout(ok, 1500);
    ss.addEventListener('voiceschanged', () => { clearTimeout(t); ok(); }, { once: true });
  });
}

/** Sentences of at most ~300 letters (the server voice takes one sentence at a time). */
function sentences(text) {
  const parts = String(text || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?।])\s+/);
  const out = [];
  parts.forEach((p) => {
    if (!p) return;
    if (out.length && (out[out.length - 1] + ' ' + p).length < 160) out[out.length - 1] += ' ' + p;
    else out.push(p.slice(0, 380));
  });
  return out;
}

/**
 * The language a reply is written in, by its letters, when it is not English letters: Hindi letters -> 'hi', Tamil -> 'ta'...
 * An English voice reads nothing of Hindi letters, so a Hindi reply must never go to one, whatever the reply was tagged.
 */
const SCRIPTS = [[/[\u0900-\u097F]/, 'hi'], [/[\u0980-\u09FF]/, 'bn'], [/[\u0A00-\u0A7F]/, 'pa'], [/[\u0A80-\u0AFF]/, 'gu'],
  [/[\u0B00-\u0B7F]/, 'or'], [/[\u0B80-\u0BFF]/, 'ta'], [/[\u0C00-\u0C7F]/, 'te'], [/[\u0C80-\u0CFF]/, 'kn'], [/[\u0D00-\u0D7F]/, 'ml'],
  [/[\u0600-\u06FF]/, 'ar'], [/[\u0400-\u04FF]/, 'ru']];
function scriptLang(text) {
  const s = String(text || '');
  const hit = SCRIPTS.find(([re]) => re.test(s));
  return hit ? hit[1] : '';
}
/** The language to speak in: the reply's tag, unless an "English" reply is really written in other letters. */
const speakLang = (text, lang) => (!lang || lang === 'en' ? (scriptLang(text) || 'en') : lang);

// Her voice is really coming out of the speakers now (the "customer talks over her" check needs to know).
const soundOn = () => { if (!jennyMode.audible) { jennyMode.audible = true; jennyMode.audibleAt = Date.now(); } };
const soundOff = () => { jennyMode.audible = false; };

export default function JennyCall() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('full'); // full | side
  const [talkingNow, setTalkingNow] = useState(false);
  const [typed, setTyped] = useState(''); // the typing box (the customer cannot talk now)
  const callAt = useRef(Date.now());
  const [now, setNow] = useState(() => Date.now());
  const logRef = useRef(null);
  const audio = useRef(null);
  const token = useRef(0);
  const busy = useRef(false);
  const serverVoice = useRef(true); // English human voice works on this server (else the browser voice)
  const callVoice = useRef(null); // { name, lang } of the browser voice she speaks with in this call: it never changes

  // ---------- how Jenny speaks ----------
  // Her English voice, sentence by sentence; the next sentence of a tour is fetched while one plays (no gap)
  const ttsMem = useRef(new Map());
  const getTts = (s) => {
    const m = ttsMem.current;
    if (m.has(s)) return m.get(s);
    const p = api.jennyTts(s).catch(() => null);
    m.set(s, p);
    p.then((b) => { if (!b) m.delete(s); }); // failed: asked again next time
    if (m.size > 16) m.delete(m.keys().next().value);
    return p;
  };
  const stopTalking = () => {
    token.current += 1;
    busy.current = false;
    soundOff();
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    const a = audio.current;
    if (a) { try { a.pause(); a.onended = null; a.onerror = null; a.onplaying = null; } catch (e) { /* ignore */ } }
    setTalkingNow(false);
  };

  /** Browser voice (Hindi, other languages, or English when the server voice is not available): a woman's only. */
  const browserSay = (text, lang, my, done, waited = false) => {
    const ss = window.speechSynthesis;
    if (ss && !waited && !(ss.getVoices() || []).length) {
      voicesReady().then(() => { if (token.current === my) browserSay(text, lang, my, done, true); });
      return;
    }
    const voices = ss ? (ss.getVoices() || []) : [];
    // her voice for the whole call: the one she already used, when it can read this language (a Hindi voice reads English too)
    const kept = callVoice.current;
    let voice = kept && voiceReads(kept, lang) ? (voices.find((x) => x.name === kept.name) || null) : null;
    if (!voice && ss) voice = pickWomanVoice(voices, lang);
    const list = sentences(text);
    // no woman's voice for this language in this browser (or it does not work): words on screen only, never a man's voice
    const wordsOnly = (from) => {
      if (token.current !== my) return;
      soundOff();
      setTalkingNow(false);
      setTimeout(done, Math.min(8000, 1500 + list.slice(from).join(' ').length * 55));
    };
    if (!voice) { wordsOnly(0); return; }
    callVoice.current = { name: voice.name, lang: voice.lang };
    let retried = false;
    // one sentence at a time: Chrome's online voices stop, or never start, on a long text
    const next = (i) => {
      if (token.current !== my) return;
      if (i >= list.length) { soundOff(); done(); return; }
      const u = new SpeechSynthesisUtterance(list[i]);
      let started = false;
      let gone = false; // this utterance was given up (a new one took over): its late events mean nothing
      // the voice did not start (an online voice that is slow or down): the SAME voice once more, then words only.
      // Never another voice: her voice must stay the same for the whole call.
      const failed = () => {
        if (gone || token.current !== my) return;
        gone = true;
        clearTimeout(dog);
        try { ss.cancel(); } catch (e) { /* ignore */ }
        if (!retried) { retried = true; setTimeout(() => next(i), 300); } else wordsOnly(i);
      };
      const dog = setTimeout(() => { if (!started) failed(); }, 7000);
      u.voice = voice; u.lang = voice.lang;
      u.rate = 1;
      u.pitch = 1.08;
      u.onstart = () => { started = true; clearTimeout(dog); if (!gone && token.current === my) { soundOn(); setTalkingNow(true); } };
      u.onend = () => { clearTimeout(dog); if (!gone && token.current === my) { gone = true; next(i + 1); } };
      u.onerror = (e) => {
        if (gone || token.current !== my || (e && (e.error === 'interrupted' || e.error === 'canceled'))) return; // she was stopped
        if (!started) { failed(); return; }
        clearTimeout(dog); gone = true; next(i + 1);
      };
      window.__wgJennyUtter = u; // held on purpose: Chrome may never call onend for an utterance nobody holds
      try { ss.resume(); } catch (e) { /* ignore */ } // Chrome can be left paused (a tab in the background): it would say nothing
      ss.speak(u);
    };
    // a moment after stopping her last words: Chrome can drop a voice started in the same instant as a stop
    setTimeout(() => next(0), 60);
  };

  const speaker = (text, onEnd, tagged) => {
    const lang = speakLang(text, tagged);
    stopTalking();
    const my = token.current;
    busy.current = true;
    const done = () => {
      if (token.current !== my) return;
      busy.current = false;
      soundOff();
      setTalkingNow(false);
      if (onEnd) onEnd();
    };
    // a browser voice has spoken in this call (Hindi...): it says everything now, English too, so her voice never changes
    if (lang !== 'en' || !serverVoice.current || callVoice.current) { browserSay(text, lang, my, done); return; }
    // English: human voice from the server, sentence by sentence (the next one is fetched while one plays)
    const list = sentences(text);
    const fetched = list.map(() => null);
    const get = (i) => { if (i < list.length && !fetched[i]) fetched[i] = getTts(list[i]); return fetched[i]; };
    const toBrowser = (i) => { soundOff(); serverVoice.current = false; browserSay(list.slice(i).join(' '), 'en', my, done); };
    const play = (i) => {
      if (token.current !== my) return;
      if (i >= list.length) { done(); return; }
      get(i).then((blob) => {
        if (token.current !== my) return;
        if (!blob) { toBrowser(i); return; }
        get(i + 1);
        const a = audio.current || (audio.current = new Audio());
        const url = URL.createObjectURL(blob);
        a.src = url;
        a.onplaying = () => { if (token.current === my) { soundOn(); setTalkingNow(true); } };
        a.onended = () => { URL.revokeObjectURL(url); soundOff(); play(i + 1); };
        a.onerror = () => { URL.revokeObjectURL(url); toBrowser(i); };
        a.play().catch(() => toBrowser(i));
      });
    };
    play(0);
  };

  // ---------- open the website page first when needed ----------
  const beforeCmd = (a) => {
    if (!['search', 'dates'].includes(a.type) || hotelsShown()) return false;
    // the dates / guests the customer said (checked on the server), else a week from now for 2 nights, 2 adults
    const dated = Boolean(a.checkin && a.checkout);
    const url = '/hotels?' + hotelResultsQuery({
      area: a.area || '', checkin: dated ? a.checkin : inDays(7), checkout: dated ? a.checkout : inDays(9),
      adults: a.adults || 2, rooms: a.rooms || 1,
    });
    try {
      window.history.pushState({ wgResults: true }, '', url);
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    } catch (e) { /* ignore */ }
    let sent = false;
    const send = () => {
      if (sent) return;
      sent = true;
      window.removeEventListener('wowgoa:voice-ctx', onCtx);
      clearTimeout(t);
      setTimeout(() => sendVoiceCmd(a), 250);
    };
    const onCtx = (e) => {
      const l = voiceCtx().list;
      if (e.detail && e.detail.key === 'list' && l && l.count > 0) send();
    };
    window.addEventListener('wowgoa:voice-ctx', onCtx);
    const t = setTimeout(send, 9000);
    return true;
  };

  const v = useVoiceAssistant(true, {
    jenny: true,
    beforeCmd,
    onTurn: (a) => { if (PAGE_ACTIONS.includes(a.type)) setMode('side'); },
    onHangUp: () => end(), // the customer said bye: her goodbye is done, the call ends
    intro: (lang) => GREET[lang] || GREET.en,
  });

  // the brain uses Jenny's way of speaking while the call is open
  useEffect(() => {
    if (!open) return undefined;
    jennyMode.on = true;
    jennyMode.lang = getSiteLanguage() || 'en';
    callVoice.current = null; // a new call: her voice is chosen again
    jennyMode.speaker = speaker;
    jennyMode.busy = () => busy.current;
    jennyMode.stop = stopTalking;
    // the next line of a tour: its English voice is fetched while the current line plays
    jennyMode.prefetch = (text, lang) => { if (speakLang(text, lang) === 'en' && serverVoice.current && !callVoice.current) sentences(text).slice(0, 2).forEach(getTts); };
    return () => {
      jennyMode.on = false;
      jennyMode.speaker = null; jennyMode.busy = null; jennyMode.stop = null; jennyMode.prefetch = null; jennyMode.lang = '';
      callVoice.current = null;
      soundOff();
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // split screen: website left, Jenny right
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('wg-jenny-side', open && mode === 'side');
    root.classList.toggle('wg-jenny-full', open && mode === 'full');
    return () => root.classList.remove('wg-jenny-side', 'wg-jenny-full');
  }, [open, mode]);

  // her photo starts downloading as soon as the visitor points at the button
  const warmed = useRef(false);
  const warm = () => {
    if (warmed.current) return;
    warmed.current = true;
    try { const im = new Image(); im.src = PHOTO; } catch (e) { /* ignore */ }
  };
  const start = () => {
    warm();
    if (!audio.current) audio.current = new Audio(); // made on the click, so the browser lets it play
    callAt.current = Date.now();
    setNow(Date.now());
    v.reset(); // a new call starts with a clean conversation
    setTyped('');
    setMode('full');
    setOpen(true);
    setTimeout(() => v.mic(), 60); // the mic, then her greeting
  };
  const end = () => {
    v.end();
    stopTalking();
    setOpen(false);
    setMode('full');
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && mode === 'full') setMode('side'); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, mode]);

  // call timer
  useEffect(() => {
    if (!open) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open]);

  // the conversation panel always shows the newest line
  const msgCount = (v.msgs || []).length;
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgCount, v.status, v.err, mode, open]);

  if (typeof document === 'undefined') return null;
  const path = window.location.pathname.toLowerCase();
  if (/^\/(admin|superadmin|vendor|b2b|driver|guide-portal|sales|portal|taxi)/.test(path)) return null;

  if (!open) {
    return createPortal(
      <button type="button" className="wgj-launch" onClick={start} onPointerEnter={warm} onTouchStart={warm} onFocus={warm}
        aria-label="Talk to Jenny, your WOW GOA guide">
        <span className="wgj-launch-av"><img src={AVATAR} alt="" /></span>
        <span className="wgj-launch-t"><b>Talk to Jenny</b><em>Hotels &amp; flights · any language</em></span>
        <span className="wgj-launch-ic"><Phone size={16} /></span>
      </button>,
      document.body,
    );
  }

  const side = mode === 'side';
  const connecting = !v.live && !v.err && !v.used; // waiting for the mic to be allowed
  const stKey = connecting ? 'connecting'
    : (['thinking', 'speaking'].includes(v.status) ? v.status
      : (v.muted || !v.live) ? 'muted' : v.typing ? 'typing' : (v.status === 'listening' ? 'listening' : 'idle'));
  const stLabel = { connecting: 'Connecting…', muted: 'Mic off', typing: 'Mic paused while you type', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…', idle: 'Connected' }[stKey];
  const letMeSpeak = v.live && !v.muted && v.status === 'speaking';
  const caption = v.err || (v.lastAi && v.lastAi.text) || 'Say hello to Jenny, in any language.';
  const heard = v.lastMe && v.lastMe.text;
  const secs = Math.max(0, Math.floor((now - callAt.current) / 1000));
  const time = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
  const log = (v.msgs || []).slice(-24);
  const level = stKey === 'listening' ? Math.min(1, v.level || 0) : 0;
  const talkBtn = (
    <button type="button" className="wgj-b talk" onClick={(e) => { e.stopPropagation(); v.interrupt(); }}
      title="Stop Jenny and ask your question (or just start talking)" aria-label="Stop Jenny and let me speak">
      <Hand size={17} /><span>Let me speak</span>
    </button>
  );

  return createPortal(
    <div className={`wgj wgj-${mode} st-${stKey}${talkingNow ? ' talking' : ''}`} role="dialog" aria-label="Voice call with Jenny" style={{ '--lv': level }}>
      <div className="wgj-head">
        <div className="wgj-who">
          <span className="wgj-av"><img src={AVATAR} alt="" /></span>
          <span className="wgj-name"><b>Jenny</b><em>WOW GOA travel guide</em></span>
        </div>
        <div className="wgj-head-r">
          <span className="wgj-time" title="Call time"><i />{time}</span>
          {side
            ? <button type="button" className="wgj-ic" onClick={() => setMode('full')} title="Full screen" aria-label="Jenny full screen"><Maximize2 size={16} /></button>
            : <button type="button" className="wgj-site" onClick={() => setMode('side')} title="Show the website next to Jenny"><PanelRightOpen size={17} /><span>Show website</span></button>}
        </div>
      </div>

      <div className="wgj-main">
        <div className="wgj-glow" aria-hidden="true" />
        <div className="wgj-tile" onClick={side ? () => setMode('full') : undefined} title={side ? 'Full screen' : undefined}>
          <img className="wgj-photo" src={PHOTO} alt="Jenny, your WOW GOA travel guide" draggable="false" />
          <span className="wgj-badge"><i className="wgj-ind" aria-hidden="true"><b /><b /><b /><b /></i>{stLabel}</span>
          {side && letMeSpeak && <div className="wgj-tile-talk">{talkBtn}</div>}
          {!side && (
            <div className="wgj-cap">
              {heard && <p className="wgj-me"><span>You</span>{heard}</p>}
              <p className={`wgj-ai${v.err ? ' err' : ''} notranslate`} aria-live="polite">{caption}</p>
            </div>
          )}
        </div>
        {side && (
          <div className="wgj-log notranslate" ref={logRef} aria-live="polite">
            {log.map((m, i) => <p key={`${i}-${m.role}`} className={`wgj-msg ${m.role === 'me' ? 'me' : m.role === 'note' ? 'note' : 'ai'}`}>{m.text}</p>)}
            {v.status === 'thinking' && <p className="wgj-msg ai typing" aria-label="Jenny is thinking"><i /><i /><i /></p>}
            {v.err && <p className="wgj-msg note err">{v.err}</p>}
            {!v.err && !log.some((m) => m.role === 'me') && (
              <div className="wgj-try">
                <b>Say hello to Jenny</b>
                <span>She answers in your language. Try saying:</span>
                {TRY.map((t) => <em key={t}>“{t}”</em>)}
              </div>
            )}
          </div>
        )}
      </div>

      <form className="wgj-type" autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (v.askText(typed)) { setTyped(''); v.holdMic(false); } }}>
        {/* while typing the mic pauses (key clicks are never sent as a question); no browser autofill over the chat */}
        <input type="text" name="wgj-chat-msg" autoComplete="off" autoCorrect="off" aria-autocomplete="none" spellCheck={false} data-lpignore="true" data-form-type="other"
          value={typed} onChange={(e) => { setTyped(e.target.value); v.holdMic(e.target.value.length > 0); }}
          onFocus={(e) => { if (e.target.value) v.holdMic(true); }} onBlur={(e) => { if (!e.target.value.trim()) v.holdMic(false); }}
          maxLength={300} enterKeyHint="send"
          placeholder="Can't talk? Type your question here…" aria-label="Type your question for Jenny" />
        <button type="submit" disabled={typed.trim().length < 2 || v.status === 'thinking'} title="Send" aria-label="Send your question">
          <SendHorizontal size={17} />
        </button>
      </form>

      <div className="wgj-dock">
        <div className="wgj-dock-l"><span className="wgj-hint"><Languages size={16} /> Any language. Talk any time to stop her.</span></div>
        <div className="wgj-ctl">
          <button type="button" className={`wgj-b mic${v.live && !v.muted ? '' : ' off'}`} onClick={v.live ? v.toggleMute : v.mic} aria-pressed={v.muted}
            title={v.live ? (v.muted ? 'Unmute your mic' : 'Mute your mic') : 'Turn your mic on'}>
            {v.live && !v.muted ? <Mic size={20} /> : <MicOff size={20} />}
          </button>
          <button type="button" className={`wgj-b spk${v.speakOn ? '' : ' off'}`} onClick={v.toggleSpeak} aria-pressed={!v.speakOn}
            title={v.speakOn ? 'Mute Jenny' : 'Hear Jenny'}>{v.speakOn ? <Volume2 size={20} /> : <VolumeX size={20} />}</button>
          <button type="button" className="wgj-b end" onClick={end} title="End the call" aria-label="End the call"><PhoneOff size={20} /><span>End</span></button>
        </div>
        <div className="wgj-dock-r">{!side && letMeSpeak && talkBtn}</div>
      </div>
    </div>,
    document.body,
  );
}
