import React from 'react';
import { getDisplayCurrency, showInr } from '../../utils/displayCurrency';

// Small shared helpers for the Hotelbeds screens (test page, Hotels page section, booking modal).

// INR prices follow the currency picked in the top bar ("≈ $45.20"); use moneyInr for amounts that must stay in ₹.
export const money = (amount, currency) => {
  if (amount === null || amount === undefined || isNaN(amount)) return '—';
  if (currency === 'INR' && getDisplayCurrency() !== 'INR') return showInr(amount);
  return moneyInr(amount, currency);
};

export const moneyInr = (amount, currency = 'INR') => {
  if (amount === null || amount === undefined || isNaN(amount)) return '—';
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currency || 'EUR',
      maximumFractionDigits: currency === 'INR' ? 0 : 2,
    }).format(amount);
  } catch (e) {
    return `${currency || ''} ${Number(amount).toFixed(2)}`;
  }
};

export const niceDate = (s) => {
  if (!s) return '';
  const d = new Date(s);
  return isNaN(d) ? s : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export const shortDate = (s) => {
  if (!s) return '';
  const d = new Date(`${s}T00:00:00`);
  return isNaN(d) ? s : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

export const nightsBetween = (a, b) => {
  const d1 = new Date(`${a}T00:00:00`); const d2 = new Date(`${b}T00:00:00`);
  const n = Math.round((d2 - d1) / 86400000);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export const starsFrom = (category) => {
  const m = String(category || '').match(/(\d)/);
  return m ? Number(m[1]) : 0;
};

export function CancellationList({ items, currency }) {
  if (!items || items.length === 0) return <div className="text-muted small">No cancellation policy returned.</div>;
  return (
    <ul className="small mb-0 ps-3">
      {items.map((c, i) => (
        <li key={i}>From <strong>{niceDate(c.from)}</strong>: cancellation fee <strong>{money(c.amount, currency)}</strong></li>
      ))}
    </ul>
  );
}
