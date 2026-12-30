import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, BedDouble, CalendarDays, Car, CheckCircle2, ChevronLeft, ChevronRight, Loader2, MapPin, Plane, PlaneLanding, PlaneTakeoff, Star, Users, UtensilsCrossed, X } from 'lucide-react';
import * as api from '../../services/api';
import { inr, niceDate, city, cityShort } from '../../components/fixeddeparture/fdUi';
import { FlightLine, Counter, AddOnPicks, AddOnLines, addOnCost } from '../../components/fixeddeparture/fdxParts';
import { loadFdxState, saveFdxState, startFdxPick } from '../../components/fixeddeparture/fdxPick';
import { startFdPick } from '../../components/fixeddeparture/fdPick';
import '../../components/fixeddeparture/fixedDeparture.css';
import { FdxStepBar } from '../../components/fixeddeparture/FdxSteps';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n) => String(n).padStart(2, '0');
const plus = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const AT_ONCE = 3;
const NIGHTS = [2, 3, 4, 5, 6];
const KEY = 'own';                                  // saved choices of this page (fdxPick.js)
const BACK = '/fixed-departures/choose-own';
const TITLE = 'Your own Goa trip';
const LEVEL_INFO = { 3: 'Comfortable and good value', 4: 'Premium stays, more facilities', 5: 'Luxury resorts and top hotels' };
const AIRPORT = { GOI: 'Dabolim', GOX: 'Mopa' };
const nameOf = (c) => ((c && c.name) || city(c && c.code) || (c && c.code) || '').replace(/ \(.*\)$/, '');

/**
 * "Choose Own Fixed Departures Packages": no admin package. One page, like the other Fixed Departure pages:
 *   1 your city (Air IQ cities with flights to Goa and back)
 *   2 date and stay: side filter All / 2N … 6N + month calendar of live Air IQ fares and seats; pick a date and nights
 *   3 hotel: 3★ / 4★ / 5★, then any hotel of that level from our Hotels page (go, select, come back; live price for the stay)
 *   4 sightseeing and self drive (optional, from our own pages)
 *   right: travellers and the total. Airport pickup and drop are free. Babies under 2 pay only the flight baby fare.
 * Choices are kept in this tab while the customer picks on the Hotels / Sightseeing / Self Drive pages.
 */
export default function ChooseOwnPage({ kind, go }) {
  const [cities, setCities] = useState(null);
  const [origin, setOrigin] = useState('');
  const [dates, setDates] = useState(null);
  const [nights, setNights] = useState('all');     // filter: 'all' or 2..6
  const [month, setMonth] = useState(null);        // { y, m }
  const [goFare, setGoFare] = useState({});        // `${origin}|${date}` -> { flight } | { none } | { error }
  const [backFare, setBackFare] = useState({});
  const [day, setDay] = useState('');              // chosen going date
  const [stay, setStay] = useState(0);             // chosen nights for that date
  const [adults, setAdults] = useState(2);
  const [kids, setKids] = useState(0);
  const [babies, setBabies] = useState(0);
  const [level, setLevel] = useState(0);
  const [apiHotel, setApiHotel] = useState(null);  // { id, level }: hotel picked on our Hotels page
  const [quote, setQuote] = useState(null);        // { key, loading, hotel, error }
  const [addSight, setAddSight] = useState(null);
  const [addDrive, setAddDrive] = useState(null);
  const [sights, setSights] = useState([]);
  const [drive, setDrive] = useState(null);
  const [asked, setAsked] = useState(false);
  const [ready, setReady] = useState(false);
  const asking = useRef(new Set());
  const saved = useRef(null);                      // saved choices, until the dates of the saved city are checked
  const focus = useRef('');                        // section to show after coming back (hotel / addons)

  // Start: restore the saved choices (after a visit to the Hotels / Sightseeing / Self Drive page) and load the cities.
  useEffect(() => {
    let s = loadFdxState(KEY) || {};
    // Back from the Hotels page with a hotel (?hotel=ID): keep it in the saved choices first, then clean the address.
    // (Saved first because React may run this twice in development: the second run no longer sees ?hotel=.)
    const back = new URLSearchParams(window.location.search).get('hotel') || '';
    if (back) {
      s = { ...s, apiHotel: { id: back, level: s.level || 4 }, focus: 'hotel' };
      saveFdxState(KEY, s);
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
    saved.current = s;
    focus.current = s.focus || '';
    setOrigin(s.origin || '');
    setNights(s.nights === 'all' || NIGHTS.includes(s.nights) ? s.nights : 'all');
    setDay(s.day || ''); setStay(NIGHTS.includes(s.stay) ? s.stay : 0);
    setAdults(s.adults || 2); setKids(s.kids || 0); setBabies(s.babies || 0);
    setLevel(s.level || 0);
    setApiHotel(s.apiHotel && s.apiHotel.id ? { id: String(s.apiHotel.id), level: Number(s.apiHotel.level) || 4 } : null);
    setAddSight(s.addSight ?? null); setAddDrive(s.addDrive ?? null);
    setSights(Array.isArray(s.sights) ? s.sights : []); setDrive(s.drive || null);
    setReady(true);
    let on = true;
    api.fdxOwnCities().then((r) => { if (on) setCities(r); });
    return () => { on = false; };
  }, []);
  const snapshot = () => ({ origin, nights, day, stay, adults, kids, babies, level, apiHotel, addSight, addDrive, sights, drive });
  useEffect(() => {
    if (ready) saveFdxState(KEY, snapshot());
  }, [ready, origin, nights, day, stay, adults, kids, babies, level, apiHotel, addSight, addDrive, sights, drive]); // eslint-disable-line react-hooks/exhaustive-deps
  // Leave for another page; coming back shows this section again.
  const leave = (where, fn) => { saveFdxState(KEY, { ...snapshot(), focus: where }); fn(); };

  // Dates of the chosen city. A saved date that is no longer on sale is cleared.
  useEffect(() => {
    if (!origin) { setDates(null); return undefined; }
    let on = true;
    setDates(null);
    api.fdxOwnDates(origin).then((r) => {
      if (!on) return;
      setDates(r);
      const s = saved.current;
      saved.current = null;
      if (!r.success || !r.going.length) return;
      let first = r.going[0];
      if (s && s.origin === origin && s.day) {
        if (r.going.includes(s.day) && s.stay && r.back.includes(plus(s.day, s.stay))) first = s.day;
        else { setDay(''); setStay(0); }
      }
      const d = new Date(`${first}T00:00:00`);
      setMonth({ y: d.getFullYear(), m: d.getMonth() });
      // back from another page: show the section the customer left from
      if (focus.current) {
        const id = `fdx-${focus.current}`;
        focus.current = '';
        setTimeout(() => { const el = document.getElementById(id); if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 90, behavior: 'smooth' }); }, 300);
      }
    });
    return () => { on = false; };
  }, [origin]);

  const going = useMemo(() => new Set((dates && dates.success && dates.going) || []), [dates]);
  const backs = useMemo(() => new Set((dates && dates.success && dates.back) || []), [dates]);
  const nightsFor = (d) => NIGHTS.filter((n) => backs.has(plus(d, n)));
  const usable = (d) => going.has(d) && (nights === 'all' ? nightsFor(d).length > 0 : backs.has(plus(d, nights)));
  const fk = (d) => `${origin}|${d}`;

  // Live fares for the dates on screen: going fare of each date (+ the return fare when a stay length is chosen).
  const monthKey = month ? `${month.y}-${pad(month.m + 1)}` : '';
  useEffect(() => {
    if (!origin || !month || !dates || !dates.success) return undefined;
    const todo = [];
    const add = (dir, d) => { if (!asking.current.has(dir + fk(d))) todo.push([dir, d]); };
    dates.going.filter((d) => d.startsWith(monthKey) && usable(d)).forEach((d) => {
      add('go', d);
      if (nights !== 'all') add('back', plus(d, nights));
    });
    if (day && stay) { add('go', day); add('back', plus(day, stay)); }
    const o = origin;
    let on = true;
    const worker = async () => {
      while (todo.length && on) {
        const [dir, d] = todo.shift();
        const k = `${o}|${d}`;
        if (asking.current.has(dir + k)) continue;
        asking.current.add(dir + k);
        let r;
        try { r = await api.fdxOwnFare(o, d, dir); } catch (e) { r = null; }
        const val = r && r.success ? (r.flight ? { flight: r.flight } : { none: true }) : { error: (r && r.error) || 'Could not check' };
        (dir === 'go' ? setGoFare : setBackFare)((x) => ({ ...x, [k]: val }));
      }
    };
    for (let i = 0; i < AT_ONCE; i += 1) worker();
    return () => { on = false; };
  }, [origin, monthKey, nights, dates, day, stay]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickCity = (code) => {
    if (code === origin) return;
    setOrigin(code); setDay(''); setStay(0); setMonth(null); setAsked(false);
  };
  const pickDay = (d) => {
    setDay(d);
    const ok = nightsFor(d);
    setStay(nights !== 'all' ? nights : (ok.includes(stay) ? stay : ok[0] || 0));
    setAsked(false);
  };
  const setFilter = (n) => {
    setNights(n);
    if (day && n !== 'all') {
      if (backs.has(plus(day, n))) setStay(n); else { setDay(''); setStay(0); }
    }
  };

  const goF = day ? goFare[fk(day)] : null;
  const backDate = day && stay ? plus(day, stay) : '';
  const backF = backDate ? backFare[fk(backDate)] : null;
  const flightOk = Boolean(goF && goF.flight && backF && backF.flight);
  const people = adults + kids;
  const seats = flightOk ? Math.min(goF.flight.seats, backF.flight.seats) : 0;

  // Live price of the picked hotel for the date, nights and travellers.
  const hotelKey = apiHotel && day && stay ? `${apiHotel.id}|${apiHotel.level}|${day}|${stay}|${adults}|${kids}` : '';
  useEffect(() => {
    if (!hotelKey) return undefined;
    let on = true;
    setQuote((x) => (x && x.key === hotelKey ? x : { key: hotelKey, loading: true, hotel: x && x.hotel && x.hotel.id === apiHotel.id ? x.hotel : null }));
    const t = setTimeout(() => {
      api.fdxOwnHotel({ hotel_id: apiHotel.id, level: apiHotel.level, date: day, nights: stay, adults, children: kids }).then((r) => {
        if (!on) return;
        setQuote(r && r.success ? { key: hotelKey, hotel: r.hotel } : { key: hotelKey, error: (r && r.error) || 'Could not check this hotel right now.' });
      });
    }, 400);
    return () => { on = false; clearTimeout(t); };
  }, [hotelKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const q0 = quote && quote.key === hotelKey ? quote : null;
  const hotel = q0 && !q0.loading && q0.hotel ? q0.hotel : null;   // priced for the current choices
  const hotelOk = Boolean(hotel && apiHotel && apiHotel.level === level);

  const fl = flightOk ? goF.flight.price + backF.flight.price : 0;
  const flBaby = flightOk ? goF.flight.infant_price + backF.flight.infant_price : 0;
  const extras = addOnCost({ addSight, addDrive, sights, drive, people, days: stay || 1 });
  const total = fl * people + flBaby * babies + (hotelOk ? hotel.price : 0) + extras.total;

  const pickInfo = { pkgId: KEY, back: BACK, title: TITLE, checkin: day, checkout: backDate, people, days: stay || 1 };
  const pickHotel = (lv) => leave('hotel', () => startFdPick({
    pkg: KEY, tier: String(lv), label: `${lv}-star`, stars: lv, title: `${TITLE} from ${cityShort(origin) || origin}`, checkin: day, checkout: backDate,
    adults, kids, back: BACK, note: 'the live price of the hotel you pick is used for your trip',
  }));

  const cityList = (cities && cities.success && cities.cities) || [];
  const fromCity = cityList.find((c) => c.code === origin);
  const fromName = nameOf(fromCity) || cityShort(origin) || origin;
  const demo = (cities && cities.demo) || (dates && dates.demo);


  // calendar of the month on screen
  const cells = [];
  if (month) {
    const first = new Date(month.y, month.m, 1).getDay();
    const last = new Date(month.y, month.m + 1, 0).getDate();
    for (let i = 0; i < first; i += 1) cells.push(<span key={`b${i}`} className="wfx-cal-cell blank" />);
    for (let n = 1; n <= last; n += 1) {
      const d = `${monthKey}-${pad(n)}`;
      const ok = usable(d);
      const g = goFare[fk(d)];
      const b = nights !== 'all' ? backFare[fk(plus(d, nights))] : null;
      let fare = null; let seatsLeft = 0; let wait = false; let none = false;
      if (ok) {
        if (!g || (nights !== 'all' && !b)) wait = true;
        else if (!g.flight || (b && !b.flight)) none = true;
        else { fare = g.flight.price + (b ? b.flight.price : 0); seatsLeft = Math.min(g.flight.seats, b ? b.flight.seats : 99); }
      }
      cells.push(
        <button type="button" key={d} disabled={!ok || none} className={'wfx-cal-cell' + (ok ? ' ok' : '') + (d === day ? ' on' : '') + (none ? ' none' : '')} onClick={() => pickDay(d)}>
          <b>{n}</b>
          {ok && (wait ? <Loader2 size={12} className="wfd-spin" /> : none ? <small>No seats</small> : (
            <>
              <small className="f">{inr(fare)}</small>
              <small className={'s' + (seatsLeft <= 9 ? ' low' : '')}>{seatsLeft} seats</small>
            </>
          ))}
        </button>,
      );
    }
  }
  const goingList = (dates && dates.success && dates.going) || [];
  const firstM = goingList[0] ? goingList[0].slice(0, 7) : '';
  const lastM = goingList.length ? goingList[goingList.length - 1].slice(0, 7) : '';
  const moveM = (k) => setMonth((x) => { const d = new Date(x.y, x.m + k, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const monthDates = goingList.filter((d) => d.startsWith(monthKey) && usable(d)).length;

  return (
    <>
      <div className="wfd-hero">
        <div className="in">
          <h1>{kind.title}</h1>
          <p>Build your own Goa trip: choose your city, your date on a calendar of live flight fares, stay 2 to 6 nights, pick any hotel you like and add sightseeing or self drive. Airport pickup and drop are free.</p>
        </div>
      </div>
      <div className="wfd-wrap">
        <button type="button" className="wfd-btn" onClick={() => go('/fixed-departures')} style={{ marginBottom: 12 }}><ArrowLeft size={14} />All Fixed Departures</button>
        <FdxStepBar slug="choose-own" active={!origin ? 0 : !flightOk ? 1 : !hotelOk ? 2 : 4} />

        {demo && (
          <div className="wfd-demo" style={{ margin: '0 0 14px' }}>
            <AlertTriangle size={16} color="#B45309" style={{ flex: 'none', marginTop: 1 }} />
            <div>Sample cities, flights and fares for testing. Live fares show once our airline partner is connected.</div>
          </div>
        )}

        {/* 1 — city */}
        <div className="wfd-card wfd-sec" style={{ marginTop: 0 }}>
          <h4><span className="n">1</span>Where will you fly from?</h4>
          <div className="wfx-cityrow">
            <label className="wfx-citysel">
              <Plane size={18} />
              <select value={origin} onChange={(e) => pickCity(e.target.value)} aria-label="Your city" disabled={!cities || !cities.success}>
                <option value="">{!cities ? 'Loading cities…' : 'Choose your city'}</option>
                {cityList.map((c) => <option key={c.code} value={c.code}>{nameOf(c)} ({c.code})</option>)}
              </select>
            </label>
            {fromCity && <span className="wfd-chip"><Plane size={12} />{fromName} → Goa ({fromCity.goa.map((g) => AIRPORT[g] || g).join(' / ')}) · return flights</span>}
            <span className="wfd-chip">2 to 6 nights</span>
          </div>
          {cities && !cities.success && <div className="wfd-msg" style={{ marginTop: 8 }}>{cities.error || 'Could not load cities. Please try again.'}</div>}
          <div className="wfx-free" style={{ marginTop: 10 }}><Car size={15} /><b>Free airport pickup and drop</b><span>Car as per your group size.</span></div>
        </div>

        {/* 2 — dashboard: stay length + calendar */}
        <div className="wfd-card wfd-sec wfx-dash" style={{ opacity: origin ? 1 : 0.55 }}>
          <h4><span className="n">2</span>Choose your stay and date</h4>
          {!origin ? <div className="wfd-msg">Choose your city in step 1 to see flight dates and fares.</div> : (
            <div className="wfx-dash-in">
              <div className="wfx-nights" role="tablist" aria-label="Stay length">
                <button type="button" role="tab" aria-selected={nights === 'all'} className={nights === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All</button>
                {NIGHTS.map((n) => (
                  <button type="button" key={n} role="tab" aria-selected={nights === n} className={nights === n ? 'on' : ''} onClick={() => setFilter(n)}>{n} Nights</button>
                ))}
              </div>
              <div className="wfx-cal">
                {!dates && <div className="wfd-muted"><Loader2 size={14} className="wfd-spin" /> Loading flight dates…</div>}
                {dates && !dates.success && <div className="wfd-msg">{dates.error || 'Could not load flight dates.'}</div>}
                {dates && dates.success && !goingList.length && <div className="wfd-muted">No flight dates from this city right now. Please choose another city.</div>}
                {month && goingList.length > 0 && (
                  <>
                    <div className="wfx-cal-h">
                      <button type="button" className="wfx-cal-nav" aria-label="Previous month" disabled={monthKey <= firstM} onClick={() => moveM(-1)}><ChevronLeft size={18} /></button>
                      <b>{MONTHS[month.m]} {month.y}</b>
                      <button type="button" className="wfx-cal-nav" aria-label="Next month" disabled={monthKey >= lastM} onClick={() => moveM(1)}><ChevronRight size={18} /></button>
                    </div>
                    <div className="wfx-cal-sub">
                      {nights === 'all' ? 'Going flight fare per person' : `Return flights per person, ${nights} nights`} · {fromName} → Goa · live seats
                    </div>
                    <div className="wfx-cal-grid wd">{WD.map((w) => <span key={w}>{w}</span>)}</div>
                    <div className="wfx-cal-grid">{cells}</div>
                    {!monthDates && <div className="wfd-muted" style={{ marginTop: 8 }}>No {nights === 'all' ? '' : `${nights}-night `}trips this month. Try the next month{nights === 'all' ? '' : ' or another stay length'}.</div>}
                  </>
                )}
              </div>
            </div>
          )}

          {origin && day && (
            <div className="wfx-pick">
              <div className="wfd-row" style={{ gap: 6, marginBottom: 8 }}>
                <b><CalendarDays size={15} /> {niceDate(day)}</b>
                <span className="wfd-sp" />
                {nightsFor(day).map((n) => (
                  <button key={n} type="button" className={'wfd-btn sm' + (stay === n ? ' dark' : '')} onClick={() => setStay(n)}>{n} nights</button>
                ))}
              </div>
              {!goF ? <div className="wfd-muted"><Loader2 size={14} className="wfd-spin" /> Checking the going flight…</div>
                : goF.flight ? <FlightLine label="Going" Icon={PlaneTakeoff} f={goF.flight} from={goF.flight.from || origin} to={goF.flight.to || 'GOI'} />
                : <div className="wfd-msg">No seats on the going flight of {niceDate(day)}. Choose another date.</div>}
              {backDate && (!backF ? <div className="wfd-muted"><Loader2 size={14} className="wfd-spin" /> Checking the return flight…</div>
                : backF.flight ? <FlightLine label={`Coming back · after ${stay} nights`} Icon={PlaneLanding} f={backF.flight} from={backF.flight.from || 'GOI'} to={backF.flight.to || origin} />
                : <div className="wfd-msg">No seats on the return flight of {niceDate(backDate)}. Choose another stay length or date.</div>)}
            </div>
          )}
        </div>

        <div className="wfd-det" style={{ marginTop: 14 }}>
          <div>
            {/* 3 — hotel from our Hotels page */}
            <div className="wfd-card wfd-sec" id="fdx-hotel" style={{ marginTop: 0 }}>
              <h4><span className="n">3</span>Choose your hotel{stay ? ` for ${stay} nights` : ''}</h4>
              {!flightOk && <div className="wfd-msg" style={{ marginBottom: 10 }}>Choose your date in step 2 first. Then pick a hotel level and any hotel of that level on our Hotels page.</div>}
              <div className="wfx-levels" role="tablist">
                {[3, 4, 5].map((l) => (
                  <button type="button" key={l} role="tab" aria-selected={level === l} className={level === l ? 'on' : ''} onClick={() => setLevel(l)}>
                    <b>{'★'.repeat(l)}</b><span>{l}-star</span><small>{LEVEL_INFO[l]}</small>
                  </button>
                ))}
              </div>
              {level > 0 && apiHotel && apiHotel.level === level && (
                <ApiHotelCard quote={q0} level={level} stay={stay} waiting={!day || !stay} onRemove={() => { setApiHotel(null); setQuote(null); }} />
              )}
              {level > 0 && (
                <div className="wfx-other" style={{ marginTop: 12 }}>
                  <BedDouble size={16} />
                  <span>{apiHotel && apiHotel.level === level ? `Want a different ${level}-star hotel?` : `Pick any ${level}-star hotel on our Hotels page and come back here.`} We use the hotel’s live price for your stay.</span>
                  <button type="button" className="wfd-btn sm go" disabled={!flightOk} onClick={() => pickHotel(level)}>
                    {!flightOk ? 'Choose a date first' : apiHotel && apiHotel.level === level ? 'Change hotel' : `Choose a ${level}-star hotel`}
                  </button>
                </div>
              )}
              {level === 0 && <div className="wfd-muted" style={{ marginTop: 10 }}>Choose 3-star, 4-star or 5-star.</div>}
              {apiHotel && level > 0 && apiHotel.level !== level && (
                <div className="wfd-muted" style={{ marginTop: 8 }}>Your {apiHotel.level}-star hotel is kept. Choose the {apiHotel.level}-star level to use it.</div>
              )}
            </div>

            {/* 4 — add-ons */}
            <div className="wfd-card wfd-sec" id="fdx-addons">
              <h4><span className="n">4</span>Add to your trip (optional)</h4>
              <AddOnPicks addSight={addSight} setAddSight={setAddSight} addDrive={addDrive} setAddDrive={setAddDrive}
                sights={sights} setSights={setSights} drive={drive} setDrive={setDrive} people={people} days={stay || 1}
                canPick={Boolean(day && stay)} needFirst="Choose your date in step 2 first, so we show tours and vehicles for your days."
                onPickSight={() => leave('addons', () => startFdxPick('sight', pickInfo))} onPickDrive={() => leave('addons', () => startFdxPick('drive', pickInfo))} />
            </div>
          </div>

          {/* right: travellers and total */}
          <div className="wfd-side">
            <div className="wfd-card">
              <h4 style={{ fontSize: 17, display: 'flex', alignItems: 'center', gap: 6 }}><Users size={17} />Travellers</h4>
              <Counter label="Adults" sub="12 years +" value={adults} min={1} max={9} onChange={setAdults} />
              <Counter label="Children" sub="2 – 11 years" value={kids} min={0} max={6} onChange={setKids} />
              <Counter label="Babies" sub="Under 2 · flight baby fare only" value={babies} min={0} max={Math.min(4, adults)} onChange={setBabies} />
              <div className="wfx-sum">
                {!flightOk ? <div className="wfd-muted">{origin ? 'Choose a date to see the price.' : 'Choose your city to start.'}</div> : (
                  <>
                    <div className="h"><b>{niceDate(day)} · {stay} nights</b><small>{fromName} ⇄ Goa · {hotelOk ? hotel.name : 'choose a hotel'}</small></div>
                    <div className="ln"><span>Return flights × {people}</span><b>{inr(fl * people)}</b></div>
                    {babies > 0 && <div className="ln"><span>Baby fare × {babies}</span><b>{inr(flBaby * babies)}</b></div>}
                    {apiHotel && apiHotel.level === level && (
                      <div className="ln"><span>Hotel {stay} nights · {people} traveller{people > 1 ? 's' : ''}{hotel ? ` · ${hotel.rooms} room${hotel.rooms > 1 ? 's' : ''}` : ''}</span><b>{hotel ? inr(hotel.price) : q0 && q0.error ? '—' : <Loader2 size={13} className="wfd-spin" />}</b></div>
                    )}
                    <AddOnLines addSight={addSight} addDrive={addDrive} sights={sights} drive={drive} people={people} days={stay || 1} />
                    <div className="ln"><span>Airport pickup and drop</span><b>Free</b></div>
                    <div className="ln tot"><span>Total</span><b>{inr(total)}</b></div>
                  </>
                )}
              </div>
              {flightOk && people > seats && <div className="wfd-msg" style={{ marginTop: 8 }}>Only {seats} seats on these flights for your {people} travellers.</div>}
              <button type="button" className="wfd-btn go wfx-book" disabled={!flightOk || !hotelOk || people > seats} onClick={() => setAsked(true)}>
                {!origin ? 'Choose your city' : !flightOk ? 'Choose a date first' : !hotelOk ? (apiHotel && apiHotel.level === level && !(q0 && q0.error) ? 'Checking the hotel price…' : 'Choose a hotel') : 'Book this trip'}
              </button>
              {asked && hotelOk && (
                <div className="wfd-msg ok" style={{ marginTop: 10 }}>
                  Online booking opens soon. Your trip: {fromName} ⇄ Goa, {niceDate(day)}, {stay} nights, {hotel.name}, {people} traveller{people > 1 ? 's' : ''}{babies ? ` + ${babies} bab${babies > 1 ? 'ies' : 'y'}` : ''}, {inr(total)}.
                </div>
              )}
              <div className="wfd-muted" style={{ fontSize: 12, marginTop: 8 }}>Flight fares and hotel prices are live and can change until you book.</div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/** The hotel the customer picked on our Hotels page, with its live price for the whole group and stay. */
function ApiHotelCard({ quote, level, stay, waiting, onRemove }) {
  const h = quote && quote.hotel;
  return (
    <article className="wfx-hc wfx-hc-api on" style={{ marginTop: 12 }}>
      <div className="ph">{h && h.photo ? <img src={h.photo} alt="" loading="lazy" /> : <div className="none"><BedDouble size={28} /></div>}</div>
      <div className="bd">
        <span className="wfx-api-tag">Your hotel from our Hotels page</span>
        <div className="stars" aria-label={`${level} star`}>{Array.from({ length: level }).map((_, k) => <Star key={k} size={13} fill="currentColor" />)}</div>
        <h3>{h ? h.name : 'Your hotel'}</h3>
        {h && h.area && <div className="ar"><MapPin size={13} />{h.area}</div>}
        {h && (h.room || h.meal) && (
          <div className="rm">
            {h.room && <span><BedDouble size={13} />{h.room}</span>}
            {h.meal && <span><UtensilsCrossed size={13} />{h.meal.replace(/_/g, ' ')}</span>}
          </div>
        )}
        {waiting && <p>Choose your date to see this hotel’s live price.</p>}
        {quote && quote.error && <div className="wfd-msg" style={{ marginTop: 6 }}>{quote.error}</div>}
      </div>
      <div className="sd">
        {waiting ? null : !quote || quote.loading ? <small><Loader2 size={13} className="wfd-spin" /> Checking live price…</small> : h ? (
          <>
            <small>Whole stay, all travellers · {stay} nights</small>
            <b>{inr(h.price)}</b>
            <small>about {inr(h.per_night)} / night · {h.rooms} room{h.rooms > 1 ? 's' : ''}</small>
            <span className="wfx-sel"><CheckCircle2 size={15} />Selected</span>
          </>
        ) : null}
        <button type="button" className="wfd-link" onClick={onRemove}><X size={13} />Remove</button>
      </div>
    </article>
  );
}
