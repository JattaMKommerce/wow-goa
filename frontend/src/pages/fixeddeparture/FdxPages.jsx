import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, BedDouble, CalendarDays, Car, Check, ChevronRight, Loader2, Plane, PlaneLanding, PlaneTakeoff, Users } from 'lucide-react';
import * as api from '../../services/api';
import { inr, niceDate, dateBits, city, cityShort } from '../../components/fixeddeparture/fdUi';
import '../../components/fixeddeparture/fixedDeparture.css';
import { LEVELS, FlightLine, HotelCard, Gallery, Counter, AddOnPicks, AddOnLines, addOnCost } from '../../components/fixeddeparture/fdxParts';
import { loadFdxState, saveFdxState, startFdxPick } from '../../components/fixeddeparture/fdxPick';
import ChooseOwnPage from './FdxChooseOwn';
import { FdxStepList, FdxStepBar } from '../../components/fixeddeparture/FdxSteps';

/**
 * Customer pages for Fixed Departures (3 kinds, each its own page):
 *   /fixed-departures                      -> choose the kind
 *   /fixed-departures/no-flight            -> "Fixed Departures – No Flight Packages" (list)
 *   /fixed-departures/no-flight/{id}       -> one package: level → hotel → add-ons → travellers → total
 *   /fixed-departures/with-flight[/{id}]   -> the same + Air IQ going/return flights (flight price added per person,
 *                                             babies pay the flight's baby fare) + free airport pickup and drop
 *   /fixed-departures/choose-own           -> no admin package: the customer builds the trip in 7 guided steps (FdxChooseOwn)
 */
export const FDX_KINDS = [
  { slug: 'no-flight', cat: 'no_flight', title: 'Fixed Departures – No Flight Packages', short: 'No Flight Packages', Icon: BedDouble,
    text: 'Fixed dates and a Goa hotel of your level. You reach Goa on your own. Add sightseeing and self drive if you like.' },
  { slug: 'with-flight', cat: 'with_flight', title: 'Fixed Departures – With Flight Packages', short: 'With Flight Packages', Icon: Plane,
    text: 'Return flights, a Goa hotel of your level and free airport pickup and drop, on fixed dates.' },
  { slug: 'choose-own', cat: 'choose_own', title: 'Choose Own Fixed Departures Packages', short: 'Choose Own Packages', Icon: CalendarDays,
    text: 'Build your own trip step by step: your city, your date on a live fare calendar, 2 to 6 nights, any hotel, sightseeing and self drive.' },
];
const READY = ['no-flight', 'with-flight', 'choose-own'];   // kinds whose customer page is built

const parse = (p) => {
  const m = /^\/fixed-departures\/([a-z-]+)(?:\/([a-z0-9_]+))?/i.exec(p || '');
  const kind = m && FDX_KINDS.find((k) => k.slug === m[1]);
  return { kind: kind || null, id: (kind && m[2]) || '' };
};

export default function FdxPages({ path = '' }) {
  const [where, setWhere] = useState(() => parse(path || window.location.pathname));
  useEffect(() => {
    const back = () => setWhere(parse(window.location.pathname));
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const go = (url) => { window.history.pushState({}, '', url); setWhere(parse(url)); window.scrollTo(0, 0); };

  let body;
  if (!where.kind) body = <Chooser go={go} />;
  else if (!READY.includes(where.kind.slug)) body = <ComingSoon kind={where.kind} go={go} />;
  else if (where.kind.cat === 'choose_own') return <div className="wfd wfd-page"><ChooseOwnPage kind={where.kind} go={go} /></div>;
  else if (where.id) body = <PackagePage kind={where.kind} id={where.id} go={go} />;
  else body = <PackageList kind={where.kind} go={go} />;
  return <div className="wfd wfd-page">{body}</div>;
}

function Chooser({ go }) {
  return (
    <>
      <div className="wfd-hero">
        <div className="in">
          <h1>Fixed Departures to Goa</h1>
          <p>Ready-made Goa trips on set dates. Choose the kind that suits you.</p>
        </div>
      </div>
      <div className="wfd-wrap">
        <div className="wfx-how">
          <div className="it"><span className="n">1</span><span><b>Choose a kind below</b><small>No Flight, With Flight or Choose Own</small></span></div>
          <ChevronRight className="ar" size={18} />
          <div className="it"><span className="n">2</span><span><b>Follow its easy steps</b><small>Each kind shows you what to pick next</small></span></div>
          <ChevronRight className="ar" size={18} />
          <div className="it"><span className="n">3</span><span><b>Check the total &amp; book</b><small>One clear price for everyone</small></span></div>
        </div>
        <div className="wfx-kinds">
          {FDX_KINDS.map(({ slug, title, text, Icon }) => (
            <button type="button" key={slug} className="wfx-kind" onClick={() => go(`/fixed-departures/${slug}`)}>
              <span className="ic"><Icon size={26} /></span>
              <b>{title}</b>
              <span>{text}</span>
              <FdxStepList slug={slug} />
              <em>{!READY.includes(slug) ? 'Coming soon' : slug === 'choose-own' ? <>Start building <ChevronRight size={15} /></> : <>See packages <ChevronRight size={15} /></>}</em>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

function ComingSoon({ kind, go }) {
  return (
    <div className="wfd-wrap">
      <button type="button" className="wfd-btn" onClick={() => go('/fixed-departures')} style={{ marginBottom: 12 }}><ArrowLeft size={14} />All Fixed Departures</button>
      <div className="wfd-empty wfd-card">
        <kind.Icon size={32} color="#C9962B" />
        <div style={{ fontWeight: 800, color: '#0B1F3A', fontSize: 17, marginTop: 6 }}>{kind.title}</div>
        <div>{kind.text}</div>
        <div style={{ marginTop: 6 }}>These packages are coming soon.</div>
      </div>
    </div>
  );
}

// ── list ────────────────────────────────────────────────────────────────

function PackageList({ kind, go }) {
  const [res, setRes] = useState(null);
  useEffect(() => {
    let on = true;
    setRes(null);
    api.fdxList(kind.cat).then((r) => { if (on) setRes(r); });
    return () => { on = false; };
  }, [kind.cat]);
  const list = (res && res.packages) || [];


  return (
    <>
      <div className="wfd-hero">
        <div className="in">
          <h1>{kind.title}</h1>
          <p>{kind.text}</p>
          <div className="tiers">
            {LEVELS.map((l) => <span key={l} className="wfd-chip" style={{ fontSize: 12.5, padding: '4px 12px' }}>{'★'.repeat(l)} hotels</span>)}
          </div>
        </div>
      </div>
      <div className="wfd-wrap">
        <button type="button" className="wfd-btn" onClick={() => go('/fixed-departures')} style={{ marginBottom: 12 }}><ArrowLeft size={14} />All Fixed Departures</button>
        <FdxStepBar slug={kind.slug} active={0} />
        {!res && <div className="wfd-empty"><Loader2 className="wfd-spin" /> Loading packages…</div>}
        {res && !res.success && <div className="wfd-msg">{res.error || 'Could not load packages.'}</div>}
        {res && res.success && !list.length && (
          <div className="wfd-empty wfd-card">
            <CalendarDays size={32} color="#C9962B" />
            <div style={{ fontWeight: 800, color: '#0B1F3A', fontSize: 16, marginTop: 6 }}>New packages are coming soon</div>
            <div>Please check back in a few days.</div>
          </div>
        )}
        {list.length > 0 && <b style={{ display: 'block', fontSize: 16, marginBottom: 12 }}>{list.length} package{list.length === 1 ? '' : 's'}</b>}
        <div className="wfd-cards">
          {list.map((p) => {
            const img = p.photos[0] || (p.hotels.find((h) => h.photo) || {}).photo || '';
            const low = p.seats_left > 0 && p.seats_left <= 9;
            const fl = kind.cat === 'with_flight' ? p.flight_adult : 0;   // flight price per person, added to the hotel price
            const own = kind.cat === 'choose_own';   // live flight fares, own date, hotel price per night
            const open = () => go(`/fixed-departures/${kind.slug}/${p.id}`);
            return (
              <div key={p.id} className="wfd-pc" role="button" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
                <div className="im">
                  {img ? <img src={img} alt="" loading="lazy" /> : null}
                  {own ? <span className="seats">Live seats &amp; fares</span>
                    : <span className={'seats' + (low || !p.seats_left ? ' low' : '')}>{p.seats_left ? (low ? `Only ${p.seats_left} seats left` : `${p.seats_left} seats left`) : 'Sold out'}</span>}
                </div>
                <div className="bd">
                  <div className="tt">{p.title}</div>
                  {(fl > 0 || own) && <div className="rt"><Plane size={13} />{cityShort(p.origin)} → {city(p.destination)} · return flights</div>}
                  {own ? <div className="rt"><CalendarDays size={13} />Your date · {p.nights_options.map((n) => `${n}N`).join(' / ')}</div>
                    : <div className="rt"><CalendarDays size={13} />{dateBits(p.start_date).w}, {dateBits(p.start_date).d} – {dateBits(p.end_date).d} · {p.nights} nights</div>}
                  <div className="wfd-row" style={{ gap: 5 }}>
                    {LEVELS.filter((l) => p.levels[l].count).map((l) => <span key={l} className="wfd-chip">{l}★ from {inr(p.levels[l].from + fl)}{own ? '/night' : ''}</span>)}
                  </div>
                  <div className="pr">
                    {own ? <div><small>Hotel from, per person</small><b>{inr(p.from_price)}<span style={{ fontSize: 12 }}> /night</span></b><small>+ live return flight fare</small></div>
                      : <div><small>From, per person</small><b>{inr(p.from_price + fl)}</b><small>{fl ? 'Flights + ' : 'Hotel for '}{p.nights} nights{fl ? ' hotel' : ''}</small></div>}
                    <span className="wfd-btn go sm">View package</span>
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

// ── one package ─────────────────────────────────────────────────────────

function PackagePage({ kind, id, go }) {
  const [res, setRes] = useState(null);
  const [level, setLevel] = useState(4);
  const [hotelId, setHotelId] = useState('');
  const [adults, setAdults] = useState(2);
  const [kids, setKids] = useState(0);
  const [babies, setBabies] = useState(0);
  const [addSight, setAddSight] = useState(null);   // null = not answered, true / false
  const [addDrive, setAddDrive] = useState(null);
  const [sights, setSights] = useState([]);       // tours picked on our Sightseeing page
  const [drive, setDrive] = useState(null);       // vehicle picked on our Self Drive page
  const [asked, setAsked] = useState(false);
  const [ready, setReady] = useState(false);      // saved choices restored: start saving again

  useEffect(() => {
    let on = true;
    setRes(null); setHotelId(''); setAsked(false); setReady(false);
    api.fdxGet(id).then((r) => {
      if (!on) return;
      setRes(r);
      if (r.success) {
        const lv = r.package.levels;
        // Choices kept from before the customer went to pick sightseeing / self drive (same tab, 2 hours).
        const s = loadFdxState(id) || {};
        setLevel(s.level && lv[s.level] && lv[s.level].count ? s.level : lv[4] && lv[4].count ? 4 : LEVELS.find((l) => lv[l] && lv[l].count) || 3);
        setHotelId(s.hotelId && r.package.hotels.some((h) => h.id === s.hotelId) ? s.hotelId : '');
        setAdults(s.adults || 2); setKids(s.kids || 0); setBabies(s.babies || 0);
        setAddSight(s.addSight ?? null); setAddDrive(s.addDrive ?? null);
        setSights(Array.isArray(s.sights) ? s.sights : []); setDrive(s.drive || null);
        setReady(true);
      }
    });
    return () => { on = false; };
  }, [id]);
  useEffect(() => {
    if (ready) saveFdxState(id, { level, hotelId, adults, kids, babies, addSight, addDrive, sights, drive });
  }, [ready, id, level, hotelId, adults, kids, babies, addSight, addDrive, sights, drive]);

  const p = res && res.success ? res.package : null;
  const hotels = p ? p.hotels.filter((h) => h.level === level) : [];
  const hotel = p ? p.hotels.find((h) => h.id === hotelId) : null;
  const people = adults + kids;   // babies under 2 do not count (no seat, no hotel charge)
  const withFlight = kind.cat === 'with_flight';
  const fl = withFlight && p ? p.flight_adult : 0;       // flight per adult and per child (2-11)
  const flBaby = withFlight && p ? p.flight_infant : 0;  // a baby pays only the flight's baby fare
  const price = useMemo(() => {
    if (!hotel) return null;
    const child = (hotel.price_child > 0 ? hotel.price_child : hotel.price_adult) + fl;
    const adult = hotel.price_adult + fl;
    const single = adults === 1 && kids === 0 ? hotel.single_extra : 0;
    return { adult, child, single, baby: flBaby, total: adult * adults + child * kids + flBaby * babies + single };
  }, [hotel, adults, kids, babies, fl, flBaby]);
  const days = p ? p.nights : 1;
  const extras = addOnCost({ addSight, addDrive, sights, drive, people, days });
  const total = price ? price.total + extras.total : 0;

  const pickInfo = p ? { pkgId: id, back: `/fixed-departures/${kind.slug}/${id}`, title: p.title, checkin: p.start_date, checkout: p.end_date, people, days } : null;

  if (!res) return <div className="wfd-empty"><Loader2 className="wfd-spin" /> Loading package…</div>;
  if (!p) {
    return (
      <div className="wfd-wrap"><div className="wfd-empty wfd-card">
        <div style={{ fontWeight: 800, color: '#0B1F3A', fontSize: 16 }}>{res.error || 'This package is not available.'}</div>
        <button type="button" className="wfd-btn go" style={{ marginTop: 12 }} onClick={() => go(`/fixed-departures/${kind.slug}`)}>See all packages</button>
      </div></div>
    );
  }
  const soldOut = !p.seats_left;
  const tooMany = people > p.seats_left;
  const cover = p.photos.length ? p.photos : (p.hotels.find((h) => h.photos.length) || { photos: [] }).photos;

  return (
    <div className="wfd-wrap">
      <button type="button" className="wfd-btn" onClick={() => go(`/fixed-departures/${kind.slug}`)} style={{ marginBottom: 12 }}><ArrowLeft size={14} />All {kind.short}</button>
      <FdxStepBar slug={kind.slug} active={withFlight ? (hotel ? 4 : 2) : (asked ? 4 : hotel ? 3 : 1)} />
      <div className="wfd-det">
        <div>
          {cover.length > 0 && <Gallery photos={cover} big />}
          <h2 style={{ fontSize: 26, marginTop: 14 }}>{p.title}</h2>
          <div className="wfd-row" style={{ gap: 6, margin: '8px 0 10px' }}>
            <span className="wfd-chip"><CalendarDays size={12} />{niceDate(p.start_date)} – {niceDate(p.end_date)}</span>
            <span className="wfd-chip">{p.nights} nights</span>
            <span className={'wfd-chip' + (p.seats_left <= 9 ? ' closed' : '')}>{p.seats_left ? `${p.seats_left} seats left` : 'Sold out'}</span>
          </div>
          {p.description && <p className="wfd-muted" style={{ whiteSpace: 'pre-line' }}>{p.description}</p>}
          {withFlight && (
            <div className="wfd-card" style={{ marginTop: 12 }}>
              <h4 style={{ fontSize: 16, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}><Plane size={16} />Your flights</h4>
              {(p.onward?.demo || p.return?.demo) && (
                <div className="wfd-demo" style={{ marginBottom: 8 }}>
                  <AlertTriangle size={16} color="#B45309" style={{ flex: 'none', marginTop: 1 }} />
                  <div>Sample flights for testing. Real flight details show here once our airline partner is connected.</div>
                </div>
              )}
              <FlightLine label="Going" Icon={PlaneTakeoff} f={p.onward} from={p.origin} to={p.destination} />
              <FlightLine label="Coming back" Icon={PlaneLanding} f={p.return} from={p.destination} to={p.origin} />
              <div className="wfx-free"><Car size={15} /><b>Free airport pickup and drop</b><span>Airport → hotel when you land, hotel → airport on the way back. Car as per your group size.</span></div>
            </div>
          )}
          {p.inclusions.length > 0 && (
            <ul className="wfx-incl">{p.inclusions.map((x) => <li key={x}><Check size={14} />{x}</li>)}</ul>
          )}

          {/* 1 — level and hotel */}
          <div className="wfd-card wfd-sec">
            <h4><span className="n">1</span>Choose your hotel</h4>
            <div className="wfx-levels" role="tablist">
              {LEVELS.filter((l) => p.levels[l].count).map((l) => (
                <button type="button" key={l} role="tab" aria-selected={level === l} className={level === l ? 'on' : ''} onClick={() => setLevel(l)}>
                  <b>{'★'.repeat(l)}</b><span>{l}-star</span><small>from {inr(p.levels[l].from)}</small>
                </button>
              ))}
            </div>
            <div className="wfx-hotels">
              {hotels.map((h) => (
                <HotelCard key={h.id} h={h} nights={p.nights} flight={fl} on={h.id === hotelId} onPick={() => setHotelId(h.id)} />
              ))}
            </div>
          </div>

          {/* 2 — add-ons */}
          <div className="wfd-card wfd-sec">
            <h4><span className="n">2</span>Add to your trip (optional)</h4>
            <AddOnPicks addSight={addSight} setAddSight={setAddSight} addDrive={addDrive} setAddDrive={setAddDrive}
              sights={sights} setSights={setSights} drive={drive} setDrive={setDrive} people={people} days={days}
              onPickSight={() => startFdxPick('sight', pickInfo)} onPickDrive={() => startFdxPick('drive', pickInfo)} />
          </div>
        </div>

        {/* right: travellers and total */}
        <div className="wfd-side">
          <div className="wfd-card">
            <h4 style={{ fontSize: 17, display: 'flex', alignItems: 'center', gap: 6 }}><Users size={17} />Travellers</h4>
            <Counter label="Adults" sub="12 years +" value={adults} min={1} max={9} onChange={setAdults} />
            <Counter label="Children" sub="2 – 11 years" value={kids} min={0} max={6} onChange={setKids} />
            <Counter label="Babies" sub={withFlight ? 'Under 2 · flight baby fare only' : 'Under 2 · free'} value={babies} min={0} max={Math.min(4, adults)} onChange={setBabies} />

            <div className="wfx-sum">
              {!hotel ? (
                <div className="wfd-muted">Choose a hotel to see the price.</div>
              ) : (
                <>
                  <div className="h"><b>{hotel.name}</b><small>{'★'.repeat(hotel.level)} · {p.nights} nights{hotel.meal ? ` · ${hotel.meal}` : ''}{withFlight ? ' · return flights · free airport transfers' : ''}</small></div>
                  <div className="ln"><span>{adults} adult{adults > 1 ? 's' : ''} × {inr(price.adult)}</span><b>{inr(price.adult * adults)}</b></div>
                  {kids > 0 && <div className="ln"><span>{kids} child{kids > 1 ? 'ren' : ''} × {inr(price.child)}</span><b>{inr(price.child * kids)}</b></div>}
                  {babies > 0 && <div className="ln"><span>{babies} bab{babies > 1 ? 'ies' : 'y'} (under 2){price.baby > 0 ? ` × ${inr(price.baby)} flight` : ''}</span><b>{price.baby > 0 ? inr(price.baby * babies) : 'Free'}</b></div>}
                  {price.single > 0 && <div className="ln"><span>Single traveller extra</span><b>{inr(price.single)}</b></div>}
                  <AddOnLines addSight={addSight} addDrive={addDrive} sights={sights} drive={drive} people={people} days={days} />
                  <div className="ln tot"><span>Total</span><b>{inr(total)}</b></div>
                </>
              )}
            </div>
            {tooMany && !soldOut && <div className="wfd-msg" style={{ marginTop: 8 }}>Only {p.seats_left} seats left for your {people} travellers.</div>}
            <button type="button" className="wfd-btn go wfx-book" disabled={!hotel || soldOut || tooMany} onClick={() => setAsked(true)}>
              {soldOut ? 'Sold out' : hotel ? 'Book this package' : 'Choose a hotel first'}
            </button>
            {asked && hotel && (
              <div className="wfd-msg ok" style={{ marginTop: 10 }}>
                Online booking opens soon. Your choice: {hotel.name}, {people} traveller{people > 1 ? 's' : ''}{babies ? ` + ${babies} bab${babies > 1 ? 'ies' : 'y'}` : ''}{extras.total ? ', with your add-ons' : ''}, {inr(total)}.
              </div>
            )}
            <div className="wfd-muted" style={{ fontSize: 12, marginTop: 8 }}>
              {withFlight ? `Prices are per person: return flights + ${p.nights} nights hotel. Babies under 2 pay only the airline baby fare.` : 'Prices are per person for the whole stay. Babies under 2 stay free.'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

