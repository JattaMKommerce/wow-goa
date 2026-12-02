// Shared Goa Tourist Taxi / Cab fleet catalog, route distance estimation, and pricing helpers.
// Keeps /craft (Craft My Trip) synced with live fleet data managed in Taxi Vendor Portal (wowgoa_taxi_vehicles).

export const TAXI_CLASS_IMAGES = {
  normal: 'https://images.unsplash.com/photo-1541899481282-d53bffe3c35d?auto=format&fit=crop&w=800&q=80',
  sedan: 'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80',
  suv: 'https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?auto=format&fit=crop&w=800&q=80',
  muv: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=800&q=80',
  luxury: 'https://images.unsplash.com/photo-1555215695-3004980ad54e?auto=format&fit=crop&w=800&q=80',
  coach: 'https://images.unsplash.com/photo-1570125909232-eb263c188f7e?auto=format&fit=crop&w=800&q=80',
};

export const GOA_TAXI_LOCATIONS = [
  { name: 'Manohar Intl Airport, Mopa (GOX)', group: 'Airports & Stations' },
  { name: 'Dabolim International Airport (GOI)', group: 'Airports & Stations' },
  { name: 'Madgaon Railway Station (MAO)', group: 'Airports & Stations' },
  { name: 'Thivim Railway Station (THVM)', group: 'Airports & Stations' },
  { name: 'Karmali Railway Station (KRMI)', group: 'Airports & Stations' },
  { name: 'Panaji City / Fontainhas', group: 'Central Goa' },
  { name: 'Candolim Beach', group: 'North Goa' },
  { name: 'Calangute Beach', group: 'North Goa' },
  { name: 'Baga Beach', group: 'North Goa' },
  { name: 'Anjuna Beach', group: 'North Goa' },
  { name: 'Vagator / Chapora', group: 'North Goa' },
  { name: 'Morjim / Ashvem Beach', group: 'North Goa' },
  { name: 'Arambol Beach', group: 'North Goa' },
  { name: 'Sinquerim / Fort Aguada', group: 'North Goa' },
  { name: 'Colva Beach', group: 'South Goa' },
  { name: 'Benaulim Beach', group: 'South Goa' },
  { name: 'Cavelossim / Mobor', group: 'South Goa' },
  { name: 'Palolem / Agonda Beach', group: 'South Goa' },
  { name: 'Varca / Majorda Beach', group: 'South Goa' },
  { name: 'Ponda / Dudhsagar Entry', group: 'South & Inland' },
];

export const TAXI_PICKUP_TIMES = [
  'As per Flight / Train Arrival',
  '06:00 AM',
  '08:00 AM',
  '09:00 AM',
  '10:00 AM',
  '12:00 PM',
  '02:00 PM',
  '04:00 PM',
  '06:00 PM',
  '08:00 PM',
  '10:00 PM',
];

export const DEFAULT_CRAFT_TAXIS = [
  {
    id: 'taxi-normal-hatchback',
    name: 'Normal Hatchback Cab',
    model: 'Maruti WagonR / Swift / Tiago',
    classType: 'normal',
    seats: 4,
    bags: 2,
    fuel: 'Petrol / CNG',
    baseFare: 280,
    perKm: 20,
    dailyRate: 1800,
    badge: 'Budget Choice',
    image: TAXI_CLASS_IMAGES.normal,
    desc: 'Affordable AC hatchback cab with verified local Goa driver for couple or solo travel.',
    features: ['Verified Goa Chauffeur', 'Chilled AC Included', 'Fits 2 medium bags'],
  },
  {
    id: 'taxi-sedan-prime',
    name: 'Prime Sedan Taxi',
    model: 'Maruti Suzuki Dzire / Toyota Etios',
    classType: 'sedan',
    seats: 4,
    bags: 3,
    fuel: 'Petrol / CNG',
    baseFare: 350,
    perKm: 24,
    dailyRate: 2200,
    badge: 'Most Popular',
    image: TAXI_CLASS_IMAGES.sedan,
    desc: 'Comfortable AC sedan with spacious boot and English/Hindi speaking Goa chauffeur.',
    features: ['Spacious 350L boot', 'Verified Chauffeur', 'Ideal for Airport & Sightseeing'],
  },
  {
    id: 'taxi-suv-executive',
    name: 'Executive SUV (Innova / Ertiga)',
    model: 'Toyota Innova Crysta / Ertiga',
    classType: 'suv',
    seats: 6,
    bags: 4,
    fuel: 'Diesel',
    baseFare: 550,
    perKm: 34,
    dailyRate: 3200,
    badge: 'Family Favorite',
    image: TAXI_CLASS_IMAGES.suv,
    desc: 'Plush 6-seater AC SUV with captain seats and generous luggage room for families.',
    features: ['Captain Recliner Seats', 'Dual-Zone AC', 'Fits 4 large suitcases'],
  },
  {
    id: 'taxi-luxury-vip',
    name: 'VIP Luxury Chauffeur',
    model: 'Mercedes E-Class / Toyota Fortuner',
    classType: 'luxury',
    seats: 4,
    bags: 3,
    fuel: 'Diesel / Hybrid',
    baseFare: 1800,
    perKm: 85,
    dailyRate: 6500,
    badge: 'VIP Elite',
    image: TAXI_CLASS_IMAGES.luxury,
    desc: 'Suited executive chauffeur, luxury cabin, complimentary water bottles, and placard welcome.',
    features: ['Suited Chauffeur', 'Airport Placard Pickup', 'Wi-Fi & Chargers'],
  },
  {
    id: 'taxi-maxi-coach',
    name: 'Tourist Maxi Coach (Tempo)',
    model: 'Force Urbania / Tempo Traveller',
    classType: 'coach',
    seats: 13,
    bags: 10,
    fuel: 'Diesel',
    baseFare: 2200,
    perKm: 65,
    dailyRate: 5500,
    badge: 'Group Tour',
    image: TAXI_CLASS_IMAGES.coach,
    desc: 'High-roof 13-seater AC tourist van with pushback seats and massive luggage carrier.',
    features: ['13 Pushback Seats', 'Separate Rear Luggage Bay', 'Individual AC Vents'],
  },
];

const DAILY_RATE_BY_CLASS = {
  normal: 1800,
  sedan: 2200,
  suv: 3200,
  muv: 3000,
  luxury: 6500,
  coach: 5500,
};

/**
 * Normalizes any portal or starter cab record into a consistent Craft My Trip taxi object.
 */
function normalizeTaxiRecord(raw) {
  const cls = String(raw.classType || raw.category || 'sedan').toLowerCase();
  const baseFare = Number(raw.baseFare) || 350;
  const perKm = Number(raw.perKm) || 24;
  const seats = parseInt(raw.seats || raw.seating || (cls === 'coach' ? 13 : cls === 'suv' ? 6 : 4), 10) || 4;
  const bags = parseInt(raw.bags || (cls === 'coach' ? 10 : cls === 'suv' ? 4 : cls === 'normal' ? 2 : 3), 10) || 3;
  const dailyRate = Number(raw.dailyRate) || DAILY_RATE_BY_CLASS[cls] || Math.round(baseFare + perKm * 75);

  return {
    ...raw,
    id: String(raw.id || `taxi-${cls}`),
    name: raw.name || 'Chauffeur Taxi',
    model: raw.model || raw.name || 'AC Tourist Cab',
    classType: cls,
    seats,
    bags,
    fuel: raw.fuel || (cls === 'suv' || cls === 'coach' ? 'Diesel' : 'Petrol'),
    baseFare,
    perKm,
    dailyRate,
    image: raw.image || TAXI_CLASS_IMAGES[cls] || TAXI_CLASS_IMAGES.sedan,
    features: Array.isArray(raw.features) && raw.features.length > 0
      ? raw.features
      : ['Verified Goa Chauffeur', 'AC & Fuel Included', `Up to ${bags} bags`],
  };
}

/**
 * Returns active Goa taxi fleet, preferring Taxi Portal edits in localStorage merged with default tiers.
 */
export function getCraftTaxiFleet() {
  try {
    const raw = localStorage.getItem('wowgoa_taxi_vehicles');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const active = parsed.filter(v => v && v.active !== false).map(normalizeTaxiRecord);
        if (active.length > 0) {
          // Ensure larger group / VIP options remain available alongside operator custom cabs
          const existingClasses = new Set(active.map(t => t.classType));
          const extras = DEFAULT_CRAFT_TAXIS
            .filter(d => !existingClasses.has(d.classType))
            .map(normalizeTaxiRecord);
          return [...active, ...extras];
        }
      }
    }
  } catch (e) {}
  return DEFAULT_CRAFT_TAXIS.map(normalizeTaxiRecord);
}

/**
 * Estimates Goa transfer distance (km) consistently with CustomerCabsPage route logic.
 */
export function estimateTaxiDistanceKm(pickup = '', drop = '') {
  if (!pickup || !drop) return 24;
  if (pickup === drop) return 6;

  const p = pickup.toLowerCase();
  const d = drop.toLowerCase();
  const isSouth = (s) => s.includes('colva') || s.includes('benaulim') || s.includes('palolem') || s.includes('agonda') || s.includes('cavelossim') || s.includes('varca') || s.includes('madgaon') || s.includes('ponda');
  const isNorth = (s) => s.includes('candolim') || s.includes('calangute') || s.includes('baga') || s.includes('anjuna') || s.includes('vagator') || s.includes('morjim') || s.includes('arambol') || s.includes('sinquerim') || s.includes('thivim');

  if (p.includes('mopa') || d.includes('mopa')) {
    const other = p.includes('mopa') ? d : p;
    if (isSouth(other)) return 72;
    if (other.includes('panaji')) return 34;
    return 38;
  }
  if (p.includes('dabolim') || d.includes('dabolim')) {
    const other = p.includes('dabolim') ? d : p;
    if (other.includes('palolem') || other.includes('agonda')) return 62;
    if (isNorth(other) && !other.includes('sinquerim')) return 36;
    return 26;
  }
  if ((isNorth(p) && isSouth(d)) || (isSouth(p) && isNorth(d))) {
    return 48;
  }
  return 18;
}

/**
 * Calculates total price and display rate for a Craft My Trip taxi selection.
 */
export function calculateCraftTaxiPrice(taxi, { serviceMode = 'daily', pickupLocation = '', dropoffLocation = '', roundTrip = false, nights = 1 } = {}) {
  if (!taxi) return { total: 0, unitPrice: 0, distanceKm: 0, days: 1 };
  const safeNights = Math.max(1, Number(nights) || 1);

  if (serviceMode === 'transfer') {
    const distanceKm = estimateTaxiDistanceKm(pickupLocation, dropoffLocation);
    const oneWay = Math.round((Number(taxi.baseFare) || 350) + distanceKm * (Number(taxi.perKm) || 24));
    const total = roundTrip ? oneWay * 2 : oneWay;
    return { total, unitPrice: oneWay, distanceKm, days: safeNights };
  }

  const dailyRate = Number(taxi.dailyRate) || Math.round((Number(taxi.baseFare) || 350) + (Number(taxi.perKm) || 24) * 75);
  return {
    total: dailyRate * safeNights,
    unitPrice: dailyRate,
    distanceKm: 0,
    days: safeNights,
  };
}
