// Goa beaches and attractions with approximate map points (latitude, longitude).
// Used to show "about X km from …" on hotel cards and for the distance / attraction filters.
// Distances are straight-line estimates, not road distance.

export const GOA_BEACHES = [
  ['Querim Beach', 15.7176, 73.6880], ['Arambol Beach', 15.6869, 73.7042], ['Mandrem Beach', 15.6590, 73.7120],
  ['Ashwem Beach', 15.6430, 73.7170], ['Morjim Beach', 15.6290, 73.7240], ['Vagator Beach', 15.6030, 73.7330],
  ['Anjuna Beach', 15.5733, 73.7400], ['Baga Beach', 15.5560, 73.7516], ['Calangute Beach', 15.5440, 73.7550],
  ['Candolim Beach', 15.5180, 73.7620], ['Sinquerim Beach', 15.4990, 73.7670], ['Coco Beach', 15.4970, 73.7890],
  ['Miramar Beach', 15.4800, 73.8070], ['Dona Paula', 15.4560, 73.8040], ['Bambolim Beach', 15.4520, 73.8490],
  ['Bogmalo Beach', 15.3700, 73.8340], ['Arossim Beach', 15.3330, 73.8990], ['Velsao Beach', 15.3450, 73.8950],
  ['Utorda Beach', 15.3170, 73.9060], ['Majorda Beach', 15.3080, 73.9120], ['Betalbatim Beach', 15.2970, 73.9140],
  ['Colva Beach', 15.2790, 73.9130], ['Benaulim Beach', 15.2573, 73.9210], ['Varca Beach', 15.2270, 73.9290],
  ['Cavelossim Beach', 15.1730, 73.9410], ['Mobor Beach', 15.1580, 73.9480], ['Betul Beach', 15.1430, 73.9530],
  ['Agonda Beach', 15.0440, 73.9870], ['Palolem Beach', 15.0100, 74.0230], ['Patnem Beach', 15.0000, 74.0330],
].map(([name, lat, lng]) => ({ name, lat, lng }));

const place = (name, lat, lng) => ({ name, lat, lng });
const beach = (name) => GOA_BEACHES.find((b) => b.name === name);

export const GOA_ATTRACTIONS = {
  beach: { label: 'Beach', places: GOA_BEACHES },
  history: {
    label: 'Forts & History',
    places: [
      place('Fort Aguada', 15.4920, 73.7730), place('Chapora Fort', 15.6060, 73.7360),
      place('Reis Magos Fort', 15.4970, 73.8090), place('Basilica of Bom Jesus', 15.5009, 73.9116),
      place('Cabo de Rama Fort', 15.0890, 73.9200), place('Fontainhas (Latin Quarter)', 15.4960, 73.8320),
      place('Immaculate Conception Church', 15.4986, 73.8279), place('Tiracol Fort', 15.7230, 73.6870),
    ],
  },
  watersports: {
    label: 'Water Sports',
    places: ['Baga Beach', 'Sinquerim Beach', 'Dona Paula', 'Colva Beach', 'Mobor Beach', 'Palolem Beach', 'Bogmalo Beach']
      .map(beach).filter(Boolean),
  },
  markets: {
    label: 'Markets',
    places: [
      place('Anjuna Flea Market', 15.5740, 73.7400), place('Arpora Night Market', 15.5647, 73.7650),
      place('Mapusa Market', 15.5920, 73.8090), place('Panjim Market', 15.4990, 73.8250),
      place('Margao Market', 15.2730, 73.9580), place('Calangute Market', 15.5430, 73.7630),
    ],
  },
  dining: {
    label: 'Dining & Nightlife',
    places: [
      place("Tito's Lane, Baga", 15.5550, 73.7530), place('Candolim food strip', 15.5160, 73.7660),
      place('Fontainhas cafés', 15.4960, 73.8320), place('Assagao', 15.5940, 73.7740),
      place('Palolem', 15.0100, 74.0230), place('Colva', 15.2790, 73.9130),
    ],
  },
};

// Airports, railway stations and bus stands (approximate points), for the hotel page "Transport" tab.
export const GOA_TRANSPORT = [
  ['Manohar International Airport, Mopa (GOX)', 15.7375, 73.8630, 'airport'],
  ['Goa International Airport, Dabolim (GOI)', 15.3808, 73.8314, 'airport'],
  ['Thivim Railway Station', 15.6155, 73.8760, 'train'],
  ['Karmali Railway Station (Old Goa)', 15.4990, 73.9240, 'train'],
  ['Madgaon Railway Station (Margao)', 15.2670, 73.9720, 'train'],
  ['Vasco da Gama Railway Station', 15.3975, 73.8140, 'train'],
  ['Canacona Railway Station', 15.0120, 74.0460, 'train'],
  ['Panaji Kadamba Bus Stand', 15.4950, 73.8370, 'bus'],
  ['Mapusa Bus Stand', 15.5925, 73.8110, 'bus'],
  ['Margao Kadamba Bus Stand', 15.2860, 73.9610, 'bus'],
].map(([name, lat, lng, kind]) => ({ name, lat, lng, kind }));

// Beaches, forts, churches and markets in one list (no repeats), for the hotel page "Key Landmarks" tab.
export const GOA_LANDMARKS = (() => {
  const seen = new Set();
  const out = [];
  [['beach', GOA_BEACHES], ['history', GOA_ATTRACTIONS.history.places], ['market', GOA_ATTRACTIONS.markets.places]].forEach(([kind, list]) => {
    list.forEach((p) => { if (!seen.has(p.name)) { seen.add(p.name); out.push({ ...p, kind }); } });
  });
  return out;
})();

/** Straight-line distance in km between two points. */
export function distanceKm(lat1, lng1, lat2, lng2) {
  const r = (x) => (x * Math.PI) / 180;
  const dLat = r(lat2 - lat1);
  const dLng = r(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Nearest place from a list: { name, km } or null when the hotel has no map point. */
export function nearestPlace(lat, lng, places) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  let best = null;
  for (const p of places) {
    const km = distanceKm(lat, lng, p.lat, p.lng);
    if (!best || km < best.km) best = { name: p.name, km };
  }
  return best;
}

/** "about 400 m" / "about 2.3 km" */
export function formatDistance(km) {
  if (km == null) return '';
  if (km < 1) return `about ${Math.max(100, Math.round(km * 10) * 100)} m`;
  return `about ${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}
