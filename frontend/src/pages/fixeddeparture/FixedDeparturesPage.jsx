import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, BedDouble, CalendarDays, Check, CheckCircle2, ChevronRight, ExternalLink, Loader2, Luggage, MapPin, Sparkles, Minus, Plane, PlaneLanding, PlaneTakeoff, Plus, RefreshCw, Search, Star, Users, UtensilsCrossed, X } from 'lucide-react';
import * as api from '../../services/api';
import { TIERS, city, cityShort, inr, niceDate, dateBits } from '../../components/fixeddeparture/fdUi';
import '../../components/fixeddeparture/fixedDeparture.css';
import { startFdPick, clearFdPick } from '../../components/fixeddeparture/fdPick';
import FdSearchBar from '../../components/fixeddeparture/FdSearchBar';
import CardPhotos from '../../components/liteapi/hotel/CardPhotos';
import { AMENITY_LABELS } from '../../components/liteapi/LiteApiHotelFilters';
import '../../components/liteapi/hotel/hotel.css';

/**
 * Customer pages: /fixed-departures (all packages) and /fixed-departures/{id} (one package).
 * Flight on a set date + Goa hotel in Deluxe (3★), Premium (4★) or VIP (5★).
 */
export default function FixedDeparturesPage({ path = '' }) {
  const idOf = (p) => (/^\/fixed-departures\/([a-z0-9-]+)/i.exec(p || '') || [])[1] || '';
  const [id, setId] = useState(() => idOf(path || window.location.pathname));
  useEffect(() => {
    const back = () => setId(idOf(window.location.pathname));
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const go = (url) => { window.history.pushState({}, '', url); setId(idOf(url)); window.scrollTo(0, 0); };
  // One search for both pages: the list and a trip page share it, and both show the search bar.
  const [q, setQ] = useState(EMPTY_SEARCH);
  const [res, setRes] = useState(null);
  useEffect(() => { api.fdList().then(setRes); }, []);
  const packages = (res && res.packages) || [];
  return (
    <div className="wfd wfd-page">
      {id ? <PackageDetail id={id} packages={packages} onBack={() => go('/fixed-departures')} onSearch={(nq) => { setQ(nq); go('/fixed-departures'); }} />
        : <PackageList res={res} q={q} setQ={setQ} onOpen={(p, q) => go(`/fixed-departures/${p.id}?${new URLSearchParams({ tier: (q && q.level) || '', ad: String((q && q.adults) || 2), ch: String((q && q.kids) || 0) })}`)} />}
    </div>
  );
}

const photoOf = (p, tier) => p.photo || (tier && tier.hotel_photo) || (p.tiers.find((t) => t.hotel_photo) || {}).hotel_photo || '';

function DemoNote() {
  return (
    <div className="wfd-demo" style={{ marginBottom: 14 }}>
      <AlertTriangle size={18} color="#B45309" style={{ flex: 'none', marginTop: 1 }} />
      <div><b>Demo:</b> these packages use sample flights for testing. Online booking opens soon.</div>
    </div>
  );
}

const EMPTY_SEARCH = { from: '', date: '', adults: 2, kids: 0, level: '' };
const groupPrice = (t, ad, ch) => (t ? t.price_adult * ad + (t.price_child > 0 ? t.price_child : t.price_adult) * ch + (ad === 1 && ch === 0 ? t.single_extra : 0) : 0);

function PackageList({ res, q, setQ, onOpen }) {
  const list = (res && res.packages) || [];
  const people = q.adults + q.kids;

  const match = (p, withDate) => (!q.from || p.origin === q.from) && (!q.level || p.tiers.some((t) => t.tier === q.level))
    && (!withDate || !q.date || p.depart_date === q.date);
  const exact = list.filter((p) => match(p, true));
  // No departure on the chosen day: the nearest days instead.
  const near = q.date && !exact.length
    ? list.filter((p) => match(p, false)).sort((a, b) => Math.abs(new Date(a.depart_date) - new Date(q.date)) - Math.abs(new Date(b.depart_date) - new Date(q.date))).slice(0, 6)
    : [];
  const shown = exact.length ? exact : near;
  const searched = q.from || q.date || q.level;

  return (
    <>
      <FdSearchBar packages={list} value={q} onSearch={setQ} />
      <div className="wfd-hero">
        <div className="in">
          <h1>Fixed Departures to Goa</h1>
          <p>Flights on set dates with your hotel already chosen. Pick a date, pick your level, and go.</p>
          <div className="tiers">
            {TIERS.map((t) => <span key={t.id} className={'wfd-chip ' + t.id} style={{ fontSize: 12.5, padding: '4px 12px' }}>{t.label} · {'★'.repeat(t.stars)} hotel</span>)}
          </div>
        </div>
      </div>
      <div className="wfd-wrap">
        {res && res.demo && list.length > 0 && <DemoNote />}
        {res && res.success && list.length > 0 && (
          <div className="wfd-row" style={{ marginBottom: 12 }}>
            <b style={{ fontSize: 16 }}>
              {near.length ? `No departure on ${niceDate(q.date)}. Nearest dates:` : `${shown.length} departure${shown.length === 1 ? '' : 's'}${q.from ? ` from ${cityShort(q.from)}` : ''}${q.date ? ` on ${niceDate(q.date)}` : ''}`}
            </b>
            <span className="wfd-sp" />
            {searched && <button type="button" className="wfd-btn sm" onClick={() => setQ({ ...EMPTY_SEARCH, adults: q.adults, kids: q.kids })}>Show all departures</button>}
          </div>
        )}
        {!res && <div className="wfd-empty"><Loader2 className="wfd-spin" /> Loading packages…</div>}
        {res && !res.success && <div className="wfd-msg">{res.error || 'Could not load packages.'}</div>}
        {res && res.success && !shown.length && (
          <div className="wfd-empty wfd-card">
            <CalendarDays size={32} color="#C9962B" />
            <div style={{ fontWeight: 800, color: '#0B1F3A', fontSize: 16, marginTop: 6 }}>{list.length ? 'No departure matches your search' : 'New departures are coming soon'}</div>
            <div>{list.length ? 'Try another city, date or hotel level.' : 'Please check back in a few days.'}</div>
          </div>
        )}
        <div className="wfd-cards">
          {shown.map((p) => {
            const lvl = q.level ? p.tiers.find((t) => t.tier === q.level) : null;
            const img = photoOf(p, lvl);
            const low = p.seats_left > 0 && p.seats_left <= 9;
            const tooFew = p.seats_left < people;
            const per = lvl ? lvl.price_adult : p.from_price;
            const total = lvl ? groupPrice(lvl, q.adults, q.kids) : 0;
            const open = () => onOpen(p, q);
            return (
              <div key={p.id} className="wfd-pc" role="button" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
                <div className="im">
                  {img ? <img src={img} alt="" loading="lazy" /> : null}
                  <span className={'seats' + (low || !p.seats_left ? ' low' : '')}>{p.seats_left ? (low ? `Only ${p.seats_left} seats left` : `${p.seats_left} seats left`) : 'Sold out'}</span>
                </div>
                <div className="bd">
                  <div className="tt">{p.title}</div>
                  <div className="rt"><Plane size={13} />{cityShort(p.origin)} → {city(p.destination)}</div>
                  <div className="rt"><CalendarDays size={13} />{dateBits(p.depart_date).w}, {dateBits(p.depart_date).d} – {dateBits(p.return_date).d} · {p.nights} nights</div>
                  <div className="wfd-row" style={{ gap: 5 }}>{p.tiers.map((t) => <span key={t.tier} className={'wfd-chip ' + t.tier} style={q.level && t.tier !== q.level ? { opacity: 0.45 } : undefined}>{t.label}</span>)}</div>
                  {tooFew && p.seats_left > 0 && <div className="wfd-muted" style={{ fontSize: 12, color: '#B91C1C' }}>Only {p.seats_left} seats for your {people} travellers</div>}
                  <div className="pr">
                    <div>
                      <small>{lvl ? `${lvl.label}, per person` : 'From, per person'}</small><b>{inr(per)}</b>
                      {lvl && <small>{inr(total)} for {people} traveller{people > 1 ? 's' : ''}</small>}
                    </div>
                    <span className="wfd-btn go sm">View trip</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

function PackageDetail({ id, packages, onBack, onSearch }) {
  const [res, setRes] = useState(null);
  const [tier, setTier] = useState('');
  const [adults, setAdults] = useState(2);
  const [kids, setKids] = useState(0);
  const [asked, setAsked] = useState(false);
  const [alt, setAlt] = useState(null);          // hotel the customer switched to: { tier, id, name, photo, area, meal, extra }
  const [going, setGoing] = useState(false);
  const [altNote, setAltNote] = useState('');
  const [useAlt, setUseAlt] = useState(false);   // the customer's own hotel is the one selected
  // Back from the Hotels page: ?tier=vip&hotel=ID&ad=2&ch=0 (the hotel the customer picked there). Read once.
  const [back] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return { tier: q.get('tier') || '', hotel: q.get('hotel') || '', ad: parseInt(q.get('ad'), 10), ch: parseInt(q.get('ch'), 10) };
  });

  useEffect(() => {
    let on = true;
    setRes(null);
    if (window.location.search) { if (back.hotel) clearFdPick(); window.history.replaceState(window.history.state, '', window.location.pathname); }
    api.fdGet(id).then((r) => {
      if (!on) return;
      setRes(r);
      if (!r.success || !r.package.tiers.length) return;
      const pk = r.package;
      const backTier = pk.tiers.find((t) => t.tier === back.tier);
      const ad = back.ad >= 1 ? Math.min(9, back.ad) : 2;
      const ch = back.ch >= 0 ? Math.min(6, back.ch) : 0;
      if (back.ad >= 1) { setAdults(ad); setKids(ch); }
      setTier((backTier || pk.tiers.find((t) => t.tier === 'premium') || pk.tiers[0]).tier);
      if (backTier && back.hotel && back.hotel !== backTier.hotel_id) {
        setAltNote('Checking the price of the hotel you picked…');
        api.fdHotelOptions({ id, tier: backTier.tier, adults: ad, children: ch, hotel_id: back.hotel }).then((o) => {
          if (!on) return;
          const h = o.success && o.hotels && o.hotels[0];
          if (h) { setAlt({ ...h, tier: backTier.tier }); setUseAlt(true); setTier(backTier.tier); setAltNote(''); }
          else setAltNote(o.success ? 'Sorry, the hotel you picked has no rooms for your group on these dates. You have the package hotel.' : (o.error || 'Could not check that hotel.'));
        });
      }
    });
    return () => { on = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Travellers changed: price the chosen hotel again (rooms and prices depend on the group).
  const altId = alt && alt.id;
  useEffect(() => {
    if (!altId) return undefined;
    let live = true;
    api.fdHotelOptions({ id, tier: alt.tier, adults, children: kids, hotel_id: altId }).then((r) => {
      if (!live) return;
      const h = r.success && r.hotels && r.hotels[0];
      if (h) setAlt((a) => (a && a.id === h.id ? { ...a, ...h } : a));
      else { setAlt(null); setUseAlt(false); setAltNote('Your chosen hotel has no rooms for this group, so we put back the package hotel.'); }
    });
    return () => { live = false; };
  }, [adults, kids]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = res && res.success ? res.package : null;
  const t = p && p.tiers.find((x) => x.tier === tier);
  const price = useMemo(() => {
    if (!t) return null;
    const child = t.price_child > 0 ? t.price_child : t.price_adult;
    const single = adults === 1 && kids === 0 ? t.single_extra : 0;
    const extra = useAlt && alt && alt.tier === t.tier ? alt.extra : 0;
    return { adult: t.price_adult, child, single, extra, total: t.price_adult * adults + child * kids + single + extra };
  }, [t, adults, kids, alt, useAlt]);

  // The search bar starts with this trip's city, date, travellers and level.
  const sv = useMemo(() => (p ? { from: p.origin, date: p.depart_date, adults, kids, level: tier } : { ...EMPTY_SEARCH, adults, kids }), [p, tier, adults, kids]);
  const search = (nq) => {
    // Same city and date: this trip, so just update travellers and level here.
    if (p && nq.from === p.origin && nq.date === p.depart_date) {
      setAdults(Math.max(1, Math.min(9, nq.adults))); setKids(Math.max(0, Math.min(6, nq.kids)));
      if (nq.level && p.tiers.some((x) => x.tier === nq.level)) setTier(nq.level);
      return;
    }
    onSearch(nq);
  };
  const bar = <FdSearchBar packages={packages} value={sv} onSearch={search} />;

  if (!res) return <>{bar}<div className="wfd-empty"><Loader2 className="wfd-spin" /> Loading trip…</div></>;
  if (!p) {
    return (
      <>{bar}<div className="wfd-wrap"><div className="wfd-empty wfd-card">
        <div style={{ fontWeight: 800, color: '#0B1F3A', fontSize: 16 }}>{res.error || 'This trip is not available.'}</div>
        <button type="button" className="wfd-btn go" style={{ marginTop: 12 }} onClick={onBack}>See all departures</button>
      </div></div></>
    );
  }
  const people = adults + kids;
  const soldOut = !p.seats_left || !res.open;
  const img = photoOf(p, t);

  return (
    <>{bar}
    <div className="wfd-wrap">
      <button type="button" className="wfd-btn" onClick={onBack} style={{ marginBottom: 12 }}><ArrowLeft size={14} />All departures</button>
      {p.demo && <DemoNote />}
      <div className="wfd-det">
        <div>
          <div className="wfd-banner">{img && <img src={img} alt="" />}</div>
          <h2 style={{ fontSize: 26, marginTop: 14 }}>{p.title}</h2>
          <div className="wfd-row wfd-muted" style={{ marginTop: 4 }}>
            <span><Plane size={14} /> {cityShort(p.origin)} → {city(p.destination)}</span>
            <span><CalendarDays size={14} /> {niceDate(p.depart_date)} – {niceDate(p.return_date)}</span>
            <span className="wfd-chip">{p.nights} nights</span>
          </div>

          <div className="wfd-card wfd-sec">
            <h4>Your flights</h4>
            <div className="wfd-ftrip">
              <FlightCard label="Going" icon={<PlaneTakeoff size={18} />} f={p.onward} from={p.origin} to={p.destination} date={p.depart_date} />
              {p.return ? <FlightCard label="Coming back" icon={<PlaneLanding size={18} />} f={p.return} from={p.destination} to={p.origin} date={p.return_date} />
                : <div className="wfd-muted" style={{ fontSize: 13 }}>Coming back flight is not part of this package.</div>}
            </div>
          </div>

          <div className="wfd-card wfd-sec">
            <h4>Choose your hotel level</h4>
            {altNote && <div className="wfd-muted" style={{ fontSize: 12.5, margin: '0 0 10px' }}>{altNote.startsWith('Checking') && <Loader2 size={12} className="wfd-spin" />} {altNote}</div>}
            <div className="wgh-list">
              {alt && (() => {
                const at = p.tiers.find((x) => x.tier === alt.tier);
                if (!at) return null;
                const mine = { ...at, hotel_id: alt.id, hotel_name: alt.name, hotel_photo: alt.photo, hotel_stars: alt.stars, hotel_area: alt.area, district: '',
                  rating: alt.rating, reviews: alt.reviews, amenities: [], meal: MEAL[alt.meal] || at.meal, room_name: alt.room || '' };
                return <TierCard key="mine" x={mine} i={0} on={useAlt && tier === alt.tier} nights={p.nights} mine={alt}
                  onPick={() => { setTier(alt.tier); setUseAlt(true); }} onRemove={() => { setAlt(null); setUseAlt(false); }} />;
              })()}
              {p.tiers.map((x, i) => <TierCard key={x.tier} x={x} i={i + 1} on={x.tier === tier && !(useAlt && alt && alt.tier === tier)} nights={p.nights}
                onPick={() => { setTier(x.tier); setUseAlt(false); }} />)}
            </div>
            {t && (
              <div className="wfd-alt">
                <div style={{ flex: 1 }}><b>{alt ? 'Want another hotel?' : `Want a different ${t.hotel_stars}★ hotel?`}</b><div className="wfd-muted" style={{ fontSize: 12 }}>Pick any {t.hotel_stars}-star Goa hotel on our Hotels page. You pay only the difference.</div></div>
                <button type="button" className="wfd-btn go sm" disabled={going} onClick={() => { setGoing(true); startFdPick({ pkg: p.id, tier: t.tier, label: t.label, stars: t.hotel_stars, title: p.title, checkin: p.depart_date, checkout: p.return_date, adults, kids, current: alt ? alt.id : '' }); }}>{going ? <Loader2 size={12} className="wfd-spin" /> : <RefreshCw size={12} />}Change hotel</button>
              </div>
            )}
          </div>

          {(p.description || p.inclusions.length > 0) && (
            <div className="wfd-card wfd-sec">
              {p.description && <><h4>About this trip</h4><p style={{ whiteSpace: 'pre-line', margin: '0 0 12px' }}>{p.description}</p></>}
              {p.inclusions.length > 0 && <><h4>What is included</h4><ul className="wfd-inc">{p.inclusions.map((x, i) => <li key={i}><CheckCircle2 size={15} />{x}</li>)}</ul></>}
            </div>
          )}
        </div>

        <div className="wfd-side">
          <div className="wfd-card">
            <h4 style={{ fontSize: 16, marginBottom: 6 }}><Users size={16} /> Travellers</h4>
            <Counter label="Adults" sub="12 years +" value={adults} min={1} max={Math.max(1, Math.min(9, p.seats_left - kids))} onChange={setAdults} />
            <Counter label="Children" sub="2 – 11 years" value={kids} min={0} max={Math.max(0, Math.min(6, p.seats_left - adults))} onChange={setKids} />
            {t && price && (
              <div style={{ marginTop: 10 }}>
                <div className="wfd-sum"><span>{t.label} · {adults} adult{adults > 1 ? 's' : ''} × {inr(price.adult)}</span><b>{inr(price.adult * adults)}</b></div>
                {kids > 0 && <div className="wfd-sum"><span>{kids} child{kids > 1 ? 'ren' : ''} × {inr(price.child)}</span><b>{inr(price.child * kids)}</b></div>}
                {price.single > 0 && <div className="wfd-sum"><span>Single room extra</span><b>{inr(price.single)}</b></div>}
                {useAlt && alt && alt.tier === t.tier && <div className="wfd-sum"><span>Hotel change: {alt.name}</span><b>{alt.extra > 0 ? '+' + inr(alt.extra) : '₹0'}</b></div>}
                <div className="wfd-total"><span>Total</span><span>{inr(price.total)}</span></div>
                <div className="wfd-muted" style={{ fontSize: 11.5 }}>Flights, {p.nights} nights hotel{t.meal ? `, ${t.meal.toLowerCase()}` : ''} · {people} traveller{people > 1 ? 's' : ''}</div>
              </div>
            )}
            <button type="button" className="wfd-btn go" style={{ width: '100%', justifyContent: 'center', marginTop: 12, padding: '11px 14px', fontSize: 15 }} disabled={soldOut || !t} onClick={() => setAsked(true)}>
              {soldOut ? 'Sold out' : 'Book this trip'}
            </button>
            {asked && (
              <div className="wfd-msg ok" style={{ marginTop: 10 }}>
                <b>Demo:</b> online booking for Fixed Departures opens soon. Your choice: {t?.label} · {useAlt && alt && alt.tier === tier ? alt.name : t?.hotel_name}, {people} traveller{people > 1 ? 's' : ''}, {inr(price?.total)}.
              </div>
            )}
            <div className="wfd-row wfd-muted" style={{ fontSize: 12, marginTop: 10 }}><Luggage size={13} />{p.onward?.check_in_baggage ? `${p.onward.check_in_baggage} check-in bag` : 'Baggage as per airline'}{p.onward?.cabin_baggage ? ` · ${p.onward.cabin_baggage} cabin` : ''}</div>
            <div className="wfd-muted" style={{ fontSize: 12, marginTop: 4 }}>{p.seats_left} seats left on this date</div>
          </div>
        </div>
      </div>
    </div>
    </>
  );
}

const MEAL = { room_only: 'Room only', breakfast: 'Breakfast', half_board: 'Breakfast & dinner', full_board: 'All meals', all_inclusive: 'All inclusive', dinner: 'Dinner', lunch: 'Lunch', other: 'Meals vary' };

const CARD_AMENITIES = ['pool', 'beach', 'spa', 'restaurant', 'bar', 'free_wifi', 'airport_shuttle', 'lake_view'];
const rateWord = (r) => (r >= 9 ? 'Exceptional' : r >= 8 ? 'Excellent' : r >= 7 ? 'Very good' : r >= 6 ? 'Good' : 'Rated');

/** One hotel level, drawn like a hotel card on the Hotels page (photos | details | rating + price). */
function TierCard({ x, i, on, nights, onPick, mine = null, onRemove }) {
  const [liked, setLiked] = useState([]);
  const hotel = { id: x.hotel_id, name: x.hotel_name, photo: x.hotel_photo };
  const r = Number(x.rating) || 0;
  const perks = [];
  if (x.meal) perks.push(`${x.meal} included`);
  perks.push(`${nights} nights stay`);
  CARD_AMENITIES.filter((a) => (x.amenities || []).includes(a)).slice(0, 3).forEach((a) => perks.push(AMENITY_LABELS[a] || a));
  const details = () => window.open(`/hotels?hotel=${encodeURIComponent(x.hotel_id)}`, '_blank', 'noopener');
  return (
    <article className={'wgh-card wfd-hc' + (on ? ' on' : '') + (mine ? ' mine' : '')} style={{ '--i': i }}>
      <CardPhotos hotel={hotel} label={`Choose ${x.label}: ${x.hotel_name}`} onOpen={onPick} onPhotos={details}
        onInfo={(id, info) => { if (info.liked && info.liked.length) setLiked(info.liked); }}>
        <span className={'wgh-tag wfd-tag ' + (mine ? 'mine' : x.tier)}>{mine ? `Your choice · ${x.label}` : x.label}</span>
      </CardPhotos>
      <div className="wgh-card-main">
        <div className="wgh-stars" aria-label={`${x.hotel_stars} star`}>
          {Array.from({ length: Math.min(5, x.hotel_stars) }).map((_, k) => <Star key={k} size={13} fill="currentColor" />)}
        </div>
        <h3 className="wgh-name">{x.hotel_name}</h3>
        {x.hotel_area && <div className="wgh-where"><MapPin size={13} /> {x.hotel_area}{x.district ? ` · ${x.district}` : ''}</div>}
        {liked.length > 0 && <div className="wgh-liked"><Sparkles size={14} /> <span><b>Guests liked:</b> {liked.join(', ')}</span></div>}
        <ul className="wgh-perks">{perks.slice(0, 4).map((p) => <li key={p}><Check size={13} /> {p}</li>)}</ul>
        <div className="wgh-room">
          <b title={x.room_name || ''}>{x.room_name || 'Standard room'}</b>
          <span><UtensilsCrossed size={12} /> {x.meal || 'Meal plan as per hotel'}</span>
        </div>
      </div>
      <div className="wgh-card-side">
        {r > 0 ? (
          <div className="wgh-rate">
            <div><b>{rateWord(r)}</b>{x.reviews ? <small>{Number(x.reviews).toLocaleString('en-IN')} reviews</small> : null}</div>
            <span>{r.toFixed(1)}</span>
          </div>
        ) : <div />}
        <div className="wgh-price">
          <small>Package price per person</small>
          <b>{inr(x.price_adult)}</b>
          {mine ? <em className="wfd-extra">{mine.extra > 0 ? `+ ${inr(mine.extra)} hotel difference for your group` : 'No extra cost'}</em> : <em>Flights + {nights} nights hotel</em>}
          <button type="button" className={'wgh-cta' + (on ? ' wfd-chosen' : '')} onClick={onPick}>
            {on ? <><CheckCircle2 size={16} /> Selected</> : <>{mine ? 'Select this hotel' : `Choose ${x.label}`} <ChevronRight size={16} /></>}
          </button>
          {mine && onRemove && <button type="button" className="wfd-link" style={{ alignSelf: 'flex-end', marginTop: 4, color: '#B91C1C' }} onClick={onRemove}>Remove this hotel</button>}
        </div>
      </div>
    </article>
  );
}

function FlightCard({ label, icon, f, from, to, date }) {
  return (
    <div className="wfd-fcard">
      <div style={{ color: '#C9962B' }}>{icon}</div>
      <div>
        <div className="lb">{label} · {niceDate(f?.depart_date || date)}</div>
        <div style={{ fontWeight: 800 }}>{f ? `${f.airline} ${f.flight_number}` : 'Flight details soon'}</div>
      </div>
      <div className="tm">{f?.depart_time || '--:--'}<small>{cityShort(from)}</small></div>
      <div className="tm">{f?.arrive_time || '--:--'}<small>{cityShort(to)}</small></div>
    </div>
  );
}

function Counter({ label, sub, value, min, max, onChange }) {
  return (
    <div className="wfd-cnt">
      <div><b>{label}</b><div className="wfd-muted" style={{ fontSize: 11.5 }}>{sub}</div></div>
      <div className="ctl">
        <button type="button" disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={`Fewer ${label}`}><Minus size={13} /></button>
        <b style={{ minWidth: 16, textAlign: 'center' }}>{value}</b>
        <button type="button" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={`More ${label}`}><Plus size={13} /></button>
      </div>
    </div>
  );
}
