import React from 'react';

/**
 * Slider with two handles (from – to), e.g. departure 06:00 – 14:00 or price ₹4,100 – ₹6,000.
 * Two native range inputs on one track, so it works with mouse, touch and keyboard (arrow keys).
 * value = [low, high]; onChange gets the new [low, high].
 */
export default function RangeSlider({ min, max, step = 1, value, onChange, format = (v) => v, ticks = [], label }) {
  const [lo, hi] = value;
  const span = Math.max(1, max - min);
  const pct = (v) => ((v - min) / span) * 100;
  // the handles are 20px wide, so a value sits between 10px and (width - 10px)
  const at = (v) => `calc(10px + (100% - 20px) * ${pct(v) / 100})`;
  const setLo = (v) => onChange([Math.min(Number(v), hi - step), hi]);
  const setHi = (v) => onChange([lo, Math.max(Number(v), lo + step)]);
  return (
    <div className="wgr">
      <div className="wgr-track">
        <div className="wgr-fill" style={{ left: at(lo), width: `calc((100% - 20px) * ${(pct(hi) - pct(lo)) / 100})` }} />
        {ticks.map((t) => <span key={t} className="wgr-tick" style={{ left: at(t) }} />)}
        <input type="range" min={min} max={max} step={step} value={lo} onChange={(e) => setLo(e.target.value)}
          aria-label={`${label} from`} aria-valuetext={format(lo)} style={{ zIndex: lo > max - (max - min) / 10 ? 5 : 3 }} />
        <input type="range" min={min} max={max} step={step} value={hi} onChange={(e) => setHi(e.target.value)}
          aria-label={`${label} to`} aria-valuetext={format(hi)} style={{ zIndex: 4 }} />
      </div>
      {ticks.length > 0 ? (
        <div className="wgr-ticks">
          {ticks.map((t) => <span key={t} style={{ left: at(t) }}>{format(t)}</span>)}
        </div>
      ) : null}
      <div className="wgr-vals"><b>{format(lo)}</b><span>–</span><b>{format(hi)}</b></div>
    </div>
  );
}
