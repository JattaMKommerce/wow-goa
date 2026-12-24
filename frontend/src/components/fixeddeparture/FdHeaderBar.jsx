import React from 'react';
import { SERVICES } from '../liteapi/flight/FlightResultsBar';
import '../liteapi/flight/flightResultsHeader.css';
import '../liteapi/hotel/hotelResultsHeader.css';

/**
 * The middle of the white header on the Fixed Departures pages: the same WOW GOA service icons as the
 * Hotels / Flights / Sightseeing results header, with Fixed Departures marked.
 */
export default function FdHeaderBar({ onNavigate }) {
  return (
    <div className="wgfh">
      <nav className="wgfh-services" aria-label="WOW GOA services">
        {SERVICES.map(([id, label, Icon]) => (
          <button type="button" key={id} title={label} className={id === 'fixed-departures' ? 'on' : ''} aria-current={id === 'fixed-departures' ? 'page' : undefined}
            onClick={() => {
              if (id === 'fixed-departures') { window.location.assign('/fixed-departures'); return; }
              if (id === 'home') { window.location.assign('/'); return; }
              onNavigate(id); window.scrollTo({ top: 0 });
            }}>
            <Icon size={20} /><span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
