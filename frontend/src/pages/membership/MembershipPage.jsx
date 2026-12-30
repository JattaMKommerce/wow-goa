import React, { useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Bot, Check, Crown, Loader2, MessagesSquare, Plane, ShieldCheck, Wallet, X } from 'lucide-react';
import * as api from '../../services/api';
import { payWithRazorpay } from '../../components/liteapi/flight/razorpay';
import CustomerSignIn from './CustomerSignIn';
import './membership.css';

/**
 * /membership — WOW GOA Membership plans. Indians pay in ₹ (GST as set per plan), international visitors in $.
 * The price always comes from our server; the membership starts only after the payment is verified there.
 */
const money = (cur, v) => (cur === 'USD' ? '$' : '₹') + Number(v || 0).toLocaleString(cur === 'USD' ? 'en-US' : 'en-IN', { maximumFractionDigits: 2, minimumFractionDigits: Number(v) % 1 ? 2 : 0 });
const niceDay = (s) => { const r = String(s || '').trim().replace(' ', 'T'); const d = new Date(/T\d/.test(r) && !/[zZ]|[+-]\d\d:?\d\d$/.test(r) ? r + 'Z' : r); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }); };
const lengthText = (m) => (m === 12 ? '1 year' : m % 12 === 0 ? `${m / 12} years` : m === 1 ? '1 month' : `${m} months`);

// the customer's own sign-in (customer portal / this page), else whoever is signed in on the website
function savedUser() {
  try {
    const c = JSON.parse(localStorage.getItem('customerUser') || 'null');
    if (c && api.isSignedToken(c.token)) return { ...c, role: c.role || 'customer' };
    return JSON.parse(localStorage.getItem('currentUser') || 'null');
  } catch { return null; }
}

export default function MembershipPage({ currentUser, onOpenLogin, onNavigate }) {
  const [data, setData] = useState(null);
  const [aud, setAud] = useState(() => {
    try { return (localStorage.getItem('wow_customer_currency_code') || 'INR') === 'INR' ? 'IN' : 'INTL'; } catch { return 'IN'; }
  });
  const [buying, setBuying] = useState(null);
  const [done, setDone] = useState(null);
  const [signIn, setSignIn] = useState(null);   // the plan they wanted, while the sign-in box is open
  const [, setTick] = useState(0);
  const custToken = api.getCustomerToken();
  const user = custToken ? savedUser() : (currentUser || savedUser());
  const signedIn = Boolean(custToken || api.getAuthToken());
  const isCustomer = Boolean(custToken) || Boolean(user && ['customer', 'user'].includes(String(user.role || '').toLowerCase()));

  const load = () => api.memberPlans().then(setData);
  useEffect(() => { load(); }, [signedIn, custToken]); // eslint-disable-line react-hooks/exhaustive-deps

  const plans = useMemo(() => (data?.plans || []).filter((p) => p.audience === aud), [data, aud]);
  const me = data?.me?.membership || null;
  const credit = data?.me?.credit || null;      // member credit left in the wallet (₹)
  const free = data?.free_hannah_daily ?? 5;
  const creditPct = data?.credit_percent ?? 50;
  const bookingPct = data?.credit_booking_percent ?? 20;
  const go = (path) => (onNavigate ? onNavigate(path) : (window.location.href = path));

  const startBuy = (plan) => {
    if (!custToken && !isCustomer) { setSignIn(plan); return; }   // customer sign-in (email code), then the plan
    setBuying(plan);
  };

  // /membership?plan=in_1m (a link to one plan): open that plan's pay box straight away
  const [wanted, setWanted] = useState(() => new URLSearchParams(window.location.search).get('plan') || '');
  useEffect(() => {
    const check = () => setWanted(new URLSearchParams(window.location.search).get('plan') || '');
    window.addEventListener('popstate', check);
    return () => window.removeEventListener('popstate', check);
  }, []);
  useEffect(() => {
    if (!wanted || !data?.success) return;
    const plan = (data.plans || []).find((x) => x.id === wanted);
    setWanted('');
    window.history.replaceState({}, '', '/membership');
    if (!plan) return;
    setAud(plan.audience);
    startBuy(plan);
  }, [wanted, data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="wgm">
      <div className="wgm-hero">
        <div className="in">
          <span className="wgm-chip mem" style={{ marginBottom: 10 }}><Crown size={13} />WOW GOA Membership</span>
          <h1>Get more from your Goa trip</h1>
          <p>Get {creditPct}% of your plan back as Member credit for your bookings, ask Jenny, our video assistant, many more questions every day, and join the WOW GOA Community to swap tips with other travellers.</p>
        </div>
      </div>

      <div className="wgm-wrap">
        {done && (
          <div className="wgm-card wgm-status">
            <span className="ic"><Check size={24} /></span>
            <div style={{ flex: 1, minWidth: 220 }}>
              <h3>Welcome to WOW GOA Membership!</h3>
              <div className="wgm-muted">Your {done.plan_name} plan is active until <b>{niceDay(done.ends_at)}</b>. {done.payment_id && !String(done.payment_id).startsWith('LOCALTEST') ? `Payment ID ${done.payment_id}.` : ''}</div>
              {credit?.available > 0 && <div className="wgm-muted" style={{ marginTop: 4 }}><Wallet size={14} style={{ verticalAlign: -2 }} /> <b>{money('INR', credit.available)}</b> Member credit added to your wallet. Use up to {money('INR', credit.per_booking_cap)} on each booking.</div>}
            </div>
            <button type="button" className="wgm-btn go" onClick={() => go('/community')}><MessagesSquare size={15} />Open the Community</button>
          </div>
        )}

        {!done && me && (
          <div className="wgm-card wgm-status">
            <span className="ic">{me.vip ? <Crown size={22} /> : <BadgeCheck size={24} />}</span>
            <div style={{ flex: 1, minWidth: 220 }}>
              <h3>You're a {me.vip ? 'VIP ' : ''}member</h3>
              <div className="wgm-muted">
                {me.plan_name} · valid until <b>{niceDay(data?.me?.paid_until || me.ends_at)}</b> · {me.hannah_daily} questions to Jenny a day.
                {' '}Buying again adds the new time after this.
              </div>
              {credit && (
                <div className="wgm-muted" style={{ marginTop: 4 }}>
                  <Wallet size={14} style={{ verticalAlign: -2 }} /> Member credit left: <b>{money('INR', credit.available)}</b>
                  {credit.available > 0 && <> · use up to {money('INR', credit.per_booking_cap)} on each booking · book with your mobile number ending {credit.phone_last4}</>}
                  {credit.available > 0 && credit.expires_at && <> · until {niceDay(credit.expires_at)}</>}
                </div>
              )}
            </div>
            <button type="button" className="wgm-btn" onClick={() => go('/community')}><MessagesSquare size={15} />Community</button>
          </div>
        )}

        <div className="wgm-compare">
          <div className="it"><span className="ic"><Wallet size={20} /></span><div><b>{creditPct}% back as Member credit</b><small>Pay for a plan and get {creditPct}% of its price in your WOW GOA wallet. Use up to {bookingPct}% of the plan price on each booking, until your plan ends.</small></div></div>
          <div className="it"><span className="ic"><Bot size={20} /></span><div><b>Jenny, more every day</b><small>Everyone gets {free} free question{free === 1 ? '' : 's'} a day. Members get far more: see each plan below.</small></div></div>
          <div className="it"><span className="ic"><MessagesSquare size={20} /></span><div><b>WOW GOA Community</b><small>Everyone can read it. Members can post, reply and like: ask about beaches, bikes, hotels, nightlife and more.</small></div></div>
          <div className="it"><span className="ic"><Plane size={20} /></span><div><b>Booking stays open to all</b><small>Cabs, hotels, flights, tours and packages can be booked by everyone, member or not.</small></div></div>
        </div>

        <div className="wgm-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={aud === 'IN'} className={aud === 'IN' ? 'on' : ''} onClick={() => setAud('IN')}>Indian residents (₹)</button>
          <button type="button" role="tab" aria-selected={aud === 'INTL'} className={aud === 'INTL' ? 'on' : ''} onClick={() => setAud('INTL')}>🌍 International visitors ($)</button>
        </div>

        {!data && <div className="wgm-card"><Loader2 className="wgm-spin" size={18} /> Loading plans…</div>}
        {data && !data.success && <div className="wgm-msg">{data.error || 'Could not load the plans.'}</div>}
        {data?.success && !plans.length && <div className="wgm-card wgm-muted">No plans here right now. Please check the other tab, or contact WOW GOA.</div>}

        <div className="wgm-plans">
          {plans.map((p, i) => {
            const best = !p.vip && plans.length > 1 && p.months === Math.max(...plans.filter((x) => !x.vip).map((x) => x.months));
            const perMonth = p.months > 1 ? p.total / p.months : 0;
            return (
              <div key={p.id} className={'wgm-plan' + (p.vip ? ' vip' : '') + (best ? ' best' : '')}>
                {best && <span className="tag">Best value</span>}
                {p.vip && <span className="tag">VIP</span>}
                <h3>{p.vip && <Crown size={17} style={{ verticalAlign: -2, marginRight: 5 }} />}{p.name}</h3>
                <div className="price">
                  <b>{money(p.currency, p.price)}</b> <span>/ {lengthText(p.months)}</span>
                  <div className="wgm-muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                    {p.gst_percent > 0 ? (p.gst_included ? `Includes ${p.gst_percent}% GST` : `+ ${p.gst_percent}% GST = ${money(p.currency, p.total)} total`) : 'No extra charges'}
                    {perMonth > 0 && ` · about ${money(p.currency, Math.round(perMonth))} a month`}
                  </div>
                </div>
                <ul>
                  {p.credit > 0 && <li><Wallet size={15} /><span><b>{money(p.currency, p.credit)}</b> back as Member credit{p.currency !== 'INR' ? ' (in ₹)' : ''} · use up to {money(p.currency, p.per_booking)} on each booking</span></li>}
                  <li><Check size={15} /><span><b>{p.hannah_daily}</b> questions to Jenny every day</span></li>
                  {(p.perks || []).filter((x) => !/hannah|jenny/i.test(x)).map((x) => <li key={x}><Check size={15} /><span>{x}</span></li>)}
                </ul>
                <button type="button" className={'wgm-btn ' + (p.vip ? 'go' : i === 0 && !best ? 'dark' : 'go')} onClick={() => startBuy(p)}>
                  {me ? 'Add this time' : signedIn && isCustomer ? 'Become a member' : 'Sign in to join'}
                </button>
              </div>
            );
          })}
        </div>

        {data?.payment === 'none' && <div className="wgm-msg info" style={{ marginTop: 14 }}>Online payment is being set up. Please contact WOW GOA to join.</div>}
        {signedIn && user && !isCustomer && <div className="wgm-msg info" style={{ marginTop: 14 }}>You are signed in with a staff or partner account. Tap a plan to sign in as a customer (mobile number + email code).</div>}

        <div className="wgm-faq">
          <details><summary>How does Member credit work?</summary><p>When your payment is confirmed, {creditPct}% of the plan price goes into your WOW GOA wallet (International plans: changed to ₹ at that day's rate). On each booking you can use up to {bookingPct}% of the plan price from it. Example: the ₹999 plan gives ₹{(999 * creditPct / 100).toLocaleString('en-IN')} credit, and each booking can use up to ₹{(999 * bookingPct / 100).toLocaleString('en-IN')}. Book with the same mobile number. Any credit left ends with your plan.</p></details>
          <details><summary>Who should choose the International plans?</summary><p>Visitors who live outside India and pay with an international card. Indian residents choose the ₹ plans.</p></details>
          <details><summary>What happens when my plan ends?</summary><p>You simply go back to the free daily questions, and you can still read the Community. Nothing renews or charges by itself.</p></details>
          <details><summary>I'm already a member. Can I buy again?</summary><p>Yes. The new time is added after your current plan ends, so you never lose days.</p></details>
          <details><summary>Is my phone number shown in the Community?</summary><p>Never. Others only see the name you choose. Phone numbers, emails and links typed into posts are hidden automatically.</p></details>
          <details><summary>Refunds</summary><p>Please contact WOW GOA on +91 76765 73476 or support@wowgoa.in. Our team handles every refund request by hand.</p></details>
        </div>
      </div>

      {signIn && (
        <CustomerSignIn onClose={() => setSignIn(null)}
          onSignedIn={() => { const p = signIn; setSignIn(null); setTick((n) => n + 1); load(); setBuying(p); }} />
      )}
      {buying && (
        <BuyBox plan={buying} user={user} phone={data?.me?.phone || ''} onClose={() => setBuying(null)}
          onDone={(m) => { setBuying(null); setDone(m); load(); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
      )}
    </div>
  );
}

function BuyBox({ plan, user, phone: knownPhone, onClose, onDone }) {
  const [name, setName] = useState(user?.name && user.name !== 'Traveler' ? user.name : '');
  const [phone, setPhone] = useState(knownPhone || String(user?.phone || '').replace(/\D/g, ''));
  const [email, setEmail] = useState(user?.email || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const pay = async () => {
    setError(''); setNote('');
    if (name.trim().length < 2) { setError('Please enter your full name.'); return; }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) { setError('Please enter a valid email, or leave it empty.'); return; }
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) { setError('Please enter your mobile number (the one you use for bookings).'); return; }
    setBusy(true);
    try {
      const order = await api.memberPayOrder({ plan_id: plan.id, name: name.trim(), email: email.trim(), phone: digits });
      if (!order.success) { setError(order.error || 'Could not start the payment.'); return; }
      let res;
      if (order.provider === 'local_test') {
        if (!window.confirm(`LOCAL TEST PAYMENT\n\nThis only works on your own computer. No real money is taken.\nAmount: ${money(order.currency, order.amount)}\n\nContinue?`)) { setNote('Test payment cancelled.'); return; }
        res = await api.memberPayVerify({ order_id: order.order_id });
      } else {
        const r = await payWithRazorpay(order.razorpay);
        if (!r.ok) { api.memberPayFailed(order.order_id, r.reason); setError(r.reason); return; }
        setNote('Payment received. Starting your membership…');
        res = await api.memberPayVerify({ order_id: order.order_id, ...r.response });
      }
      if (!res.success || !res.membership) { setNote(''); setError(res.error || 'We could not confirm the payment yet. If money was taken, your membership starts within a few minutes, or our team will help.'); return; }
      onDone(res.membership);
    } finally { setBusy(false); }
  };

  return (
    <div className="wgm-modal" role="dialog" aria-modal="true" aria-label="Become a member">
      <div className="box">
        <div className="hd">
          <h3>{plan.vip ? 'VIP membership' : 'Become a member'}</h3>
          <button type="button" className="wgm-btn ghost sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="wgm-muted">{plan.name} · {lengthText(plan.months)} · {plan.hannah_daily} Jenny questions a day</div>
        <label className="wgm-label" htmlFor="wgm-name">Your full name</label>
        <input id="wgm-name" className="wgm-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
        <label className="wgm-label" htmlFor="wgm-phone">Mobile number (the one you use for bookings)</label>
        <input id="wgm-phone" className="wgm-input" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+ ]/g, ''))} maxLength={18} autoComplete="tel" placeholder={plan.currency === 'INR' ? '98765 43210' : 'With country code, e.g. 44 7700 900123'} />
        {plan.credit > 0 && <div className="wgm-muted" style={{ fontSize: 12, marginTop: 4 }}><Wallet size={13} style={{ verticalAlign: -2 }} /> {money(plan.currency, plan.credit)} Member credit goes to this number's wallet{plan.currency !== 'INR' ? ' (in ₹)' : ''}.</div>}
        <label className="wgm-label" htmlFor="wgm-email">Email for the receipt (optional)</label>
        <input id="wgm-email" className="wgm-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} autoComplete="email" />
        <div className="wgm-sum">
          {plan.gst > 0 && <div className="ln"><span>Plan price</span><b>{money(plan.currency, plan.total - plan.gst)}</b></div>}
          {plan.gst > 0 && <div className="ln"><span>GST {plan.gst_percent}%</span><b>{money(plan.currency, plan.gst)}</b></div>}
          <div className="ln tot"><span>You pay</span><b>{money(plan.currency, plan.total)}</b></div>
        </div>
        {error && <div className="wgm-msg" style={{ marginBottom: 10 }}>{error}</div>}
        {note && <div className="wgm-msg ok" style={{ marginBottom: 10 }}>{note}</div>}
        <button type="button" className="wgm-btn go" style={{ width: '100%' }} disabled={busy} onClick={pay}>
          {busy ? <Loader2 className="wgm-spin" size={16} /> : <ShieldCheck size={16} />} Pay {money(plan.currency, plan.total)} securely
        </button>
        <div className="wgm-muted" style={{ fontSize: 11.5, marginTop: 8, textAlign: 'center' }}>Secure payment by Razorpay. Your membership starts as soon as the payment is confirmed.</div>
      </div>
    </div>
  );
}
