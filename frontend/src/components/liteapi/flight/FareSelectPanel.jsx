import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Briefcase, CalendarClock, Check, Info, Loader2, Luggage, Minus, Plane, RotateCcw, X } from 'lucide-react';
import * as api from '../../../services/api';
import { useScrollLock } from '../../../utils/scrollLock';
import { money } from '../../hotelbeds/hotelbedsUi';
import { dayShift, hhmm, legGroups } from '../flightUi';
import './flight.css';
import { useVoiceCmd, voiceNote, voiceSay } from '../hotel/voiceBus';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDay = (iso) => { const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`); return Number.isNaN(d.getTime()) ? '' : `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`; };

/** One flight's segments, compact, for the top of the panel. */
export function TripSummary({ segments, multi }) {
  const { list } = legGroups(segments);
  return (
    <div className="wfx-trip">
      {list.map((segs, gi) => {
        const a = segs[0]; const z = segs[segs.length - 1];
        const stops = segs.length - 1;
        return (
          <div key={gi}>
            {list.length > 1 && <div className="wgf-leg-label" style={{ marginBottom: 4 }}>{multi ? `Flight ${gi + 1}` : (gi === 0 ? 'Onward' : 'Return')}</div>}
            <div className="wfx-trip-leg">
              <div><b>{hhmm(a.depart)}</b> {a.from}<div className="text-muted" style={{ fontSize: 11.5 }}>{shortDay(a.depart)}</div></div>
              <div className="text-center text-muted" style={{ fontSize: 11.5 }}>
                <Plane size={14} style={{ color: '#C9A24B' }} /><div>{stops === 0 ? 'Non stop' : `${stops} stop${stops > 1 ? 's' : ''} · ${segs.slice(0, -1).map((s) => s.to).join(', ')}`}</div>
              </div>
              <div className="text-end"><b>{hhmm(z.arrive)}</b><sup className="text-danger">{dayShift(a.depart, z.arrive)}</sup> {z.to}
                <div className="text-muted" style={{ fontSize: 11.5 }}>{a.airline} {a.flight_no}</div></div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Fare options of one flight, side by side: price split, bags, refund / change, the airline's own rule text.
 * Only what Nuitee sends is shown. "Select" re-checks the price with Nuitee, then opens the checkout.
 */
export default function FareSelectPanel({ journey, query, bookingEnabled, voiceTour = null, onClose, onSelected }) {
  useScrollLock(true, 'wg-fare-panel');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const multi = query.trip === 'multi';
  const pax = query.adults + query.children + query.infants;

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const pick = async (o) => {
    setBusy(o.offer_id); setError('');
    try {
      const res = await api.liteapiFlightVerify(o.offer_id, (query.legs_req || []).map((l) => l.to));
      if (!res.success) { setError(res.error || 'This fare is no longer available. Please choose another fare or search again.'); return; }
      onSelected(res, o);
    } finally { setBusy(''); }
  };
  // Jenny (voice): "book the first fare" / "the saver fare" books that fare (only when online booking is open)
  // Jenny opened this window by voice: she reads the fares one by one, and each fare lights up while she says it
  useEffect(() => {
    if (!voiceTour || Date.now() - voiceTour.at > 5000) return;
    const l = journey.legs[0];
    voiceSay('fares', {
      flight_n: voiceTour.n || 0, airline: Object.values(journey.airlines || {}).join(' + ') || l.airline || '', departs: hhmm(l.depart),
      route: journey.legs.map((x) => `${x.from} to ${x.to}`).join(', '), price_for: pax > 1 ? `total for ${pax} travellers` : 'per adult',
      booking_open: Boolean(bookingEnabled),
      fares: journey.offers.slice(0, 8).map((o, i) => ({
        n: i + 1, name: o.fare_family || 'Standard fare', price: Math.round(o.price), cabin_kg: o.cabin_kg || 0,
        check_in_kg: o.checked_kg || 0, refundable: Boolean(o.refundable),
      })),
    });
  }, [voiceTour]); // eslint-disable-line react-hooks/exhaustive-deps
  const [lit, setLit] = useState(0);
  useEffect(() => { if (!lit) return undefined; const t = setTimeout(() => setLit(0), 4000); return () => clearTimeout(t); }, [lit]);
  useVoiceCmd((a) => {
    if (a.type === 'focus' && a.fare > 0) {
      // the fare Jenny is talking about: scroll to it and light it up
      const el = document.querySelector(`.wfx-fare[data-fare-n="${a.fare}"]`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      setLit(a.fare);
      return;
    }
    if (a.type !== 'flight_apply' || !(a.fare > 0) || busy) return;
    const o = journey.offers[a.fare - 1];
    if (!o) voiceNote(`There are only ${journey.offers.length} fares for this flight.`);
    else if (!bookingEnabled) voiceNote('Online booking for these flights is coming soon. To book now, please contact WOW GOA.');
    else pick(o);
  });


  const yes = (txt) => <li><Check size={15} color="#0F7B54" /><span>{txt}</span></li>;
  const no = (txt) => <li><X size={15} color="#B42318" /><span>{txt}</span></li>;
  // Airline rule lines: green = allowed, orange = allowed with a fee, red = not allowed, grey = note.
  const ruleIcon = (lv) => lv === 'success' ? <Check size={15} color="#0F7B54" /> : lv === 'warning' ? <Minus size={15} className="wfx-ic-fee" /> : lv === 'danger' ? <X size={15} color="#B42318" /> : <Info size={15} color="#64748B" />;
  const rules = (o) => (o.term_lines || []).filter((t) => !/^book by/i.test(t.text));
  // Seats, meals and more: as the airline sent them (free / paid / on board / not offered).
  const amenityText = (a) => {
    const n = a.name;
    if (a.status === 'no') return `No ${n.toLowerCase()}`;
    if (a.status === 'free') return /^free\b|complimentary|included/i.test(n) ? n : `${n} – free`;
    if (a.status === 'paid') return `${n} – paid`;
    return n;
  };
  const amenityIcon = (a) => a.status === 'free' || a.status === 'yes' ? <Check size={15} color="#0F7B54" /> : a.status === 'paid' ? <Minus size={15} className="wfx-ic-fee" /> : <X size={15} color="#B42318" />;

  const first = journey.segments && journey.segments[0];
  const lastOut = journey.legs[0];
  const route = journey.legs.map((l) => `${l.from}-${l.to}`).join(' · ');
  const logo = journey.legs[0].logo;

  return createPortal(
    <div className="wfx wfx-overlay wfx-center" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }} role="dialog" aria-modal="true" aria-label="Flight details and fare options">
      <div className="wfx-panel wfx-fares-modal">
        <div className="wfx-head">
          <h2 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>Flight details and fare options</h2>
          <button type="button" className="wfx-x" onClick={onClose} disabled={!!busy} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="wfx-body">
          <div className="wfx-flightline">
            <b>{route}</b>
            {logo && <img src={logo} alt="" width={26} height={26} onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
            <span>{journey.legs[0].airline}</span>
            {first && <span>· {shortDay(first.depart)}</span>}
            <span>· Departure at {hhmm(lastOut.depart)} – Arrival at {hhmm(lastOut.arrive)}{dayShift(lastOut.depart, lastOut.arrive) ? ` (${dayShift(lastOut.depart, lastOut.arrive)} day)` : ''}</span>
          </div>
          <div className="wfx-card wfx-tripbox"><TripSummary segments={journey.segments} multi={multi} /></div>
          {error && <div className="wg-alert wg-alert-bad"><Info size={16} /> <span>{error}</span></div>}
          {!bookingEnabled && <div className="wg-alert wg-alert-info"><Info size={16} /> <span>Online booking for these flights is coming soon. To book now, please contact WOW GOA.</span></div>}
          <div className="wfx-fares-row">
            {journey.offers.map((o, i) => (
              <div key={o.offer_id} data-fare-n={i + 1} className={`wfx-fare${i === 0 ? ' best' : ''}${lit === i + 1 ? ' wfx-voice-on' : ''}`} style={{ '--i': i }}>
                <div className="wfx-fare-top">
                  {i === 0 && <span className="wfx-fare-tag">Lowest price</span>}
                  <div className="wfx-fare-price">{money(o.price, o.currency || 'INR')} <small>{pax > 1 ? `total, ${pax} travellers` : 'per adult'}</small></div>
                  <div className="wfx-fare-name">{(o.fare_family || 'Standard fare').toUpperCase()}</div>
                </div>
                <div className="wfx-fare-sec">
                  <div className="wfx-fare-h">Baggage</div>
                  <ul>
                    <li><Briefcase size={15} color="#0F7B54" /><span>{o.cabin_kg ? `${o.cabin_kg} kg cabin baggage` : 'Cabin baggage as per airline'}</span></li>
                    {o.checked_kg || o.has_checked_bag
                      ? <li><Luggage size={15} color="#0F7B54" /><span>{o.checked_kg ? `${o.checked_kg} kg check-in baggage` : 'Check-in baggage included'}</span></li>
                      : no('No check-in baggage')}
                  </ul>
                </div>
                <div className="wfx-fare-sec">
                  <div className="wfx-fare-h">Flexibility</div>
                  {rules(o).length > 0 ? (
                    <ul>
                      {rules(o).map((t, k) => <li key={k} className={`lv-${t.level}`}>{ruleIcon(t.level)}<span>{t.text}</span></li>)}
                    </ul>
                  ) : (
                    <>
                      <ul>
                        {o.refundable ? yes('Refundable (airline cancellation fee may apply)') : no('Non-refundable')}
                        {o.changeable ? <li><CalendarClock size={15} color="#0F7B54" /><span>Date change allowed (airline fee may apply)</span></li> : no('Date change not allowed')}
                      </ul>
                      {o.terms && o.terms.length > 0 && <div className="wfx-fare-rules"><b>Airline rules:</b> {o.terms.join(' · ')}</div>}
                    </>
                  )}
                </div>
                {(o.amenities || []).length > 0 && (
                  <div className="wfx-fare-sec">
                    <div className="wfx-fare-h">Seats, Meals &amp; More</div>
                    <ul>
                      {o.amenities.map((a, k) => <li key={k} className={`am-${a.status}`}>{amenityIcon(a)}<span>{amenityText(a)}</span></li>)}
                    </ul>
                  </div>
                )}
                {o.seats_left > 0 && o.seats_left <= 9 && <div className="wfx-fare-seats"><RotateCcw size={14} /> Only {o.seats_left} seat{o.seats_left > 1 ? 's' : ''} left at this fare</div>}
                <div className="wfx-fare-foot">
                  <div className="wfx-split"><span>Base fare {money(o.base, 'INR')}</span><span>Taxes {money(o.taxes, 'INR')}</span></div>
                  <button type="button" className="wg-btn wg-btn-navy w-100 wfx-book" disabled={!bookingEnabled || !!busy} onClick={() => pick(o)}>
                    {busy === o.offer_id ? <><Loader2 size={16} className="wgf-spin" /> Checking price…</> : 'Book now'}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="text-muted mt-3" style={{ fontSize: 12 }}>
            Seats and extra bags can be added after you enter the traveller details. Cancellation and change charges are set by the airline. Fees marked "approx." are converted to rupees from the airline's currency; the exact amount is shown before you cancel or change.
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
