import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, ArrowRight, BadgeCheck, CheckCircle2, Clock, Eye, EyeOff, FileText, IdCard, Image as ImageIcon,
  Languages, Loader2, Lock, MapPin, ShieldCheck, Upload, User, Wallet, X
} from 'lucide-react';
import * as api from '../../services/api';

/**
 * Tour guide registration (/guide/register).
 * Separate from vendor sign-up. The application starts as "Waiting for admin review";
 * the guide can sign in at /guide/login to follow it. ID proofs are stored privately.
 */

const NAVY = '#0D1B2E';
const ORANGE = '#FF6333';
const STEPS = [
  { id: 1, label: 'Personal', icon: User },
  { id: 2, label: 'Identity', icon: IdCard },
  { id: 3, label: 'Experience', icon: Languages },
  { id: 4, label: 'Rates & Hours', icon: Wallet },
  { id: 5, label: 'Review', icon: CheckCircle2 },
];
const FIELD_STEP = {
  full_name: 1, date_of_birth: 1, gender: 1, phone: 1, whatsapp: 1, email: 1, password: 1, address: 1, city: 1, pincode: 1, photo: 1,
  id_type: 2, id_last4: 2, id_front: 2, id_back: 2, licence_number: 2, licence: 2, documents: 2,
  experience_years: 3, bio: 3, languages: 3, expertise: 3, service_areas: 3, categories: 3, preferred_locations: 3, certifications: 3,
  price_hourly: 4, price_half_day: 4, price_full_day: 4, price_extra_hour: 4, max_group_size: 4, working_days: 4, work_start: 4, work_end: 4,
  consent: 5,
};
const FALLBACK_OPTIONS = {
  languages: ['English', 'Hindi', 'Konkani', 'Marathi', 'Kannada', 'Russian', 'French', 'German'],
  expertise: ['Heritage & Churches', 'Forts & History', 'Beaches', 'Spice Plantations', 'Wildlife & Nature', 'Trekking & Waterfalls', 'Food & Culinary'],
  service_areas: ['North Goa', 'South Goa', 'Old Goa', 'Panjim'],
  categories: ['City Guide', 'Heritage Guide'],
  id_types: ['Aadhaar', 'Voter ID', 'Passport', 'Driving Licence', 'PAN'],
  weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  max_file_mb: 5,
};
const EMPTY = {
  full_name: '', date_of_birth: '', gender: '', phone: '', whatsapp: '', email: '', password: '', confirm_password: '',
  address: '', city: '', pincode: '',
  id_type: 'Aadhaar', id_last4: '', licence_number: '',
  experience_years: '', bio: '', languages: [], expertise: [], service_areas: [], categories: [], preferred_locations: '', certifications: '',
  price_hourly: '', price_half_day: '', price_full_day: '', price_extra_hour: '', max_group_size: '10',
  working_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], work_start: '08:00', work_end: '19:00',
  consent: false,
};
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

function validateStep(step, f, files) {
  const e = {};
  const phoneOk = (v) => /^[6-9]\d{9}$/.test(String(v || '').replace(/\D/g, '').slice(-10)) && String(v || '').replace(/\D/g, '').length >= 10;
  if (step === 1) {
    if (f.full_name.trim().length < 3) e.full_name = 'Enter your full name as on your ID.';
    if (!f.date_of_birth) e.date_of_birth = 'Enter your date of birth.';
    else {
      const age = (Date.now() - new Date(f.date_of_birth).getTime()) / (365.25 * 24 * 3600 * 1000);
      if (age < 18) e.date_of_birth = 'You must be at least 18 years old.';
    }
    if (!phoneOk(f.phone)) e.phone = 'Enter a valid 10-digit mobile number.';
    if (f.whatsapp && !phoneOk(f.whatsapp)) e.whatsapp = 'Enter a valid 10-digit WhatsApp number.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = 'Enter a valid email address.';
    if (f.password.length < 8 || !/[A-Za-z]/.test(f.password) || !/\d/.test(f.password)) e.password = 'At least 8 characters with letters and numbers.';
    if (f.confirm_password !== f.password) e.confirm_password = 'Passwords do not match.';
    if (f.address.trim().length < 10) e.address = 'Enter your full residential address.';
    if (f.city.trim().length < 2) e.city = 'Enter your city or town.';
    if (!/^\d{6}$/.test(f.pincode)) e.pincode = 'Enter a 6-digit PIN code.';
    if (!files.photo) e.photo = 'Upload a clear photo of yourself.';
  }
  if (step === 2) {
    if (!f.id_type) e.id_type = 'Choose your ID proof type.';
    if (String(f.id_last4).replace(/[^A-Za-z0-9]/g, '').length !== 4) e.id_last4 = 'Enter only the LAST 4 characters of your ID number.';
    if (!files.id_front) e.id_front = 'Upload the front side of your ID proof.';
  }
  if (step === 3) {
    const exp = Number(f.experience_years);
    if (f.experience_years === '' || exp < 0 || exp > 60) e.experience_years = 'Enter your years of experience (0 to 60).';
    if (f.bio.trim().length < 40) e.bio = `Write at least 40 characters (${f.bio.trim().length}/40).`;
    if (!f.languages.length) e.languages = 'Choose at least one language.';
    if (!f.expertise.length) e.expertise = 'Choose at least one area of expertise.';
    if (!f.service_areas.length) e.service_areas = 'Choose at least one area.';
  }
  if (step === 4) {
    [['price_hourly', 'hourly'], ['price_half_day', 'half-day'], ['price_full_day', 'full-day'], ['price_extra_hour', 'additional hour']].forEach(([k, l]) => {
      const v = Number(f[k]);
      if (!f[k] || v < 100 || v > 100000) e[k] = `Enter your ${l} price (₹100 to ₹1,00,000).`;
    });
    const g = Number(f.max_group_size);
    if (!g || g < 1 || g > 60) e.max_group_size = 'Enter 1 to 60 people.';
    if (!f.working_days.length) e.working_days = 'Choose your working days.';
    if (!f.work_start || !f.work_end || f.work_end <= f.work_start) e.work_end = 'Working hours must end after they start.';
  }
  if (step === 5 && !f.consent) e.consent = 'Please confirm the declaration.';
  return e;
}

function Field({ label, error, hint, children, required }) {
  return (
    <div className="mb-3">
      <label className="form-label fw-semibold small mb-1" style={{ color: NAVY }}>{label}{required && <span className="text-danger"> *</span>}</label>
      {children}
      {hint && !error && <div className="form-text" style={{ fontSize: '0.72rem' }}>{hint}</div>}
      {error && <div className="text-danger mt-1" style={{ fontSize: '0.75rem' }}>{error}</div>}
    </div>
  );
}

function Chips({ options, value, onChange, error }) {
  const toggle = (o) => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o]);
  return (
    <div className={`d-flex flex-wrap gap-2 ${error ? 'p-2 rounded-3 border border-danger' : ''}`}>
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button key={o} type="button" onClick={() => toggle(o)} className="btn btn-sm rounded-pill"
            style={{ fontSize: '0.78rem', border: `1px solid ${on ? ORANGE : '#d0d7e2'}`, background: on ? '#FFF1EB' : '#fff', color: on ? '#C2410C' : '#334155', fontWeight: on ? 700 : 500 }}>
            {on && <CheckCircle2 size={12} className="me-1" />}{o}
          </button>
        );
      })}
    </div>
  );
}

function FilePick({ label, file, onPick, error, accept = 'image/jpeg,image/png,image/webp,application/pdf', hint, required, maxMb }) {
  const id = `f-${label.replace(/\W+/g, '-')}`;
  const tooBig = file && file.size > maxMb * 1048576;
  return (
    <Field label={label} error={error || (tooBig ? `File is larger than ${maxMb} MB.` : '')} hint={hint} required={required}>
      <div className="d-flex align-items-center gap-2">
        <label htmlFor={id} className="btn btn-sm btn-outline-secondary rounded-pill mb-0 d-flex align-items-center gap-1">
          <Upload size={13} /> {file ? 'Change file' : 'Choose file'}
        </label>
        <input id={id} type="file" accept={accept} className="d-none" onChange={(e) => onPick(e.target.files?.[0] || null)} />
        {file ? (
          <span className="small text-truncate d-flex align-items-center gap-1" style={{ maxWidth: '60%' }}>
            <FileText size={13} className="text-success" /> {file.name}
            <button type="button" className="btn btn-sm p-0 border-0 text-muted" onClick={() => onPick(null)} aria-label="Remove file"><X size={13} /></button>
          </span>
        ) : <span className="small text-muted">No file chosen</span>}
      </div>
    </Field>
  );
}

export default function GuideRegisterPage({ onNavigateLogin, onNavigateHome }) {
  const [step, setStep] = useState(1);
  const [f, setF] = useState(EMPTY);
  const [files, setFiles] = useState({ photo: null, id_front: null, id_back: null, licence: null, certificate_1: null, certificate_2: null, certificate_3: null });
  const [gallery, setGallery] = useState([]); // optional extra photos for the public profile (max 5)
  const [galleryPreviews, setGalleryPreviews] = useState([]);
  const [errors, setErrors] = useState({});
  const [opts, setOpts] = useState(FALLBACK_OPTIONS);
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [done, setDone] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');

  useEffect(() => {
    api.guideFormOptions().then((r) => { if (r?.success) setOpts({ ...FALLBACK_OPTIONS, ...r }); });
  }, []);
  useEffect(() => {
    if (!files.photo) { setPhotoPreview(''); return undefined; }
    const u = URL.createObjectURL(files.photo);
    setPhotoPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [files.photo]);

  const set = (k, v) => { setF((p) => ({ ...p, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };
  const pick = (k, file) => { setFiles((p) => ({ ...p, [k]: file })); setErrors((e) => ({ ...e, [k]: undefined })); };
  const maxMb = opts.max_file_mb || 5;
  const oversize = useMemo(() => [...Object.values(files), ...gallery].some((fl) => fl && fl.size > maxMb * 1048576), [files, gallery, maxMb]);
  useEffect(() => {
    const list = gallery.map((f) => URL.createObjectURL(f));
    setGalleryPreviews(list);
    return () => list.forEach((u) => URL.revokeObjectURL(u));
  }, [gallery]);
  const addGallery = (fileList) => {
    const ok = Array.from(fileList || []).filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type));
    setGallery((g) => [...g, ...ok].slice(0, 5));
  };

  const next = () => {
    const e = validateStep(step, f, files);
    if (Object.keys(e).length || oversize) { setErrors(e); return; }
    setErrors({});
    setStep((s) => Math.min(5, s + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const back = () => { setErrors({}); setStep((s) => Math.max(1, s - 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  const submit = async () => {
    for (let s = 1; s <= 5; s += 1) {
      const e = validateStep(s, f, files);
      if (Object.keys(e).length) { setErrors(e); setStep(s); return; }
    }
    if (oversize) { setServerError(`Each file must be ${maxMb} MB or smaller.`); return; }
    setSubmitting(true);
    setServerError('');
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => {
      if (k === 'confirm_password') return;
      if (Array.isArray(v)) fd.set(k, JSON.stringify(v));
      else if (k === 'consent') fd.set(k, v ? '1' : '0');
      else fd.set(k, String(v).trim());
    });
    fd.set('password', f.password); // not trimmed
    Object.entries(files).forEach(([k, file]) => { if (file) fd.set(k, file); });
    gallery.forEach((file, i) => fd.set(`gallery_${i + 1}`, file));
    const r = await api.guideRegister(fd);
    setSubmitting(false);
    if (r?.success) { setDone(r); window.scrollTo({ top: 0 }); return; }
    if (r?.fields) {
      setErrors(r.fields);
      const first = Object.keys(r.fields).map((k) => FIELD_STEP[k] || 5).sort()[0];
      if (first) setStep(first);
    }
    setServerError(r?.error || 'Registration failed. Please try again.');
  };

  const shell = (body) => (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(160deg,#0D1B2E 0%,#13304F 55%,#0D1B2E 100%)' }}>
      <div className="container py-3 d-flex align-items-center justify-content-between">
        <button type="button" className="btn btn-link text-white text-decoration-none p-0 d-flex align-items-center gap-2" onClick={onNavigateHome}>
          <ArrowLeft size={16} /> <span className="fw-bold">WOW GOA</span>
        </button>
        <button type="button" className="btn btn-sm btn-outline-light rounded-pill px-3" onClick={onNavigateLogin}>Guide sign in</button>
      </div>
      <div className="container pb-5" style={{ maxWidth: '860px' }}>{body}</div>
    </div>
  );

  if (done) {
    return shell(
      <div className="bg-white rounded-4 shadow-lg p-4 p-md-5 text-center">
        <div className="mx-auto mb-3 rounded-circle d-flex align-items-center justify-content-center" style={{ width: 72, height: 72, background: '#ECFDF3' }}>
          <BadgeCheck size={40} color="#16A34A" />
        </div>
        <h2 className="fw-bold fs-4" style={{ color: NAVY }}>Application submitted</h2>
        <p className="text-muted mb-1">Your Guide ID</p>
        <div className="fw-bold fs-3 mb-3" style={{ color: ORANGE, letterSpacing: '1px' }}>{done.guide_code}</div>
        <div className="text-start mx-auto small" style={{ maxWidth: 520 }}>
          <p className="mb-2"><strong>What happens next</strong></p>
          <ol className="ps-3 mb-3 text-muted">
            <li>A WOW GOA admin checks your details and documents.</li>
            <li>The Super Admin gives final approval.</li>
            <li>Once approved, customers can find and book you. You will get a notification.</li>
          </ol>
          <p className="text-muted mb-0">Sign in with <strong>{f.email}</strong> any time to see your application status or upload more documents.</p>
        </div>
        <button type="button" className="btn btn-lg rounded-pill px-5 mt-4 fw-bold text-white" style={{ background: ORANGE }} onClick={onNavigateLogin}>
          Go to guide sign in
        </button>
      </div>
    );
  }

  return shell(
    <>
      <div className="text-center text-white mb-4">
        <span className="badge rounded-pill px-3 py-2 mb-2" style={{ background: 'rgba(255,99,51,0.15)', color: '#FFB199', fontSize: '0.7rem', letterSpacing: '1px' }}>
          WOW GOA TOUR GUIDE NETWORK
        </span>
        <h1 className="fw-bold fs-3 mb-1" style={{ color: '#fff' }}>Register as a Tour Guide</h1>
        <p className="text-white-50 small mb-0">Show travellers the real Goa. Customers book and pay through WOW GOA, and WOW GOA pays you after every tour.</p>
      </div>

      {/* Step indicator */}
      <div className="d-flex justify-content-between mb-3 px-1 gap-1" role="list">
        {STEPS.map(({ id, label, icon: Icon }) => {
          const on = id === step; const doneStep = id < step;
          return (
            <div key={id} role="listitem" className="flex-fill text-center" aria-current={on ? 'step' : undefined}>
              <div className="mx-auto rounded-circle d-flex align-items-center justify-content-center mb-1"
                style={{ width: 34, height: 34, background: on ? ORANGE : doneStep ? '#16A34A' : 'rgba(255,255,255,0.12)', color: '#fff' }}>
                {doneStep ? <CheckCircle2 size={16} /> : <Icon size={16} />}
              </div>
              <div className="d-none d-sm-block" style={{ fontSize: '0.7rem', color: on ? '#fff' : 'rgba(255,255,255,0.55)', fontWeight: on ? 700 : 500 }}>{label}</div>
            </div>
          );
        })}
      </div>

      <div className="bg-white rounded-4 shadow-lg p-3 p-md-4">
        {serverError && <div className="alert alert-danger small py-2">{serverError}</div>}

        {step === 1 && (
          <>
            <h2 className="fs-6 fw-bold mb-3" style={{ color: NAVY }}>Personal information</h2>
            <div className="row">
              <div className="col-md-8">
                <Field label="Full name (as on your ID)" error={errors.full_name} required>
                  <input className={`form-control ${errors.full_name ? 'is-invalid' : ''}`} value={f.full_name} onChange={(e) => set('full_name', e.target.value)} autoComplete="name" />
                </Field>
              </div>
              <div className="col-md-4">
                <Field label="Gender" error={errors.gender}>
                  <select className="form-select" value={f.gender} onChange={(e) => set('gender', e.target.value)}>
                    <option value="">Select</option><option>Male</option><option>Female</option><option>Other</option><option>Prefer not to say</option>
                  </select>
                </Field>
              </div>
              <div className="col-md-4">
                <Field label="Date of birth" error={errors.date_of_birth} required>
                  <input type="date" className={`form-control ${errors.date_of_birth ? 'is-invalid' : ''}`} value={f.date_of_birth} max={new Date(Date.now() - 18 * 365.25 * 864e5).toISOString().slice(0, 10)} onChange={(e) => set('date_of_birth', e.target.value)} />
                </Field>
              </div>
              <div className="col-md-4">
                <Field label="Mobile number" error={errors.phone} required>
                  <input inputMode="numeric" className={`form-control ${errors.phone ? 'is-invalid' : ''}`} placeholder="10-digit mobile" value={f.phone} onChange={(e) => set('phone', e.target.value.replace(/[^\d+ ]/g, '').slice(0, 14))} autoComplete="tel" />
                </Field>
              </div>
              <div className="col-md-4">
                <Field label="WhatsApp number" error={errors.whatsapp} hint="Leave empty if same as mobile">
                  <input inputMode="numeric" className={`form-control ${errors.whatsapp ? 'is-invalid' : ''}`} value={f.whatsapp} onChange={(e) => set('whatsapp', e.target.value.replace(/[^\d+ ]/g, '').slice(0, 14))} />
                </Field>
              </div>
              <div className="col-md-12">
                <Field label="Email (you will sign in with this)" error={errors.email} required>
                  <input type="email" className={`form-control ${errors.email ? 'is-invalid' : ''}`} value={f.email} onChange={(e) => set('email', e.target.value)} autoComplete="email" />
                </Field>
              </div>
              <div className="col-md-6">
                <Field label="Password" error={errors.password} required hint="At least 8 characters with letters and numbers">
                  <div className="input-group">
                    <input type={showPw ? 'text' : 'password'} className={`form-control ${errors.password ? 'is-invalid' : ''}`} value={f.password} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" />
                    <button type="button" className="btn btn-outline-secondary" onClick={() => setShowPw(!showPw)} aria-label={showPw ? 'Hide password' : 'Show password'}>{showPw ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                  </div>
                </Field>
              </div>
              <div className="col-md-6">
                <Field label="Confirm password" error={errors.confirm_password} required>
                  <input type={showPw ? 'text' : 'password'} className={`form-control ${errors.confirm_password ? 'is-invalid' : ''}`} value={f.confirm_password} onChange={(e) => set('confirm_password', e.target.value)} autoComplete="new-password" />
                </Field>
              </div>
              <div className="col-12">
                <Field label="Residential address" error={errors.address} required>
                  <textarea rows={2} className={`form-control ${errors.address ? 'is-invalid' : ''}`} value={f.address} onChange={(e) => set('address', e.target.value)} autoComplete="street-address" />
                </Field>
              </div>
              <div className="col-md-6">
                <Field label="City / town" error={errors.city} required>
                  <input className={`form-control ${errors.city ? 'is-invalid' : ''}`} value={f.city} onChange={(e) => set('city', e.target.value)} />
                </Field>
              </div>
              <div className="col-md-6">
                <Field label="PIN code" error={errors.pincode} required>
                  <input inputMode="numeric" className={`form-control ${errors.pincode ? 'is-invalid' : ''}`} value={f.pincode} onChange={(e) => set('pincode', e.target.value.replace(/\D/g, '').slice(0, 6))} />
                </Field>
              </div>
              <div className="col-12">
                <div className="d-flex align-items-start gap-3">
                  <div className="rounded-3 overflow-hidden flex-shrink-0 d-flex align-items-center justify-content-center" style={{ width: 72, height: 72, background: '#F1F5F9', border: '1px dashed #cbd5e1' }}>
                    {photoPreview ? <img src={photoPreview} alt="Your profile" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <ImageIcon size={24} className="text-muted" />}
                  </div>
                  <div className="flex-grow-1">
                    <FilePick label="Profile photo" file={files.photo} onPick={(fl) => pick('photo', fl)} error={errors.photo} accept="image/jpeg,image/png,image/webp" required maxMb={maxMb}
                      hint="A clear, recent photo of your face. Customers see it only after you are approved." />
                  </div>
                </div>
              </div>
              <div className="col-12">
                <div className="form-label fw-semibold small mb-1" style={{ color: NAVY }}>More photos (optional, up to 5)</div>
                <div className="form-text mb-2" style={{ fontSize: '0.72rem' }}>Photos of you guiding, groups, places you show. Customers see them in your profile after WOW GOA checks them. JPG, PNG or WEBP, up to {maxMb} MB each.</div>
                <div className="d-flex flex-wrap gap-2 align-items-center">
                  {galleryPreviews.map((u, i) => (
                    <div key={u} className="position-relative" style={{ width: 72, height: 72 }}>
                      <img src={u} alt={`Extra photo ${i + 1}`} className="rounded-3" style={{ width: '100%', height: '100%', objectFit: 'cover', border: gallery[i]?.size > maxMb * 1048576 ? '2px solid #DC2626' : '1px solid #E2E8F0' }} />
                      <button type="button" className="btn btn-sm btn-light rounded-circle position-absolute p-0 d-flex align-items-center justify-content-center" style={{ top: -6, right: -6, width: 22, height: 22 }} onClick={() => setGallery((g) => g.filter((_, j) => j !== i))} aria-label={`Remove extra photo ${i + 1}`}><X size={12} /></button>
                    </div>
                  ))}
                  {gallery.length < 5 && (
                    <label className="d-flex flex-column align-items-center justify-content-center rounded-3 mb-0 text-muted small" style={{ width: 72, height: 72, border: '1px dashed #94A3B8', cursor: 'pointer' }}>
                      <ImageIcon size={18} />Add
                      <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="d-none" onChange={(e) => { addGallery(e.target.files); e.target.value = ''; }} aria-label="Add more photos" />
                    </label>
                  )}
                </div>
              </div>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="fs-6 fw-bold mb-1" style={{ color: NAVY }}>Identity verification</h2>
            <div className="alert py-2 small d-flex gap-2 align-items-start" style={{ background: '#EFF6FF', color: '#1E3A8A', border: '1px solid #BFDBFE' }}>
              <Lock size={15} className="flex-shrink-0 mt-1" />
              <span>Your documents are stored privately. Only WOW GOA verification staff can open them; customers never see them. We keep only the <strong>last 4 characters</strong> of your ID number.</span>
            </div>
            <div className="row">
              <div className="col-md-6">
                <Field label="ID proof type" error={errors.id_type} required>
                  <select className="form-select" value={f.id_type} onChange={(e) => set('id_type', e.target.value)}>
                    {opts.id_types.map((t) => <option key={t}>{t}</option>)}
                  </select>
                </Field>
              </div>
              <div className="col-md-6">
                <Field label="Last 4 characters of the ID number" error={errors.id_last4} required hint="For Aadhaar, enter only the last 4 digits. Do not enter the full number.">
                  <input className={`form-control ${errors.id_last4 ? 'is-invalid' : ''}`} maxLength={4} value={f.id_last4} onChange={(e) => set('id_last4', e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase())} />
                </Field>
              </div>
              <div className="col-md-6"><FilePick label="ID proof - front" file={files.id_front} onPick={(fl) => pick('id_front', fl)} error={errors.id_front} required maxMb={maxMb} hint={`PDF, JPG, PNG or WEBP, up to ${maxMb} MB`} /></div>
              <div className="col-md-6"><FilePick label="ID proof - back" file={files.id_back} onPick={(fl) => pick('id_back', fl)} error={errors.id_back} maxMb={maxMb} hint="If your ID has a back side" /></div>
              <div className="col-md-6">
                <Field label="Tourism guide licence number" error={errors.licence_number} hint="Optional - if you hold a Goa Tourism / Govt. of India guide licence">
                  <input className="form-control" value={f.licence_number} onChange={(e) => set('licence_number', e.target.value.slice(0, 60))} />
                </Field>
              </div>
              <div className="col-md-6"><FilePick label="Guide licence (document)" file={files.licence} onPick={(fl) => pick('licence', fl)} error={errors.licence} maxMb={maxMb} hint="Optional" /></div>
              <div className="col-12"><div className="small fw-semibold mb-2" style={{ color: NAVY }}>Certificates (optional, up to 3)</div></div>
              {['certificate_1', 'certificate_2', 'certificate_3'].map((k, i) => (
                <div className="col-md-4" key={k}><FilePick label={`Certificate ${i + 1}`} file={files[k]} onPick={(fl) => pick(k, fl)} maxMb={maxMb} /></div>
              ))}
              {errors.documents && <div className="col-12 text-danger small">{errors.documents}</div>}
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="fs-6 fw-bold mb-3" style={{ color: NAVY }}>Experience and expertise</h2>
            <div className="row">
              <div className="col-md-4">
                <Field label="Years of guiding experience" error={errors.experience_years} required>
                  <input type="number" min={0} max={60} className={`form-control ${errors.experience_years ? 'is-invalid' : ''}`} value={f.experience_years} onChange={(e) => set('experience_years', e.target.value)} />
                </Field>
              </div>
              <div className="col-12">
                <Field label="Introduce yourself to travellers" error={errors.bio} required hint={`${f.bio.trim().length}/1500 - what you love about Goa, your style of guiding, what guests can expect`}>
                  <textarea rows={4} maxLength={1500} className={`form-control ${errors.bio ? 'is-invalid' : ''}`} value={f.bio} onChange={(e) => set('bio', e.target.value)} />
                </Field>
              </div>
              <div className="col-12"><Field label="Languages you can guide in" error={errors.languages} required><Chips options={opts.languages} value={f.languages} onChange={(v) => set('languages', v)} error={errors.languages} /></Field></div>
              <div className="col-12"><Field label="Expertise" error={errors.expertise} required><Chips options={opts.expertise} value={f.expertise} onChange={(v) => set('expertise', v)} error={errors.expertise} /></Field></div>
              <div className="col-12"><Field label="Areas you cover" error={errors.service_areas} required><Chips options={opts.service_areas} value={f.service_areas} onChange={(v) => set('service_areas', v)} error={errors.service_areas} /></Field></div>
              <div className="col-12"><Field label="Guide categories" error={errors.categories}><Chips options={opts.categories} value={f.categories} onChange={(v) => set('categories', v)} /></Field></div>
              <div className="col-md-6">
                <Field label="Favourite places / preferred locations" hint="e.g. Basilica of Bom Jesus, Fontainhas, Chapora Fort">
                  <textarea rows={2} maxLength={500} className="form-control" value={f.preferred_locations} onChange={(e) => set('preferred_locations', e.target.value)} />
                </Field>
              </div>
              <div className="col-md-6">
                <Field label="Certifications and qualifications" hint="Courses, first-aid, trekking certificates, etc.">
                  <textarea rows={2} maxLength={1000} className="form-control" value={f.certifications} onChange={(e) => set('certifications', e.target.value)} />
                </Field>
              </div>
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <h2 className="fs-6 fw-bold mb-1" style={{ color: NAVY }}>Your rates and working hours</h2>
            <p className="small text-muted">These are your proposed prices; WOW GOA approves them before you appear to customers. Customers pay WOW GOA; after each tour WOW GOA sends you the price minus a 10% commission to your UPI / QR.</p>
            <div className="row">
              {[['price_hourly', 'Price per hour'], ['price_half_day', 'Half day (4 hours)'], ['price_full_day', 'Full day (8 hours)'], ['price_extra_hour', 'Each additional hour']].map(([k, l]) => (
                <div className="col-6 col-md-3" key={k}>
                  <Field label={l} error={errors[k]} required>
                    <div className="input-group"><span className="input-group-text">₹</span>
                      <input type="number" min={100} className={`form-control ${errors[k] ? 'is-invalid' : ''}`} value={f[k]} onChange={(e) => set(k, e.target.value)} />
                    </div>
                  </Field>
                </div>
              ))}
              <div className="col-md-4">
                <Field label="Largest group you can guide" error={errors.max_group_size} required>
                  <input type="number" min={1} max={60} className={`form-control ${errors.max_group_size ? 'is-invalid' : ''}`} value={f.max_group_size} onChange={(e) => set('max_group_size', e.target.value)} />
                </Field>
              </div>
              <div className="col-12"><Field label="Working days" error={errors.working_days} required><Chips options={opts.weekdays} value={f.working_days} onChange={(v) => set('working_days', v)} error={errors.working_days} /></Field></div>
              <div className="col-6 col-md-3">
                <Field label="Start time" error={errors.work_start} required><input type="time" className="form-control" value={f.work_start} onChange={(e) => set('work_start', e.target.value)} /></Field>
              </div>
              <div className="col-6 col-md-3">
                <Field label="End time" error={errors.work_end} required><input type="time" className="form-control" value={f.work_end} onChange={(e) => set('work_end', e.target.value)} /></Field>
              </div>
              <div className="col-12 small text-muted d-flex align-items-center gap-1"><Clock size={13} /> Minimum booking is 2 hours. You can add leave days from your portal after approval.</div>
            </div>
          </>
        )}

        {step === 5 && (
          <>
            <h2 className="fs-6 fw-bold mb-3" style={{ color: NAVY }}>Review your application</h2>
            <div className="row g-3 small">
              {[
                ['Personal', [['Name', f.full_name], ['Date of birth', f.date_of_birth], ['Mobile', f.phone], ['Email', f.email], ['City', `${f.city} ${f.pincode}`]]],
                ['Identity', [['ID proof', `${f.id_type} ending ${f.id_last4}`], ['Documents', [files.id_front && 'ID front', files.id_back && 'ID back', files.licence && 'Licence', ...['certificate_1', 'certificate_2', 'certificate_3'].filter((k) => files[k]).map(() => 'Certificate')].filter(Boolean).join(', ')], ['Licence no.', f.licence_number || '-']]],
                ['Experience', [['Years', f.experience_years], ['Languages', f.languages.join(', ')], ['Expertise', f.expertise.join(', ')], ['Areas', f.service_areas.join(', ')]]],
                ['Rates & hours', [['Hourly', inr(f.price_hourly)], ['Half / full day', `${inr(f.price_half_day)} / ${inr(f.price_full_day)}`], ['Extra hour', inr(f.price_extra_hour)], ['Days', `${f.working_days.join(', ')} · ${f.work_start}-${f.work_end}`]]],
              ].map(([title, rows], i) => (
                <div className="col-md-6" key={title}>
                  <div className="border rounded-3 p-3 h-100">
                    <div className="d-flex justify-content-between align-items-center mb-2">
                      <strong style={{ color: NAVY }}>{title}</strong>
                      <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setStep(i + 1)}>Edit</button>
                    </div>
                    {rows.map(([k, v]) => <div key={k} className="d-flex gap-2"><span className="text-muted" style={{ minWidth: 92 }}>{k}</span><span className="text-break">{v || '-'}</span></div>)}
                  </div>
                </div>
              ))}
            </div>
            <div className={`form-check mt-3 p-3 rounded-3 ${errors.consent ? 'border border-danger' : 'border'}`} style={{ paddingLeft: '2.2rem' }}>
              <input id="g-consent" type="checkbox" className="form-check-input" checked={f.consent} onChange={(e) => set('consent', e.target.checked)} />
              <label htmlFor="g-consent" className="form-check-label small">
                I confirm these details and documents are true and belong to me. I agree that WOW GOA may store and check my documents to verify me as a guide,
                and show my approved profile (photo, first name, languages, expertise, areas and prices) to customers. My ID documents, address and contact details are not shown to customers.
              </label>
              {errors.consent && <div className="text-danger mt-1" style={{ fontSize: '0.75rem' }}>{errors.consent}</div>}
            </div>
          </>
        )}

        <div className="d-flex justify-content-between align-items-center mt-4 pt-3 border-top">
          <button type="button" className="btn btn-outline-secondary rounded-pill px-4" onClick={step === 1 ? onNavigateHome : back} disabled={submitting}>
            <ArrowLeft size={14} className="me-1" />{step === 1 ? 'Cancel' : 'Back'}
          </button>
          <span className="small text-muted d-none d-sm-inline">Step {step} of 5</span>
          {step < 5 ? (
            <button type="button" className="btn rounded-pill px-4 fw-bold text-white" style={{ background: ORANGE }} onClick={next}>
              Next<ArrowRight size={14} className="ms-1" />
            </button>
          ) : (
            <button type="button" className="btn rounded-pill px-4 fw-bold text-white d-flex align-items-center gap-2" style={{ background: '#16A34A' }} onClick={submit} disabled={submitting}>
              {submitting ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />} {submitting ? 'Submitting…' : 'Submit application'}
            </button>
          )}
        </div>
      </div>
      <p className="text-center text-white-50 small mt-3 d-flex align-items-center justify-content-center gap-1"><MapPin size={12} /> Goa, India · Guides are an optional, separately charged service</p>
    </>
  );
}
