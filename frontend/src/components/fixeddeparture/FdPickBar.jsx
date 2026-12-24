import React from 'react';
import { ArrowLeft, CheckCircle2, Plane, Star } from 'lucide-react';
import { finishFdPick, clearFdPick, fdCanPick } from './fdPick';
import './fixedDeparture.css';

/**
 * Banner on the Hotels page while a customer picks a hotel for a Fixed Departure package.
 * hotel = the hotel open on its own page (then a "Select this hotel" button shows).
 */
export default function FdPickBar({ pick, hotel = null, onCancel }) {
  if (!pick) return null;
  const ok = hotel && fdCanPick(pick, hotel);
  return (
    <div className="wfd wfd-pickbar">
      <div className="ic"><Plane size={18} /></div>
      <div className="tx">
        <b>Choosing a {pick.stars}<Star size={12} fill="currentColor" style={{ margin: '0 2px -1px' }} /> hotel for your Fixed Departure</b>
        <span>{pick.title} · {pick.label} level · {pick.note || 'you pay only the difference from the package hotel'}</span>
      </div>
      {hotel && hotel.stars != null && (ok ? (
        <button type="button" className="wfd-btn go" onClick={() => finishFdPick(hotel.id)}><CheckCircle2 size={15} />Select this hotel for my package</button>
      ) : (
        <span className="wfd-pickno">This is not a {pick.stars}-star hotel, so it cannot be used for {pick.label}.</span>
      ))}
      <button type="button" className="wfd-btn" onClick={() => finishFdPick('')}><ArrowLeft size={14} />Back to my package</button>
      <button type="button" className="wfd-link" onClick={() => { clearFdPick(); if (onCancel) onCancel(); }}>Just browse hotels</button>
    </div>
  );
}
