// frontend/src/utils/displayCurrency.js
// The currency the customer picked in the top bar (INR, USD, EUR …).
// Display only: every price is still stored, booked and paid in INR.
import { useSyncExternalStore } from 'react';
import { convertFromINR, getExchangeRates } from '../services/currencyService';
import { CURRENCY_METADATA } from './countryCurrencyData';

const KEY = 'wow_display_currency';
const subs = new Set();

const valid = (c) => (c && CURRENCY_METADATA[c] ? c : 'INR');
let current = (() => {
  try { return valid(localStorage.getItem(KEY)); } catch (e) { return 'INR'; }
})();

const emit = () => subs.forEach((f) => f());

export const DISPLAY_CURRENCIES = Object.values(CURRENCY_METADATA);
export const getDisplayCurrency = () => current;

export function setDisplayCurrency(code) {
  const c = valid(code);
  if (c === current) return;
  current = c;
  try { localStorage.setItem(KEY, c); } catch (e) { /* private mode */ }
  emit();
  if (c !== 'INR') getExchangeRates().then(emit).catch(() => {});
}

const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };

/** Re-renders the component when the customer changes currency; returns the code. */
export const useDisplayCurrency = () => useSyncExternalStore(subscribe, getDisplayCurrency, () => 'INR');

const rupees = (n) => '₹' + Math.round(n).toLocaleString('en-IN');

/**
 * Show an INR amount in the picked currency: "₹3,866" or "≈ $45.20".
 * approx:false drops the "≈ " (for tight spots like map pins).
 */
export function showInr(amount, { approx = true } = {}) {
  const n = Number(amount);
  if (!isFinite(n)) return '—';
  if (n < 0) return '-' + showInr(-n, { approx });
  if (current === 'INR') return rupees(n);
  const text = convertFromINR(n, current).formattedConverted;
  return approx ? `≈ ${text}` : text;
}

/** Always INR (amount to pay, admin screens). */
export const showRupees = (amount) => {
  const n = Number(amount);
  return isFinite(n) ? (n < 0 ? '-' : '') + rupees(Math.abs(n)) : '—';
};

/** "₹3,866" or "₹3,866 (≈ $45.20)": for totals the customer actually pays. */
export function showPay(amount) {
  const inr = showRupees(amount);
  return current === 'INR' ? inr : `${inr} (${showInr(amount)})`;
}

// A foreign currency saved from last visit: load fresh rates, then redraw.
if (current !== 'INR') getExchangeRates().then(emit).catch(() => {});
