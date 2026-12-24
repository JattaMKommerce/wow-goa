import React, { useState } from 'react';
import { Car, ExternalLink, Flag, MapPin, Search } from 'lucide-react';

const embed = (p) => {
  const q = p.lat != null && p.lng != null ? `${p.lat},${p.lng}` : `${p.name}, Goa`;
  return `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=14&ie=UTF8&iwloc=&output=embed`;
};

function Point({ icon, label, p }) {
  return (
    <div className="wgxp-pt">
      <span className="wgxp-ic">{icon}</span>
      <div>
        <small>{label}</small>
        <b>{p.name}</b>
        {p.address && <span>{p.address}</span>}
        {p.note && <span>{p.note}</span>}
        {p.map && <a href={p.map} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} /> Open in Google Maps</a>}
      </div>
    </div>
  );
}

/**
 * Tour page "Meeting point & pick-up": a map of the start point, start / end points with Google Maps links,
 * and the hotels and places the tour picks up from (searchable: "is my hotel on the list?").
 */
export default function TourPlaces({ places, meeting }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const pl = places || {};
  const start = pl.start || [];
  const end = pl.end || [];
  const pick = pl.pickup || { type: '', list: [] };
  const first = start.find((p) => p.lat != null || p.map) || start[0];
  const list = (pick.list || []).filter((x) => !q || `${x.name} ${x.area}`.toLowerCase().includes(q.trim().toLowerCase()));
  const shown = all || q ? list.slice(0, 200) : list.slice(0, 8);
  const pickText = { everyone: 'Pick-up is included for everyone', choice: 'Pick-up is offered, or meet at the start point', none: 'No pick-up: everyone meets at the start point' }[pick.type] || '';
  if (!start.length && !end.length && !pick.list?.length && !pickText && !meeting) return null;

  return (
    <div className="wgxp">
      {first && (
        <div className="wgxp-map">
          <iframe title={`Map: ${first.name}`} src={embed(first)} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
        </div>
      )}
      <div className="wgxp-pts">
        {start.map((p) => <Point key={`s${p.ref}`} icon={<MapPin size={16} />} label="Start point" p={p} />)}
        {pl.same_end && <p className="wgxp-same"><Flag size={14} /> The tour ends back at the start point.</p>}
        {end.map((p) => <Point key={`e${p.ref}`} icon={<Flag size={16} />} label="End point" p={p} />)}
      </div>

      {(pickText || pick.count > 0) && (
        <div className="wgxp-pick">
          <div className="wgxp-pick-h">
            <Car size={16} />
            <b>{pickText || 'Pick-up'}</b>
            {pick.count > 0 && <em>{pick.count} hotel{pick.count === 1 ? '' : 's'} &amp; places</em>}
          </div>
          {pick.count > 6 && (
            <label className="wgxp-find">
              <Search size={15} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Is my hotel on the list? Type its name" maxLength={60} />
            </label>
          )}
          {pick.count > 0 && (
            <>
              <ul className="wgxp-list">
                {shown.map((x) => <li key={x.name}><b>{x.name}</b>{x.area && <span>{x.area}</span>}</li>)}
              </ul>
              {q && !list.length && <p className="wgxp-none">Not on the list.{pick.custom ? ' You can give your own pick-up address when you book.' : ''}</p>}
              {!q && list.length > 8 && <button type="button" className="wgxp-more" onClick={() => setAll((x) => !x)}>{all ? 'Show less' : `Show all ${list.length}`}</button>}
            </>
          )}
          {pick.custom && !q && <p className="wgxp-note">Not on the list? You can give your own pick-up address when you book.</p>}
        </div>
      )}

      {meeting && (
        <details className="wgxp-more-info">
          <summary>More details from the tour company</summary>
          <p className="wgxd-pre">{meeting}</p>
        </details>
      )}
    </div>
  );
}
