import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Sparkles, ThumbsDown, ThumbsUp } from 'lucide-react';
import * as api from '../../../services/api';

// Nuitee traveller types -> tab names. Review sources spell them many ways
// ("couple", "couples", "youngcouple", "family_with_children", "familywithyoungchildren", "friendsgetaway",
// "extended_group", "solotraveller", "reviewcategorybusinesstravellers"…), so we match by word.
const typeOf = (t) => {
  const s = String(t || '').toLowerCase();
  if (s.includes('business')) return 'Business';
  if (s.includes('solo') || s === 'self') return 'Solo';
  if (s.includes('famil')) return 'Family';
  if (s.includes('couple') || s.includes('partner')) return 'Couple';
  if (s.includes('group') || s.includes('friend')) return 'Group';
  return 'Other';
};
const TAB_ORDER = ['Couple', 'Family', 'Solo', 'Group', 'Business', 'Other'];
const BANDS = [['Excellent', 9], ['Very Good', 7], ['Average', 5], ['Poor', 3], ['Bad', 0]];
export const rateWord = (r) => (r >= 9 ? 'Exceptional' : r >= 8 ? 'Excellent' : r >= 7 ? 'Very Good' : r >= 6 ? 'Good' : 'Rated');
const PAGE = 6;
const niceDay = (s) => {
  if (!s) return '';
  const d = new Date(`${s}T00:00:00`);
  return isNaN(d) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

/**
 * Guest reviews of one hotel (Nuitee): overall score, score by topic, Nuitee's AI summary,
 * and the latest real reviews with traveller-type tabs. Nothing here is made up.
 */
export default function HotelReviews({ hotel }) {
  const [state, setState] = useState({ loading: true, error: '', list: [], total: 0 });
  const [tab, setTab] = useState('Everyone');
  const [sort, setSort] = useState('recent');
  const [textOnly, setTextOnly] = useState(true);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    let off = false;
    api.liteapiHotelReviews(hotel.id).then((res) => {
      if (off) return;
      if (!res || !res.success) setState({ loading: false, error: (res && res.error) || 'Could not load reviews.', list: [], total: 0 });
      else setState({ loading: false, error: '', list: res.reviews || [], total: res.total || 0 });
    });
    return () => { off = true; };
  }, [hotel.id]);

  useEffect(() => { setShown(PAGE); }, [tab, sort, textOnly]);

  const list = state.list;
  const tabs = useMemo(() => {
    const c = {};
    list.forEach((r) => { const t = typeOf(r.type); c[t] = (c[t] || 0) + 1; });
    return TAB_ORDER.filter((t) => c[t]).map((t) => [t, c[t]]);
  }, [list]);
  const bands = useMemo(() => BANDS.map(([label, min], i) => {
    const max = i === 0 ? 11 : BANDS[i - 1][1];
    const n = list.filter((r) => r.score >= min && r.score < max).length;
    return { label, n, pct: list.length ? Math.round((n / list.length) * 100) : 0 };
  }), [list]);
  const latest10 = useMemo(() => [...list].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 10), [list]);
  const view = useMemo(() => {
    const out = list.filter((r) => (tab === 'Everyone' || typeOf(r.type) === tab)
      && (!textOnly || (r.headline || r.pros || r.cons)));
    out.sort((a, b) => (sort === 'high' ? b.score - a.score : sort === 'low' ? a.score - b.score : (b.date || '').localeCompare(a.date || '')));
    return out;
  }, [list, tab, sort, textOnly]);

  const rating = Number(hotel.rating) || 0;
  const cats = hotel.categories || [];

  return (
    <div className="wghd-rev">
      <div className="wghd-rev-side">
        {rating > 0 && (
          <div className="wghd-rev-score">
            <span>{rating.toFixed(1)}</span>
            <div><b>{rateWord(rating)}</b><small>{Number(hotel.review_count || state.total || 0).toLocaleString('en-IN')} ratings</small></div>
          </div>
        )}
        {list.length > 0 && (
          <>
            <div className="wghd-rev-bands">
              {bands.map((b) => (
                <div key={b.label}><span>{b.label}</span><i><em style={{ width: `${b.pct}%` }} /></i><small>{b.pct}%</small></div>
              ))}
              <p>From the latest {list.length.toLocaleString('en-IN')} reviews</p>
            </div>
            <h6>Last {latest10.length} guest ratings <small>(latest first)</small></h6>
            <div className="wghd-rev-last">{latest10.map((r, i) => <span key={i} title={niceDay(r.date)}>{Math.round(r.score)}</span>)}</div>
          </>
        )}
        {cats.length > 0 && (
          <>
            <h6>Rating by topic</h6>
            <ul className="wghd-rev-cats">
              {cats.map((c) => (
                <li key={c.name} title={c.description || ''}>
                  <span>{c.name}</span><i><em style={{ width: `${Math.min(100, c.rating * 10)}%` }} /></i><b>{Number(c.rating).toFixed(1)}</b>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="wghd-rev-main">
        {(hotel.pros?.length > 0 || hotel.cons?.length > 0) && (
          <div className="wghd-rev-ai">
            <div className="wghd-rev-ai-h"><Sparkles size={16} /> <b>Review summary</b> <small>by Nuitee, from guest reviews</small></div>
            <div className="wghd-rev-ai-cols">
              {hotel.pros?.length > 0 && <ul className="pro">{hotel.pros.map((x) => <li key={x}><ThumbsUp size={13} /> {x}</li>)}</ul>}
              {hotel.cons?.length > 0 && <ul className="con">{hotel.cons.map((x) => <li key={x}><ThumbsDown size={13} /> {x}</li>)}</ul>}
            </div>
          </div>
        )}

        {state.loading && <div className="text-muted small py-3"><Loader2 size={16} className="la-spin" /> Loading guest reviews…</div>}
        {!state.loading && state.error && <div className="alert alert-light border small">{state.error}</div>}
        {!state.loading && !state.error && list.length === 0 && <div className="alert alert-light border small">No written reviews yet for this stay.</div>}

        {list.length > 0 && (
          <>
            <div className="wghd-rev-tabs" role="tablist" aria-label="Who travelled">
              {[['Everyone', list.length], ...tabs].map(([t, n]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                  {t} <small>({n})</small>
                </button>
              ))}
            </div>
            <div className="wghd-rev-tools">
              <label className="small">Sort
                <select className="form-select form-select-sm d-inline-block w-auto ms-2" value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="recent">Most recent</option>
                  <option value="high">Highest rating</option>
                  <option value="low">Lowest rating</option>
                </select>
              </label>
              <label className="small d-flex align-items-center gap-2">
                <input type="checkbox" className="form-check-input m-0" checked={textOnly} onChange={(e) => setTextOnly(e.target.checked)} /> Only reviews with comments
              </label>
            </div>
            {view.length === 0 && <div className="small text-muted py-2">No reviews here. Try another tab.</div>}
            <div className="wghd-rev-list">
              {view.slice(0, shown).map((r, i) => (
                <article key={`${r.date}-${r.name}-${i}`} className="wghd-rev-item">
                  <div className="wghd-rev-item-h">
                    <span className="sc">{Number(r.score).toFixed(1)}</span>
                    <div>
                      <b>{r.headline || `${rateWord(r.score)} stay`}</b>
                      <small>{[r.name, typeOf(r.type) !== 'Other' ? typeOf(r.type) : '', r.country, niceDay(r.date)].filter(Boolean).join(' · ')}</small>
                    </div>
                  </div>
                  {r.pros && <p className="pro"><ThumbsUp size={13} /> {r.pros}</p>}
                  {r.cons && <p className="con"><ThumbsDown size={13} /> {r.cons}</p>}
                </article>
              ))}
            </div>
            {view.length > shown && (
              <button type="button" className="btn btn-outline-dark btn-sm rounded-pill px-4 mt-2" onClick={() => setShown((n) => n + PAGE)}>
                Show more reviews ({view.length - shown} more)
              </button>
            )}
            {state.total > list.length && (
              <p className="small text-muted mt-2 mb-0">Showing the latest {list.length.toLocaleString('en-IN')} of {state.total.toLocaleString('en-IN')} reviews.</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
