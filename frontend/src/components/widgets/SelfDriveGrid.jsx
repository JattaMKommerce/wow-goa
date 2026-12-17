import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Bike, Camera, Car, Crown, Fuel, Gauge, Route, Search, Settings2, Star, Users, X } from 'lucide-react';

/*
 * Full grid of one self-drive category (Two Wheelers / Four Wheelers / Luxury Cars), opened from
 * "View All" or the coloured category box. Switch category, search, filter and sort in place;
 * a card (or its arrow) opens that vehicle's details / booking.
 */
export const GRID_CATEGORIES = {
  two: { label: 'Two Wheelers', short: 'Bikes & Scooters', icon: Bike, color: '#FF6026', soft: '#FFF1EA', grad: 'linear-gradient(135deg, #FF6026 0%, #FF9F1C 100%)', tag: 'Self Drive Bike', title: 'Self Drive Bikes & Scooters in Goa' },
  four: { label: 'Four Wheelers', short: 'Hatchbacks, Sedans & SUVs', icon: Car, color: '#2563EB', soft: '#EAF1FF', grad: 'linear-gradient(135deg, #0284C7 0%, #2563EB 100%)', tag: 'Self Drive Car', title: 'Self Drive Car Rental in Goa' },
  luxury: { label: 'Luxury Cars', short: 'Premium sedans & SUVs', icon: Crown, color: '#7C3AED', soft: '#F3EDFF', grad: 'linear-gradient(135deg, #7C3AED 0%, #C026D3 100%)', tag: 'Luxury Self Drive', title: 'Luxury Self Drive Cars in Goa' },
};

const STYLES = `
  .sdg { padding: 6px 0 30px; }
  .sdg-back { display: inline-flex; align-items: center; gap: 6px; border: 0; background: none; padding: 0; font-weight: 700; font-size: 14px; color: #475569; cursor: pointer; }
  .sdg-back:hover { color: #0B192C; }
  .sdg-title { font-weight: 900; color: #0B192C; letter-spacing: -0.4px; font-size: clamp(1.5rem, 3vw, 2.2rem); margin: 6px 0 4px; }
  .sdg-tabs { display: inline-flex; flex-wrap: wrap; gap: 6px; padding: 6px; background: #F1F5F9; border-radius: 999px; }
  .sdg-tab { display: inline-flex; align-items: center; gap: 7px; height: 40px; padding: 0 16px; border: 0; border-radius: 999px; background: transparent; color: #334155; font-weight: 700; font-size: 14px; cursor: pointer; transition: background 0.25s ease, color 0.25s ease, box-shadow 0.25s ease; }
  .sdg-tab:hover { background: rgba(255,255,255,0.7); }
  .sdg-tab.on { color: #fff; box-shadow: 0 8px 18px -8px rgba(0,0,0,0.45); }
  .sdg-tab .n { font-size: 12px; opacity: 0.8; }
  .sdg-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 18px 0 22px; }
  .sdg-search { position: relative; flex: 1 1 240px; max-width: 340px; }
  .sdg-search input { width: 100%; height: 42px; border-radius: 999px; border: 1px solid #E2E8F0; padding: 0 36px 0 38px; font-size: 14px; outline: none; transition: border-color 0.2s, box-shadow 0.2s; }
  .sdg-search input:focus { border-color: #94A3B8; box-shadow: 0 0 0 4px rgba(148,163,184,0.18); }
  .sdg-search svg.s { position: absolute; left: 13px; top: 50%; transform: translateY(-50%); color: #94A3B8; }
  .sdg-search button { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); border: 0; background: none; color: #94A3B8; padding: 4px; cursor: pointer; }
  .sdg-chip { height: 36px; padding: 0 14px; border-radius: 999px; border: 1px solid #E2E8F0; background: #fff; color: #334155; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.2s ease; white-space: nowrap; }
  .sdg-chip:hover { border-color: #94A3B8; }
  .sdg-chip.on { color: #fff; border-color: transparent; }
  .sdg-sort { height: 38px; border-radius: 999px; border: 1px solid #E2E8F0; padding: 0 14px; font-size: 13px; font-weight: 600; color: #334155; background: #fff; margin-left: auto; cursor: pointer; }
  .sdg-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 26px; }
  .sdg-card { position: relative; display: flex; flex-direction: column; background: #fff; border: 1px solid #EEF0F4; border-radius: 26px; padding: 14px; cursor: pointer; text-align: left; transition: transform 0.3s cubic-bezier(0.2,0.8,0.2,1), box-shadow 0.3s ease, border-color 0.3s ease; animation: sdgIn 0.5s cubic-bezier(0.2,0.8,0.2,1) both; }
  .sdg-card:hover { transform: translateY(-6px); box-shadow: 0 26px 50px -22px rgba(11,25,44,0.35); border-color: transparent; }
  .sdg-card:focus-visible { outline: 3px solid #FFB800; outline-offset: 3px; }
  @keyframes sdgIn { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: none; } }
  .sdg-img { position: relative; height: 230px; border-radius: 18px; overflow: hidden; background: linear-gradient(180deg, #F8FAFC 0%, #EEF2F7 100%); }
  .sdg-img img { width: 100%; height: 100%; object-fit: cover; transition: transform 0.6s cubic-bezier(0.2,0.8,0.2,1); }
  .sdg-card:hover .sdg-img img { transform: scale(1.07); }
  .sdg-noimg { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; color: #94A3B8; font-size: 13px; }
  .sdg-soon { position: absolute; top: 12px; left: 12px; height: 28px; padding: 0 12px; border-radius: 999px; display: inline-flex; align-items: center; background: #FFB800; color: #0B192C; font-size: 11.5px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase; box-shadow: 0 4px 12px rgba(0,0,0,0.15); }
  .sdg-rate { position: absolute; top: 12px; right: 12px; display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 10px; border-radius: 999px; background: rgba(255,255,255,0.92); backdrop-filter: blur(6px); font-size: 12px; font-weight: 800; color: #0B192C; box-shadow: 0 4px 12px rgba(0,0,0,0.12); }
  .sdg-quick { position: absolute; left: 12px; right: 12px; bottom: 12px; display: flex; justify-content: center; opacity: 0; transform: translateY(10px); transition: all 0.3s ease; }
  .sdg-card:hover .sdg-quick { opacity: 1; transform: none; }
  .sdg-quick span { height: 34px; padding: 0 16px; border-radius: 999px; display: inline-flex; align-items: center; background: rgba(11,25,44,0.82); color: #fff; font-size: 12.5px; font-weight: 700; backdrop-filter: blur(6px); }
  .sdg-body { padding: 16px 6px 4px; display: flex; flex-direction: column; flex: 1; }
  .sdg-tag { align-self: flex-start; height: 30px; padding: 0 14px; border-radius: 999px; display: inline-flex; align-items: center; font-size: 12.5px; font-weight: 700; margin-bottom: 10px; }
  .sdg-name { font-size: 1.3rem; font-weight: 800; color: #0B192C; line-height: 1.25; margin: 0 0 12px; }
  .sdg-spec { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 7px 0; font-size: 14px; color: #64748B; }
  .sdg-spec span { display: inline-flex; align-items: center; gap: 9px; }
  .sdg-spec b { font-weight: 600; color: #334155; text-align: right; }
  .sdg-foot { margin-top: auto; padding-top: 14px; border-top: 1px solid #EEF0F4; display: flex; justify-content: space-between; align-items: center; }
  .sdg-price b { font-size: 1.75rem; font-weight: 900; color: #0B192C; letter-spacing: -0.5px; }
  .sdg-price span { font-size: 14px; color: #64748B; font-weight: 600; }
  .sdg-go { width: 50px; height: 50px; border-radius: 50%; border: 0; color: #fff; display: inline-flex; align-items: center; justify-content: center; transition: transform 0.35s cubic-bezier(0.2,0.8,0.2,1), filter 0.2s; flex-shrink: 0; }
  .sdg-card:hover .sdg-go { transform: rotate(45deg) scale(1.06); }
  .sdg-empty { text-align: center; padding: 60px 20px; background: #F8FAFC; border-radius: 24px; }
  @media (max-width: 1199px) { .sdg-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 767px) {
    .sdg-grid { grid-template-columns: 1fr; gap: 18px; }
    .sdg-sort { margin-left: 0; }
    .sdg-tab { height: 36px; padding: 0 12px; font-size: 13px; }
  }
  @media (prefers-reduced-motion: reduce) { .sdg-card, .sdg-card:hover, .sdg-img img, .sdg-go { animation: none; transition: none; transform: none !important; } }
`;

const lc = (x) => String(x || '').toLowerCase();
const gearOf = (v) => (/auto|amt|cvt|dct/.test(lc(v.transmission)) ? 'Automatic' : v.transmission ? 'Manual' : '');
const fuelOf = (v) => {
  const f = lc(v.fuel || v.fuel_type);
  if (!f) return '';
  if (/electric|ev\b/.test(f)) return 'Electric';
  if (/diesel/.test(f)) return 'Diesel';
  if (/cng/.test(f)) return 'CNG';
  return 'Petrol';
};
const seatsOf = (v) => {
  const m = String(v.seating || v.seats || '').match(/\d+/);
  return m ? Number(m[0]) : 0;
};

function specRows(v, cat) {
  const rows = [];
  const gear = v.transmission ? String(v.transmission) : '';
  if (cat === 'two') {
    if (v.engine || v.cc) rows.push({ icon: Gauge, label: 'Engine', value: String(v.engine || `${v.cc}cc`) });
    if (gear) rows.push({ icon: Settings2, label: 'Gear Type', value: gear });
  } else {
    if (gear) rows.push({ icon: Settings2, label: 'Gear Type', value: gear });
    if (v.seating || v.seats) rows.push({ icon: Users, label: 'Seats', value: String(v.seating || `${v.seats} Seater`) });
  }
  if (v.fuel || v.fuel_type) rows.push({ icon: Fuel, label: 'Fuel', value: String(v.fuel || v.fuel_type) });
  if (v.km_limit) rows.push({ icon: Route, label: 'Km Limit', value: /\d/.test(String(v.km_limit)) && !/km/i.test(String(v.km_limit)) ? `${v.km_limit} km/day` : String(v.km_limit) });
  return rows.slice(0, 3);
}

export default function SelfDriveGrid({ category = 'four', lists = {}, onChangeCategory, onBack, onOpen, launching = false }) {
  const cat = GRID_CATEGORIES[category] ? category : 'four';
  const meta = GRID_CATEGORIES[cat];
  const [q, setQ] = useState('');
  const [gear, setGear] = useState('all');
  const [fuel, setFuel] = useState('all');
  const [seats, setSeats] = useState('all');
  const [sort, setSort] = useState('popular');

  // a new category starts with clean filters
  useEffect(() => { setQ(''); setGear('all'); setFuel('all'); setSeats('all'); }, [cat]);

  const all = lists[cat] || [];
  const fuels = useMemo(() => [...new Set(all.map(fuelOf).filter(Boolean))], [all]);
  const gears = useMemo(() => [...new Set(all.map(gearOf).filter(Boolean))], [all]);
  const seatOpts = useMemo(() => [...new Set(all.map(seatsOf).filter((n) => n > 0))].sort((a, b) => a - b), [all]);

  const shown = useMemo(() => {
    const term = lc(q).trim();
    const out = all.filter((v) => {
      if (term && !lc(`${v.name} ${v.category} ${v.brand || ''}`).includes(term)) return false;
      if (gear !== 'all' && gearOf(v) !== gear) return false;
      if (fuel !== 'all' && fuelOf(v) !== fuel) return false;
      if (seats !== 'all' && seatsOf(v) !== Number(seats)) return false;
      return true;
    });
    const price = (v) => Number(v.price) || 0;
    if (sort === 'price') out.sort((a, b) => price(a) - price(b));
    else if (sort === 'price_desc') out.sort((a, b) => price(b) - price(a));
    else if (sort === 'rating') out.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
    else out.sort((a, b) => (b.image ? 1 : 0) - (a.image ? 1 : 0)); // vehicles with a photo first
    return out;
  }, [all, q, gear, fuel, seats, sort]);

  const chip = (on, label, onClick) => (
    <button key={label} type="button" className={`sdg-chip${on ? ' on' : ''}`} style={on ? { background: meta.color } : undefined} onClick={onClick}>{label}</button>
  );
  const Icon = meta.icon;

  return (
    <div className="sdg" data-testid="selfdrive-grid">
      <style>{STYLES}</style>

      <button type="button" className="sdg-back" onClick={onBack}><ArrowLeft size={16} /> Back to Self Drive</button>
      <div className="d-flex flex-column flex-lg-row justify-content-between align-items-lg-end gap-3 mb-1">
        <div>
          <h2 className="sdg-title">{meta.title}</h2>
          <div className="text-muted">{meta.short} · Airport &amp; hotel delivery · {all.length} vehicles</div>
        </div>
        <div className="sdg-tabs" role="tablist">
          {Object.entries(GRID_CATEGORIES).map(([k, c]) => {
            const TabIcon = c.icon;
            const on = k === cat;
            return (
              <button key={k} type="button" role="tab" aria-selected={on} className={`sdg-tab${on ? ' on' : ''}`} style={on ? { background: c.grad } : undefined} onClick={() => onChangeCategory?.(k)}>
                <TabIcon size={15} /> {c.label} <span className="n">({(lists[k] || []).length})</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="sdg-bar">
        <div className="sdg-search">
          <Search size={16} className="s" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${meta.label.toLowerCase()}…`} aria-label="Search vehicles" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search"><X size={15} /></button>}
        </div>
        {gears.length > 1 && [chip(gear === 'all', 'Any gear', () => setGear('all')), ...gears.map((g) => chip(gear === g, g, () => setGear(gear === g ? 'all' : g)))]}
        {fuels.length > 1 && fuels.map((f) => chip(fuel === f, f, () => setFuel(fuel === f ? 'all' : f)))}
        {cat !== 'two' && seatOpts.length > 1 && seatOpts.map((n) => chip(String(seats) === String(n), `${n} Seats`, () => setSeats(String(seats) === String(n) ? 'all' : String(n))))}
        <select className="sdg-sort" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort vehicles">
          <option value="popular">Popular</option>
          <option value="price">Price: low to high</option>
          <option value="price_desc">Price: high to low</option>
          <option value="rating">Best rated</option>
        </select>
      </div>

      {shown.length === 0 ? (
        <div className="sdg-empty">
          <Icon size={34} color={meta.color} />
          <h5 className="fw-bold mt-3 mb-1">No vehicles match</h5>
          <p className="text-muted small mb-3">Try another search or remove a filter.</p>
          <button type="button" className="btn btn-dark btn-sm rounded-pill px-3" onClick={() => { setQ(''); setGear('all'); setFuel('all'); setSeats('all'); }}>Clear filters</button>
        </div>
      ) : (
        <div className="sdg-grid" key={cat}>
          {shown.map((v, i) => {
            const price = Math.round(Number(v.price) || 0);
            return (
              <div
                key={`${v.id || v.name}-${i}`}
                className="sdg-card"
                role="button"
                tabIndex={0}
                style={{ animationDelay: `${Math.min(i, 9) * 60}ms` }}
                onClick={() => onOpen?.(v)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen?.(v); } }}
                aria-label={`${v.name}, ₹${price} per day`}
              >
                <div className="sdg-img">
                  {v.image ? (
                    <img src={v.image} alt={v.name} loading="lazy" draggable={false} />
                  ) : (
                    <div className="sdg-noimg"><Camera size={26} /> Photo coming soon</div>
                  )}
                  {Number(v.rating) > 0 && (
                    <span className="sdg-rate"><Star size={12} fill="#FFB800" color="#FFB800" /> {Number(v.rating).toFixed(1)}</span>
                  )}
                  <div className="sdg-quick"><span>{launching ? 'Launching soon · Notify me' : 'View details & book'}</span></div>
                  {launching && <span className="sdg-soon">Launching Soon</span>}
                </div>
                <div className="sdg-body">
                  <span className="sdg-tag" style={{ background: meta.soft, color: meta.color }}>{v.category || meta.tag}</span>
                  <h3 className="sdg-name">{v.name}</h3>
                  {specRows(v, cat).map(({ icon: SIcon, label, value }) => (
                    <div key={label} className="sdg-spec">
                      <span><SIcon size={17} color={meta.color} /> {label}</span>
                      <b>{value}</b>
                    </div>
                  ))}
                  <div className="sdg-foot">
                    <div className="sdg-price">{launching && <small className="d-block text-muted fw-semibold" style={{ fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase' }}>Expected from</small>}<b>₹{price.toLocaleString('en-IN')}</b><span>/day</span></div>
                    <span className="sdg-go" style={{ background: meta.grad }} aria-hidden="true"><ArrowUpRight size={22} /></span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
