import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import * as api from '../../../services/api';
import { money } from '../../hotelbeds/hotelbedsUi';

// "Are you flexible with travel dates?": this hotel's cheapest live price for the same number of nights,
// starting 1-3 days earlier or later. Asked only when the strip comes near the screen (6 extra price searches).

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (ymd) => {
  const d = new Date(`${ymd}T00:00:00`);
  return `${DAYS[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')} ${MON[d.getMonth()]}`;
};

export default function FlexDates({ hotelId, query, nights, onPick }) {
  const box = useRef(null);
  const [seen, setSeen] = useState(false);
  const [st, setSt] = useState({ loading: false, days: null });
  const key = `${hotelId}|${query.checkin}|${query.checkout}|${query.adults}|${query.rooms}|${(query.children || []).join(',')}`;

  useEffect(() => {
    const el = box.current;
    if (!el || seen) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setSeen(true); }, { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);

  useEffect(() => {
    if (!seen || !hotelId || !query.checkin || !query.checkout) return undefined;
    let off = false;
    setSt({ loading: true, days: null });
    api.liteapiHotelFlex({
      hotel_id: hotelId, checkin: query.checkin, checkout: query.checkout,
      adults: query.adults || 2, rooms: query.rooms || 1, children: query.children || [],
    }).then((r) => { if (!off) setSt({ loading: false, days: r && r.success ? r.days || [] : [] }); })
      .catch(() => { if (!off) setSt({ loading: false, days: [] }); });
    return () => { off = true; };
  }, [seen, key]);

  const days = st.days || [];
  const sel = days.find((x) => x.selected);
  const others = days.filter((x) => !x.selected && x.total != null);
  // Nothing to compare (no price for the chosen dates, or none for other dates): hide the strip.
  if (st.days && (!sel || sel.total == null || !others.length)) return null;
  const per = (x) => Math.round(x.total / nights);

  return (
    <div className="wgfx" ref={box}>
      <div className="wgfx-h">
        <div>
          <h3><CalendarDays size={17} /> Are you flexible with travel dates?</h3>
          <small>This hotel&apos;s cheapest room for the same {nights} night{nights === 1 ? '' : 's'} and guests on nearby dates · live price per night</small>
        </div>
      </div>
      <div className="wgfx-row" aria-busy={st.loading}>
        {!st.days && Array.from({ length: 7 }).map((_, i) => <div key={i} className="wgfx-card sk"><i /><i /><i /></div>)}
        {days.map((x) => {
          const diff = sel && x.total != null ? per(x) - per(sel) : 0;
          const body = (
            <>
              {x.selected && <span className="tag">Selected dates</span>}
              <span className="d">{label(x.checkin)} - {label(x.checkout)}</span>
              {x.total == null ? <b className="na">Sold out</b> : <b>{money(per(x), 'INR')}</b>}
              {x.total != null && x.room && (
                <span className={`rm${sel && sel.room && x.room !== sel.room ? ' other' : ''}`} title={`${x.room}${x.board ? ` · ${x.board}` : ''}`}>
                  {x.room}{/breakfast|board|inclusive/i.test(x.board || '') ? ' · Breakfast' : ''}
                </span>
              )}
              {x.selected ? <small>Your price</small>
                : x.total == null ? <small>No rooms</small>
                  : diff < 0 ? <small className="lo">Cheaper by {money(-diff, 'INR')}</small>
                    : diff > 0 ? <small className="hi">Costlier by {money(diff, 'INR')}</small>
                      : <small>Same price</small>}
            </>
          );
          return x.selected || x.total == null
            ? <div key={x.checkin} className={`wgfx-card${x.selected ? ' on' : ' off'}`}>{body}</div>
            : (
              <button key={x.checkin} type="button" className={`wgfx-card${diff < 0 ? ' cheap' : ''}`}
                onClick={() => onPick(x.checkin, x.checkout)} aria-label={`Change dates to ${label(x.checkin)} - ${label(x.checkout)}`}>
                {body}
              </button>
            );
        })}
      </div>
    </div>
  );
}
