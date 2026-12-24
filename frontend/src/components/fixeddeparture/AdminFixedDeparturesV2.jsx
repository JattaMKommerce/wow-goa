import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, BedDouble, CalendarDays, ChevronDown, ChevronUp, ImagePlus, Loader2, Pencil, Plane, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import * as api from '../../services/api';
import { MEALS, city, cityShort, inr, niceDate, nightsBetween } from './fdUi';
import { FlightStep } from './AdminFixedDepartures';
import './fixedDeparture.css';

/**
 * Admin / super admin: Fixed Departures in 3 kinds, one tab each.
 *   no_flight   — fixed dates + hand-typed Goa hotels (3★ / 4★ / 5★, 3 to 5 each)
 *   with_flight — the same + Air IQ going and return flight (API fare shown, admin may change it) + free airport transfers
 *   choose_own  — a route to Goa; customers pick the date (live Air IQ fares) and 2-6 nights; hotel prices per night
 */
export const FDX_CATS = [
  { id: 'no_flight', label: 'No Flight Packages', full: 'Fixed Departures – No Flight Packages', Icon: BedDouble,
    note: 'Fixed dates + Goa hotels. Guests reach Goa on their own. Sightseeing and Self Drive can be added by the guest.' },
  { id: 'with_flight', label: 'With Flight Packages', full: 'Fixed Departures – With Flight Packages', Icon: Plane,
    note: 'Air IQ going and return flight on fixed dates + Goa hotels + free airport pickup and drop.' },
];
const LEVELS = [3, 4, 5];
const MIN_HOTELS = 3;
const MAX_HOTELS = 5;
const MAX_PHOTOS = 8;
const STATUS_LABEL = { draft: 'Draft', published: 'Live on website', closed: 'Closed' };
const NIGHT_OPTIONS = [2, 3, 4, 5, 6];
const emptyHotel = (level) => ({ key: Math.random().toString(36).slice(2), level, name: '', area: '', room_type: '', meal: 'Breakfast', description: '', photos: [], price_adult: '', price_child: '', single_extra: '', open: true });

export default function AdminFixedDeparturesV2() {
  const [cat, setCat] = useState('no_flight');
  const [list, setList] = useState(null);
  const [air, setAir] = useState(null);
  const [msg, setMsg] = useState(null);
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState(null);   // null = list, {} = new, package = edit
  const [busy, setBusy] = useState('');
  const info = FDX_CATS.find((c) => c.id === cat);

  const load = useCallback(async (c) => {
    setList(null);
    const res = await api.fdxAdminList(c);
    if (!res.success) { setMsg({ bad: true, text: res.error || 'Could not load packages.' }); setList([]); return; }
    setList(res.packages || []);
  }, []);
  useEffect(() => { load(cat); }, [cat, load]);
  useEffect(() => { api.fdAdminStatus().then((r) => setAir(r && r.success ? r : { demo: true })); }, []);

  const setStatus = async (p, status) => {
    if (status === 'closed' && !window.confirm(`Close "${p.title}"? Customers will no longer see it.`)) return;
    setBusy(p.id + status);
    const res = await api.fdxAdminSetStatus(p.id, status);
    setBusy('');
    if (!res.success) { setMsg({ bad: true, text: res.error }); return; }
    setMsg({ text: status === 'published' ? `"${p.title}" is live on the website.` : `"${p.title}" moved to ${STATUS_LABEL[status]}.` });
    load(cat);
  };
  const remove = async (p) => {
    if (!window.confirm(`Delete the draft "${p.title}"? This cannot be undone.`)) return;
    setBusy(p.id + 'del');
    const res = await api.fdxAdminDelete(p.id);
    setBusy('');
    if (!res.success) { setMsg({ bad: true, text: res.error }); return; }
    setMsg({ text: 'Draft deleted.' });
    load(cat);
  };
  const edit = async (p) => {
    const r = await api.fdxAdminGet(p.id);
    if (r.success) setEditing(r.package); else setMsg({ bad: true, text: r.error });
  };

  const demo = !air || air.demo;
  if (editing) {
    return (
      <div className="wfd wfa" style={{ background: '#F8F5EF', borderRadius: 16, padding: 18 }}>
        <PackageMaker cat={editing.category || cat} initial={editing} demo={demo}
          onClose={() => setEditing(null)}
          onSaved={(p, published) => {
            setEditing(null);
            const left = (p.problems || []).length;
            setMsg(published ? { text: `"${p.title}" is saved and live on the website.` }
              : { bad: left > 0 && p.status !== 'published', text: `"${p.title}" is saved${p.status === 'published' ? ' (live)' : ' as a draft'}.${left ? ` Before it can go live: ${left} thing${left > 1 ? 's' : ''} to finish (open Edit to see).` : ''}` });
            load(cat);
          }} />
      </div>
    );
  }

  const shown = (list || []).filter((p) => !filter || p.status === filter);
  return (
    <div className="wfd wfa" style={{ background: '#F8F5EF', borderRadius: 16, padding: 18 }}>
      <div className="wfd-row" style={{ marginBottom: 12 }}>
        <div>
          <h3 style={{ fontSize: 20 }}><Plane size={18} style={{ marginRight: 6 }} />Fixed Departures</h3>
          <div className="wfd-muted" style={{ fontSize: 13 }}>Three kinds of package. Hotels are typed in by you: 3★, 4★ and 5★, with 3 to 5 hotels each.</div>
        </div>
        <span className="wfd-sp" />
        <button type="button" className="wfd-btn" onClick={() => load(cat)}><RefreshCw size={14} />Refresh</button>
        <button type="button" className="wfd-btn go" onClick={() => setEditing({ category: cat })}><Plus size={15} />New package</button>
      </div>

      <div className="wfa-tabs" role="tablist">
        {FDX_CATS.map(({ id, label, Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={cat === id} className={cat === id ? 'on' : ''} onClick={() => { setCat(id); setFilter(''); setMsg(null); }}>
            <Icon size={16} />{label}
          </button>
        ))}
      </div>
      <div className="wfa-catnote"><b>{info.full}:</b> {info.note}</div>

      {demo && cat !== 'no_flight' && (
        <div className="wfd-demo" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} color="#B45309" style={{ flex: 'none', marginTop: 1 }} />
          <div><b>Demo mode:</b> Air IQ flights and fares are <b>samples</b> until the Air IQ API address is added. Everything else works.</div>
        </div>
      )}
      {msg && <div className={'wfd-msg' + (msg.bad ? '' : ' ok')} style={{ marginBottom: 12, whiteSpace: 'pre-line' }}>{msg.text}</div>}

      <div className="wfd-row" style={{ marginBottom: 10 }}>
        {[['', 'All'], ['published', 'Live'], ['draft', 'Drafts'], ['closed', 'Closed']].map(([k, l]) => (
          <button key={k} type="button" className={'wfd-btn sm' + (filter === k ? ' dark' : '')} onClick={() => setFilter(k)}>
            {l} {list && <span style={{ opacity: .7 }}>({list.filter((p) => !k || p.status === k).length})</span>}
          </button>
        ))}
      </div>

      {!list && <div className="wfd-empty"><Loader2 className="wfd-spin" /> Loading…</div>}
      {list && !shown.length && (
        <div className="wfd-empty wfd-card">
          <info.Icon size={30} color="#C9962B" />
          <div style={{ fontWeight: 800, color: '#0B1F3A', marginTop: 6 }}>No packages {filter ? 'here' : 'yet'}</div>
          <div>Click <b>New package</b> to make the first {info.label.toLowerCase().replace(/s$/, '')}.</div>
        </div>
      )}
      <div className="wfd-list">
        {shown.map((p) => {
          const photo = p.photos[0] || (p.hotels.find((h) => h.photos.length) || { photos: [] }).photos[0];
          return (
            <div className="wfd-item" key={p.id}>
              {photo ? <img src={photo} alt="" loading="lazy" /> : <div className="ph"><info.Icon /></div>}
              <div>
                <div className="wfd-row" style={{ gap: 6 }}>
                  <span className="t">{p.title}</span>
                  <span className={'wfd-chip ' + p.status}>{STATUS_LABEL[p.status] || p.status}</span>
                  {(p.onward?.demo || p.return?.demo) && <span className="wfd-chip" title="Made with sample flights">Sample flight</span>}
                </div>
                <div className="m">{summary(p)}</div>
                <div className="m">
                  {LEVELS.map((l) => <span key={l} className={'wfa-cnt' + (p.hotel_count[l] >= MIN_HOTELS ? ' ok' : '')}>{l}★ {p.hotel_count[l]} hotel{p.hotel_count[l] === 1 ? '' : 's'}</span>)}
                  {p.category !== 'choose_own' && <span> · {p.seats_left} of {p.seats_total} seats left</span>}
                </div>
              </div>
              <div className="acts">
                <button type="button" className="wfd-btn sm" onClick={() => edit(p)}><Pencil size={13} />Edit</button>
                {p.status !== 'published' && <button type="button" className="wfd-btn sm go" disabled={busy === p.id + 'published'} onClick={() => setStatus(p, 'published')}>Publish</button>}
                {p.status === 'published' && <button type="button" className="wfd-btn sm" disabled={busy === p.id + 'closed'} onClick={() => setStatus(p, 'closed')}>Close</button>}
                {p.status === 'closed' && <button type="button" className="wfd-btn sm" onClick={() => setStatus(p, 'draft')}>Back to draft</button>}
                {p.status === 'draft' && p.seats_sold === 0 && <button type="button" className="wfd-btn sm red" disabled={busy === p.id + 'del'} onClick={() => remove(p)} aria-label="Delete draft"><Trash2 size={13} /></button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function summary(p) {
  if (p.category === 'choose_own') {
    const route = p.origin ? `${cityShort(p.origin)} → ${city(p.destination)}` : 'Route not chosen';
    const n = p.nights_options.length ? `${p.nights_options.join(', ')} nights` : 'no stay length';
    const sell = p.valid_from || p.valid_to ? ` · sell ${p.valid_from ? niceDate(p.valid_from) : 'now'} – ${p.valid_to ? niceDate(p.valid_to) : 'open'}` : '';
    return `${route} · ${n}${sell}`;
  }
  const dates = p.start_date ? `${niceDate(p.start_date)} – ${niceDate(p.end_date)} · ${p.nights} nights` : 'Dates not chosen';
  if (p.category === 'with_flight') return `${p.origin ? `${cityShort(p.origin)} → ${city(p.destination)} · ` : ''}${dates}${p.flight_adult ? ` · flight ${inr(p.flight_adult)} pp` : ''}`;
  return dates;
}

// ── package maker ─────────────────────────────────────────────────────────

function PackageMaker({ cat, initial, demo, onClose, onSaved }) {
  const info = FDX_CATS.find((c) => c.id === cat);
  const isNew = !initial.id;
  const [pkg, setPkg] = useState(() => ({
    id: initial.id || '', category: cat, title: initial.title || '', description: initial.description || '',
    inclusions: (initial.inclusions && initial.inclusions.length ? initial.inclusions : defaultInclusions(cat)).join('\n'),
    photos: initial.photos || [], start_date: initial.start_date || '', end_date: initial.end_date || '',
    seats_total: initial.seats_total || '', origin: initial.origin || '', destination: initial.destination || 'GOI',
    onward: initial.onward || null, return: initial.return || null,
    flight_adult: initial.id && cat === 'with_flight' ? String(initial.flight_adult || '') : '',
    flight_infant: initial.id && cat === 'with_flight' ? String(initial.flight_infant || '') : '',
    nights_options: initial.nights_options || [2, 3, 4],
    valid_from: initial.valid_from || '', valid_to: initial.valid_to || '',
  }));
  const [hotels, setHotels] = useState(() => (initial.hotels || []).map((h) => ({ ...h, key: h.id, open: false, price_adult: String(h.price_adult || ''), price_child: String(h.price_child || ''), single_extra: String(h.single_extra || '') })));
  const [sectors, setSectors] = useState(null);
  const [err, setErr] = useState('');
  const [problems, setProblems] = useState(initial.problems || []);
  const [saving, setSaving] = useState('');
  const set = (k, v) => setPkg((p) => ({ ...p, [k]: v }));
  const perNight = cat === 'choose_own';

  useEffect(() => { if (cat !== 'no_flight') api.fdAdminSectors().then((r) => setSectors(r.success ? r.sectors : [])); }, [cat]);
  const origins = useMemo(() => {
    const m = {};
    (sectors || []).filter((s) => s.to_goa).forEach((s) => { (m[s.origin] = m[s.origin] || []).push(s.destination); });
    return m;
  }, [sectors]);

  const apiAdult = (Number(pkg.onward?.price) || 0) + (Number(pkg.return?.price) || 0);
  const apiInfant = (Number(pkg.onward?.infant_price) || 0) + (Number(pkg.return?.infant_price) || 0);
  const flightSeats = Math.min(...[pkg.onward?.seats, pkg.return?.seats].filter((n) => n > 0).concat([Infinity]));
  const nights = cat === 'with_flight' ? nightsBetween(pkg.onward?.depart_date, pkg.return?.depart_date) : nightsBetween(pkg.start_date, pkg.end_date);

  const pickOrigin = (o) => {
    const goa = origins[o] || [];
    setPkg((p) => ({ ...p, origin: o, destination: goa.includes(p.destination) ? p.destination : (goa[0] || 'GOI'), onward: null, return: null, flight_adult: '', flight_infant: '',
      title: p.title || (o ? `Goa from ${cityShort(o)}` : '') }));
  };

  // hotels
  const setHotel = (key, k, v) => setHotels((list) => list.map((h) => (h.key === key ? { ...h, [k]: v } : h)));
  const addHotel = (level) => setHotels((list) => [...list, emptyHotel(level)]);
  const dropHotel = (h) => {
    if ((h.name || h.photos.length) && !window.confirm(`Remove ${h.name || 'this hotel'}?`)) return;
    setHotels((list) => list.filter((x) => x.key !== h.key));
  };

  const save = async (publish) => {
    setErr('');
    if (pkg.title.trim().length < 3) { setErr('Give the package a name.'); return; }
    const out = hotels.filter((h) => h.name.trim() || h.photos.length || Number(h.price_adult) > 0);
    const noName = out.find((h) => !h.name.trim());
    if (noName) { setErr(`A ${noName.level}★ hotel has no name. Type its name or remove it.`); return; }
    const body = {
      ...pkg,
      inclusions: pkg.inclusions.split('\n').map((x) => x.trim()).filter(Boolean),
      seats_total: Number(pkg.seats_total) || 0,
    };
    setSaving(publish ? 'pub' : 'draft');
    const res = await api.fdxAdminSave(body, out.map((h) => ({
      level: h.level, name: h.name, area: h.area, room_type: h.room_type, meal: h.meal, description: h.description, photos: h.photos,
      price_adult: Number(h.price_adult) || 0, price_child: Number(h.price_child) || 0, single_extra: Number(h.single_extra) || 0,
    })), publish);
    setSaving('');
    if (!res.success) { setErr(res.error || 'Could not save.'); return; }
    if (publish && !res.published) {
      // saved, but something is missing before it can go live: stay here and show the list
      setPkg((p) => ({ ...p, id: res.package.id }));
      setProblems(res.package.problems || []);
      setErr('Saved as a draft. It cannot go live yet. See the list below.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    onSaved(res.package, res.published);
  };

  return (
    <div>
      <div className="wfd-row" style={{ marginBottom: 12 }}>
        <button type="button" className="wfd-btn" onClick={onClose}><ArrowLeft size={14} />All packages</button>
        <h3 style={{ fontSize: 19 }}>{isNew ? 'New package' : 'Edit package'} · <span style={{ color: '#C9962B' }}>{info.full}</span></h3>
      </div>
      {demo && cat !== 'no_flight' && (
        <div className="wfd-demo" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} color="#B45309" style={{ flex: 'none', marginTop: 1 }} />
          <div><b>Demo mode:</b> flights and fares below are samples. Real Air IQ flights show here once the API address is added.</div>
        </div>
      )}
      {err && <div className="wfd-msg" style={{ marginBottom: 12 }}>{err}</div>}
      {problems.length > 0 && (
        <div className="wfa-problems">
          <b>To go live, finish these:</b>
          <ul>{problems.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}

      {/* 1 — about the package */}
      <div className="wfd-card wfd-sec">
        <h4><span className="n">1</span>About the package</h4>
        <div className="wfd-grid">
          <div className="wfd-f" style={{ gridColumn: '1 / -1' }}>
            <label>Package name</label>
            <input value={pkg.title} maxLength={160} placeholder="e.g. Goa New Year Special" onChange={(e) => set('title', e.target.value)} />
          </div>
          <div className="wfd-f" style={{ gridColumn: '1 / -1' }}>
            <label>Description (what guests read)</label>
            <textarea rows={3} value={pkg.description} maxLength={4000} onChange={(e) => set('description', e.target.value)} />
          </div>
          <div className="wfd-f" style={{ gridColumn: '1 / -1' }}>
            <label>What is included (one per line)</label>
            <textarea rows={4} value={pkg.inclusions} onChange={(e) => set('inclusions', e.target.value)} />
          </div>
        </div>
        <div className="wfd-f" style={{ marginTop: 10 }}>
          <label>Package photos</label>
          <PhotoBox photos={pkg.photos} onChange={(v) => set('photos', v)} />
        </div>
      </div>

      {/* 2 — dates / flights / route */}
      <div className="wfd-card wfd-sec">
        {cat === 'no_flight' && (
          <>
            <h4><span className="n">2</span>Dates and seats</h4>
            <div className="wfd-grid">
              <div className="wfd-f"><label>Check-in (start)</label><input type="date" value={pkg.start_date} onChange={(e) => set('start_date', e.target.value)} /></div>
              <div className="wfd-f"><label>Check-out (end)</label><input type="date" min={pkg.start_date || undefined} value={pkg.end_date} onChange={(e) => set('end_date', e.target.value)} /></div>
              <div className="wfd-f"><label>Seats (guests)</label><input type="number" min="1" max="999" value={pkg.seats_total} onChange={(e) => set('seats_total', e.target.value)} /></div>
            </div>
            {nights > 0 && <div className="wfd-row" style={{ marginTop: 10 }}><span className="wfd-chip"><CalendarDays size={12} />{nights} nights · {niceDate(pkg.start_date)} – {niceDate(pkg.end_date)}</span></div>}
          </>
        )}

        {cat === 'with_flight' && (
          <>
            <h4><span className="n">2</span>Flights (Air IQ), dates and seats</h4>
            <RouteSelect sectors={sectors} origins={origins} pkg={pkg} onOrigin={pickOrigin}
              onGoa={(d) => setPkg((p) => ({ ...p, destination: d, onward: null, return: null, flight_adult: '', flight_infant: '' }))} />
            {pkg.origin && (
              <>
                <div className="wfa-sub">Going flight</div>
                <FlightStep from={pkg.origin} to={pkg.destination} date={pkg.onward?.depart_date || pkg.goDate || ''} chosen={pkg.onward}
                  onDate={(d) => setPkg((p) => ({ ...p, goDate: d, onward: null, ...(p.return && p.return.depart_date <= d ? { return: null } : {}) }))}
                  onPick={(f) => setPkg((p) => ({ ...p, onward: f, flight_adult: '', flight_infant: '' }))} />
              </>
            )}
            {pkg.onward && (
              <>
                <div className="wfa-sub">Return flight</div>
                <FlightStep from={pkg.destination} to={pkg.origin} date={pkg.return?.depart_date || pkg.backDate || ''} chosen={pkg.return} after={pkg.onward.depart_date}
                  onDate={(d) => setPkg((p) => ({ ...p, backDate: d, return: null }))}
                  onPick={(f) => setPkg((p) => ({ ...p, return: f, flight_adult: '', flight_infant: '' }))} />
              </>
            )}
            {pkg.onward && pkg.return && (
              <div className="wfa-fare">
                <div className="wfd-row" style={{ marginBottom: 8 }}>
                  <span className="wfd-chip"><CalendarDays size={12} />{nights} nights · {niceDate(pkg.onward.depart_date)} – {niceDate(pkg.return.depart_date)}</span>
                  <span className="wfd-chip">Air IQ seats: {Number.isFinite(flightSeats) ? flightSeats : '—'}</span>
                </div>
                <div className="wfd-grid">
                  <PriceWithApi label="Flight price per person (going + return)" api={apiAdult} value={pkg.flight_adult} onChange={(v) => set('flight_adult', v)} />
                  <PriceWithApi label="Flight price per baby (under 2)" api={apiInfant} value={pkg.flight_infant} onChange={(v) => set('flight_infant', v)} />
                  <div className="wfd-f">
                    <label>Seats you sell</label>
                    <input type="number" min="1" max="999" value={pkg.seats_total} placeholder={Number.isFinite(flightSeats) ? String(flightSeats) : ''} onChange={(e) => set('seats_total', e.target.value)} />
                    {Number.isFinite(flightSeats) && Number(pkg.seats_total) > flightSeats && <div className="hint" style={{ color: '#B91C1C' }}>More than the {flightSeats} seats Air IQ has now.</div>}
                  </div>
                </div>
                <div className="hint" style={{ marginTop: 6 }}>Children (2–11) pay the adult flight price. Free airport pickup and drop are included; you choose the car after booking.</div>
              </div>
            )}
          </>
        )}

        {cat === 'choose_own' && (
          <>
            <h4><span className="n">2</span>Route and stay length</h4>
            <RouteSelect sectors={sectors} origins={origins} pkg={pkg} onOrigin={pickOrigin} onGoa={(d) => set('destination', d)} />
            <div className="wfd-f" style={{ marginTop: 12 }}>
              <label>Stay lengths guests can pick</label>
              <div className="wfd-row" style={{ gap: 6 }}>
                {NIGHT_OPTIONS.map((n) => {
                  const on = pkg.nights_options.includes(n);
                  return (
                    <button key={n} type="button" className={'wfd-btn sm' + (on ? ' dark' : '')}
                      onClick={() => set('nights_options', on ? pkg.nights_options.filter((x) => x !== n) : [...pkg.nights_options, n].sort((a, b) => a - b))}>
                      {n} nights
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="wfd-grid" style={{ marginTop: 10 }}>
              <div className="wfd-f"><label>Sell from (optional)</label><input type="date" value={pkg.valid_from} onChange={(e) => set('valid_from', e.target.value)} /></div>
              <div className="wfd-f"><label>Sell until (optional)</label><input type="date" min={pkg.valid_from || undefined} value={pkg.valid_to} onChange={(e) => set('valid_to', e.target.value)} /></div>
            </div>
            <div className="hint" style={{ marginTop: 8 }}>Dates, seats and flight fares come live from Air IQ for each day. Free airport pickup and drop are included.</div>
          </>
        )}
      </div>

      {/* 3 — hotels */}
      <div className="wfd-card wfd-sec">
        <h4><span className="n">3</span>Hotels (typed in by you)</h4>
        <div className="wfd-muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
          Each level needs {MIN_HOTELS} to {MAX_HOTELS} hotels. Prices are per person {perNight ? <b>per night</b> : <b>for the whole stay{nights > 0 ? ` (${nights} nights)` : ''}</b>}
          {cat === 'with_flight' ? ', hotel only (the flight price is added on top)' : ''}. Babies under 2 are free.
        </div>
        {LEVELS.map((level) => {
          const mine = hotels.filter((h) => h.level === level);
          return (
            <div key={level} className="wfa-level">
              <div className="wfa-level-h">
                <b>{'★'.repeat(level)} {level}-star hotels</b>
                <span className={'wfa-cnt' + (mine.length >= MIN_HOTELS ? ' ok' : '')}>{mine.length} of {MIN_HOTELS}–{MAX_HOTELS}</span>
                <span className="wfd-sp" />
                <button type="button" className="wfd-btn sm" disabled={mine.length >= MAX_HOTELS} onClick={() => addHotel(level)}><Plus size={13} />Add {level}★ hotel</button>
              </div>
              {!mine.length && <div className="wfd-muted" style={{ fontSize: 13 }}>No {level}★ hotels yet.</div>}
              {mine.map((h, i) => (
                <HotelForm key={h.key} h={h} n={i + 1} perNight={perNight}
                  onSet={(k, v) => setHotel(h.key, k, v)} onDrop={() => dropHotel(h)} />
              ))}
            </div>
          );
        })}
      </div>

      <div className="wfd-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="wfd-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="wfd-btn dark" disabled={!!saving} onClick={() => save(false)}>{saving === 'draft' ? <Loader2 size={14} className="wfd-spin" /> : null}Save draft</button>
        <button type="button" className="wfd-btn go" disabled={!!saving} onClick={() => save(true)}>{saving === 'pub' ? <Loader2 size={14} className="wfd-spin" /> : null}Save and publish</button>
      </div>
    </div>
  );
}

function defaultInclusions(cat) {
  if (cat === 'no_flight') return ['Hotel stay', 'Daily breakfast'];
  return ['Return flights', 'Hotel stay', 'Free airport pickup and drop', 'Daily breakfast'];
}

function RouteSelect({ sectors, origins, pkg, onOrigin, onGoa }) {
  if (!sectors) return <div className="wfd-muted"><Loader2 size={14} className="wfd-spin" /> Loading Air IQ routes…</div>;
  return (
    <div className="wfd-grid">
      <div className="wfd-f">
        <label>Guests fly from</label>
        <select value={pkg.origin} onChange={(e) => onOrigin(e.target.value)}>
          <option value="">Choose city…</option>
          {Object.keys(origins).sort((a, b) => cityShort(a).localeCompare(cityShort(b))).map((o) => <option key={o} value={o}>{cityShort(o)} ({o})</option>)}
        </select>
        {!Object.keys(origins).length && <div className="hint">Air IQ has no routes to Goa right now.</div>}
      </div>
      <div className="wfd-f">
        <label>Goa airport</label>
        <select value={pkg.destination} disabled={!pkg.origin} onChange={(e) => onGoa(e.target.value)}>
          {(origins[pkg.origin] || ['GOI', 'GOX']).map((d) => <option key={d} value={d}>{city(d)}</option>)}
        </select>
      </div>
    </div>
  );
}

/** Air IQ price on the left, the price used on the right (empty = the API price). */
function PriceWithApi({ label, api: apiPrice, value, onChange }) {
  const used = value === '' ? apiPrice : Number(value) || 0;
  const diff = used - apiPrice;
  return (
    <div className="wfd-f">
      <label>{label}</label>
      <div className="wfa-apiprice">
        <span className="api"><small>Air IQ rate</small><b>{inr(apiPrice)}</b></span>
        <input type="number" min="0" value={value} placeholder={String(Math.round(apiPrice))} onChange={(e) => onChange(e.target.value)} />
        {value !== '' && <button type="button" className="wfd-btn sm" onClick={() => onChange('')}>Use API rate</button>}
      </div>
      <div className="hint">{value === '' ? 'Using the Air IQ rate. Type a price to change it.' : `${diff >= 0 ? '+' : '−'}${inr(Math.abs(diff))} vs Air IQ`}</div>
    </div>
  );
}

function HotelForm({ h, n, perNight, onSet, onDrop }) {
  const per = perNight ? 'per night' : 'whole stay';
  return (
    <div className={'wfa-hotel' + (h.open ? ' open' : '')}>
      <div className="wfa-hotel-h" role="button" tabIndex={0} onClick={() => onSet('open', !h.open)} onKeyDown={(e) => { if (e.key === 'Enter') onSet('open', !h.open); }}>
        {h.photos[0] ? <img src={h.photos[0]} alt="" /> : <span className="ph"><BedDouble size={18} /></span>}
        <span className="nm"><b>{h.name || `Hotel ${n}`}</b><small>{[h.area, h.room_type, h.meal].filter(Boolean).join(' · ') || 'Fill in the details'}</small></span>
        <span className="pr">{Number(h.price_adult) > 0 ? <>{inr(h.price_adult)}<small>adult · {per}</small></> : <small>No price yet</small>}</span>
        <button type="button" className="wfd-btn sm red" aria-label="Remove hotel" onClick={(e) => { e.stopPropagation(); onDrop(); }}><Trash2 size={13} /></button>
        {h.open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </div>
      {h.open && (
        <div className="wfa-hotel-b">
          <div className="wfd-grid">
            <div className="wfd-f"><label>Hotel name</label><input value={h.name} maxLength={160} placeholder="e.g. Sea Breeze Resort" onChange={(e) => onSet('name', e.target.value)} /></div>
            <div className="wfd-f"><label>Area</label><input value={h.area} maxLength={120} placeholder="e.g. Calangute, North Goa" onChange={(e) => onSet('area', e.target.value)} /></div>
            <div className="wfd-f"><label>Room type</label><input value={h.room_type} maxLength={120} placeholder="e.g. Deluxe Room" onChange={(e) => onSet('room_type', e.target.value)} /></div>
            <div className="wfd-f"><label>Meals</label>
              <select value={h.meal} onChange={(e) => onSet('meal', e.target.value)}>{MEALS.map((m) => <option key={m}>{m}</option>)}</select>
            </div>
          </div>
          <div className="wfd-f" style={{ marginTop: 8 }}>
            <label>About the hotel (optional)</label>
            <textarea rows={2} value={h.description} maxLength={2000} onChange={(e) => onSet('description', e.target.value)} />
          </div>
          <div className="wfd-f" style={{ marginTop: 8 }}>
            <label>Hotel photos</label>
            <PhotoBox photos={h.photos} onChange={(v) => onSet('photos', v)} />
          </div>
          <div className="wfd-grid" style={{ marginTop: 8 }}>
            <div className="wfd-f"><label>Price per adult ({per})</label><input type="number" min="0" value={h.price_adult} onChange={(e) => onSet('price_adult', e.target.value)} /></div>
            <div className="wfd-f"><label>Price per child 2–11 ({per})</label><input type="number" min="0" value={h.price_child} placeholder="same as adult" onChange={(e) => onSet('price_child', e.target.value)} /></div>
            <div className="wfd-f"><label>Extra if 1 person alone ({per})</label><input type="number" min="0" value={h.single_extra} placeholder="0" onChange={(e) => onSet('single_extra', e.target.value)} /></div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Photos: upload from the computer (the site's own image upload) or paste a link; remove; first = cover. */
function PhotoBox({ photos, onChange }) {
  const [busy, setBusy] = useState(0);
  const [link, setLink] = useState('');
  const [err, setErr] = useState('');
  const add = async (files) => {
    setErr('');
    const room = MAX_PHOTOS - photos.length;
    const list = [...files].filter((f) => /^image\//.test(f.type)).slice(0, room);
    if (!list.length) { if (room <= 0) setErr(`At most ${MAX_PHOTOS} photos.`); return; }
    setBusy(list.length);
    const urls = [];
    for (const f of list) {
      if (f.size > 8 * 1024 * 1024) { setErr(`${f.name} is larger than 8 MB.`); setBusy((b) => b - 1); continue; }
      try { const u = await api.uploadImage(f); if (u && /^(https?:\/\/|\/)/.test(u)) urls.push(u); else setErr('A photo did not upload. Please try again.'); } catch (e) { setErr('A photo did not upload. Please try again.'); }
      setBusy((b) => b - 1);
    }
    onChange([...photos, ...urls].slice(0, MAX_PHOTOS));
  };
  const addLink = () => {
    const u = link.trim();
    if (!/^https?:\/\/\S+$/.test(u)) { setErr('Paste a full link starting with https://'); return; }
    if (photos.length >= MAX_PHOTOS) { setErr(`At most ${MAX_PHOTOS} photos.`); return; }
    onChange([...photos, u]); setLink(''); setErr('');
  };
  return (
    <div>
      <div className="wfa-photos">
        {photos.map((u, i) => (
          <div key={u} className="wfa-photo">
            <img src={u} alt="" />
            {i === 0 && <span className="cv">Cover</span>}
            <button type="button" aria-label="Remove photo" onClick={() => onChange(photos.filter((x) => x !== u))}><X size={12} /></button>
          </div>
        ))}
        {photos.length < MAX_PHOTOS && (
          <label className="wfa-photo add">
            {busy > 0 ? <Loader2 size={18} className="wfd-spin" /> : <ImagePlus size={20} />}
            <span>{busy > 0 ? 'Uploading…' : 'Add photos'}</span>
            <input type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          </label>
        )}
      </div>
      <div className="wfd-row" style={{ gap: 6, marginTop: 6 }}>
        <input className="wfa-link" value={link} placeholder="or paste a photo link (https://…)" onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }} />
        <button type="button" className="wfd-btn sm" onClick={addLink}>Add link</button>
        <span className="wfd-muted" style={{ fontSize: 12 }}>{photos.length}/{MAX_PHOTOS} · first photo is the cover</span>
      </div>
      {err && <div className="hint" style={{ color: '#B91C1C' }}>{err}</div>}
    </div>
  );
}
