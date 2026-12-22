import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, BedDouble, ChevronLeft, ChevronRight, Eye, Images, Ruler, Users, X } from 'lucide-react';
import { useScrollLock } from '../../../utils/scrollLock';
import Thumb from './Thumb';

// Nuitee labels some hotel photos ("hotel room", "dining", "recepcion & lobby"…); our backend also labels the
// ones that are the same picture as a room photo. Labelled photos go to these sections (in this order),
// the rest to "Others". info = the hotel's own facilities (from Nuitee) for the section, shown as bullet points.
// [key, label, caption rule, facility rule]. The first caption rule that matches wins.
// Order as on MakeMyTrip: Room, Facade, Bathroom, Swimming Pool, Entrance, Parking, Views, Garden, Activities & Sports, then the rest.
const PHOTO_GROUPS = [
  ['room', 'Room', /^(?!view)(?=.*(hotel room|bedroom|room & sleeping|sleeping area|living room|suite|^room|\bbed))/, /air.?condition|non-?smoking|family rooms|room service|tv\b|minibar|safe\b/i],
  ['facade', 'Facade', /building|exterior|facade|fa\u00e7ade|roof|property|hotel front/, null],
  ['bathroom', 'Bathroom', /bath|toilet|shower|wash/, null],
  ['pool', 'Swimming Pool', /pool|swim/, /pool|sun ?(deck|lounger|umbrella)|water ?(park|slide)/i],
  ['entrance', 'Entrance', /entrance|gate|porch|driveway|signboard/, /wheelchair|accessible|24-hour front desk|security/i],
  ['parking', 'Parking', /parking|car park|garage/, /parking|valet|ev charg|electric vehicle/i],
  ['views', 'Views', /balcon|terrace|balance|view|beach|patio|sea|ocean|river/, /beach|terrace|balcony|patio|sun terrace/i],
  ['garden', 'Garden', /garden|lawn|grounds|landscap/, /garden|picnic|lawn|outdoor furniture/i],
  ['activities', 'Activities & Sports', /activit|amenit|game|sport|play/, /game|billiard|table tennis|cycling|bike|tours?\b|live music|entertainment|karaoke|darts|tennis|golf|water ?sport|evening/i],
  ['spa', 'Spa', /spa|massage|sauna|wellness|steam|jacuzzi|hot tub/, /spa|massage|sauna|steam|hot tub|jacuzzi|wellness|beauty|salon/i],
  ['reception', 'Reception', /recep|lobby|front desk/, /front desk|reception|check-?in|check-?out|concierge|luggage|currency|tour desk|safety deposit|lift|elevator/i],
  ['dining', 'Restaurant/Dining', /dining|restaurant|\bbar\b|breakfast|food|cafe|caf\u00e9|meal|buffet/, /restaurant|\bbar\b|breakfast|room service|snack|coffee|caf[eé]|buffet|kids?'? meals|special diet|wine|bbq|barbecue/i],
  ['common', 'Common Area', /lounge|common|hall|corridor|library/, /lounge|library|shared|common|tv area/i],
  ['gym', 'Gym', /gym|fitness/, /fitness|gym|yoga/i],
  ['kitchen', 'Kitchen', /kitchen/, /kitchen|microwave|refrigerator|cooking|dishwasher/i],
  ['kids', 'Kids Play Area', /child|kids/, /kid|child|playground|babysit/i],
  ['meeting', 'Meeting & Events', /meeting|event|banquet|conference/, /meeting|banquet|business|conference/i],
];
const SHOW = 6; // photos per section before "+N Photos"

/**
 * Hotel photos -> [{ key, label, photos: [url], infoRe }] (empty sections left out).
 * A caption from Nuitee wins; a photo without one uses the AI category (im.cat, or cats[url]) if known.
 */
export function groupHotelPhotos(images, cats = {}) {
  const keys = new Set(PHOTO_GROUPS.map(([k]) => k));
  const by = {};
  (images || []).forEach((im) => {
    const cap = String(im.caption || '').toLowerCase();
    const g = cap && cap !== 'other' && cap !== 'human' ? PHOTO_GROUPS.find(([, , re]) => re.test(cap)) : null;
    const ai = String((cats && cats[im.url]) || im.cat || '');
    const key = g ? g[0] : keys.has(ai) ? ai : 'others';
    (by[key] = by[key] || []).push(im.url);
  });
  const out = PHOTO_GROUPS.filter(([k]) => by[k]).map(([key, label, , infoRe]) => ({ key, label, photos: by[key], infoRe }));
  if (by.others) out.push({ key: 'others', label: out.length ? 'Others' : 'All photos', photos: by.others, infoRe: null });
  return out;
}

/** Light photo viewer: big photo, arrows, counter, thumbnails. Used by the gallery and the room popup. */
export function PhotoViewer({ title, photos, index, onIndex, onClose, label }) {
  const strip = useRef(null);
  const n = photos.length;
  const go = (d) => onIndex((index + d + n) % n);
  useEffect(() => {
    const el = strip.current && strip.current.children[index];
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [index]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') { e.stopPropagation(); go(1); }
      if (e.key === 'ArrowLeft') { e.stopPropagation(); go(-1); }
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return (
    <div className="wgg-view" role="dialog" aria-modal="true" aria-label={`${title} photo ${index + 1} of ${n}`}>
      <div className="wgg-view-head">
        <button type="button" className="wgg-iconbtn" onClick={onClose} aria-label="Back to photos"><ArrowLeft size={20} /></button>
        <div className="t"><b>{title}</b>{label && <small>{label}</small>}</div>
        <span className="wgg-view-count">{index + 1} / {n}</span>
        <button type="button" className="wgg-iconbtn" onClick={onClose} aria-label="Close photo"><X size={20} /></button>
      </div>
      <div className="wgg-view-main">
        {n > 1 && <button type="button" className="wgg-nav l" onClick={() => go(-1)} aria-label="Previous photo"><ChevronLeft size={26} /></button>}
        <Thumb key={photos[index]} src={photos[index]} w={1600} alt={`${label || title} ${index + 1}`} />
        {n > 1 && <button type="button" className="wgg-nav r" onClick={() => go(1)} aria-label="Next photo"><ChevronRight size={26} /></button>}
      </div>
      {n > 1 && (
        <div className="wgg-strip" ref={strip}>
          {photos.map((u, i) => (
            <button key={`${u}-${i}`} type="button" className={i === index ? 'on' : ''} onClick={() => onIndex(i)} aria-label={`Photo ${i + 1}`} aria-current={i === index}>
              <Thumb src={u} w={200} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Section({ id, title, info, facts, photos, onOpen }) {
  const [all, setAll] = useState(false);
  const shown = all ? photos : photos.slice(0, SHOW);
  const more = photos.length - SHOW;
  return (
    <section className="wgg-sec" data-sec={id}>
      <h3>{title} <small>({photos.length})</small></h3>
      {facts && facts.length > 0 && <ul className="wgg-facts">{facts.map((f) => <li key={f.t}>{f.icon}{f.t}</li>)}</ul>}
      {info && info.length > 0 && <ul className="wgg-info">{info.map((t) => <li key={t}>{t}</li>)}</ul>}
      <div className="wgg-grid">
        {shown.map((u, i) => {
          const last = !all && i === SHOW - 1 && more > 0;
          return (
            <button key={`${u}-${i}`} type="button" className={last ? 'more' : ''}
              onClick={() => (last ? setAll(true) : onOpen(i))} aria-label={last ? `Show ${more} more photos` : `Open ${title} photo ${i + 1}`}>
              <Thumb src={u} w={560} alt="" loading="lazy" onFail={(e) => { e.currentTarget.parentElement.style.display = 'none'; }} />
              {last && <span>+{more} Photos</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/**
 * White photo page for one hotel: Property Photos (sections by photo label, with the hotel's facilities)
 * and Room Photos (each room type with its size, beds and guests). A photo opens the light viewer.
 * startAt = { group, index } opens the viewer straight away (room photos from the room list).
 */
export default function HotelGallery({ title, groups, roomTypes = [], facilities = [], startAt = null, onClose, onSelectRoom }) {
  useScrollLock(true, 'hotel-gallery');
  const roomSecs = useMemo(() => roomTypes.filter((t) => t.photos && t.photos.length).map((t) => ({
    key: `rt-${t.id}`, label: t.name, photos: t.photos,
    facts: [
      t.size ? { t: t.size, icon: <Ruler size={14} /> } : null,
      t.view ? { t: t.view, icon: <Eye size={14} /> } : null,
      t.beds && t.beds.length ? { t: t.beds.join(', '), icon: <BedDouble size={14} /> } : null,
      (t.max_adults || t.max_occupancy) ? { t: `Max ${t.max_adults || t.max_occupancy} adults`, icon: <Users size={14} /> } : null,
    ].filter(Boolean),
    info: (t.amenities || []).slice(0, 6),
  })), [roomTypes]);
  // One list like MakeMyTrip: every room type's photos join the "Room" section (no separate Room Photos page).
  // The same picture is often in both lists (Nuitee file number in the name), so it is shown once.
  const secs = useMemo(() => {
    const out = groups.map((g) => ({
      ...g,
      info: g.infoRe ? facilities.filter((f) => g.infoRe.test(f)).slice(0, 8) : [],
    }));
    const roomPhotos = roomSecs.flatMap((s) => s.photos);
    if (!roomPhotos.length) return out;
    const pic = (u) => (String(u).match(/(\d{6,})\.[a-z]+(?:\?|$)/i) || [])[1] || String(u);
    let room = out.find((g) => g.key === 'room');
    if (!room) {
      const roomRe = (PHOTO_GROUPS.find(([k]) => k === 'room') || [])[3];
      room = { key: 'room', label: 'Room', photos: [], info: roomRe ? facilities.filter((f) => roomRe.test(f)).slice(0, 8) : [] };
      out.unshift(room);
    }
    const seen = new Set(room.photos.map(pic));
    const extra = roomPhotos.filter((u) => { const k = pic(u); if (seen.has(k)) return false; seen.add(k); return true; });
    return out.map((g) => (g === room ? { ...g, photos: [...g.photos, ...extra] } : g));
  }, [groups, facilities, roomSecs]);

  const [active, setActive] = useState(secs[0] ? secs[0].key : '');
  const [view, setView] = useState(startAt); // { group, index } | null
  const body = useRef(null);
  const tabs = useRef(null);
  const viewOnly = Boolean(startAt); // opened straight on one photo: closing the viewer closes everything

  // Room cards on the hotel page open one room type's photos directly (group "rt-<id>").
  const all = [...secs, ...roomSecs];
  const cur = view ? all.find((g) => g.key === view.group) : null;

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !view) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, onClose]);

  // The tab of the section in view is underlined while scrolling.
  useEffect(() => {
    const root = body.current;
    if (!root || view) return undefined;
    const onScroll = () => {
      const els = [...root.querySelectorAll('[data-sec]')];
      const top = root.getBoundingClientRect().top + 90;
      let k = els[0] ? els[0].dataset.sec : '';
      els.forEach((el) => { if (el.getBoundingClientRect().top <= top) k = el.dataset.sec; });
      // scrolled to the end: the last section is the one in view, even if it is short
      if (els.length && root.scrollTop + root.clientHeight >= root.scrollHeight - 4) k = els[els.length - 1].dataset.sec;
      setActive(k);
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => root.removeEventListener('scroll', onScroll);
  }, [view]);
  useEffect(() => {
    const b = tabs.current && tabs.current.querySelector(`[data-t="${active}"]`);
    if (b) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [active]);

  const jump = (key) => {
    const el = body.current && body.current.querySelector(`[data-sec="${key}"]`);
    if (el) body.current.scrollTo({ top: el.offsetTop - 74, behavior: 'smooth' });
  };
  // Arrows: go to the previous / next photo section (the tab strip follows).
  const at = Math.max(0, secs.findIndex((g) => g.key === active));
  const step = (d) => {
    const g = secs[at + d];
    if (!g) return;
    setActive(g.key);
    jump(g.key);
  };
  const total = (list) => list.reduce((a, g) => a + g.photos.length, 0);

  return createPortal(
    <div className="wgg" role="dialog" aria-modal="true" aria-label={`${title} photos`}>
      {view && cur ? (
        <PhotoViewer title={title} label={cur.label} photos={cur.photos} index={view.index}
          onIndex={(i) => setView((v) => ({ ...v, index: i }))}
          onClose={() => (viewOnly ? onClose() : setView(null))} />
      ) : (
        <>
          <div className="wgg-head">
            <div className="wgg-head-row">
              <button type="button" className="wgg-iconbtn" onClick={onClose} aria-label="Close photos"><ArrowLeft size={20} /></button>
              <b className="wgg-title">{title}</b>
              {onSelectRoom && <button type="button" className="wgg-select" onClick={onSelectRoom}>SELECT ROOM</button>}
            </div>
            <div className="wgg-modes" role="tablist" aria-label="Photo type">
              <button type="button" role="tab" aria-selected="true" className="on">
                <Images size={15} /> Property Photos <small>({total(secs)})</small>
              </button>
            </div>
            {secs.length > 1 && (
              <div className="wgg-tabs-wrap">
                <button type="button" className="wgg-tabs-arrow l" onClick={() => step(-1)} disabled={at <= 0} aria-label="Previous section"><ChevronLeft size={18} /></button>
                <div className="wgg-tabs" ref={tabs} role="tablist" aria-label="Photo sections">
                  {secs.map((g) => (
                    <button key={g.key} data-t={g.key} type="button" role="tab" aria-selected={active === g.key} className={active === g.key ? 'on' : ''} onClick={() => jump(g.key)}>
                      {g.label}
                    </button>
                  ))}
                </div>
                <button type="button" className="wgg-tabs-arrow r" onClick={() => step(1)} disabled={at >= secs.length - 1} aria-label="Next section"><ChevronRight size={18} /></button>
              </div>
            )}
          </div>
          <div className="wgg-body" ref={body}>
            <div className="wgg-inner">
              {secs.map((g) => (
                <Section key={g.key} id={g.key} title={g.label} info={g.info} facts={g.facts} photos={g.photos}
                  onOpen={(i) => setView({ group: g.key, index: i })} />
              ))}
              <p className="wgg-note">Photos are supplied by the hotel through our booking partner. Traveller photos, videos and 360° tours are not available for this stay.</p>
            </div>
          </div>
        </>
      )}
    </div>,
    document.body
  );
}
