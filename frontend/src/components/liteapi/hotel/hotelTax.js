import { showInr } from '../../../utils/displayCurrency';
// Taxes Nuitee says are NOT in our price (mostly GST): the guest pays them at the hotel.
// tax = amount for the whole stay (all rooms), total = our price for the whole stay.
// Hotel GST in India is at most 18%. Nuitee's amount is often far above that (seen 20-70%), so an
// amount over 18% of the price is not shown: only the words. Shown amounts are marked approximate.
const TRUST_SHARE = 0.18;

const inr = (n) => showInr(n);

/** "+ ₹1,240 taxes paid at hotel" (per night or for the stay), or '' when there is none. */
export function taxAtHotelText(tax, total, divisor = 1, suffix = '') {
  const t = Number(tax) || 0;
  if (t <= 0) return '';
  if (!(Number(total) > 0) || t > Number(total) * TRUST_SHARE) return '+ taxes paid at hotel';
  return `+ approx. ${inr(t / Math.max(1, divisor))}${suffix} taxes paid at hotel`;
}

export function taxAtHotelAmount(tax, total) {
  const t = Number(tax) || 0;
  if (t <= 0 || !(Number(total) > 0) || t > Number(total) * TRUST_SHARE) return 0;
  return Math.round(t);
}
