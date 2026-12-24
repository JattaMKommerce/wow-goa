import React, { useState } from 'react';
import { BedDouble, Car, CheckCircle2, ChevronLeft, ChevronRight, Compass, Luggage, MapPin, Minus, Plus, Star, UtensilsCrossed, X } from 'lucide-react';
import { inr, niceDate, cityShort } from './fdUi';

// Shared pieces of the Fixed Departures customer pages (FdxPages, FdxChooseOwn).

export const LEVELS = [3, 4, 5];

export function FlightLine({ label, Icon, f, from, to }) {
  return (
    <div className="wfx-fl">
      <span className="ic"><Icon size={18} /></span>
      <div className="a"><small>{label} · {niceDate(f?.depart_date)}</small><b>{f ? `${f.airline} ${f.flight_number}` : 'Flight details soon'}</b>
        {(f?.check_in_baggage || f?.cabin_baggage) && <small><Luggage size={11} /> {[f.check_in_baggage && `${f.check_in_baggage} check-in`, f.cabin_baggage && `${f.cabin_baggage} cabin`].filter(Boolean).join(' · ')}</small>}
      </div>
      <div className="t"><b>{f?.depart_time || '--:--'}</b><small>{cityShort(from)}</small></div>
      <div className="ln">——✈——</div>
      <div className="t"><b>{f?.arrive_time || '--:--'}</b><small>{cityShort(to)}</small></div>
    </div>
  );
}

export function HotelCard({ h, nights, flight = 0, perNight = false, on, onPick }) {
  return (
    <article className={'wfx-hc' + (on ? ' on' : '')}>
      <div className="ph">{h.photos.length ? <Gallery photos={h.photos} /> : <div className="none"><BedDouble size={28} /></div>}</div>
      <div className="bd">
        <div className="stars" aria-label={`${h.level} star`}>{Array.from({ length: h.level }).map((_, k) => <Star key={k} size={13} fill="currentColor" />)}</div>
        <h3>{h.name}</h3>
        {h.area && <div className="ar"><MapPin size={13} />{h.area}</div>}
        <div className="rm">
          {h.room_type && <span><BedDouble size={13} />{h.room_type}</span>}
          {h.meal && <span><UtensilsCrossed size={13} />{h.meal}</span>}
        </div>
        {h.description && <p>{h.description}</p>}
      </div>
      <div className="sd">
        <small>{perNight ? 'Per adult, per night' : <>Per adult, {flight ? 'flights + ' : ''}{nights} nights</>}</small>
        <b>{inr(h.price_adult + flight)}</b>
        {h.price_child > 0 && <small>Child (2–11): {inr(h.price_child + flight)}</small>}
        <button type="button" className={'wfd-btn ' + (on ? 'dark' : 'go')} onClick={onPick}>
          {on ? <><CheckCircle2 size={15} />Selected</> : 'Select hotel'}
        </button>
      </div>
    </article>
  );
}

export function Gallery({ photos, big = false }) {
  const [i, setI] = useState(0);
  const n = photos.length;
  const at = Math.min(i, n - 1);
  return (
    <div className={'wfx-gal' + (big ? ' big' : '')}>
      <img src={photos[at]} alt="" loading="lazy" />
      {n > 1 && (
        <>
          <button type="button" className="nav l" aria-label="Previous photo" onClick={(e) => { e.stopPropagation(); setI((at - 1 + n) % n); }}><ChevronLeft size={18} /></button>
          <button type="button" className="nav r" aria-label="Next photo" onClick={(e) => { e.stopPropagation(); setI((at + 1) % n); }}><ChevronRight size={18} /></button>
          <span className="cnt">{at + 1} / {n}</span>
        </>
      )}
    </div>
  );
}

export function AddOn({ Icon, title, text, value, onChange }) {
  return (
    <div className="wfx-addon">
      <span className="ic"><Icon size={20} /></span>
      <div className="tx"><b>{title}</b><small>{text}</small></div>
      <div className="yn">
        <button type="button" className={value === true ? 'on' : ''} onClick={() => onChange(true)}>Yes</button>
        <button type="button" className={value === false ? 'on no' : ''} onClick={() => onChange(false)}>No</button>
      </div>
    </div>
  );
}

export function Counter({ label, sub, value, min, max, onChange }) {
  return (
    <div className="wfd-cnt">
      <div><b>{label}</b><div className="wfd-muted" style={{ fontSize: 11.5 }}>{sub}</div></div>
      <div className="ctl">
        <button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={13} /></button>
        <b style={{ minWidth: 16, textAlign: 'center' }}>{value}</b>
        <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={13} /></button>
      </div>
    </div>
  );
}

/** Price of the picked add-ons: tours (from-price per person × travellers 2+) and self drive (per day × days). */
export function addOnCost({ addSight, addDrive, sights = [], drive = null, people = 1, days = 1 }) {
  const sight = addSight ? sights.reduce((a, s) => a + s.price * people, 0) : 0;
  const car = addDrive && drive ? drive.price * Math.max(1, days) : 0;
  return { sight, drive: car, total: sight + car };
}

/** Summary lines for the picked add-ons (inside .wfx-sum). */
export function AddOnLines({ addSight, addDrive, sights = [], drive = null, people = 1, days = 1 }) {
  return (
    <>
      {addSight && sights.map((s) => (
        <div className="ln" key={s.id}><span>{s.title} × {people}</span><b>{inr(s.price * people)}</b></div>
      ))}
      {addDrive && drive && <div className="ln"><span>Self drive · {drive.name} × {Math.max(1, days)} day{days > 1 ? 's' : ''}</span><b>{inr(drive.price * Math.max(1, days))}</b></div>}
    </>
  );
}

/**
 * "Add Sightseeing & Activities?" and "Add Self Drive?": Yes opens our Sightseeing / Self Drive page (onPickSight / onPickDrive),
 * the customer picks there and comes back; picked items show here with their price and a Remove button.
 */
export function AddOnPicks({ addSight, setAddSight, addDrive, setAddDrive, sights = [], drive = null, setSights, setDrive,
  onPickSight, onPickDrive, people = 1, days = 1, canPick = true, needFirst = '', maxSights = 5, only = '' }) {
  const goSight = () => { setAddSight(true); if (canPick) onPickSight(); };
  const goDrive = () => { setAddDrive(true); if (canPick) onPickDrive(); };
  return (
    <>
      {only !== 'drive' && <>
      <AddOn Icon={Compass} title="Add Sightseeing & Activities?" text="Tours, water sports, cruises and more from our Sightseeing page."
        value={addSight} onChange={(v) => (v && !sights.length ? goSight() : setAddSight(v))} />
      {addSight && (
        <div className="wfx-picks">
          {sights.map((s) => (
            <div className="wfx-pk" key={s.id}>
              {s.photo ? <img src={s.photo} alt="" loading="lazy" /> : <span className="none"><Compass size={18} /></span>}
              <div className="tx"><b>{s.title}</b><small>{inr(s.price)} {s.note}{s.duration ? ` · ${s.duration}` : ''} · {people} traveller{people > 1 ? 's' : ''}</small></div>
              <b className="am">{inr(s.price * people)}</b>
              <button type="button" className="x" aria-label={`Remove ${s.title}`} onClick={() => setSights(sights.filter((x) => x.id !== s.id))}><X size={15} /></button>
            </div>
          ))}
          {sights.length < maxSights && (
            <button type="button" className="wfd-btn sm" disabled={!canPick} onClick={goSight}><Plus size={14} />{sights.length ? 'Add another tour' : 'Choose sightseeing & activities'}</button>
          )}
          {!canPick && needFirst && <small className="wfd-muted">{needFirst}</small>}
          {sights.length > 0 && <small className="wfd-muted">Tour prices are “from” prices per person. We confirm your tour day and time after booking.</small>}
        </div>
      )}
      </>}
      {only !== 'sight' && <>
      <AddOn Icon={Car} title="Add Self Drive?" text="A car or bike of your own for these dates, from our Self Drive page."
        value={addDrive} onChange={(v) => (v && !drive ? goDrive() : setAddDrive(v))} />
      {addDrive && (
        <div className="wfx-picks">
          {drive && (
            <div className="wfx-pk">
              {drive.photo ? <img src={drive.photo} alt="" loading="lazy" /> : <span className="none"><Car size={18} /></span>}
              <div className="tx"><b>{drive.name}</b><small>{[drive.category, drive.seating, drive.transmission].filter(Boolean).join(' · ')}{drive.category ? ' · ' : ''}{inr(drive.price)} / day × {Math.max(1, days)} day{days > 1 ? 's' : ''}</small></div>
              <b className="am">{inr(drive.price * Math.max(1, days))}</b>
              <button type="button" className="x" aria-label={`Remove ${drive.name}`} onClick={() => setDrive(null)}><X size={15} /></button>
            </div>
          )}
          <button type="button" className="wfd-btn sm" disabled={!canPick} onClick={goDrive}><Car size={14} />{drive ? 'Change vehicle' : 'Choose a car or bike'}</button>
          {!canPick && needFirst && <small className="wfd-muted">{needFirst}</small>}
          {drive && <small className="wfd-muted">Expected price. Self Drive is launching soon: we confirm your vehicle and final price by call before your trip.</small>}
        </div>
      )}
      </>}
    </>
  );
}
