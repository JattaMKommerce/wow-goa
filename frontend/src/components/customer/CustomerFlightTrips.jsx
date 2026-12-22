import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, Plane } from 'lucide-react';
import * as api from '../../services/api';
import { moneyInr as money } from '../hotelbeds/hotelbedsUi';
import { hhmm } from '../liteapi/flightUi';
import FlightBookingDetail, { niceDate, statusInfo } from '../liteapi/flight/FlightBookingDetail';
import '../liteapi/flight/flight.css';

/** My Bookings > Flight: live flight trips of the signed-in customer (upcoming / completed / cancelled). */
export default function CustomerFlightTrips() {
  const [state, setState] = useState({ loading: true, error: '', list: [] });
  const [tab, setTab] = useState('upcoming');
  const [open, setOpen] = useState('');

  useEffect(() => {
    let off = false;
    api.liteapiFlightMyBookings().then((res) => {
      if (off) return;
      if (!res.success) setState({ loading: false, error: res.error || 'Could not load your flights.', list: [] });
      else setState({ loading: false, error: '', list: res.bookings || [] });
    });
    return () => { off = true; };
  }, []);

  const groups = useMemo(() => {
    const g = { upcoming: [], completed: [], cancelled: [] };
    state.list.forEach((b) => {
      if (String(b.status).toLowerCase().includes('cancel')) g.cancelled.push(b);
      else if (b.upcoming) g.upcoming.push(b);
      else g.completed.push(b);
    });
    g.upcoming.sort((a, b) => String(a.depart).localeCompare(String(b.depart)));
    return g;
  }, [state.list]);

  const update = (nb) => setState((s) => ({ ...s, list: s.list.map((b) => (b.booking_id === nb.booking_id ? nb : b)) }));

  if (state.loading) return <div className="wfx text-muted small mb-3"><Loader2 size={15} className="wgf-spin" /> Loading your flights…</div>;
  if (state.error) return <div className="wfx"><div className="wg-alert wg-alert-bad">{state.error}</div></div>;
  if (state.list.length === 0) return null;

  const list = groups[tab];
  return (
    <div className="wfx mb-4">
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
        <h3 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}><Plane size={18} style={{ verticalAlign: -2 }} /> Your flights</h3>
        <div className="wfx-tabs">
          {[['upcoming', 'Upcoming'], ['completed', 'Completed'], ['cancelled', 'Cancelled']].map(([k, l]) => (
            <button key={k} type="button" className={`wfx-tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{l} ({groups[k].length})</button>
          ))}
        </div>
      </div>
      {list.length === 0 && <div className="wgf-empty small text-muted">No {tab} flights.</div>}
      {list.map((b, i) => {
        const st = statusInfo(b);
        const s0 = (b.segments || [])[0];
        const isOpen = open === b.booking_id;
        return (
          <div key={b.booking_id} className="wgf-card" style={{ '--i': i }}>
            <button type="button" className="w-100 text-start border-0 bg-transparent p-3 d-flex justify-content-between align-items-center gap-3 flex-wrap" onClick={() => setOpen(isOpen ? '' : b.booking_id)}>
              <div className="d-flex align-items-center gap-3">
                {s0 && s0.logo ? <img src={s0.logo} alt="" width={34} height={34} style={{ objectFit: 'contain' }} /> : <Plane size={26} />}
                <div>
                  <div style={{ fontWeight: 800, fontSize: 16 }}>{b.route}</div>
                  <div className="small text-muted">{niceDate(b.depart)}{s0 ? ` · ${hhmm(s0.depart)} · ${s0.airline} ${s0.flight_no}` : ''}</div>
                </div>
              </div>
              <div className="d-flex align-items-center gap-3">
                <div className="text-end">
                  <span className={`wg-chip ${st.cls}`}>{st.label}</span>
                  <div className="small text-muted mt-1">PNR {b.pnr || '—'} · {money(b.total_inr, 'INR')}</div>
                </div>
                {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
              </div>
            </button>
            {isOpen && <div className="px-3 pb-3"><FlightBookingDetail booking={b} onUpdate={update} /></div>}
          </div>
        );
      })}
    </div>
  );
}
