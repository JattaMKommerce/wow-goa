// Loads Razorpay Checkout once. The key id comes from our server's order reply; no secret is ever in the browser.
let loading = null;

export function loadRazorpay() {
  if (typeof window !== 'undefined' && window.Razorpay) return Promise.resolve(true);
  if (loading) return loading;
  loading = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.async = true;
    s.onload = () => resolve(Boolean(window.Razorpay));
    s.onerror = () => { loading = null; resolve(false); };
    document.body.appendChild(s);
  });
  return loading;
}

/**
 * Opens Razorpay Checkout for a server-made order.
 * Resolves { ok: true, response } after payment, or { ok: false, reason } when the customer closes it or it fails.
 */
export async function payWithRazorpay(rzp) {
  const ok = await loadRazorpay();
  if (!ok) return { ok: false, reason: 'Could not load the payment window. Check your internet connection and try again.' };
  return new Promise((resolve) => {
    let done = false;
    let lastFailure = '';
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const checkout = new window.Razorpay({
      key: rzp.key,
      order_id: rzp.order_id,
      amount: rzp.amount,
      currency: rzp.currency,
      name: rzp.name,
      description: rzp.description,
      prefill: rzp.prefill,
      theme: { color: '#0B1E3F' },
      handler: (response) => finish({ ok: true, response }),
      modal: { ondismiss: () => finish({ ok: false, reason: lastFailure || 'Payment window closed. No money was taken.', dismissed: true }) },
    });
    // A failed try keeps the window open so the customer can try again; we only remember why it failed.
    checkout.on('payment.failed', (r) => { lastFailure = `${(r && r.error && r.error.description) || 'The payment failed'}. No money was taken.`; });
    checkout.open();
  });
}
