import React, { useEffect } from 'react';
import { Check, ChevronRight, ImageOff, Minus, Star, X } from 'lucide-react';
import { inr } from './expUi';
import { removeTourCompare } from './tourCompareList';

const day = (s) => new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const yes = (v) => (v ? <span className="ok"><Check size={15} /> Yes</span> : <span className="no"><Minus size={15} /> No</span>);

/**
 * Side-by-side table of the ticked tours. `fresh` holds the tours as they are on the page now (newer
 * prices and days for the dates searched); a ticked tour not on the page shows what was kept when ticked.
 */
export default function TourCompare({ list, fresh, range, onClose, onOpen }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    const o = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = o; };
  }, [onClose]);

  const rows = list.map((x) => {
    const t = fresh.find((y) => String(y.id) === x.id);
    return t ? { ...x, price: Number(t.price) || 0, old_price: Number(t.old_price) || 0, open_dates: Array.isArray(t.open_dates) ? t.open_dates : x.open_dates } : x;
  });
  const priced = rows.filter((x) => x.price > 0).map((x) => x.price);
  const cheapest = priced.length > 1 ? Math.min(...priced) : 0;
  const best = Math.max(...rows.map((x) => x.rating));
  const span = range ? Math.round((new Date(`${range[1]}T00:00:00`) - new Date(`${range[0]}T00:00:00`)) / 86400000) + 1 : 0;

  const runs = (x) => {
    if (!range) return <span className="muted">Choose dates in the search box</span>;
    if (!Array.isArray(x.open_dates)) return <span className="muted">Check on the tour page</span>;
    if (!x.open_dates.length) return <span className="no">Not on your dates</span>;
    if (x.open_dates.length >= span && span > 1) return <span className="ok"><Check size={15} /> Every day of your trip</span>;
    return <span>{x.open_dates.slice(0, 4).map(day).join(', ')}{x.open_dates.length > 4 ? ` +${x.open_dates.length - 4} more` : ''}</span>;
  };

  const lines = [
    ['Price from', (x) => (x.price > 0 ? (
      <span className="wgxcmp-price">
        {x.old_price > 0 && <s>{inr(x.old_price)}</s>}<b>{inr(x.price)}</b><small>{x.price_note || 'per person'}</small>
        {cheapest && x.price === cheapest ? <em className="tag">Lowest price</em> : null}
      </span>
    ) : <span className="muted">See prices for your date</span>)],
    ['Guest rating', (x) => (x.rating > 0 ? (
      <span><Star size={14} fill="currentColor" className="wgx-star" /> <b>{x.rating.toFixed(1)}</b> <small>({x.reviews.toLocaleString('en-IN')} reviews)</small>
        {rows.length > 1 && x.rating === best && best > 0 ? <em className="tag">Top rated</em> : null}</span>
    ) : <span className="muted">No reviews yet</span>)],
    ['Duration', (x) => x.duration || <span className="muted">—</span>],
    ['Where', (x) => x.area || 'Goa'],
    ['Type', (x) => (x.categories && x.categories.length ? x.categories.join(' · ') : <span className="muted">—</span>)],
    ['Runs on your dates', runs],
    ['Free cancellation', (x) => yes(x.free_cancel)],
    ['Private tour', (x) => yes(x.private)],
    ['Instant confirmation', (x) => yes(x.instant)],
  ];

  return (
    <div className="wgxcmp-shade" onClick={onClose} role="presentation">
      <div className="wgxcmp" role="dialog" aria-modal="true" aria-label="Compare tours" onClick={(e) => e.stopPropagation()}>
        <div className="wgxcmp-head">
          <b>Compare {rows.length} tours</b>
          <button type="button" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>
        <div className="wgxcmp-scroll">
          <table style={{ '--n': rows.length }}>
            <thead>
              <tr>
                <th aria-hidden="true" />
                {rows.map((x) => (
                  <th key={x.id}>
                    <div className="wgxcmp-ph">
                      {x.photo ? <img src={x.photo} alt="" loading="lazy" /> : <ImageOff size={18} />}
                      <button type="button" onClick={() => removeTourCompare(x.id)} aria-label={`Remove ${x.name}`}><X size={14} /></button>
                    </div>
                    <span className="wgxcmp-nm">{x.name}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map(([label, cell]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {rows.map((x) => <td key={x.id}>{cell(x)}</td>)}
                </tr>
              ))}
              <tr>
                <th scope="row" aria-hidden="true" />
                {rows.map((x) => (
                  <td key={x.id}><button type="button" className="wgxcmp-go" onClick={() => onOpen(x)}>View details <ChevronRight size={15} /></button></td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
