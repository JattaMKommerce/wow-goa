import React, { useMemo, useState } from 'react';
import {
  ArrowLeft, Check, CalendarDays, Clock, Users, ShieldCheck, Lock, MessageCircle, ExternalLink, CreditCard, Mail, Phone, User, Info,
} from 'lucide-react';
import { inr, niceLong, time12, WHATSAPP } from './expUi';

/**
 * Checkout for a Viator tour: 1. traveller details, 2. payment.
 * Payment on our site needs Viator "Full + Booking Access" (t.booking). Until then the customer finishes on Viator
 * (same tour, our partner link) or sends the request to WOW GOA on WhatsApp. Nothing typed here is stored or sent
 * anywhere except into the WhatsApp message the customer chooses to send.
 */
export default function ViatorCheckout({ t, sel, onBack }) {
  const { option, slot, date, people, types } = sel;
  const rows = useMemo(() => {
    const out = [];
    types.forEach((x) => { for (let i = 0; i < (people[x.key] || 0); i += 1) out.push({ key: x.key, label: `${x.name} ${people[x.key] > 1 ? i + 1 : ''}`.trim() }); });
    return out;
  }, [types, people]);
  const [lead, setLead] = useState({ first: '', last: '', email: '', phone: '' });
  const [names, setNames] = useState(() => rows.map(() => ({ first: '', last: '' })));
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);

  const who = types.filter((x) => people[x.key]).map((x) => `${people[x.key]} ${x.name}${people[x.key] > 1 ? 's' : ''}`).join(', ');
  const when = `${niceLong(date)}${slot.time ? `, ${time12(slot.time)}` : ''}`;
  const freeCancel = t.cancel && t.cancel.refundable;

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(lead.email.trim());
  const phoneDigits = lead.phone.replace(/\D/g, '');
  const phoneOk = phoneDigits.length >= 10 && phoneDigits.length <= 13;
  const namesOk = names.every((n, i) => i === 0 ? true : n.first.trim() && n.last.trim());
  const leadOk = lead.first.trim() && lead.last.trim() && emailOk && phoneOk;
  const ready = leadOk && namesOk;

  const setN = (i, k, v) => setNames((list) => list.map((n, j) => (j === i ? { ...n, [k]: v } : n)));
  const nameOf = (i) => (i === 0 ? `${lead.first} ${lead.last}`.trim() : `${names[i].first} ${names[i].last}`.trim());

  const waText = [
    'Hi WOW GOA, please book this tour for me:',
    `• ${t.title}${option.title && option.title !== t.title ? ` (${option.title})` : ''}`,
    `• ${when}`,
    `• ${who}`,
    `• Price shown: ${inr(slot.total)}`,
    `• Tour ID: ${t.id}`,
    '',
    `Lead traveller: ${nameOf(0)}`,
    `Email: ${lead.email.trim()}`,
    `Phone: ${lead.phone.trim()}`,
    rows.length > 1 ? `Travellers: ${rows.map((r, i) => `${nameOf(i)} (${r.key})`).join('; ')}` : '',
    note.trim() ? `Special requests: ${note.trim()}` : '',
  ].filter((x) => x !== '').join('\n');


  const send = (e) => {
    if (!ready) { e.preventDefault(); setTried(true); }
  };

  return (
    <section className="wgx wgxd wgxc">
      <button type="button" className="wgxd-back" onClick={onBack}><ArrowLeft size={16} /> Back to tour</button>

      <ol className="wgxc-steps" aria-label="Booking steps">
        <li className="done"><span><Check size={13} /></span> Choose date &amp; time</li>
        <li className="on"><span>2</span> Traveller details</li>
        <li className={t.booking ? '' : 'soon'}><span>3</span> Payment</li>
        <li><span>4</span> Confirmation</li>
      </ol>

      <div className="wgxd-cols">
        <div className="wgxd-main">
          <div className="wgxd-block">
            <h2>Lead traveller</h2>
            <p className="wgxc-hint">Tickets and updates go to this email and phone.</p>
            <div className="wgxc-grid">
              <Field icon={<User size={15} />} label="First name" value={lead.first} bad={tried && !lead.first.trim()} onChange={(v) => setLead({ ...lead, first: v })} auto="given-name" />
              <Field icon={<User size={15} />} label="Last name" value={lead.last} bad={tried && !lead.last.trim()} onChange={(v) => setLead({ ...lead, last: v })} auto="family-name" />
              <Field icon={<Mail size={15} />} label="Email" type="email" value={lead.email} bad={tried && !emailOk} onChange={(v) => setLead({ ...lead, email: v })} auto="email" error="Enter a valid email" />
              <Field icon={<Phone size={15} />} label="Mobile number" type="tel" value={lead.phone} bad={tried && !phoneOk} onChange={(v) => setLead({ ...lead, phone: v })} auto="tel" placeholder="+91 98765 43210" error="Enter a valid mobile number" />
            </div>
          </div>

          {rows.length > 1 && (
            <div className="wgxd-block">
              <h2>Other travellers</h2>
              <p className="wgxc-hint">Names as on their ID. The tour guide checks them.</p>
              {rows.map((r, i) => i > 0 && (
                <div key={i} className="wgxc-trav">
                  <b>{r.label}</b>
                  <div className="wgxc-grid">
                    <Field label="First name" value={names[i].first} bad={tried && !names[i].first.trim()} onChange={(v) => setN(i, 'first', v)} />
                    <Field label="Last name" value={names[i].last} bad={tried && !names[i].last.trim()} onChange={(v) => setN(i, 'last', v)} />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="wgxd-block">
            <h2>Special requests <small>(optional)</small></h2>
            <textarea className="wgxc-note" rows={3} maxLength={400} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder="Food allergies, wheelchair access, hotel name for pick-up…" />
          </div>

          <div className="wgxd-block wgxc-pay">
            <h2><Lock size={17} /> Payment</h2>
            {t.booking ? (
              <div className="wgxc-payframe">
                <CreditCard size={22} />
                <p>Secure card payment by Viator loads here.</p>
              </div>
            ) : (
              <>
                <div className="wgxc-soon">
                  <Info size={18} />
                  <div>
                    <b>Paying on WOW GOA is coming soon.</b>
                    <p>For now, finish your booking in one of these two ways. The price is the same.</p>
                  </div>
                </div>
                <div className="wgxc-ways">
                  <a className="wgxc-way" href={t.book_url} target="_blank" rel="sponsored noopener noreferrer">
                    <span className="ic"><ExternalLink size={18} /></span>
                    <span><b>Pay on Viator</b><small>Instant ticket. Pick {niceLong(date)} and {who} again on Viator's page.</small></span>
                  </a>
                  <a className={`wgxc-way wa${ready ? '' : ' off'}`} href={`https://wa.me/${WHATSAPP}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener noreferrer" onClick={send}>
                    <span className="ic"><MessageCircle size={18} /></span>
                    <span><b>Book with WOW GOA on WhatsApp</b><small>We book it for you and send the payment link. Fill in your details above first.</small></span>
                  </a>
                </div>
                {tried && !ready && <div className="wgxd-berr">Please fill in the traveller details above.</div>}
              </>
            )}
          </div>
        </div>

        <aside className="wgxd-side">
          <div className="wgxd-book wgxc-sum">
            {t.photos && t.photos[0] && <img src={t.photos[0]} alt="" className="wgxc-img" />}
            <h3>{t.title}</h3>
            {option.title && option.title !== t.title && <p className="wgxc-opt">{option.title}</p>}
            <ul className="wgxc-facts">
              <li><CalendarDays size={15} /> {niceLong(date)}</li>
              {slot.time && <li><Clock size={15} /> {time12(slot.time)}{t.duration ? ` · ${t.duration}` : ''}</li>}
              <li><Users size={15} /> {who}</li>
            </ul>
            <div className="wgxd-sum">
              {(slot.per || []).map((x) => (
                <div key={x.key} className="wgxd-sumrow sm"><span>{x.qty} × {(types.find((y) => y.key === x.key) || {}).name || x.key}</span><span>{inr(x.unit * x.qty)}</span></div>
              ))}
              <div className="wgxd-total"><span>Total</span><b>{inr(slot.total)}</b></div>
              <p className="wgxd-note">Includes taxes and fees.</p>
            </div>
            {freeCancel && <p className="wgxc-free"><ShieldCheck size={15} /> Free cancellation{t.cancel.text ? `: ${t.cancel.text}` : ''}</p>}
            <p className="wgxd-note">Tour sold and supported by Viator, our tour partner.</p>
          </div>
        </aside>
      </div>
    </section>
  );
}

function Field({ label, value, onChange, bad, type = 'text', icon, auto, placeholder, error }) {
  return (
    <label className={`wgxc-field${bad ? ' bad' : ''}`}>
      <span>{label}</span>
      <div>{icon}<input type={type} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={auto} placeholder={placeholder} maxLength={80} /></div>
      {bad && <em>{error || 'Required'}</em>}
    </label>
  );
}
