import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BedDouble,
  CheckCircle2,
  Clock,
  Hotel,
  Loader2,
  MapPin,
  Navigation,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import * as api from '../../services/api';
import ImageCarousel from '../common/ImageCarousel';
import { NAVY, ORANGE } from '../guides/GuideShared';
import { lockScroll, unlockScroll } from '../../utils/scrollLock';

/**
 * Full public property details modal for Stranger Trips hotels (photos, amenities,
 * check-in/out times, trip-room specs, nearby places, house rules, and guest reviews).
 * Intentionally omits standalone hotel checkout prices/buttons so travellers stay in
 * their Stranger Trip booking flow without rate confusion.
 */
export default function TribeHotelModal({ departureCode, fallbackName = '', fallbackCity = '', onClose }) {
  const [hotel, setHotel] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!departureCode) return;
    setLoading(true);
    setError('');
    const r = await api.tribePublicHotel(departureCode);
    setLoading(false);
    if (r?.success && r.hotel) setHotel(r.hotel);
    else setError(r?.error || 'Could not load hotel details right now.');
  }, [departureCode]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    lockScroll('tribe-hotel-modal');
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      // Let ImageCarousel lightbox handle Escape first if open above this modal
      if (document.body.querySelector('[style*="999999"]')) return;
      onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unlockScroll('tribe-hotel-modal');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const title = hotel?.name || fallbackName || 'Hotel details';
  const subtitle = hotel?.address || [hotel?.area, hotel?.city || fallbackCity].filter(Boolean).join(', ');
  const stars = hotel?.stars || 0;
  const rating = hotel?.rating;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${title} details`}
      data-testid="tribe-hotel-modal"
      data-scrollable="true"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(11, 25, 44, 0.78)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        zIndex: 10550,
        padding: '14px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        className="card border-0 rounded-4 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '880px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          background: '#F4F6FA',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.45)',
        }}
      >
        {/* Header */}
        <div
          className="d-flex justify-content-between align-items-start gap-3 px-3 px-md-4 py-3 text-white flex-shrink-0"
          style={{ background: NAVY }}
        >
          <div style={{ minWidth: 0 }}>
            <div className="d-flex align-items-center flex-wrap gap-2 mb-1">
              <span
                className="badge rounded-pill d-inline-flex align-items-center gap-1"
                style={{ background: 'rgba(255, 99, 51, 0.2)', color: '#FDBA74', fontSize: 11 }}
              >
                <Hotel size={12} />
                {hotel?.property_type || 'Trip Stay'}
              </span>
              {stars > 0 && (
                <span className="badge rounded-pill bg-white text-dark d-inline-flex align-items-center gap-1" style={{ fontSize: 11 }}>
                  <Star size={11} fill="#F59E0B" color="#F59E0B" />
                  {/star/i.test(hotel?.badge || '') ? hotel.badge : `${stars}-Star${hotel?.badge ? ` · ${hotel.badge}` : ''}`}
                </span>
              )}
              {rating != null && (
                <span
                  className="badge rounded-pill d-inline-flex align-items-center gap-1"
                  style={{ background: '#DCFCE7', color: '#15803D', fontSize: 11 }}
                >
                  {rating} / 5 Guest Score
                </span>
              )}
            </div>
            <h2 className="fw-bold fs-5 mb-0 text-white">{title}</h2>
            {subtitle && (
              <div className="small mt-1 d-flex align-items-start gap-1" style={{ color: 'rgba(255,255,255,.78)' }}>
                <MapPin size={13} className="flex-shrink-0 mt-1" />
                <span>{subtitle}</span>
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn btn-sm rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0"
            aria-label="Close hotel details"
            data-testid="tribe-hotel-modal-close-top"
            onClick={onClose}
            style={{ width: 34, height: 34, background: 'rgba(255,255,255,.14)', color: '#fff', border: 0 }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-3 p-md-4" style={{ overflowY: 'auto', flex: '1 1 auto' }}>
          {loading && (
            <div className="text-center py-5 text-muted">
              <Loader2 size={24} className="me-2" /> Loading hotel details…
            </div>
          )}

          {!loading && error && (
            <div className="bg-white rounded-4 p-4 text-center shadow-sm">
              <div className="text-danger small mb-3">{error}</div>
              <button type="button" className="btn btn-sm btn-dark rounded-pill px-4" onClick={load}>
                Try again
              </button>
            </div>
          )}

          {!loading && !error && hotel && (
            <div className="d-flex flex-column gap-3">
              {/* Gallery */}
              {hotel.images?.length > 0 && (
                <div className="bg-white rounded-4 p-2 p-md-3 shadow-sm">
                  <ImageCarousel images={hotel.images} alt={hotel.name} height="300px" rounded="12px" />
                </div>
              )}

              {/* Quick Info Strip */}
              {(hotel.checkin_time || hotel.checkout_time || hotel.area || hotel.location) && (
                <div className="row g-2">
                  {hotel.checkin_time && (
                    <div className="col-6 col-md-4">
                      <div className="bg-white rounded-4 p-3 shadow-sm h-100">
                        <div className="small text-muted d-flex align-items-center gap-1"><Clock size={13} /> Check-in</div>
                        <div className="fw-bold" style={{ color: NAVY }}>{hotel.checkin_time}</div>
                      </div>
                    </div>
                  )}
                  {hotel.checkout_time && (
                    <div className="col-6 col-md-4">
                      <div className="bg-white rounded-4 p-3 shadow-sm h-100">
                        <div className="small text-muted d-flex align-items-center gap-1"><Clock size={13} /> Check-out</div>
                        <div className="fw-bold" style={{ color: NAVY }}>{hotel.checkout_time}</div>
                      </div>
                    </div>
                  )}
                  {(hotel.location || hotel.area) && (
                    <div className="col-12 col-md-4">
                      <div className="bg-white rounded-4 p-3 shadow-sm h-100">
                        <div className="small text-muted d-flex align-items-center gap-1"><MapPin size={13} /> Neighbourhood</div>
                        <div className="fw-bold text-truncate" style={{ color: NAVY }} title={hotel.location || hotel.area}>
                          {hotel.location || hotel.area}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Description & Amenities */}
              {(hotel.description || hotel.amenities?.length > 0) && (
                <div className="bg-white rounded-4 p-3 p-md-4 shadow-sm">
                  <h3 className="fw-bold fs-6 mb-2 d-flex align-items-center gap-2" style={{ color: NAVY }}>
                    <Sparkles size={16} style={{ color: ORANGE }} /> About this property
                  </h3>
                  {hotel.description && (
                    <p className="small text-muted mb-3" style={{ whiteSpace: 'pre-line' }}>
                      {hotel.description}
                    </p>
                  )}
                  {hotel.amenities?.length > 0 && (
                    <>
                      <div className="small fw-semibold mb-2" style={{ color: NAVY }}>Amenities & Facilities</div>
                      <div className="d-flex flex-wrap gap-2">
                        {hotel.amenities.map((am) => (
                          <span
                            key={am}
                            className="badge rounded-pill bg-light text-dark border d-inline-flex align-items-center gap-1 fw-normal"
                            style={{ padding: '6px 11px', fontSize: 12 }}
                          >
                            <CheckCircle2 size={13} style={{ color: '#15803D' }} />
                            {am}
                          </span>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Trip Room Categories */}
              {hotel.rooms?.length > 0 && (
                <div className="bg-white rounded-4 p-3 p-md-4 shadow-sm">
                  <h3 className="fw-bold fs-6 mb-3 d-flex align-items-center gap-2" style={{ color: NAVY }}>
                    <BedDouble size={16} style={{ color: ORANGE }} /> Rooms on this trip
                  </h3>
                  <div className="d-flex flex-column gap-3">
                    {hotel.rooms.map((rm) => (
                      <div key={rm.id} className="border rounded-4 p-3" style={{ borderColor: '#E2E8F0' }}>
                        <div className="row g-3 align-items-center">
                          {rm.images?.[0] && (
                            <div className="col-sm-4">
                              <img
                                src={rm.images[0]}
                                alt={rm.name}
                                className="rounded-3 w-100"
                                style={{ height: 120, objectFit: 'cover' }}
                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                              />
                            </div>
                          )}
                          <div className={rm.images?.[0] ? 'col-sm-8' : 'col-12'}>
                            <div className="fw-bold" style={{ color: NAVY }}>{rm.name}</div>
                            <div className="d-flex flex-wrap gap-2 my-1 small text-muted">
                              {rm.bed_type && <span><BedDouble size={12} className="me-1" />{rm.bed_type} bed</span>}
                              {rm.room_size && <span>· {rm.room_size} {rm.room_size_unit || 'sqft'}</span>}
                              {rm.view_type && <span>· {rm.view_type}</span>}
                              {rm.max_adults && <span>· <Users size={12} className="me-1" />Up to {rm.max_adults} adults</span>}
                            </div>
                            {rm.stay_modes?.length > 0 && (
                              <div className="d-flex flex-wrap gap-1 my-1">
                                {rm.stay_modes.map((m) => (
                                  <span
                                    key={m}
                                    className="badge rounded-pill"
                                    style={{ background: '#FFF7ED', color: '#C2410C', border: '1px solid #FED7AA', fontSize: 11 }}
                                  >
                                    {m}
                                  </span>
                                ))}
                              </div>
                            )}
                            {rm.description && <p className="small text-muted mb-1 mt-1">{rm.description}</p>}
                            {rm.amenities?.length > 0 && (
                              <div className="small text-muted mt-1">
                                {rm.amenities.slice(0, 6).join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Nearby Destinations */}
              {hotel.nearby_destinations?.length > 0 && (
                <div className="bg-white rounded-4 p-3 p-md-4 shadow-sm">
                  <h3 className="fw-bold fs-6 mb-3 d-flex align-items-center gap-2" style={{ color: NAVY }}>
                    <Navigation size={16} style={{ color: ORANGE }} /> Nearby beaches & landmarks
                  </h3>
                  <div className="row g-3">
                    {hotel.nearby_destinations.map((dest) => {
                      const timeText = dest.walking_time_minutes != null && dest.travel_mode === 'Walking'
                        ? `${dest.walking_time_minutes} min walk`
                        : dest.driving_time_minutes != null
                          ? `${dest.driving_time_minutes} min drive`
                          : '';
                      const distText = dest.distance_value != null
                        ? `${dest.distance_value} ${dest.distance_unit || ''}`.trim()
                        : '';
                      return (
                        <div className="col-md-6" key={dest.id || dest.name}>
                          <div className="border rounded-4 p-2 d-flex gap-2 h-100 align-items-start" style={{ borderColor: '#E2E8F0' }}>
                            {dest.image && (
                              <img
                                src={dest.image}
                                alt={dest.name}
                                className="rounded-3 flex-shrink-0"
                                style={{ width: 68, height: 68, objectFit: 'cover' }}
                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                              />
                            )}
                            <div style={{ minWidth: 0 }}>
                              <div className="fw-semibold small" style={{ color: NAVY }}>{dest.name}</div>
                              <div className="text-muted" style={{ fontSize: 12 }}>
                                {[dest.category, distText, timeText].filter(Boolean).join(' · ')}
                              </div>
                              {dest.description && (
                                <div className="text-muted mt-1" style={{ fontSize: 12 }}>{dest.description}</div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Property Rules */}
              {hotel.policies?.length > 0 && (
                <div className="bg-white rounded-4 p-3 p-md-4 shadow-sm">
                  <h3 className="fw-bold fs-6 mb-2 d-flex align-items-center gap-2" style={{ color: NAVY }}>
                    <ShieldCheck size={16} style={{ color: ORANGE }} /> House rules & property policies
                  </h3>
                  <div className="row g-3">
                    {hotel.policies.map(([heading, lines]) => (
                      <div className="col-md-6" key={heading}>
                        <div className="fw-semibold small mb-1" style={{ color: NAVY }}>{heading}</div>
                        <ul className="small text-muted mb-0 ps-3">
                          {(lines || []).map((ln) => <li key={ln}>{ln}</li>)}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Verified Guest Reviews */}
              {hotel.reviews?.length > 0 && (
                <div className="bg-white rounded-4 p-3 p-md-4 shadow-sm">
                  <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
                    <h3 className="fw-bold fs-6 mb-0 d-flex align-items-center gap-2" style={{ color: NAVY }}>
                      <Star size={16} style={{ color: ORANGE }} /> Guest reviews
                    </h3>
                    {hotel.reviews_summary && (
                      <div className="small fw-semibold" style={{ color: '#15803D' }}>
                        {hotel.reviews_summary.overall_rating} / 5 · {hotel.reviews_summary.label} ({hotel.reviews_summary.total_reviews} review{hotel.reviews_summary.total_reviews === 1 ? '' : 's'})
                      </div>
                    )}
                  </div>
                  <div className="d-flex flex-column gap-2">
                    {hotel.reviews.map((rev) => (
                      <div key={rev.id} className="border rounded-3 p-3" style={{ borderColor: '#E2E8F0' }}>
                        <div className="d-flex justify-content-between align-items-center gap-2 mb-1">
                          <span className="fw-semibold small" style={{ color: NAVY }}>{rev.guest_name || 'Guest'}</span>
                          <span className="badge rounded-pill bg-success-subtle text-success-emphasis">{rev.rating} / 5</span>
                        </div>
                        {rev.comment && <div className="small text-muted">{rev.comment}</div>}
                        {rev.reply && (
                          <div className="small mt-2 ps-2" style={{ borderLeft: `2px solid ${ORANGE}`, color: '#475569' }}>
                            <strong className="d-block">Property reply:</strong>
                            {rev.reply}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="d-flex justify-content-between align-items-center gap-2 px-3 px-md-4 py-2 bg-white flex-shrink-0"
          style={{ borderTop: '1px solid #E2E8F0' }}
        >
          <span className="small text-muted">Included in your Stranger Trip</span>
          <button
            type="button"
            className="btn btn-sm btn-dark rounded-pill px-4 fw-semibold flex-shrink-0"
            data-testid="tribe-hotel-modal-close"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
