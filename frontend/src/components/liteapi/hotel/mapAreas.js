// Main stay areas for the full-screen hotel map ("View Main Areas").
// name = the text put in the area filter (it must match hotel addresses / area names / nearby beaches).
// The blurbs are WOW GOA's own short notes. Photo, stay count and "from" price come from the live
// Nuitee results at the moment the panel opens, so nothing here is a claim about prices or stays.
// lat / lng = the centre of the area; km = radius of the highlighted circle on the map.
export const MAP_AREAS = [
  { name: 'Calangute', lat: 15.5440, lng: 73.7550, km: 2, region: 'North Goa', blurb: 'Goa\'s busiest beach strip: shacks, markets and water sports, with stays for every budget.' },
  { name: 'Candolim', lat: 15.5180, lng: 73.7620, km: 2, region: 'North Goa', blurb: 'A calmer, long sandy beach next to Calangute, close to Fort Aguada and Sinquerim.' },
  { name: 'Baga', lat: 15.5560, lng: 73.7516, km: 2, region: 'North Goa', blurb: 'Clubs, cafés and night markets around Baga creek; the heart of North Goa nightlife.' },
  { name: 'Anjuna', lat: 15.5733, lng: 73.7400, km: 2, region: 'North Goa', blurb: 'Rocky coves, the Wednesday flea market and laid-back cafés on the cliffs.' },
  { name: 'Vagator', lat: 15.6030, lng: 73.7330, km: 2, region: 'North Goa', blurb: 'Red cliffs below Chapora Fort, sunset views and beach clubs.' },
  { name: 'Arpora', lat: 15.5598, lng: 73.7697, km: 2, region: 'North Goa', blurb: 'Just inland from Baga: the Saturday night market and quieter resort stays.' },
  { name: 'Assagao', lat: 15.5947, lng: 73.7697, km: 2, region: 'North Goa', blurb: 'Green village lanes, Portuguese villas and boutique stays a short drive from the beaches.' },
  { name: 'Morjim', lat: 15.6290, lng: 73.7240, km: 2, region: 'North Goa', blurb: 'A wide, quiet beach known for nesting turtles and long sunset walks.' },
  { name: 'Mandrem', lat: 15.6590, lng: 73.7120, km: 2, region: 'North Goa', blurb: 'Peaceful beach with yoga retreats and huts between the creek and the sea.' },
  { name: 'Arambol', lat: 15.6869, lng: 73.7042, km: 2, region: 'North Goa', blurb: 'Bohemian far-north beach with drum circles, the sweet-water lake and budget stays.' },
  { name: 'Panaji', lat: 15.4989, lng: 73.8278, km: 2.5, region: 'Central Goa', blurb: 'Goa\'s capital: Fontainhas lanes, river cruises, casinos and city hotels.' },
  { name: 'Old Goa', lat: 15.5009, lng: 73.9116, km: 2.5, region: 'Central Goa', blurb: 'UNESCO churches and the riverside heritage town, quiet in the evenings.' },
  { name: 'Colva', lat: 15.2790, lng: 73.9130, km: 2, region: 'South Goa', blurb: 'South Goa\'s liveliest beach, with a long promenade of shacks.' },
  { name: 'Benaulim', lat: 15.2573, lng: 73.9210, km: 2, region: 'South Goa', blurb: 'Fishing village charm on a long, clean beach south of Colva.' },
  { name: 'Majorda', lat: 15.3080, lng: 73.9120, km: 2, region: 'South Goa', blurb: 'Quiet beach close to Dabolim airport, with larger beach resorts.' },
  { name: 'Varca', lat: 15.2270, lng: 73.9290, km: 2, region: 'South Goa', blurb: 'Wide, empty sands lined with big family resorts.' },
  { name: 'Cavelossim', lat: 15.1730, lng: 73.9410, km: 2, region: 'South Goa', blurb: 'Where the Sal river meets the sea: river cruises and large beach resorts.' },
  { name: 'Agonda', lat: 15.0440, lng: 73.9870, km: 2, region: 'South Goa', blurb: 'A calm, curved beach with beach huts and very little crowd.' },
  { name: 'Palolem', lat: 15.0100, lng: 74.0230, km: 2, region: 'South Goa', blurb: 'Crescent bay with palm trees, kayaking and silent-noise parties.' },
];
