export interface DayTourPackageInfo {
  id: 'day-tour-panama-city' | 'day-tour-port';
  title: { en: string; es: string };
  subtitle: { en: string; es: string };
  pricePerPerson: number;
  priceInCents: number;
  taxRate: number;
  taxPercent: number;
  includesTransport: boolean;
  duration: { en: string; es: string };
  highlights: { en: string[]; es: string[] };
}

export const DAY_TOUR_PACKAGES_CLIENT: Record<string, DayTourPackageInfo> = {
  'day-tour-panama-city': {
    id: 'day-tour-panama-city',
    title: {
      en: 'San Blas Island Hopping Day Tour from Panama City',
      es: 'Excursión de un Día a las Islas de San Blas desde Ciudad de Panamá',
    },
    subtitle: {
      en: 'Join our shared full-day adventure from Panama City and discover some of Guna Yala’s most beautiful destinations in just one day.',
      es: 'Únase a nuestra aventura compartida de día completo desde Ciudad de Panamá y descubra algunos de los destinos más hermosos de Guna Yala en un solo día.',
    },
    pricePerPerson: 145.0,
    priceInCents: 14500,
    taxRate: 0.07,
    taxPercent: 7,
    includesTransport: true,
    duration: {
      en: 'Full Day (approx. 5:00 AM – 7:00 PM return)',
      es: 'Día Completo (aprox. 5:00 AM – 7:00 PM regreso)',
    },
    highlights: {
      en: [
        'Shared round-trip transportation by 4x4 between Panama City and Guna Yala Port',
        'Pickup and drop-off at your hotel, Airbnb or residence within Panama City',
        'Shared island-hopping boat tour visiting two islands and the Natural Pool',
        'Typical island lunch with one drink (soda, water or beer)',
        'Snorkeling equipment, beach taxes, and local Guna guide included',
      ],
      es: [
        'Transporte compartido de ida y vuelta en 4x4 entre Ciudad de Panamá y el puerto de Guna Yala',
        'Recogida y retorno en su hotel, Airbnb o residencia dentro de Ciudad de Panamá',
        'Excursión compartida en lancha visitando dos islas y la Piscina Natural',
        'Almuerzo típico de la isla con una bebida (refresco, agua o cerveza)',
        'Equipo de snorkel, impuestos de playa y guía local guna incluidos',
      ],
    },
  },
  'day-tour-port': {
    id: 'day-tour-port',
    title: {
      en: 'Day Tour from Guna Yala Port (Maritime Excursion from Port Cartí)',
      es: 'Pasadía desde Puerto Cartí (Excursión Marítima desde Puerto)',
    },
    subtitle: {
      en: 'Includes shared boat excursion from Cartí Port, 2 islands, Natural Pool, lunch, and snorkeling gear. Ground transport excluded.',
      es: 'Incluye excursión en lancha desde Puerto Cartí, 2 islas, Piscina Natural, almuerzo y equipo de snorkel. No incluye transporte terrestre.',
    },
    pricePerPerson: 69.0,
    priceInCents: 6900,
    taxRate: 0,
    taxPercent: 0,
    includesTransport: false,
    duration: {
      en: 'Port Excursion (Meet at Cartí Port by 8:30 AM)',
      es: 'Excursión desde Puerto (Presentarse en Puerto Cartí a las 8:30 AM)',
    },
    highlights: {
      en: [
        'Shared boat excursion departing directly from Port Cartí',
        'Visits to 2 paradise islands and the shallow starfish sandbank',
        'Traditional island lunch with refreshing beverage',
        'Snorkeling gear and local Guna guide',
      ],
      es: [
        'Excursión en lancha compartida saliendo directamente desde Puerto Cartí',
        'Visita a 2 islas paradisíacas y banco de arena de la Piscina Natural',
        'Almuerzo tradicional isleño con bebida refrescante',
        'Equipo de snorkel y guía local guna',
      ],
    },
  },
};
