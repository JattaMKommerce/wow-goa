// frontend/src/components/common/LangCurrencyPicker.jsx
// Top-bar "🌐 EN" language picker (249 languages) and "INR ▾" currency picker.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Globe, Search, X } from 'lucide-react';
import { LANGS, SUGGESTED, getSiteLanguage, nativeName, setSiteLanguage, shortCode } from '../../utils/siteLanguage';
import { DISPLAY_CURRENCIES, setDisplayCurrency, useDisplayCurrency } from '../../utils/displayCurrency';
import './langCurrency.css';

const byCode = Object.fromEntries(LANGS);

function LangCell({ code, current, onPick }) {
  const english = byCode[code] || code;
  const native = nativeName(code, english);
  const on = code === current;
  return (
    <button type="button" className={`wglc-cell${on ? ' on' : ''}`} onClick={() => onPick(code)} lang={code} aria-pressed={on}>
      <b>{native || english}</b>
      {native ? <small>{english}</small> : null}
      {on && <Check size={15} className="wglc-tick" aria-hidden="true" />}
    </button>
  );
}

function LanguageModal({ onClose, current, onPick, title = 'Choose your language', intro = null }) {
  const [q, setQ] = useState('');
  const input = useRef(null);

  useEffect(() => {
    input.current?.focus();
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = prev; };
  }, [onClose]);

  const all = useMemo(() => [...LANGS].sort((a, b) => a[1].localeCompare(b[1])), []);
  const term = q.trim().toLowerCase();
  const found = term
    ? all.filter(([c, n]) => n.toLowerCase().includes(term) || c.toLowerCase() === term || nativeName(c, n).toLowerCase().includes(term))
    : null;

  const pick = (code) => { if (code === current) onClose(); else onPick(code); };

  return createPortal(
    <div className="wglc-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="wglc-modal" role="dialog" aria-modal="true" aria-labelledby="wglc-title">
        <div className="wglc-head">
          <div>
            <h2 id="wglc-title">{title}</h2>
            <p>{intro || `WOW GOA is available in ${LANGS.length} languages. Pages are translated by machine; prices, booking and payment stay the same.`}</p>
          </div>
          <button type="button" className="wglc-x" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <label className="wglc-search">
          <Search size={16} aria-hidden="true" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: हिंदी, Русский, Español…" aria-label="Search languages" />
        </label>
        <div className="wglc-body notranslate" translate="no">
          {found ? (
            found.length ? (
              <div className="wglc-grid">{found.map(([c]) => <LangCell key={c} code={c} current={current} onPick={pick} />)}</div>
            ) : <div className="wglc-none">No language matches “{q}”.</div>
          ) : (
            <>
              <div className="wglc-label">Suggested</div>
              <div className="wglc-grid">{SUGGESTED.filter((c) => byCode[c]).map((c) => <LangCell key={c} code={c} current={current} onPick={pick} />)}</div>
              <div className="wglc-label">All languages</div>
              <div className="wglc-grid">{all.map(([c]) => <LangCell key={c} code={c} current={current} onPick={pick} />)}</div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Website language button. variant 'box' = the one inside the Smart Search box (same job: the whole site
 * changes language, and the voice assistant listens and answers in it).
 */
export function SiteLanguageButton({ variant = 'bar' }) {
  const [open, setOpen] = useState(false);
  const code = getSiteLanguage();
  const box = variant === 'box';
  return (
    <>
      <button type="button" className={box ? 'wglc-vpill' : 'wglc-pill notranslate'} translate={box ? undefined : 'no'} onClick={() => setOpen(true)}
        aria-label={`Language: ${byCode[code] || 'English'}. Change language`} title={box ? undefined : 'Change language'}>
        <Globe size={15} aria-hidden="true" />{box && <span className="wglc-vl">Language ·</span>} <span className="notranslate" translate="no">{shortCode(code)}</span>{box && <ChevronDown size={13} aria-hidden="true" />}
        {box && <span className="wg-tip" aria-hidden="true">Choose your language: the website and the assistant will use it</span>}
      </button>
      {open && <LanguageModal current={code} onPick={setSiteLanguage} onClose={() => setOpen(false)} />}
    </>
  );
}

export function SiteCurrencyButton() {
  const cur = useDisplayCurrency();
  const [open, setOpen] = useState(false);
  const box = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const pick = (c) => { setDisplayCurrency(c); setOpen(false); };

  return (
    <div className="wglc-cur notranslate" translate="no" ref={box}>
      <button type="button" className={`wglc-pill${cur !== 'INR' ? ' picked' : ''}`} onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox" aria-expanded={open} aria-label={`Currency: ${cur}. Change currency`} title="Change currency">
        {cur} <ChevronDown size={14} aria-hidden="true" className="wglc-chev" />
      </button>
      {open && (
        <div className="wglc-menu" role="listbox" aria-label="Currency">
          <div className="wglc-note">Prices are shown approximately. You always pay in INR (₹).</div>
          {DISPLAY_CURRENCIES.map((m) => (
            <button type="button" key={m.code} role="option" aria-selected={m.code === cur}
              className={`wglc-opt${m.code === cur ? ' on' : ''}`} onClick={() => pick(m.code)}>
              <span className="f" aria-hidden="true">{m.flag}</span>
              <b>{m.code}</b>
              <span className="n">{m.name}</span>
              <span className="s">{m.symbol}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
