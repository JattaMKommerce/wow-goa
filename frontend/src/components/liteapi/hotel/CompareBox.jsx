import React from 'react';
import { Columns3, ImageOff, X } from 'lucide-react';
import { COMPARE_MAX, clearCompare, removeCompare, toggleCompare, useCompareList } from './compareList';
import Thumb from './Thumb';

/** "Compare" tick on a results card. */
export function CompareTick({ hotel }) {
  const list = useCompareList();
  const on = list.some((x) => x.id === String(hotel.id));
  const full = !on && list.length >= COMPARE_MAX;
  return (
    <label className={`wgh-cmp${on ? ' on' : ''}${full ? ' full' : ''}`} title={full ? `You can compare up to ${COMPARE_MAX} stays` : 'Add to compare'}>
      <input type="checkbox" className="form-check-input m-0" checked={on} disabled={full} onChange={() => toggleCompare(hotel)} />
      {on ? 'Added to compare' : 'Compare'}
    </label>
  );
}

/** Sidebar box (under "Explore on map"): the ticked stays and the Compare button. */
export function CompareBox({ onCompare }) {
  const list = useCompareList();
  return (
    <div className="wgcb" aria-label="Compare stays">
      <div className="wgcb-head">
        <b><Columns3 size={15} /> Compare stays</b>
        {list.length > 0 && <button type="button" className="wgcb-clear" onClick={clearCompare}>Clear</button>}
      </div>
      {list.length === 0 ? (
        <p className="wgcb-hint">Tick <b>Compare</b> on up to {COMPARE_MAX} stays to see price, rooms, facilities and rating side by side.</p>
      ) : (
        <>
          <ul className="wgcb-list">
            {list.map((h) => (
              <li key={h.id}>
                <span className="ph">{h.photo ? <Thumb src={h.photo} w={120} alt="" loading="lazy" onFail={(e) => { e.currentTarget.style.display = 'none'; }} /> : <ImageOff size={14} />}</span>
                <span className="nm" title={h.name}>{h.name}</span>
                <button type="button" onClick={() => removeCompare(h.id)} aria-label={`Remove ${h.name} from compare`}><X size={14} /></button>
              </li>
            ))}
          </ul>
          <button type="button" className="wgcb-go" disabled={list.length < 2} onClick={() => onCompare(list)}>
            <Columns3 size={15} /> Compare {list.length} stay{list.length === 1 ? '' : 's'}
          </button>
          {list.length < 2 && <small className="wgcb-hint">Tick one more stay to compare.</small>}
        </>
      )}
    </div>
  );
}

/** Phones (the sidebar is hidden there): a small bar at the bottom once 2 or more stays are ticked. */
export function CompareBar({ onCompare }) {
  const list = useCompareList();
  if (list.length < 2) return null;
  return (
    <div className="wgcb-bar d-lg-none">
      <span>{list.length} stays ticked</span>
      <button type="button" onClick={() => onCompare(list)}><Columns3 size={15} /> Compare</button>
      <button type="button" className="x" onClick={clearCompare} aria-label="Clear compare"><X size={15} /></button>
    </div>
  );
}
