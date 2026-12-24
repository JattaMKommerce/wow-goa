import React, { useEffect, useState } from 'react';
import { Camera, Landmark, MapPin, Mountain, Palmtree, Sailboat, UtensilsCrossed, Waves } from 'lucide-react';
import { readActSearch } from './expUi';

const day = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }); };
const ORBIT = [Sailboat, Camera, Palmtree, UtensilsCrossed, Mountain, Landmark];

/**
 * Shown after "Search Activities" until the list arrives (at least 2 seconds, see the section):
 * a Goa pin with tour icons going round it, what was searched, one changing line and a bar.
 */
export default function ActivitySearchLoader({ from, to }) {
  const a = readActSearch() || {};
  const what = String(a.label || a.q || '').trim();
  const ad = Number(a.adults) || 2;
  const ch = Number(a.children) || 0;
  const range = from ? (to && to !== from ? `${day(from)} – ${day(to)}` : day(from)) : '';
  const lines = [
    'Looking through 240+ Goa tours',
    range ? 'Matching tours to your dates' : 'Checking open days',
    'Comparing prices for you',
    'Almost there…',
  ];
  const slow = Boolean(from);
  const [t, setT] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setT((Date.now() - start) / 1000), 100);
    return () => clearInterval(id);
  }, []);
  const line = lines[Math.min(lines.length - 1, Math.floor(t / (slow ? 2.5 : 0.7)))];
  const pct = Math.min(95, Math.round(100 * (1 - Math.exp(-t / (slow ? 5 : 1.2)))));

  return (
    <div className="wgxl" role="status" aria-live="polite">
      <div className="wgxl-orb" aria-hidden="true">
        <i className="wgxl-ring r1" />
        <i className="wgxl-ring r2" />
        <div className="wgxl-orbit">
          {ORBIT.map((Icon, i) => (
            <span key={i} style={{ '--a': `${i * 60}deg` }}><Icon size={18} /></span>
          ))}
        </div>
        <span className="wgxl-pin"><MapPin size={30} /></span>
      </div>

      <h3>Searching the best experiences{what ? <> for <b>{what}</b></> : ' in Goa'}</h3>
      <p className="wgxl-sub">
        <Waves size={14} /> Goa{range ? ` · ${range}` : ''} · {ad} adult{ad > 1 ? 's' : ''}{ch ? `, ${ch} child${ch > 1 ? 'ren' : ''}` : ''}
      </p>
      <div className="wgxl-bar"><i style={{ width: `${pct}%` }} /></div>
      <p className="wgxl-line" key={line}>{line}</p>
    </div>
  );
}
