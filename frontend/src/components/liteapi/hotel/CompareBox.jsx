import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Columns3, ImageOff, Plus, Scale, X } from 'lucide-react';
import { COMPARE_MAX, clearCompare, removeCompare, toggleCompare, useCompareList } from './compareList';
import Thumb from './Thumb';
import './compareTray.css';

/** "Compare" tick on a results card. */
export function CompareTick({ hotel }) {
  const list = useCompareList();
  const on = list.some((x) => x.id === String(hotel.id));
  const full = !on && list.length >= COMPARE_MAX;
  return (
    <label className={`wgh-cmp${on ? ' on' : ''}${full ? ' full' : ''}`} title={full ? `You can compare up to ${COMPARE_MAX} stays` : 'Add to compare'}>
      <input type="checkbox" className="form-check-input m-0" checked={on} disabled={full} onChange={() => toggleCompare(hotel)} />
      {on ? 'Added' : 'Compare'}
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

/** Hotels: the compare bar at the bottom of the screen once a stay is ticked. */
export function CompareBar({ onCompare }) {
  const list = useCompareList();
  return (
    <CompareTray list={list} max={COMPARE_MAX} title="Compare hotels" noun="hotel" onCompare={() => onCompare(list)}
      onRemove={removeCompare} onClear={clearCompare}
      thumb={(h) => (h.photo ? <Thumb src={h.photo} w={120} alt="" loading="lazy" onFail={(e) => { e.currentTarget.style.display = 'none'; }} /> : <ImageOff size={14} />)} />
  );
}

/**
 * The bar at the bottom of the screen (hotels and tours): the ticked items as small photo chips with ×,
 * an "Add a …" place while there is room, "Compare N" and "Clear". Hidden while nothing is ticked.
 */
export function CompareTray({ list, max, title, noun, onCompare, onRemove, onClear, thumb }) {
  const shown = list.length > 0;
  useEffect(() => {
    // While the bar is up, the chat helper in the corner moves up so it doesn't cover the Compare button.
    if (!shown) return undefined;
    document.body.classList.add('wg-ct-on');
    return () => document.body.classList.remove('wg-ct-on');
  }, [shown]);
  if (!shown) return null;
  const room = list.length < max;
  // Drawn on <body>: a parent with an animation (the hotel list fades in) would otherwise hold the bar inside the page.
  return (
    <>
      <div className="wgct-space" aria-hidden="true" />
      {createPortal(<div className="wgct" role="region" aria-label={title}>
        <div className="wgct-in">
          <b className="wgct-t"><Scale size={18} /> {title}</b>
          <div className="wgct-items">
            {list.map((x) => (
              <span key={x.id} className="wgct-chip" title={x.name}>
                <span className="ph">{thumb ? thumb(x) : (x.photo ? <img src={x.photo} alt="" loading="lazy" /> : <ImageOff size={14} />)}</span>
                <span className="nm">{x.name}</span>
                <button type="button" onClick={() => onRemove(x.id)} aria-label={`Remove ${x.name} from compare`}><X size={15} /></button>
              </span>
            ))}
            {room && <span className="wgct-add"><Plus size={14} /> {list.length < 2 ? `Tick 1 more ${noun}` : `Add a ${noun}`}</span>}
          </div>
          <button type="button" className="wgct-go" disabled={list.length < 2} onClick={onCompare}>Compare {list.length}</button>
          <button type="button" className="wgct-clear" onClick={onClear}>Clear</button>
        </div>
      </div>, document.body)}
    </>
  );
}
