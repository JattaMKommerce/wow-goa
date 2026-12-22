import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Sparkles, Square, Volume2, VolumeX, X } from 'lucide-react';
import * as api from '../../../services/api';
import { canRecord, sendVoiceCmd, voiceCtx } from './voiceBus';

const SPEAK_KEY = 'wg_voice_speak';
const VOICE_LANG = 'en-IN';  // the assistant always answers in English (customers may speak any language)
const MAX_MS = 30000;        // a question is at most 30 seconds
const QUIET_MS = 1500;       // stop by itself after 1.5 s of quiet once the customer has spoken
const NO_SPEECH_MS = 8000;   // nothing said for 8 s: stop

/** What the page shows now, small enough for the AI (sent with every question). */
function pageContext() {
  const c = voiceCtx();
  const page = c.review ? 'booking' : c.hotel ? 'hotel' : 'list';
  const list = (c.list && c.list.stays) || [];
  return {
    page,
    list_count: c.list ? c.list.count : 0,
    list: page === 'list' ? list : list.slice(0, 5).map((h) => ({ n: h.n, name: h.name })),
    hotel: c.hotel || null,
    booking: c.review || null,
  };
}

/** Speaks English text with the browser's own voice. */
function speakOut(text, onEnd) {
  const ss = window.speechSynthesis;
  if (!ss || !text) { onEnd(); return; }
  // No cancel here: a results summary waits for the line before it to finish (a new question stops both).
  const u = new SpeechSynthesisUtterance(text);
  u.lang = VOICE_LANG;
  const voices = ss.getVoices() || [];
  const v = voices.find((x) => x.lang === VOICE_LANG) || voices.find((x) => (x.lang || '').toLowerCase().startsWith('en'));
  if (v) u.voice = v;
  u.onend = onEnd;
  u.onerror = onEnd;
  ss.speak(u);
}

/**
 * WOW GOA voice assistant (lives in the hotels section, so it keeps going from the list to a hotel and its
 * booking page). The customer taps the mic and speaks in any language; the AI answers in English (spoken,
 * unless voice is switched off) and moves the page: finds stays, opens one, reads its rooms, starts the
 * booking and fills the guest form. It never pays: the customer presses Pay.
 */
export function useVoiceAssistant(ready = true) {
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const [msgs, setMsgs] = useState([]); // { role: 'me' | 'ai' | 'note', text }
  const [status, setStatus] = useState('idle'); // idle | listening | thinking | speaking
  const [level, setLevel] = useState(0);
  const [err, setErr] = useState('');
  const [speakOn, setSpeakOn] = useState(() => {
    try { return localStorage.getItem(SPEAK_KEY) !== 'off'; } catch (e) { return true; }
  });
  const speakRef = useRef(speakOn);
  speakRef.current = speakOn;
  const rec = useRef(null);       // { mr, stream, ac, timer }
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;
  const waitHotel = useRef(null); // after "open": describe the hotel once its page has loaded

  const add = (m) => setMsgs((old) => [...old.slice(-30), m]);
  const stopSpeaking = () => { try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ } };
  const say = (text) => {
    if (!text) { setStatus('idle'); return; }
    add({ role: 'ai', text });
    if (!speakRef.current || !window.speechSynthesis) { setStatus('idle'); return; }
    setStatus('speaking');
    speakOut(text, () => setStatus((s) => (s === 'speaking' ? 'idle' : s)));
  };

  // Summaries the pages ask for (results found, the hotel now open).
  const summarise = (kind, facts, turn) => {
    setStatus('thinking');
    api.liteapiVoiceSay({ kind, facts, english: (turn && turn.english) || '' }).then((res) => {
      if (res && res.success && res.reply) say(res.reply);
      else setStatus('idle');
    });
  };

  useEffect(() => {
    const onSay = (e) => { const d = e.detail || {}; summarise(d.kind, d.facts, d.turn); };
    const onNote = (e) => { if (e.detail && e.detail.text) add({ role: 'note', text: e.detail.text }); };
    const onCtx = (e) => {
      const w = waitHotel.current;
      if (!w || !e.detail || e.detail.key !== 'hotel') return;
      const h = voiceCtx().hotel;
      if (!h) return;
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
    const r = rec.current;
    rec.current = null;
    if (r) {
      clearTimeout(r.timer);
      try { if (r.mr.state !== 'inactive') { r.mr.onstop = null; r.mr.stop(); } } catch (e) { /* ignore */ }
      r.stream.getTracks().forEach((t) => t.stop());
      if (r.ac) r.ac.close().catch(() => {});
    }
    stopSpeaking();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const ask = (payload) => {
    setStatus('thinking'); setErr('');
    const history = msgsRef.current.filter((m) => m.role !== 'note').slice(-6).map((m) => ({ role: m.role === 'ai' ? 'ai' : 'customer', text: m.text }));
    api.liteapiVoice({ ...payload, ctx: pageContext(), history }).then((res) => {
      if (!res || !res.success) { setStatus('idle'); setErr((res && res.error) || 'The assistant did not answer. Please try again.'); return; }
      // What the customer said is shown in English only.
      add({ role: 'me', text: res.english || res.heard });
      const a = res.action || { type: 'none' };
      const turn = { english: res.english };
      if (a.type === 'open') waitHotel.current = turn;
      say(res.reply);
      if (a.type !== 'none') sendVoiceCmd({ ...a, ...turn });
    });
  };

  const send = (blob, mime) => {
    if (!blob || blob.size < 800) { setStatus('idle'); setErr('I did not hear anything. Tap the mic and speak.'); return; }
    const fr = new FileReader();
    fr.onload = () => ask({ audio: String(fr.result || ''), mime });
    fr.onerror = () => { setStatus('idle'); setErr('Could not read the recording.'); };
    fr.readAsDataURL(blob);
  };

  const stop = () => {
    const r = rec.current;
    if (!r) return;
    clearTimeout(r.timer);
    try { if (r.mr.state !== 'inactive') r.mr.stop(); } catch (e) { /* ignore */ }
  };

  /** Mic button: start listening, or (while listening) stop and send. */
  const mic = async () => {
    if (rec.current) { stop(); return; }
    if (status === 'thinking') return;
    stopSpeaking(); setErr('');
    // The server has no AI key yet (e.g. a test computer): say so instead of recording for nothing.
    if (!readyRef.current) { setErr('Voice search will work once the AI key is added on this server. You can type your search.'); return; }
    if (!canRecord()) { setErr('This browser cannot use the microphone. Please type your search.'); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (e) {
      setErr('Please allow the microphone to speak your search.'); return;
    }
    const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
    const mime = types.find((t) => window.MediaRecorder.isTypeSupported && window.MediaRecorder.isTypeSupported(t)) || '';
    let mr;
    try { mr = new window.MediaRecorder(stream, mime ? { mimeType: mime } : undefined); } catch (e) {
      stream.getTracks().forEach((t) => t.stop()); setErr('The microphone could not start. Please type your search.'); return;
    }
    const chunks = [];
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const r = { mr, stream, ac: null, timer: null };
    mr.onstop = () => {
      const type = mr.mimeType || mime || 'audio/webm';
      if (rec.current === r) rec.current = null;
      stream.getTracks().forEach((t) => t.stop());
      if (r.ac) r.ac.close().catch(() => {});
      setLevel(0);
      send(new Blob(chunks, { type }), type);
    };
    rec.current = r;
    mr.start(250);
    setStatus('listening');
    r.timer = setTimeout(stop, MAX_MS);
    // Loudness: moves the ring round the mic, and stops by itself after a short quiet.
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ac = new AC();
      r.ac = ac;
      const an = ac.createAnalyser();
      an.fftSize = 1024;
      ac.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const t0 = Date.now();
      let spoke = false;
      let quietFrom = t0;
      const loop = () => {
        if (rec.current !== r || mr.state !== 'recording') return;
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i += 1) { const x = (buf[i] - 128) / 128; sum += x * x; }
        const rms = Math.sqrt(sum / buf.length);
        setLevel(Math.min(1, rms * 6));
        const now = Date.now();
        if (rms > 0.035) { spoke = true; quietFrom = now; }
        if ((spoke && now - quietFrom > QUIET_MS) || (!spoke && now - t0 > NO_SPEECH_MS)) { stop(); return; }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    } catch (e) { /* no meter: the customer taps the mic again to stop */ }
  };

  const toggleSpeak = () => {
    const v = !speakOn;
    setSpeakOn(v);
    try { localStorage.setItem(SPEAK_KEY, v ? 'on' : 'off'); } catch (e) { /* ignore */ }
    if (!v) { stopSpeaking(); setStatus((s) => (s === 'speaking' ? 'idle' : s)); }
  };
  const reset = () => { stopSpeaking(); setMsgs([]); setErr(''); setStatus((s) => (s === 'speaking' ? 'idle' : s)); };

  const lastAi = [...msgs].reverse().find((m) => m.role !== 'me') || null;
  const lastMe = [...msgs].reverse().find((m) => m.role === 'me') || null;
  return { status, level, err, speakOn, toggleSpeak, mic, reset, used: msgs.length > 0, lastAi, lastMe, available: canRecord() };
}

/** Mic button with the listening ring (used in the smart search box and on the hotel page). */
export function VoiceMicButton({ v, className = '' }) {
  if (!v.available) return null;
  const listening = v.status === 'listening';
  return (
    <button type="button" className={`wgv-mic${listening ? ' rec' : ''} ${className}`} onClick={v.mic} disabled={v.status === 'thinking'}
      style={{ '--lv': v.level }} title={listening ? 'Stop and search' : 'Speak your search, in any language'}
      aria-label={listening ? 'Stop and search' : 'Speak your search'}>
      {listening ? <Square size={14} fill="currentColor" /> : <Mic size={17} />}
    </button>
  );
}

/** The assistant's last exchange, shown inside the smart search box (and on the hotel page). */
export function VoiceLine({ v, compact = false }) {
  const busy = v.status === 'thinking';
  const listening = v.status === 'listening';
  if (!v.used && !busy && !listening && !v.err) return null;
  const tools = v.used || busy || listening; // "Voice on/off" only once the voice is in use
  return (
    <div className={`wgv-line${compact ? ' compact' : ''}`}>
      <div className="wgv-msgs">
        {listening && <div className="wgv-st rec"><i /> Listening… speak now, in any language</div>}
        {!listening && v.lastMe && <div className="wgv-me"><Mic size={13} /> <span>{v.lastMe.text}</span></div>}
        {busy && <div className="wgv-st"><Loader2 size={13} className="la-spin" /> Thinking…</div>}
        {!busy && !listening && v.lastAi && (
          <div className={`wgv-ai${v.lastAi.role === 'note' ? ' note' : ''}`}><Sparkles size={13} /> <span>{v.lastAi.text}</span></div>
        )}
        {v.err && <div className="wgv-err">{v.err}</div>}
      </div>
      {tools && <div className="wgv-tools">
        <button type="button" className={`wgv-sp${v.speakOn ? ' on' : ''}`} onClick={v.toggleSpeak} aria-pressed={v.speakOn}
          title={v.speakOn ? 'Voice replies are on: tap to turn off' : 'Voice replies are off: tap to turn on'}>
          {v.speakOn ? <Volume2 size={14} /> : <VolumeX size={14} />} Voice {v.speakOn ? 'on' : 'off'}
        </button>
        {!compact && v.used && <button type="button" className="wgv-clr" onClick={v.reset} aria-label="Clear the assistant"><X size={14} /></button>}
      </div>}
    </div>
  );
}
