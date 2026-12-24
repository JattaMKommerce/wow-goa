import React, { useEffect, useState } from 'react';
import HotelResultsBar from '../hotel/HotelResultsBar';
import { readActSearch } from './expUi';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? 'Any date' : `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}`; };

/**
 * Sightseeing & Activities results page: the same compact header as the hotel results page,
 * showing the last "Search Activities" (experience, date, people, category). Click it to change the search.
 */
export default function ActivityResultsBar(props) {
  const [a, setA] = useState(() => readActSearch() || {});
  useEffect(() => {
    const on = (e) => setA((e && e.detail) || readActSearch() || {});
    window.addEventListener('wowgoa:activity-search', on);
    return () => window.removeEventListener('wowgoa:activity-search', on);
  }, []);
  const exp = String(a.label || a.q || '').trim() || 'All of Goa';
  const ad = Number(a.adults) || 2;
  const ch = Number(a.children) || 0;
  const who = `${ad} Adult${ad > 1 ? 's' : ''}${ch ? `, ${ch} Child${ch > 1 ? 'ren' : ''}` : ''}`;
  const fields = [
    ['Experience', exp],
    ['Dates', a.date_to && a.date_to !== a.date ? `${shortDate(a.date)} – ${shortDate(a.date_to)}` : shortDate(a.date)],
    ['Travellers', who],
    ['Category', a.cat_label || 'All experiences'],
  ];
  return <HotelResultsBar {...props} current="activities" fields={fields} mini={`${fields[1][1]} · ${who}`} />;
}
