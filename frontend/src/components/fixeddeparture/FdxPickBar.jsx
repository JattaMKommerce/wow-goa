import React from 'react';
import { ArrowLeft, Car, CheckCircle2, Compass } from 'lucide-react';
import { clearFdxPick, finishFdxPick } from './fdxPick';
import { niceDate } from './fdUi';
import './fixedDeparture.css';

/**
 * Banner on the Sightseeing or Self Drive page while a customer picks an add-on for a Fixed Departure package.
 * add = the tour / vehicle open on its own page, already shaped by sightItem / driveItem (then an "Add" button shows).
 */
export default function FdxPickBar({ pick, add = null, onCancel }) {
  if (!pick) return null;
  const sight = pick.kind === 'sight';
  const Icon = sight ? Compass : Car;
  const when = pick.checkin ? ` · ${niceDate(pick.checkin)}${pick.checkout && pick.checkout !== pick.checkin ? ` – ${niceDate(pick.checkout)}` : ''}` : '';
  return (
    <div className="wfd wfd-pickbar wfx-pickbar">
      <div className="ic"><Icon size={18} /></div>
      <div className="tx">
        <b>{sight ? 'Choosing sightseeing & activities' : 'Choosing a self drive vehicle'} for your Fixed Departure</b>
        <span>{pick.title}{when} · {sight ? 'press “Add to my package” on a tour' : add ? `${add.name} · expected ${'\u20B9'}${add.price.toLocaleString('en-IN')} / day` : 'tap a car or bike to choose it'}</span>
      </div>
      {add && (
        <button type="button" className="wfd-btn go" onClick={() => finishFdxPick(add)}><CheckCircle2 size={15} />Add {sight ? 'this tour' : add.name} to my package</button>
      )}
      <button type="button" className="wfd-btn" onClick={() => finishFdxPick(null)}><ArrowLeft size={14} />Back to my package</button>
      <button type="button" className="wfd-link" onClick={() => { clearFdxPick(); if (onCancel) onCancel(); }}>Just browse</button>
    </div>
  );
}
