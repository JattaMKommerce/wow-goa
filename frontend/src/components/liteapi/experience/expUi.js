import { showInr } from '../../../utils/displayCurrency';
// Small helpers for the Experiences pages.

export const inr = (n) => showInr(Math.round(Number(n) || 0));

export const WHATSAPP = '917676573476';

export function nice(date) {
  const d = new Date(date + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function niceLong(date) {
  const d = new Date(date + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function time12(hhmm) {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || '');
  if (!m) return hhmm || '';
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

export function minutesText(m) {
  if (!m) return '';
  if (m >= 1440 && m % 1440 === 0) return `${m / 1440} day${m > 1440 ? 's' : ''}`;
  if (m >= 60) return `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
  return `${m} min`;
}

/** The last "Search Activities" from the big search box: { q, category, date, adults, children } or null. */
export function readActSearch() {
  try {
    const a = JSON.parse(sessionStorage.getItem('wg_act_search') || 'null');
    return a && typeof a === 'object' ? a : null;
  } catch { return null; }
}
