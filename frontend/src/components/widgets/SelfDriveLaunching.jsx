import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BellRing, CheckCircle2, Handshake, Loader2, Rocket, X } from 'lucide-react';
import * as api from '../../services/api';
import { VENDOR_SIGNUP_URL } from '../../config/selfDriveLaunch';
import { lockScroll, unlockScroll } from '../../utils/scrollLock';

const STYLES = `
  .sdl-ad { position: relative; overflow: hidden; border-radius: 24px; padding: 26px 28px; margin-bottom: 26px; color: #fff;
    background: radial-gradient(120% 140% at 0% 0%, #FF6026 0%, rgba(255,96,38,0) 55%), radial-gradient(120% 140% at 100% 100%, #7C3AED 0%, rgba(124,58,237,0) 55%), #0B192C;
    box-shadow: 0 22px 44px -20px rgba(11,25,44,0.55); }
  .sdl-ad::after { content: ''; position: absolute; inset: 0; background: repeating-linear-gradient(115deg, rgba(255,255,255,0.04) 0 2px, transparent 2px 22px); pointer-events: none; }
  .sdl-ad > * { position: relative; z-index: 1; }
  .sdl-pill { display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 14px; border-radius: 999px; background: #FFB800; color: #0B192C; font-size: 12px; font-weight: 900; letter-spacing: 1px; text-transform: uppercase; }
  .sdl-pill i { width: 8px; height: 8px; border-radius: 50%; background: #0B192C; animation: sdlPulse 1.3s infinite; }
  @keyframes sdlPulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.35; transform: scale(0.7); } }
  .sdl-h { font-weight: 900; font-size: clamp(1.4rem, 3vw, 2.1rem); letter-spacing: -0.4px; line-height: 1.1; margin: 12px 0 6px; color: #fff; }
  .sdl-p { color: rgba(255,255,255,0.82); max-width: 640px; margin: 0; }
  .sdl-btn { display: inline-flex; align-items: center; gap: 8px; height: 46px; padding: 0 22px; border-radius: 999px; border: 0; font-weight: 800; font-size: 14.5px; cursor: pointer; transition: transform 0.18s ease, filter 0.18s ease; white-space: nowrap; }
  .sdl-btn:hover { transform: translateY(-2px); filter: brightness(1.06); }
  .sdl-btn--y { background: #FFB800; color: #0B192C; box-shadow: 0 10px 24px -10px rgba(255,184,0,0.8); }
  .sdl-btn--g { background: rgba(255,255,255,0.12); color: #fff; border: 1px solid rgba(255,255,255,0.3); backdrop-filter: blur(6px); }
  .sdl-modal-bg { position: fixed; inset: 0; z-index: 10650; background: rgba(6,12,24,0.72); backdrop-filter: blur(6px); display: flex; align-items: center; justify-content: center; padding: 16px; animation: sdlFade 0.2s ease; }
  @keyframes sdlFade { from { opacity: 0; } to { opacity: 1; } }
  .sdl-modal { width: 100%; max-width: 460px; background: #fff; border-radius: 24px; overflow: hidden; box-shadow: 0 30px 70px rgba(0,0,0,0.45); animation: sdlUp 0.3s cubic-bezier(0.2,0.8,0.2,1); }
  @keyframes sdlUp { from { opacity: 0; transform: translateY(20px) scale(0.98); } to { opacity: 1; transform: none; } }
  .sdl-modal-img { position: relative; height: 170px; background: #0B192C; }
  .sdl-modal-img img { width: 100%; height: 100%; object-fit: cover; opacity: 0.9; }
  .sdl-modal-img::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, rgba(11,25,44,0) 30%, rgba(11,25,44,0.85) 100%); }
  .sdl-modal-img .t { position: absolute; z-index: 1; left: 20px; right: 20px; bottom: 14px; color: #fff; }
  .sdl-x { position: absolute; z-index: 2; top: 12px; right: 12px; width: 34px; height: 34px; border-radius: 50%; border: 0; background: rgba(11,25,44,0.6); color: #fff; display: flex; align-items: center; justify-content: center; cursor: pointer; }
  .sdl-in { width: 100%; height: 46px; border-radius: 12px; border: 1px solid #E2E8F0; padding: 0 14px; font-size: 14.5px; outline: none; margin-bottom: 10px; }
  .sdl-in:focus { border-color: #FFB800; box-shadow: 0 0 0 4px rgba(255,184,0,0.18); }
`;

/* The "Launching Soon" ad strip on top of the self-drive section. */
export function LaunchingSoonAd({ onNotify }) {
  return (
    <div className="sdl-ad" data-testid="selfdrive-launching-ad">
      <style>{STYLES}</style>
      <div className="d-flex flex-column flex-lg-row justify-content-between align-items-lg-center gap-3">
        <div>
          <span className="sdl-pill"><i /> Launching Soon</span>
          <h2 className="sdl-h">Self Drive is coming to WOW GOA <Rocket size={26} style={{ marginTop: -6 }} /></h2>
          <p className="sdl-p">We are onboarding verified bike &amp; car partners across Goa. Have a look at the fleet that is on its way, and be the first to ride when bookings open.</p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <button type="button" className="sdl-btn sdl-btn--y" onClick={() => onNotify?.(null)}><BellRing size={17} /> Notify me at launch</button>
          <a className="sdl-btn sdl-btn--g text-decoration-none" href={VENDOR_SIGNUP_URL}><Handshake size={17} /> List your vehicle</a>
        </div>
      </div>
    </div>
  );
}

/* Popup when a vehicle (or "Notify me") is clicked: leave name + phone -> saved as a lead. */
export function LaunchingSoonModal({ vehicle, onClose, prefill }) {
  // prefill (from Jenny): the name / phone / email the visitor gave her; auto = send it straight away
  const [form, setForm] = useState({ name: prefill?.name || '', phone: prefill?.phone || '', email: prefill?.email || '' });
  const [state, setState] = useState({ busy: false, done: false, error: '' });

  useEffect(() => {
    lockScroll('sd-launching');
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => { unlockScroll('sd-launching'); window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const submit = async (e) => {
    if (e) e.preventDefault();
    const name = form.name.trim();
    const phone = form.phone.replace(/[^\d+]/g, '');
    if (!name) return setState({ busy: false, done: false, error: 'Please enter your name.' });
    if (phone.replace(/\D/g, '').length < 10) return setState({ busy: false, done: false, error: 'Please enter a valid phone number.' });
    setState({ busy: true, done: false, error: '' });
    try {
      await api.createLead({
        name,
        phone,
        email: form.email.trim(),
        source: 'Self Drive Launch',
        service: vehicle ? `Self Drive - ${vehicle.name}` : 'Self Drive - Launch updates',
        notes: (vehicle
          ? `Wants to be notified when self drive launches. Interested in: ${vehicle.name} (${vehicle.category || ''}).`
          : 'Wants to be notified when self drive launches.') + (prefill?.auto ? ' (Given to Jenny, the video assistant.)' : ''),
      });
      try { window.dispatchEvent(new CustomEvent('realtime-lead-created')); } catch (err) { /* ignore */ }
      setState({ busy: false, done: true, error: '' });
    } catch (err) {
      setState({ busy: false, done: false, error: 'Could not save right now. Please try again.' });
    }
  };

  // Jenny already has their details: send them now (once), so the visitor sees the confirmation
  const autoSent = useRef(false);
  useEffect(() => {
    if (prefill?.auto && !autoSent.current) { autoSent.current = true; submit(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <div className="sdl-modal-bg" onClick={onClose} role="dialog" aria-modal="true" aria-label="Self Drive launching soon">
      <style>{STYLES}</style>
      <div className="sdl-modal" onClick={(e) => e.stopPropagation()}>
        <div className="sdl-modal-img">
          {vehicle?.image && <img src={vehicle.image} alt={vehicle.name} />}
          <button type="button" className="sdl-x" onClick={onClose} aria-label="Close"><X size={17} /></button>
          <div className="t">
            <span className="sdl-pill" style={{ height: 26, fontSize: 11 }}><i /> Launching Soon</span>
            <div className="fw-bold fs-5 mt-2">{vehicle ? vehicle.name : 'WOW GOA Self Drive'}</div>
          </div>
        </div>
        <div className="p-4">
          {state.done ? (
            <div className="text-center py-3">
              <CheckCircle2 size={44} color="#10B981" />
              <h5 className="fw-bold mt-3 mb-1">You are on the list!</h5>
              <p className="text-muted small mb-3">We will call or message you as soon as self drive bookings open{vehicle ? ` for the ${vehicle.name}` : ''}.</p>
              <button type="button" className="btn btn-dark rounded-pill px-4" onClick={onClose}>Done</button>
            </div>
          ) : (
            <form onSubmit={submit}>
              <p className="text-muted small mb-3">
                Self drive bookings open soon. Leave your details and we will tell you first{vehicle ? `, with launch offers on the ${vehicle.name}` : ''}.
              </p>
              <input className="sdl-in" placeholder="Your name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" />
              <input className="sdl-in" placeholder="Phone / WhatsApp *" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} autoComplete="tel" />
              <input className="sdl-in" placeholder="Email (optional)" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" />
              {state.error && <div className="text-danger small mb-2">{state.error}</div>}
              <button type="submit" className="sdl-btn sdl-btn--y w-100 justify-content-center" disabled={state.busy}>
                {state.busy ? <Loader2 size={17} className="spin" /> : <BellRing size={17} />} Notify me at launch
              </button>
              <div className="text-center mt-3 small">
                Own a bike or car rental? <a href={VENDOR_SIGNUP_URL} className="fw-bold" style={{ color: '#7C3AED' }}>List your vehicle with us →</a>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
