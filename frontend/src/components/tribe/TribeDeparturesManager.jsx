import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Ban, BedDouble, CalendarDays, CheckCircle2, History, Lock, Plus, RefreshCw, Save, Send, Trash2, TriangleAlert, Undo2, Upload, Users, X,
} from 'lucide-react';
import * as api from '../../services/api';
import { fmtDay } from '../common/voucherModel';

/**
 * WOWGOA Tribe - Module 1 admin screen: fixed-date departures and hotel room blocks.
 * Admin / Super Admin only (the server refuses everyone else).
 * Holding rooms never creates a booking, vendor fee, wallet entry or payout.
 */

const STATUS_STYLE = {
  DRAFT: { bg: '#F1F5F9', fg: '#475569', label: 'Draft' },
  PUBLISHED: { bg: '#DCFCE7', fg: '#15803D', label: 'Published' },
  CLOSED: { bg: '#FEF3C7', fg: '#B45309', label: 'Sales closed' },
  CANCELLED: { bg: '#FEE2E2', fg: '#B91C1C', label: 'Cancelled' },
};

const FILTERS = [
  { id: '', label: 'All' },
  { id: 'DRAFT', label: 'Draft' },
  { id: 'PUBLISHED', label: 'Published' },
  { id: 'CLOSED', label: 'Sales closed' },
  { id: 'CANCELLED', label: 'Cancelled' },
];

const HISTORY_LABELS = {
  CREATED: 'Departure created',
  UPDATED: 'Details changed',
  STATUS_PUBLISHED: 'Published',
  STATUS_DRAFT: 'Moved back to draft',
  STATUS_CLOSED: 'Sales closed',
  STATUS_CANCELLED: 'Departure cancelled',
  ROOMS_HELD: 'Rooms held',
  RELEASED: 'Rooms released',
  DELETED: 'Draft deleted',
  PRICE_CONFIRMED: 'Room price confirmed',
  PRICE_UNCONFIRMED: 'Room price confirmation removed',
  BOOKING_HELD: 'Booking held',
  PAYMENT_SUBMITTED: 'Payment submitted',
  PAYMENT_APPROVED: 'Payment approved, rooms confirmed',
  PAYMENT_REJECTED: 'Payment rejected',
  ROOM_NO_SET: 'Room number set',
  CANCELLED: 'Booking cancelled',
  HOLD_EXPIRED: 'Hold expired (unpaid)',
  SEATS_INCREASED: 'Seats increased',
};

const MAX_SEATS = 50; // same limit as the server (TRIBE_MAX_SEATS)

const FIELD_LABELS = {
  title: 'title', description: 'description', image_url: 'image', package_id: 'linked package', hotel_id: 'hotel', captain_id: 'trip captain',
  start_date: 'start date', end_date: 'end date', trip_price_per_person: 'trip price', private_upgrade_price: 'private upgrade', max_travellers: 'group size', slug: 'web address',
  booking_close_date: 'booking close date', room_release_reminder_date: 'release reminder', internal_notes: 'internal notes',
};

const inr = (v) => (v === null || v === undefined || v === '' ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

const istStamp = (utc) => {
  if (!utc) return '';
  const d = new Date(String(utc).replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return utc;
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const nextDay = (ymd) => {
  if (!ymd) return '';
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

function StatusBadge({ status }) {
  const s = STATUS_STYLE[status] || STATUS_STYLE.DRAFT;
  return (
    <span className="badge rounded-pill fw-semibold" style={{ background: s.bg, color: s.fg, fontSize: '11.5px', padding: '5px 10px' }}>
      {s.label}
    </span>
  );
}

function Notice({ kind = 'info', children }) {
  const tone = {
    info: { bg: '#EEF2FF', fg: '#3730A3', bd: '#C7D2FE' },
    warn: { bg: '#FFFBEB', fg: '#92400E', bd: '#FDE68A' },
    error: { bg: '#FEF2F2', fg: '#991B1B', bd: '#FECACA' },
    ok: { bg: '#ECFDF3', fg: '#166534', bd: '#BBF7D0' },
  }[kind];
  return (
    <div className="rounded-3 small mb-3" style={{ background: tone.bg, color: tone.fg, border: `1px solid ${tone.bd}`, padding: '10px 14px' }}>
      {children}
    </div>
  );
}

/** People one room of this type takes when travellers share (pairs only), as the server counts it. */
const roomShare = (rt) => rt.block?.share_size || Math.max(1, Math.min(2, rt.max_adults || 2));

/**
 * Seats and hotel rooms in one box. Shown when:
 *   - the trip is full: "Trip full" + "Increase seats" (up to 50), with rooms for the new travellers;
 *   - some seats cannot be sold because the held rooms are short (grey "Not available" seats on the
 *     trip page, e.g. travellers took private rooms): "Add rooms".
 * Seats and rooms are saved together by the server, or not at all.
 */
function IncreaseSeats({ dep, taken, seatsLeft, onDone }) {
  const max = dep.max_travellers;
  const full = !!max && taken >= max;
  const needRooms = !!max && !full && seatsLeft !== null && seatsLeft !== undefined ? Math.max(0, max - taken - seatsLeft) : 0;
  const [open, setOpen] = useState(false);
  const [seats, setSeats] = useState('');
  const [detail, setDetail] = useState(null);
  const [adds, setAdds] = useState({}); // room_type_id -> rooms to add
  const [prices, setPrices] = useState({}); // room_type_id -> room price (only for types without one)
  const [touched, setTouched] = useState(false); // admin changed the rooms: stop auto-suggesting
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hidden = !max || (!full && needRooms < 1) || dep.status === 'CANCELLED' || dep.has_started;
  const canGrow = max < MAX_SEATS;
  const seatCap = Math.max(MAX_SEATS, max || 0);
  const stop = (e) => e.stopPropagation(); // the list row opens the departure on click

  const types = (detail?.room_types || []).filter((rt) => rt.room_type_active || rt.held_by_this_departure > 0).map((rt) => ({
    ...rt,
    share: roomShare(rt),
    canAdd: Math.max(0, (rt.max_holdable ?? 0) - rt.held_by_this_departure),
    placesLeft: rt.block && rt.block.status === 'ACTIVE' ? rt.block.places_left : 0,
  }));
  const seatsTaken = detail ? detail.seats_taken : taken;
  const placesLeft = types.reduce((s, rt) => s + rt.placesLeft, 0);
  const n = Number(seats);
  const bedsAdded = types.reduce((s, rt) => s + (Number(adds[rt.room_type_id]) || 0) * rt.share, 0);
  const seatsValid = Number.isInteger(n) && n >= max && (n === max || n <= MAX_SEATS);
  const seatsOk = seatsValid && (n > max || bedsAdded > 0); // same seats is fine when rooms are added
  const bedsNeeded = seatsValid ? Math.max(0, n - seatsTaken - placesLeft) : 0;
  const short = Math.max(0, bedsNeeded - bedsAdded);

  // Suggest rooms for the missing beds, filling the room types in order
  const suggest = (needed, list) => {
    const out = {};
    let left = needed;
    for (const rt of list) {
      if (left <= 0) break;
      const k = Math.min(rt.canAdd, Math.ceil(left / rt.share));
      if (k > 0) { out[rt.room_type_id] = k; left -= k * rt.share; }
    }
    return out;
  };

  const start = async (e) => {
    stop(e);
    const first = full ? Math.min(MAX_SEATS, max + 10) : max; // "Add rooms": keep the seats, fill the grey ones
    setSeats(String(first)); setError(''); setAdds({}); setPrices({}); setTouched(false); setDetail(null);
    setOpen(true); setLoading(true);
    const res = await api.tribeAdminGetDeparture(dep.id);
    setLoading(false);
    if (!res.success) { setError(res.error || 'Could not load the hotel rooms.'); return; }
    setDetail(res);
  };
  // keep the suggestion in step with the seat number until the admin edits the rooms
  useEffect(() => {
    if (!open || !detail || touched) return;
    setAdds(suggest(bedsNeeded, types));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, detail, seats, touched]);

  const close = (e) => { if (e) stop(e); if (!busy) setOpen(false); };
  const save = async (e) => {
    stop(e);
    if (!seatsOk) { setError(seatsValid ? 'Add at least one room, or more seats.' : `Enter a number of seats from ${max} to ${seatCap}.`); return; }
    const rooms = types.filter((rt) => Number(adds[rt.room_type_id]) > 0).map((rt) => ({
      room_type_id: rt.room_type_id,
      add: Number(adds[rt.room_type_id]),
      ...(rt.block?.room_price ? {} : { room_price: prices[rt.room_type_id] ?? '' }),
    }));
    const noPrice = rooms.find((r) => 'room_price' in r && !(Number(r.room_price) > 0));
    if (noPrice) { setError(`Enter the room price for ${types.find((t) => t.room_type_id === noPrice.room_type_id)?.room_type_name || 'the new room type'}.`); return; }
    setBusy(true); setError('');
    const res = await api.tribeAdminIncreaseSeats(dep.id, n, rooms);
    setBusy(false);
    if (!res.success) { setError(res.error || 'Could not save.'); return; }
    setOpen(false);
    onDone(res);
  };

  if (hidden) return null;
  return (
    <div className="mt-1" onClick={stop} data-testid={`seats-full-${dep.code}`}>
      {full ? (
        <span className="badge rounded-pill" style={{ background: '#FEE2E2', color: '#B91C1C' }}>Trip full · {taken}/{max}</span>
      ) : (
        <span className="badge rounded-pill" style={{ background: '#FEF3C7', color: '#B45309' }} title="The rooms held do not have beds for every seat, so these seats show as Not available on the trip page">
          {needRooms} seat{needRooms === 1 ? '' : 's'} need rooms
        </span>
      )}
      {full && !canGrow ? (
        <div className="text-muted" style={{ fontSize: '11.5px' }}>Maximum {MAX_SEATS} seats reached.</div>
      ) : (
        <button type="button" className={`btn btn-sm ${full ? 'btn-outline-danger' : 'btn-outline-warning text-dark'} d-inline-flex align-items-center ms-1 py-0 px-2`} style={{ gap: 4, fontSize: '12px' }} onClick={start}>
          <Plus size={13} /> {full ? 'Increase seats' : 'Add rooms'}
        </button>
      )}

      {open && (
        <div
          role="dialog" aria-modal="true" aria-label="Increase seats and hotel rooms"
          onClick={close}
          style={{ position: 'fixed', inset: 0, zIndex: 1080, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, cursor: 'default' }}
        >
          <div className="bg-white rounded-4 shadow-lg" onClick={stop} style={{ width: '100%', maxWidth: 620, maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', padding: '22px 24px' }}>
            <div className="d-flex align-items-start justify-content-between mb-2" style={{ gap: 12 }}>
              <div>
                <h5 className="fw-bold mb-1">{full ? 'Increase seats' : 'Add rooms for the grey seats'}</h5>
                <div className="text-muted small">{dep.title} · {dep.code} · {seatsTaken} of {max} seats booked</div>
                {!full && (
                  <div className="small mt-1" style={{ color: '#92400E' }}>
                    {needRooms} seat{needRooms === 1 ? '' : 's'} show{needRooms === 1 ? 's' : ''} as "Not available" on the trip page because the rooms held have no free beds for {needRooms === 1 ? 'it' : 'them'}.
                    Travellers who book a private room use a whole room.
                  </div>
                )}
              </div>
              <button type="button" className="btn btn-sm btn-light rounded-circle" onClick={close} aria-label="Close"><X size={16} /></button>
            </div>

            <div className="mb-3">
              <label className="form-label small fw-semibold" htmlFor={`inc-seats-${dep.id}`}>{full ? `New number of seats (up to ${MAX_SEATS})` : `Number of seats (keep ${max}, or raise up to ${seatCap})`}</label>
              <input id={`inc-seats-${dep.id}`} type="number" min={max} max={seatCap} step="1" className="form-control" style={{ maxWidth: 160 }} value={seats} onChange={(e) => setSeats(e.target.value)} autoFocus />
            </div>

            <div className="fw-semibold small mb-1 d-flex align-items-center" style={{ gap: 6 }}><BedDouble size={15} /> Hotel rooms</div>
            {loading ? <div className="text-muted small py-3">Loading the hotel's rooms…</div> : !detail ? null : (
              <>
                <div className="text-muted mb-2" style={{ fontSize: '12.5px' }}>
                  {detail.hotel?.name || dep.hotel_name}: free beds left in the rooms already held: <strong>{placesLeft}</strong>.
                  {seatsValid && <> For {n} seats you need beds for <strong>{bedsNeeded}</strong> more {bedsNeeded === 1 ? 'person' : 'people'}.</>}
                  {' '}A room takes 2 people when they share, 1 when private.
                </div>
                {types.length === 0 ? <Notice kind="warn">This hotel has no active room types to hold.</Notice> : (
                  <div className="border rounded-3 mb-2">
                    {types.map((rt, i) => {
                      const needPrice = !rt.block?.room_price;
                      return (
                        <div key={rt.room_type_id} className={`d-flex flex-wrap align-items-center ${i ? 'border-top' : ''}`} style={{ gap: 10, padding: '10px 12px' }}>
                          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                            <div className="fw-semibold small">{rt.room_type_name}</div>
                            <div className="text-muted" style={{ fontSize: '11.5px' }}>
                              Held now: {rt.held_by_this_departure} · can add up to {rt.canAdd}
                              {rt.block?.room_price ? ` · room price ${inr(rt.block.room_price)} for the stay` : ''}
                            </div>
                          </div>
                          <div>
                            <label className="form-label mb-0" style={{ fontSize: '11px' }} htmlFor={`inc-add-${rt.room_type_id}`}>Add rooms</label>
                            <input
                              id={`inc-add-${rt.room_type_id}`} type="number" min="0" max={rt.canAdd} step="1" className="form-control form-control-sm" style={{ width: 90 }}
                              disabled={rt.canAdd < 1} value={adds[rt.room_type_id] ?? ''} placeholder="0"
                              onChange={(e) => { setTouched(true); setAdds((a) => ({ ...a, [rt.room_type_id]: e.target.value })); }}
                            />
                          </div>
                          {needPrice && Number(adds[rt.room_type_id]) > 0 && (
                            <div>
                              <label className="form-label mb-0" style={{ fontSize: '11px' }} htmlFor={`inc-price-${rt.room_type_id}`}>Room price for the stay (₹)</label>
                              <input
                                id={`inc-price-${rt.room_type_id}`} type="number" min="1" step="1" className="form-control form-control-sm" style={{ width: 140 }}
                                value={prices[rt.room_type_id] ?? ''} placeholder="Final, incl. taxes"
                                onChange={(e) => setPrices((p) => ({ ...p, [rt.room_type_id]: e.target.value }))}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {seatsValid && (short > 0 ? (
                  <Notice kind="warn"><TriangleAlert size={14} className="me-1" />Still short of beds for {short} {short === 1 ? 'person' : 'people'}. Those seats will show as "Not available" until more rooms are held.</Notice>
                ) : (
                  <Notice kind="ok"><CheckCircle2 size={14} className="me-1" />Enough beds for {n} seats when travellers share.{bedsAdded > 0 ? ` Adding beds for ${bedsAdded}.` : ''}</Notice>
                ))}
              </>
            )}

            {error && <Notice kind="error">{error}</Notice>}
            <div className="d-flex justify-content-end" style={{ gap: 8 }}>
              <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={close}>Cancel</button>
              <button type="button" className="btn btn-dark" disabled={busy || loading || !seatsOk} onClick={save}>{busy ? 'Saving…' : 'Save seats and rooms'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

/**
 * Business-rule settings. Everyone on this screen can see them; only Super Admin can save (checked on the server).
 * PDF handover §6: adults 18+ only for launch (the age can be raised, never lowered below 18).
 * Family Booking is not in the PDF, so it is off unless Super Admin switches it on.
 */
function TribeSettingsCard() {
  const [data, setData] = useState(null);
  const [minAge, setMinAge] = useState('18');
  const [family, setFamily] = useState('0');
  const [commission, setCommission] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true; // ignore a late response after unmount, so it can never overwrite what the user typed
    api.tribeAdminSettingsGet().then((r) => {
      if (alive && r.success) { setData(r); setMinAge(r.settings.stranger_min_age || '18'); setFamily(r.settings.family_booking_enabled || '0'); setCommission(r.settings.influencer_commission_default || ''); }
    });
    return () => { alive = false; };
  }, []);
  if (!data) return null;
  const s = data.settings;
  const changed = String(minAge) !== String(s.stranger_min_age) || String(family) !== String(s.family_booking_enabled) || String(commission) !== String(s.influencer_commission_default || '');
  const save = async () => {
    setBusy(true); setErr(''); setMsg('');
    const r = await api.tribeAdminSettingsSave({ stranger_min_age: minAge, family_booking_enabled: family, ...(commission !== '' ? { influencer_commission_default: commission } : {}) });
    setBusy(false);
    if (r.success) { setData((d) => ({ ...d, settings: r.settings })); setMsg('Saved.'); } else setErr(r.error || 'Could not save.');
  };
  return (
    <div className="card border-0 shadow-sm rounded-4 mb-3">
      <div className="card-body d-flex flex-wrap align-items-end justify-content-between" style={{ gap: 12, padding: '14px 18px' }}>
        <div style={{ minWidth: 0 }}>
          <div className="fw-bold small mb-1">Stranger Trips business rules</div>
          <div className="text-muted" style={{ fontSize: '12.5px' }}>
            Travellers must be <span className="fw-semibold text-dark">{s.stranger_min_age}+</span> on the start date
            {' · '}Family Booking: {s.family_booking_enabled === '1' ? <span className="fw-semibold text-success">ON</span> : <span className="fw-semibold">OFF</span>} (not part of the PDF handover)
            {' · '}Influencer commission: <span className="fw-semibold text-dark">{s.influencer_commission_default ? `${inr(s.influencer_commission_default)} per confirmed booking` : 'not set'}</span>
          </div>
        </div>
        {data.can_edit ? (
          <div className="d-flex align-items-end flex-wrap" style={{ gap: 8 }}>
            <div>
              <label className="form-label small mb-1" htmlFor="tribe-min-age">Minimum traveller age</label>
              <input id="tribe-min-age" type="number" min="18" max="99" step="1" className="form-control form-control-sm" style={{ width: 120 }} value={minAge} onChange={(e) => setMinAge(e.target.value)} />
            </div>
            <div>
              <label className="form-label small mb-1" htmlFor="tribe-family">Family Booking</label>
              <select id="tribe-family" className="form-select form-select-sm" style={{ width: 120 }} value={family} onChange={(e) => setFamily(e.target.value)}>
                <option value="0">Off</option>
                <option value="1">On</option>
              </select>
            </div>
            <div>
              <label className="form-label small mb-1" htmlFor="tribe-inf-commission">Influencer ₹ per booking</label>
              <input id="tribe-inf-commission" type="number" min="0" step="1" className="form-control form-control-sm" style={{ width: 140 }} placeholder="Not set" value={commission} onChange={(e) => setCommission(e.target.value)} />
            </div>
            <button type="button" className="btn btn-sm btn-dark" disabled={busy || !changed} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        ) : <div className="text-muted small">Only Super Admin can change these.</div>}
        {(msg || err) && <div className={`w-100 small ${err ? 'text-danger' : 'text-success'}`}>{err || msg}</div>}
      </div>
    </div>
  );
}

function DepartureList({ onOpen, onNew }) {
  const [filter, setFilter] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await api.tribeAdminListDepartures(filter);
    if (res.success) setRows(res.departures || []);
    else setError(res.error || 'Could not load departures.');
    setLoading(false);
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  return (
    <>
      <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-1">Stranger Trips · Departures</h4>
          <div className="text-muted small">Fixed-date group trips: package price, seats, and the hotel rooms held for them.</div>
        </div>
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center" style={{ gap: 6 }} onClick={load}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button type="button" className="btn btn-dark btn-sm d-inline-flex align-items-center" style={{ gap: 6 }} onClick={onNew}>
            <Plus size={15} /> New departure
          </button>
        </div>
      </div>

      <div className="d-flex flex-wrap gap-2 mb-3">
        {FILTERS.map((f) => (
          <button
            key={f.id || 'all'}
            type="button"
            className={`btn btn-sm rounded-pill ${filter === f.id ? 'btn-dark' : 'btn-outline-secondary'}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && <Notice kind="error">{error}</Notice>}

      <div className="card border-0 shadow-sm rounded-4 overflow-hidden">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0" style={{ fontSize: '13.5px' }}>
            <thead className="table-light">
              <tr>
                <th className="ps-3">Departure</th>
                <th>Hotel</th>
                <th>Dates</th>
                <th className="text-end">Trip / person</th>
                <th className="text-center">Rooms held</th>
                <th>Bookings</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="text-center text-muted py-5">Loading…</td></tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center text-muted py-5">
                    No departures yet. Click <strong>New departure</strong> to create the first one.
                  </td>
                </tr>
              ) : rows.map((d) => (
                <tr key={d.id} style={{ cursor: 'pointer' }} onClick={() => onOpen(d.id)}>
                  <td className="ps-3">
                    <div className="fw-semibold">{d.title}</div>
                    <div className="text-muted" style={{ fontSize: '12px' }}>
                      {d.code}{d.captain_name ? ` · Captain: ${d.captain_name}` : ''}
                    </div>
                  </td>
                  <td>{d.hotel_name || d.hotel_id}</td>
                  <td>
                    <div>{fmtDay(d.start_date)}</div>
                    <div className="text-muted" style={{ fontSize: '12px' }}>{d.nights} night{d.nights === 1 ? '' : 's'} · to {fmtDay(d.end_date)}</div>
                  </td>
                  <td className="text-end">{inr(d.trip_price_per_person)}</td>
                  <td className="text-center">
                    {d.rooms_held}
                    {d.release_reminder_due && (
                      <span className="ms-1 text-warning" title="Room release reminder date reached"><TriangleAlert size={14} /></span>
                    )}
                  </td>
                  <td data-testid={`list-bookings-${d.code}`}>
                    {(() => { const c = d.booking_counts || {}; return (
                      <>
                        <div className="fw-semibold">{c.travellers || 0} traveller{c.travellers === 1 ? '' : 's'}{d.max_travellers ? ` / ${d.max_travellers} seats` : ''}</div>
                        <IncreaseSeats dep={d} taken={c.travellers || 0} seatsLeft={d.seats_left} onDone={load} />
                        <div className="d-flex flex-wrap gap-1 mt-1">
                          {c.to_verify > 0 && <span className="badge rounded-pill" style={{ background: '#DBEAFE', color: '#1D4ED8' }}>{c.to_verify} to verify</span>}
                          {c.awaiting_payment > 0 && <span className="badge rounded-pill" style={{ background: '#FEF3C7', color: '#B45309' }}>{c.awaiting_payment} unpaid</span>}
                          {c.confirmed > 0 && <span className="badge rounded-pill" style={{ background: '#DCFCE7', color: '#15803D' }}>{c.confirmed} confirmed</span>}
                        </div>
                      </>
                    ); })()}
                  </td>
                  <td><StatusBadge status={d.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Create / edit form
// ---------------------------------------------------------------------------

const EMPTY_FORM = {
  title: '', description: '', package_id: '', hotel_id: '', captain_id: '', start_date: '', end_date: '',
  trip_price_per_person: '', max_travellers: '', booking_close_date: '', room_release_reminder_date: '', internal_notes: '',
  // Trip page content (PDF §5): photo gallery, highlights, day-by-day itinerary, included / not included, pickup, policies
  gallery: [], itinerary: [], highlights: '', inclusions: '', exclusions: '', pickup_info: '', policies: '',
};
const TEXT_KEYS = ['title', 'description', 'package_id', 'hotel_id', 'captain_id', 'start_date', 'end_date', 'trip_price_per_person', 'max_travellers', 'booking_close_date', 'room_release_reminder_date', 'internal_notes'];

function toForm(dep) {
  const f = { ...EMPTY_FORM, gallery: [], itinerary: [] };
  if (!dep) return f;
  TEXT_KEYS.forEach((k) => { const v = dep[k]; f[k] = v === null || v === undefined ? '' : String(v); });
  const c = dep.content || {};
  f.gallery = [...(c.gallery || [])];
  f.itinerary = (c.itinerary || []).map((d) => ({ title: d.title || '', details: d.details || '' }));
  f.highlights = (c.highlights || []).join('\n');
  f.inclusions = (c.inclusions || []).join('\n');
  f.exclusions = (c.exclusions || []).join('\n');
  f.pickup_info = c.pickup_info || '';
  f.policies = c.policies || '';
  return f;
}

const COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const COVER_MAX_MB = 5;

const MAX_PHOTOS = 50;

/**
 * Trip photos: pick many photos from the device at once (existing upload_image action), or paste a web address.
 * Reorder with the arrows; the first photo is the cover shown on the trip list. Up to MAX_PHOTOS per trip.
 */
function GalleryField({ value, onChange }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState('');
  const [err, setErr] = useState('');
  const [link, setLink] = useState('');
  const photos = value || [];

  const pick = async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = ''; // allow choosing the same files again
    if (!files.length) return;
    setErr('');
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) { setErr(`A trip can have at most ${MAX_PHOTOS} photos.`); return; }
    const bad = files.filter((f) => !COVER_TYPES.includes(f.type) || f.size > COVER_MAX_MB * 1024 * 1024);
    const ok = files.filter((f) => !bad.includes(f));
    const good = ok.slice(0, room);
    const added = [];
    for (let i = 0; i < good.length; i++) {
      setUploading(`Uploading ${i + 1} of ${good.length}…`);
      let url = '';
      try { url = await api.uploadImage(good[i]); } catch { url = ''; }
      // uploadImage falls back to an inline "data:" image when the server upload fails; that is not a usable address
      if (url && !url.startsWith('data:') && url.length <= 500) added.push(url); else bad.push(good[i]);
    }
    setUploading('');
    if (added.length) onChange([...photos, ...added.filter((u) => !photos.includes(u))]);
    const msgs = [];
    if (bad.length) msgs.push(`${bad.length} file(s) not added: only JPG, PNG or WebP up to ${COVER_MAX_MB} MB, and the upload must succeed.`);
    if (ok.length > good.length) msgs.push(`Only ${room} more photo(s) fit (maximum ${MAX_PHOTOS}).`);
    setErr(msgs.join(' '));
  };
  const addLink = () => {
    const u = link.trim();
    if (!/^(https?:\/\/|\/)\S+$/i.test(u)) { setErr('Paste a web address starting with https://'); return; }
    if (photos.length >= MAX_PHOTOS) { setErr(`A trip can have at most ${MAX_PHOTOS} photos.`); return; }
    if (!photos.includes(u)) onChange([...photos, u]);
    setLink(''); setErr('');
  };
  const move = (i, d) => { const n = [...photos]; [n[i], n[i + d]] = [n[i + d], n[i]]; onChange(n); };

  return (
    <div>
      <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
        <label className="form-label small fw-semibold mb-0" htmlFor="tribe-photo-link">Trip photos <span className="text-muted fw-normal">({photos.length} of up to {MAX_PHOTOS}; the first one is the cover)</span></label>
        <div className="d-flex flex-wrap gap-2">
          <input ref={fileRef} type="file" multiple accept={COVER_TYPES.join(',')} className="d-none" onChange={pick} aria-label="Upload trip photos from device" data-testid="tribe-image-file" />
          <button type="button" className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-2" onClick={() => fileRef.current && fileRef.current.click()} disabled={!!uploading || photos.length >= MAX_PHOTOS}>
            {uploading ? <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" /> : <Upload size={15} />}
            {uploading || 'Add photos from device'}
          </button>
        </div>
      </div>
      <div className="d-flex flex-wrap gap-2 mb-2">
        <input id="tribe-photo-link" className="form-control form-control-sm" style={{ flex: '1 1 240px', minWidth: 0 }} value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }} placeholder="…or paste a photo web address (https://…)" maxLength={500} />
        <button type="button" className="btn btn-sm btn-outline-dark" onClick={addLink} disabled={!link.trim()}>Add link</button>
      </div>
      <div className="form-text mt-0 mb-2">Select several photos at once. JPG, PNG or WebP, up to {COVER_MAX_MB} MB each.</div>
      {err && <div className="small text-danger mb-2" role="alert">{err}</div>}
      {photos.length > 0 && (
        <div className="d-flex flex-wrap gap-2" data-testid="tribe-gallery">
          {photos.map((u, i) => (
            <div key={u} className="rounded-3 border bg-white" style={{ width: 136, padding: 4 }} data-testid="tribe-gallery-item">
              <div className="position-relative">
                <img src={u} alt={`Trip photo ${i + 1}`} className="rounded-2 d-block" style={{ width: '100%', height: 78, objectFit: 'cover', background: '#F1F5F9' }} onError={(e) => { e.currentTarget.style.opacity = '0.2'; }} />
                {i === 0 && <span className="position-absolute badge bg-dark" style={{ top: 4, left: 4, fontSize: 10 }}>Cover</span>}
              </div>
              <div className="d-flex justify-content-between align-items-center mt-1">
                <div className="btn-group btn-group-sm">
                  <button type="button" className="btn btn-light py-0 px-2" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move photo ${i + 1} earlier`}>‹</button>
                  <button type="button" className="btn btn-light py-0 px-2" disabled={i === photos.length - 1} onClick={() => move(i, 1)} aria-label={`Move photo ${i + 1} later`}>›</button>
                </div>
                <button type="button" className="btn btn-sm btn-link text-danger p-0" onClick={() => onChange(photos.filter((x) => x !== u))} aria-label={`Remove photo ${i + 1}`}><X size={15} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Day-by-day itinerary (PDF §5 / §9). */
function ItineraryField({ value, onChange }) {
  const days = value || [];
  const upd = (i, k, v) => onChange(days.map((d, j) => (j === i ? { ...d, [k]: v } : d)));
  const move = (i, d) => { const n = [...days]; [n[i], n[i + d]] = [n[i + d], n[i]]; onChange(n); };
  return (
    <div>
      <div className="d-flex align-items-center justify-content-between mb-2">
        <span className="form-label small fw-semibold mb-0">Day-by-day itinerary</span>
        <button type="button" className="btn btn-sm btn-outline-dark d-inline-flex align-items-center gap-1" onClick={() => onChange([...days, { title: '', details: '' }])} disabled={days.length >= 31}><Plus size={14} /> Add day</button>
      </div>
      {days.length === 0 && <div className="text-muted small">No itinerary yet. Click <strong>Add day</strong>.</div>}
      {days.map((d, i) => (
        <div key={i} className="rounded-3 mb-2" style={{ border: '1px solid #E5E7EB', padding: '10px 12px' }} data-testid="tribe-itin-day">
          <div className="d-flex align-items-center gap-2 mb-2">
            <span className="badge rounded-pill bg-dark">Day {i + 1}</span>
            <input className="form-control form-control-sm" value={d.title} onChange={(e) => upd(i, 'title', e.target.value)} maxLength={150} placeholder="e.g. Arrival, welcome dinner on the beach" aria-label={`Day ${i + 1} title`} />
            <div className="btn-group btn-group-sm flex-shrink-0">
              <button type="button" className="btn btn-light" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move day ${i + 1} up`}>↑</button>
              <button type="button" className="btn btn-light" disabled={i === days.length - 1} onClick={() => move(i, 1)} aria-label={`Move day ${i + 1} down`}>↓</button>
              <button type="button" className="btn btn-light text-danger" onClick={() => onChange(days.filter((_, j) => j !== i))} aria-label={`Remove day ${i + 1}`}><X size={14} /></button>
            </div>
          </div>
          <textarea className="form-control form-control-sm" rows={2} value={d.details} onChange={(e) => upd(i, 'details', e.target.value)} maxLength={3000} placeholder="What happens this day: activities, meals, free time…" aria-label={`Day ${i + 1} details`} />
        </div>
      ))}
    </div>
  );
}

function DepartureForm({ departure, options, hotelLocked, readOnly, onSaved }) {
  const [form, setForm] = useState(() => toForm(departure));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  useEffect(() => { setForm(toForm(departure)); }, [departure]);
  // A success message only stays for a few seconds, so it is never left over after later changes
  useEffect(() => {
    if (!saved) return undefined;
    const t = setTimeout(() => setSaved(''), 4000);
    return () => clearTimeout(t);
  }, [saved]);

  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setSaved(''); };
  const [copying, setCopying] = useState(false);
  const [copyMsg, setCopyMsg] = useState('');
  const copyFromPackage = async () => {
    const hasContent = form.gallery.length || form.itinerary.length || form.highlights || form.inclusions || form.exclusions || form.policies;
    if (hasContent && !window.confirm('Replace the photos, itinerary, highlights, included / not included and policies in this form with those of the linked package?')) return;
    setCopying(true); setError(''); setCopyMsg('');
    const r = await api.tribeAdminPackageContent(form.package_id);
    setCopying(false);
    if (!r.success) { setError(r.error || 'Could not read the package.'); return; }
    const c = r.content;
    setForm((f) => ({
      ...f,
      gallery: c.gallery, itinerary: c.itinerary.map((d) => ({ title: d.title, details: d.details })),
      highlights: c.highlights.join('\n'), inclusions: c.inclusions.join('\n'), exclusions: c.exclusions.join('\n'),
      policies: c.policies || f.policies, description: f.description || c.description,
    }));
    setSaved('');
    setCopyMsg(`Copied from "${r.package.name}": ${c.gallery.length} photo(s), ${c.itinerary.length} day(s). Check it, then click Save.`);
  };
  const minDate = nextDay(options?.today_ist);
  const defaultClose = form.start_date ? (() => { const d = new Date(`${form.start_date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 3); return d.toISOString().slice(0, 10); })() : ''; // PDF §10: 3 days before

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const res = await api.tribeAdminSaveDeparture(departure ? { id: departure.id, ...form } : form);
    setSaving(false);
    if (!res.success) { setError(res.error || 'Could not save.'); return; }
    setSaved(departure ? 'Changes saved.' : 'Departure created.');
    onSaved(res);
  };

  const hotels = options?.hotels || [];
  const packages = options?.packages || [];
  const captains = options?.captains || [];

  return (
    <form onSubmit={submit} className="card border-0 shadow-sm rounded-4 mb-4">
      <div className="card-body" style={{ padding: '20px 22px' }}>
        <h6 className="fw-bold mb-3 d-flex align-items-center" style={{ gap: 8 }}><CalendarDays size={17} /> Trip details</h6>
        {error && <Notice kind="error">{error}</Notice>}
        {saved && <Notice kind="ok">{saved}</Notice>}
        <fieldset disabled={readOnly || saving}>
          <div className="row g-3">
            <div className="col-md-8">
              <label className="form-label small fw-semibold" htmlFor="tribe-title">Trip title</label>
              <input id="tribe-title" className="form-control" value={form.title} onChange={set('title')} maxLength={150} placeholder="e.g. Goa Monsoon Tribe – North Goa" required />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold" htmlFor="tribe-pkg">Linked trip package (optional)</label>
              <select id="tribe-pkg" className="form-select" value={form.package_id} onChange={set('package_id')}>
                <option value="">— None —</option>
                {packages.map((p) => <option key={p.id} value={p.id}>{p.name}{p.status && p.status !== 'published' ? ` (${p.status})` : ''}</option>)}
              </select>
            </div>

            <div className="col-md-6">
              <label className="form-label small fw-semibold" htmlFor="tribe-hotel">Hotel</label>
              <select id="tribe-hotel" className="form-select" value={form.hotel_id} onChange={set('hotel_id')} disabled={hotelLocked} required>
                <option value="">Choose a hotel…</option>
                {hotels.map((h) => (
                  <option key={h.id} value={h.id}>{h.name}{h.city ? ` – ${h.city}` : ''}{h.is_available ? '' : ' (unavailable)'}</option>
                ))}
              </select>
              {hotelLocked && <div className="form-text">Release all held rooms before changing the hotel.</div>}
            </div>
            <div className="col-6 col-md-3">
              <label className="form-label small fw-semibold" htmlFor="tribe-start">Start (check-in)</label>
              <input id="tribe-start" type="date" className="form-control" value={form.start_date} min={minDate} onChange={set('start_date')} required />
            </div>
            <div className="col-6 col-md-3">
              <label className="form-label small fw-semibold" htmlFor="tribe-end">End (check-out)</label>
              <input id="tribe-end" type="date" className="form-control" value={form.end_date} min={form.start_date ? nextDay(form.start_date) : minDate} onChange={set('end_date')} required />
            </div>

            <div className="col-md-4">
              <label className="form-label small fw-semibold" htmlFor="tribe-price">Trip price per person (₹, without the room)</label>
              <input id="tribe-price" type="number" min="0" step="1" className="form-control" value={form.trip_price_per_person} onChange={set('trip_price_per_person')} placeholder="e.g. 9999" />
              <div className="form-text">Final, incl. taxes. The room is added: private = full room price, shared = half (set per room type below).</div>
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold" htmlFor="tribe-max">Maximum group size (seats)</label>
              <input id="tribe-max" type="number" min="1" max={MAX_SEATS} step="1" className="form-control" value={form.max_travellers} onChange={set('max_travellers')} placeholder="e.g. 12" />
              <div className="form-text">Needed before publishing. Up to {MAX_SEATS}; when the trip is full you can increase it.</div>
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold" htmlFor="tribe-close">Bookings close on (optional)</label>
              <input id="tribe-close" type="date" className="form-control" value={form.booking_close_date} max={form.start_date || undefined} onChange={set('booking_close_date')} />
              <div className="form-text">{defaultClose ? `Empty = ${fmtDay(defaultClose)} (3 days before departure).` : 'Empty = 3 days before departure.'}</div>
            </div>

            <div className="col-md-4">
              <label className="form-label small fw-semibold" htmlFor="tribe-reminder">Room release reminder (optional)</label>
              <input id="tribe-reminder" type="date" className="form-control" value={form.room_release_reminder_date} max={form.start_date || undefined} onChange={set('room_release_reminder_date')} />
              <div className="form-text">Reminder only. Rooms are never released automatically.</div>
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold" htmlFor="tribe-captain">Trip Captain (optional)</label>
              <select id="tribe-captain" className="form-select" value={form.captain_id} onChange={set('captain_id')}>
                <option value="">— No captain assigned —</option>
                {captains.map((c) => (
                  <option key={c.id} value={c.id}>{c.full_name} (@{c.instagram_handle}){c.city ? ` · ${c.city}` : ''}</option>
                ))}
              </select>
              <div className="form-text">Approved influencers/captains. Sees full group roster in Captain Portal.</div>
            </div>

            <div className="col-md-6">
              <label className="form-label small fw-semibold" htmlFor="tribe-desc">Description for travellers</label>
              <textarea id="tribe-desc" className="form-control" rows={4} value={form.description} onChange={set('description')} maxLength={5000} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold" htmlFor="tribe-notes">Internal notes (staff only)</label>
              <textarea id="tribe-notes" className="form-control" rows={4} value={form.internal_notes} onChange={set('internal_notes')} maxLength={5000} />
            </div>

            <div className="col-12 pt-3" style={{ borderTop: '1px solid #EEF2F7' }}>
              <div className="d-flex align-items-center justify-content-between flex-wrap gap-2">
                <div>
                  <div className="fw-bold">Trip page for travellers</div>
                  <div className="text-muted small">Photos and details shown on the trip page, like a normal trip package.</div>
                </div>
                <button type="button" className="btn btn-sm btn-outline-primary" disabled={!form.package_id || copying} onClick={copyFromPackage} title={form.package_id ? '' : 'Choose a linked trip package above first'}>
                  {copying ? 'Copying…' : 'Copy from linked package'}
                </button>
              </div>
              {copyMsg && <div className="small text-success mt-1">{copyMsg}</div>}
            </div>
            <div className="col-12">
              <GalleryField value={form.gallery} onChange={(g) => { setForm((f) => ({ ...f, gallery: g })); setSaved(''); }} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold" htmlFor="tribe-highlights">Highlights (one per line)</label>
              <textarea id="tribe-highlights" className="form-control" rows={4} value={form.highlights} onChange={set('highlights')} placeholder={'Sunset cruise on the Mandovi\nBeach bonfire night'} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold" htmlFor="tribe-pickup">Pickup and meeting point</label>
              <textarea id="tribe-pickup" className="form-control" rows={4} value={form.pickup_info} onChange={set('pickup_info')} maxLength={2000} placeholder="e.g. Pickup from Madgaon station or Goa airport at 11:00" />
            </div>
            <div className="col-12">
              <ItineraryField value={form.itinerary} onChange={(it) => { setForm((f) => ({ ...f, itinerary: it })); setSaved(''); }} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold" htmlFor="tribe-inclusions">What is included (one per line)</label>
              <textarea id="tribe-inclusions" className="form-control" rows={4} value={form.inclusions} onChange={set('inclusions')} placeholder={'3 nights stay (shared room)\nBreakfast and dinner\nTrip captain'} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold" htmlFor="tribe-exclusions">Not included (one per line)</label>
              <textarea id="tribe-exclusions" className="form-control" rows={4} value={form.exclusions} onChange={set('exclusions')} placeholder={'Flights and trains to Goa\nPersonal expenses'} />
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold" htmlFor="tribe-policies">Cancellation and trip policies</label>
              <textarea id="tribe-policies" className="form-control" rows={3} value={form.policies} onChange={set('policies')} maxLength={5000} placeholder="Shown to travellers before they book." />
            </div>
          </div>
        </fieldset>
        {!readOnly && (
          <div className="d-flex justify-content-end mt-3">
            <button type="submit" className="btn btn-dark d-inline-flex align-items-center" style={{ gap: 6 }} disabled={saving}>
              <Save size={15} /> {saving ? 'Saving…' : departure ? 'Save changes' : 'Create draft'}
            </button>
          </div>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Rooms held (blocks)
// ---------------------------------------------------------------------------

/**
 * Module 2: live room cost for the whole stay (from the hotel booking engine: nightly / weekend / date-override
 * rates, markup, GST; no platform fee) and the "Room price confirmed" tick. A tick only counts while the
 * live cost still equals the confirmed cost.
 */
function PriceCell({ row, cancelled, published, onDetail, familyOn }) {
  const p = row.price;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!p) return <td className="text-center text-muted" style={{ minWidth: 150 }}>—</td>;
  const toggle = async (e) => {
    const want = e.target.checked;
    setBusy(true);
    setError('');
    const res = await api.tribeAdminConfirmBlockPrice(row.block.id, want);
    setBusy(false);
    if (!res.success) { setError(res.error || 'Could not save.'); return; }
    onDetail(res);
  };
  const breakdown = `Room nights ${inr(p.room_nights_subtotal)} + markup ${inr(p.markup_amount)} + GST ${inr(p.gst)} (${p.gst_rate_effective}%). Excludes the ₹250 hotel-booking platform fee.`;
  return (
    <td style={{ minWidth: 150 }}>
      {p.error ? (
        <div className="text-danger" style={{ fontSize: '12px' }}>{p.error}</div>
      ) : (
        <>
          <div className="fw-semibold" title={breakdown}>{inr(p.live_room_cost)}</div>
          <div className="text-muted" style={{ fontSize: '11.5px' }}>per room · {p.nights} night{p.nights === 1 ? '' : 's'} · {p.priced_for_adults} adults</div>
        </>
      )}
      {familyOn && <div className="form-check mt-1 mb-0">
        <input
          className="form-check-input" type="checkbox" id={`price-ok-${row.room_type_id}`}
          checked={!!p.confirmed} onChange={toggle}
          disabled={busy || cancelled || !!p.error || (published && p.confirmed)}
          aria-label={`Room price confirmed for ${row.room_type_name}`}
        />
        <label className="form-check-label" htmlFor={`price-ok-${row.room_type_id}`} style={{ fontSize: '12px' }}>Price confirmed</label>
      </div>}
      {familyOn && p.stale && <div style={{ fontSize: '11.5px', color: '#B45309' }}>Price changed from {inr(p.confirmed_room_cost)}. Confirm again.</div>}
      {error && <div className="text-danger" style={{ fontSize: '11.5px' }}>{error}</div>}
    </td>
  );
}

function RoomRow({ row, departureId, canChangeRooms, cancelled, published, onDetail, familyOn }) {
  const held = row.held_by_this_departure;
  const [rooms, setRooms] = useState(String(held));
  const [roomPrice, setRoomPrice] = useState(row.block?.room_price ?? '');
  const [cost, setCost] = useState(row.block?.hotel_cost_per_night ?? '');
  const [notes, setNotes] = useState(row.block?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Refresh the boxes only when the server sends a new version of this row (not on first display,
  // so nothing typed straight away is overwritten)
  const lastRow = useRef(row);
  useEffect(() => {
    if (lastRow.current === row) return;
    lastRow.current = row;
    setRooms(String(row.held_by_this_departure));
    setRoomPrice(row.block?.room_price ?? '');
    setCost(row.block?.hotel_cost_per_night ?? '');
    setNotes(row.block?.notes ?? '');
  }, [row]);

  // After the start date (or for inactive room types) rooms can only be given back, not added
  const canAdd = canChangeRooms && row.room_type_active && !cancelled;
  const maxRooms = canAdd ? (row.max_holdable ?? held) : held;
  const editable = !cancelled && (canAdd || held > 0);
  const n = rooms === '' ? NaN : Number(rooms);
  const changed = n !== held
    || String(roomPrice ?? '') !== String(row.block?.room_price ?? '')
    || String(cost ?? '') !== String(row.block?.hotel_cost_per_night ?? '')
    || String(notes ?? '') !== String(row.block?.notes ?? '');

  const save = async () => {
    if (!Number.isInteger(n) || n < 0) { setError('Enter a whole number of rooms.'); return; }
    if (n < held && !window.confirm(`Release ${held - n} room(s) of "${row.room_type_name}" back to the hotel for normal sale?`)) return;
    setBusy(true);
    setError('');
    const res = await api.tribeAdminSaveBlock({ departure_id: departureId, room_type_id: row.room_type_id, rooms: n, room_price: roomPrice, hotel_cost_per_night: cost, notes });
    setBusy(false);
    if (!res.success) { setError(res.error || 'Could not save.'); return; }
    onDetail(res);
  };

  return (
    <tr>
      <td className="ps-3" style={{ minWidth: 200 }}>
        <div className="fw-semibold">{row.room_type_name}</div>
        <div className="text-muted" style={{ fontSize: '12px' }}>
          Up to {row.max_adults} adult{row.max_adults === 1 ? '' : 's'} + {row.max_children} child{row.max_children === 1 ? '' : 'ren'} (max {row.max_occupancy}) · {inr(row.selling_price_per_night)}/night
        </div>
        {!row.room_type_active && <div className="text-danger" style={{ fontSize: '12px' }}>Room type inactive or on stop-sell</div>}
        {error && <div className="text-danger mt-1" style={{ fontSize: '12px' }}>{error}</div>}
      </td>
      <td className="text-center">{row.total_rooms}</td>
      <td className="text-center fw-semibold">{held}</td>
      <td className="text-center text-muted">{row.block ? row.block.rooms_allocated : 0}</td>
      <td className="text-center">{canAdd ? row.max_holdable : '—'}</td>
      <td style={{ minWidth: 175 }}>
        <input
          type="number" min="1" step="1" className="form-control form-control-sm" placeholder="₹ for the stay"
          value={roomPrice} onChange={(e) => setRoomPrice(e.target.value)} disabled={!editable || busy}
          aria-label={`Room price for the stay for ${row.room_type_name}`}
        />
        {roomPrice !== '' && Number(roomPrice) > 0 && row.max_adults >= 2 && <div className="text-muted mt-1" style={{ fontSize: '11.5px' }}>Shared: {inr(Number(roomPrice) / 2)} each</div>}
        {row.block && row.block.status === 'ACTIVE' && (
          <div className="text-muted mt-1" style={{ fontSize: '11.5px' }} data-testid={`places-${row.room_type_id}`}>
            {row.block.private_rooms_taken} private · {row.block.beds_taken} sharing
            {row.block.sharers_waiting > 0 && <span className="ms-1 fw-semibold" style={{ color: '#B45309' }}>· {row.block.sharers_waiting} waiting for a roommate</span>}
          </div>
        )}
      </td>
      <PriceCell row={row} cancelled={cancelled} published={published} onDetail={onDetail} familyOn={familyOn} />
      <td style={{ width: 110 }}>
        <input
          type="number" min="0" max={maxRooms} step="1" className="form-control form-control-sm"
          value={rooms} onChange={(e) => setRooms(e.target.value)} disabled={!editable || busy}
          aria-label={`Rooms to hold for ${row.room_type_name}`}
        />
      </td>
      <td style={{ minWidth: 120 }}>
        <input
          type="number" min="0" step="1" className="form-control form-control-sm" placeholder="Not set" style={{ minWidth: 100 }}
          value={cost} onChange={(e) => setCost(e.target.value)} disabled={!editable || busy}
          aria-label={`Agreed hotel price per night for ${row.room_type_name}`}
        />
      </td>
      <td style={{ minWidth: 130 }}>
        <input
          className="form-control form-control-sm" maxLength={1000} placeholder="Notes"
          value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!editable || busy}
          aria-label={`Notes for ${row.room_type_name}`}
        />
      </td>
      <td className="pe-3 text-end">
        <button type="button" className="btn btn-sm btn-dark" onClick={save} disabled={!editable || !changed || busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </td>
    </tr>
  );
}

function RoomBlocksCard({ detail, onDetail }) {
  const dep = detail.departure;
  const cancelled = dep.status === 'CANCELLED';
  return (
    <div className="card border-0 shadow-sm rounded-4 mb-4">
      <div className="card-body" style={{ padding: '20px 22px 8px' }}>
        <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
          <h6 className="fw-bold mb-0 d-flex align-items-center" style={{ gap: 8 }}><BedDouble size={17} /> Hotel rooms held for this departure</h6>
          <div className="small text-muted d-flex align-items-center" style={{ gap: 6 }}>
            <Users size={14} /> up to <strong className="text-dark" data-testid="places-total">{detail.sleeping_capacity}</strong> travellers if everyone shares · <strong className="text-dark">{detail.seats_left}</strong> seat{detail.seats_left === 1 ? '' : 's'} left to sell
          </div>
        </div>
        {cancelled ? (
          <Notice kind="info">
            This departure is cancelled. Its rooms are back on <strong>{detail.hotel?.name || 'the hotel'}</strong>'s normal sale. The numbers below are kept for your records.
          </Notice>
        ) : (
          <Notice kind="info">
            Held rooms are taken out of <strong>{detail.hotel?.name || 'the hotel'}</strong>'s normal sale for {fmtDay(dep.start_date)} to {fmtDay(dep.end_date)}.
            No booking, vendor fee, wallet entry or payout is created. The hotel cost is for your records only. Travellers pay the trip price + the room price you set (private = full, shared = half).
            {!detail.can_change_rooms && ' This departure has started, so rooms can only be released now.'}
          </Notice>
        )}
      </div>
      <div className="table-responsive">
        <table className="table align-middle mb-0" style={{ fontSize: '13px' }}>
          <thead className="table-light">
            <tr>
              <th className="ps-3">Room type</th>
              <th className="text-center">Total</th>
              <th className="text-center">Held</th>
              <th className="text-center" title="Rooms in use by booked travellers (shared rooms count once they have a traveller)">In use</th>
              <th className="text-center" title="Most rooms this departure can hold, including its own">Max</th>
              <th title="Price of ONE room for the whole stay (final, incl. taxes). A traveller pays the trip price + this for a private room, or + half of it to share with one other traveller.">Room price (stay)</th>
              <th title="WOW GOA's cost of one room for the whole stay at the hotel's live rate (nightly rates, markup, GST). For records: customers pay the package price.">Hotel cost / stay</th>
              <th>Hold</th>
              <th title="Agreed hotel price per room per night. For records only: never charged or paid.">Hotel ₹/night</th>
              <th>Notes</th>
              <th className="pe-3" />
            </tr>
          </thead>
          <tbody>
            {detail.room_types.length === 0 ? (
              <tr><td colSpan={11} className="text-center text-muted py-4">This hotel has no active room types.</td></tr>
            ) : detail.room_types.map((r) => (
              <RoomRow key={r.room_type_id} row={r} departureId={dep.id} canChangeRooms={detail.can_change_rooms} cancelled={cancelled} published={dep.status === 'PUBLISHED'} onDetail={onDetail} familyOn={!!detail.family_booking_enabled} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Module 2: Family bookings (payment approval, room numbers, cancel unpaid)
// ---------------------------------------------------------------------------

const BOOKING_TONE = {
  HELD: { bg: '#FEF3C7', fg: '#B45309' },
  PAYMENT_SUBMITTED: { bg: '#DBEAFE', fg: '#1D4ED8' },
  PAYMENT_REJECTED: { bg: '#FEE2E2', fg: '#B91C1C' },
  CONFIRMED: { bg: '#DCFCE7', fg: '#15803D' },
  EXPIRED: { bg: '#F1F5F9', fg: '#475569' },
  CANCELLED: { bg: '#F1F5F9', fg: '#475569' },
};

function RoomNoInput({ room, onDetail }) {
  const [val, setVal] = useState(room.room_no || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    const res = await api.tribeAdminSetRoomNo(room.id, val.trim());
    setBusy(false);
    if (!res.success) { setError(res.error || 'Could not save.'); return; }
    onDetail(res);
  };
  if (room.status === 'HELD') return null; // Only allow room number assignment after payment verification
  if (room.status !== 'CONFIRMED') return <span className="text-muted">{room.room_no ? `Room ${room.room_no} · ` : ''}released</span>;
  return (
    <span className="d-inline-flex align-items-center flex-wrap" style={{ gap: 6 }}>
      <input
        className="form-control form-control-sm" style={{ width: 90 }} placeholder="Room no." maxLength={20}
        value={val} onChange={(e) => setVal(e.target.value)} aria-label={`Room number for ${room.room_type_name}`}
      />
      <button type="button" className="btn btn-sm btn-outline-dark py-0" onClick={save} disabled={busy || val.trim() === (room.room_no || '')}>Set</button>
      {error && <span className="text-danger" style={{ fontSize: '12px' }}>{error}</span>}
    </span>
  );
}

function BookingAdminCard({ b, onDetail }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState(''); // '' | 'reject' | 'cancel'
  const [reason, setReason] = useState('');
  const tone = BOOKING_TONE[b.status] || BOOKING_TONE.EXPIRED;
  const closed = b.status === 'EXPIRED' || b.status === 'CANCELLED';

  const decide = async (decision) => {
    if (decision === 'approve' && !window.confirm(`Approve payment UTR ${b.payment_utr} for ${inr(b.grand_total)} and confirm ${b.booking_kind === 'STRANGER' ? 'the seat' : `${b.rooms.length} room(s)`} for ${b.lead_name}?`)) return;
    setBusy(true);
    setError('');
    const res = await api.tribeAdminBookingDecision(b.id, decision, reason.trim());
    setBusy(false);
    if (!res.success) { setError(res.error || 'Could not save.'); return; }
    setMode('');
    setReason('');
    onDetail(res);
  };
  const cancel = async () => {
    setBusy(true);
    setError('');
    const res = await api.tribeAdminCancelBooking(b.id, reason.trim());
    setBusy(false);
    if (!res.success) { setError(res.error || 'Could not cancel.'); return; }
    setMode('');
    setReason('');
    onDetail(res);
  };

  return (
    <div className="rounded-3 mb-3" style={{ border: '1px solid #E5E7EB', padding: '14px 16px', opacity: closed ? 0.7 : 1 }} data-testid={`admin-booking-${b.code}`}>
      <div className="d-flex justify-content-between align-items-start flex-wrap" style={{ gap: 8 }}>
        <div>
          <div className="fw-bold">{b.code} · {b.lead_name}</div>
          <div className="text-muted" style={{ fontSize: '12.5px' }}>
            {b.phone || 'no phone'}{b.email ? ` · ${b.email}` : ''} · booked {istStamp(b.created_at)} IST
            {b.influencer && <span className="badge rounded-pill ms-2" style={{ background: '#FCE7F3', color: '#BE185D' }} title="Booked through this influencer's link">via @{b.influencer.handle}{b.commission_amount !== null && b.commission_amount !== undefined ? ` · commission ${inr(b.commission_amount)} ${b.commission_status === 'PAID' ? '(paid)' : '(unpaid)'}` : ''}</span>}
          </div>
        </div>
        <span className="badge rounded-pill" style={{ background: tone.bg, color: tone.fg, fontSize: '11.5px', padding: '5px 10px' }}>{b.status_label}</span>
      </div>
      <div className="row g-3 mt-1" style={{ fontSize: '13px' }}>
        <div className="col-md-5">
          <div className="text-muted small">Travellers</div>
          {b.booking_kind === 'STRANGER' ? (
            <div>
              <span className="badge rounded-pill me-1" style={{ background: '#EDE9FE', color: '#6D28D9' }}>Seat · {b.room_option === 'SHARED' ? 'shared' : 'private'} room</span>
              {b.waiting_for_roommate && <span className="badge rounded-pill me-1" style={{ background: '#FEF3C7', color: '#B45309' }} title="No other traveller has joined this shared room yet. Contact them: pay the other half of the room, or cancel with a refund. Nothing is charged automatically.">Waiting for a roommate</span>}
              1 adult{b.travellers?.date_of_birth ? ` · born ${fmtDay(b.travellers.date_of_birth)} (age ${b.travellers.age_on_start} at start)` : ''}
              {(b.gender || b.city) && <div className="text-muted" style={{ fontSize: '12px' }}>{[b.gender && b.gender.charAt(0) + b.gender.slice(1).toLowerCase(), b.city].filter(Boolean).join(' · ')}</div>}
              {b.share_pref_label && <div style={{ fontSize: '12px' }}>Roommate: <strong>{b.share_pref_label}</strong>{b.travellers?.mixed_gender_consent?.at ? ` · ${istStamp(b.travellers.mixed_gender_consent.at)} IST` : ''}</div>}
              {b.waiting_for_roommate && <div style={{ fontSize: '12px', color: '#B45309' }}>No roommate yet: if nobody joins, contact them to pay the other half or cancel with a refund.</div>}
            </div>
          ) : (
            <div><span className="badge rounded-pill me-1" style={{ background: '#E0F2FE', color: '#0369A1' }}>Family</span>{b.adults} adult{b.adults === 1 ? '' : 's'}{b.infants ? `, ${b.infants} infant${b.infants === 1 ? '' : 's'} (free)` : ''}</div>
          )}
          {b.travellers?.names?.length > 0 && <div className="text-muted" style={{ fontSize: '12px' }}>{b.travellers.names.join(', ')}</div>}
          {b.preferences && <div className="mt-1"><span className="text-muted small">Preferences: </span>{b.preferences}</div>}
        </div>
        <div className="col-md-4">
          <div className="text-muted small">Rooms</div>
          {b.rooms.map((r, i) => (
            <div key={r.id} className="d-flex align-items-center flex-wrap mb-1" style={{ gap: 6 }}>
              {r.unit === 'BED' ? (
                <span>{r.room_type_name} — 1 shared bed <span className="text-muted">(roommates set in room allocation)</span></span>
              ) : (
                <>
                  <span>{i + 1}. {r.room_type_name} — {r.adults}A{r.infants ? ` + ${r.infants} inf` : ''}</span>
                  <RoomNoInput room={r} onDetail={onDetail} />
                </>
              )}
            </div>
          ))}
        </div>
        <div className="col-md-3">
          {b.price?.room_charge ? (
            <>
              <div className="d-flex justify-content-between"><span className="text-muted">Trip</span><span>{inr(b.trip_total)}</span></div>
              <div className="d-flex justify-content-between"><span className="text-muted">{b.room_option === 'SHARED' ? 'Room (half)' : 'Private room'}</span><span>{inr(b.room_total)}</span></div>
            </>
          ) : b.price?.package ? (
            <>
              <div className="d-flex justify-content-between"><span className="text-muted">Package</span><span>{inr(b.trip_total)}</span></div>
              {b.room_total > 0 && <div className="d-flex justify-content-between"><span className="text-muted">Private upgrade</span><span>{inr(b.room_total)}</span></div>}
            </>
          ) : (
            <>
              <div className="d-flex justify-content-between"><span className="text-muted">Trip</span><span>{inr(b.trip_total)}</span></div>
              <div className="d-flex justify-content-between"><span className="text-muted">Rooms</span><span>{inr(b.room_total)}</span></div>
            </>
          )}
          <div className="d-flex justify-content-between fw-bold"><span>Total</span><span>{inr(b.grand_total)}</span></div>
          {b.payment_utr && <div className="mt-1"><span className="text-muted small">UTR: </span><strong>{b.payment_utr}</strong></div>}
          {(b.status === 'HELD' || b.status === 'PAYMENT_REJECTED') && b.hold_expires_at && <div className="text-muted" style={{ fontSize: '12px' }}>Hold ends {istStamp(b.hold_expires_at)} IST</div>}
        </div>
      </div>
      {b.status_reason && <div className="text-muted mt-2" style={{ fontSize: '12.5px' }}>Note: {b.status_reason}</div>}
      {error && <div className="mt-2"><Notice kind="error">{error}</Notice></div>}
      {!closed && (
        <div className="d-flex flex-wrap mt-2" style={{ gap: 8 }}>
          {b.status === 'PAYMENT_SUBMITTED' && (
            <>
              <button type="button" className="btn btn-success btn-sm" disabled={busy} onClick={() => decide('approve')}>Approve payment &amp; rooms</button>
              <button type="button" className="btn btn-outline-danger btn-sm" disabled={busy} onClick={() => setMode(mode === 'reject' ? '' : 'reject')}>Reject payment</button>
            </>
          )}
          {(b.status === 'HELD' || b.status === 'PAYMENT_REJECTED') && (
            <button type="button" className="btn btn-outline-secondary btn-sm" disabled={busy} onClick={() => setMode(mode === 'cancel' ? '' : 'cancel')}>Cancel unpaid booking</button>
          )}
          {b.status === 'CONFIRMED' && <span className="text-muted small align-self-center">Paid. Cancellation needs the Tribe refund policy (not set yet).</span>}
        </div>
      )}
      {mode && (
        <div className="rounded-3 mt-2" style={{ background: '#FEF2F2', border: '1px solid #FECACA', padding: '10px 12px' }}>
          <label className="form-label small fw-semibold" htmlFor={`reason-${b.id}`}>{mode === 'reject' ? 'Why could the payment not be verified? (the customer sees this)' : 'Reason for cancelling (the customer sees this)'}</label>
          <textarea id={`reason-${b.id}`} className="form-control form-control-sm mb-2" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" className="btn btn-danger btn-sm" disabled={busy || reason.trim().length < 3} onClick={() => (mode === 'reject' ? decide('reject') : cancel())}>
            {mode === 'reject' ? 'Confirm rejection' : 'Confirm cancellation'}
          </button>
        </div>
      )}
    </div>
  );
}

function FamilyBookingsCard({ detail, onDetail }) {
  const list = detail.bookings || [];
  const dep = detail.departure;
  const waiting = list.filter((b) => b.status === 'PAYMENT_SUBMITTED').length;
  return (
    <div className="card border-0 shadow-sm rounded-4 mb-4">
      <div className="card-body" style={{ padding: '20px 22px' }}>
        <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
          <h6 className="fw-bold mb-0 d-flex align-items-center" style={{ gap: 8 }}><Users size={17} /> Bookings</h6>
          <div className="small text-muted">
            {detail.seats_taken} traveller{detail.seats_taken === 1 ? '' : 's'} booked{dep.max_travellers ? ` of ${dep.max_travellers}` : ''}
            {waiting > 0 && <span className="ms-2 badge rounded-pill" style={{ background: '#DBEAFE', color: '#1D4ED8' }}>{waiting} payment{waiting === 1 ? '' : 's'} to verify</span>}
          </div>
        </div>
        <div className="mb-3"><IncreaseSeats dep={dep} taken={detail.seats_taken} seatsLeft={detail.seats_left} onDone={onDetail} /></div>
        {list.length === 0 ? <div className="text-muted small">No bookings yet.</div> : list.map((b) => <BookingAdminCard key={b.id} b={b} onDetail={onDetail} />)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status actions and history
// ---------------------------------------------------------------------------

function StatusActions({ detail, onDetail, onDeleted }) {
  const dep = detail.departure;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');

  const change = async (status, why = '') => {
    setBusy(true);
    setError('');
    const res = await api.tribeAdminSetStatus(dep.id, status, why);
    setBusy(false);
    if (!res.success) {
      setError([res.error, ...(res.publish_problems || [])].filter(Boolean).join(' '));
      return;
    }
    setCancelOpen(false);
    setReason('');
    onDetail(res);
  };

  const remove = async () => {
    if (!window.confirm(`Delete the draft "${dep.title}"? Its held rooms go back to the hotel.`)) return;
    setBusy(true);
    const res = await api.tribeAdminDeleteDeparture(dep.id);
    setBusy(false);
    if (!res.success) { setError(res.error || 'Could not delete.'); return; }
    onDeleted();
  };

  if (dep.status === 'CANCELLED') {
    const why = (dep.status_reason || '').trim();
    return (
      <Notice kind="error">
        This departure was cancelled{why ? `: ${why}${/[.!?]$/.test(why) ? '' : '.'}` : '.'} All held rooms were released.
      </Notice>
    );
  }

  const problems = detail.publish_problems || [];
  return (
    <div className="mb-4">
      {error && <Notice kind="error">{error}</Notice>}
      {problems.length > 0 && (
        <Notice kind="warn">
          <div className="fw-semibold mb-1">{dep.status === 'PUBLISHED' ? 'Customers cannot book until this is fixed:' : 'Before you can publish:'}</div>
          <ul className="mb-0 ps-3">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </Notice>
      )}
      <div className="d-flex flex-wrap gap-2">
        {(dep.status === 'DRAFT' || dep.status === 'CLOSED') && (
          <button type="button" className="btn btn-success btn-sm d-inline-flex align-items-center" style={{ gap: 6 }} disabled={busy || problems.length > 0} onClick={() => change('PUBLISHED')}>
            <Send size={14} /> {dep.status === 'CLOSED' ? 'Reopen sales' : 'Publish'}
          </button>
        )}
        {dep.status === 'PUBLISHED' && (
          <>
            <button type="button" className="btn btn-outline-dark btn-sm d-inline-flex align-items-center" style={{ gap: 6 }} disabled={busy} onClick={() => change('CLOSED')}>
              <Lock size={14} /> Close sales
            </button>
            <button type="button" className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center" style={{ gap: 6 }} disabled={busy} onClick={() => change('DRAFT')}>
              <Undo2 size={14} /> Back to draft
            </button>
          </>
        )}
        <button type="button" className="btn btn-outline-danger btn-sm d-inline-flex align-items-center" style={{ gap: 6 }} disabled={busy} onClick={() => setCancelOpen((v) => !v)}>
          <Ban size={14} /> Cancel departure
        </button>
        {dep.status === 'DRAFT' && !dep.published_at && (
          <button type="button" className="btn btn-link btn-sm text-danger d-inline-flex align-items-center" style={{ gap: 6 }} disabled={busy} onClick={remove}>
            <Trash2 size={14} /> Delete draft
          </button>
        )}
      </div>
      {cancelOpen && (
        <div className="rounded-3 mt-3" style={{ background: '#FEF2F2', border: '1px solid #FECACA', padding: '12px 14px' }}>
          <label className="form-label small fw-semibold" htmlFor="tribe-cancel-reason">Reason for cancelling (saved in the history)</label>
          <textarea id="tribe-cancel-reason" className="form-control form-control-sm mb-2" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
          <div className="small text-muted mb-2">All held rooms go back to the hotel. This cannot be undone.</div>
          <button type="button" className="btn btn-danger btn-sm" disabled={busy || reason.trim().length < 3} onClick={() => change('CANCELLED', reason.trim())}>
            Confirm cancellation
          </button>
        </div>
      )}
    </div>
  );
}

function historyText(h) {
  const d = h.details || {};
  if (h.action === 'ROOMS_HELD' || h.action === 'RELEASED' || (h.entity_type === 'room_block' && h.action === 'UPDATED')) {
    const base = d.from_rooms !== undefined ? `${d.room_type || d.room_type_id}: ${d.from_rooms} → ${d.to_rooms} room(s)` : `${d.room_type || d.room_type_id || ''} ${d.rooms ? `(${d.rooms} room(s))` : ''}`;
    return [base, d.room_price ? `room price ${inr(d.room_price.from)} → ${inr(d.room_price.to)}` : '', d.reason, d.hotel_cost_per_night !== undefined ? `hotel price ${inr(d.hotel_cost_per_night)}/night` : '', d.notes_changed ? 'notes changed' : ''].filter(Boolean).join(' · ');
  }
  if (h.action === 'UPDATED') return `Changed: ${Object.keys(d).map((k) => FIELD_LABELS[k] || k).join(', ')}`;
  if (h.action === 'CREATED') return [d.code, d.title].filter(Boolean).join(' · ');
  if (h.action.startsWith('STATUS_')) return d.reason || '';
  // Module 2 events
  if (h.action === 'PRICE_CONFIRMED') return `${d.room_type}: ${inr(d.room_cost_for_stay)} per room for the stay (GST ${inr(d.gst)}, markup ${inr(d.markup)})`;
  if (h.action === 'PRICE_UNCONFIRMED') return d.room_type_id || '';
  if (h.action === 'BOOKING_HELD') {
    if (d.kind === 'STRANGER') return `${d.code} · seat, ${d.room_option === 'SHARED' ? 'shared room' : 'private room'} · ${inr(d.total)}`;
    return `${d.code} · family · ${d.adults} adult(s)${d.infants ? `, ${d.infants} infant(s)` : ''} · ${d.rooms} room(s) · ${inr(d.total)}`;
  }
  if (h.action === 'PAYMENT_SUBMITTED') return `${d.code} · UTR ${d.utr}`;
  if (h.action === 'PAYMENT_APPROVED') return `${d.code} · UTR ${d.utr} · ${inr(d.amount)} · rooms approved`;
  if (h.action === 'PAYMENT_REJECTED') return `${d.code} · UTR ${d.utr} · ${d.reason || ''}`;
  if (h.action === 'ROOM_NO_SET') return d.room_no ? `Room ${d.room_no}` : 'Room number cleared';
  if (h.action === 'CANCELLED') return [d.code, d.by ? `by ${d.by}` : '', d.reason].filter(Boolean).join(' · ');
  if (h.action === 'HOLD_EXPIRED') return d.code || '';
  return '';
}

function HistoryCard({ history }) {
  return (
    <div className="card border-0 shadow-sm rounded-4 mb-4">
      <div className="card-body" style={{ padding: '20px 22px' }}>
        <h6 className="fw-bold mb-3 d-flex align-items-center" style={{ gap: 8 }}><History size={17} /> History</h6>
        {history.length === 0 ? <div className="text-muted small">No changes yet.</div> : (
          <ul className="list-unstyled mb-0">
            {history.map((h, i) => (
              <li key={i} className="d-flex justify-content-between flex-wrap gap-2 py-2" style={{ borderTop: i ? '1px solid #F1F5F9' : 0, fontSize: '13px' }}>
                <span>
                  <strong>{HISTORY_LABELS[h.action] || h.action}</strong>
                  {historyText(h) && <span className="text-muted"> — {historyText(h)}</span>}
                </span>
                <span className="text-muted" style={{ fontSize: '12px' }}>{istStamp(h.created_at)} IST · {h.actor_role || 'staff'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Detail page
// ---------------------------------------------------------------------------

function DepartureDetail({ id, options, onBack }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    const res = await api.tribeAdminGetDeparture(id);
    if (res.success) setDetail(res);
    else setError(res.error || 'Could not load this departure.');
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (error) return (<><BackLink onBack={onBack} /><Notice kind="error">{error}</Notice></>);
  if (!detail) return (<><BackLink onBack={onBack} /><div className="text-muted py-5 text-center">Loading…</div></>);

  const dep = detail.departure;
  return (
    <>
      <BackLink onBack={onBack} />
      <div className="d-flex align-items-start justify-content-between flex-wrap gap-2 mb-3">
        <div>
          <div className="d-flex align-items-center flex-wrap" style={{ gap: 10 }}>
            <h4 className="fw-bold mb-0">{dep.title}</h4>
            <StatusBadge status={dep.status} />
          </div>
          <div className="text-muted small mt-1">
            {dep.code} · {detail.hotel?.name || dep.hotel_id} · {fmtDay(dep.start_date)} to {fmtDay(dep.end_date)} ({dep.nights} night{dep.nights === 1 ? '' : 's'})
            {' · '}bookings close {fmtDay(dep.effective_booking_close_date)}
            {dep.captain_name ? ` · Captain: ${dep.captain_name} (@${dep.captain_handle})` : ''}
          </div>
        </div>
        <div className="text-end">
          <div className="text-muted small">Trip / person (+ room)</div>
          <div className="fw-bold fs-5">{inr(dep.trip_price_per_person)}</div>
          {dep.private_upgrade_price !== null && <div className="text-muted small">Private room +{inr(dep.private_upgrade_price)}</div>}
        </div>
      </div>

      {(detail.warnings || []).map((w) => <Notice key={w} kind="warn"><TriangleAlert size={14} className="me-1" />{w}</Notice>)}
      {dep.status === 'PUBLISHED' && (
        <Notice kind="ok"><CheckCircle2 size={14} className="me-1" />Published. Customers can see and book this trip at <a href={dep.public_path} target="_blank" rel="noreferrer">{dep.public_path}</a>.</Notice>
      )}

      <StatusActions detail={detail} onDetail={setDetail} onDeleted={onBack} />
      <RoomBlocksCard detail={detail} onDetail={setDetail} />
      <FamilyBookingsCard detail={detail} onDetail={setDetail} />
      <DepartureForm
        departure={dep}
        options={options}
        hotelLocked={dep.rooms_held > 0}
        readOnly={dep.status === 'CANCELLED'}
        onSaved={setDetail}
      />
      <HistoryCard history={detail.history || []} />
    </>
  );
}

function BackLink({ onBack }) {
  return (
    <button type="button" className="btn btn-link text-decoration-none text-dark px-0 mb-2 d-inline-flex align-items-center" style={{ gap: 6 }} onClick={onBack}>
      <ArrowLeft size={16} /> All departures
    </button>
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const BOOKING_FILTERS = [
  ['', 'All'], ['to_verify', 'Payments to verify'], ['awaiting_payment', 'Awaiting payment'], ['confirmed', 'Confirmed'], ['closed', 'Cancelled / expired'],
];

/** Every Stranger Trips booking from every departure, with search and the same approve / reject / cancel actions. */
function AllBookings({ onOpenTrip }) {
  const [filter, setFilter] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    const r = await api.tribeAdminAllBookings(filter, query);
    if (r.success) setData(r); else setError(r.error || 'Could not load bookings.');
  }, [filter, query]);
  useEffect(() => { load(); }, [load]);
  const t = data?.totals || {};
  return (
    <div data-testid="all-bookings">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div className="d-flex flex-wrap gap-2">
          {BOOKING_FILTERS.map(([id, label]) => {
            const n = id === '' ? t.all : t[id];
            return (
              <button key={id || 'all'} type="button" className={`btn btn-sm rounded-pill ${filter === id ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setFilter(id)}>
                {label}{n !== undefined ? ` (${n})` : ''}
              </button>
            );
          })}
        </div>
        <form className="d-flex gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <input className="form-control form-control-sm" style={{ width: 240 }} placeholder="Name, phone, email or TBK- code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search bookings" />
          <button type="submit" className="btn btn-sm btn-dark">Search</button>
          {query && <button type="button" className="btn btn-sm btn-link" onClick={() => { setQ(''); setQuery(''); }}>Clear</button>}
        </form>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <div className="text-muted py-5 text-center">Loading…</div>}
      {data && data.bookings.length === 0 && <div className="card border-0 shadow-sm rounded-4"><div className="card-body text-muted text-center py-5">No bookings{filter || query ? ' match this filter.' : ' yet.'}</div></div>}
      {(data?.bookings || []).map((b) => (
        <div key={b.id} className="card border-0 shadow-sm rounded-4 mb-3">
          <div className="card-body" style={{ padding: '14px 16px 4px' }}>
            <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
              <div className="small">
                <span className="text-muted">Trip: </span>
                <button type="button" className="btn btn-link p-0 align-baseline fw-semibold" onClick={() => onOpenTrip(b.departure.id)}>{b.departure.title}</button>
                <span className="text-muted"> · {b.departure.code} · {fmtDay(b.departure.start_date)}</span>
              </div>
            </div>
            <BookingAdminCard b={b} onDetail={() => load()} />
          </div>
        </div>
      ))}
    </div>
  );
}

const INF_FILTERS = [['', 'All'], ['PENDING', 'Pending'], ['APPROVED', 'Approved'], ['REJECTED', 'Not approved'], ['SUSPENDED', 'Suspended']];
const INF_TONE = { PENDING: ['#FEF3C7', '#B45309'], APPROVED: ['#DCFCE7', '#15803D'], REJECTED: ['#FEE2E2', '#B91C1C'], SUSPENDED: ['#F1F5F9', '#475569'] };

function InfluencerAdminCard({ inf, canMoney, defaultCommission, onData }) {
  const [mode, setMode] = useState(''); // '' | reject | suspend
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState(inf.own_commission ?? '');
  const [payRef, setPayRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (fn) => {
    setBusy(true); setErr('');
    const r = await fn();
    setBusy(false);
    if (!r.success) { setErr(r.error || 'Could not save.'); return; }
    setMode(''); setNote(''); setPayRef('');
    onData(r);
  };
  const tone = INF_TONE[inf.status] || INF_TONE.SUSPENDED;
  const s = inf.stats || {};
  const p = inf.payout || {};
  return (
    <div className="card border-0 shadow-sm rounded-4 mb-3" data-testid={`inf-admin-${inf.instagram_handle}`}>
      <div className="card-body" style={{ padding: '16px 18px' }}>
        <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
          <div>
            <div className="fw-bold fs-6">{inf.full_name} <a href={inf.instagram_url || `https://instagram.com/${inf.instagram_handle}`} target="_blank" rel="noreferrer" className="fw-normal">@{inf.instagram_handle}</a></div>
            <div className="text-muted" style={{ fontSize: '12.5px' }}>{Number(inf.followers).toLocaleString('en-IN')} followers · {inf.content_type} · {inf.city} · {inf.email} · {inf.phone} · applied {istStamp(inf.created_at)} IST</div>
          </div>
          <span className="badge rounded-pill" style={{ background: tone[0], color: tone[1], padding: '5px 10px' }}>{inf.status_label}</span>
        </div>
        <div className="row g-3 mt-1" style={{ fontSize: '13px' }}>
          <div className="col-md-5">
            <div className="text-muted small">Why they want to promote</div>
            <div style={{ whiteSpace: 'pre-line' }}>{inf.about}</div>
            {inf.other_links && <div className="mt-1"><span className="text-muted small">Other channels: </span>{inf.other_links}</div>}
            {inf.review_note && <div className="mt-1 text-muted">Note: {inf.review_note}</div>}
          </div>
          <div className="col-md-3">
            <div className="text-muted small">Payout account (staff only)</div>
            {p.upi_id && <div>UPI: <strong style={{ userSelect: 'all' }}>{p.upi_id}</strong></div>}
            {p.account_number && <div>{p.account_name} · {p.bank_name || 'Bank'}<br />A/c <strong style={{ userSelect: 'all' }}>{p.account_number}</strong> · IFSC <strong>{p.ifsc}</strong></div>}
            {!p.upi_id && !p.account_number && <div style={{ color: '#B45309' }}>No payout account yet</div>}
            {inf.ref_code && <div className="mt-2">Code: <strong>{inf.ref_code}</strong></div>}
          </div>
          <div className="col-md-4">
            <div className="text-muted small">Results</div>
            <div>{s.clicks} clicks · {s.bookings} bookings · {s.confirmed} confirmed{s.captained_trips ? ` · ${s.captained_trips} captaining` : ''}</div>
            <div>Commission: <strong>{inr(inf.commission_per_booking)}</strong> per confirmed booking{inf.own_commission === null ? ' (default)' : ''}</div>
            <div>Unpaid: <strong style={{ color: '#B45309' }}>{inr(s.earned_unpaid)}</strong> · Paid: <strong style={{ color: '#15803D' }}>{inr(s.paid)}</strong></div>
          </div>
        </div>
        {err && <div className="mt-2"><Notice kind="error">{err}</Notice></div>}
        <div className="d-flex flex-wrap align-items-end gap-2 mt-3">
          {inf.status === 'PENDING' && (
            <>
              <button type="button" className="btn btn-success btn-sm" disabled={busy} onClick={() => run(() => api.tribeAdminInfluencerDecision(inf.id, 'approve'))}>Approve</button>
              <button type="button" className="btn btn-outline-danger btn-sm" disabled={busy} onClick={() => setMode(mode === 'reject' ? '' : 'reject')}>Reject</button>
            </>
          )}
          {inf.status === 'APPROVED' && <button type="button" className="btn btn-outline-secondary btn-sm" disabled={busy} onClick={() => setMode(mode === 'suspend' ? '' : 'suspend')}>Suspend</button>}
          {inf.status === 'SUSPENDED' && <button type="button" className="btn btn-outline-success btn-sm" disabled={busy} onClick={() => run(() => api.tribeAdminInfluencerDecision(inf.id, 'reinstate'))}>Reinstate</button>}
          {canMoney && (
            <>
              <div className="ms-md-auto">
                <label className="form-label small mb-1" htmlFor={`inf-com-${inf.id}`}>Commission per booking (₹)</label>
                <div className="input-group input-group-sm" style={{ width: 230 }}>
                  <input id={`inf-com-${inf.id}`} type="number" min="0" className="form-control" placeholder={defaultCommission !== '' ? `Default ${defaultCommission}` : 'Default not set'} value={amount ?? ''} onChange={(e) => setAmount(e.target.value)} />
                  <button type="button" className="btn btn-dark" disabled={busy || String(amount ?? '') === String(inf.own_commission ?? '')} onClick={() => run(() => api.tribeAdminInfluencerCommission(inf.id, amount))}>Save</button>
                </div>
              </div>
              {s.earned_unpaid > 0 && (
                <div>
                  <label className="form-label small mb-1" htmlFor={`inf-pay-${inf.id}`}>Paid {inr(s.earned_unpaid)}? Payment reference</label>
                  <div className="input-group input-group-sm" style={{ width: 280 }}>
                    <input id={`inf-pay-${inf.id}`} className="form-control" placeholder="UTR / transaction ID" value={payRef} onChange={(e) => setPayRef(e.target.value)} maxLength={100} />
                    <button type="button" className="btn btn-success" disabled={busy || payRef.trim().length < 3} onClick={() => { if (window.confirm(`Record ${inr(s.earned_unpaid)} commission as paid to ${inf.full_name} (ref ${payRef.trim()})?`)) run(() => api.tribeAdminInfluencerMarkPaid(inf.id, payRef.trim())); }}>Mark paid</button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        {mode && (
          <div className="rounded-3 mt-2" style={{ background: '#FEF2F2', border: '1px solid #FECACA', padding: '10px 12px' }}>
            <label className="form-label small fw-semibold" htmlFor={`inf-note-${inf.id}`}>{mode === 'reject' ? 'Why is the application not approved? (the influencer sees this)' : 'Why is the account suspended? (the influencer sees this)'}</label>
            <textarea id={`inf-note-${inf.id}`} className="form-control form-control-sm mb-2" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn btn-danger btn-sm" disabled={busy || note.trim().length < 3} onClick={() => run(() => api.tribeAdminInfluencerDecision(inf.id, mode, note.trim()))}>{mode === 'reject' ? 'Confirm rejection' : 'Confirm suspension'}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Influencers who promote Stranger Trips on Instagram: applications, approval, results and commission. */
function InfluencersAdmin() {
  const [status, setStatus] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    const r = await api.tribeAdminInfluencers(status);
    if (r.success) setData(r); else setError(r.error || 'Could not load influencers.');
  }, [status]);
  useEffect(() => { load(); }, [load]);
  const c = data?.counts || {};
  return (
    <div data-testid="influencers-admin">
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-1">Captains &amp; Influencers</h4>
          <div className="text-muted small">Trip Captains and Instagram creators who lead &amp; promote Stranger Trips. Portal: <a href="/stranger-trips/captain" target="_blank" rel="noreferrer">/stranger-trips/captain</a> · <a href="/stranger-trips/influencers" target="_blank" rel="noreferrer">/stranger-trips/influencers</a></div>
        </div>
      </div>
      <div className="d-flex flex-wrap gap-2 mb-3">
        {INF_FILTERS.map(([id, label]) => {
          const n = id === '' ? Object.values(c).reduce((a, b) => a + b, 0) : (c[id] || 0);
          return <button key={id || 'all'} type="button" className={`btn btn-sm rounded-pill ${status === id ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setStatus(id)}>{label} ({n})</button>;
        })}
      </div>
      {data && !data.can_manage_money && <Notice kind="info">Commission amounts and payouts are managed by Super Admin.</Notice>}
      {data && data.can_manage_money && (data.default_commission === '' || data.default_commission === undefined) && <Notice kind="warn">Set the default commission per booking in <strong>Stranger Trips business rules</strong> (Departures tab), or set an amount for each influencer below.</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <div className="text-muted py-5 text-center">Loading…</div>}
      {data && data.influencers.length === 0 && <div className="card border-0 shadow-sm rounded-4"><div className="card-body text-muted text-center py-5">No influencers{status ? ' with this status' : ' yet'}.</div></div>}
      {(data?.influencers || []).map((inf) => (
        <InfluencerAdminCard key={`${inf.id}-${inf.status}-${inf.own_commission}`} inf={inf} canMoney={!!data.can_manage_money} defaultCommission={data.default_commission ?? ''} onData={(r) => { if (r.influencers) setData((d) => (status ? { ...r, influencers: r.influencers.filter((x) => x.status === status) } : r)); else load(); }} />
      ))}
    </div>
  );
}

export default function TribeDeparturesManager() {
  const [view, setView] = useState({ name: 'list', id: null });
  const [options, setOptions] = useState(null);
  const [optError, setOptError] = useState('');

  useEffect(() => {
    (async () => {
      const res = await api.tribeAdminOptions();
      if (res.success) setOptions(res);
      else setOptError(res.error || 'Could not load hotels.');
    })();
  }, []);

  return (
    <div className="p-3 p-xl-4 w-100" style={{ boxSizing: 'border-box', maxWidth: 1280 }}>
      {optError && <Notice kind="error">{optError}</Notice>}
      {(view.name === 'list' || view.name === 'bookings' || view.name === 'influencers') && (
        <div className="d-flex gap-2 mb-3 border-bottom pb-2" role="tablist" aria-label="Stranger Trips">
          <button type="button" role="tab" aria-selected={view.name === 'list'} className={`btn btn-sm rounded-pill ${view.name === 'list' ? 'btn-dark' : 'btn-light'}`} onClick={() => setView({ name: 'list', id: null })}>Departures</button>
          <button type="button" role="tab" aria-selected={view.name === 'bookings'} className={`btn btn-sm rounded-pill ${view.name === 'bookings' ? 'btn-dark' : 'btn-light'}`} onClick={() => setView({ name: 'bookings', id: null })}>All bookings</button>
          <button type="button" role="tab" aria-selected={view.name === 'influencers'} className={`btn btn-sm rounded-pill ${view.name === 'influencers' ? 'btn-dark' : 'btn-light'}`} onClick={() => setView({ name: 'influencers', id: null })}>Captains &amp; Influencers</button>
        </div>
      )}
      {view.name === 'list' && (
        <>
          <DepartureList onOpen={(id) => setView({ name: 'detail', id })} onNew={() => setView({ name: 'new', id: null })} />
          <div className="mt-4"><TribeSettingsCard /></div>
        </>
      )}
      {view.name === 'bookings' && <AllBookings onOpenTrip={(id) => setView({ name: 'detail', id })} />}
      {view.name === 'influencers' && <InfluencersAdmin />}
      {view.name === 'new' && (
        <>
          <BackLink onBack={() => setView({ name: 'list', id: null })} />
          <h4 className="fw-bold mb-1">New Stranger Trips departure</h4>
          <div className="text-muted small mb-3">Saved as a draft. Set the trip price and group size, then hold hotel rooms and set their room price, before publishing.</div>
          <DepartureForm departure={null} options={options} hotelLocked={false} readOnly={false} onSaved={(res) => setView({ name: 'detail', id: res.departure.id })} />
        </>
      )}
      {view.name === 'detail' && (
        <DepartureDetail key={view.id} id={view.id} options={options} onBack={() => setView({ name: 'list', id: null })} />
      )}
    </div>
  );
}
