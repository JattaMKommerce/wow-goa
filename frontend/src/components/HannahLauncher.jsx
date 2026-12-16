import React, { useEffect, useRef, useState } from 'react';
import { createAiLead } from '../services/api';

/*
 * "Live Interact": opens Hannah, the video receptionist.
 *
 * Normally there is NO separate button: a click on the Luzia chatbot character (AIChatbot) shows a small
 * "How would you like help?" box with two choices, "Live Interact" (Hannah) and "Chat with Luzia".
 * The two components talk through window events:
 *   wg:hannah-available  {available}  this component is on the page (AIChatbot only offers the choice then)
 *   wg:luzia-chooser     {active}     the Luzia character is on screen (admin can switch the chatbot off)
 *   wg:hannah-open                    open Hannah
 * When the chatbot is switched off, the old floating "Live Interact" button is shown instead, so Hannah
 * can still be reached.
 *
 * Hannah's own files live in frontend/public/hannah/ (served at /hannah/) and are loaded only when
 * a visitor first clicks this button, so they cost nothing on normal page loads. She never opens
 * by herself. Her AI answers come from backend/hannah.php (the Groq key stays on the server); on
 * localhost she answers from her knowledge file only (hannah-knowledge.json).
 *
 * Her events (prefix 'wg:'):
 *   wg:hannah-lead      the visitor gave name + phone + email  → saved as an AI lead (Admin / Superadmin)
 *   wg:hannah-navigate  "open the bikes page"                   → same tab switch the Sophia chatbot uses
 *   wg:hannah-demo      (not used by the Wow Goa knowledge)     → opens WhatsApp
 * Any element with data-wg-hannah also opens her once she is loaded.
 */

const HANNAH_BASE = '/hannah/';
const HANNAH_VERSION = '6';
export const HANNAH_AVATAR = HANNAH_BASE + 'video/avatar.jpg?v=' + HANNAH_VERSION;
const WHATSAPP_URL = 'https://wa.me/917676573476?text=' + encodeURIComponent('Hi Wow Goa, I was talking to Hannah on the website and would like some help with my Goa trip.');

// page links in Hannah's knowledge → the tab names App.jsx's 'sophia_switch_tab' listener understands
const PAGE_TABS = {
  '/cabs': 'cabs',
  '/taxi': 'cabs',
  '/bikes': 'bikes',
  '/cars': 'cars',
  '/self-drive': 'selfdrive',
  '/selfdrive': 'selfdrive',
  '/hotels': 'hotels',
  '/activities': 'activities',
  '/packages': 'packages',
  '/craft': 'craftmytrip',
  '/flights': 'flights',
  '/visa': 'visa',
  '/stranger-trips': 'stranger-trips',
  '/explore': 'explore',
  '/customer': 'customer',
  // /hire-guide, /b2b and /stranger-trips/captain are separate pages: opened with a normal page load
};

let loading = null;   // one shared load for the whole visit

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load ' + src));
    document.body.appendChild(s);
  });
}

function loadHannah() {
  if (window.NexoraHannah) return Promise.resolve();
  if (loading) return loading;
  const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  window.HANNAH_CONFIG = {
    brandName: 'Wow Goa',
    brandSub: 'Your Goa holiday concierge',
    logoUrl: '/wowgoa-logo-transparent.png',
    contactEmail: 'support@wowgoa.in',
    storageKey: 'wg-hannah-entered',
    eventPrefix: 'wg:',
    openAttr: 'data-wg-hannah',
    sections: {},
    base: HANNAH_BASE,
    version: HANNAH_VERSION,   // cache-buster for her knowledge file and clips: raise it after editing them
    // local dev has no AI key (and the local API is on another port): knowledge file only
    apiUrl: isLocal ? null : '/backend/hannah.php',
  };
  const q = '?v=' + HANNAH_VERSION;
  if (!document.getElementById('hannah-css')) {
    const link = document.createElement('link');
    link.id = 'hannah-css';
    link.rel = 'stylesheet';
    link.href = HANNAH_BASE + 'hannah.css' + q;
    document.head.appendChild(link);
  }
  loading = ['hannah-voice.js', 'hannah-brain.js', 'hannah-video.js', 'hannah.js']
    .reduce((p, f) => p.then(() => loadScript(HANNAH_BASE + f + q)), Promise.resolve())
    .then(() => {
      if (!window.NexoraHannah) throw new Error('Hannah did not start');
    })
    .catch((err) => {
      loading = null;
      throw err;
    });
  return loading;
}

function leadMessage(lead) {
  const asked = Array.isArray(lead?.asked) ? lead.asked.filter(Boolean) : [];
  const parts = ['Hannah (video receptionist)'];
  if (lead?.purpose) parts.push('Here for: ' + lead.purpose);
  if (asked.length) parts.push('Asked: ' + asked.join(' | '));
  else parts.push('Asked for a call back');
  return parts.join(' - ').slice(0, 900);
}

export default function HannahLauncher() {
  const [status, setStatus] = useState('idle');   // idle | loading | error
  // true while the Luzia character is on screen: then Hannah is opened from Luzia's choice box
  const [viaLuzia, setViaLuzia] = useState(() => typeof window !== 'undefined' && !!window.__wgLuziaChooser);

  // tell AIChatbot that Hannah can be offered; listen for its choice box and for "open Hannah"
  const openRef = useRef(null);
  useEffect(() => {
    window.__wgHannahAvailable = true;
    window.dispatchEvent(new CustomEvent('wg:hannah-available', { detail: { available: true } }));
    const onChooser = (e) => setViaLuzia(!!e.detail?.active);
    const onOpen = () => { if (openRef.current) openRef.current(); };
    window.addEventListener('wg:luzia-chooser', onChooser);
    window.addEventListener('wg:hannah-open', onOpen);
    setViaLuzia(!!window.__wgLuziaChooser);
    return () => {
      window.__wgHannahAvailable = false;
      window.dispatchEvent(new CustomEvent('wg:hannah-available', { detail: { available: false } }));
      window.removeEventListener('wg:luzia-chooser', onChooser);
      window.removeEventListener('wg:hannah-open', onOpen);
    };
  }, []);

  useEffect(() => {
    const onLead = (e) => {
      const lead = e.detail || {};
      if (!lead.phone) return;
      createAiLead(lead.name || 'Customer', lead.phone, leadMessage(lead), { email: lead.email || '', assistant: 'Hannah' })
        .catch((err) => console.warn('[Hannah] lead not saved:', err?.message || err));
    };
    const onNavigate = (e) => {
      const to = String(e.detail?.to || '');
      const path = to.split('?')[0].replace(/\/+$/, '') || '/';
      const tab = PAGE_TABS[path];
      if (tab) window.dispatchEvent(new CustomEvent('sophia_switch_tab', { detail: { tab } }));
      else if (to.startsWith('/')) window.location.href = to;
    };
    const onDemo = () => { window.open(WHATSAPP_URL, '_blank', 'noopener'); };
    window.addEventListener('wg:hannah-lead', onLead);
    window.addEventListener('wg:hannah-navigate', onNavigate);
    window.addEventListener('wg:hannah-demo', onDemo);
    return () => {
      window.removeEventListener('wg:hannah-lead', onLead);
      window.removeEventListener('wg:hannah-navigate', onNavigate);
      window.removeEventListener('wg:hannah-demo', onDemo);
    };
  }, []);

  const open = () => {
    if (status === 'loading') return;
    if (window.NexoraHannah) { window.NexoraHannah.open(); return; }
    setStatus('loading');
    loadHannah()
      .then(() => { setStatus('idle'); window.NexoraHannah.open(); })
      .catch((err) => {
        console.warn('[Hannah]', err?.message || err);
        setStatus('error');
        setTimeout(() => setStatus('idle'), 4000);
      });
  };

  openRef.current = open;

  const label = status === 'loading' ? 'Connecting…' : status === 'error' ? 'Please try again' : 'Live Interact';

  // Normal case: no button of its own (Luzia's choice box opens Hannah). Only a small notice while her
  // files load (first time only, a second or two) or if they could not load.
  if (viaLuzia) {
    if (status === 'idle') return null;
    return (
      <>
        <style>{`
          .wg-hannah-toast {
            position: fixed; right: 20px; bottom: 200px; z-index: 1046;
            display: inline-flex; align-items: center; gap: 10px;
            padding: 8px 14px 8px 8px; border-radius: 999px; background: #fff; color: #0f172a;
            border: 1.5px solid rgba(242, 97, 46, 0.45); box-shadow: 0 12px 30px rgba(0, 0, 0, 0.2);
            font: 700 13px/1.2 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
          }
          .wg-hannah-toast img { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; border: 2px solid #f2612e; }
          .wg-hannah-toast.is-loading img { animation: wgHannahPulse 1s ease-in-out infinite; }
          @keyframes wgHannahPulse { 50% { transform: scale(0.9); } }
          @media (max-width: 600px) { .wg-hannah-toast { right: 12px; bottom: 160px; } }
          @media (prefers-reduced-motion: reduce) { .wg-hannah-toast.is-loading img { animation: none; } }
        `}</style>
        <div className={`wg-hannah-toast ${status === 'loading' ? 'is-loading' : ''}`} role="status" aria-live="polite">
          <img src={HANNAH_AVATAR} alt="" width="34" height="34" />
          {status === 'loading' ? 'Connecting to Hannah…' : 'Hannah could not start. Please try again.'}
        </div>
      </>
    );
  }

  // Fallback (chatbot switched off by the admin): the floating "Live Interact" button
  return (
    <>
      <style>{`
        /* only used when the Luzia chatbot is switched off: bottom right corner, where Luzia would be.
           Compact: her face with a small "Live Interact" tag under it. Below the chat window's layer (1050). */
        .wg-hannah-btn {
          position: fixed;
          right: 16px;
          bottom: 20px;
          z-index: 1044;
          width: 120px;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 0;
          padding: 0;
          border: 0;
          background: transparent;
          cursor: pointer;
          -webkit-tap-highlight-color: transparent;
          pointer-events: none;   /* only the face and the tag take clicks, not the empty sides */
        }
        .wg-hannah-face, .wg-hannah-label { pointer-events: auto; }
        .wg-hannah-face {
          position: relative;
          width: 58px;
          height: 58px;
          flex-shrink: 0;
          border-radius: 50%;
          padding: 3px;
          background: linear-gradient(135deg, #ff8a3d, #f2612e);
          box-shadow: 0 14px 35px rgba(242, 97, 46, 0.35);
          transition: transform 0.25s ease, box-shadow 0.25s ease;
        }
        .wg-hannah-face img {
          width: 100%;
          height: 100%;
          border-radius: 50%;
          object-fit: cover;
          display: block;
          border: 2px solid #fff;
          background: #fbfaf7;
        }
        .wg-hannah-dot {
          position: absolute;
          right: 3px;
          bottom: 3px;
          width: 14px;
          height: 14px;
          border-radius: 50%;
          background: #10b981;
          border: 2px solid #fff;
        }
        .wg-hannah-btn.is-loading .wg-hannah-face { animation: wgHannahPulse 1s ease-in-out infinite; }
        @keyframes wgHannahPulse { 50% { transform: scale(0.94); } }
        /* the "Live Interact" tag, always shown, overlapping the bottom of her face */
        .wg-hannah-label {
          position: relative;
          margin-top: -10px;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 4px 10px;
          border-radius: 999px;
          background: #fff;
          border: 1.5px solid rgba(242, 97, 46, 0.45);
          box-shadow: 0 6px 16px rgba(0, 0, 0, 0.16);
          color: #0f172a;
          font: 700 12px/1.2 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
          white-space: nowrap;
          transition: box-shadow 0.2s ease, border-color 0.2s ease;
        }
        .wg-hannah-live {
          width: 7px;
          height: 7px;
          flex-shrink: 0;
          border-radius: 50%;
          background: #ef4444;
          box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.55);
          animation: wgHannahLive 1.8s ease-out infinite;
        }
        @keyframes wgHannahLive {
          0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.55); }
          70% { box-shadow: 0 0 0 6px rgba(239, 68, 68, 0); }
          100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
        }
        .wg-hannah-btn:hover .wg-hannah-face,
        .wg-hannah-btn:focus-visible .wg-hannah-face {
          transform: scale(1.06);
          box-shadow: 0 18px 45px rgba(242, 97, 46, 0.45);
        }
        .wg-hannah-btn:hover .wg-hannah-label,
        .wg-hannah-btn:focus-visible .wg-hannah-label {
          border-color: rgba(242, 97, 46, 0.7);
          box-shadow: 0 12px 26px rgba(0, 0, 0, 0.16);
        }
        .wg-hannah-btn:focus-visible { outline: none; }
        .wg-hannah-btn:focus-visible .wg-hannah-face { outline: 3px solid #F5B82E; outline-offset: 3px; }
        /* phones: above the bottom menu bar */
        @media (max-width: 600px) {
          .wg-hannah-btn { right: 8px; bottom: 80px; width: 100px; }
          .wg-hannah-face { width: 50px; height: 50px; }
          .wg-hannah-dot { width: 12px; height: 12px; right: 1px; bottom: 1px; }
          .wg-hannah-label { margin-top: -9px; padding: 3px 8px; border-width: 1px; font-size: 10.5px; gap: 4px; }
          .wg-hannah-live { width: 6px; height: 6px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .wg-hannah-btn.is-loading .wg-hannah-face,
          .wg-hannah-live { animation: none; }
        }
      `}</style>
      <button
        type="button"
        className={`wg-hannah-btn ${status === 'loading' ? 'is-loading' : ''} ${status === 'error' ? 'is-error' : ''}`}
        onClick={open}
        aria-label="Live Interact: talk to Hannah, our video receptionist"
        aria-busy={status === 'loading'}
        title="Live Interact: talk to Hannah on video"
        data-testid="hannah-launcher"
      >
        <span className="wg-hannah-face" aria-hidden="true">
          <img src={HANNAH_AVATAR} alt="" width="56" height="56" loading="lazy" />
          <span className="wg-hannah-dot" />
        </span>
        <span className="wg-hannah-label" aria-live="polite">
          {status === 'idle' && <span className="wg-hannah-live" aria-hidden="true" />}
          {label}
        </span>
      </button>
    </>
  );
}
