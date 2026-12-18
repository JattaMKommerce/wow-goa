import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Plane, X } from 'lucide-react';
import { money } from '../../hotelbeds/hotelbedsUi';
import { useScrollLock } from '../../../utils/scrollLock';

/**
 * Seat map for one traveller on one flight, drawn from the seats the airline offers (Nuitee).
 * Only seats the airline sends are open to choose; any other place is shown grey (taken / not offered).
 *   seatsAll   every seat offered on this flight (to draw the cabin: rows and column letters)
 *   seatsOk    the seats this traveller may take (e.g. no exit row for a child)
 *   takenBy    (id) => true when another traveller in this booking chose it
 */
export default function SeatMap({ title, who, seatsAll, seatsOk, value, takenBy, onPick, onClose }) {
  useScrollLock(true, 'wg-seat-map');
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const { cols, rows, byPlace, okIds } = useMemo(() => {
    const letters = [...new Set(seatsAll.map((s) => String(s.column || '').toUpperCase()).filter(Boolean))].sort();
    const nums = seatsAll.map((s) => Number(s.row) || 0).filter((n) => n > 0);
    const lo = nums.length ? Math.min(...nums) : 0; const hi = nums.length ? Math.max(...nums) : -1;
    const map = {};
    seatsAll.forEach((s) => { map[`${Number(s.row)}${String(s.column || '').toUpperCase()}`] = s; });
    const list = [];
    for (let r = lo; r <= hi; r += 1) list.push(r);
    return { cols: letters, rows: list, byPlace: map, okIds: new Set(seatsOk.map((s) => s.id)) };
  }, [seatsAll, seatsOk]);

  // aisle in the middle (3-3 → ABC | DEF, 2-2 → AB | CD, 3-4-3 → after the 3rd and 7th)
  const aisleAfter = useMemo(() => {
    if (cols.length >= 9) return new Set([cols[2], cols[cols.length - 4]]);
    return new Set([cols[Math.ceil(cols.length / 2) - 1]]);
  }, [cols]);

  const canDraw = cols.length > 0 && rows.length > 0 && rows.length <= 80;
  const picked = value ? seatsAll.find((s) => s.id === value) : null;

  return createPortal(
    <div className="wfx wfx-overlay wfx-center" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} role="dialog" aria-modal="true" aria-label={`Choose a seat: ${title}`}>
      <div className="wfx-panel wsm">
        <div className="wfx-head">
          <div>
            <div className="wgf-leg-label" style={{ marginBottom: 2 }}>Choose a seat · {who}</div>
            <h2 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}><Plane size={18} color="#94701F" /> {title}</h2>
          </div>
          <button type="button" className="wfx-x" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="wfx-body">
          <div className="wsm-legend">
            <span><i className="wsm-dot free" /> Free</span>
            <span><i className="wsm-dot paid" /> Paid</span>
            <span><i className="wsm-dot mine" /> Your choice</span>
            <span><i className="wsm-dot other" /> Another traveller</span>
            <span><i className="wsm-dot gone" /> Not available</span>
          </div>

          {canDraw ? (
            <div className="wsm-cabin">
              <div className="wsm-nose">Front of the plane</div>
              <div className="wsm-row wsm-letters">
                <span className="wsm-rn" />
                {cols.map((c) => (
                  <React.Fragment key={c}><span className="wsm-l">{c}</span>{aisleAfter.has(c) && <span className="wsm-aisle" />}</React.Fragment>
                ))}
              </div>
              {rows.map((r) => (
                <div className="wsm-row" key={r}>
                  <span className="wsm-rn">{r}</span>
                  {cols.map((c) => {
                    const s = byPlace[`${r}${c}`];
                    const ok = s && okIds.has(s.id);
                    const other = s && takenBy(s.id);
                    const mine = s && s.id === value;
                    const cls = !s || !ok ? 'gone' : mine ? 'mine' : other ? 'other' : s.price > 0 ? 'paid' : 'free';
                    const tip = s ? `${s.label}${s.position ? ` · ${s.position}` : ''}${s.kind ? ` · ${s.kind}` : ''} · ${s.price > 0 ? money(s.price, 'INR') : 'free'}` : `${r}${c} · not available`;
                    return (
                      <React.Fragment key={c}>
                        <button type="button" className={`wsm-seat ${cls}`} title={tip} aria-label={tip}
                          disabled={!s || !ok || other} aria-pressed={mine} onClick={() => onPick(mine ? '' : s.id)}>
                          {s && ok && s.price > 0 && !mine && !other ? <small>₹</small> : null}
                        </button>
                        {aisleAfter.has(c) && <span className="wsm-aisle" />}
                      </React.Fragment>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : (
            <div className="wgf-empty"><b>The airline did not send a seat layout for this flight.</b><div className="small text-muted">You will get a free seat at check-in.</div></div>
          )}

          <div className="wsm-foot">
            <div>
              {picked
                ? <>Seat <b>{picked.label}</b>{picked.position ? ` · ${picked.position}` : ''} · {picked.price > 0 ? money(picked.price, 'INR') : 'free'}</>
                : 'No seat chosen: you get a free seat at check-in.'}
            </div>
            <div className="d-flex gap-2">
              {value && <button type="button" className="wg-btn wg-btn-line wg-btn-sm" onClick={() => onPick('')}>Remove seat</button>}
              <button type="button" className="wg-btn wg-btn-navy wg-btn-sm" onClick={onClose}>Done</button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
