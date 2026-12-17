/*
 * Self Drive "Launching Soon" mode.
 * While vendors are being onboarded, the self-drive section shows this clean showcase list
 * (correct names, real photos in /public/images/selfdrive/) and no booking: clicking a vehicle
 * opens the Launching Soon popup (Notify me -> lead, or List your vehicle -> vendor signup).
 * To go live with real vendor vehicles and booking, set SELF_DRIVE_LAUNCHING_SOON to false.
 *
 * Photos: free licence (Unsplash License / Pexels License), cropped and saved in the project.
 * Prices are indicative launch prices, shown as "Expected from".
 */
export const SELF_DRIVE_LAUNCHING_SOON = true;

const img = (name) => `/images/selfdrive/${name}.jpg`;

export const SHOWCASE_TWO_WHEELERS = [
  { id: 'sc-himalayan', name: 'Royal Enfield Himalayan 450', category: 'Adventure', price: 1600, rating: 4.9, image: img('royal-enfield-himalayan-450'), engine: '452cc', fuel: 'Petrol', transmission: 'Manual', type: 'bike' },
  { id: 'sc-interceptor', name: 'Royal Enfield Interceptor 650', category: 'Cruiser', price: 1800, rating: 4.8, image: img('royal-enfield-interceptor-650'), engine: '648cc', fuel: 'Petrol', transmission: 'Manual', type: 'bike' },
  { id: 'sc-duke', name: 'KTM Duke 390', category: 'Street Naked', price: 1500, rating: 4.8, image: img('ktm-duke-390'), engine: '399cc', fuel: 'Petrol', transmission: 'Manual', type: 'bike' },
  { id: 'sc-vespa', name: 'Vespa Scooter', category: 'Scooter', price: 700, rating: 4.7, image: img('vespa-scooter'), engine: '125cc', fuel: 'Petrol', transmission: 'Automatic', type: 'bike' },
];

export const SHOWCASE_FOUR_WHEELERS = [
  { id: 'sc-swift', name: 'Maruti Suzuki Swift', category: 'Hatchback', price: 1500, rating: 4.7, image: img('maruti-suzuki-swift'), fuel: 'Petrol', seating: '5 Seater', transmission: 'Manual', type: 'car' },
  { id: 'sc-creta', name: 'Hyundai Creta', category: 'SUV', price: 2800, rating: 4.8, image: img('hyundai-creta'), fuel: 'Petrol', seating: '5 Seater', transmission: 'Automatic', type: 'car' },
  { id: 'sc-thar', name: 'Mahindra Thar 4×4', category: 'Off-Roader', price: 3500, rating: 4.9, image: img('mahindra-thar'), fuel: 'Diesel', seating: '4 Seater', transmission: 'Manual', type: 'car' },
  { id: 'sc-compass', name: 'Jeep Compass', category: 'SUV', price: 3800, rating: 4.7, image: img('jeep-compass'), fuel: 'Diesel', seating: '5 Seater', transmission: 'Automatic', type: 'car' },
  { id: 'sc-fortuner', name: 'Toyota Fortuner', category: 'Premium SUV', price: 5500, rating: 4.8, image: img('toyota-fortuner'), fuel: 'Diesel', seating: '7 Seater', transmission: 'Automatic', type: 'car' },
];

export const SHOWCASE_LUXURY_CARS = [
  { id: 'sc-bmw3', name: 'BMW 3 Series', category: 'Luxury Sedan', price: 9000, rating: 4.9, image: img('bmw-3-series'), fuel: 'Petrol', seating: '5 Seater', transmission: 'Automatic', type: 'car' },
  { id: 'sc-cclass', name: 'Mercedes-Benz C-Class', category: 'Luxury Sedan', price: 9500, rating: 4.9, image: img('mercedes-benz-c-class'), fuel: 'Petrol', seating: '5 Seater', transmission: 'Automatic', type: 'car' },
  { id: 'sc-mini', name: 'Mini Cooper Convertible', category: 'Convertible', price: 8000, rating: 4.8, image: img('mini-cooper-convertible'), fuel: 'Petrol', seating: '4 Seater', transmission: 'Automatic', type: 'car' },
  { id: 'sc-mustang', name: 'Ford Mustang', category: 'Sports Coupe', price: 14000, rating: 4.9, image: img('ford-mustang'), fuel: 'Petrol', seating: '4 Seater', transmission: 'Automatic', type: 'car' },
  { id: 'sc-defender', name: 'Land Rover Defender', category: 'Luxury SUV', price: 18000, rating: 4.9, image: img('land-rover-defender'), fuel: 'Diesel', seating: '5 Seater', transmission: 'Automatic', type: 'car' },
];

export const VENDOR_SIGNUP_URL = '/b2b/register?vendor=vendor';
