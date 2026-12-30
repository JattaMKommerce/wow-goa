// Most wallet money one booking may use — the same rule the server checks (wgWalletMaxUse in backend/api.php):
// normal cashback up to 10% of the booking + WOW GOA Member credit up to its per-booking cap.
// `w` is the answer of api.fetchCustomerWallet (older answers without the split count as normal cashback).
export function walletMaxUse(w, total) {
  const t = Math.max(0, Number(total) || 0);
  const normalBal = Number(w?.normal_balance ?? w?.available_balance ?? 0) || 0;
  const normal = Math.min(normalBal, Math.round(t * 0.10));
  const mc = w?.member_credit || {};
  const member = Math.floor(Math.min(Number(mc.available) || 0, Number(mc.per_booking_cap) || 0, Math.max(0, t - normal)) * 100) / 100;
  return { normal, member, max: Math.round((normal + member) * 100) / 100 };
}
