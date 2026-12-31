import React, { useState, useEffect, useRef } from 'react';
import { Search, ArrowLeft, AlertCircle, Phone, Mail, Award, Wallet, Star } from 'lucide-react';
import * as api from '../../services/api';
import { fmtMoney, fmtDate } from '../../pages/sales/salesShared';

// Customer 360 (Central CRM): search a customer by mobile, name or email, then see everything about
// them on one page: lifetime figures (from the shared metrics engine), bookings, enquiries, loyalty,
// wallet and reviews. Used by Super Admin / Admin (any customer) and in the /sales portal (Sales Head:
// customers of department leads; Sales Executive: customers of their own leads). The server decides
// who may open whom; this screen only shows what it is given.

const STATE_BADGE = { confirmed: 'bg-success', pending: 'bg-warning text-dark', cancelled: 'bg-secondary' };
const fmtCount = (v) => Number(v || 0).toLocaleString('en-IN');

function Stat({ label, value, note, testid }) {
  return (
    <div className="col-6 col-lg-3">
      <div className="h-100 rounded-3 p-3 bg-light" data-testid={testid}>
        <div className="small text-secondary">{label}</div>
        <div className="fs-5 fw-bold lh-sm mt-1">{value}</div>
        {note && <div className="small text-secondary mt-1">{note}</div>}
      </div>
    </div>
  );
}

function CustomerDetail({ phone, onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setData(null); setError('');
    api.crmCustomer360(phone).then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(e.message || 'Could not open this customer.'); });
    return () => { live = false; };
  }, [phone]);

  if (error) {
    return (
      <div>
        <button type="button" className="btn btn-link px-0 mb-2 d-inline-flex align-items-center gap-1" onClick={onBack} data-testid="crm-back"><ArrowLeft size={16} /> Back to search</button>
        <div className="alert alert-danger small d-flex gap-2" role="alert" data-testid="crm-error"><AlertCircle size={16} className="mt-1 flex-shrink-0" /> {error}</div>
      </div>
    );
  }
  if (!data) return <div className="text-secondary small">Opening customer…</div>;

  const c = data.customer;
  const L = data.lifetime;
  return (
    <div data-testid="crm-customer">
      <button type="button" className="btn btn-link px-0 mb-2 d-inline-flex align-items-center gap-1" onClick={onBack} data-testid="crm-back"><ArrowLeft size={16} /> Back to search</button>
      <div className="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-3">
        <div>
          <h2 className="h4 mb-1" data-testid="crm-customer-name">{c.name || 'Name not given'}</h2>
          <div className="d-flex flex-wrap gap-3 small text-secondary">
            <span className="d-inline-flex align-items-center gap-1"><Phone size={14} /> {c.phone_display || c.phone}</span>
            {c.email && <span className="d-inline-flex align-items-center gap-1"><Mail size={14} /> {c.email}</span>}
            <span>{c.has_account ? `Website account since ${fmtDate(c.account?.joined_at)}` : 'No website account'}</span>
          </div>
        </div>
        <div className="d-flex flex-wrap gap-2">
          {data.loyalty && <span className="badge bg-dark d-inline-flex align-items-center gap-1 p-2" data-testid="crm-loyalty"><Award size={14} /> {data.loyalty.tier} · {data.loyalty.trips} trips</span>}
          <span className="badge bg-light text-dark border d-inline-flex align-items-center gap-1 p-2" data-testid="crm-wallet"><Wallet size={14} /> Wallet {fmtMoney(data.wallet_balance)}</span>
          {data.reviews.count > 0 && <span className="badge bg-light text-dark border d-inline-flex align-items-center gap-1 p-2"><Star size={14} /> {data.reviews.avg_rating} from {data.reviews.count} review{data.reviews.count > 1 ? 's' : ''}</span>}
        </div>
      </div>

      <div className="row g-2 mb-3">
        <Stat label="Lifetime booking value" value={fmtMoney(L.gbv)} note={`${fmtCount(L.bookings)} confirmed · average ${fmtMoney(L.avg_value)}`} testid="crm-lifetime-value" />
        <Stat label="WOW GOA earnings" value={fmtMoney(L.contribution)} testid="crm-lifetime-earnings" />
        <Stat label="Paid (verified)" value={fmtMoney(L.paid_verified)} note={L.paid_unverified > 0 ? `${fmtMoney(L.paid_unverified)} awaiting payment check` : (L.due > 0 ? `${fmtMoney(L.due)} still due` : 'Nothing awaiting check')} testid="crm-paid" />
        <Stat label="Open enquiries" value={fmtCount(data.open_leads)} note={`${fmtCount(L.pending)} pending · ${fmtCount(L.cancelled)} cancelled bookings`} testid="crm-open" />
      </div>
      {(L.first || L.last) && <div className="small text-secondary mb-3">First booking {fmtDate(L.first)} · latest {fmtDate(L.last)}</div>}

      <div className="border rounded-3 mb-3" data-testid="crm-bookings">
        <div className="fw-semibold p-3 pb-2">Bookings ({data.bookings.length})</div>
        {data.bookings.length === 0 ? <div className="text-secondary small px-3 pb-3">No bookings yet.</div> : (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0 small">
              <thead><tr><th className="ps-3">Booking</th><th>Product</th><th>Travel</th><th className="text-end">Amount</th><th className="text-end">Paid</th><th className="pe-3">Status</th></tr></thead>
              <tbody>
                {data.bookings.map((b) => (
                  <tr key={b.product + b.id} data-testid="crm-booking-row">
                    <td className="ps-3"><div className="fw-semibold">{b.id}</div><div className="text-secondary">{b.what}</div></td>
                    <td>{b.product}<div className="text-secondary">{b.channel}</div></td>
                    <td>{b.travel_date ? fmtDate(b.travel_date) : '—'}</td>
                    <td className="text-end">{fmtMoney(b.amount)}</td>
                    <td className="text-end">{fmtMoney(b.paid)}{b.payment_check && <div className="text-secondary">{b.payment_check}</div>}</td>
                    <td className="pe-3"><span className={`badge ${STATE_BADGE[b.state] || 'bg-light text-dark'}`}>{b.status || b.state}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="border rounded-3" data-testid="crm-enquiries">
        <div className="fw-semibold p-3 pb-2">Enquiries and leads ({data.enquiries.length})</div>
        {data.enquiries.length === 0 ? <div className="text-secondary small px-3 pb-3">No enquiries yet.</div> : (
          <ul className="list-unstyled mb-0">
            {data.enquiries.map((e) => (
              <li key={e.source + e.id} className="border-top px-3 py-2 small d-flex flex-wrap justify-content-between gap-2" data-testid="crm-enquiry-row">
                <div>
                  <div className="fw-semibold">{e.source}{e.service ? ` · ${e.service}` : ''}</div>
                  <div className="text-secondary">{fmtDate(e.created_at)}{e.owner ? ` · with ${e.owner}` : ''}{e.lost_reason ? ` · lost: ${e.lost_reason}` : ''}</div>
                </div>
                <div className="text-end">
                  <span className={`badge ${e.open ? 'bg-primary' : 'bg-light text-dark border'}`}>{e.stage || '—'}</span>
                  {e.won_value ? <div className="text-secondary mt-1">won {fmtMoney(e.won_value)}</div> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function Customer360({ initialPhone = '' }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [limited, setLimited] = useState('all');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(initialPhone);
  const inputRef = useRef(null);

  const search = async (e) => {
    e?.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await api.crmSearch(q);
      setList(r.customers || []);
      setLimited(r.limited_to || 'all');
    } catch (err) {
      setError(err.message || 'Search failed.');
      setList(null);
    } finally {
      setBusy(false);
    }
  };

  if (open) return <div className="p-2 p-md-3"><CustomerDetail phone={open} onBack={() => { setOpen(''); setTimeout(() => inputRef.current?.focus(), 0); }} /></div>;

  return (
    <div className="p-2 p-md-3" data-testid="crm-360">
      <form onSubmit={search} className="d-flex gap-2 mb-2" role="search">
        <label htmlFor="crm-q" className="visually-hidden">Mobile, name or email</label>
        <input id="crm-q" ref={inputRef} className="form-control" style={{ fontSize: 16 }} placeholder="Mobile number, name or email" value={q} onChange={(e) => setQ(e.target.value)} autoFocus data-testid="crm-q" />
        <button type="submit" className="btn btn-dark d-inline-flex align-items-center gap-1" disabled={busy || q.trim().length < 2} data-testid="crm-search"><Search size={16} /> Search</button>
      </form>
      {limited !== 'all' && <div className="small text-secondary mb-2">{limited === 'my_leads' ? 'Showing customers of your own leads.' : 'Showing customers of your department\'s leads.'}</div>}
      {error && <div className="alert alert-danger py-2 small d-flex gap-2" role="alert" data-testid="crm-error"><AlertCircle size={16} className="mt-1 flex-shrink-0" /> {error}</div>}
      {list && list.length === 0 && <div className="text-secondary small" data-testid="crm-none">No customer found.</div>}
      {list && list.length > 0 && (
        <div className="list-group" data-testid="crm-results">
          {list.map((c) => (
            <button type="button" key={c.phone} className="list-group-item list-group-item-action d-flex flex-wrap justify-content-between gap-2 py-3" onClick={() => setOpen(c.phone)} data-testid="crm-result">
              <div className="text-start">
                <div className="fw-semibold">{c.name || 'Name not given'}</div>
                <div className="small text-secondary">{c.phone_display || c.phone}{c.email ? ` · ${c.email}` : ''}</div>
              </div>
              <div className="small text-secondary text-end">{fmtCount(c.bookings)} bookings · {fmtCount(c.leads)} enquiries{c.last_seen ? <div>last seen {fmtDate(c.last_seen)}</div> : null}</div>
            </button>
          ))}
        </div>
      )}
      {!list && !error && <div className="text-secondary small">Search by the customer's mobile number (4 or more digits), name or email.</div>}
    </div>
  );
}
