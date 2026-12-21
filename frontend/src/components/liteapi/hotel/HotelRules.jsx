import React, { useState } from 'react';
import { Baby, ChevronDown, ChevronUp, Clock, PawPrint } from 'lucide-react';

/**
 * Hotel page "Property Rules": check-in / check-out tiles, the hotel's "must read" points, chips for
 * Children / Pets / Payment & Deposit / Wi-Fi & Parking (Nuitee policyAttributes), and every written
 * policy behind "Read all property rules".
 */
export default function HotelRules({ hotel: d }) {
  const groups = d.rule_groups || [];
  const [open, setOpen] = useState(groups[0] ? groups[0].key : '');
  const hasFull = (d.policies || []).length > 0 || (d.checkin_instructions || []).length > 0 || !!d.special_instructions || !!d.important_info;
  const [full, setFull] = useState(!groups.length);
  const g = groups.find((x) => x.key === open);

  return (
    <>
      <div className="wghd-rules-top">
        {d.checkin_time && <div><Clock size={16} /><span>Check-in</span><b>{d.checkin_time}{d.checkin_end ? ` – ${d.checkin_end}` : ''}</b></div>}
        {d.checkout_time && <div><Clock size={16} /><span>Check-out</span><b>by {d.checkout_time}</b></div>}
        {d.child_allowed !== null && d.child_allowed !== undefined && <div><Baby size={16} /><span>Children</span><b>{d.child_allowed ? 'Allowed' : 'Not allowed'}</b></div>}
        {d.pets_allowed !== null && d.pets_allowed !== undefined && <div><PawPrint size={16} /><span>Pets</span><b>{d.pets_allowed ? 'Allowed' : 'Not allowed'}</b></div>}
      </div>

      {groups.length > 0 && (
        <div className="wghd-rulex">
          <div className="wghd-rulex-chips" role="tablist" aria-label="Rule topics">
            {groups.map((x) => (
              <button key={x.key} type="button" role="tab" aria-selected={open === x.key} className={open === x.key ? 'on' : ''} onClick={() => setOpen(x.key)}>
                {x.label}
              </button>
            ))}
          </div>
          {g && <ul className="wghd-rulex-list" role="tabpanel" aria-label={g.label}>{g.items.map((t) => <li key={t}>{t}</li>)}</ul>}
        </div>
      )}

      {hasFull && groups.length > 0 && (
        <button type="button" className="wghd-link mb-2" onClick={() => setFull((v) => !v)} aria-expanded={full}>
          {full ? 'Hide full property rules' : 'Read all property rules'} {full ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
      )}

      {full && (
        <>
          {(d.policies || []).length > 0 && (
            <ul className="wghd-info">{d.policies.map((p, i) => <li key={i}>{p.name ? <b>{p.name}: </b> : null}{p.description}</li>)}</ul>
          )}
          {(d.checkin_instructions || []).length > 0 && (
            <>
              <h3>Check-in instructions</h3>
              <ul className="wghd-info">{d.checkin_instructions.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </>
          )}
          {d.special_instructions && <><h3>Special instructions</h3><p className="wghd-pre">{d.special_instructions}</p></>}
          {d.important_info && <><h3>Important information</h3><p className="wghd-pre">{d.important_info}</p></>}
        </>
      )}
      {!d.checkin_time && !groups.length && !hasFull && <p className="text-muted small">The hotel has not shared its rules. Please ask WOW GOA before booking.</p>}
    </>
  );
}
