import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Star, Clock, MapPin, Car, ShieldCheck, Check, X, ChevronLeft, ChevronRight, Minus, Plus,
  Users, CalendarDays, Languages, Info, MessageCircle, Images, Smartphone, Zap,
} from 'lucide-react';
import { liteapiExpTour, liteapiExpReviews, liteapiExpOptions } from '../../../services/api';
import { inr, nice, niceLong, time12, minutesText, WHATSAPP } from './expUi';

/**
 * One Goa tour: photos, details, itinerary, reviews, and a booking box
 * (date + people -> options with time slots and the total for the group).
 * Booking is sent to WOW GOA on WhatsApp for now; online payment comes later.
 */
export default function ExperienceDetail({ id, onBack }) {
  const [t, setT] = useState(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState(-1); // photo viewer index, -1 = closed
  const [more, setMore] = useState(false);

  useEffect(() => {
    let live = true;
    setT(null); setErr('');
    liteapiExpTour(id).then((r) => {
      if (!live) return;
      if (!r || !r.success) setErr((r && r.error) || 'Could not load this experience.');
      else setT(r.tour);
    });
    return () => { live = false; };
  }, [id]);

  if (err) {
    return (
      <section className="wgx wgxd">
        <button type="button" className="wgxd-back" onClick={onBack}><ArrowLeft size={16} /> All Goa tours &amp; activities</button>
        <div className="wgx-err">{err}</div>
      </section>
    );
  }
  if (!t) {
    return (
      <section className="wgx wgxd">
        <button type="button" className="wgxd-back" onClick={onBack}><ArrowLeft size={16} /> All Goa tours &amp; activities</button>
        <div className="wgxd-skel"><div /><div /><div /></div>
      </section>
    );
  }

  const photos = t.photos || [];
  const desc = t.description || '';
  const long = desc.length > 700;

  return (
    <section className="wgx wgxd">
      <button type="button" className="wgxd-back" onClick={onBack}><ArrowLeft size={16} /> All Goa tours &amp; activities</button>

      <header className="wgxd-top">
        {t.categories && t.categories.length > 0 && <div className="wgxd-cats">{t.categories.map((c) => <span key={c.id}>{c.name}</span>)}</div>}
        <h1>{t.title}</h1>
        <div className="wgx-meta big">
          {t.rating > 0 && <span className="wgx-rate"><Star size={15} fill="currentColor" /> {t.rating.toFixed(1)} <em>({t.reviews.toLocaleString('en-IN')} reviews)</em></span>}
          {t.duration && <span><Clock size={15} /> {t.duration}</span>}
          {t.area && <span><MapPin size={15} /> {t.area}, Goa</span>}
          {t.guide && <span><Users size={15} /> {t.guide}</span>}
        </div>
      </header>

      {photos.length > 0 && (
        <div className={`wgxd-gal n${Math.min(photos.length, 5)}`}>
          {photos.slice(0, 5).map((u, i) => (
            <button type="button" key={u} className={i === 0 ? 'main' : ''} onClick={() => setView(i)}>
              <img src={u} alt={`${t.title} photo ${i + 1}`} loading={i ? 'lazy' : 'eager'} />
              {i === 4 && photos.length > 5 && <span className="wgxd-all"><Images size={16} /> +{photos.length - 5} photos</span>}
            </button>
          ))}
        </div>
      )}

      <div className="wgxd-cols">
        <div className="wgxd-main">
          <div className="wgxd-quick">
            {t.cancel && t.cancel.cancellable && t.cancel.refundable && <span className="ok"><ShieldCheck size={15} /> Free cancellation</span>}
            {t.pickup && <span><Car size={15} /> Hotel pick-up available</span>}
            {t.instant && <span><Zap size={15} /> Instant confirmation</span>}
            {t.mobile_voucher && <span><Smartphone size={15} /> Mobile ticket</span>}
            {t.languages && t.languages.length > 0 && <span><Languages size={15} /> {t.languages.map((l) => l.toUpperCase()).join(', ')}</span>}
          </div>

          {desc && (
            <Block title="About this experience">
              <p className={`wgxd-desc${long && !more ? ' cut' : ''}`}>{desc}</p>
              {long && <button type="button" className="wgxd-link" onClick={() => setMore((x) => !x)}>{more ? 'Show less' : 'Read more'}</button>}
            </Block>
          )}

          {t.highlights && t.highlights.length > 0 && (
            <Block title="Highlights">
              <ul className="wgxd-list">{t.highlights.map((h) => <li key={h}><Check size={15} /> {h}</li>)}</ul>
            </Block>
          )}

          {t.itinerary && t.itinerary.length > 0 && (
            <Block title="Itinerary">
              {t.itinerary.map((d, di) => (
                <div key={di} className="wgxd-day">
                  {(t.itinerary.length > 1 || d.title) && <b>{d.day ? `Day ${d.day}` : ''}{d.day && d.title ? ': ' : ''}{d.title}</b>}
                  <ol className="wgxd-steps">
                    {d.items.map((it, ii) => (
                      <li key={ii}>
                        <div><strong>{it.title || it.type}</strong>{it.time && <em> · {time12(it.time)}</em>}{it.duration && <em> · {it.duration}</em>}</div>
                        {it.text && <p>{it.text}</p>}
                        <div className="wgxd-stepflags">
                          {it.entry && <span>Entry included</span>}
                          {it.optional && <span>Optional</span>}
                          {it.extra_cost && <span className="warn">Extra cost</span>}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </Block>
          )}

          {((t.included && t.included.length) || (t.excluded && t.excluded.length)) ? (
            <Block title="What's included">
              <div className="wgxd-inc">
                {t.included && t.included.length > 0 && <ul className="wgxd-list">{t.included.map((x) => <li key={x}><Check size={15} /> {x}</li>)}</ul>}
                {t.excluded && t.excluded.length > 0 && <ul className="wgxd-list no">{t.excluded.map((x) => <li key={x}><X size={15} /> {x}</li>)}</ul>}
              </div>
            </Block>
          ) : null}

          {t.meeting && (
            <Block title="Meeting point">
              <p className="wgxd-pre"><MapPin size={15} /> {t.meeting}</p>
            </Block>
          )}

          {(t.bring?.length || t.not_allowed?.length || t.not_suitable?.length || t.info || t.opening?.length) ? (
            <Block title="Before you go">
              {t.opening && t.opening.length > 0 && <p><b>Opening hours:</b> {t.opening.join(', ')}</p>}
              {t.bring && t.bring.length > 0 && <><b className="wgxd-sub">What to bring</b><ul className="wgxd-list">{t.bring.map((x) => <li key={x}><Check size={14} /> {x}</li>)}</ul></>}
              {t.not_allowed && t.not_allowed.length > 0 && <><b className="wgxd-sub">Not allowed</b><ul className="wgxd-list no">{t.not_allowed.map((x) => <li key={x}><X size={14} /> {x}</li>)}</ul></>}
              {t.not_suitable && t.not_suitable.length > 0 && <><b className="wgxd-sub">Not suitable for</b><ul className="wgxd-list no">{t.not_suitable.map((x) => <li key={x}><Info size={14} /> {x}</li>)}</ul></>}
              {t.info && <p className="wgxd-pre">{t.info}</p>}
            </Block>
          ) : null}

          {t.cancel && (t.cancel.text || t.cancel.cancellable) && (
            <Block title="Cancellation policy">
              <p className="wgxd-pre">
                {t.cancel.text || (t.cancel.refundable ? 'Free cancellation is available.' : t.cancel.partly ? 'Part of the price is refunded if you cancel.' : 'This booking cannot be refunded.')}
              </p>
            </Block>
          )}

          <Reviews t={t} />
        </div>

        <aside className="wgxd-side">
          <BookingBox t={t} />
        </aside>
      </div>

      {view >= 0 && (
        <div className="wgxd-view" onClick={() => setView(-1)} role="dialog" aria-label="Photos">
          <button type="button" className="x" aria-label="Close" onClick={() => setView(-1)}><X size={22} /></button>
          {photos.length > 1 && <button type="button" className="p" aria-label="Previous photo" onClick={(e) => { e.stopPropagation(); setView((v) => (v + photos.length - 1) % photos.length); }}><ChevronLeft size={28} /></button>}
          <img src={photos[view]} alt={`${t.title} photo ${view + 1}`} onClick={(e) => e.stopPropagation()} />
          {photos.length > 1 && <button type="button" className="n" aria-label="Next photo" onClick={(e) => { e.stopPropagation(); setView((v) => (v + 1) % photos.length); }}><ChevronRight size={28} /></button>}
          <span className="c">{view + 1} / {photos.length}</span>
        </div>
      )}
    </section>
  );
}

function Block({ title, children }) {
  return <div className="wgxd-block"><h2>{title}</h2>{children}</div>;
}

function Reviews({ t }) {
  const first = t.review_list || { items: [], breakdown: [], total: 0 };
  const [items, setItems] = useState(first.items || []);
  const [busy, setBusy] = useState(false);
  const total = first.total || 0;
  if (!items.length && !(first.breakdown || []).length) return null;
  const more = () => {
    setBusy(true);
    liteapiExpReviews(t.id, items.length).then((r) => {
      setBusy(false);
      if (r && r.success && r.reviews) setItems((x) => [...x, ...(r.reviews.items || [])]);
    });
  };
  return (
    <Block title="Guest reviews">
      <div className="wgxd-rhead">
        {t.rating > 0 && <div className="wgxd-score"><b>{t.rating.toFixed(1)}</b><span><Star size={14} fill="currentColor" /> {t.reviews.toLocaleString('en-IN')} reviews</span></div>}
        {(first.breakdown || []).length > 0 && (
          <div className="wgxd-bars">
            {first.breakdown.map((b) => (
              <div key={b.stars}><span>{b.stars}★</span><i><em style={{ width: `${Math.round((b.share || 0) * 100)}%` }} /></i><span>{b.count}</span></div>
            ))}
          </div>
        )}
      </div>
      <div className="wgxd-revs">
        {items.map((r, i) => (
          <div key={r.id || i} className="wgxd-rev">
            <div><b>{r.name}</b><span className="wgx-rate"><Star size={12} fill="currentColor" /> {r.rating}</span><em>{r.date}</em></div>
            {r.title && <strong>{r.title}</strong>}
            {r.text && <p>{r.text}</p>}
          </div>
        ))}
      </div>
      {items.length < total && <button type="button" className="wgxd-link" onClick={more} disabled={busy}>{busy ? 'Loading…' : 'Show more reviews'}</button>}
    </Block>
  );
}

function BookingBox({ t }) {
  const av = t.availability;
  const types = useMemo(() => (av && av.types && av.types.length ? av.types : [{ key: 'adult', name: 'Adult', alone: true }]), [av]);
  const dates = (av && av.dates) || [];
  const [date, setDate] = useState(dates.length ? dates[0].date : '');
  const [people, setPeople] = useState(() => {
    const first = types.find((x) => x.alone) || types[0];
    return { [first.key]: Math.max(1, Math.min(2, (av && av.max_people) || 2)) };
  });
  const [opts, setOpts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState(null); // { option, slot }
  const [showAll, setShowAll] = useState(false);

  const count = Object.values(people).reduce((a, b) => a + b, 0);
  const maxP = (av && av.max_people) || 15;
  const dateSet = useMemo(() => new Set(dates.map((d) => d.date)), [dates]);
  const shownDates = showAll ? dates.slice(0, 60) : dates.slice(0, 8);

  const change = (k, d) => {
    setPeople((p) => {
      const n = Math.max(0, (p[k] || 0) + d);
      if (d > 0 && count >= maxP) return p;
      return { ...p, [k]: n };
    });
    setOpts(null); setPick(null);
  };

  const check = () => {
    setErr(''); setPick(null);
    if (!date) { setErr('Choose a date.'); return; }
    if (dates.length && !dateSet.has(date)) { setErr('This tour is not running on that date. Pick one of the open dates.'); return; }
    if (!count) { setErr('Choose how many people are going.'); return; }
    const mix = Object.fromEntries(Object.entries(people).filter(([, n]) => n > 0));
    setBusy(true);
    liteapiExpOptions(t.id, date, mix).then((r) => {
      setBusy(false);
      if (!r || !r.success) { setErr((r && r.error) || 'Could not load prices. Please try again.'); setOpts(null); return; }
      setOpts(r.options || []);
      const first = (r.options || []).find((o) => o.slots.some((s) => s.available));
      if (first) {
        const slot = first.slots.find((s) => s.available);
        if ((r.options || []).length === 1 && first.slots.filter((s) => s.available).length === 1) setPick({ option: first, slot });
      }
    });
  };

  const whoText = types.filter((x) => people[x.key]).map((x) => `${people[x.key]} ${x.name}`).join(', ');
  const waText = pick ? [
    'Hi WOW GOA, I want to book this experience:',
    `• ${t.title}`,
    `• Option: ${pick.option.title}`,
    `• Date: ${niceLong(date)}${pick.slot.time ? `, ${time12(pick.slot.time)}` : ''}`,
    `• People: ${whoText}`,
    `• Price shown: ${inr(pick.slot.total)}`,
    `• Tour ID: ${t.id}`,
  ].join('\n') : '';

  if (!av) {
    return (
      <div className="wgxd-book">
        <div className="wgxd-from">{t.price > 0 ? <><small>From</small> <b>{inr(t.price)}</b> <small>{t.price_note || 'per person'}</small></> : null}</div>
        <p className="wgxd-note">Dates for this experience could not be loaded right now. Please message us and we'll check for you.</p>
        <a className="wgxd-wa" href={`https://wa.me/${WHATSAPP}?text=${encodeURIComponent(`Hi WOW GOA, I'm interested in: ${t.title} (Tour ID ${t.id}).`)}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={17} /> Ask on WhatsApp</a>
      </div>
    );
  }

  return (
    <div className="wgxd-book">
      <div className="wgxd-from">
        {t.price > 0 ? <><small>From</small> {t.old_price > 0 && <s>{inr(t.old_price)}</s>} <b>{inr(t.price)}</b> <small>{t.price_note || 'per person'}</small></> : <small>Choose a date to see prices</small>}
      </div>

      <div className="wgxd-field">
        <label><CalendarDays size={15} /> Date</label>
        {dates.length ? (
          <>
            <div className="wgxd-dates">
              {shownDates.map((d) => (
                <button type="button" key={d.date} className={date === d.date ? 'on' : ''} onClick={() => { setDate(d.date); setOpts(null); setPick(null); }}>
                  {nice(d.date)}{d.deal && <i>Deal</i>}
                </button>
              ))}
            </div>
            {dates.length > 8 && <button type="button" className="wgxd-link" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Fewer dates' : `More dates (${dates.length} open)`}</button>}
          </>
        ) : <p className="wgxd-note">No open dates right now.</p>}
      </div>

      <div className="wgxd-field">
        <label><Users size={15} /> People</label>
        {types.map((x) => (
          <div key={x.key} className="wgxd-pax">
            <div><b>{x.name}</b>{x.min_age != null && <small>Age {x.min_age}{x.max_age != null && x.max_age < 99 ? `–${x.max_age}` : '+'}</small>}</div>
            <div className="wgxd-ctr">
              <button type="button" aria-label={`Fewer ${x.name}`} onClick={() => change(x.key, -1)} disabled={!people[x.key]}><Minus size={14} /></button>
              <span>{people[x.key] || 0}</span>
              <button type="button" aria-label={`More ${x.name}`} onClick={() => change(x.key, 1)} disabled={count >= maxP}><Plus size={14} /></button>
            </div>
          </div>
        ))}
      </div>

      <button type="button" className="wgxd-check" onClick={check} disabled={busy || !dates.length}>{busy ? 'Checking prices…' : 'Check availability'}</button>
      {err && <div className="wgxd-berr">{err}</div>}

      {opts && opts.length === 0 && <p className="wgxd-note">Nothing is available for that date and group. Try another date.</p>}
      {opts && opts.length > 0 && (
        <div className="wgxd-opts">
          <b className="wgxd-sub">Choose an option</b>
          {opts.map((o) => {
            const open = o.slots.filter((s) => s.available);
            return (
              <div key={o.id} className={`wgxd-opt${pick && pick.option.id === o.id ? ' on' : ''}${open.length ? '' : ' off'}`}>
                <div className="wgxd-ot"><strong>{o.title || t.title}</strong>{o.from != null && <span>{inr(o.from)}</span>}</div>
                <div className="wgxd-om">
                  {o.minutes > 0 && <span><Clock size={12} /> {minutesText(o.minutes)}</span>}
                  {o.languages.length > 0 && <span><Languages size={12} /> {o.languages.map((l) => l.toUpperCase()).join(', ')}</span>}
                </div>
                {o.description && <p>{o.description}</p>}
                {o.meeting_point && <p className="wgxd-mp"><MapPin size={12} /> {o.meeting_point}</p>}
                {open.length ? (
                  <div className="wgxd-slots">
                    {o.slots.map((s) => (
                      <button type="button" key={s.date_time || s.time} disabled={!s.available}
                        className={pick && pick.option.id === o.id && pick.slot.date_time === s.date_time ? 'on' : ''}
                        title={s.available ? (s.spots != null && s.spots < 10 ? `${s.spots} spots left` : '') : s.reason}
                        onClick={() => setPick({ option: o, slot: s })}>
                        {s.time ? time12(s.time) : 'Any time'}
                        {s.available && s.spots != null && s.spots < 6 && <i>{s.spots} left</i>}
                      </button>
                    ))}
                  </div>
                ) : <p className="wgxd-note">Sold out on this date.</p>}
              </div>
            );
          })}
        </div>
      )}

      {pick && (
        <div className="wgxd-sum">
          <div className="wgxd-sumrow"><span>{niceLong(date)}{pick.slot.time ? `, ${time12(pick.slot.time)}` : ''}</span></div>
          <div className="wgxd-sumrow"><span>{whoText}</span></div>
          {pick.slot.per && pick.slot.per.length > 0 && pick.slot.per.map((x) => (
            <div key={x.key} className="wgxd-sumrow sm"><span>{x.qty} × {(types.find((y) => y.key === x.key) || {}).name || x.key}</span><span>{inr(x.unit * x.qty)}</span></div>
          ))}
          <div className="wgxd-total"><span>Total</span><b>{inr(pick.slot.total)}</b></div>
          <a className="wgxd-wa" href={`https://wa.me/${WHATSAPP}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={17} /> Book on WhatsApp
          </a>
          <p className="wgxd-note">Our team confirms the booking and sends the payment link on WhatsApp. Online payment for tours is coming soon.</p>
        </div>
      )}
    </div>
  );
}
