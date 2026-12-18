import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Briefcase, CalendarClock, Check, Info, Loader2, Luggage, Plane, RotateCcw, X } from 'lucide-react';
import * as api from '../../../services/api';
import { useScrollLock } from '../../../utils/scrollLock';
import { money } from '../../hotelbeds/hotelbedsUi';
import { dayShift, dur, hhmm, legGroups } from '../flightUi';
import './flight.css';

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
export default function FareSelectPanel({ journey, query, bookingEnabled, onClose, onSelected }) {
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

  const yes = (txt) => <li><Check size={15} color="#0F7B54" /><span>{txt}</span></li>;
  const no = (txt) => <li><X size={15} color="#B42318" /><span>{txt}</span></li>;

  return createPortal(
    <div className="wfx wfx-overlay" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }} role="dialog" aria-modal="true" aria-label="Choose a fare">
      <div className="wfx-panel">
        <div className="wfx-head">
          <div>
            <div className="wgf-leg-label" style={{ marginBottom: 2 }}>Fare options</div>
            <h2 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>{journey.legs[0].airline} · {journey.legs.map((l) => `${l.from} → ${l.to}`).join(' · ')}</h2>
            <div className="text-muted small">{pax} traveller{pax > 1 ? 's' : ''} · prices are the total for everyone</div>
          </div>
          <button type="button" className="wfx-x" onClick={onClose} disabled={!!busy} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="wfx-body">
          <div className="wfx-card" style={{ animation: 'none' }}><TripSummary segments={journey.segments} multi={multi} /></div>
          {error && <div className="wg-alert wg-alert-bad"><Info size={16} /> <span>{error}</span></div>}
          {!bookingEnabled && <div className="wg-alert wg-alert-info"><Info size={16} /> <span>Online booking for these flights is coming soon. To book now, please contact WOW GOA.</span></div>}
          <div className="wfx-fares">
            {journey.offers.map((o, i) => (
              <div key={o.offer_id} className={`wfx-fare${i === 0 ? ' best' : ''}`} style={{ '--i': i }}>
                <div className="d-flex justify-content-between align-items-start gap-2">
                  <div className="wfx-fare-name">{o.fare_family || 'Standard'}</div>
                  {i === 0 && <span className="wg-chip wg-chip-gold">Lowest</span>}
                </div>
                <div>
                  <div className="wfx-fare-price">{money(o.price, o.currency || 'INR')}</div>
                  <div className="wfx-split"><span>Base fare {money(o.base, 'INR')}</span><span>Taxes {money(o.taxes, 'INR')}</span></div>
                </div>
                <ul>
                  <li><Briefcase size={15} color="#94701F" /><span>{o.cabin_kg ? `${o.cabin_kg} kg cabin bag` : 'Cabin bag: as per airline'}</span></li>
                  {o.checked_kg || o.has_checked_bag
                    ? <li><Luggage size={15} color="#94701F" /><span>{o.checked_kg ? `${o.checked_kg} kg check-in bag` : 'Check-in bag included'}</span></li>
                    : no('No check-in bag included')}
                  {o.refundable ? yes('Refundable (airline fee may apply)') : no('Non-refundable')}
                  {o.changeable ? <li><CalendarClock size={15} color="#0F7B54" /><span>Date change allowed (fee may apply)</span></li> : no('Date change not allowed')}
                  {o.seats_left > 0 && o.seats_left <= 5 && <li><RotateCcw size={15} color="#B42318" /><span className="text-danger">Only {o.seats_left} seat{o.seats_left > 1 ? 's' : ''} left</span></li>}
                </ul>
                {o.terms && o.terms.length > 0 && (
                  <div className="text-muted" style={{ fontSize: 11.5, borderTop: '1px dashed #ECE5D8', paddingTop: 8 }}>
                    <b style={{ color: '#0B1E3F' }}>Airline rules:</b> {o.terms.join(' · ')}
                  </div>
                )}
                <div className="mt-auto">
                  <button type="button" className="wg-btn wg-btn-navy w-100" disabled={!bookingEnabled || !!busy} onClick={() => pick(o)}>
                    {busy === o.offer_id ? <><Loader2 size={16} className="wgf-spin" /> Checking price…</> : 'Select & continue'}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="text-muted mt-3" style={{ fontSize: 12 }}>
            Cancellation and change charges are set by the airline. The exact amount is shown before you cancel, from the airline's own rules.
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
