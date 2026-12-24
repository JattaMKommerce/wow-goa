import React, { useEffect, useRef, useState } from 'react';
import { Globe, Loader2, Mic, Search, Sparkles, X } from 'lucide-react';
import * as api from '../../../services/api';
import { VoiceLine, VoiceMicButton } from './VoiceAssistant';
import { SiteLanguageButton } from '../../common/LangCurrencyPicker';

// Examples under the box.
const EXAMPLES = [
  'family resort with pool near the beach',
  'romantic sea view stay for couples',
  'best 5 star hotels in Goa',
  'luxury villa with private pool',
];

/** Nuitee AI search answer -> what the results page keeps: rank and match facts by hotel id. */
export function aiFromResult(res, q) {
  const order = {}; const info = {};
  ((res && res.matches) || []).forEach((m, i) => { order[m.id] = i; info[m.id] = m; });
  return { q, english: (res && res.english) || '', order, info, total: ((res && res.matches) || []).length };
}

/**
 * AI Smart Search on the hotel results page: the customer describes the stay in any language and
 * Nuitee's AI search (backend action liteapi_ai_search) returns the Goa stays that match, best first.
 * onResult({ q, english, order: { id: rank }, info: { id: match } }) or onResult(null) to clear.
 */
export default function AiSmartSearch({ active, shown, onResult, voiceText = null, voice = null }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const mic = Boolean(voice && voice.available);
  const inputRef = useRef(null);
  // What the customer said to the voice assistant, in English, shows in the box.
  useEffect(() => { if (voiceText && voiceText.text) { setQ(voiceText.text); setErr(''); } }, [voiceText]);

  const run = (text) => {
    const t = (text ?? q).trim();
    // Empty box: just put the cursor there (the placeholder already says what to type).
    if (t.length < 3) { setErr(''); if (inputRef.current) inputRef.current.focus(); return; }
    setQ(t); setBusy(true); setErr('');
    api.liteapiAiSearch(t).then((res) => {
      setBusy(false);
      if (!res || !res.success) { setErr((res && res.error) || 'Smart search did not work. Please try again.'); return; }
      onResult(aiFromResult(res, t));
    });
  };
  const clear = () => { setQ(''); setErr(''); onResult(null); };

  return (
    <div className={`wgai${active ? ' on' : ''}`}>
      <form className="wgai-row" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <span className="wgai-ico"><Sparkles size={18} /></span>
        <input ref={inputRef} type="text" value={q} maxLength={200} onChange={(e) => { setQ(e.target.value); if (err) setErr(''); }}
          placeholder={mic ? 'Describe your perfect stay, or tap the mic and speak, in any language…' : 'Describe your perfect stay, in any language…'} aria-label="Describe the stay you want" />
        {q && !busy && (
          <button type="button" className="wgai-x" onClick={clear} aria-label="Clear smart search"><X size={16} /></button>
        )}
        {mic && <SiteLanguageButton variant="box" />}
        {mic && <VoiceMicButton v={voice} />}
        <button type="submit" className="wgai-go" disabled={busy}>
          {busy ? <Loader2 size={16} className="la-spin" /> : <Search size={16} />}
          <span>{busy ? 'Finding…' : 'Smart Search'}</span>
        </button>
      </form>

      {voice && <VoiceLine v={voice} />}
      {mic && !active && !busy && !(voice && voice.used) && (
        <div className="wgai-tip">
          <Globe size={13} aria-hidden="true" /> Choose your language, then tap <Mic size={13} aria-hidden="true" /> and say what you want. The assistant answers in your language.
        </div>
      )}
      {!active && !busy && !(voice && voice.used) && (
        <div className="wgai-ex">
          <small>Try:</small>
          {EXAMPLES.map((x) => (
            <button key={x} type="button" onClick={() => run(x)}>{x}</button>
          ))}
        </div>
      )}
      {err && <div className="wgai-err">{err}</div>}
      {active && (
        <div className="wgai-res">
          <span>
            <Sparkles size={14} /> <b>{shown}</b> {shown === 1 ? 'stay matches' : 'stays match'} “{active.q}”
            {active.english && <em> · understood as “{active.english}”</em>}
            {active.total > shown && <em> · {active.total - shown} more have no rooms on your dates or are hidden by filters</em>}
          </span>
          <button type="button" onClick={clear}><X size={13} /> Clear</button>
        </div>
      )}
    </div>
  );
}
