// Centralized API Service — All backend communication goes through here
import { askMfaCode } from '../components/security/MfaPrompt';
import { askNewPassword } from '../components/security/SetPasswordPrompt';
import { withUtmForBooking } from '../utils/utmTracking';
export const API_BASE = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ? 'http://localhost:8000/api.php' 
  : '/backend/api.php';

// ==========================================
// Generic API helper
// ==========================================

export function getTenantId() {
  const urlParams = new URLSearchParams(window.location.search);
  const tenant = urlParams.get('tenant') || localStorage.getItem('tenant_id') || 'admin';
  return tenant;
}

export function getCustomerToken() {
  try {
    const custStr = localStorage.getItem('customerUser');
    if (custStr) {
      const cust = JSON.parse(custStr);
      if (cust && (cust.role === 'customer' || !cust.role)) {
        return isSignedToken(cust.token) ? cust.token : ''; // never the customer's id or phone
      }
    }
  } catch (e) {}
  return '';
}

// A signed server token looks like "<base64url payload>.<64 hex signature>".
export function isSignedToken(t) {
  return typeof t === 'string' && /^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/.test(t);
}

export function getAuthToken() {
  // Only signed login tokens issued by the server are sent. A user's id, username,
  // phone or email is never used as a credential (older screens may still store one; it is skipped).
  try {
    const adminToken = localStorage.getItem('auth_token');
    if (isSignedToken(adminToken)) return adminToken;
    const b2bToken = localStorage.getItem('b2b_partner_token');
    if (isSignedToken(b2bToken)) return b2bToken;
    const custStr = localStorage.getItem('customerUser');
    if (custStr) {
      const cust = JSON.parse(custStr);
      if (cust && isSignedToken(cust.token)) return cust.token;
    }
    const currStr = localStorage.getItem('currentUser');
    if (currStr) {
      const user = JSON.parse(currStr);
      if (user && isSignedToken(user.token)) return user.token;
    }
    return '';
  } catch (e) {
    return '';
  }
}

// Signed token for B2B partner screens (prefers the partner's own login token).
export function getB2BToken() {
  try {
    const b2b = localStorage.getItem('b2b_partner_token');
    return isSignedToken(b2b) ? b2b : (getAuthToken() || '');
  } catch (e) {
    return getAuthToken() || '';
  }
}

export async function apiFetch(url, options = {}) {
  const tenantId = getTenantId();
  let token = options.token !== undefined ? options.token : getAuthToken();
  if (options.skipAuth && options.token === undefined) {
    token = '';
  }
  const headers = {
    ...options.headers,
    'X-Tenant-ID': tenantId
  };
  if (token) {
    if (!headers['Authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    if (!headers['X-Auth-Token']) {
      headers['X-Auth-Token'] = token;
    }
  }

  if (!headers['X-User-Role']) {
    try {
      const curr = JSON.parse(localStorage.getItem('currentUser') || '{}');
      if (curr?.role) headers['X-User-Role'] = curr.role;
    } catch (e) {}
  }

  // Ensure fresh real-time responses with a cache-busting timestamp. The sign-in token travels
  // only in the Authorization / X-Auth-Token headers above, never in the URL (Phase 0).
  let targetUrl = url;
  const method = (options.method || 'GET').toUpperCase();
  if (method === 'GET') {
    const separator = targetUrl.includes('?') ? '&' : '?';
    targetUrl += `${separator}_t=${Date.now()}`;
  }

  const fetchOptions = {
    ...options,
    headers,
    cache: options.cache || 'no-store'
  };
  // Online Sales: booking requests carry the visit's first-touch utm values (see utils/utmTracking.js)
  if (method === 'POST' && typeof options.body === 'string') {
    fetchOptions.body = withUtmForBooking(url, method, options.body);
  }

  return fetch(targetUrl, fetchOptions);
}

export async function makeApiCall(endpoint, options = {}) {
  let url;
  if (endpoint.startsWith('/api.php')) {
    // Strip /api.php and keep the query string, append to API_BASE
    const qs = endpoint.replace('/api.php', '');
    url = API_BASE + qs; // e.g. API_BASE + '?resource=vendor_wallets'
  } else {
    url = endpoint;
  }
  const res = await apiFetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  if (!res.ok) throw new Error(`API call failed: ${res.status}`);
  return res.json();
}

import {
  hotelsData,
  packagesData,
  carsData,
  bikesData,
  exploreDestinations,
  usersData,
  bookingsData,
  vendorsData,
  aiLeadsData,
  customEnquiriesData
} from '../data/mockData';

// ==========================================
// GET (Read) Functions with Resilient Fallbacks
// ==========================================

export function sanitizeItemImages(item) {
  if (!item || typeof item !== 'object') return item;
  const clean = (url) => {
    if (typeof url !== 'string') return url;
    return url.replace(/^http:\/\/(localhost|127\.0\.0\.1):8000/, '');
  };
  if (item.image) item.image = clean(item.image);
  if (item.image_url) item.image_url = clean(item.image_url);
  if (item.imageUrl) item.imageUrl = clean(item.imageUrl);
  if (typeof item.images_json === 'string') {
    item.images_json = item.images_json.replace(/http:\\\/\\\/(localhost|127\.0\.0\.1):8000/g, '').replace(/http:\/\/(localhost|127\.0\.0\.1):8000/g, '');
  }
  return item;
}

export async function fetchCars(params = {}) {
  try {
    let url = `${API_BASE}?resource=cars`;
    if (params.scope) url += `&scope=${encodeURIComponent(params.scope)}`;
    const fetchOpts = params.skipAuth ? { skipAuth: true } : {};
    const res = await apiFetch(url, fetchOpts);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data.map(sanitizeItemImages) : [];
  } catch (err) {
    console.warn('[API] Cars fetch fallback used:', err.message);
    return [];
  }
}

export async function fetchBikes(params = {}) {
  try {
    let url = `${API_BASE}?resource=bikes`;
    if (params.scope) url += `&scope=${encodeURIComponent(params.scope)}`;
    const fetchOpts = params.skipAuth ? { skipAuth: true } : {};
    const res = await apiFetch(url, fetchOpts);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data.map(sanitizeItemImages) : [];
  } catch (err) {
    console.warn('[API] Bikes fetch fallback used:', err.message);
    return [];
  }
}

export async function fetchVehicleUnits(params = {}) {
  try {
    const vId = typeof params === 'string' ? params : (params?.vehicle_id || '');
    const vendId = typeof params === 'object' ? (params?.vendor_id || '') : '';
    const status = typeof params === 'object' ? (params?.status || '') : '';
    let url = `${API_BASE}?resource=vehicle_units`;
    if (vId) url += `&vehicle_id=${encodeURIComponent(vId)}`;
    if (vendId) url += `&vendor_id=${encodeURIComponent(vendId)}`;
    if (status) url += `&status=${encodeURIComponent(status)}`;
    const res = await apiFetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] Vehicle units fetch error:', err.message);
    return [];
  }
}

export async function fetchHotels(params = {}) {
  try {
    let url = `${API_BASE}?resource=hotels`;
    if (params.checkIn) url += `&check_in=${encodeURIComponent(params.checkIn)}`;
    if (params.checkOut) url += `&check_out=${encodeURIComponent(params.checkOut)}`;
    if (params.destinationCategory && params.destinationCategory !== 'all') {
      url += `&destination_category=${encodeURIComponent(params.destinationCategory)}`;
    }
    if (params.maxDistanceMeters) {
      url += `&max_distance_meters=${encodeURIComponent(params.maxDistanceMeters)}`;
    }
    if (params.beachfrontOnly) {
      url += `&beachfront_only=1`;
    }
    const res = await apiFetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data.map(sanitizeItemImages) : [];
  } catch (err) {
    console.warn('[API] Hotels fetch fallback used:', err.message);
    return [];
  }
}

export async function fetchHotelRoomsPublic(hotelId, options = {}) {
  try {
    let url = `${API_BASE}?resource=hotel_rooms_public&hotel_id=${encodeURIComponent(hotelId)}`;
    if (options.checkIn) url += `&check_in=${encodeURIComponent(options.checkIn)}`;
    if (options.checkOut) url += `&check_out=${encodeURIComponent(options.checkOut)}`;
    if (options.rooms) url += `&rooms=${encodeURIComponent(options.rooms)}`;
    const res = await apiFetch(url);
    if (!res.ok) return { success: false, room_types: [], message: 'Failed to load rooms' };
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] Hotel public rooms fetch error:', err.message);
    return { success: false, room_types: [], error: err.message };
  }
}

export async function fetchHotelPublicReviews(hotelId) {
  try {
    const res = await apiFetch(`${API_BASE}?resource=hotel_public_reviews&hotel_id=${encodeURIComponent(hotelId)}`);
    if (!res.ok) return { success: false, reviews: [], summary: {} };
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] Hotel public reviews fetch error:', err.message);
    return { success: false, reviews: [], summary: {} };
  }
}

export async function fetchFlights() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=flights`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] Flights fetch fallback used:', err.message);
    return [];
  }
}

export async function fetchDestinations() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=destinations`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] Destinations fetch fallback used:', err.message);
    return [];
  }
}

export async function fetchPackages() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=packages`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data.map(sanitizeItemImages) : [];
  } catch (err) {
    console.warn('[API] Packages fetch fallback used:', err.message);
    return [];
  }
}

export async function fetchVendors() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=vendors`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] Vendors fetch fallback used:', err.message);
    return [];
  }
}

export async function approveVendor(vendorId) {
  const res = await apiFetch(`${API_BASE}?action=approve_vendor`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'approve_vendor', vendor_id: vendorId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to approve vendor application.');
  }
  broadcastNotificationUpdate({ type: 'vendor', title: 'Vendor Account Approved' });
  return data;
}

export async function fetchUsers() {
  let list = [];
  try {
    const res = await apiFetch(`${API_BASE}?resource=users`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) list = data;
    }
  } catch (err) {
    console.warn('[API] Users fetch fallback used:', err.message);
  }

  if (!list.length) list = [...usersData];

  // Merge locally created users from localStorage
  try {
    const localUsers = JSON.parse(localStorage.getItem('local_users') || '[]');
    if (Array.isArray(localUsers) && localUsers.length > 0) {
      const existingUsernames = new Set(list.map(u => (u.username || '').toLowerCase().trim()));
      const existingIds = new Set(list.map(u => String(u.id)));
      const uniqueLocal = localUsers.filter(u => 
        !existingUsernames.has((u.username || '').toLowerCase().trim()) &&
        !existingIds.has(String(u.id))
      );
      list = [...uniqueLocal, ...list];
    }
  } catch (e) {}

  // Filter out any locally deleted users
  try {
    const deletedIds = new Set(JSON.parse(localStorage.getItem('deleted_user_ids') || '[]'));
    list = list.filter(u => !deletedIds.has(String(u.id)) && !deletedIds.has(String(u.username)));
  } catch (e) {}

  // Phase 0: passwords are never shown or kept in the browser. Use "Reset password" instead.
  list = list.map(({ plain_password, password, ...u }) => u); // eslint-disable-line no-unused-vars

  return list;
}

// Phase 0: remove any password copies that older versions of this page saved in the browser.
(function wgClearStoredPasswords() {
  try {
    localStorage.removeItem('user_passwords');
    const localUsers = JSON.parse(localStorage.getItem('local_users') || '[]');
    if (Array.isArray(localUsers) && localUsers.some(u => u && (u.password || u.plain_password))) {
      localStorage.setItem('local_users', JSON.stringify(localUsers.map(({ plain_password, password, ...u }) => u))); // eslint-disable-line no-unused-vars
    }
  } catch (e) {}
})();

/**
 * Phase 0: reset an account's password (Super Admin: any account; Admin: non-admin accounts).
 * Returns { success, temporary_password } — the temporary password is shown once and never stored.
 */
export async function superadminResetPassword(userId) {
  const res = await apiFetch(`${API_BASE}?action=superadmin_reset_password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'superadmin_reset_password', user_id: userId })
  });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (!res.ok || !data || !data.success) {
    throw new Error((data && data.error) || `Password reset failed (${res.status}).`);
  }
  return data;
}

// ── Online Sales (Phase 1) ─────────────────────────────────────────────────
// All calls are POST with the login token (apiFetch adds it). The server decides what each role
// may see: Super Admin / Admin every department, Sales Head own department, executive only self.
async function salesCall(action, body = {}) {
  const res = await apiFetch(`${API_BASE}?action=${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, action })
  });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (!res.ok || !data || !data.success) {
    const err = new Error((data && data.error) || `Request failed (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data;
}
/** Any Online Sales action: salesApi('sales_leads_list', { view: 'mine' }). Throws Error(message) with .status. */
export const salesApi = (action, body = {}) => salesCall(action, body);
/** The signed-in sales user's profile, department and (Sales Head) team counts. */
export const salesMe = () => salesCall('sales_me');
/** People of a department. Sales Head: own department. Admin: pass departmentId. */
export const salesTeam = (departmentId) => salesCall('sales_team', departmentId ? { department_id: departmentId } : {});
/** Admin / Super Admin: every department with its head and counts. */
export const salesAdminDepartments = () => salesCall('sales_admin_departments');
/** Super Admin: create a department's Sales Head. Returns { user, temporary_password } (shown once). */
export const salesAdminCreateHead = (data) => salesCall('sales_admin_create_head', data);
/** Shared business metrics (Admin / Super Admin): metricsSummary({ period: 'this_month' }) or { period: 'custom', from, to }. */
export const metricsSummary = (params = {}) => salesCall('metrics_summary', params);
/** Customer 360: search by mobile / name / email, and open one customer by mobile. */
export const crmSearch = (q) => salesCall('crm_customer_search', { q });
export const crmCustomer360 = (phone) => salesCall('crm_customer_360', { phone });

// ─── Two-step login (V3.0) ───────────────────────────────────────────────────
/** The signed-in account's two-step login: { available, enabled, backup_codes_left, recommended }. */
export const mfaStatus = () => salesCall('mfa_status');
/** Start set-up (needs the current password): { secret, otpauth_uri, account_label }. */
export const mfaSetupStart = (password) => salesCall('mfa_setup_start', { password });
/** Finish set-up with the app's code: { backup_codes } (shown once). */
export const mfaSetupConfirm = (code) => salesCall('mfa_setup_confirm', { code });
export const mfaDisable = (password, code) => salesCall('mfa_disable', { password, code });
export const mfaNewBackupCodes = (password, code) => salesCall('mfa_backup_codes', { password, code });
/** Super Admin: accounts with two-step login on, and reset for a lost phone. */
export const mfaAdminList = () => salesCall('mfa_admin_list');
export const mfaAdminReset = (userId) => salesCall('mfa_admin_reset', { user_id: userId });
/** Super Admin: all modules' audit records. auditLogList({ source, period, from, to, q, page }). */
export const auditLogList = (params = {}) => salesCall('audit_log_list', params);

/**
 * The password was right and the account has two-step login on: ask for the code (MfaPrompt) and
 * finish the sign-in. Returns the server's { user, token } answer. Throws (err.mfaCancelled) if the
 * person cancels or the 5-minute sign-in expires.
 */
async function finishMfaSignIn(data) {
  let expired = '';
  const result = await askMfaCode(async (code) => {
    const res = await apiFetch(`${API_BASE}?action=mfa_verify_login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mfa_verify_login', mfa_ticket: data.mfa_ticket, code })
    });
    let d = null;
    try { d = await res.json(); } catch (e) {}
    if (res.ok && d && d.success && d.token) return d;
    const err = new Error((d && d.error) || 'That code did not work.');
    if (d && d.mfa_expired) { err.fatal = true; expired = err.message; }
    throw err;
  }, data.error);
  if (!result) {
    const err = new Error(expired || 'Sign-in cancelled. Enter your password again to sign in.');
    err.mfaCancelled = true;
    throw err;
  }
  return result;
}

// Part 2B: a temporary password must be replaced before the sign-in finishes. Resolves with the new
// password (the caller then signs in with it); throws when the person cancels.
async function finishFirstLoginPassword(data) {
  const pw = await askNewPassword(async (newPassword, confirm) => {
    await accountSetPassword(data.change_token, newPassword, confirm);
  }, { error: data.error, username: data.username });
  if (!pw) throw new Error('You must choose your own password before you can continue. Sign in again with your temporary password.');
  return pw;
}

async function publicCall(action, body = {}) {
  const res = await apiFetch(`${API_BASE}?action=${action}`, {
    method: 'POST',
    skipAuth: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, action })
  });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (!res.ok || !data || !data.success) {
    const err = new Error((data && data.error) || `Request failed (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Part 2B: set-password link (emailed) or first-sign-in ticket. */
export const accountLinkCheck = (token) => publicCall('account_password_link_check', { token });
export const accountSetPassword = (token, newPassword, confirmPassword) =>
  publicCall('account_set_password', { token, new_password: newPassword, confirm_password: confirmPassword });

/** Part 2B: Online / Offline sales sign-up (no session). */
export const salesRegisterOptions = () => publicCall('sales_register_options');
export const salesRegister = (data) => publicCall('sales_register', data);

export async function fetchBookings() {
  let list = [];
  let fetchSucceeded = false;
  try {
    const res = await apiFetch(`${API_BASE}?resource=bookings`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        list = data;
        fetchSucceeded = true;
      }
    }
  } catch (err) {
    console.warn('[API] Bookings fetch error:', err.message);
  }

  // Only fall back to mock data if the API request completely failed and no list was fetched
  if (!fetchSucceeded && !list.length) {
    list = [...bookingsData];
  }

  // Merge any newly created client bookings from localStorage
  try {
    const local = JSON.parse(localStorage.getItem('local_bookings') || '[]');
    if (Array.isArray(local) && local.length > 0) {
      const existingIds = new Set(list.map(b => String(b.id)));
      const uniqueLocal = local.filter(b => !existingIds.has(String(b.id)));
      list = [...uniqueLocal, ...list];
    }
  } catch (e) {}

  return list;
}

export async function fetchCustomerBookings(identifier) {
  let query = '';
  let clean = '';
  if (typeof identifier === 'object' && identifier !== null) {
    const parts = [];
    if (identifier.phone || identifier.mobile) {
      clean = String(identifier.phone || identifier.mobile).replace(/\D/g, '');
      parts.push(`mobile=${encodeURIComponent(clean)}`);
    }
    if (identifier.email) {
      parts.push(`email=${encodeURIComponent(String(identifier.email).trim().toLowerCase())}`);
    }
    query = parts.join('&');
  } else if (typeof identifier === 'string' && identifier.includes('@')) {
    query = `email=${encodeURIComponent(identifier.trim().toLowerCase())}`;
  } else {
    clean = String(identifier || '').replace(/\D/g, '');
    query = `mobile=${encodeURIComponent(clean)}`;
  }

  let list = [];
  try {
    const res = await apiFetch(`${API_BASE}?resource=bookings&${query}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        list = data;
        // Sync local_bookings in localStorage so stale driver status is overwritten with live server status
        try {
          const localBookings = JSON.parse(localStorage.getItem('local_bookings') || '[]');
          const liveMap = new Map(data.map(item => [String(item.id), item]));
          const updatedLocal = localBookings.map(b => {
            const live = liveMap.get(String(b.id));
            return live ? { ...b, ...live } : b;
          });
          localStorage.setItem('local_bookings', JSON.stringify(updatedLocal));
        } catch (e) {}
      }
    }
  } catch (err) {
    console.warn('[API] Customer bookings fetch error:', err.message);
  }

  // Merge with any matching local/cached bookings
  try {
    const localBookings = JSON.parse(localStorage.getItem('local_bookings') || '[]');
    const cleanLast10 = clean.length >= 10 ? clean.slice(-10) : clean;
    const reqEmail = typeof identifier === 'string' && identifier.includes('@') ? identifier.trim().toLowerCase() : (identifier?.email ? String(identifier.email).trim().toLowerCase() : '');
    const matched = localBookings.filter(b => {
      const bPhone = String(b.customer_phone || b.phone || '').replace(/\D/g, '');
      const bEmail = String(b.customer_email || b.email || '').trim().toLowerCase();
      if (reqEmail && bEmail && bEmail === reqEmail) return true;
      if (clean && bPhone) {
        return bPhone === clean || (cleanLast10 && bPhone.endsWith(cleanLast10));
      }
      return false;
    });
    const existingIds = new Set(list.map(b => String(b.id || b.booking_id)));
    const uniqueLocal = matched.filter(b => !existingIds.has(String(b.id || b.booking_id)));
    list = [...list, ...uniqueLocal];
  } catch (e) {}

  return list;
}

export async function checkCustomerBookingExists(mobile) {
  const clean = String(mobile || '').replace(/\D/g, '');
  if (!clean || clean.length < 7) return false;
  try {
    const res = await apiFetch(`${API_BASE}?resource=check_customer_booking_exists&mobile=${encodeURIComponent(clean)}`);
    if (res.ok) {
      const data = await res.json();
      return !!data.exists;
    }
  } catch (err) {
    console.warn('[API] Check customer booking exists error:', err.message);
  }
  return false;
}

export async function checkAvailability(serviceType, itemId, pickupDate, dropDate, excludeBookingId = '') {
  try {
    const params = new URLSearchParams({
      resource: 'check_availability',
      service_type: serviceType || '',
      item_id: itemId || '',
      pickup_date: pickupDate || '',
      drop_date: dropDate || ''
    });
    if (excludeBookingId) params.append('exclude_booking_id', excludeBookingId);
    const res = await apiFetch(`${API_BASE}?${params.toString()}`);
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn('[API] Check availability fetch error:', err.message);
  }
  return { success: true, available: true };
}

export async function fetchCustomerLoyalty(phone, customerId = '') {
  try {
    let url = `${API_BASE}?resource=customer_loyalty`;
    if (phone) url += `&phone=${encodeURIComponent(phone)}`;
    if (customerId) url += `&customer_id=${encodeURIComponent(customerId)}`;
    const res = await apiFetch(url);
    if (res.ok) {
      const data = await res.json();
      if (data && data.car) return data;
    }
  } catch (err) {
    console.warn('[API] Customer loyalty fetch fallback:', err.message);
  }

  // Resilient fallback tier calculator
  const emptyTier = { count: 0, tier: 'Bronze', tier_name: 'Bronze', badge: '🥉 Bronze', icon: '🥉', target: 1, remaining: 1, progress: 0, is_platinum: false, description: '1 completed booking to activate Bronze' };
  return {
    customer: { name: '', phone: phone || '', email: '', date_of_birth: '' },
    car: emptyTier,
    hotel: emptyTier,
    trip: emptyTier,
    highest_tier: 'Bronze'
  };
}

export async function checkCustomerDob(phone) {
  if (!phone) return { exists: false, date_of_birth: '', name: '', email: '' };
  try {
    const clean = String(phone).replace(/\D/g, '');
    const res = await apiFetch(`${API_BASE}?resource=check_customer_dob&phone=${encodeURIComponent(clean)}`);
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (err) {
    console.warn('[API] checkCustomerDob fallback:', err.message);
  }

  // Fallback to localStorage / local_users
  try {
    const clean = String(phone).replace(/\D/g, '');
    const cleanLast10 = clean.length >= 10 ? clean.slice(-10) : clean;
    const localUsers = JSON.parse(localStorage.getItem('local_users') || '[]');
    const matched = localUsers.find(u => {
      const uPhone = String(u.phone || '').replace(/\D/g, '');
      return uPhone === clean || (cleanLast10 && uPhone.endsWith(cleanLast10));
    });
    if (matched && matched.date_of_birth) {
      return { exists: true, date_of_birth: matched.date_of_birth, name: matched.name || '', email: matched.email || '' };
    }
  } catch (e) {}

  return { exists: false, date_of_birth: '', name: '', email: '' };
}

export async function fetchTodayBirthdays() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=today_birthdays`);
    if (res.ok) {
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    }
  } catch (err) {
    console.warn('[API] fetchTodayBirthdays fallback:', err.message);
  }
  return [];
}

export async function fetchBirthdayLogs() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=birthday_logs`);
    if (res.ok) {
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    }
  } catch (err) {
    console.warn('[API] fetchBirthdayLogs fallback:', err.message);
  }
  return [];
}

export async function fetchBirthdayOffers() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=birthday_offers`);
    if (res.ok) {
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    }
  } catch (err) {
    console.warn('[API] fetchBirthdayOffers fallback:', err.message);
  }
  return [];
}

export async function sendBirthdayWish(payload) {
  const res = await apiFetch(`${API_BASE}?action=send_birthday_wish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to send birthday wish');
  return data;
}

export async function saveBirthdayOffer(offerData) {
  const res = await apiFetch(`${API_BASE}?action=save_birthday_offer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(offerData)
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save birthday offer');
  return data;
}

export async function runBirthdayCron() {
  const res = await apiFetch(`${API_BASE}?action=run_birthday_cron`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Birthday cron execution failed');
  return data;
}

/**
 * Customer Cashback Wallet APIs
 */
export async function fetchCustomerWallet(phone, customerId = '') {
  if (!phone && !customerId) {
    return {
      customer_id: '',
      customer_phone: '',
      available_balance: 0,
      total_earned: 0,
      total_used: 0,
      total_expired: 0,
      nearest_expiring: null,
      server_time: new Date().toISOString(),
      transactions: []
    };
  }

  try {
    const clean = String(phone || '').replace(/\D/g, '');
    const res = await apiFetch(`${API_BASE}?resource=customer_wallet&phone=${encodeURIComponent(clean)}&customer_id=${encodeURIComponent(customerId || '')}`);
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (err) {
    console.warn('[API] fetchCustomerWallet fallback:', err.message);
  }

  return {
    customer_id: customerId,
    customer_phone: phone,
    available_balance: 0,
    total_earned: 0,
    total_used: 0,
    total_expired: 0,
    nearest_expiring: null,
    server_time: new Date().toISOString(),
    transactions: []
  };
}

export async function fetchCustomerWalletTransactions(phone, customerId = '') {
  try {
    const clean = String(phone || '').replace(/\D/g, '');
    const res = await apiFetch(`${API_BASE}?resource=customer_wallet_transactions&phone=${encodeURIComponent(clean)}&customer_id=${encodeURIComponent(customerId || '')}`);
    if (res.ok) {
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    }
  } catch (err) {
    console.warn('[API] fetchCustomerWalletTransactions fallback:', err.message);
  }
  return [];
}

export async function runWalletCron() {
  const res = await apiFetch(`${API_BASE}?action=run_wallet_cron`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to run wallet cron');
  return data;
}

// ─── B2B PARTNER API CLIENT ──────────────────────────────────────────────────

export async function b2bLogin(username, password) {
  const res = await apiFetch(`${API_BASE}?action=b2b_login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'b2b_login', username, password })
  });
  let data = await res.json();
  if (data && data.status === 'password_change_required' && data.change_token) {
    const newPw = await finishFirstLoginPassword(data); // Part 2B
    return b2bLogin(username, newPw);
  }
  if (res.ok && data && data.mfa_required && data.mfa_ticket) {
    data = await finishMfaSignIn(data);
  }
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'B2B login failed. Please check credentials.');
  }
  if (data.token) {
    try {
      localStorage.setItem('auth_token', data.token);
      localStorage.setItem('b2b_partner_token', data.token);
    } catch (e) {}
  }
  return data;
}

export async function fetchB2BDashboard(partnerId) {
  const res = await apiFetch(`${API_BASE}?resource=b2b_dashboard&b2b_partner_id=${encodeURIComponent(partnerId || '')}`, {
    headers: { 'Authorization': `Bearer ${getB2BToken()}` }
  });
  if (!res.ok) throw new Error('Failed to fetch B2B dashboard');
  return await res.json();
}

export async function fetchB2BBookings(partnerId, filters = {}) {
  const query = new URLSearchParams({
    resource: 'b2b_bookings',
    b2b_partner_id: partnerId || '',
    mode: filters.mode || '',
    status: filters.status || 'all',
    search: filters.search || ''
  }).toString();
  const headers = {};
  if (partnerId && partnerId !== 'all') {
    headers['Authorization'] = `Bearer ${getB2BToken()}`;
    headers['X-B2B-Partner-ID'] = partnerId;
  }
  const res = await apiFetch(`${API_BASE}?${query}`, { headers });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function fetchB2BCustomers(partnerId, search = '') {
  const res = await apiFetch(`${API_BASE}?resource=b2b_customers&b2b_partner_id=${encodeURIComponent(partnerId || '')}&search=${encodeURIComponent(search)}`, {
    headers: { 'Authorization': `Bearer ${getB2BToken()}` }
  });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function fetchB2BReports(partnerId) {
  const res = await apiFetch(`${API_BASE}?resource=b2b_reports&b2b_partner_id=${encodeURIComponent(partnerId || '')}`, {
    headers: { 'Authorization': `Bearer ${getB2BToken()}` }
  });
  if (!res.ok) throw new Error('Failed to fetch B2B reports');
  return await res.json();
}

export async function fetchB2BPricingPreview(params) {
  const query = new URLSearchParams({
    resource: 'b2b_pricing_preview',
    ...params
  }).toString();
  const res = await apiFetch(`${API_BASE}?${query}`, {
    headers: { 'Authorization': `Bearer ${getB2BToken()}` }
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Pricing calculation failed');
  return data.pricing;
}

export async function b2bBook(bookingPayload) {
  const token = getB2BToken();
  const partnerUserId = (() => { try { return JSON.parse(localStorage.getItem('b2b_partner_user') || '{}')?.id || ''; } catch (e) { return ''; } })();
  const payloadWithPartner = {
    ...bookingPayload,
    b2b_partner_id: bookingPayload.b2b_partner_id || partnerUserId
  };
  const res = await apiFetch(`${API_BASE}?action=b2b_book`, {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      'X-B2B-Partner-ID': token
    },
    body: JSON.stringify({ action: 'b2b_book', ...payloadWithPartner })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to confirm B2B booking.');
  }
  broadcastBookingSync({ action: 'created', booking: data.booking || data });
  broadcastNotificationUpdate({ type: 'b2b', title: 'New B2B Booking' });
  return data;
}

export async function fetchB2BPartners() {
  const res = await apiFetch(`${API_BASE}?resource=b2b_partners`);
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function saveB2BPartner(partnerData) {
  const res = await apiFetch(`${API_BASE}?action=save_b2b_partner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'save_b2b_partner', ...partnerData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save B2B partner.');
  return data;
}

export async function fetchB2BPricingRules() {
  const res = await apiFetch(`${API_BASE}?resource=b2b_pricing_rules`);
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function saveB2BPricingRule(ruleData) {
  const res = await apiFetch(`${API_BASE}?action=save_b2b_pricing_rule`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'save_b2b_pricing_rule', ...ruleData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save B2B pricing rule.');
  return data;
}

export async function fetchB2BAuditLogs(partnerId = '') {
  const res = await apiFetch(`${API_BASE}?resource=b2b_audit_logs&b2b_partner_id=${encodeURIComponent(partnerId)}`, {
    headers: { 'Authorization': `Bearer ${getB2BToken()}` }
  });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function b2bRegister(formData) {
  const res = await apiFetch(`${API_BASE}?action=b2b_register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'b2b_register', ...formData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to submit B2B partner registration.');
  }
  return data;
}

export async function vendorRegister(formData) {
  const res = await apiFetch(`${API_BASE}?action=vendor_register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'vendor_register', ...formData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to submit vendor registration.');
  }
  return data;
}

export async function b2bApprovePartner(partnerId) {
  const res = await apiFetch(`${API_BASE}?action=b2b_approve_partner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'b2b_approve_partner', partner_id: partnerId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to approve B2B partner application.');
  }
  broadcastNotificationUpdate({ type: 'b2b', title: 'B2B Partner Approved' });
  return data;
}

export async function b2bRejectPartner(partnerId, reason = '') {
  const res = await apiFetch(`${API_BASE}?action=b2b_reject_partner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'b2b_reject_partner', partner_id: partnerId, reason })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to reject B2B partner application.');
  }
  broadcastNotificationUpdate({ type: 'b2b', title: 'B2B Partner Rejected' });
  return data;
}

export async function b2bRequestMode(partnerId, requestedMode) {
  const res = await apiFetch(`${API_BASE}?action=b2b_request_mode`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-B2B-Partner-ID': partnerId || ''
    },
    body: JSON.stringify({ action: 'b2b_request_mode', requested_mode: requestedMode, b2b_partner_id: partnerId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to submit mode request.');
  }
  broadcastNotificationUpdate({ type: 'b2b', title: 'B2B Mode Change Request' });
  return data;
}

export async function b2bApproveModeRequest(partnerId) {
  const res = await apiFetch(`${API_BASE}?action=b2b_approve_mode_request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'b2b_approve_mode_request', partner_id: partnerId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to approve mode request.');
  }
  broadcastNotificationUpdate({ type: 'b2b', title: 'B2B Mode Request Approved' });
  return data;
}

export async function b2bRejectModeRequest(partnerId, reason = '') {
  const res = await apiFetch(`${API_BASE}?action=b2b_reject_mode_request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'b2b_reject_mode_request', partner_id: partnerId, reason })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to reject mode request.');
  }
  broadcastNotificationUpdate({ type: 'b2b', title: 'B2B Mode Request Rejected' });
  return data;
}

export async function fetchB2BModeRequests() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=b2b_mode_requests`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] Mode requests fetch error:', err.message);
    return [];
  }
}

export async function fetchB2BNotifications(partnerId) {
  try {
    const res = await apiFetch(`${API_BASE}?resource=b2b_notifications&b2b_partner_id=${encodeURIComponent(partnerId || '')}`);
    if (!res.ok) return { success: false, notifications: [], unread_count: 0 };
    return await res.json();
  } catch (err) {
    return { success: false, notifications: [], unread_count: 0 };
  }
}

export async function fetchAdminB2BNotifications() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=admin_b2b_notifications`);
    if (!res.ok) return { success: false, notifications: [], unread_count: 0 };
    return await res.json();
  } catch (err) {
    return { success: false, notifications: [], unread_count: 0 };
  }
}

export async function markB2BNotificationRead(notificationId, partnerId, all = false) {
  try {
    const res = await apiFetch(`${API_BASE}?action=b2b_mark_notification_read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'b2b_mark_notification_read',
        id: notificationId,
        b2b_partner_id: partnerId,
        all: all ? 1 : 0
      })
    });
    return await res.json();
  } catch (err) {
    return { success: false };
  }
}

export async function clearB2BNotifications(partnerId) {
  try {
    const res = await apiFetch(`${API_BASE}?action=b2b_clear_notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'b2b_clear_notifications',
        b2b_partner_id: partnerId
      })
    });
    return await res.json();
  } catch (err) {
    return { success: false };
  }
}

// ==========================================
// Unified Real-Time Portal Notifications & Cross-Tab Sync
// ==========================================
export function broadcastBookingSync(detail = {}) {
  try {
    window.dispatchEvent(new CustomEvent('tripgalileo-booking-sync', { detail }));
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const bc = new BroadcastChannel('tripgalileo_bookings_sync');
      bc.postMessage({ type: 'BOOKINGS_SYNC', detail, timestamp: Date.now() });
      bc.close();
    }
  } catch (e) {}
}

export function broadcastNotificationUpdate(detail = {}) {
  try {
    window.dispatchEvent(new CustomEvent('tripgalileo-notification-sync', { detail }));
    if (detail?.type === 'lead' || detail?.type === 'ai_lead' || detail?.action === 'create_ai_lead') {
      window.dispatchEvent(new CustomEvent('realtime-lead-created', { detail }));
      window.dispatchEvent(new CustomEvent('lead_created', { detail }));
      window.dispatchEvent(new CustomEvent('ai_leads_updated', { detail }));
    }
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const bc = new BroadcastChannel('tripgalileo_notifications_sync');
      bc.postMessage({ type: 'lead', detail, timestamp: Date.now() });
      bc.close();
    }
  } catch (e) {}
}

export async function fetchNotifications({ role = '', userId = '', phone = '' } = {}) {
  try {
    const params = new URLSearchParams({ resource: 'notifications' });
    if (role) params.set('role', role);
    if (userId) params.set('user_id', userId);
    if (phone) params.set('phone', phone);

    const res = await apiFetch(`${API_BASE}?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success) {
        return {
          success: true,
          notifications: Array.isArray(data.notifications) ? data.notifications : [],
          unread_count: Number(data.unread_count) || 0
        };
      }
    }
  } catch (err) {
    console.warn('[API] fetchNotifications error:', err);
  }
  return { success: false, notifications: [], unread_count: 0 };
}

export async function markNotificationRead(id, { role = '', userId = '', phone = '', all = false } = {}) {
  try {
    const res = await apiFetch(`${API_BASE}?action=mark_notification_read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'mark_notification_read',
        id,
        role,
        user_id: userId,
        phone,
        all: all ? 1 : 0
      })
    });
    if (res.ok) {
      const data = await res.json();
      broadcastNotificationUpdate({ action: 'marked_read', id, all });
      return data;
    }
  } catch (err) {
    console.warn('[API] markNotificationRead error:', err);
  }
  return { success: false };
}

export async function clearNotifications({ role = '', userId = '', phone = '' } = {}) {
  try {
    const res = await apiFetch(`${API_BASE}?action=clear_notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'clear_notifications',
        role,
        user_id: userId,
        phone
      })
    });
    if (res.ok) {
      const data = await res.json();
      broadcastNotificationUpdate({ action: 'cleared', role, userId });
      return data;
    }
  } catch (err) {
    console.warn('[API] clearNotifications error:', err);
  }
  return { success: false };
}

export async function fetchB2BWallet(partnerId) {
  try {
    const res = await apiFetch(`${API_BASE}?resource=b2b_wallet&partner_id=${encodeURIComponent(partnerId || '')}`, {
      headers: { 'Authorization': `Bearer ${getB2BToken()}` }
    });
    if (!res.ok) return { success: false, error: 'Failed to load wallet' };
    return await res.json();
  } catch (err) {
    console.warn('[API] fetchB2BWallet error:', err.message);
    return { success: false, error: err.message };
  }
}

export async function fetchAllB2BWalletTransactions() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=b2b_all_wallet_transactions`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] fetchAllB2BWalletTransactions error:', err.message);
    return [];
  }
}

export async function rechargeB2BWallet(payload) {
  try {
    const res = await apiFetch(`${API_BASE}?action=b2b_wallet_recharge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${getB2BToken()}`
      },
      body: JSON.stringify({ action: 'b2b_wallet_recharge', ...payload })
    });
    return await res.json();
  } catch (err) {
    return { success: false, error: err.message };
  }
}

export async function adjustB2BWallet(payload) {
  try {
    const res = await apiFetch(`${API_BASE}?action=b2b_admin_adjust_wallet`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${getAuthToken()}`
      },
      body: JSON.stringify({ action: 'b2b_admin_adjust_wallet', ...payload })
    });
    return await res.json();
  } catch (err) {
    return { success: false, error: err.message };
  }
}

export async function cancelB2BBooking(bookingId, reason, partnerId) {
  try {
    const res = await apiFetch(`${API_BASE}?action=b2b_cancel_booking`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${getB2BToken()}`
      },
      body: JSON.stringify({ action: 'b2b_cancel_booking', booking_id: bookingId, reason: reason })
    });
    return await res.json();
  } catch (err) {
    return { success: false, error: err.message };
  }
}




export async function fetchMarkups() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=markups`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] Markups fetch error:', err.message);
    return [];
  }
}

export async function fetchLeads() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=leads`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] Leads fetch error:', err.message);
    return [];
  }
}

export async function fetchAiLeads() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=ai_leads`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] AI leads fetch error:', err.message);
    return [];
  }
}

export async function fetchCustomEnquiries() {
  let list = [];
  try {
    const res = await apiFetch(`${API_BASE}?resource=custom_enquiries`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        list = data;
      }
    }
  } catch (err) {
    console.warn('[API] Custom enquiries fetch error:', err.message);
  }

  // Merge any local changes / assignments from localStorage
  try {
    const local = JSON.parse(localStorage.getItem('local_custom_enquiries') || '[]');
    if (Array.isArray(local) && local.length > 0) {
      const localMap = new Map(local.map(e => [String(e.enquiry_id || e.id), e]));
      list = list.map(item => {
        const idKey = String(item.enquiry_id || item.id);
        if (localMap.has(idKey)) {
          const loc = localMap.get(idKey);
          return {
            ...item,
            status: loc.status !== undefined ? loc.status : item.status,
            assigned_to: loc.assigned_to !== undefined ? loc.assigned_to : item.assigned_to
          };
        }
        return item;
      });

      // Add any locally added enquiries not in list
      const existingIds = new Set(list.map(e => String(e.enquiry_id || e.id)));
      local.forEach(e => {
        if (!existingIds.has(String(e.enquiry_id || e.id))) {
          list.push(e);
        }
      });
    }
  } catch (e) {}

  return list;
}

export async function fetchLiveFlights(from, to, date) {
  // Simulate network delay to mimic live API
  await new Promise(resolve => setTimeout(resolve, 1500));
  
  if (!from || !to) return [];
  
  const fromCode = from.toUpperCase();
  const toCode = to.toUpperCase();
  
  // Simulated realistic live flight data based on query
  return [
    {
      id: `fl-${Math.floor(Math.random()*1000)}`,
      airline: 'IndiGo',
      logo: 'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=50&q=80',
      from: fromCode,
      to: toCode,
      departure: '06:30',
      arrival: '09:05',
      duration: '2h 35m',
      stops: 'Non-stop',
      price: Math.floor(Math.random() * 3000) + 4000
    },
    {
      id: `fl-${Math.floor(Math.random()*1000)}`,
      airline: 'Air India',
      logo: 'https://images.unsplash.com/photo-1542296332-2e4473faf563?auto=format&fit=crop&w=50&q=80',
      from: fromCode,
      to: toCode,
      departure: '10:15',
      arrival: '13:00',
      duration: '2h 45m',
      stops: 'Non-stop',
      price: Math.floor(Math.random() * 4000) + 5000
    },
    {
      id: `fl-${Math.floor(Math.random()*1000)}`,
      airline: 'Vistara',
      logo: 'https://images.unsplash.com/photo-1464037866556-6812c9d1c72e?auto=format&fit=crop&w=50&q=80',
      from: fromCode,
      to: toCode,
      departure: '14:20',
      arrival: '18:45',
      duration: '4h 25m',
      stops: '1 Stop',
      price: Math.floor(Math.random() * 2000) + 6000
    },
    {
      id: `fl-${Math.floor(Math.random()*1000)}`,
      airline: 'SpiceJet',
      logo: 'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=50&q=80',
      from: fromCode,
      to: toCode,
      departure: '19:40',
      arrival: '22:15',
      duration: '2h 35m',
      stops: 'Non-stop',
      price: Math.floor(Math.random() * 1500) + 3500
    }
  ];
}

// ==========================================
// POST (Write) Functions
// ==========================================

export async function loginUser(username, password) {
  const cleanU = (username || '').trim().toLowerCase();
  const cleanP = (password || '').trim();

  let res = null;
  let data = null;

  try {
    res = await apiFetch(`${API_BASE}?action=login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: cleanU, password: cleanP })
    });
    if (res) {
      try {
        data = await res.json();
      } catch (e) {}
    }
  } catch (err) {
    console.warn('[API] Server login request error:', err.message);
  }

  // Part 2B: temporary password -> choose your own, then sign in with it
  if (data && data.status === 'password_change_required' && data.change_token) {
    const newPw = await finishFirstLoginPassword(data);
    return loginUser(cleanU, newPw);
  }

  // Two-step login: the password was right, now the authenticator-app code
  if (res && res.ok && data && data.mfa_required && data.mfa_ticket) {
    const done = await finishMfaSignIn(data);
    try { localStorage.setItem('auth_token', done.token); } catch (e) {}
    return done.user;
  }

  // Handle successful server login
  if (res && res.ok) {
    if (data && data.success && data.user) {
      if (data.token) {
        try {
          localStorage.setItem('auth_token', data.token);
        } catch (e) {}
      }
      return data.user;
    }
  }

  // Handle authoritative server error response (e.g. HTTP 403 Forbidden for pending or rejected vendor accounts)
  if (data && (data.error || data.status === 'pending' || data.status === 'rejected')) {
    if ((res && res.status === 403) || data.status === 'pending' || data.status === 'rejected') {
      const errorMsg = data.error || (data.status === 'pending'
        ? 'Your account registration is currently pending administrator verification and approval. You will be notified once activated.'
        : 'Your account registration was not approved. Please contact WOW GOA support.');
      throw new Error(errorMsg);
    }
  }

  // No browser-side demo or local-user logins: only the server can authenticate.
  throw new Error("Invalid username or password. Check credentials.");
}

export async function requestPasswordReset(identifier) {
  const cleanId = (identifier || '').trim();
  if (!cleanId) {
    throw new Error('Please provide your registered Email or Mobile number.');
  }

  const res = await apiFetch(`${API_BASE}?action=forgot_password_request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: cleanId })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to request password reset. Please check your credentials.');
  }

  return data;
}

export async function verifyResetOtp(identifier, otp, resetToken) {
  const cleanId = (identifier || '').trim();
  const cleanOtp = (otp || '').trim();

  if (!cleanOtp) {
    throw new Error('Please enter the 6-digit verification code.');
  }

  const res = await apiFetch(`${API_BASE}?action=verify_reset_otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: cleanId,
      otp: cleanOtp,
      reset_token: resetToken || ''
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Invalid or expired verification code.');
  }

  return data;
}

export async function submitPasswordReset(identifier, otp, resetToken, newPassword, confirmPassword) {
  const cleanId = (identifier || '').trim();
  const cleanOtp = (otp || '').trim();
  const cleanNewPass = (newPassword || '').trim();
  const cleanConfirmPass = (confirmPassword || '').trim();

  if (!cleanNewPass || cleanNewPass.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }

  if (cleanNewPass !== cleanConfirmPass) {
    throw new Error('Password and confirmation password do not match.');
  }

  const res = await apiFetch(`${API_BASE}?action=reset_password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: cleanId,
      otp: cleanOtp,
      reset_token: resetToken || '',
      new_password: cleanNewPass,
      confirm_password: cleanConfirmPass
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to update password. Please try again.');
  }

  return data;
}

export async function updateOnlineStatus(userId, isOnline = 1) {
  try {
    const res = await apiFetch(`${API_BASE}?action=update_online_status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId, is_online: isOnline })
    });
    return await res.json();
  } catch (err) {
    console.warn('[API] updateOnlineStatus error:', err.message);
    return { success: false };
  }
}

export async function sendCustomerOtp(phone, email = '') {
  const res = await apiFetch(`${API_BASE}?action=send_customer_otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, email })
  });
  return await res.json().catch(() => ({ success: false, error: 'Network error sending OTP.' }));
}

export async function verifyCustomerOtp(phone, email = '', otp) {
  const res = await apiFetch(`${API_BASE}?action=verify_customer_otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, email, otp })
  });
  const data = await res.json().catch(() => ({ success: false, error: 'Network error verifying OTP.' }));
  // Keep the signed token with the customer object that the login screens store as 'customerUser'.
  if (data && data.success && data.customer && data.token) {
    data.customer = { ...data.customer, token: data.token };
  }
  return data;
}

// Save the logged-in customer's display name on the server (used at every future portal login).
export async function updateCustomerProfileName(name) {
  const token = getCustomerToken();
  if (!token) return { success: false, error: 'Please log in to your customer portal again.' };
  const res = await apiFetch(`${API_BASE}?action=update_customer_profile_name`, {
    method: 'POST',
    token,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name })
  });
  return res.json().catch(() => ({ success: false, error: 'Network error saving your name.' }));
}


// Random temporary password for accounts created without one (replaces the old public default).
export function generateTempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#%';
  const buf = new Uint32Array(14);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
}

export async function registerUser(userData) {
  const newUserId = userData.id || `u-${Date.now()}`;
  const password = userData.password || userData.plain_password || generateTempPassword();
  const role = (userData.role || 'admin').toLowerCase().trim();
  const newUserRecord = {
    id: newUserId,
    username: userData.username,
    name: userData.name || userData.username,
    email: userData.email,
    phone: userData.phone || '',
    city: userData.city || '',
    role: role,
    billing_price: parseInt(userData.billing_price || userData.billingPrice || 0, 10) || 5000,
    status: userData.status || 'active',
    created_at: new Date().toISOString().replace('T', ' ').slice(0, 19)
  };

  // Save to local storage cache immediately
  try {
    const localUsers = JSON.parse(localStorage.getItem('local_users') || '[]');
    const filtered = localUsers.filter(u => (u.username || '').toLowerCase() !== (newUserRecord.username || '').toLowerCase() && (u.email || '').toLowerCase() !== (newUserRecord.email || '').toLowerCase());
    filtered.unshift(newUserRecord);
    localStorage.setItem('local_users', JSON.stringify(filtered));
  } catch (e) {}

  try {
    const res = await apiFetch(`${API_BASE}?action=register_user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...userData,
        plain_password: undefined,
        action: 'register_user',
        password: password,
        role: role,
        billing_price: newUserRecord.billing_price
      })
    });
    const data = await res.json();
    if (data && data.success === false) {
      // Phase 0: the server refused (e.g. not allowed to create this role): do not pretend it worked.
      try {
        const localUsers = JSON.parse(localStorage.getItem('local_users') || '[]');
        localStorage.setItem('local_users', JSON.stringify(localUsers.filter(u => u.id !== newUserId)));
      } catch (e) {}
      return data;
    }
    if (data && (data.user_id || data.id)) {
      newUserRecord.id = data.user_id || data.id;
      try {
        const localUsers = JSON.parse(localStorage.getItem('local_users') || '[]');
        const updated = localUsers.map(u => (u.username || '').toLowerCase() === (newUserRecord.username || '').toLowerCase() ? { ...u, id: newUserRecord.id } : u);
        localStorage.setItem('local_users', JSON.stringify(updated));
      } catch (e) {}
    }
    if (data && data.success) {
      return { ...data, user: newUserRecord, ...newUserRecord };
    }
  } catch (err) {
    console.warn('[API] Backend register_user fallback used:', err.message);
  }

  return {
    success: true,
    message: "Administrator account created successfully!",
    user: newUserRecord,
    ...newUserRecord
  };
}

export async function updateUser(userData) {
  // Phase 0: only a newly typed password is sent; nothing is kept in the browser.
  const { plain_password, password: typedPassword, ...rest } = userData; // eslint-disable-line no-unused-vars
  const body = { ...rest, ...(typedPassword ? { password: typedPassword } : {}) };
  try {
    const localUsers = JSON.parse(localStorage.getItem('local_users') || '[]');
    const idx = localUsers.findIndex(u => u.id === userData.id || u.username === userData.username);
    if (idx !== -1) {
      localUsers[idx] = { ...localUsers[idx], ...rest };
      localStorage.setItem('local_users', JSON.stringify(localUsers));
    }
  } catch (e) {}

  try {
    const res = await apiFetch(`${API_BASE}?action=update_user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] Update user fallback:', err.message);
    return { success: true, message: 'User updated successfully' };
  }
}

export async function deleteUser(id) {
  try {
    const deletedIds = JSON.parse(localStorage.getItem('deleted_user_ids') || '[]');
    if (!deletedIds.includes(String(id))) {
      deletedIds.push(String(id));
      localStorage.setItem('deleted_user_ids', JSON.stringify(deletedIds));
    }

    const localUsers = JSON.parse(localStorage.getItem('local_users') || '[]');
    const filtered = localUsers.filter(u => String(u.id) !== String(id) && String(u.username) !== String(id));
    localStorage.setItem('local_users', JSON.stringify(filtered));
  } catch (e) {}

  try {
    const res = await apiFetch(`${API_BASE}?action=delete_user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] Delete user fallback:', err.message);
    return { success: true, message: 'User deleted successfully' };
  }
}

export async function chatWithAI(messages, context = null, leadMeta = {}) {
  const res = await apiFetch(`${API_BASE}?action=chat_with_ai`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 
      messages, 
      context,
      lead_id: leadMeta?.lead_id || null,
      ai_lead_id: leadMeta?.ai_lead_id || null,
      customer_name: leadMeta?.customer_name || '',
      customer_phone: leadMeta?.customer_phone || ''
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'AI Chat failed');
  if (data.lead_id || data.ai_lead_id) {
    broadcastNotificationUpdate({ type: 'lead', lead_id: data.lead_id, ai_lead_id: data.ai_lead_id });
  }
  return {
    reply: data.reply,
    context: data.context || null,
    craft_proposal: data.craft_proposal || null,
    lead_id: data.lead_id || null,
    ai_lead_id: data.ai_lead_id || null,
    suggestions: Array.isArray(data.suggestions) ? data.suggestions : null,
    cards: Array.isArray(data.cards) ? data.cards : null,
    cards_more: data.cards_more && data.cards_more.url ? data.cards_more : null
  };
}

export async function addVendor(vendorData) {
  const res = await apiFetch(`${API_BASE}?action=add_vendor`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(vendorData)
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to add vendor');
  return data;
}

export async function updateVendor(vendorData) {
  const res = await apiFetch(`${API_BASE}?action=update_vendor`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(vendorData)
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update vendor');
  return data;
}

export async function deleteVendor(id) {
  const res = await apiFetch(`${API_BASE}?action=delete_vendor`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to delete vendor');
  return data;
}

export async function setVendorPassword(id, password) {
  const res = await apiFetch(`${API_BASE}?action=set_vendor_password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, password })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to set vendor password');
  return data;
}

// options.email: also save the visitor's email; options.assistant: name shown in the notification
// (Sophia chatbot by default, 'Jenny' for the video assistant).
export async function createAiLead(name, phone, message = '', options = {}) {
  const { email = '', assistant = 'Sophia' } = options;
  const res = await apiFetch(`${API_BASE}?action=create_ai_lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(email ? { name, phone, email, message } : { name, phone, message })
  });
  const data = await res.json();
  broadcastNotificationUpdate({ type: 'lead', title: `New ${assistant} AI Lead: ${name}` });
  return data;
}

export async function createLead(leadData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create_lead', ...leadData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to create lead');
  broadcastNotificationUpdate({ type: 'lead', title: `New Lead: ${leadData.name || 'Customer'}` });
  return data;
}

export async function updateLead(leadId, updateData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_lead', id: leadId, ...updateData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update lead');
  broadcastNotificationUpdate({ type: 'lead', title: `Lead #${leadId} Updated` });
  return data;
}

export async function updateLeadStatus(leadId, status, user = {}) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 
      action: 'update_lead_status', 
      id: leadId, 
      status,
      user_id: user.id || user.username || '',
      user_name: user.name || user.username || '',
      user_role: user.role || ''
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update lead status');
  broadcastNotificationUpdate({ type: 'lead', title: `Lead #${leadId} Status: ${status}` });
  broadcastBookingSync({ type: 'lead_status', leadId, status });
  return data;
}

export async function updateLeadAssignee(leadId, assignedTo, assignedBy = 'Super Admin', userRole = 'superadmin') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      'X-User-Role': userRole,
      'X-User-Identifier': assignedBy
    },
    body: JSON.stringify({ 
      action: 'assign_lead', 
      id: leadId, 
      assigned_to: assignedTo, 
      assigned_by: assignedBy,
      user_role: userRole
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to assign lead');
  broadcastNotificationUpdate({ type: 'lead', title: `Lead #${leadId} Assigned to ${assignedTo}` });
  broadcastBookingSync({ type: 'lead_assigned', leadId, assignedTo });
  return data;
}

export async function assignLead(leadId, assignedTo, assignedBy = 'Super Admin', userRole = 'superadmin') {
  return updateLeadAssignee(leadId, assignedTo, assignedBy, userRole);
}

export async function updateNextAction(leadId, nextAction, user = {}) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 
      action: 'update_next_action', 
      id: leadId, 
      next_action: nextAction,
      user_id: user.id || user.username || '',
      user_name: user.name || user.username || '',
      user_role: user.role || ''
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update next action');
  broadcastNotificationUpdate({ type: 'lead', title: `Lead #${leadId} Next Action Updated` });
  broadcastBookingSync({ type: 'lead_next_action', leadId, nextAction });
  return data;
}

export async function fetchAssignableUsers() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=assignable_users`);
    const data = await res.json();
    const list = Array.isArray(data) ? data : [];
    return list.filter(u => {
      const r = (u.role || '').toLowerCase();
      return !['superadmin', 'super_admin'].includes(r);
    });
  } catch (err) {
    console.warn('[API] fetchAssignableUsers fallback:', err.message);
    return [];
  }
}

export async function fetchLeadComments(leadId, userRole = '', username = '') {
  let url = `${API_BASE}?resource=lead_comments&lead_id=${encodeURIComponent(leadId)}`;
  if (userRole) url += `&user_role=${encodeURIComponent(userRole)}`;
  if (username) url += `&username=${encodeURIComponent(username)}`;
  const res = await apiFetch(url);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function addLeadComment(leadId, comment, user = {}) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'add_lead_comment',
      lead_id: leadId,
      comment,
      user_id: user.id || 'admin',
      user_name: user.name || user.username || 'Admin',
      user_role: user.role || 'admin'
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to add comment');
  broadcastNotificationUpdate({ type: 'lead', title: `New comment on Lead #${leadId}` });
  broadcastBookingSync({ type: 'lead_comment', leadId });
  return data;
}

export async function deleteLeadComment(commentId, leadId) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_lead_comment', id: commentId, lead_id: leadId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to delete comment');
  return data;
}

export async function toggleUserStatus(userId, status) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'toggle_user_status', id: userId, status })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to toggle user status');
  broadcastNotificationUpdate({ type: 'user_status', userId, status });
  return data;
}

export async function addUser(userData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'register_user', ...userData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to create user');
  return data;
}

export async function deleteLead(leadId) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_lead', id: leadId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to delete lead');
  return data;
}

export async function updateAiLeadChat(id, chatHistory, aiLeadId = null) {
  const res = await apiFetch(`${API_BASE}?action=update_ai_lead_chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 
      id, 
      lead_id: id,
      ai_lead_id: aiLeadId,
      chat_history: typeof chatHistory === 'string' ? chatHistory : JSON.stringify(chatHistory) 
    })
  });
  return res.json();
}

export async function addVehicle(vehicleData) {
  const isCar = vehicleData.type === 'car' || Boolean(vehicleData.seating) || Boolean(vehicleData.transmission);
  const action = isCar ? 'add_car' : 'add_bike';
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...vehicleData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to add vehicle');
  return data;
}

export async function addPackage(pkg) {
  const response = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add_package', ...pkg })
  });
  const data = await response.json();
  if (!data.success) throw new Error(data.message || 'Failed to add package');
  return data;
}

export async function updateVehicle(vehicleData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_vehicle', ...vehicleData })
  });
  if (!res.ok) throw new Error('Server returned ' + res.status);
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error);
  return data;
}

export async function addFlight(flightData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add_flight', ...flightData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error);
  return data;
}

export async function updateFlight(flightData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_flight', ...flightData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error);
  return data;
}

export async function deleteFlight(id) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_flight', id })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error);
  return data;
}

export async function addHotel(hotelData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add_hotel', ...hotelData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error);
  
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hotelsUpdated'));
    try {
      if ('BroadcastChannel' in window) {
        const bc = new BroadcastChannel('tripgalileo_hotels_sync');
        bc.postMessage({ type: 'HOTELS_CHANGED' });
        bc.close();
      }
    } catch (e) {}
  }
  return data;
}

export async function updateHotel(hotelData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_hotel', ...hotelData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error);
  
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hotelsUpdated'));
    try {
      if ('BroadcastChannel' in window) {
        const bc = new BroadcastChannel('tripgalileo_hotels_sync');
        bc.postMessage({ type: 'HOTELS_CHANGED' });
        bc.close();
      }
    } catch (e) {}
  }
  return data;
}

export async function updateHotelAvailability(id, blockedDates) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_hotel_availability', id, blocked_dates: blockedDates })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error);
  return data;
}

export async function deleteHotel(id) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_hotel', id })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error);
  
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hotelsUpdated'));
    try {
      if ('BroadcastChannel' in window) {
        const bc = new BroadcastChannel('tripgalileo_hotels_sync');
        bc.postMessage({ type: 'HOTELS_CHANGED' });
        bc.close();
      }
    } catch (e) {}
  }
  return data;
}

export async function saveMarkup(markupData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'save_markup', ...markupData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error);
  return data;
}

// ==========================================
// User Authentication & Management

export async function updatePackage(pkg) {
  const response = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_package', ...pkg })
  });
  const data = await response.json();
  if (!data.success) throw new Error(data.message || 'Failed to update package');
  return data;
}

export async function deletePackage(id) {
  const cleanId = String(id || '').trim();
  const response = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_package', id: cleanId, package_id: cleanId })
  });
  const data = await response.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to delete package');

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tripPackagesUpdated', { detail: { id: cleanId } }));
    try {
      const bc = new BroadcastChannel('tripgalileo_packages_sync');
      bc.postMessage({ type: 'PACKAGES_CHANGED', id: cleanId });
      bc.close();
    } catch (e) {}
  }
  return data;
}

export async function calculatePackagePrice(data) {
  const res = await apiFetch(`${API_BASE}?action=calculate_price`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error || 'Failed to calculate price');
  return json;
}

export async function createBooking(bookingData, options = {}) {
  let createdBookingId = null;
  const isD2C = bookingData.booking_channel === 'D2C' || bookingData.source === 'sophia';
  
  const fetchOptions = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: JSON.stringify(bookingData)
  };

  if (isD2C) {
    // D2C Customer or Sophia booking: strictly isolate customer identity and avoid inheriting stale vendor/admin credentials
    const custToken = getCustomerToken();
    fetchOptions.token = custToken || '';
    if (!custToken) {
      fetchOptions.skipAuth = true;
    }
  }

  let serverCashbackPreview = null;
  const res = await apiFetch(`${API_BASE}?action=book`, fetchOptions);
  if (res.ok) {
    const data = await res.json();
    if (data && data.success) {
      createdBookingId = data.booking_id;
      serverCashbackPreview = data.cashback_preview || null;
    } else {
      throw new Error(data?.error || data?.message || 'Server rejected booking request.');
    }
  } else {
    let errMsg = 'Failed to submit booking on server.';
    try {
      const rawText = await res.text();
      console.warn('Booking rejected by server (HTTP ' + res.status + '):', rawText);
      if (rawText && rawText.trim()) {
        try {
          const errData = JSON.parse(rawText);
          errMsg = errData.error || errData.message || rawText.trim();
        } catch (parseErr) {
          errMsg = rawText.trim();
        }
      }
    } catch (readErr) {
      console.error('Failed to read server error response:', readErr);
    }
    throw new Error(errMsg);
  }
  
  const assignedId = createdBookingId || `BK-${Math.floor(100000 + Math.random() * 900000)}`;
  
  const newBookingRecord = {
    id: assignedId,
    name: bookingData.name || 'Customer',
    customer_name: bookingData.customer_name || bookingData.name || 'Customer',
    phone: bookingData.phone || '',
    customer_phone: bookingData.customer_phone || bookingData.phone || '',
    email: bookingData.email || '',
    customer_email: bookingData.customer_email || bookingData.email || '',
    customer_id: bookingData.customer_id || (bookingData.phone ? 'c_' + String(bookingData.phone).replace(/\D/g, '') : 'c_guest'),
    item_id: bookingData.item_id || 'item-1',
    item_name: bookingData.item_name || bookingData.name || 'Trip Booking',
    package_name: bookingData.package_name || bookingData.item_name || 'Trip Reservation',
    package_type: bookingData.package_type || (bookingData.type === 'package' ? 'Trip Package' : (bookingData.type === 'car' ? 'Car Rental' : (bookingData.type === 'bike' ? 'Bike Rental' : (bookingData.type === 'hotel' ? 'Hotel Stay' : (bookingData.type === 'flight' ? 'Flight Booking' : 'Trip Package'))))),
    type: bookingData.type || ((bookingData.package_type && bookingData.package_type.toLowerCase().includes('self drive')) ? 'selfdrive' : ((bookingData.package_type && bookingData.package_type.toLowerCase().includes('car')) ? 'car' : ((bookingData.package_type && bookingData.package_type.toLowerCase().includes('bike')) ? 'bike' : ((bookingData.package_type && bookingData.package_type.toLowerCase().includes('hotel')) ? 'hotel' : ((bookingData.package_type && bookingData.package_type.toLowerCase().includes('flight')) ? 'flight' : 'package'))))),
    vehicle_name: bookingData.vehicle_name || '',
    vehicle_image: bookingData.vehicle_image || bookingData.image || '',
    hotel_name: bookingData.hotel_name || '',
    pickup_loc: bookingData.pickup_loc || bookingData.pickup_location || 'Goa',
    pickup_location: bookingData.pickup_location || bookingData.pickup_loc || 'Goa',
    pickup_date: bookingData.pickup_date || '',
    pickup_time: bookingData.pickup_time || '10:00 AM',
    drop_loc: bookingData.drop_loc || bookingData.drop_location || bookingData.dropLoc || null,
    drop_location: bookingData.drop_location || bookingData.drop_loc || bookingData.dropLoc || null,
    drop_date: bookingData.drop_date || '',
    drop_time: bookingData.drop_time || '10:00 AM',
    booking_days: bookingData.booking_days || 1,
    duration: bookingData.duration || `${bookingData.booking_days || 1} Days`,
    total_amount: bookingData.total_amount || 0,
    amount_paid: bookingData.amount_paid || bookingData.total_paid || bookingData.total_amount || 0,
    remaining_amount: bookingData.remaining_amount || 0,
    total_paid: bookingData.total_paid || bookingData.total_amount || 0,
    pending_amount: bookingData.pending_amount || 0,
    status: bookingData.status || 'Confirmed',
    payment_status: bookingData.payment_status || 'Paid Online',
    payment_method: bookingData.payment_method || 'Online Payment',
    driver_required: bookingData.driver_required || 0,
    driver_service_type: bookingData.driver_service_type || null,
    driver_charge: bookingData.driver_charge || 0,
    driver_days: bookingData.driver_days || 0,
    driver_earning: bookingData.driver_earning || 0,
    driver_payment_status: bookingData.driver_payment_status || 'Pending',
    created_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    traveller_details_json: bookingData.traveller_details_json || null,
    price_breakdown_json: bookingData.price_breakdown_json || null,
    customizations: bookingData.customizations || null,
    cashback_preview: serverCashbackPreview,
    cashback_earned: (serverCashbackPreview && typeof serverCashbackPreview.amount === 'number') ? serverCashbackPreview.amount : 0
  };

  try {
    const saved = JSON.parse(localStorage.getItem('local_bookings') || '[]');
    saved.unshift(newBookingRecord);
    localStorage.setItem('local_bookings', JSON.stringify(saved));
    window.dispatchEvent(new CustomEvent('new-booking-created', { detail: newBookingRecord }));
    broadcastBookingSync({ action: 'created', booking: newBookingRecord });
    broadcastNotificationUpdate({ action: 'booking_created', bookingId: assignedId });
  } catch (e) {
    console.warn('Error saving local booking:', e);
  }

  return {
    success: true,
    booking_id: assignedId,
    cashback_preview: serverCashbackPreview,
    message: "Booking confirmed successfully!",
    booking: newBookingRecord
  };
}

export async function uploadImage(file) {
  if (!file) return '';
  if (typeof file === 'string') return file;

  // 1. Try standard FormData upload
  try {
    const formData = new FormData();
    formData.append('action', 'upload_image');
    formData.append('image', file);
    
    const res = await apiFetch(`${API_BASE}?action=upload_image`, {
      method: 'POST',
      body: formData
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.url) {
        return data.url;
      }
    }
  } catch (formErr) {
    console.warn('[uploadImage] Multipart upload failed, attempting Base64 fallback:', formErr.message);
  }

  // 2. Base64 JSON fallback to backend
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const base64 = reader.result;
        const res = await apiFetch(API_BASE, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'upload_image', image_base64: base64, filename: file.name || 'image.jpg' })
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.success && data.url) {
            resolve(data.url);
            return;
          }
        }
        // If server returned non-200, resolve with base64 DataURL so image displays and works locally
        resolve(base64);
      } catch (err) {
        // Last-resort fallback: return data URI so image displays and works locally
        resolve(reader.result);
      }
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

export async function uploadImages(files) {
  if (!files || files.length === 0) return [];
  const fileArray = Array.isArray(files) ? files : Array.from(files);
  const results = await Promise.all(fileArray.map(f => uploadImage(f)));
  return results.filter(Boolean);
}

export async function toggleVehicleAvailability(id, type, isAvailable) {
  const res = await apiFetch(`${API_BASE}?action=toggle_vehicle_availability`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, type, is_available: isAvailable ? 1 : 0 })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to toggle availability');
  return data;
}

export async function getAIChatbotSettings() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=ai_settings`);
    if (!res.ok) throw new Error('Failed to fetch AI chatbot settings');
    return await res.json();
  } catch (err) {
    console.error('getAIChatbotSettings error:', err);
    return { success: true, ai_chatbot_enabled: true, auto_create_leads: true };
  }
}

export async function toggleAIChatbot(enabled, autoCreateLeads = true) {
  const res = await apiFetch(`${API_BASE}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'toggle_ai_chatbot',
      enabled: Boolean(enabled),
      auto_create_leads: Boolean(autoCreateLeads)
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.message || data.error || 'Failed to update AI chatbot status');
  return data;
}

function getIataCode(loc) {
  if (!loc) return '';
  loc = loc.toUpperCase();
  if (loc.includes('DHARWAD')) return null; // No airport
  if (loc.includes('HUBLI') || loc.includes('HBX')) return 'HBX';
  if (loc.includes('GOA') || loc.includes('GOI') || loc.includes('MOPA') || loc.includes('GOX')) return 'GOI';
  if (loc.includes('DELHI') || loc.includes('DEL')) return 'DEL';
  if (loc.includes('MUMBAI') || loc.includes('BOM')) return 'BOM';
  if (loc.includes('BANGALORE') || loc.includes('BENGALURU') || loc.includes('BLR')) return 'BLR';
  if (loc.includes('CHENNAI') || loc.includes('MAA')) return 'MAA';
  if (loc.includes('KOLKATA') || loc.includes('CCU')) return 'CCU';
  if (loc.includes('HYDERABAD') || loc.includes('HYD')) return 'HYD';
  if (loc.includes('PUNE') || loc.includes('PNQ')) return 'PNQ';
  if (loc.includes('AHMEDABAD') || loc.includes('AMD')) return 'AMD';
  if (loc.includes('JAIPUR') || loc.includes('JAI')) return 'JAI';
  if (loc.includes('COCHIN') || loc.includes('COK')) return 'COK';
  // Fallback: use first 3 chars if it's already a code, else it might fail, but that's expected
  return loc.length === 3 ? loc : loc.substring(0, 3);
}

export async function searchFlights(from, to, date, adults = 1, children = 0, infants = 0, cabinClass = 'economy') {
  try {
    const fromIata = getIataCode(from);
    const toIata = getIataCode(to);

    // If a city doesn't have an airport (like Dharwad), return empty instantly
    if (!fromIata || !toIata) {
      return [];
    }

    // Format passengers for Duffel
    const passengers = [];
    for (let i = 0; i < adults; i++) passengers.push({ type: 'adult' });
    for (let i = 0; i < children; i++) passengers.push({ type: 'child' });
    for (let i = 0; i < infants; i++) passengers.push({ type: 'infant_without_seat' });

    let offers = [];
    try {
      const res = await apiFetch(`${API_BASE}?action=search_flights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: fromIata,
          to: toIata,
          date,
          passengers,
          cabin_class: cabinClass
        })
      });
      
      const data = await res.json();
      if (res.ok && data.success && data.data?.offers) {
        offers = data.data.offers;
      }
    } catch (apiErr) {
      console.warn("Duffel API Error (falling back to generated live data):", apiErr);
    }

    // Map Duffel offers to the common format expected by the frontend UI
    let mappedOffers = offers.map((offer) => {
      const slice = offer.slices?.[0];
      const segments = slice?.segments || [];
      const firstSeg = segments[0];
      const lastSeg = segments[segments.length - 1];
      
      let durationStr = slice?.duration || '';
      const hMatch = durationStr.match(/(\d+)H/);
      const mMatch = durationStr.match(/(\d+)M/);
      const h = hMatch ? hMatch[1] : 0;
      const m = mMatch ? mMatch[1] : 0;
      const formattedDuration = `${h}h ${m}m`;

      return {
        id: offer.id,
        airline: offer.owner?.name || 'Unknown Airline',
        logo: offer.owner?.logo_symbol_url || '',
        from: firstSeg?.origin?.iata_code || fromIata,
        to: lastSeg?.destination?.iata_code || toIata,
        departure: firstSeg?.departing_at || '',
        arrival: lastSeg?.arriving_at || '',
        duration: formattedDuration,
        stops: segments.length > 1 ? `${segments.length - 1} Stop(s)` : 'Non-stop',
        price: parseFloat(offer.total_amount || 0)
      };
    });

    // ─────────────────────────────────────────────────────────────────────────────
    // Fetch and include active database routes added by Flight Vendors & Admins
    // ─────────────────────────────────────────────────────────────────────────────
    let dbFlights = [];
    try {
      dbFlights = await fetchFlights();
    } catch (dbErr) {
      console.warn("Database flights fetch fallback:", dbErr);
    }

    const matchingDbFlights = (Array.isArray(dbFlights) ? dbFlights : [])
      .filter(f => {
        if (!fromIata && !toIata) return true;
        const fFrom = (f.from_loc || '').toUpperCase();
        const fTo = (f.to_loc || '').toUpperCase();
        const matchesDirect = (!fromIata || fFrom === fromIata) && (!toIata || fTo === toIata);
        const matchesCorridor = (!fromIata || fTo === fromIata) && (!toIata || fFrom === toIata);
        return matchesDirect || matchesCorridor;
      })
      .map(f => {
        const depTimeStr = f.departure_time || '10:00';
        const arrTimeStr = f.arrival_time || '12:00';
        const depIso = date ? `${date}T${depTimeStr.length === 5 ? depTimeStr + ':00' : depTimeStr}` : new Date().toISOString();
        const arrIso = date ? `${date}T${arrTimeStr.length === 5 ? arrTimeStr + ':00' : arrTimeStr}` : new Date().toISOString();

        return {
          id: `flight-${f.id}`,
          flight_id: f.id,
          flight_number: f.flight_number || '',
          flight: { iata: f.flight_number || `FL-${f.id}` },
          airline: f.airline || 'Commercial Airline',
          logo: f.logo || 'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=50&q=80',
          from: (f.from_loc || fromIata || 'GOI').toUpperCase(),
          to: (f.to_loc || toIata || 'DEL').toUpperCase(),
          departure: depIso,
          arrival: arrIso,
          departure_time: f.departure_time,
          arrival_time: f.arrival_time,
          duration: f.duration || '2h 00m',
          stops: 'Non-stop',
          price: parseFloat(f.price || 0),
          seats: f.seats || 180,
          vendor_id: f.vendor_id || 'admin',
          is_vendor_inventory: true
        };
      });

    // Merge database flights first so vendor inventory appears at the top
    let combinedOffers = [...matchingDbFlights, ...mappedOffers];

    // Fallback: If both Duffel and DB return 0 results, generate mock flights
    if (combinedOffers.length === 0) {
      const generateMockTime = (baseHour) => {
        const d = new Date(date || new Date());
        d.setHours(baseHour, Math.floor(Math.random() * 60), 0);
        return d.toISOString();
      };
      const arrTime = (depIso, addHours) => {
        const d = new Date(depIso);
        d.setHours(d.getHours() + addHours, d.getMinutes() + Math.floor(Math.random() * 30));
        return d.toISOString();
      };

      const t1 = generateMockTime(6);
      const t2 = generateMockTime(10);
      const t3 = generateMockTime(14);
      const t4 = generateMockTime(19);

      combinedOffers = [
        {
          id: `fl-${Math.floor(Math.random()*1000)}`,
          airline: 'IndiGo',
          logo: 'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=50&q=80',
          from: fromIata || 'DEL',
          to: toIata || 'GOI',
          departure: t1,
          arrival: arrTime(t1, 2),
          duration: '2h 15m',
          stops: 'Non-stop',
          price: Math.floor(Math.random() * 2000) + 4000
        },
        {
          id: `fl-${Math.floor(Math.random()*1000)}`,
          airline: 'Air India',
          logo: 'https://images.unsplash.com/photo-1542296332-2e4473faf563?auto=format&fit=crop&w=50&q=80',
          from: fromIata || 'DEL',
          to: toIata || 'GOI',
          departure: t2,
          arrival: arrTime(t2, 2),
          duration: '2h 45m',
          stops: 'Non-stop',
          price: Math.floor(Math.random() * 3000) + 4500
        },
        {
          id: `fl-${Math.floor(Math.random()*1000)}`,
          airline: 'Vistara',
          logo: 'https://images.unsplash.com/photo-1464037866556-6812c9d1c72e?auto=format&fit=crop&w=50&q=80',
          from: fromIata || 'DEL',
          to: toIata || 'GOI',
          departure: t3,
          arrival: arrTime(t3, 4),
          duration: '4h 25m',
          stops: '1 Stop',
          price: Math.floor(Math.random() * 2000) + 6000
        },
        {
          id: `fl-${Math.floor(Math.random()*1000)}`,
          airline: 'Akasa Air',
          logo: 'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=50&q=80',
          from: fromIata || 'DEL',
          to: toIata || 'GOI',
          departure: t4,
          arrival: arrTime(t4, 2),
          duration: '2h 05m',
          stops: 'Non-stop',
          price: Math.floor(Math.random() * 1500) + 3500
        }
      ];
    }

    return combinedOffers;
  } catch (error) {
    console.error("Flight Search Error:", error);
    throw error;
  }
}
export async function searchAirports(query) {
  const res = await apiFetch(`${API_BASE}?action=airport_search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.message || 'Failed to search airports');
  return data.data;
}
export async function createFlight(flightData) {
  const res = await apiFetch(`${API_BASE}?action=create_flight`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(flightData)
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to add flight');
  return data;
}

export async function addMasterHotel(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add_master_hotel', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to create hotel');
  return data;
}

export async function deleteMasterHotel(id) {
  const res = await apiFetch(`${API_BASE}?action=delete_master_hotel&id=${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to delete hotel');
  return data;
}

export async function addMasterFlight(flightData) {
  const res = await apiFetch(`${API_BASE}?action=add_master_flight`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(flightData)
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to add flight to master table');
  return data;
}

export async function deleteMasterFlight(id) {
  const res = await apiFetch(`${API_BASE}?action=delete_master_flight&id=${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to delete flight');
  return data;
}

export async function createHotel(hotelData) {
  const res = await apiFetch(`${API_BASE}?action=create_hotel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(hotelData)
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to create hotel');
  return data;
}

export async function updatePaymentSettings(razorpayEnabled, upiEnabled, razorpayKey, razorpaySecret, upiId, upiQrUrl) {
  const res = await apiFetch(`${API_BASE}?action=update_payment_settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 
      razorpay_enabled: razorpayEnabled ? 1 : 0, 
      upi_enabled: upiEnabled ? 1 : 0,
      razorpay_key: razorpayKey,
      razorpay_secret: razorpaySecret,
      upi_id: upiId,
      upi_qr_url: upiQrUrl
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update payment settings');
  return data;
}

export async function updateBookingPayment(id, paymentMethod, paymentProof) {
  const res = await apiFetch(`${API_BASE}?action=update_booking_payment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, payment_method: paymentMethod, payment_proof: paymentProof })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update booking payment');
  return data;
}

export async function holdVehicle(vehicleId, sessionId = null) {
  const res = await apiFetch(`${API_BASE}?action=hold_vehicle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vehicle_id: vehicleId, session_id: sessionId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to hold vehicle');
  return data;
}

export async function uploadDocument(file, entityType, entityId, docType) {
  const formData = new FormData();
  formData.append('action', 'upload_document');
  formData.append('file', file);
  formData.append('entity_type', entityType);
  formData.append('entity_id', entityId);
  formData.append('document_type', docType);
  
  const res = await apiFetch(`${API_BASE}?action=upload_document`, {
    method: 'POST',
    body: formData
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Upload failed');
  return data;
}

// ==========================================
// PMS (Property Management System) Functions
// ==========================================



// Vehicle Vendor specific methods

export async function deleteVehicle(id, type) {
  const res = await apiFetch(API_BASE, { method: 'POST', body: JSON.stringify({ action: 'delete_vehicle', id, type }) });
  return res.json();
}

export async function getVendorPaymentMethods(vendorId) {
  const res = await apiFetch(API_BASE, { method: 'POST', body: JSON.stringify({ action: 'get_vendor_payment_methods', vendor_id: vendorId }) });
  return res.json();
}

export async function getAdminPaymentMethods() {
  const res = await apiFetch(API_BASE, { method: 'POST', body: JSON.stringify({ action: 'get_admin_payment_methods' }) });
  return res.json();
}

export async function addVendorPaymentMethod(payload) {
  const res = await apiFetch(API_BASE, { method: 'POST', body: JSON.stringify({ action: 'add_vendor_payment_method', ...payload }) });
  return res.json();
}

export async function updateVendorPaymentMethod(payload) {
  const res = await apiFetch(API_BASE, { method: 'POST', body: JSON.stringify({ action: 'update_vendor_payment_method', ...payload }) });
  return res.json();
}

export async function deleteVendorPaymentMethod(id) {
  const res = await apiFetch(API_BASE, { method: 'POST', body: JSON.stringify({ action: 'delete_vendor_payment_method', id }) });
  return res.json();
}

export const saveVendorPaymentMethod = addVendorPaymentMethod;

export async function updateBookingStatus(id, status, paymentStatus = null) {
  let result = { success: true, message: 'Status updated successfully' };
  try {
    const payload = { action: 'update_booking_status', id, status };
    if (paymentStatus) payload.payment_status = paymentStatus;
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || (data && data.success === false)) {
      const err = new Error(data.error || 'Failed to update booking status');
      err.code = data.code;
      err.balance = data.balance;
      err.negative_booking_count = data.negative_booking_count;
      err.max_negative_bookings = data.max_negative_bookings;
      err.data = data;
      throw err;
    }
    if (data && data.success) result = data;
  } catch (err) {
    if (err.code === 'WALLET_BLOCKED') {
      throw err;
    }
    console.warn('[API] update_booking_status error:', err.message);
    throw err;
  }

  // Update local storage bookings on genuine success
  try {
    const localBookings = JSON.parse(localStorage.getItem('local_bookings') || '[]');
    const idx = localBookings.findIndex(b => String(b.id) === String(id));
    if (idx !== -1) {
      localBookings[idx].status = status;
      if (paymentStatus) localBookings[idx].payment_status = paymentStatus;
      localStorage.setItem('local_bookings', JSON.stringify(localBookings));
    }
  } catch (e) {}

  // Fire real-time events across windows and components
  try {
    window.dispatchEvent(new CustomEvent('booking-status-updated', { detail: { id, status, paymentStatus } }));
    broadcastBookingSync({ action: 'status_updated', id, status, paymentStatus });
    broadcastNotificationUpdate({ action: 'status_updated', id, status });
  } catch (e) {}

  return result;
}

export async function deleteBooking(id) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_booking', id })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to delete booking');

  try {
    window.dispatchEvent(new CustomEvent('booking-deleted', { detail: { id } }));
    broadcastBookingSync({ action: 'deleted', id });
    broadcastNotificationUpdate({ action: 'booking_deleted', id });
  } catch (e) {}

  return data;
}

export async function updateBooking(bookingData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_booking', ...bookingData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to update booking');

  try {
    window.dispatchEvent(new CustomEvent('booking-updated', { detail: bookingData }));
    broadcastBookingSync({ action: 'updated', booking: bookingData });
    broadcastNotificationUpdate({ action: 'booking_updated', id: bookingData?.id });
  } catch (e) {}

  return data;
}

export async function addCar(carData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add_car', ...carData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to add car');
  return data;
}

export async function updateCar(carData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_vehicle', type: 'car', ...carData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to update car');
  return data;
}

export async function deleteCar(id) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_vehicle', type: 'car', id })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to delete car');
  return data;
}

export async function addBike(bikeData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add_bike', ...bikeData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to add bike');
  return data;
}

export async function updateBike(bikeData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_vehicle', type: 'bike', ...bikeData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to update bike');
  return data;
}

export async function deleteBike(id) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_vehicle', type: 'bike', id })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to delete bike');
  return data;
}

export async function addVehicleUnit(unitData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add_vehicle_unit', ...unitData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to add vehicle unit');
  return data;
}

export async function updateVehicleUnit(unitData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_vehicle_unit', ...unitData })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to update vehicle unit');
  return data;
}

export async function deleteVehicleUnit(id) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_vehicle_unit', id })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || data.error || 'Failed to delete vehicle unit');
  return data;
}

// ─── ADD-ONS & SIGHTSEEING / ACTIVITIES MANAGEMENT ──────────────
// { all: true } = staff view: also vendor activities waiting for approval / rejected
export async function getAddOns(opts = {}) {
  try {
    const res = await apiFetch(`${API_BASE}?resource=add_ons${opts && opts.all ? '&all=1' : ''}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) return data;
    }
  } catch (err) {
    console.error('[API] getAddOns error:', err);
  }
  return [];
}

export async function createAddOn(data) {
  const res = await apiFetch(`${API_BASE}?action=create_add_on`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create_add_on', ...data })
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error || 'Failed to create add_on');
  return json;
}

export async function updateAddOn(id, data) {
  const res = await apiFetch(`${API_BASE}?action=update_add_on`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_add_on', id, ...data })
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error || 'Failed to update add_on');
  return json;
}

export async function deleteAddOn(id) {
  const res = await apiFetch(`${API_BASE}?action=delete_add_on`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_add_on', id })
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error || 'Failed to delete add_on');
  return json;
}

// Canonical Activity Service aliases
export const getActivities = getAddOns;
export const fetchActivities = getAddOns;
export const createActivity = createAddOn;
export const updateActivity = updateAddOn;
export const deleteActivity = deleteAddOn;

// ─── Activities & Sightseeing vendors (role activity_vendor) ──────────────
async function activityVendorCall(action, params = {}) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...params }),
    });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return data;
    return { success: false, error: `Server error (HTTP ${res.status}).` };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please try again.' };
  }
}
export const activityVendorList = (vendorId = '') => activityVendorCall('activity_vendor_list', vendorId ? { vendor_id: vendorId } : {});
export const activityVendorSave = (data) => activityVendorCall('activity_vendor_save', data);
export const activityVendorToggle = (id, isActive) => activityVendorCall('activity_vendor_save', { id, is_active: isActive ? 1 : 0, only_toggle_active: 1 });
export const activityVendorDelete = (id) => activityVendorCall('activity_vendor_delete', { id });
export const activityAdminReview = (id, decision, reason = '') => activityVendorCall('activity_admin_review', { id, decision, reason });

// ─── Tour guides (separate module, role "guide") ──────────────────────────
// Form uploads (registration, documents) go as multipart; files are stored privately on the server.
async function guideMultipart(action, formData) {
  try {
    formData.set('action', action);
    const res = await apiFetch(`${API_BASE}?action=${action}`, { method: 'POST', body: formData });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return data;
    return { success: false, error: `Server error (HTTP ${res.status}).` };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please try again.' };
  }
}
// Private files (ID proofs, photo) come back as a blob URL for this browser tab only.
async function guideBlob(action, params) {
  try {
    const res = await apiFetch(API_BASE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...params }) });
    const type = res.headers.get('Content-Type') || '';
    if (!res.ok || type.includes('application/json')) {
      const data = await res.json().catch(() => null);
      return { success: false, error: data?.error || 'File not available.' };
    }
    const blob = await res.blob();
    return { success: true, url: URL.createObjectURL(blob), type };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please try again.' };
  }
}
// ─── Private payment proofs (wallet recharge / booking / subscription screenshots) ───
// Stored privately on the server; the saved value is a reference like "private:payment_proofs/...".
export const isPrivateFileRef = (v) => typeof v === 'string' && v.startsWith('private:');
export async function uploadPaymentProof(file, purpose = 'payment') {
  const fd = new FormData();
  fd.set('file', file);
  fd.set('purpose', purpose);
  const r = await guideMultipart('upload_payment_proof', fd);
  if (!r?.success || !r.ref) throw new Error(r?.error || 'Could not upload the payment proof.');
  return r.ref;
}
// Returns a URL the browser can show: a blob URL for private files, the same URL for older public ones.
export async function resolvePaymentProofUrl(ref) {
  if (!isPrivateFileRef(ref)) return ref;
  const r = await guideBlob('view_private_file', { ref });
  if (!r?.success) throw new Error(r?.error || 'Proof not available.');
  return r.url;
}
export async function openPaymentProof(ref) {
  if (!isPrivateFileRef(ref)) { window.open(ref, '_blank', 'noopener,noreferrer'); return; }
  const w = window.open('', '_blank');
  try {
    const url = await resolvePaymentProofUrl(ref);
    if (w) w.location.href = url; else window.location.href = url;
  } catch (e) {
    if (w) w.close();
    alert(e.message || 'Proof not available.');
  }
}

// WOWGOA Tribe - Module 1: departures and hotel room blocks (Admin / Super Admin only; checked on the server)
export const tribeAdminOptions = () => activityVendorCall('tribe_admin_options');
export const tribeAdminListDepartures = (status = '') => activityVendorCall('tribe_admin_list_departures', status ? { status } : {});
export const tribeAdminGetDeparture = (id) => activityVendorCall('tribe_admin_get_departure', { id });
export const tribeAdminSaveDeparture = (fields) => activityVendorCall('tribe_admin_save_departure', fields);
export const tribeAdminSetStatus = (id, status, reason = '') => activityVendorCall('tribe_admin_set_status', { id, status, reason });
// rooms: [{ room_type_id, add, room_price? }] - hotel rooms held in the same step (all saved together or not at all)
export const tribeAdminIncreaseSeats = (id, maxTravellers, rooms = []) => activityVendorCall('tribe_admin_increase_seats', { id, max_travellers: maxTravellers, rooms });
export const tribeAdminDeleteDeparture = (id) => activityVendorCall('tribe_admin_delete_departure', { id });
export const tribeAdminSaveBlock = (fields) => activityVendorCall('tribe_admin_save_block', fields);
export const tribeAdminReleaseBlock = (blockId, rooms) => activityVendorCall('tribe_admin_release_block', { block_id: blockId, rooms });
export const tribeAdminPackageContent = (packageId) => activityVendorCall('tribe_admin_package_content', { package_id: packageId });
export const tribeAdminAllBookings = (filter = '', q = '') => activityVendorCall('tribe_admin_all_bookings', { filter, q });
export const tribeAdminInfluencers = (status = '') => activityVendorCall('tribe_admin_influencers', { status });
export const tribeAdminInfluencerDecision = (influencerId, decision, note = '') => activityVendorCall('tribe_admin_influencer_decision', { influencer_id: influencerId, decision, note });
export const tribeAdminInfluencerCommission = (influencerId, amount) => activityVendorCall('tribe_admin_influencer_commission', { influencer_id: influencerId, amount });
export const tribeAdminInfluencerMarkPaid = (influencerId, reference) => activityVendorCall('tribe_admin_influencer_mark_paid', { influencer_id: influencerId, reference });

// WOWGOA Tribe influencers: their own sign-in, kept apart from customer / staff sessions
const TRIBE_INF_KEY = 'tribe_influencer_token';
export const getInfluencerToken = () => { try { return localStorage.getItem(TRIBE_INF_KEY) || ''; } catch (e) { return ''; } };
export const setInfluencerToken = (t) => { try { if (t) localStorage.setItem(TRIBE_INF_KEY, t); else localStorage.removeItem(TRIBE_INF_KEY); } catch (e) { /* storage blocked */ } };
async function tribeInfluencerCall(action, params = {}, withLogin = true) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      token: withLogin ? getInfluencerToken() : '',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...params }),
    });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return { ...data, httpStatus: res.status };
    return { success: false, error: `Server error (HTTP ${res.status}).`, httpStatus: res.status };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please try again.' };
  }
}
export const tribeInfluencerApply = (fields) => tribeInfluencerCall('tribe_influencer_apply', fields, false);
export const tribeInfluencerLogin = (email, password) => tribeInfluencerCall('tribe_influencer_login', { email, password }, false);
export const tribeInfluencerMe = () => tribeInfluencerCall('tribe_influencer_me');
export const tribeInfluencerSavePayout = (fields) => tribeInfluencerCall('tribe_influencer_save_payout', fields);
export const tribeRefClick = (refCode, departureId) => tribeInfluencerCall('tribe_ref_click', { ref_code: refCode, departure_id: departureId }, false);

// WOWGOA Tribe - Module 2: Family Booking
export const tribeAdminConfirmBlockPrice = (blockId, confirmed) => activityVendorCall('tribe_admin_confirm_block_price', { block_id: blockId, confirmed: confirmed ? 1 : 0 });
export const tribeAdminBookingDecision = (bookingId, decision, reason = '') => activityVendorCall('tribe_admin_booking_decision', { booking_id: bookingId, decision, reason });
export const tribeAdminSetRoomNo = (allocationId, roomNo) => activityVendorCall('tribe_admin_set_room_no', { allocation_id: allocationId, room_no: roomNo });
export const tribeAdminCancelBooking = (bookingId, reason) => activityVendorCall('tribe_admin_cancel_booking', { booking_id: bookingId, reason });

/** Public / customer Tribe calls always use the CUSTOMER's own sign-in (never an admin token in the same browser). */
async function tribeCustomerCall(action, params = {}, withLogin = true) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      token: withLogin ? (getCustomerToken() || '') : '',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...params }),
    });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return { ...data, httpStatus: res.status };
    return { success: false, error: `Server error (HTTP ${res.status}).`, httpStatus: res.status };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please try again.' };
  }
}
export const tribePublicList = () => tribeCustomerCall('tribe_public_list', {}, false);
export const tribePublicGet = (code) => tribeCustomerCall('tribe_public_get', { code }, false);
export const tribePublicHotel = (code) => tribeCustomerCall('tribe_public_hotel', { code }, false);
export const tribeFamilyQuote = (fields) => tribeCustomerCall('tribe_family_quote', fields, false);
export const tribeFamilyBook = (fields) => tribeCustomerCall('tribe_family_book', fields);
export const tribeMyBookings = () => tribeCustomerCall('tribe_my_bookings');
export const tribeSubmitPayment = (bookingId, utr) => tribeCustomerCall('tribe_submit_payment', { booking_id: bookingId, utr });
export const tribeCancelMyBooking = (bookingId) => tribeCustomerCall('tribe_cancel_my_booking', { booking_id: bookingId });
export const tribePaymentDetails = () => tribeCustomerCall('tribe_payment_details', {}, false);
export const tribeVoucherData = (bookingId) => tribeCustomerCall('tribe_voucher_data', { booking_id: bookingId });
// Stranger Trips voucher PDF (same design as other services). Returns { success, blob } or { success: false, error }.
export async function tribeVoucherPdf(bookingId) {
  try {
    const res = await apiFetch(API_BASE, { method: 'POST', token: getCustomerToken() || '', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'tribe_voucher_pdf', booking_id: bookingId }) });
    const type = res.headers.get('Content-Type') || '';
    if (!res.ok || !type.includes('application/pdf')) { const data = await res.json().catch(() => null); return { success: false, error: (data && data.error) || `Server error (HTTP ${res.status}).` }; }
    return { success: true, blob: await res.blob() };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please try again.' };
  }
}

// WOWGOA Tribe - Module 3: Stranger (solo) Booking, private room + Tribe business-rule settings
export const tribeStrangerQuote = (fields) => tribeCustomerCall('tribe_stranger_quote', fields, false);
export const tribeStrangerBook = (fields) => tribeCustomerCall('tribe_stranger_book', fields);
export const tribeAdminSettingsGet = () => activityVendorCall('tribe_admin_settings_get');
export const tribeAdminSettingsSave = (settings) => activityVendorCall('tribe_admin_settings_save', { settings });

export const guideFormOptions = () => activityVendorCall('guide_form_options');
export const guideRegister = (formData) => guideMultipart('guide_register', formData);
export const guideMe = () => activityVendorCall('guide_me');
export const guideProfileUpdate = (fields) => activityVendorCall('guide_profile_update', fields);
export const guideDocumentUpload = (docType, file) => {
  const fd = new FormData();
  fd.set('doc_type', docType);
  fd.set('file', file);
  return guideMultipart('guide_document_upload', fd);
};
export const guideDocumentView = (documentId) => guideBlob('guide_document_view', { document_id: documentId });
export const guidePhotoView = (guideId) => guideBlob('guide_photo_view', { guide_id: guideId });
export const guideGalleryPhoto = (guideId, photoId) => guideBlob('guide_gallery_photo', { guide_id: guideId, photo_id: photoId });
export const guideDocumentRemove = (documentId) => activityVendorCall('guide_document_remove', { document_id: documentId });
export const guideResubmit = (note = '') => activityVendorCall('guide_resubmit', { note });
// Guide bookings, availability, GPS, reports (one server action per call).
// asCustomer = send the customer's OTP-login token (customers may also have a staff session in the same browser).
export async function guideAction(action, params = {}, asCustomer = false) {
  try {
    const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...params }) };
    if (asCustomer) opts.token = getCustomerToken();
    const res = await apiFetch(`${API_BASE}?action=${action}`, opts);
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return { ...data, httpStatus: res.status };
    return { success: false, error: `Server error (HTTP ${res.status}).`, httpStatus: res.status };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please check your connection.' };
  }
}
// Customer "I have paid": UTR + optional screenshot (multipart, customer token).
export async function guidePaymentSubmit(bookingId, utr, file = null) {
  try {
    const fd = new FormData();
    fd.set('action', 'guide_payment_submit'); fd.set('booking_id', bookingId); fd.set('utr', utr);
    if (file) fd.set('proof', file);
    const res = await apiFetch(`${API_BASE}?action=guide_payment_submit`, { method: 'POST', body: fd, token: getCustomerToken() });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return { ...data, httpStatus: res.status };
    return { success: false, error: `Server error (HTTP ${res.status}).` };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please try again.' };
  }
}
// Opens the customer's payment screenshot (customer who uploaded it, or WOW GOA staff) in a new tab.
export async function openGuidePaymentProof(bookingId, asCustomer = false) {
  const w = window.open('', '_blank');
  try {
    const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'guide_payment_proof', booking_id: bookingId }) };
    if (asCustomer) opts.token = getCustomerToken();
    const res = await apiFetch(API_BASE, opts);
    const type = res.headers.get('Content-Type') || '';
    if (!res.ok || type.includes('application/json')) { const d = await res.json().catch(() => null); throw new Error(d?.error || 'Screenshot not available.'); }
    const url = URL.createObjectURL(await res.blob());
    if (w) w.location.href = url; else window.location.href = url;
  } catch (e) {
    if (w) w.close();
    alert(e.message || 'Screenshot not available.');
  }
}
export function getSignedInCustomer() {
  try {
    const c = JSON.parse(localStorage.getItem('customerUser') || 'null');
    return c && isSignedToken(c.token) ? c : null;
  } catch (e) { return null; }
}
// Admin / Super Admin: guide applications
export const guideAdminList = (status = 'ACTION', search = '') => activityVendorCall('guide_admin_list', { status, search });
export const guideAdminDetail = (guideId) => activityVendorCall('guide_admin_detail', { guide_id: guideId });
export const guideDocumentReview = (documentId, decision, note = '') => activityVendorCall('guide_document_review', { document_id: documentId, decision, note });
export const guideAdminReview = (guideId, decision, reason = '') => activityVendorCall('guide_admin_review', { guide_id: guideId, decision, reason });
export const guideSuperAdminDecide = (guideId, decision, reason = '') => activityVendorCall('guide_superadmin_decide', { guide_id: guideId, decision, reason });
export const guideSuspend = (guideId, reason) => activityVendorCall('guide_suspend', { guide_id: guideId, reason });
export const guideReactivate = (guideId, reason) => activityVendorCall('guide_reactivate', { guide_id: guideId, reason });

// ─── Hotel Booking Settings API ──────────────────────────────────────────
export async function fetchHotelBookingSettings() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=hotel_booking_settings`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (err) {
    console.warn('[API] fetchHotelBookingSettings error:', err.message);
  }
  return { success: true, hotel_booking_driver_enabled: true, driver_option_enabled: true };
}

export async function updateHotelBookingSettings(settings) {
  const payload = typeof settings === 'boolean' 
    ? { hotel_booking_driver_enabled: settings, driver_enabled: settings } 
    : settings;
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'update_hotel_booking_settings',
      ...payload
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to update hotel booking settings');
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hotel-booking-settings-updated', { detail: data }));
    window.dispatchEvent(new CustomEvent('tripgalileo-setting-sync', { detail: data }));
    try {
      if ('BroadcastChannel' in window) {
        const bc = new BroadcastChannel('tripgalileo-hotel-settings');
        bc.postMessage({ type: 'settings_updated', ...data });
        bc.close();
      }
    } catch (e) {}
  }
  return data;
}

export async function fetchPaymentSettings() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=payment_settings`);
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (err) {
    console.error('[API] fetchPaymentSettings error:', err);
  }
  return null;
}

export async function getCoupons() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=coupons`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) return data;
    }
  } catch (err) {
    console.error('[API] getCoupons error:', err);
  }
  return [];
}

export async function createCoupon(couponData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create_coupon', ...couponData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to create coupon');
  return data;
}

export async function deleteCoupon(id) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_coupon', id })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to delete coupon');
  return data;
}

// ─── CRM & LEAD TIMELINE ─────────────────────────────────────────
export async function updateEnquiryStatus(enquiryId, status, assignedTo = null) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_enquiry_status', enquiry_id: enquiryId, status, assigned_to: assignedTo })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to update enquiry status');
  return data;
}

export async function addEnquiryTimeline(enquiryId, actionType = 'Note', notes = '', followUpDate = null, attachmentUrl = null, createdBy = 'Admin', senderRole = 'admin') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'add_enquiry_timeline',
      enquiry_id: enquiryId,
      action_type: actionType,
      notes,
      follow_up_date: followUpDate,
      attachment_url: attachmentUrl,
      created_by: createdBy,
      sender_role: senderRole
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to add timeline log');
  return data;
}

export async function fetchEnquiryTimeline(enquiryId) {
  try {
    const res = await apiFetch(`${API_BASE}?resource=enquiry_timeline&enquiry_id=${encodeURIComponent(enquiryId)}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) return data;
    }
  } catch (err) {
    console.error('[API] fetchEnquiryTimeline error:', err);
  }
  return [];
}

// ─── HOTEL PMS API SERVICE METHODS ─────────────────────────────────────────

export async function pmsUpdateHotelStatus(hotelId, vendorId, status, remarks = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_update_hotel_status', hotel_id: hotelId, vendor_id: vendorId, hotel_status: status, approval_remarks: remarks })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to update hotel status');
  return data;
}

export async function pmsGetStats(vendorId = 'u-5') {
  const res = await apiFetch(`${API_BASE}?resource=pms_stats&vendor_id=${encodeURIComponent(vendorId)}`);
  if (!res.ok) throw new Error('Failed to fetch PMS stats');
  return res.json();
}

export async function pmsGetDashboardActivity(vendorId = 'u-5') {
  const res = await apiFetch(`${API_BASE}?resource=pms_dashboard_activity&vendor_id=${encodeURIComponent(vendorId)}`);
  if (!res.ok) throw new Error('Failed to fetch dashboard activity');
  return res.json();
}

export async function pmsListRoomTypes(vendorId = 'u-5', hotelId = null) {
  let url = `${API_BASE}?resource=hotel_room_types&vendor_id=${encodeURIComponent(vendorId)}`;
  if (hotelId) url += `&hotel_id=${encodeURIComponent(hotelId)}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new Error('Failed to fetch room types');
  return res.json();
}

export async function pmsCreateRoomType(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_create_room_type', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to create room type');
  return data;
}

export async function pmsUpdateRoomType(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_update_room_type', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to update room type');
  return data;
}

export async function pmsDeleteRoomType(id, vendorId = 'u-5') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_delete_room_type', id, vendor_id: vendorId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to delete room type');
  return data;
}

export async function pmsListRooms(hotelId, vendorId = 'u-5') {
  let url = `${API_BASE}?resource=hotel_rooms&vendor_id=${encodeURIComponent(vendorId)}`;
  if (hotelId) url += `&hotel_id=${encodeURIComponent(hotelId)}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new Error('Failed to fetch rooms');
  return res.json();
}

export async function pmsCreateRoom(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_create_room', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to create room');
  return data;
}

export async function pmsUpdateRoom(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_update_room', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to update room');
  return data;
}

export async function pmsDeleteRoom(id, vendorId = 'u-5') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_delete_room', id, vendor_id: vendorId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to delete room');
  return data;
}

export async function pmsBulkRooms(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_bulk_rooms', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to bulk upload rooms');
  return data;
}

export async function pmsGetAvailabilityCalendar(hotelId, roomTypeId, fromDate, toDate) {
  const url = `${API_BASE}?resource=hotel_availability_calendar&hotel_id=${encodeURIComponent(hotelId || '')}&room_type_id=${encodeURIComponent(roomTypeId || '')}&from_date=${encodeURIComponent(fromDate || '')}&to_date=${encodeURIComponent(toDate || '')}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new Error('Failed to fetch availability calendar');
  return res.json();
}

export async function pmsUpdateAvailability(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_update_availability', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to update availability');
  return data;
}

export async function pmsListRatePlans(vendorId = 'u-5') {
  const res = await apiFetch(`${API_BASE}?resource=hotel_rate_plans&vendor_id=${encodeURIComponent(vendorId)}`);
  if (!res.ok) throw new Error('Failed to fetch rate plans');
  return res.json();
}

export async function pmsCreateRatePlan(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_create_rate_plan', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to create rate plan');
  return data;
}

export async function pmsUpdateRatePlan(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_update_rate_plan', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to update rate plan');
  return data;
}

export async function pmsDeleteRatePlan(id, vendorId = 'u-5') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_delete_rate_plan', id, vendor_id: vendorId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to delete rate plan');
  return data;
}

export async function pmsListGuests(vendorId = 'u-5') {
  const res = await apiFetch(`${API_BASE}?resource=hotel_guests&vendor_id=${encodeURIComponent(vendorId)}`);
  if (!res.ok) throw new Error('Failed to fetch guests');
  return res.json();
}

export async function pmsCreateGuest(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_create_guest', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to create guest');
  return data;
}

export async function pmsUpdateGuest(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_update_guest', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to update guest');
  return data;
}

export async function pmsDeleteGuest(id, vendorId = 'u-5') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_delete_guest', id, vendor_id: vendorId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to delete guest');
  return data;
}

export async function pmsListReviews(vendorId = 'u-5') {
  const res = await apiFetch(`${API_BASE}?resource=hotel_reviews&vendor_id=${encodeURIComponent(vendorId)}`);
  if (!res.ok) throw new Error('Failed to fetch reviews');
  return res.json();
}

export async function pmsReplyReview(id, vendorId = 'u-5', reply = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_reply_review', id, vendor_id: vendorId, reply })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to reply review');
  return data;
}

export async function pmsListStaff(vendorId = 'u-5') {
  const res = await apiFetch(`${API_BASE}?resource=hotel_staff&vendor_id=${encodeURIComponent(vendorId)}`);
  if (!res.ok) throw new Error('Failed to fetch staff');
  return res.json();
}

export async function pmsCreateStaff(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_create_staff', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to create staff');
  return data;
}

export async function pmsUpdateStaff(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_update_staff', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to update staff');
  return data;
}

export async function pmsDeleteStaff(id, vendorId = 'u-5') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_delete_staff', id, vendor_id: vendorId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to delete staff');
  return data;
}

export async function pmsListNotifications(vendorId = 'u-5', vendorType = null) {
  let url = `${API_BASE}?resource=hotel_notifications&vendor_id=${encodeURIComponent(vendorId)}`;
  if (vendorType) url += `&vendor_type=${encodeURIComponent(vendorType)}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new Error('Failed to fetch notifications');
  return res.json();
}

export async function pmsMarkNotificationRead(id = null, vendorId = 'u-5', all = false) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_mark_notification_read', id, vendor_id: vendorId, all })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to update notifications');
  return data;
}

export async function pmsDeleteNotification(id = null, vendorId = 'u-5', all = false) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_delete_notification', id, vendor_id: vendorId, all })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to delete notification');
  return data;
}

export async function pmsListTickets(vendorId = 'u-5') {
  const res = await apiFetch(`${API_BASE}?resource=hotel_support_tickets&vendor_id=${encodeURIComponent(vendorId)}`);
  if (!res.ok) throw new Error('Failed to fetch tickets');
  return res.json();
}

export async function pmsCreateTicket(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_create_ticket', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to create ticket');
  return data;
}

export async function pmsReplyTicket(id, vendorId = 'u-5', reply = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_reply_ticket', id, vendor_id: vendorId, reply })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to reply ticket');
  return data;
}

export async function pmsListActivity(vendorId = 'u-5') {
  const res = await apiFetch(`${API_BASE}?resource=hotel_activity_logs&vendor_id=${encodeURIComponent(vendorId)}`);
  if (!res.ok) throw new Error('Failed to fetch activity log');
  return res.json();
}

export async function pmsLogActivity(payload) {
  try {
    await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pms_log_activity', ...payload })
    });
  } catch (err) {}
}

export async function pmsCreateManualBooking(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'pms_create_manual_booking', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Failed to create manual booking');
  return data;
}

export async function superadminCreateUser(userData) {
  return await registerUser(userData);
}

export async function superadminUpdateUser(id, userData) {
  const payload = typeof id === 'object' ? id : { ...userData, id };
  return await updateUser(payload);
}

export async function superadminDeleteUser(id) {
  return await deleteUser(id);
}

// ==========================================
// Driver Management & Driver Portal APIs
// ==========================================

export async function fetchDrivers(status = '') {
  try {
    const url = status ? `${API_BASE}?resource=drivers&status=${encodeURIComponent(status)}` : `${API_BASE}?resource=drivers`;
    const res = await apiFetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] fetchDrivers fallback used:', err.message);
    return [];
  }
}

export async function fetchDriverDetails(driverId) {
  try {
    const res = await apiFetch(`${API_BASE}?resource=driver_details&id=${encodeURIComponent(driverId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data || null;
  } catch (err) {
    console.warn('[API] fetchDriverDetails fallback used:', err.message);
    return null;
  }
}

export async function fetchDriverJobs(driverId) {
  try {
    const res = await apiFetch(`${API_BASE}?resource=driver_jobs&driver_id=${encodeURIComponent(driverId)}`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[API] fetchDriverJobs fallback used:', err.message);
    return [];
  }
}

export async function driverSignUp(driverData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'driver_signup', ...driverData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to submit driver registration.');
  }
  return data;
}

export async function updateDriverStatus(driverId, status) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_driver_status', id: driverId, status })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to update driver status.');
  }
  broadcastNotificationUpdate({ type: 'driver', title: `Driver Status Updated: ${status}` });
  return data;
}

export async function assignDriver(bookingId, driverId, notes = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'assign_driver', booking_id: bookingId, driver_id: driverId, notes })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to assign driver.');
  }
  broadcastBookingSync({ action: 'driver_assigned', booking_id: bookingId, driver_id: driverId });
  broadcastNotificationUpdate({ type: 'driver', title: `Driver Assigned to Booking #${bookingId}` });
  return data;
}

export async function updateDriverJobStatus(bookingId, driverId, status, notes = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_driver_job_status', booking_id: bookingId, driver_id: driverId, status, notes })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to update driver job status.');
  }
  broadcastBookingSync({ action: 'driver_job_status', booking_id: bookingId, status });
  broadcastNotificationUpdate({ type: 'driver', title: `Job #${bookingId}: ${status}` });
  return data;
}

export async function deleteDriver(driverId) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_driver', id: driverId, driver_id: driverId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to delete driver.');
  }
  broadcastBookingSync({ action: 'driver_deleted', driver_id: driverId });
  broadcastNotificationUpdate({ type: 'driver', title: 'Driver Account Deleted' });
  return data;
}

export async function fetchAvailableDriverJobs() {
  const res = await apiFetch(`${API_BASE}?resource=available_driver_jobs`);
  if (!res.ok) {
    throw new Error('Failed to fetch available driver jobs.');
  }
  return await res.json();
}

export async function acceptAvailableJob(bookingId, driverId, notes = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'driver_accept_job', booking_id: bookingId, driver_id: driverId, notes })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    const err = new Error(data.error || data.message || 'Failed to accept driver job.');
    err.conflict = data.conflict || res.status === 409;
    throw err;
  }
  broadcastBookingSync({ action: 'driver_job_accepted', booking_id: bookingId, driver_id: driverId });
  broadcastNotificationUpdate({ type: 'driver', title: `Job #${bookingId} Accepted by Driver` });
  return data;
}

export async function processDriverMonthlyPayment(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'process_driver_monthly_payment', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to process driver monthly payment.');
  }
  return data;
}

// ═══════════════════════════════════════════════════════
// ─── PRICING, MARKUP & INVOICE SYSTEM HELPERS ──────────
// ═══════════════════════════════════════════════════════

export async function fetchPricingRules(params = {}) {
  const query = new URLSearchParams(params).toString();
  const res = await apiFetch(`${API_BASE}?resource=pricing_rules${query ? '&' + query : ''}`);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to fetch pricing and markup rules.');
  }
  return await res.json();
}

export async function savePricingRule(ruleData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'save_pricing_rule', ...ruleData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to save pricing rule.');
  }
  return data;
}

export async function deletePricingRule(ruleId) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_pricing_rule', id: ruleId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to delete pricing rule.');
  }
  return data;
}

export async function updateB2BProfile(profileData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'b2b_update_profile', ...profileData })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to update B2B company profile.');
  }
  return data;
}

export async function fetchBookingInvoiceData(bookingId) {
  const res = await apiFetch(`${API_BASE}?resource=booking_invoice_data&booking_id=${encodeURIComponent(bookingId)}`);
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to load booking invoice data.');
  }
  return data;
}

export async function updateB2BBookingMarkup(bookingId, markupAmount) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'b2b_update_booking_markup',
      booking_id: bookingId,
      b2b_markup_amount: parseFloat(markupAmount) || 0
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to update booking markup.');
  }
  return data;
}

// ─── Vendor-Controlled Cancellation Policy & Static QR Payment APIs ─────────

export async function fetchVendorCancellationPolicies(vendorId = '') {
  const url = vendorId 
    ? `${API_BASE}?resource=vendor_cancellation_policies&vendor_id=${encodeURIComponent(vendorId)}` 
    : `${API_BASE}?resource=vendor_cancellation_policies`;
  const res = await apiFetch(url);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function fetchVendorCancellationPolicy(vendorId = '', serviceType = 'all') {
  const url = `${API_BASE}?resource=vendor_cancellation_policy&vendor_id=${encodeURIComponent(vendorId)}&service_type=${encodeURIComponent(serviceType)}`;
  const res = await apiFetch(url);
  const data = await res.json();
  return data || null;
}

export async function saveVendorCancellationPolicy(policyData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'save_vendor_cancellation_policy',
      ...policyData
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to save cancellation policy.');
  }
  return data;
}

export async function deleteVendorCancellationPolicy(policyId, vendorId) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'delete_vendor_cancellation_policy',
      id: policyId,
      vendor_id: vendorId
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to delete cancellation policy.');
  }
  return data;
}

export async function fetchVendorHoldSettings(vendorId = '') {
  try {
    const url = `${API_BASE}?resource=vendor_hold_settings&vendor_id=${encodeURIComponent(vendorId)}`;
    const res = await apiFetch(url);
    const data = await res.json();
    return data || null;
  } catch (err) {
    console.warn("fetchVendorHoldSettings error:", err);
    return null;
  }
}

export async function fetchAllVendorHoldSettings() {
  try {
    const url = `${API_BASE}?resource=all_vendor_hold_settings`;
    const res = await apiFetch(url);
    const data = await res.json();
    return data || {};
  } catch (err) {
    console.warn("fetchAllVendorHoldSettings error:", err);
    return {};
  }
}

export async function saveVendorHoldSettings(settingsData) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'save_vendor_hold_settings',
      ...settingsData
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to save hold settings.');
  }
  return data;
}

export async function adminVerifyPayment(bookingId, verificationStatus, rejectionReason = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'admin_verify_payment',
      booking_id: bookingId,
      verification_status: verificationStatus,
      rejection_reason: rejectionReason
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to update payment verification.');
  }
  return data;
}

export async function adminSettleVendorPayout(bookingId, payoutReference, payoutNotes = '', payoutAmount = null) {
  // Support both (bookingId, payoutReference, payoutNotes, payoutAmount) AND (bookingId, payoutReference, payoutAmount, payoutNotes)
  let notes = payoutNotes;
  let amount = payoutAmount;
  if (typeof payoutNotes === 'number' && (typeof payoutAmount === 'string' || payoutAmount === null || payoutAmount === undefined)) {
    amount = payoutNotes;
    notes = payoutAmount || '';
  }

  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'admin_settle_vendor_payout',
      booking_id: bookingId,
      payout_reference: payoutReference,
      vendor_payout_utr: payoutReference,
      payout_notes: notes,
      payout_amount: amount
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Vendor payout failed: Could not record vendor payout.');
  }
  return data;
}

export async function calculateCancellationRefund(bookingId, cancellationDatetime = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'calculate_cancellation_refund',
      booking_id: bookingId,
      cancellation_datetime: cancellationDatetime
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to calculate cancellation refund.');
  }
  return { status: 'success', success: true, ...data.calculation, calculation: data.calculation };
}

export async function customerCancelBooking(bookingId, reason = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'customer_cancel_booking',
      booking_id: bookingId,
      reason: reason
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to cancel booking.');
  }
  return { status: 'success', success: true, ...data };
}

// ─── WOW GOA CUSTOMER REVIEWS & RATINGS API ─────────────────────────────────

/**
 * Submit a customer review for a genuinely completed booking
 * @param {Object} reviewData { booking_id, rating, review_text, customer_phone, customer_email, customer_name }
 */
export async function submitCustomerReview(reviewData) {
  const res = await apiFetch(`${API_BASE}?action=submit_customer_review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'submit_customer_review',
      ...reviewData
    })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to submit review.');
  }
  return data;
}

/**
 * Fetch eligible completed bookings that have not yet been reviewed by the customer
 * @param {string|Object} query phone number string or object with phone/email/customer_id
 */
export async function fetchEligibleReviewBookings(query) {
  const phone = typeof query === 'string' ? query : (query?.phone || query?.mobile || '');
  const email = typeof query === 'object' ? (query?.email || '') : '';
  const customerId = typeof query === 'object' ? (query?.customer_id || query?.id || '') : '';

  const params = new URLSearchParams();
  params.set('resource', 'eligible_review_bookings');
  if (phone) params.set('phone', phone);
  if (email) params.set('email', email);
  if (customerId) params.set('customer_id', customerId);

  try {
    const res = await apiFetch(`${API_BASE}?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      return Array.isArray(data.bookings) ? data.bookings : [];
    }
  } catch (err) {
    console.warn('[API] fetchEligibleReviewBookings error:', err.message);
  }
  return [];
}

/**
 * Authoritatively check if a booking has a submitted review in the backend database
 * @param {string|number} bookingId
 * @returns {Promise<{ success: boolean, booking_id: string, has_reviewed: boolean, review: Object|null }>}
 */
export async function checkBookingReviewStatus(bookingId) {
  if (!bookingId) return { success: true, booking_id: bookingId, has_reviewed: false, review: null };
  try {
    const res = await apiFetch(`${API_BASE}?resource=booking_review_status&booking_id=${encodeURIComponent(bookingId)}`);
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (err) {
    console.warn('[API] checkBookingReviewStatus error:', err.message);
  }
  return { success: false, booking_id: bookingId, has_reviewed: false, review: null };
}

/**
 * Fetch all booking IDs that have already been reviewed by this customer in the backend database
 * @param {string|Object} query phone number string or object with phone/email/customer_id
 * @returns {Promise<string[]>}
 */
export async function fetchCustomerReviewedBookingIds(query) {
  const phone = typeof query === 'string' ? query : (query?.phone || query?.mobile || '');
  const email = typeof query === 'object' ? (query?.email || '') : '';
  const customerId = typeof query === 'object' ? (query?.customer_id || query?.id || '') : '';

  const params = new URLSearchParams();
  params.set('resource', 'customer_reviewed_booking_ids');
  if (phone) params.set('phone', phone);
  if (email) params.set('email', email);
  if (customerId) params.set('customer_id', customerId);

  try {
    const res = await apiFetch(`${API_BASE}?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      return Array.isArray(data.reviewed_booking_ids) ? data.reviewed_booking_ids.map(String) : [];
    }
  } catch (err) {
    console.warn('[API] fetchCustomerReviewedBookingIds error:', err.message);
  }
  return [];
}


/**
 * Fetch published reviews for public customer view
 * Strictly ordered by backend: 5-Star first down to 1-Star
 */
export async function fetchPublicReviews() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=public_reviews`);
    if (res.ok) {
      const data = await res.json();
      return Array.isArray(data.reviews) ? data.reviews : [];
    }
  } catch (err) {
    console.warn('[API] fetchPublicReviews error:', err.message);
  }
  return [];
}

/**
 * Fetch dynamic review statistics and list for Admin / Super Admin dashboard
 */
export async function fetchAdminReviewStats() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=admin_reviews`);
    if (res.ok) {
      const data = await res.json();
      return {
        stats: data.stats || {
          total_reviews: 0,
          average_rating: 5.0,
          star_5: 0,
          star_4: 0,
          star_3: 0,
          star_2: 0,
          star_1: 0
        },
        reviews: Array.isArray(data.reviews) ? data.reviews : []
      };
    }
  } catch (err) {
    console.warn('[API] fetchAdminReviewStats error:', err.message);
  }
  return {
    stats: { total_reviews: 0, average_rating: 5.0, star_5: 0, star_4: 0, star_3: 0, star_2: 0, star_1: 0 },
    reviews: []
  };
}

// ─── VENDOR DYNAMIC STOREFRONT & LIVE TRACKING SERVICES ───────────────────────

/**
 * Fetch vendor's website configuration for editing in the portal
 */
export async function fetchVendorWebsite(vendorId) {
  try {
    const res = await apiFetch(`${API_BASE}?action=get_vendor_website&vendor_id=${encodeURIComponent(vendorId)}`);
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (err) {
    console.warn('[API] fetchVendorWebsite error:', err.message);
  }
  return { success: false, error: 'Failed to load website settings' };
}

/**
 * Save / Update vendor website configuration from the setup wizard
 */
export async function saveVendorWebsite(payload) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_vendor_website',
        ...payload
      })
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] saveVendorWebsite error:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Fetch public storefront data by custom slug
 */
export async function fetchPublicStorefront(slug) {
  try {
    const res = await apiFetch(`${API_BASE}?action=get_public_storefront&slug=${encodeURIComponent(slug)}`);
    if (res.ok) {
      const data = await res.json();
      return data;
    }
    const errData = await res.json().catch(() => ({}));
    return { success: false, not_found: res.status === 404, error: errData.error || 'Failed to load storefront' };
  } catch (err) {
    console.warn('[API] fetchPublicStorefront error:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Track booking details for customer on vendor's website
 */
export async function trackVendorBooking(bookingId, phone, slug = '') {
  try {
    const res = await apiFetch(`${API_BASE}?action=track_vendor_booking&booking_id=${encodeURIComponent(bookingId)}&phone=${encodeURIComponent(phone)}&slug=${encodeURIComponent(slug)}`);
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] trackVendorBooking error:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Update vehicle handover details (car plate, start KM, fuel, deposit, agent)
 */
export async function updateBookingHandover(payload) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_booking_handover',
        ...payload
      })
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] updateBookingHandover error:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Update hotel check-in details (room number, checkin status, meal plan)
 */
export async function updateBookingCheckin(payload) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_booking_checkin',
        ...payload
      })
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] updateBookingCheckin error:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Dispatch booking voucher email to customer (automatic or manual resend)
 */
export async function sendBookingVoucherEmail(bookingId, recipientEmail = null) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'send_booking_voucher_email',
        booking_id: bookingId,
        recipient_email: recipientEmail
      })
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] sendBookingVoucherEmail error:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Record a storefront visitor lead (captures unbooked visitors with discount voucher)
 */
export async function recordStorefrontLead(payload) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'record_storefront_lead',
        ...payload
      })
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] recordStorefrontLead error:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Fetch all storefront visitor leads (Admin & Super Admin ONLY)
 */
export async function fetchStorefrontLeads() {
  try {
    const res = await apiFetch(`${API_BASE}?action=get_storefront_leads`);
    const data = await res.json();
    if (!data?.success) throw new Error(data?.error || 'Could not load storefront leads.');
    return data.leads || [];
  } catch (err) {
    console.warn('[API] fetchStorefrontLeads error:', err.message);
    throw err; // the page shows the reason instead of a silent "no leads"
  }
}

/**
 * Update notes or status on a storefront lead (Admin action)
 */
export async function updateStorefrontLead(leadId, notes) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_storefront_lead',
        id: leadId,
        notes: notes
      })
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.warn('[API] updateStorefrontLead error:', err.message);
    return { success: false, error: err.message };
  }
}

// ============================================================================
// TAXI B2B & STOREFRONT DISPATCH API HELPERS
// ============================================================================

export async function createCabBooking(bookingData) {
  try {
    const res = await apiFetch(`${API_BASE}?action=cab_create_booking`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bookingData)
    });
    return await res.json();
  } catch (err) {
    console.warn('[API] createCabBooking error:', err.message);
    return { success: false, error: err.message };
  }
}

export async function fetchVendorDispatches(vendorId = 'taxi_vendor_goa') {
  try {
    const res = await apiFetch(`${API_BASE}?resource=vendor_dispatches&vendor_id=${encodeURIComponent(vendorId)}`);
    return await res.json();
  } catch (err) {
    console.warn('[API] fetchVendorDispatches error:', err.message);
    return { success: false, dispatches: [], counts: {} };
  }
}

export async function assignVendorDispatch(assignData) {
  try {
    const res = await apiFetch(`${API_BASE}?action=vendor_assign_dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(assignData)
    });
    return await res.json();
  } catch (err) {
    console.warn('[API] assignVendorDispatch error:', err.message);
    return { success: false, error: err.message };
  }
}

export async function fetchDriverActiveDuty(driverId = 'drv-suresh') {
  try {
    const res = await apiFetch(`${API_BASE}?resource=driver_active_duty&driver_id=${encodeURIComponent(driverId)}`);
    return await res.json();
  } catch (err) {
    console.warn('[API] fetchDriverActiveDuty error:', err.message);
    return { success: false };
  }
}

export async function updateDriverTripStatus(statusData) {
  try {
    const res = await apiFetch(`${API_BASE}?action=driver_update_status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(statusData)
    });
    return await res.json();
  } catch (err) {
    console.warn('[API] updateDriverTripStatus error:', err.message);
    return { success: false, error: err.message };
  }
}

export async function pingDriverGps(telematicsData) {
  try {
    const res = await apiFetch(`${API_BASE}?action=driver_ping_gps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(telematicsData)
    });
    return await res.json();
  } catch (err) {
    console.warn('[API] pingDriverGps error:', err.message);
    return { success: false, error: err.message };
  }
}

// Phone the passenger booked the cab with (saved by the cab booking screen), used to prove the ride is theirs.
function getRiderPhone(dispatchId = '') {
  try {
    const ride = JSON.parse(localStorage.getItem('wowgoa_active_ride') || 'null');
    if (ride && ride.passengerPhone && (!dispatchId || !ride.refId || String(ride.refId) === String(dispatchId))) return String(ride.passengerPhone);
  } catch (e) {}
  try { const p = localStorage.getItem('wowgoa_rider_phone'); if (p) return p; } catch (e) {}
  try { const c = JSON.parse(localStorage.getItem('customerUser') || 'null'); if (c && c.phone) return String(c.phone); } catch (e) {}
  return '';
}

export async function fetchRideLiveTrack(dispatchId = '', phone = '') {
  try {
    let url = `${API_BASE}?resource=ride_live_track`;
    if (dispatchId) url += `&id=${encodeURIComponent(dispatchId)}`;
    const ridePhone = phone || getRiderPhone(dispatchId);
    if (ridePhone) url += `&phone=${encodeURIComponent(ridePhone)}`;
    const res = await apiFetch(url);
    return await res.json();
  } catch (err) {
    console.warn('[API] fetchRideLiveTrack error:', err.message);
    return { success: false };
  }
}

export async function fetchVendorTelematics() {
  try {
    const res = await apiFetch(`${API_BASE}?resource=vendor_telematics`);
    return await res.json();
  } catch (err) {
    console.warn('[API] fetchVendorTelematics error:', err.message);
    return { success: false, active_units: [] };
  }
}

export async function rateCustomerTrip(rateData) {
  try {
    const withPhone = { ...rateData, phone: rateData.phone || getRiderPhone(rateData.dispatch_id || rateData.id || '') };
    const res = await apiFetch(`${API_BASE}?action=customer_rate_trip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(withPhone)
    });
    return await res.json();
  } catch (err) {
    console.warn('[API] rateCustomerTrip error:', err.message);
    return { success: false, error: err.message };
  }
}

export async function fetchCustomerPastTrips(phone = '') {
  try {
    let url = `${API_BASE}?resource=customer_trips`;
    if (phone) url += `&phone=${encodeURIComponent(phone)}`;
    const res = await apiFetch(url);
    return await res.json();
  } catch (err) {
    console.warn('[API] fetchCustomerPastTrips error:', err.message);
    return { success: false, trips: [] };
  }
}

export async function cancelCabRide(dispatchId, reason = 'Cancelled by passenger', phone = '') {
  try {
    const res = await apiFetch(`${API_BASE}?action=cancel_booking`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dispatch_id: dispatchId, reason, phone: phone || getRiderPhone(dispatchId) })
    });
    return await res.json();
  } catch (err) {
    console.warn('[API] cancelCabRide error:', err.message);
    return { success: false, error: err.message };
  }
}

// ==========================================
// Hotel Nearby Destinations & Highlights API
// ==========================================

export async function fetchHotelDestinations(hotelId = '') {
  try {
    let url = `${API_BASE}?resource=hotel_destinations`;
    if (hotelId) url += `&hotel_id=${encodeURIComponent(hotelId)}`;
    const res = await apiFetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    return data.destinations || [];
  } catch (err) {
    console.warn('[API] fetchHotelDestinations error:', err.message);
    return [];
  }
}

export async function fetchVendorHotelDestinations(vendorId = '', hotelId = '') {
  try {
    let url = `${API_BASE}?resource=vendor_hotel_destinations`;
    if (vendorId) url += `&vendor_id=${encodeURIComponent(vendorId)}`;
    if (hotelId) url += `&hotel_id=${encodeURIComponent(hotelId)}`;
    const res = await apiFetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    return data.destinations || [];
  } catch (err) {
    console.warn('[API] fetchVendorHotelDestinations error:', err.message);
    return [];
  }
}

export async function fetchAdminHotelDestinations(status = 'all', hotelId = 'all') {
  try {
    let url = `${API_BASE}?resource=admin_hotel_destinations&status=${encodeURIComponent(status)}&hotel_id=${encodeURIComponent(hotelId)}`;
    const res = await apiFetch(url);
    if (!res.ok) throw new Error('Failed to fetch admin destinations');
    return await res.json();
  } catch (err) {
    console.warn('[API] fetchAdminHotelDestinations error:', err.message);
    return { destinations: [], counts: {} };
  }
}

export async function addHotelDestination(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add_hotel_destination', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to add nearby destination');
  return data;
}

export async function updateHotelDestination(payload) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update_hotel_destination', ...payload })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update destination');
  return data;
}

export async function deleteHotelDestination(id, hotelId = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete_hotel_destination', id, hotel_id: hotelId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to delete destination');
  return data;
}

export async function submitHotelDestinationApproval(id, hotelId = '') {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'submit_hotel_destination_approval', id, hotel_id: hotelId })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to submit destination for approval');
  return data;
}

export async function approveHotelDestination(id) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'approve_hotel_destination', id })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to approve destination');
  return data;
}

export async function rejectHotelDestination(id, reason) {
  const res = await apiFetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'reject_hotel_destination', id, rejection_reason: reason })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Failed to reject destination');
  return data;
}

// ==========================================
// Hotelbeds (HBX Group) test booking flow
// search -> checkrate -> book -> cancel. Each call returns { success, error?, ... }.
// ==========================================
async function hotelbedsCall(action, params = {}) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...params }),
    });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return data;
    return { success: false, error: `Server error (HTTP ${res.status}).` };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Is the backend running?' };
  }
}

export const hotelbedsStatus = () => hotelbedsCall('hotelbeds_status');
export const hotelbedsSearch = (params) => hotelbedsCall('hotelbeds_search', params);
export const hotelbedsPaymentInfo = () => hotelbedsCall('hotelbeds_payment_info');
export const hotelbedsCheckRate = (rateKey) => hotelbedsCall('hotelbeds_checkrate', { rate_key: rateKey });
export const hotelbedsBook = (params) => hotelbedsCall('hotelbeds_book', params);
export const hotelbedsCancel = (bookingId, reference) => hotelbedsCall('hotelbeds_cancel', { booking_id: bookingId, reference });

// Nuitee (LiteAPI) hotels: read-only list, details and live prices (same request style as Hotelbeds).
export const liteapiStatus = () => hotelbedsCall('liteapi_status');
export const liteapiSearch = (params) => hotelbedsCall('liteapi_search', params);
export const liteapiHotel = (params) => hotelbedsCall('liteapi_hotel', params);
export const liteapiHotelReviews = (hotelId) => hotelbedsCall('liteapi_hotel_reviews', { hotel_id: hotelId });
export const liteapiHotelPhotoCats = (hotelId) => hotelbedsCall('liteapi_hotel_photo_cats', { hotel_id: hotelId });
export const liteapiHotelCard = (hotelId) => hotelbedsCall('liteapi_hotel_card', { hotel_id: hotelId });
export const liteapiHotelFlex = (params) => hotelbedsCall('liteapi_hotel_flex', params);
export const liteapiAiSearch = (q) => hotelbedsCall('liteapi_ai_search', { q });
export const liteapiVoice = (params) => hotelbedsCall('liteapi_voice', params);
export const liteapiVoiceSay = (params) => hotelbedsCall('liteapi_voice_say', params);
// Nuitee Experiences: Goa tours & activities (prices in INR with WOW GOA markup)
export const liteapiExpStatus = () => hotelbedsCall('liteapi_exp_status');
export const liteapiExpIdeas = () => hotelbedsCall('liteapi_exp_ideas'); // Viator: Goa places + trending tours for the search box
export const liteapiExpSuggest = (q) => hotelbedsCall('liteapi_exp_suggest', { q }); // Viator: live smart search while typing
export const liteapiExpAttractions = () => hotelbedsCall('liteapi_exp_attractions'); // Viator: Goa attractions with tour counts
export const liteapiExpTours = (params) => hotelbedsCall('liteapi_exp_tours', params);
export const liteapiExpTour = (tourId) => hotelbedsCall('liteapi_exp_tour', { tour_id: tourId });
export const liteapiExpReviews = (tourId, offset) => hotelbedsCall('liteapi_exp_reviews', { tour_id: tourId, offset });
export const liteapiExpOptions = (tourId, date, people) => hotelbedsCall('liteapi_exp_options', { tour_id: tourId, date, people });
export const liteapiPaymentInfo = () => hotelbedsCall('liteapi_payment_info');
export const liteapiPrebook = (offerId) => hotelbedsCall('liteapi_prebook', { offer_id: offerId });
export const liteapiBook = (params) => hotelbedsCall('liteapi_book', params);
export const liteapiCancel = (bookingId, reference) => hotelbedsCall('liteapi_cancel', { booking_id: bookingId, reference });
export const liteapiFlightAirports = (q) => hotelbedsCall('liteapi_flight_airports', { q });
export const liteapiFlightSearch = (params) => hotelbedsCall('liteapi_flight_search', params);
// Lowest one-way fare per day seen in real searches of the last 3 hours (fare calendar): { fares: { 'YYYY-MM-DD': price } }
export const liteapiFlightFares = (params) => hotelbedsCall('liteapi_flight_fares', params);
export const liteapiFlightRoutes = () => hotelbedsCall('liteapi_flight_routes', {});
export const liteapiFlightDayLow = (params) => hotelbedsCall('liteapi_flight_day_low', params);
export const liteapiFlightVerify = (offerId, legDest = []) => hotelbedsCall('liteapi_flight_verify', {
  offer_id: offerId, ...(legDest && legDest.length ? { leg_dest: legDest } : {}),
});
export const liteapiFlightPrebook = (params) => hotelbedsCall('liteapi_flight_prebook', params);
export const liteapiFlightServices = (params) => hotelbedsCall('liteapi_flight_services', params);
export const liteapiFlightBook = (params) => hotelbedsCall('liteapi_flight_book', params);
export const liteapiFlightCancel = (bookingId, manageToken = '') => hotelbedsCall('liteapi_flight_cancel', { booking_id: bookingId, manage_token: manageToken });
// Flight payment (Razorpay, verified on the server) -> booking. Amounts are always worked out by the server.
export const liteapiFlightPayOrder = (params) => hotelbedsCall('liteapi_flight_pay_order', params);
export const liteapiFlightPayVerify = (params) => hotelbedsCall('liteapi_flight_pay_verify', params);
export const liteapiFlightPayStatus = (orderId) => hotelbedsCall('liteapi_flight_pay_status', { order_id: orderId });
export const liteapiFlightPayFailed = (orderId, reason) => hotelbedsCall('liteapi_flight_pay_failed', { order_id: orderId, reason });
export const liteapiFlightBooking = (bookingId, manageToken = '', refresh = false) => hotelbedsCall('liteapi_flight_booking', { booking_id: bookingId, manage_token: manageToken, refresh: refresh ? 1 : 0 });
export const liteapiFlightMyBookings = () => hotelbedsCall('liteapi_flight_my_bookings');
export const liteapiFlightCancelQuote = (bookingId, manageToken = '') => hotelbedsCall('liteapi_flight_cancel_quote', { booking_id: bookingId, manage_token: manageToken });
export const adminFlightBookings = (q = '', status = '') => hotelbedsCall('admin_flight_bookings', { q, status });
export const adminFlightErrors = () => hotelbedsCall('admin_flight_errors');
export const adminFlightRefund = (bookingId, amount) => hotelbedsCall('admin_flight_refund', { booking_id: bookingId, amount });

// Fixed Departure packages (Air IQ flight + Goa hotel in Deluxe / Premium / VIP). fdAdmin* = admin / super admin only.
export const fdAdminStatus = () => hotelbedsCall('fd_admin_status');
export const fdAdminSectors = () => hotelbedsCall('fd_admin_sectors');
export const fdAdminDates = (origin, destination) => hotelbedsCall('fd_admin_dates', { origin, destination });
export const fdAdminFlights = (origin, destination, date) => hotelbedsCall('fd_admin_flights', { origin, destination, date });
export const fdAdminHotels = (tier, q = '', extra = {}) => hotelbedsCall('fd_admin_hotels', { tier, q, ...extra }); // extra: checkin, checkout, meal, hotel_id, limit
export const fdAdminList = (status = '') => hotelbedsCall('fd_admin_list', { status });
export const fdAdminGet = (id) => hotelbedsCall('fd_admin_get', { id });
export const fdAdminSave = (pkg, tiers) => hotelbedsCall('fd_admin_save', { package: pkg, tiers });
export const fdAdminSetStatus = (id, status) => hotelbedsCall('fd_admin_status_set', { id, status });
export const fdAdminDelete = (id) => hotelbedsCall('fd_admin_delete', { id });
export const fdList = () => hotelbedsCall('fd_list');
// Fixed Departures, 3 kinds (category: no_flight | with_flight | choose_own), hand-typed hotels. Admin / super admin only.
export const fdxAdminList = (category) => hotelbedsCall('fdx_admin_list', { category });
export const fdxAdminGet = (id) => hotelbedsCall('fdx_admin_get', { id });
export const fdxAdminSave = (pkg, hotels, publish = false) => hotelbedsCall('fdx_admin_save', { package: pkg, hotels, publish: publish ? 1 : 0 });
export const fdxAdminSetStatus = (id, status) => hotelbedsCall('fdx_admin_status_set', { id, status });
export const fdxAdminDelete = (id) => hotelbedsCall('fdx_admin_delete', { id });
export const fdxList = (category) => hotelbedsCall('fdx_list', { category });   // public: live packages of one kind
export const fdxGet = (id) => hotelbedsCall('fdx_get', { id });                 // public: one package with its hotels
// Choose Own (the customer builds the trip, no package): Air IQ cities → dates → fares, and a picked hotel's live price
export const fdxOwnCities = () => hotelbedsCall('fdx_own_cities', {});
export const fdxOwnDates = (origin) => hotelbedsCall('fdx_own_dates', { origin });
export const fdxOwnFare = (origin, date, dir = 'go') => hotelbedsCall('fdx_own_fare', { origin, date, dir });
export const fdxOwnHotel = (params) => hotelbedsCall('fdx_own_hotel', params); // hotel_id, level, date, nights, adults, children
export const fdGet = (id) => hotelbedsCall('fd_get', { id });
export const fdHotelOptions = (params) => hotelbedsCall('fd_hotel_options', params);
// Flight itinerary PDF for the owner (signed in) or the confirmation-page link. Returns { success, blob } or { success: false, error }.
export async function liteapiFlightVoucherPdf(bookingId, manageToken = '') {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'liteapi_flight_voucher', booking_id: bookingId, manage_token: manageToken }),
    });
    const type = res.headers.get('Content-Type') || '';
    if (!res.ok || !type.includes('application/pdf')) {
      const data = await res.json().catch(() => null);
      return { success: false, error: (data && data.error) || `Server error (HTTP ${res.status}).` };
    }
    return { success: true, blob: await res.blob() };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please try again.' };
  }
}

// Booking voucher PDF (same file as the confirmation email). Returns { success, blob } or { success: false, error }.
export async function downloadBookingVoucherPdf(bookingId) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'download_booking_voucher', booking_id: bookingId }),
    });
    const type = res.headers.get('Content-Type') || '';
    if (!res.ok || !type.includes('application/pdf')) {
      const data = await res.json().catch(() => null);
      return { success: false, error: (data && data.error) || `Server error (HTTP ${res.status}).` };
    }
    return { success: true, blob: await res.blob() };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Please try again.' };
  }
}

// Public hotel details (address, stars, photo, policies) for the on-screen booking voucher.
export const voucherPropertyInfo = ({ hotelId = '', hbCode = 0 } = {}) =>
  hotelbedsCall('voucher_property_info', { hotel_id: hotelId, hb_code: hbCode });

// Re-export unified Taxi B2B operations client as default export
export { default } from './taxiApiClient';

// ── WOW GOA Membership + Community (backend/membership.php) ─────────────────────
// Customer pages send the customer's own sign-in first (a staff login in the same browser must not take over).
async function memberCall(action, params = {}) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      token: getCustomerToken() || getAuthToken(),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...params }),
    });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return data;
    return { success: false, error: `Server error (HTTP ${res.status}).` };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Is the backend running?' };
  }
}
export const memberPlans = () => memberCall('member_plans');
export const memberMe = () => memberCall('member_me');
export const memberPayOrder = (params) => memberCall('member_pay_order', params);           // plan_id, name, email, phone
export const memberPayVerify = (params) => memberCall('member_pay_verify', params);         // order_id + razorpay_* fields
export const memberPayFailed = (orderId, reason) => memberCall('member_pay_failed', { order_id: orderId, reason });
export const memberAdminList = (q = '') => hotelbedsCall('member_admin_list', { q });
export const memberAdminPlanSave = (plan) => hotelbedsCall('member_admin_plan_save', plan);
export const memberAdminSettingsSave = (settings) => hotelbedsCall('member_admin_settings_save', settings);
export const memberAdminGrant = (params) => hotelbedsCall('member_admin_grant', params);       // phone, plan_id, name, note
export const memberAdminCancel = (id, note) => hotelbedsCall('member_admin_cancel', { id, note });

// ── Jenny, the video assistant (backend/jenny.php) ─────────────────────────────
export const jennyManifest = (lang) => hotelbedsCall('jenny_manifest', { lang });
export const jennyQuestionAdd = (params) => hotelbedsCall('jenny_question_add', params);       // question, lang, page
export const jennyAdminList = () => hotelbedsCall('jenny_admin_list');
export const jennyAdminLineSave = (line) => hotelbedsCall('jenny_admin_line_save', line);      // id, topic, ask, note, texts{lang}, checked{lang}, from_question
export const jennyAdminLineHide = (id) => hotelbedsCall('jenny_admin_line_hide', { id });
export const jennyAdminCheck = (lineId, lang, checked) => hotelbedsCall('jenny_admin_check', { line_id: lineId, lang, checked: checked ? 1 : 0 });
export const jennyAdminImportCsv = (csv) => hotelbedsCall('jenny_admin_import_csv', { csv });
export const jennyAdminExportCsv = () => hotelbedsCall('jenny_admin_export_csv');
export const jennyAdminJobs = (lang = '') => hotelbedsCall('jenny_admin_jobs', { lang, limit: 500 });
export const jennyAdminLangsSave = (langs) => hotelbedsCall('jenny_admin_langs_save', { langs });
export const jennyAdminQuestionSet = (id, status, lineId = '') => hotelbedsCall('jenny_admin_question_set', { id, status, line_id: lineId });
export const jennyAdminClipReset = (lineId, lang) => hotelbedsCall('jenny_admin_clip_reset', { line_id: lineId, lang });
export const jennyAdminTokenCreate = (name) => hotelbedsCall('jenny_admin_token_create', { name });
export const jennyAdminTokenRevoke = (id) => hotelbedsCall('jenny_admin_token_revoke', { id });
export async function jennyAdminClipUpload(lineId, lang, version, file) {
  const form = new FormData();
  form.append('action', 'jenny_admin_clip_upload');
  form.append('line_id', lineId);
  form.append('lang', lang);
  form.append('version', String(version));
  form.append('clip', file);
  try {
    const res = await apiFetch(API_BASE, { method: 'POST', body: form });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return data;
    return { success: false, error: `Server error (HTTP ${res.status}).` };
  } catch (err) {
    return { success: false, error: 'Cannot reach the server. Is the backend running?' };
  }
}
/** Full link for a clip path from the server ("uploads/jenny/en/...mp4"). */
export const jennySimliToken = () => hotelbedsCall('jenny_simli_token'); // live lip-sync face pass (Simli)
/** Jenny's human-like English voice for one sentence: a WAV blob, or null (then the browser voice is used). */
export async function jennyTts(text) {
  try {
    const res = await apiFetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'jenny_tts', text }),
    });
    const ct = (res.headers && res.headers.get('content-type')) || '';
    if (!res.ok || !ct.includes('audio')) return null;
    return await res.blob();
  } catch (e) {
    return null;
  }
}
export const jennyClipUrl = (path) => (path ? API_BASE.replace(/api\.php$/, '') + path : '');

export const communityMe = () => memberCall('community_me');
export const communityList = (params = {}) => memberCall('community_list', params);         // topic, q, page, mine
export const communityGet = (id) => memberCall('community_get', { id });
export const communitySetName = (displayName) => memberCall('community_set_name', { display_name: displayName });
export const communityPost = (params) => memberCall('community_post', params);               // topic, title, body
export const communityReply = (postId, body) => memberCall('community_reply', { post_id: postId, body });
export const communityLike = (postId) => memberCall('community_like', { post_id: postId });
export const communityReport = (kind, id, reason) => memberCall('community_report', { kind, id, reason });
export const communityDeleteOwn = (kind, id) => memberCall('community_delete_own', { kind, id });
export const communityAdminReports = (status = 'open') => hotelbedsCall('community_admin_reports', { status });
export const communityAdminSetStatus = (kind, id, status) => hotelbedsCall('community_admin_set_status', { kind, id, status });
export const communityAdminReportClose = (id) => hotelbedsCall('community_admin_report_close', { id });
export const communityAdminPin = (id, pinned) => hotelbedsCall('community_admin_pin', { id, pinned });
export const communityAdminBlock = (params) => hotelbedsCall('community_admin_block', params);  // user_id, blocked, reason, hide_all
