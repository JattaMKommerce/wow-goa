import React from 'react';
import { Check } from 'lucide-react';

/**
 * The steps of each Fixed Departure kind, so the visitor knows what to choose first and what comes next.
 * Shown as a list on each kind's card (the chooser) and as a step bar on the kind's own pages.
 */
export const FDX_STEPS = {
  'no-flight': [
    { t: 'Pick a package', s: 'Fixed dates and nights' },
    { t: 'Choose your hotel', s: '3★, 4★ or 5★' },
    { t: 'Add extras', s: 'Sightseeing or self drive (optional)' },
    { t: 'Add travellers', s: 'Adults, children, babies' },
    { t: 'See total & book', s: 'One clear price' },
  ],
  'with-flight': [
    { t: 'Pick a package', s: 'From your city, on fixed dates' },
    { t: 'Check your flights', s: 'Going & return, free airport pickup' },
    { t: 'Choose your hotel', s: '3★, 4★ or 5★' },
    { t: 'Add extras', s: 'Sightseeing or self drive (optional)' },
    { t: 'Travellers, total & book', s: 'One clear price' },
  ],
  'choose-own': [
    { t: 'Choose your city', s: 'Where you fly from' },
    { t: 'Pick nights & date', s: 'On the live fare calendar' },
    { t: 'Choose your hotel', s: 'Star level, then any hotel' },
    { t: 'Add extras', s: 'Sightseeing or self drive (optional)' },
    { t: 'Travellers, total & book', s: 'One clear price' },
  ],
};

/** The numbered list on a kind's card (spans only: the card itself is a button). */
export function FdxStepList({ slug }) {
  return (
    <span className="wfx-steplist">
      <span className="hd">How it works</span>
      {(FDX_STEPS[slug] || []).map((x, i) => (
        <span className="it" key={x.t}><span className="n">{i + 1}</span><span className="tx"><b>{x.t}</b><small>{x.s}</small></span></span>
      ))}
    </span>
  );
}

/** The step bar at the top of a kind's page: done steps ticked, the current one lit. */
export function FdxStepBar({ slug, active = 0 }) {
  const steps = FDX_STEPS[slug] || [];
  if (!steps.length) return null;
  return (
    <div className="wfx-stepbar" aria-label={`Step ${active + 1} of ${steps.length}: ${steps[active] ? steps[active].t : ''}`}>
      {steps.map((x, i) => {
        const cls = i < active ? 'done' : i === active ? 'on' : '';
        return (
          <div key={x.t} className={'st ' + cls} aria-current={i === active ? 'step' : undefined}>
            <span className="n">{i < active ? <Check size={13} strokeWidth={3} /> : i + 1}</span>
            <span className="tx"><b>{x.t}</b><small>{x.s}</small></span>
          </div>
        );
      })}
    </div>
  );
}
