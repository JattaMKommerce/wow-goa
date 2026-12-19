import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Accessibility, Baby, Car, Check, ConciergeBell, Dumbbell, Shield, Sofa, Sparkles, Trees, Utensils, Wifi, X,
} from 'lucide-react';
import { useScrollLock } from '../../../utils/scrollLock';

// Nuitee gives the hotel's facilities as one flat list of names. We sort them into groups by keyword.
// Order matters: the first group that matches takes the facility ("Room service" goes to Food, not Rooms).
export const FACILITY_GROUPS = [
  ['food', 'Food & Dining', Utensils, /restaurant|\bbars?\b|breakfast|room service|snack|coffee|caf[eé]|buffet|meal|diet|wine|champagne|grocer|bbq|barbecue|vending|kitchen|dining|minibar|bakery|pub\b/i],
  ['wellness', 'Pool & Wellness', Dumbbell, /pool|spa\b|spa |massage|sauna|steam|hot tub|jacuzzi|fitness|gym|yoga|wellness|beauty|solarium|turkish|hammam|salon/i],
  ['activities', 'Activities & Experiences', Sparkles, /game|billiard|table tennis|cycling|bike|bicycle|tours?\b|cooking|live music|entertainment|karaoke|darts|happy hour|tennis|golf|beach|water ?sport|snorkel|diving|fishing|hiking|canoe|casino|night ?club|disco|library|evening|walking|horse|squash|bowling|windsurf|kayak|movie|cinema|dance|show/i],
  ['family', 'Family & Kids', Baby, /kid|child|baby|playground|babysit|family|crib|\bcots?\b/i],
  ['services', 'Front Desk & Services', ConciergeBell, /front desk|reception|24-hour|check-?in|check-?out|concierge|luggage|currency|safety deposit|newspaper|laundry|dry clean|ironing|housekeeping|wake|shoe|lift|elevator|\batm\b|shop|gift|express|butler|pets?\b|smoking area|designated/i],
  ['internet', 'Internet & Business', Wifi, /wi-?fi|internet|business|meeting|banquet|conference|fax|photocop|computer/i],
  ['transport', 'Parking & Transport', Car, /parking|shuttle|airport|car hire|rental|taxi|transfer|valet|charging station|\bev\b|electric vehicle/i],
  ['safety', 'Safety & Security', Shield, /cctv|security|smoke|fire|extinguisher|first aid|alarm|key card|guard|carbon monoxide|\bsafe\b|doctor|medical/i],
  ['access', 'Accessibility', Accessibility, /wheelchair|accessib|disabled|mobility|hearing|visual|grab|lowered|braille/i],
  ['outdoors', 'Outdoors & Views', Trees, /garden|terrace|patio|outdoor|picnic|balcon|sun ?deck|sun ?lounger|umbrella|view|lawn|courtyard/i],
  ['rooms', 'Rooms & Comfort', Sofa, /air.?condition|heating|non-?smoking|soundproof|\btv\b|television|rooms?\b|allergy|fan\b|lounge/i],
];

/** Facility names -> [{ key, label, Icon, items }] (empty groups left out, "Other" last). */
export function groupFacilities(list) {
  const by = {};
  (list || []).forEach((f) => {
    const g = FACILITY_GROUPS.find(([, , , re]) => re.test(f));
    const k = g ? g[0] : 'other';
    (by[k] = by[k] || []).push(f);
  });
  const out = FACILITY_GROUPS.filter(([k]) => by[k]).map(([key, label, Icon]) => ({ key, label, Icon, items: by[key] }));
  if (by.other) out.push({ key: 'other', label: 'Other Facilities', Icon: Check, items: by.other });
  return out;
}

/** White "Amenities at <hotel>" box: a tab per group, all groups listed below (scrolls to the tab). */
export default function AmenitiesModal({ title, groups, startAt = '', onClose }) {
  useScrollLock(true, 'hotel-amenities');
  const body = useRef(null);
  const tabs = useRef(null);
  const [active, setActive] = useState(startAt || (groups[0] ? groups[0].key : ''));

  const jump = (key, smooth = true) => {
    const el = body.current && body.current.querySelector(`[data-g="${key}"]`);
    if (el) body.current.scrollTo({ top: el.offsetTop - 8, behavior: smooth ? 'smooth' : 'auto' });
    setActive(key);
  };
  useEffect(() => { if (startAt) jump(startAt, false); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    const root = body.current;
    if (!root) return undefined;
    const onScroll = () => {
      const els = [...root.querySelectorAll('[data-g]')];
      const top = root.getBoundingClientRect().top + 40;
      let k = els[0] ? els[0].dataset.g : '';
      els.forEach((el) => { if (el.getBoundingClientRect().top <= top) k = el.dataset.g; });
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4 && els.length) k = els[els.length - 1].dataset.g;
      setActive(k);
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => root.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    const b = tabs.current && tabs.current.querySelector(`[data-t="${active}"]`);
    if (b) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [active]);

  const total = groups.reduce((a, g) => a + g.items.length, 0);
  return createPortal(
    <div className="wghd-pop wgam" role="dialog" aria-modal="true" aria-label={`Amenities at ${title}`} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="box">
        <div className="h">
          <div className="wgrd-t"><b>Amenities at {title}</b><small>{total} facilities shared by the hotel</small></div>
          <button type="button" className="wgg-iconbtn" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        {groups.length > 1 && (
          <div className="wgam-tabs" ref={tabs} role="tablist" aria-label="Amenity groups">
            {groups.map((g) => (
              <button key={g.key} data-t={g.key} type="button" role="tab" aria-selected={active === g.key} className={active === g.key ? 'on' : ''} onClick={() => jump(g.key)}>
                {g.label}
              </button>
            ))}
          </div>
        )}
        <div className="b wgam-body" ref={body}>
          {groups.map(({ key, label, Icon, items }) => (
            <section key={key} data-g={key} className="wgam-sec">
              <h4><Icon size={16} /> {label} <small>({items.length})</small></h4>
              <ul>{items.map((t) => <li key={t}><Check size={13} /> {t}</li>)}</ul>
            </section>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
}
