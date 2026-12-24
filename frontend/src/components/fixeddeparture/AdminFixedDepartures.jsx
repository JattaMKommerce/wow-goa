import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, BedDouble, CalendarDays, Check, ExternalLink, Loader2, Pencil, Plane, PlaneLanding, PlaneTakeoff, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import * as api from '../../services/api';
import { TIERS, MEALS, city, cityShort, inr, niceDate, dateBits, nightsBetween } from './fdUi';
import './fixedDeparture.css';

const STATUS_LABEL = { draft: 'Draft', published: 'Live on website', closed: 'Closed' };

/**
 * Admin / Super Admin: make Fixed Departure packages.
 * Flight on a set date from Air IQ (sample flights until Air IQ is connected) + a Goa hotel for each level:
 * Deluxe (3★), Premium (4★), VIP (5★), each with the price per person the admin types.
 */
export default function AdminFixedDepartures() {
  const [air, setAir] = useState(null);
  const [list, setList] = useState(null);
  const [filter, setFilter] = useState('');
  const [msg, setMsg] = useState(null);
  const [editing, setEditing] = useState(null);   // null = list, {} = new, package = edit
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    const res = await api.fdAdminList();
    if (!res.success) { setMsg({ bad: true, text: res.error || 'Could not load packages.' }); setList([]); return; }
    setList(res.packages || []);
  }, []);

  useEffect(() => {
    load();
    api.fdAdminStatus().then((r) => setAir(r.success ? r : { demo: true }));
  }, [load]);

  const setStatus = async (p, status) => {
    if (status === 'closed' && !window.confirm(`Close "${p.title}"? Customers will no longer see it.`)) return;
    setBusy(p.id + status);
    const res = await api.fdAdminSetStatus(p.id, status);
    setBusy('');
    if (!res.success) { setMsg({ bad: true, text: res.error }); return; }
    setMsg({ text: status === 'published' ? 'Package is live on the website.' : `Package moved to ${STATUS_LABEL[status]}.` });
    load();
  };
  const remove = async (p) => {
    if (!window.confirm(`Delete the draft "${p.title}"? This cannot be undone.`)) return;
    setBusy(p.id + 'del');
    const res = await api.fdAdminDelete(p.id);
    setBusy('');
    if (!res.success) { setMsg({ bad: true, text: res.error }); return; }
    setMsg({ text: 'Draft deleted.' });
    load();
  };

  if (editing) {
    return (
      <div className="wfd" style={{ background: '#F8F5EF', borderRadius: 16, padding: 18 }}>
        <PackageEditor initial={editing} demo={!air || air.demo}
          onClose={() => setEditing(null)}
          onSaved={(p, publish) => { setEditing(null); setMsg({ text: publish ? `"${p.title}" is saved and live on the website.` : `"${p.title}" is saved as a draft.` }); load(); }} />
      </div>
    );
  }

  const shown = (list || []).filter((p) => !filter || p.status === filter);
  return (
    <div className="wfd" style={{ background: '#F8F5EF', borderRadius: 16, padding: 18 }}>
      <div className="wfd-row" style={{ marginBottom: 12 }}>
        <div>
          <h3 style={{ fontSize: 20 }}><Plane size={18} style={{ marginRight: 6 }} />Fixed Departures</h3>
          <div className="wfd-muted" style={{ fontSize: 13 }}>Flight on a set date + Goa hotel in Deluxe (3★), Premium (4★) or VIP (5★).</div>
        </div>
        <span className="wfd-sp" />
        <button type="button" className="wfd-btn" onClick={load}><RefreshCw size={14} />Refresh</button>
        <button type="button" className="wfd-btn go" onClick={() => setEditing({})}><Plus size={15} />New package</button>
      </div>

      {air && air.demo && (
        <div className="wfd-demo" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} color="#B45309" style={{ flex: 'none', marginTop: 1 }} />
          <div><b>Demo mode:</b> flights shown are <b>sample flights</b>, not real Air IQ seats. Everything else works.
            When the Air IQ API address is added, real flights appear here by themselves.</div>
        </div>
      )}
      {air && !air.demo && air.reason === 'login_failed' && (
        <div className="wfd-msg" style={{ marginBottom: 12 }}>Air IQ login failed: {air.message || 'please check the Air IQ settings.'}</div>
      )}
      {msg && <div className={'wfd-msg' + (msg.bad ? '' : ' ok')} style={{ marginBottom: 12 }}>{msg.text}</div>}

      <div className="wfd-row" style={{ marginBottom: 10 }}>
        {[['', 'All'], ['published', 'Live'], ['draft', 'Drafts'], ['closed', 'Closed']].map(([k, l]) => (
          <button key={k} type="button" className={'wfd-btn sm' + (filter === k ? ' dark' : '')} onClick={() => setFilter(k)}>
            {l} {list && <span style={{ opacity: .7 }}>({(list || []).filter((p) => !k || p.status === k).length})</span>}
          </button>
        ))}
      </div>

      {!list && <div className="wfd-empty"><Loader2 className="wfd-spin" /> Loading…</div>}
      {list && !shown.length && (
        <div className="wfd-empty wfd-card">
          <CalendarDays size={30} color="#C9962B" />
          <div style={{ fontWeight: 800, color: '#0B1F3A', marginTop: 6 }}>No packages {filter ? 'here' : 'yet'}</div>
          <div>Click <b>New package</b> to make the first one.</div>
        </div>
      )}
      <div className="wfd-list">
        {shown.map((p) => {
          const photo = p.photo || (p.tiers.find((t) => t.hotel_photo) || {}).hotel_photo;
          return (
            <div className="wfd-item" key={p.id}>
              {photo ? <img src={photo} alt="" loading="lazy" /> : <div className="ph"><Plane /></div>}
              <div>
                <div className="wfd-row" style={{ gap: 6 }}>
                  <span className="t">{p.title}</span>
                  <span className={'wfd-chip ' + p.status}>{STATUS_LABEL[p.status] || p.status}</span>
                  {(p.onward?.demo || p.return?.demo) && <span className="wfd-chip" title="Made with sample flights">Sample flight</span>}
                </div>
                <div className="m">{cityShort(p.origin)} → {city(p.destination)} · {niceDate(p.depart_date)} – {niceDate(p.return_date)} · {p.nights} nights</div>
                <div className="m">
                  {p.seats_left} of {p.seats_total} seats left · {p.tiers.filter((t) => t.active).map((t) => `${t.label} ${inr(t.price_adult)}`).join(' · ') || 'No levels yet'}
                </div>
              </div>
              <div className="acts">
                <button type="button" className="wfd-btn sm" onClick={async () => { const r = await api.fdAdminGet(p.id); if (r.success) setEditing(r.package); else setMsg({ bad: true, text: r.error }); }}><Pencil size={13} />Edit</button>
                {p.status !== 'published' && <button type="button" className="wfd-btn sm go" disabled={busy === p.id + 'published'} onClick={() => setStatus(p, 'published')}>Publish</button>}
                {p.status === 'published' && <a className="wfd-btn sm" href={`/fixed-departures/${p.id}`} target="_blank" rel="noreferrer"><ExternalLink size={13} />View</a>}
                {p.status === 'published' && <button type="button" className="wfd-btn sm" disabled={busy === p.id + 'closed'} onClick={() => setStatus(p, 'closed')}>Close</button>}
                {p.status === 'closed' && <button type="button" className="wfd-btn sm" onClick={() => setStatus(p, 'draft')}>Back to draft</button>}
                {p.status === 'draft' && p.seats_total - p.seats_left === 0 && <button type="button" className="wfd-btn sm red" disabled={busy === p.id + 'del'} onClick={() => remove(p)}><Trash2 size={13} /></button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── package maker ─────────────────────────────────────────────────────────

const emptyTier = () => ({ on: true, hotel: null, room_name: '', meal: 'Breakfast', price_adult: '', price_child: '', single_extra: '' });

function PackageEditor({ initial, demo, onClose, onSaved }) {
  const isNew = !initial.id;
  const [pkg, setPkg] = useState(() => ({
    id: initial.id || '', title: initial.title || '', origin: initial.origin || '', origin_city: initial.origin_city || '',
    destination: initial.destination || 'GOI', depart_date: initial.depart_date || '', return_date: initial.return_date || '',
    seats_total: initial.seats_total || '', description: initial.description || '',
    inclusions: (initial.inclusions || ['Return flights', 'Hotel stay', 'Airport transfers', 'Breakfast daily']).join('\n'),
    photo: initial.photo || '', onward: initial.onward || null, return: initial.return || null,
  }));
  const [tiers, setTiers] = useState(() => {
    const t = {};
    TIERS.forEach(({ id }) => {
      const old = (initial.tiers || []).find((x) => x.tier === id);
      t[id] = old ? {
        on: !!old.active, hotel: { id: old.hotel_id, name: old.hotel_name, stars: old.hotel_stars, photo: old.hotel_photo, area: old.hotel_area },
        room_name: old.room_name || '', meal: old.meal || 'Breakfast', price_adult: old.price_adult || '', price_child: old.price_child || '', single_extra: old.single_extra || '',
      } : emptyTier();
    });
    return t;
  });
  const [sectors, setSectors] = useState(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState('');
  const set = (k, v) => setPkg((p) => ({ ...p, [k]: v }));
  const setTier = (id, k, v) => setTiers((t) => ({ ...t, [id]: { ...t[id], [k]: v } }));

  useEffect(() => { api.fdAdminSectors().then((r) => setSectors(r.success ? r.sectors : [])); }, []);

  // Live API cost of each chosen hotel for the package dates and meal (2 adults, 1 room).
  const [live, setLive] = useState({});
  const flightRef = useRef(0);
  const liveKey = TIERS.map(({ id }) => `${id}:${tiers[id].hotel ? tiers[id].hotel.id : ''}:${tiers[id].meal}`).join('|') + `|${pkg.depart_date}|${pkg.return_date}`;
  useEffect(() => {
    if (!pkg.depart_date || !pkg.return_date || pkg.return_date <= pkg.depart_date) { setLive({}); return undefined; }
    let on = true;
    TIERS.forEach(({ id }) => {
      const h = tiers[id].hotel;
      if (!h) { setLive((l) => ({ ...l, [id]: null })); return; }
      setLive((l) => ({ ...l, [id]: { loading: true } }));
      api.fdAdminHotels(id, '', { checkin: pkg.depart_date, checkout: pkg.return_date, meal: tiers[id].meal, hotel_id: h.id, limit: 1 }).then((r) => {
        if (!on) return;
        const x = r.success && r.hotels && r.hotels[0];
        setLive((l) => ({ ...l, [id]: r.success && r.priced ? (x && x.cost != null ? x : { none: true }) : { error: true } }));
        // Empty price boxes are filled with the API price (flight + hotel per person); the admin can change them.
        if (r.success && r.priced && x && x.cost != null) {
          setTiers((t) => ({ ...t, [id]: { ...t[id],
            price_adult: t[id].price_adult === '' ? String(Math.round(flightRef.current + x.cost_pp)) : t[id].price_adult,
            single_extra: t[id].single_extra === '' ? String(Math.round(x.cost_pp)) : t[id].single_extra } }));
        }
      });
    });
    return () => { on = false; };
  }, [liveKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cities with an Air IQ route to Goa, and the Goa airports each one flies to.
  const origins = useMemo(() => {
    const m = {};
    (sectors || []).filter((s) => s.to_goa).forEach((s) => { (m[s.origin] = m[s.origin] || []).push(s.destination); });
    return m;
  }, [sectors]);
  const hasReturnRoute = !!(sectors || []).find((s) => s.origin === pkg.destination && s.destination === pkg.origin);

  const pickOrigin = (o) => {
    const goa = origins[o] || [];
    setPkg((p) => ({ ...p, origin: o, origin_city: cityShort(o), destination: goa.includes(p.destination) ? p.destination : (goa[0] || 'GOI'),
      depart_date: '', return_date: '', onward: null, return: null,
      title: p.title && !p.title.startsWith('Goa from ') ? p.title : (o ? `Goa from ${cityShort(o)}` : '') }));
  };

  const flightCost = (Number(pkg.onward?.price) || 0) + (Number(pkg.return?.price) || 0);
  flightRef.current = flightCost;
  const nights = nightsBetween(pkg.depart_date, pkg.return_date);
  const airSeats = Math.min(...[pkg.onward?.seats, pkg.return?.seats].filter((n) => n > 0).concat([Infinity]));

  const save = async (publish) => {
    setErr('');
    if (!pkg.title.trim()) return setErr('Give the package a name.');
    if (!pkg.origin) return setErr('Step 1: choose the city the guests fly from.');
    if (!pkg.depart_date || !pkg.onward) return setErr('Step 1: choose the going date and flight.');
    if (!pkg.return_date) return setErr('Step 2: choose the coming back date.');
    if (!(Number(pkg.seats_total) > 0)) return setErr('Type how many seats this package has.');
    const out = [];
    for (const { id, label } of TIERS) {
      const t = tiers[id];
      if (!t.hotel) { if (t.on && publish) return setErr(`Step 3: choose a hotel for ${label}, or switch ${label} off.`); continue; }
      if (t.on && !(Number(t.price_adult) > 0)) return setErr(`Step 3: type the price per adult for ${label}.`);
      out.push({ tier: id, hotel_id: t.hotel.id, room_name: t.room_name, meal: t.meal, price_adult: Number(t.price_adult) || 0,
        price_child: Number(t.price_child) || 0, single_extra: Number(t.single_extra) || 0, active: t.on });
    }
    if (publish && !out.some((t) => t.active)) return setErr('Add at least one level with a hotel and price before publishing.');
    setSaving(publish ? 'pub' : 'draft');
    const res = await api.fdAdminSave({ ...pkg, seats_total: Number(pkg.seats_total), status: publish ? 'published' : (initial.status === 'published' ? 'published' : (initial.status || 'draft')) }, out);
    setSaving('');
    if (!res.success) return setErr(res.error || 'Could not save.');
    onSaved(res.package, publish || res.package.status === 'published');
  };

  return (
    <div>
      <div className="wfd-row" style={{ marginBottom: 12 }}>
        <button type="button" className="wfd-btn" onClick={onClose}><ArrowLeft size={14} />All packages</button>
        <h3 style={{ fontSize: 19 }}>{isNew ? 'New Fixed Departure package' : 'Edit package'}</h3>
      </div>
      {demo && (
        <div className="wfd-demo" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} color="#B45309" style={{ flex: 'none', marginTop: 1 }} />
          <div><b>Demo mode:</b> the flights below are sample flights. Real Air IQ flights will show here once the API address is added.</div>
        </div>
      )}

      {/* 1 — going */}
      <div className="wfd-card wfd-sec">
        <h4><span className="n">1</span>Going flight to Goa</h4>
        {!sectors ? <div className="wfd-muted"><Loader2 size={14} className="wfd-spin" /> Loading routes…</div> : (
          <div className="wfd-grid">
            <div className="wfd-f">
              <label>Guests fly from</label>
              <select value={pkg.origin} onChange={(e) => pickOrigin(e.target.value)}>
                <option value="">Choose city…</option>
                {Object.keys(origins).sort((a, b) => cityShort(a).localeCompare(cityShort(b))).map((o) => <option key={o} value={o}>{cityShort(o)} ({o})</option>)}
              </select>
              {!Object.keys(origins).length && <div className="hint">Air IQ has no routes to Goa right now.</div>}
            </div>
            <div className="wfd-f">
              <label>Goa airport</label>
              <select value={pkg.destination} disabled={!pkg.origin} onChange={(e) => setPkg((p) => ({ ...p, destination: e.target.value, depart_date: '', return_date: '', onward: null, return: null }))}>
                {(origins[pkg.origin] || ['GOI', 'GOX']).map((d) => <option key={d} value={d}>{city(d)}</option>)}
              </select>
            </div>
          </div>
        )}
        {pkg.origin && (
          <FlightStep from={pkg.origin} to={pkg.destination} date={pkg.depart_date} chosen={pkg.onward}
            onDate={(d) => setPkg((p) => ({ ...p, depart_date: d, onward: null, ...(p.return_date && p.return_date <= d ? { return_date: '', return: null } : {}) }))}
            onPick={(f) => set('onward', f)} />
        )}
      </div>

      {/* 2 — coming back */}
      <div className="wfd-card wfd-sec" style={{ opacity: pkg.onward ? 1 : .55 }}>
        <h4><span className="n">2</span>Coming back flight</h4>
        {!pkg.onward ? <div className="wfd-muted">Choose the going flight first.</div> : hasReturnRoute ? (
          <FlightStep from={pkg.destination} to={pkg.origin} date={pkg.return_date} chosen={pkg.return} after={pkg.depart_date}
            onDate={(d) => setPkg((p) => ({ ...p, return_date: d, return: null }))} onPick={(f) => set('return', f)} />
        ) : (
          <div className="wfd-f" style={{ maxWidth: 260 }}>
            <label>Coming back date</label>
            <input type="date" min={pkg.depart_date} value={pkg.return_date} onChange={(e) => setPkg((p) => ({ ...p, return_date: e.target.value, return: null }))} />
            <div className="hint">Air IQ has no flight from {city(pkg.destination)} to {cityShort(pkg.origin)}. Guests come back on their own ticket.</div>
          </div>
        )}
        {pkg.depart_date && pkg.return_date && (
          <div className="wfd-row" style={{ marginTop: 12, fontSize: 13 }}>
            <span className="wfd-chip"><CalendarDays size={12} />{nights} nights · {niceDate(pkg.depart_date)} – {niceDate(pkg.return_date)}</span>
            {flightCost > 0 && <span className="wfd-chip">Flight cost {inr(flightCost)} per person (Air IQ fare)</span>}
          </div>
        )}
      </div>

      {/* 3 — hotels */}
      <div className="wfd-card wfd-sec">
        <h4><span className="n">3</span>Hotel and price for each level</h4>
        <div className="wfd-muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
          Price per person = flight + hotel for all nights + your margin. {flightCost > 0 && <>Flight is <b>{inr(flightCost)}</b> per person.</>}
        </div>
        <div className="wfd-tiers">
          {TIERS.map(({ id, label, stars }) => {
            const t = tiers[id];
            return (
              <div key={id} className={'wfd-tier' + (t.on ? '' : ' off')}>
                <div className="hd">
                  <span className={'wfd-chip ' + id}>{label}</span>
                  <b>{'★'.repeat(stars)}</b>
                  <span className="wfd-sp" />
                  <label style={{ fontSize: 12, fontWeight: 700, display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={t.on} onChange={(e) => setTier(id, 'on', e.target.checked)} />Offer
                  </label>
                </div>
                <HotelPicker tier={id} stars={stars} value={t.hotel} onPick={(h) => setTier(id, 'hotel', h)}
                  checkin={pkg.depart_date} checkout={pkg.return_date} meal={t.meal} live={live[id]} nights={nights} />
                <div className="wfd-grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                  <div className="wfd-f"><label>Room</label><input value={t.room_name} placeholder="e.g. Deluxe Room" onChange={(e) => setTier(id, 'room_name', e.target.value)} /></div>
                  <div className="wfd-f"><label>Meals</label>
                    <select value={t.meal} onChange={(e) => setTier(id, 'meal', e.target.value)}>{MEALS.map((m) => <option key={m}>{m}</option>)}</select>
                  </div>
                  {(() => {
                    const lv = live[id];
                    const hotelPp = lv && lv.cost_pp ? Math.round(lv.cost_pp) : 0;
                    const apiAdult = hotelPp ? Math.round(flightCost + hotelPp) : 0;
                    const withMargin = (m) => String(Math.ceil((apiAdult * (1 + m / 100)) / 100) * 100);
                    return (
                      <>
                        <div className="wfd-api" style={{ gridColumn: '1 / -1' }}>
                          {apiAdult ? (
                            <>
                              <div><span className="lb">API price per adult</span> <b>{inr(apiAdult)}</b>
                                <span className="wfd-muted"> = {flightCost > 0 ? `flight ${inr(flightCost)} + ` : ''}hotel {inr(hotelPp)}</span></div>
                              <div className="wfd-row" style={{ gap: 5, marginTop: 5 }}>
                                <button type="button" className="wfd-btn sm" onClick={() => setTier(id, 'price_adult', String(apiAdult))}>Use API price</button>
                                {[10, 15, 20, 25].map((m) => <button type="button" key={m} className="wfd-btn sm" onClick={() => setTier(id, 'price_adult', withMargin(m))}>+{m}%</button>)}
                              </div>
                            </>
                          ) : lv && lv.loading ? <span className="wfd-muted"><Loader2 size={11} className="wfd-spin" /> Getting API price…</span>
                            : lv && lv.none ? <span className="wfd-muted">No API price: this hotel has no rooms on these dates. Type your price.</span>
                            : <span className="wfd-muted">{!pkg.depart_date || !pkg.return_date ? 'Choose the flight dates and a hotel' : 'Choose a hotel'} to see the API price here.</span>}
                        </div>
                        <div className="wfd-f"><label>Price per adult (₹) {apiAdult > 0 && <span className="api">API {inr(apiAdult)}</span>}</label>
                          <input type="number" min="0" value={t.price_adult} placeholder={apiAdult ? String(apiAdult) : ''} onChange={(e) => setTier(id, 'price_adult', e.target.value)} /></div>
                        <div className="wfd-f"><label>Price per child (₹) {flightCost > 0 && <button type="button" className="api" onClick={() => setTier(id, 'price_child', String(Math.round(flightCost)))}>API {inr(flightCost)} · use</button>}</label>
                          <input type="number" min="0" value={t.price_child} placeholder="0 = same as adult" onChange={(e) => setTier(id, 'price_child', e.target.value)} />
                          {flightCost > 0 && <div className="hint">API child cost = flight only (child shares the room)</div>}</div>
                        <div className="wfd-f" style={{ gridColumn: '1 / -1' }}><label>Extra for a single room (₹) {hotelPp > 0 && <button type="button" className="api" onClick={() => setTier(id, 'single_extra', String(hotelPp))}>API {inr(hotelPp)} · use</button>}</label>
                          <input type="number" min="0" value={t.single_extra} placeholder="0" onChange={(e) => setTier(id, 'single_extra', e.target.value)} />
                          {hotelPp > 0 && <div className="hint">One guest alone pays the whole room: the extra is the other half ({inr(hotelPp)}).</div>}</div>
                      </>
                    );
                  })()}
                </div>
                {Number(t.price_adult) > 0 && (flightCost > 0 || (live[id] && live[id].cost_pp)) && (() => {
                  const hotelPp = live[id] && live[id].cost_pp ? live[id].cost_pp : 0;
                  const margin = Number(t.price_adult) - flightCost - hotelPp;
                  return (
                    <div className="wfd-margin">
                      <span>Price {inr(t.price_adult)}</span>
                      {flightCost > 0 && <span>− flight {inr(flightCost)}</span>}
                      {hotelPp > 0 && <span>− hotel {inr(hotelPp)}</span>}
                      <b className={margin < 0 ? 'neg' : ''}>= {hotelPp ? 'Your margin' : 'Left for hotel + margin'} {inr(margin)}{margin < 0 ? ' (loss!)' : ''}</b>
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      </div>

      {/* 4 — details */}
      <div className="wfd-card wfd-sec">
        <h4><span className="n">4</span>Package details</h4>
        <div className="wfd-grid">
          <div className="wfd-f" style={{ gridColumn: '1 / -1' }}><label>Package name</label><input value={pkg.title} maxLength={160} placeholder="e.g. New Year in Goa from Delhi" onChange={(e) => set('title', e.target.value)} /></div>
          <div className="wfd-f"><label>Seats for sale</label><input type="number" min="1" max="500" value={pkg.seats_total} onChange={(e) => set('seats_total', e.target.value)} />
            {airSeats !== Infinity && <div className="hint">Air IQ shows {airSeats} seats on these flights.</div>}</div>
          <div className="wfd-f" style={{ gridColumn: 'span 2' }}><label>Cover photo link (optional)</label><input value={pkg.photo} placeholder="https://… (empty = hotel photo)" onChange={(e) => set('photo', e.target.value)} /></div>
          <div className="wfd-f" style={{ gridColumn: '1 / -1' }}><label>About this trip</label><textarea value={pkg.description} maxLength={4000} placeholder="A short note customers will read" onChange={(e) => set('description', e.target.value)} /></div>
          <div className="wfd-f" style={{ gridColumn: '1 / -1' }}><label>What is included (one per line)</label><textarea value={pkg.inclusions} onChange={(e) => set('inclusions', e.target.value)} /></div>
        </div>
      </div>

      <div className="wfd-foot">
        {err && <div className="wfd-msg" style={{ marginRight: 'auto' }}>{err}</div>}
        <button type="button" className="wfd-btn" onClick={onClose}>Cancel</button>
        {initial.status !== 'published' && (
          <button type="button" className="wfd-btn" disabled={!!saving} onClick={() => save(false)}>{saving === 'draft' && <Loader2 size={14} className="wfd-spin" />}Save as draft</button>
        )}
        <button type="button" className="wfd-btn go" disabled={!!saving} onClick={() => save(true)}>
          {saving === 'pub' ? <Loader2 size={14} className="wfd-spin" /> : <Check size={15} />}{initial.status === 'published' ? 'Save changes' : 'Save & publish'}
        </button>
      </div>
    </div>
  );
}

/** Dates with seats on one route, then the flights of the chosen date. */
export function FlightStep({ from, to, date, chosen, after = '', onDate, onPick }) {
  const [dates, setDates] = useState(null);
  const [flights, setFlights] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    setDates(null); setErr('');
    api.fdAdminDates(from, to).then((r) => { if (!live) return; if (r.success) setDates(r.dates || []); else { setErr(r.error); setDates([]); } });
    return () => { live = false; };
  }, [from, to]);
  useEffect(() => {
    if (!date) { setFlights(null); return undefined; }
    let live = true;
    setFlights(null);
    api.fdAdminFlights(from, to, date).then((r) => { if (!live) return; if (r.success) setFlights(r.flights || []); else { setErr(r.error); setFlights([]); } });
    return () => { live = false; };
  }, [from, to, date]);

  const shown = (dates || []).filter((d) => !after || (d > after && nightsBetween(after, d) <= 30));
  const list = flights || [];
  const savedOnly = chosen && !list.find((f) => f.ticket_id === chosen.ticket_id);
  return (
    <div style={{ marginTop: 12 }}>
      <div className="wfd-row" style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
        {after ? <PlaneLanding size={14} /> : <PlaneTakeoff size={14} />} {cityShort(from)} → {cityShort(to)} · dates with seats
      </div>
      {err && <div className="wfd-msg" style={{ marginBottom: 8 }}>{err}</div>}
      {!dates ? <div className="wfd-muted"><Loader2 size={14} className="wfd-spin" /> Loading dates…</div>
        : !shown.length ? <div className="wfd-muted">No dates with seats{after ? ' within 30 nights' : ''}.</div> : (
          <div className="wfd-dates">
            {shown.slice(0, 40).map((d) => { const b = dateBits(d); return (
              <button type="button" key={d} className={'wfd-date' + (d === date ? ' on' : '')} onClick={() => onDate(d)}>{b.d}<small>{b.w}{after ? ` · ${nightsBetween(after, d)}N` : ''}</small></button>
            ); })}
          </div>
        )}
      {date && (
        <div className="wfd-flights">
          {savedOnly && <FlightRow f={chosen} on note="Saved flight" onClick={() => {}} />}
          {!flights ? <div className="wfd-muted"><Loader2 size={14} className="wfd-spin" /> Loading flights…</div>
            : !list.length ? <div className="wfd-muted">No flights on this date.</div>
            : list.map((f) => <FlightRow key={f.ticket_id} f={f} on={chosen && chosen.ticket_id === f.ticket_id} onClick={() => onPick(f)} />)}
        </div>
      )}
    </div>
  );
}

function FlightRow({ f, on, note, onClick }) {
  return (
    <div className={'wfd-fl' + (on ? ' on' : '')} role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter') onClick(); }}>
      <div className="al">{f.airline}<small>{f.flight_number}{f.demo ? ' · sample' : ''}{note ? ` · ${note}` : ''}</small></div>
      <div className="tm">{f.depart_time}<small>{(f.route || '').split('-')[0]}</small></div>
      <div className="ln">——✈——<br />{f.check_in_baggage || ''}</div>
      <div className="tm">{f.arrive_time}<small>{(f.route || '').split('-').pop()}</small></div>
      <div className="pr">{inr(f.price)}<small>{f.seats} seats{on ? ' · chosen' : ''}</small></div>
    </div>
  );
}

const MEAL_SHORT = { room_only: 'room only', breakfast: 'breakfast', half_board: 'breakfast + dinner', full_board: 'all meals', all_inclusive: 'all inclusive', dinner: 'dinner', lunch: 'lunch', other: 'meals vary' };

/** Live API cost of the chosen hotel (2 adults, 1 room, whole stay). */
function LiveCost({ live, nights }) {
  if (!live) return null;
  if (live.loading) return <div className="wfd-live"><Loader2 size={11} className="wfd-spin" /> Checking live price…</div>;
  if (live.error) return <div className="wfd-live none">Live price not available right now</div>;
  if (live.none) return <div className="wfd-live none">No rooms on these dates (sold out on the API)</div>;
  return (
    <div className="wfd-live">
      API price <b>{inr(live.cost)}</b> · {nights}N · 2 adults · <b>{inr(live.cost_pp)}/person</b>
      {live.cost_meal ? ` · ${MEAL_SHORT[live.cost_meal] || ''}` : ''}
    </div>
  );
}

/** Search our Goa hotel list for one star level and pick a hotel. */
function HotelPicker({ tier, stars, value, onPick, checkin, checkout, meal, live, nights }) {
  const [open, setOpen] = useState(!value);
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const timer = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setRes(null);
      const dates = checkin && checkout && checkout > checkin ? { checkin, checkout, meal } : {};
      api.fdAdminHotels(tier, q, dates).then((r) => setRes(r.success ? r : { hotels: [], total: 0, error: r.error }));
    }, q ? 350 : 0);
    return () => clearTimeout(timer.current);
  }, [open, q, tier, checkin, checkout, meal]);

  if (value && !open) {
    return (
      <div className="wfd-hsel">
        {value.photo ? <img src={value.photo} alt="" /> : <div style={{ width: 54, height: 44, display: 'grid', placeItems: 'center' }}><BedDouble size={18} /></div>}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="nm">{value.name}</div>
          <div className="ar">{'★'.repeat(value.stars || stars)} {value.area ? `· ${value.area}` : ''}</div>
          <LiveCost live={live} nights={nights} />
        </div>
        <button type="button" className="wfd-btn sm" onClick={() => setOpen(true)}>Change</button>
      </div>
    );
  }
  return (
    <div>
      <div className="wfd-f" style={{ position: 'relative' }}>
        <input value={q} placeholder={`Search ${stars}-star hotels by name or area…`} onChange={(e) => setQ(e.target.value)} style={{ paddingLeft: 30 }} />
        <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: '#9CA3AF' }} />
        {value && <button type="button" className="wfd-btn sm" style={{ position: 'absolute', right: 4, top: 4 }} onClick={() => setOpen(false)}><X size={12} /></button>}
      </div>
      {!(checkin && checkout) && <div className="wfd-muted" style={{ fontSize: 11.5, margin: '4px 0' }}>Choose the flight dates (Step 1 and 2) to see each hotel's live price.</div>}
      {res && res.priced && <div className="wfd-muted" style={{ fontSize: 11.5, margin: '4px 0' }}>Live API price · {res.nights} nights · 2 adults, 1 room · {res.with_rooms} hotels have rooms</div>}
      {res && res.price_note && <div className="wfd-muted" style={{ fontSize: 11.5, margin: '4px 0' }}>{res.price_note}</div>}
      <div className="wfd-hres">
        {!res ? <div className="wfd-muted" style={{ padding: 8 }}><Loader2 size={13} className="wfd-spin" /> Loading hotels…</div>
          : res.error ? <div className="wfd-msg" style={{ margin: 6 }}>{res.error}</div>
          : !res.hotels.length ? <div className="wfd-muted" style={{ padding: 8 }}>No {stars}-star hotel found.</div>
          : res.hotels.map((h) => (
            <button type="button" key={h.id} onClick={() => { onPick(h); setOpen(false); }}>
              {h.photo ? <img src={h.photo} alt="" loading="lazy" /> : <span style={{ width: 40 }} />}
              <span style={{ minWidth: 0 }}>
                <div className="nm">{h.name}</div>
                <div className="ar">{h.area || h.address}{h.rating ? ` · ${h.rating}/10` : ''}{h.reviews ? ` (${h.reviews})` : ''}</div>
              </span>
              {res.priced && (h.cost != null
                ? <span className="cost">{inr(h.cost)}<small>{inr(h.cost_pp)}/person{h.cost_meal ? ` · ${MEAL_SHORT[h.cost_meal] || ''}` : ''}</small></span>
                : <span className="cost none">No rooms</span>)}
            </button>
          ))}
      </div>
      {res && res.total > res.hotels.length && <div className="wfd-muted" style={{ fontSize: 11.5, marginTop: 3 }}>Showing {res.hotels.length} of {res.total}. Type a name or area to find others.</div>}
    </div>
  );
}
