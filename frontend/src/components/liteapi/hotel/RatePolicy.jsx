import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Check, Coffee, Gift, ShieldCheck, Users, X } from 'lucide-react';
import { useScrollLock } from '../../../utils/scrollLock';
import { money } from '../../hotelbeds/hotelbedsUi';
import { taxAtHotelText } from './hotelTax';

// "More Details" of one room price: what it includes, the cancellation timeline and the fee table.
// Everything comes from Nuitee's rate: board (meal plan), cancelPolicyInfos (backend: cancel_steps = [{from, pct}]).
// Nuitee gives no hotel perks (happy hours, F&B discounts…), so none are shown.

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2027-01-16 13:59:00" → { day: "16 Jan", time: "1:59 PM" } (shown as Nuitee gives it, no time zone change). */
export function when(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(s || ''));
  if (!m) return { day: String(s || ''), time: '' };
  const day = `${Number(m[3])} ${MON[Number(m[2]) - 1]}`;
  if (m[4] == null) return { day, time: '' };
  const h = Number(m[4]);
  return { day, time: `${h % 12 || 12}:${m[5]} ${h < 12 ? 'AM' : 'PM'}` };
}
const at = (s) => { const w = when(s); return w.time ? `${w.day}, ${w.time}` : w.day; };

/** Steps after the free period: [{from, pct}] with pct > 0 (a 0% step only moves the free period). */
export function feeSteps(rate) {
  const steps = (rate && rate.cancel_steps) || [];
  if (!rate || !rate.refundable) return [];
  // Drop 0% steps, and a step that repeats the fee before it (Nuitee often sends two 100% steps).
  return steps.filter((s) => s.pct == null || s.pct > 0).filter((s, i, all) => i === 0 || s.pct == null || s.pct !== all[i - 1].pct);
}

export default function RatePolicy({ rate, title, roomName, nights, roomsN, checkin, checkinTime, onClose }) {
  useScrollLock(true, 'hotel-rate');
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const steps = feeSteps(rate);
  const freeUntil = rate.refundable ? (steps[0] ? steps[0].from : rate.free_cancel_until) : '';
  const per = Math.round(rate.total / nights);
  const ci = when(checkin);
  const breakfast = /breakfast|half board|full board|all inclusive/i.test(rate.board || '');

  // Timeline parts: green free part, then one part per fee step, ending at check-in.
  const parts = [];
  if (rate.refundable && freeUntil) parts.push({ cls: 'free', label: '100% Refund', end: freeUntil });
  if (rate.refundable && steps.length) {
    steps.forEach((s, i) => parts.push({
      cls: s.pct === 100 ? 'none' : 'part',
      label: s.pct == null ? 'Fee as per hotel' : s.pct === 100 ? 'Non-refundable' : `${100 - s.pct}% Refund`,
      end: steps[i + 1] ? steps[i + 1].from : '',
    }));
  } else if (rate.refundable && freeUntil) {
    parts.push({ cls: 'none', label: 'Non-refundable', end: '' });
  }
  if (!rate.refundable) parts.push({ cls: 'none', label: 'Non-refundable', end: '' });
  if (!parts.length) parts.push({ cls: 'free', label: 'Refundable', end: '' });

  return createPortal(
    <div className="wghd-pop wgam wgrp" role="dialog" aria-modal="true" aria-label={`${title} details`} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="box">
        <div className="h">
          <div className="wgrd-t"><b>{title}</b><small>{roomName}</small></div>
          <button type="button" className="wgg-iconbtn" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="b wgam-body">
          <section className="wgam-sec">
            <h4><Check size={16} /> Inclusions</h4>
            <ul className="wgrp-inc">
              <li><Coffee size={14} /> <div><b>{breakfast ? rate.board : 'Room only'}</b><small>{breakfast ? 'Meal plan included in this price' : 'No meals included in this price'}</small></div></li>
              {rate.max_occupancy ? <li><Users size={14} /> <div><b>Up to {rate.max_occupancy} guests</b><small>per room</small></div></li> : null}
              <li><Gift size={14} /> <div><b>{money(Math.round(rate.total * 0.1), 'INR')} WOW GOA cashback</b><small>10% of this price on this booking</small></div></li>
            </ul>
            <div className="wgrp-price">
              <span><b>{money(per, 'INR')}</b> per night{roomsN > 1 ? ` · ${roomsN} rooms` : ''}</span>
              {nights > 1 && <span>{money(rate.total, 'INR')} for {nights} nights</span>}
              {rate.tax_at_hotel > 0 && <small className="wghd-tax">{taxAtHotelText(rate.tax_at_hotel, rate.total, nights, '/night')}</small>}
            </div>
          </section>

          <section className="wgam-sec">
            <h4><ShieldCheck size={16} /> Cancellation Policy</h4>
            <div className="wgrp-tl" role="img" aria-label="Cancellation timeline">
              <div className="bar">
                {parts.map((p) => <span key={p.label + p.end} className={p.cls} style={{ flex: 1 }}>{p.label}</span>)}
              </div>
              <div className="marks">
                <div><b>NOW</b><small>Book</small></div>
                {parts.filter((p) => p.end).map((p) => { const w = when(p.end); return <div key={p.end}><b>{w.day}</b><small>{w.time}</small></div>; })}
                <div><b>{ci.day}</b><small>Check-in{checkinTime ? ` ${checkinTime}` : ''}</small></div>
              </div>
            </div>
            {rate.refundable && freeUntil
              ? <p className="wgrp-line ok"><Check size={14} /> Free cancellation (100% refund) if you cancel before {at(freeUntil)}.</p>
              : <p className="wgrp-line no">This price is non-refundable: no refund if you cancel or change the booking.</p>}

            {rate.refundable && (steps.length > 0 || freeUntil) && (
              <>
                <div className="wgrp-sub">Cancellation fees</div>
                <table className="wgrp-tbl">
                  <thead><tr><th>If you cancel</th><th>Fee</th></tr></thead>
                  <tbody>
                    {freeUntil && <tr><td>Before {at(freeUntil)}</td><td className="ok">0% of booking amount</td></tr>}
                    {steps.length > 0 ? steps.map((s) => (
                      <tr key={s.from}><td>After {at(s.from)}</td><td>{s.pct == null ? 'As per hotel policy' : `${s.pct}% of booking amount`}</td></tr>
                    )) : <tr><td>After {at(freeUntil)}</td><td>100% of booking amount</td></tr>}
                  </tbody>
                </table>
              </>
            )}
            <p className="wgfd-note">Times are as given by the hotel's supplier. You will see the final policy again before you pay.</p>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
