import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Hand, Maximize2, Mic, MicOff, Minimize2, PhoneOff, Video, Volume2, VolumeX } from 'lucide-react';
import * as api from '../../services/api';
import { jennyMode, useVoiceAssistant } from '../liteapi/hotel/VoiceAssistant';
import { sendVoiceCmd, voiceCtx } from '../liteapi/hotel/voiceBus';
import { hotelResultsQuery } from '../liteapi/hotel/hotelQuery';
import { getSiteLanguage } from '../../utils/siteLanguage';
import './jenny.css';

/**
 * Jenny, the WOW GOA video guide (hotels first).
 * Opens FULL SCREEN and greets. As soon as she opens a page (hotels, a hotel, its rooms, booking) the screen
 * splits: the website on the LEFT, Jenny on the RIGHT (phones: Jenny in a small window over the site).
 * Her brain is the hotel voice assistant (live Nuitee data), so nothing is trained by hand. She replies in the
 * language the customer speaks, in a human-like voice: English = Groq "Orpheus" voice from our server (needs its
 * terms accepted once in the Groq account), Hindi and other languages = the best woman's voice in the visitor's
 * browser. No recorded audio. While she talks her face video moves (the clips play without their own sound).
 * LIVE LIP-SYNC (test): when the server has a Simli key, the face is Simli's live avatar. Her voice audio is sent
 * to Simli, which plays the voice and moves the lips to match every word (English: server voice). Without a key, or
 * if Simli fails, Jenny's own face video is used as before.
 * She never presses Pay.
 */

const IDLE = '/jenny/idle.mp4';
const POSTER = '/jenny/jenny.jpg';
const PAGE_ACTIONS = ['search', 'open', 'photos', 'rooms', 'room_info', 'book', 'guest', 'back', 'confirm_ask', 'confirm', 'service', 'flight'];
const GREET = {
  en: "Hello, and welcome to WOW GOA! I'm Jenny, your holiday guide. How can I help you today?",
  hi: 'नमस्ते, WOW GOA में आपका स्वागत है! मैं जेनी हूँ, आपकी हॉलिडे गाइड। बताइए, मैं आपकी क्या मदद करूँ?',
};
const FEMALE = /(female|heera|neerja|swara|kalpana|veena|aditi|priya|sonia|libby|jenny|samantha|victoria|karen|serena|zira|fiona|ava|aria|natasha|hindi|हिन्दी)/i;
const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };

/** Where the site is: hotels list shown (with results)? */
const hotelsShown = () => Boolean(window.location.pathname.toLowerCase().startsWith('/hotels') && voiceCtx().list);

/** The best browser voice for a language: a natural ("Online", "Natural", Google) woman's voice when there is one. */
function pickVoice(lang) {
  const ss = window.speechSynthesis;
  const all = (ss && ss.getVoices()) || [];
  const base = (lang || 'en').toLowerCase().split('-')[0];
  const fb = { kok: 'hi', mr: 'hi', ne: 'hi', sa: 'hi', mai: 'hi', bho: 'hi' }[base];
  const score = (v) => (FEMALE.test(v.name) ? 4 : 0) + (/natural|online|neural/i.test(v.name) ? 3 : 0)
    + (/google/i.test(v.name) ? 2 : 0) + (/-in$/i.test(String(v.lang).replace('_', '-')) ? 1 : 0);
  for (const b of [base, fb].filter(Boolean)) {
    const of = all.filter((v) => String(v.lang || '').toLowerCase().replace('_', '-').split('-')[0] === b);
    if (of.length) return of.sort((x, y) => score(y) - score(x))[0];
  }
  return null;
}

/** WAV (any rate) -> raw PCM16, 16 kHz, mono, as Simli needs it. */
let decodeCtx = null;
async function toPcm16k(blob) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!decodeCtx) decodeCtx = new AC();
  const decoded = await decodeCtx.decodeAudioData(await blob.arrayBuffer());
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  const f = out.getChannelData(0);
  const pcm = new Int16Array(f.length);
  for (let i = 0; i < f.length; i += 1) pcm[i] = Math.max(-1, Math.min(1, f[i])) * 0x7fff;
  return { bytes: new Uint8Array(pcm.buffer), secs: out.duration };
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

export default function JennyCall() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('full'); // full | side
  const [talkingNow, setTalkingNow] = useState(false);
  const [clipsReady, setClipsReady] = useState(false);
  const pool = useRef([]);          // Jenny's face clips, played WITHOUT sound while she talks
  const talkVid = useRef(null);
  const idleVid = useRef(null);
  const audio = useRef(null);
  const token = useRef(0);
  const busy = useRef(false);
  const serverVoice = useRef(true); // English human voice works on this server (else the browser voice)
  const simli = useRef(null);       // the live lip-sync client while it runs
  const simliVid = useRef(null);
  const simliAud = useRef(null);
  const [simliOn, setSimliOn] = useState(false);
  const [simliWait, setSimliWait] = useState(false);

  // ---------- Jenny's face clips (only the moving face is used, never their sound) ----------
  const loadClips = () => {
    if (clipsReady) return;
    if (!audio.current) audio.current = new Audio();
    Promise.all(['en', 'hi'].map((lg) => api.jennyManifest(lg).catch(() => null))).then((all) => {
      const urls = [];
      all.forEach((r) => { if (r && r.success) (r.lines || []).forEach((l) => { const u = api.jennyClipUrl(l.clip); if (u) urls.push(u); }); });
      pool.current = urls;
      setClipsReady(true);
    });
  };

  // ---------- how Jenny speaks ----------
  const faceOn = () => {
    const v = talkVid.current;
    if (!v || !pool.current.length) { setTalkingNow(true); return; }
    if (!v.paused && v.src) { setTalkingNow(true); return; }
    v.muted = true;
    v.loop = true;
    v.src = pool.current[Math.floor(Math.random() * pool.current.length)];
    v.currentTime = 0.4;
    v.play().then(() => setTalkingNow(true)).catch(() => setTalkingNow(true));
  };
  const faceOff = () => {
    setTalkingNow(false);
    const v = talkVid.current;
    if (v) { try { v.pause(); } catch (e) { /* ignore */ } }
  };
  const stopTalking = () => {
    token.current += 1;
    busy.current = false;
    try { if (simli.current) simli.current.ClearBuffer(); } catch (e) { /* ignore */ }
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    const a = audio.current;
    if (a) { try { a.pause(); a.onended = null; a.onerror = null; } catch (e) { /* ignore */ } }
    faceOff();
  };

  /** Browser voice (Hindi, other languages, or English when the server voice is not available). */
  const browserSay = (text, lang, my, done) => {
    const ss = window.speechSynthesis;
    const voice = pickVoice(lang);
    if (!ss || (!voice && (ss.getVoices() || []).length)) {
      faceOff();
      setTimeout(done, Math.min(8000, 1500 + String(text).length * 55)); // no voice for this language: words on screen only
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = lang === 'en' ? 'en-IN' : lang;
    u.rate = 1;
    u.pitch = 1.08;
    u.onstart = () => { if (token.current === my) faceOn(); };
    u.onend = done;
    u.onerror = done;
    ss.speak(u);
  };

  const speaker = (text, onEnd, lang) => {
    stopTalking();
    const my = token.current;
    busy.current = true;
    const done = () => {
      if (token.current !== my) return;
      busy.current = false;
      faceOff();
      if (onEnd) onEnd();
    };
    if (lang !== 'en' || !serverVoice.current) { browserSay(text, lang, my, done); return; }
    if (simli.current) { simliSay(text, my, done); return; }
    // English: human voice from the server, sentence by sentence (the next one is fetched while one plays)
    const list = sentences(text);
    const fetched = list.map(() => null);
    const get = (i) => { if (i < list.length && !fetched[i]) fetched[i] = api.jennyTts(list[i]); return fetched[i]; };
    const play = (i) => {
      if (token.current !== my) return;
      if (i >= list.length) { done(); return; }
      get(i).then((blob) => {
        if (token.current !== my) return;
        if (!blob) { serverVoice.current = false; browserSay(list.slice(i).join(' '), 'en', my, done); return; }
        get(i + 1);
        const a = audio.current || (audio.current = new Audio());
        const url = URL.createObjectURL(blob);
        a.src = url;
        a.onplaying = () => { if (token.current === my) faceOn(); };
        a.onended = () => { URL.revokeObjectURL(url); play(i + 1); };
        a.onerror = () => { URL.revokeObjectURL(url); serverVoice.current = false; browserSay(list.slice(i).join(' '), 'en', my, done); };
        a.play().catch(() => { serverVoice.current = false; browserSay(list.slice(i).join(' '), 'en', my, done); });
      });
    };
    play(0);
  };

  // ---------- live lip-sync face (Simli) ----------
  /** The voice audio goes to Simli, which plays it with matching lips. Done when the last sentence has played. */
  const simliSay = (text, my, done) => {
    const c = simli.current;
    const list = sentences(text);
    const fetched = list.map(() => null);
    const get = (i) => { if (i < list.length && !fetched[i]) fetched[i] = api.jennyTts(list[i]).then((b) => (b ? toPcm16k(b) : null)).catch(() => null); return fetched[i]; };
    let endAt = Date.now();
    const send = (i) => {
      if (token.current !== my) return;
      if (i >= list.length) {
        setTimeout(() => { if (token.current === my) done(); }, Math.max(300, endAt - Date.now() + 500));
        return;
      }
      get(i).then((pcm) => {
        if (token.current !== my) return;
        if (!pcm) { browserSay(list.slice(i).join(' '), 'en', my, done); return; }
        get(i + 1);
        const CH = 6000;
        for (let k = 0; k < pcm.bytes.length; k += CH) c.sendAudioData(pcm.bytes.subarray(k, Math.min(pcm.bytes.length, k + CH)));
        endAt = Math.max(endAt, Date.now()) + pcm.secs * 1000;
        send(i + 1);
      });
    };
    send(0);
  };

  /** Starts the live face; false when it is not set up or did not start (then Jenny's own video is used). */
  const startSimli = async () => {
    setSimliWait(true);
    try {
      const r = await api.jennySimliToken();
      if (!r || !r.success || !r.session_token) return false;
      const { SimliClient, LogLevel } = await import('simli-client');
      const c = new SimliClient(r.session_token, simliVid.current, simliAud.current, null, LogLevel.ERROR);
      c.on('stop', () => { if (simli.current === c) { simli.current = null; setSimliOn(false); } });
      await Promise.race([c.start(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 20000))]);
      simli.current = c;
      setSimliOn(true);
      return true;
    } catch (e) {
      return false;
    } finally {
      setSimliWait(false);
    }
  };
  const stopSimli = () => {
    const c = simli.current;
    simli.current = null;
    setSimliOn(false);
    if (c) c.stop().catch(() => {});
  };

  // ---------- open the website page first when needed ----------
  const beforeCmd = (a) => {
    if (a.type !== 'search' || hotelsShown()) return false;
    const url = '/hotels?' + hotelResultsQuery({ area: a.area || '', checkin: inDays(7), checkout: inDays(9), adults: 2 });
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
    intro: (lang) => GREET[lang] || GREET.en,
  });

  // the brain uses Jenny's way of speaking while the call is open
  useEffect(() => {
    if (!open) return undefined;
    jennyMode.on = true;
    jennyMode.lang = getSiteLanguage() || 'en';
    jennyMode.speaker = speaker;
    jennyMode.busy = () => busy.current;
    jennyMode.stop = stopTalking;
    return () => {
      jennyMode.on = false;
      jennyMode.speaker = null; jennyMode.busy = null; jennyMode.stop = null; jennyMode.lang = '';
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // split screen: website left, Jenny right
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('wg-jenny-side', open && mode === 'side');
    root.classList.toggle('wg-jenny-full', open && mode === 'full');
    return () => root.classList.remove('wg-jenny-side', 'wg-jenny-full');
  }, [open, mode]);

  // the call ended from inside (5 minutes quiet, mic error): close Jenny
  const wasLive = useRef(false);
  useEffect(() => {
    if (v.live) wasLive.current = true;
    else if (wasLive.current && open) { wasLive.current = false; }
  }, [v.live, open]);

  const start = () => {
    loadClips();
    setMode('full');
    setOpen(true);
    // first the live face (if set up), then the mic and the greeting
    setTimeout(() => { startSimli().finally(() => v.mic()); }, 60);
  };
  const end = () => {
    v.end();
    stopTalking();
    stopSimli();
    setOpen(false);
    setMode('full');
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && mode === 'full') setMode('side'); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, mode]);

  if (typeof document === 'undefined') return null;
  const path = window.location.pathname.toLowerCase();
  if (/^\/(admin|superadmin|vendor|b2b|driver|guide-portal|sales|portal|taxi)/.test(path)) return null;

  if (!open) {
    return createPortal(
      <button type="button" className="wgj-launch" onClick={start} aria-label="Video call Jenny, your WOW GOA guide">
        <img src={POSTER} alt="" />
        <span><b>Video call Jenny</b><em>Your Goa travel guide</em></span>
        <Video size={18} />
      </button>,
      document.body,
    );
  }

  const st = v.muted ? 'Muted' : { listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' }[v.status] || 'Connected';
  const caption = v.err || (v.lastAi && v.lastAi.text) || 'Say hello to Jenny, in any language.';
  const heard = v.lastMe && v.lastMe.text;

  return createPortal(
    <div className={`wgj wgj-${mode}${talkingNow ? ' talking' : ''} st-${v.muted ? 'muted' : v.status}`} role="dialog" aria-label="Video call with Jenny">
      <div className="wgj-stage">
        <video ref={idleVid} className="wgj-v idle" src={IDLE} poster={POSTER} autoPlay muted loop playsInline />
        <video ref={talkVid} className="wgj-v talk" playsInline />
        <video ref={simliVid} className={`wgj-v live${simliOn ? ' on' : ''}`} autoPlay playsInline />
        <audio ref={simliAud} autoPlay />
        {simliWait && <div className="wgj-wait">Connecting the live face…</div>}
        <div className="wgj-top">
          <span className="wgj-live"><i /> Jenny · {st}</span>
          <button type="button" className="wgj-ic" onClick={() => setMode(mode === 'full' ? 'side' : 'full')}
            title={mode === 'full' ? 'Show the website' : 'Full screen'} aria-label={mode === 'full' ? 'Show the website next to Jenny' : 'Jenny full screen'}>
            {mode === 'full' ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
        <div className="wgj-cap">
          {heard && <p className="wgj-me">“{heard}”</p>}
          <p className={`wgj-ai${v.err ? ' err' : ''} notranslate`} aria-live="polite">{caption}</p>
        </div>
      </div>
      <div className="wgj-bar">
        <div className="wgj-lv" style={{ '--lv': v.status === 'listening' ? v.level : 0 }}><Mic size={14} /></div>
        <button type="button" className={`wgj-b${v.speakOn ? '' : ' off'}`} onClick={v.toggleSpeak} aria-pressed={!v.speakOn}
          title={v.speakOn ? 'Mute Jenny' : 'Hear Jenny'}>{v.speakOn ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
        <button type="button" className={`wgj-b${v.muted ? ' off' : ''}`} onClick={v.live ? v.toggleMute : v.mic} aria-pressed={v.muted}
          title={v.live ? (v.muted ? 'Unmute your mic' : 'Mute your mic') : 'Turn your mic on'}>{v.live && !v.muted ? <Mic size={18} /> : <MicOff size={18} />}</button>
        {v.live && !v.muted && v.status === 'speaking' && (
          <button type="button" className="wgj-b talk" onClick={v.interrupt} title="Stop Jenny and ask your question" aria-label="Stop Jenny and let me speak">
            <Hand size={16} /><span>Let me speak</span>
          </button>
        )}
        <button type="button" className="wgj-b end" onClick={end} title="End the call" aria-label="End the video call"><PhoneOff size={18} /></button>
        {mode === 'full' && <button type="button" className="wgj-site" onClick={() => setMode('side')}>Show website</button>}
      </div>
    </div>,
    document.body,
  );
}
