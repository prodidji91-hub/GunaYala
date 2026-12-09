import { ExperienceCategory, Language } from '../types';
import { DAY_TOUR_PACKAGES_CLIENT, DayTourPackageInfo } from './dayTourPackages';
import { ISLAND_PACKAGES, IslandPackageDetail } from './islandPackages';
import { EXPERIENCES_DATA } from './experiences';
import { normalizePath, LandingExperienceType } from '../utils/landingRoutes';
import type { SeoConfig } from '../utils/seo';

export type PackageKind = 'day-tour' | 'island-overnight' | 'experience';

export interface PackageHighlightItem {
  title: string;
  desc?: string;
}

export interface PackageRouteEntry {
  id: string;
  slug: string;
  kind: PackageKind;
  parentCategory: LandingExperienceType;
  enPath: string;
  esPath: string;
  parentEnPath: string;
  parentEsPath: string;
  parentTitle: { en: string; es: string };
  title: { en: string; es: string };
  subtitle: { en: string; es: string };
  description: { en: string; es: string };
  seoTitle: { en: string; es: string };
  seoDescription: { en: string; es: string };
  priceHeadline: { en: string; es: string };
  priceSubline?: { en: string; es: string };
  duration: { en: string; es: string };
  image: string;
  isVerifiedImage: boolean;
  accommodation?: { en: string; es: string };
  transportation?: { en: string; es: string };
  meals?: { en: string; es: string };
  excursions?: { en: string; es: string };
  optionalActivity?: { en: string; es: string };
  highlights: { en: string[]; es: string[] };
  heading?: { en: string; es: string };
  scheduleNotice?: { en: string; es: string };
  optionalAddOns?: {
    title: { en: string; es: string };
    price: { en: string; es: string };
    note?: { en: string; es: string };
  }[];
  included: { en: string[]; es: string[] };
  excluded: { en: string[]; es: string[] };
  importantInfo?: { en: string[]; es: string[] };
  whatToBring?: { en: string[]; es: string[] };
  plannerCategory: ExperienceCategory;
  plannerDayTourPackageId?: 'day-tour-panama-city' | 'day-tour-port';
  plannerOvernightIslandId?: string;
  legacyExperienceAliases?: string[];
  ctaLabel: { en: string; es: string };
}

export const SITE_ORIGIN = 'https://gunayalapanama.com';

export function toAbsoluteImageUrl(localPath: string): string {
  const clean = localPath.startsWith('/') ? localPath : `/${localPath}`;
  return `${SITE_ORIGIN}${encodeURI(clean)}`;
}

const PARENT_TITLES: Record<LandingExperienceType, { en: string; es: string }> = {
  'day-trips': { en: 'San Blas Day Trips', es: 'Pasadías en San Blas' },
  'overnight-stays': { en: 'Overnight Island Stays', es: 'Estadías en Islas' },
  sailing: { en: 'Sailing & Private Charters', es: 'Veleros y Experiencias Privadas' },
};

const PARENT_PATHS: Record<LandingExperienceType, { en: string; es: string }> = {
  'day-trips': { en: '/san-blas-day-trips', es: '/es/san-blas-day-trips' },
  'overnight-stays': { en: '/san-blas-overnight-stays', es: '/es/san-blas-overnight-stays' },
  sailing: { en: '/san-blas-sailing', es: '/es/san-blas-sailing' },
};

function buildDayTourEntry(
  pkg: DayTourPackageInfo,
  slug: string,
  image: string,
  legacyAliases?: string[]
): PackageRouteEntry {
  const isPanamaCity = pkg.id === 'day-tour-panama-city';
  const dayClassicExp = EXPERIENCES_DATA.find((e) => e.id === 'day-trip-classic');

  return {
    id: pkg.id,
    slug,
    kind: 'day-tour',
    parentCategory: 'day-trips',
    enPath: `/san-blas-day-trips/${slug}`,
    esPath: `/es/san-blas-day-trips/${slug}`,
    parentEnPath: PARENT_PATHS['day-trips'].en,
    parentEsPath: PARENT_PATHS['day-trips'].es,
    parentTitle: PARENT_TITLES['day-trips'],
    title: pkg.title,
    subtitle: pkg.subtitle,
    heading: isPanamaCity
      ? {
          en: 'Discover the Best of Guna Yala in One Day',
          es: 'Descubra lo Mejor de Guna Yala en un Solo Día',
        }
      : undefined,
    description: isPanamaCity
      ? {
          en: "Join our shared full-day adventure from Panama City and discover some of Guna Yala's most beautiful destinations in just one day.\n\nTravel through Panama's scenic jungle and mountain landscapes by shared 4x4 before boarding your boat to explore tropical islands, swim in the famous Natural Pool, snorkel in crystal-clear Caribbean waters, and enjoy white sand beaches.",
          es: 'Únase a nuestra aventura compartida de día completo desde Ciudad de Panamá y descubra algunos de los destinos más hermosos de Guna Yala en un solo día.\n\nViaje a través de los pintorescos paisajes selváticos y montañosos de Panamá en un 4x4 compartido antes de abordar su lancha para explorar islas tropicales, nadar en la famosa Piscina Natural, hacer snorkel en las aguas cristalinas del Caribe y disfrutar de playas de arena blanca.',
        }
      : pkg.subtitle,
    seoTitle: isPanamaCity
      ? {
          en: 'San Blas Island Hopping Day Tour from Panama City | Guna Yala Panama Travel',
          es: 'Excursión de un Día a las Islas de San Blas desde Ciudad de Panamá | Guna Yala Panama Travel',
        }
      : {
          en: 'Cartí Port San Blas Day Tour ($69) | Guna Yala Panama Travel',
          es: 'Pasadía a San Blas desde Puerto Cartí ($69) | Guna Yala Panama Travel',
        },
    seoDescription: isPanamaCity
      ? {
          en: 'Shared full-day San Blas tour from Panama City with seasonal rates (+ 7% ITBMS). Includes shared 4x4 pickup, island-hopping boat tour, two islands, Natural Pool, typical lunch & snorkel equipment.',
          es: 'Excursión compartida de día completo a San Blas desde Ciudad de Panamá con tarifas por temporada (+ 7% ITBMS). Incluye traslado 4x4, tour en lancha, dos islas, Piscina Natural, almuerzo típico y snorkel.',
        }
      : {
          en: 'San Blas maritime day tour departing directly from Cartí Port ($69/person). Includes shared boat, 2 coral islands, Natural Pool, lunch & snorkel gear.',
          es: 'Pasadía marítimo a San Blas saliendo desde Puerto Cartí ($69/persona). Incluye lancha compartida, 2 islas, Piscina Natural, almuerzo y equipo de snorkel.',
        },
    priceHeadline: {
      en: pkg.taxPercent > 0
        ? `From USD ${pkg.pricePerPerson} per person (+ ${pkg.taxPercent}% ITBMS)`
        : `USD ${pkg.pricePerPerson} per person`,
      es: pkg.taxPercent > 0
        ? `Desde USD ${pkg.pricePerPerson} por persona (+ ${pkg.taxPercent}% ITBMS)`
        : `USD ${pkg.pricePerPerson} por persona`,
    },
    priceSubline: isPanamaCity
      ? {
          en: 'Includes round-trip shared 4x4 transport from Panama City · Seasonal rates may apply depending on your travel date',
          es: 'Incluye transporte compartido 4x4 ida y vuelta desde Ciudad de Panamá · Pueden aplicar tarifas de temporada según la fecha de su viaje',
        }
      : {
          en: 'Direct boat departure from Puerto Cartí (ground transport excluded)',
          es: 'Salida directa en lancha desde Puerto Cartí (no incluye transporte terrestre)',
        },
    duration: pkg.duration,
    image,
    isVerifiedImage: true,
    transportation: isPanamaCity
      ? {
          en: 'Shared round-trip transportation by 4x4 between Panama City and Guna Yala Port. Pickup and drop-off at your hotel, Airbnb or residence within Panama City. Shared island-hopping boat tour between visited islands.',
          es: 'Transporte compartido de ida y vuelta en 4x4 entre Ciudad de Panamá y el puerto de Guna Yala. Recogida y retorno en su hotel, Airbnb o residencia dentro de Ciudad de Panamá. Excursión compartida en lancha entre las islas visitadas.',
        }
      : {
          en: 'Meet your licensed Guna boat captain directly at Cartí Port by 8:30 AM. Shared round-trip motorboat transfers to itinerary islands included (overland 4x4 transport not included).',
          es: 'Encuentro directo con su capitán guna autorizado en Puerto Cartí a las 8:30 AM. Traslados marítimos compartidos incluidos (no incluye traslado terrestre 4x4).',
        },
    meals: isPanamaCity
      ? {
          en: 'Typical island lunch plus one drink: soda, water or beer during the meal.',
          es: 'Almuerzo típico de la isla más una bebida: refresco, agua o cerveza durante la comida.',
        }
      : {
          en: 'Freshly prepared traditional island lunch plus one non-alcoholic beverage.',
          es: 'Almuerzo tradicional isleño recién preparado más una bebida no alcohólica.',
        },
    excursions: isPanamaCity
      ? {
          en: 'Shared island-hopping boat tour with visits to two islands and swimming at the famous Natural Pool.',
          es: 'Excursión compartida en lancha con visita a dos islas y nado en la famosa Piscina Natural.',
        }
      : {
          en: 'Visits to 2 paradise islands plus a guided stop at the shallow Natural Pool starfish sandbank.',
          es: 'Visita a 2 islas paradisíacas más parada guiada en el banco de arena de la Piscina Natural.',
        },
    highlights: pkg.highlights,
    included: {
      en: [],
      es: [],
    },
    excluded: {
      en: [],
      es: [],
    },
    scheduleNotice: isPanamaCity
      ? {
          en: 'All times are approximate and may vary due to weather, sea conditions, traffic and local logistics.',
          es: 'Todos los horarios son aproximados y pueden variar debido al clima, las condiciones del mar, el tráfico y la logística local.',
        }
      : undefined,
    importantInfo: dayClassicExp?.importantInfo,
    whatToBring: dayClassicExp?.whatToBring,
    plannerCategory: 'day-trip',
    plannerDayTourPackageId: pkg.id,
    legacyExperienceAliases: legacyAliases,
    ctaLabel: isPanamaCity
      ? { en: 'Book Panama City Day Tour', es: 'Reservar Pasadía Ciudad de Panamá' }
      : { en: 'Book Cartí Port Day Tour', es: 'Reservar Pasadía Puerto Cartí' },
  };
}

// Fix Spanish included/excluded for day tours cleanly using explicit bilingual arrays
function createDayTourPackages(): PackageRouteEntry[] {
  const pcPkg = DAY_TOUR_PACKAGES_CLIENT['day-tour-panama-city'];
  const portPkg = DAY_TOUR_PACKAGES_CLIENT['day-tour-port'];
  const dayClassicExp = EXPERIENCES_DATA.find((e) => e.id === 'day-trip-classic');

  const pcEntry = buildDayTourEntry(pcPkg, 'panama-city', '/pictures/10 Boat Day Tour.jpg', [
    'day-trip-classic',
    'day-trip',
    'day-tour-panama-city',
  ]);
  pcEntry.included = {
    en: [
      'Shared round-trip transportation by 4x4 between Panama City and Guna Yala Port',
      'Pickup at your hotel, Airbnb or residence within Panama City',
      'Drop-off at your accommodation in Panama City',
      'Shared island-hopping boat tour',
      'Visit to two islands',
      'Visit to the Natural Pool',
      'Typical island lunch',
      'One drink: soda, water or beer during the meal',
      'Snorkeling equipment',
      'Beach taxes for all visited islands',
      'Local Guna guide',
    ],
    es: [
      'Transporte compartido de ida y vuelta en 4x4 entre Ciudad de Panamá y el puerto de Guna Yala',
      'Recogida en su hotel, Airbnb o residencia dentro de Ciudad de Panamá',
      'Retorno a su alojamiento en Ciudad de Panamá',
      'Excursión compartida en lancha entre las islas',
      'Visita a dos islas',
      'Visita a la Piscina Natural',
      'Almuerzo típico de la isla',
      'Una bebida: refresco, agua o cerveza durante la comida',
      'Equipo de snorkel',
      'Impuestos de playa de todas las islas visitadas',
      'Guía local guna',
    ],
  };
  pcEntry.excluded = {
    en: [
      'Guna Yala visitor entrance fee, payable in cash at the checkpoint (inclusive of applicable port fee for shared transportation tours): USD 22 per person for foreign visitors aged 10+, USD 7 per person for Panamanian citizens and legal residents aged 10+, free for children under 10',
      'Additional drinks, snacks, and other personal expenses',
    ],
    es: [
      'Tarifa de entrada de visitantes a Guna Yala, pagadera en efectivo en el puesto de control (incluye la tasa portuaria aplicable para tours con transporte compartido): USD 22 por persona para visitantes extranjeros de 10+ años, USD 7 por persona para ciudadanos y residentes legales panameños de 10+ años, gratis para niños menores de 10 años',
      'Bebidas adicionales, aperitivos y otros gastos personales',
    ],
  };
  pcEntry.optionalAddOns = [
    {
      title: {
        en: 'Private 4x4 transportation between Panama City and the port',
        es: 'Transporte privado en 4x4 entre Ciudad de Panamá y el puerto',
      },
      price: {
        en: 'Price on request',
        es: 'Precio a solicitud',
      },
    },
    {
      title: {
        en: 'Fresh Lobster Lunch',
        es: 'Almuerzo de Langosta Fresca',
      },
      price: {
        en: 'USD 20 per person (advance order)',
        es: 'USD 20 por persona (orden previa)',
      },
      note: {
        en: 'Fresh Lobster Lunch: USD 20 per person when ordered in advance through Guna Yala Panama Travel. Subject to availability and fishing season. Customers ordering lobster directly on the island may encounter different prices depending on weight and local pricing.',
        es: 'Almuerzo de Langosta Fresca: USD 20 por persona cuando se solicita con anticipación a través de Guna Yala Panama Travel. Sujeto a disponibilidad y temporada de pesca. Los clientes que ordenen langosta directamente en la isla pueden encontrar precios diferentes según el peso y las tarifas locales.',
      },
    },
    {
      title: {
        en: 'Pickup or drop-off outside Panama City',
        es: 'Recogida o retorno fuera de Ciudad de Panamá',
      },
      price: {
        en: 'USD $20 per person',
        es: 'USD $20 por persona',
      },
      note: {
        en: 'Specified locations: Westin Playa Bonita, Dreams Playa Bonita, Clayton, Paraiso, Summit, Gamboa',
        es: 'Lugares especificados: Westin Playa Bonita, Dreams Playa Bonita, Clayton, Paraíso, Summit, Gamboa',
      },
    },
  ];
  pcEntry.importantInfo = {
    en: [
      'Departure: Customers should be ready at their hotel, Airbnb or residence at 5:00 AM. Exact pickup time will be confirmed the day before the tour.',
      'Arrival in Guna Yala: After arriving at San Blas Port (Carti) and completing check-in, board your boat to begin the shared island-hopping adventure.',
      'Return: The boat returns to Carti Port at approximately 3:00–3:30 PM. Expected arrival in Panama City is between 7:00 PM and 8:00 PM.',
      'Notice: All times are approximate and may vary due to weather, sea conditions, traffic and local logistics.',
      'Pets are not permitted in Guna Yala.',
      'Mandatory ID: Original physical passport (foreigners) or original cédula (Panamanian citizens and legal residents) is strictly required at the border checkpoint. Digital copies are not accepted.',
      'Checkpoint cash fee: Guna Yala entrance fee is payable in cash in small USD bills (USD 22 foreign visitors age 10+ / USD 7 Panamanian citizens and legal residents age 10+ / children under 10 free), inclusive of the applicable port fee for shared transportation tours.',
      'Detailed travel information and pre-departure instructions will be provided after booking confirmation.',
    ],
    es: [
      'Salida: Los clientes deben estar listos en su hotel, Airbnb o residencia a las 5:00 AM. La hora exacta de recogida se confirmará el día anterior al tour.',
      'Llegada a Guna Yala: Tras llegar al puerto de San Blas (Cartí) y completar el registro, abordará su lancha para iniciar la aventura compartida entre las islas.',
      'Regreso: La lancha regresa al puerto de Cartí aproximadamente a las 3:00–3:30 PM. La llegada estimada a Ciudad de Panamá es entre 7:00 PM y 8:00 PM.',
      'Aviso: Todos los horarios son aproximados y pueden variar debido al clima, las condiciones del mar, el tráfico y la logística local.',
      'No se admiten mascotas en Guna Yala.',
      'Identificación obligatoria: Pasaporte físico original (extranjeros) o cédula original (ciudadanos y residentes legales panameños) requerido en el puesto de control. No se aceptan copias digitales.',
      'Tarifa en puesto de control: La entrada a Guna Yala se paga en efectivo en billetes pequeños de USD (USD 22 visitantes extranjeros de 10+ años / USD 7 ciudadanos y residentes legales panameños de 10+ años / menores de 10 años gratis), e incluye la tasa portuaria aplicable para tours con transporte compartido.',
      'Se proporcionará información detallada del viaje e instrucciones previas a la salida después de la confirmación de la reserva.',
    ],
  };

  const portEntry = buildDayTourEntry(portPkg, 'carti-port', '/pictures/carti-port.jpg', [
    'day-tour-port',
  ]);
  portEntry.included = {
    en: [
      'Shared round-trip motorboat excursion from Cartí Port',
      'Visits to 2 coral sand islands & Natural Pool sandbank',
      'Traditional island lunch and 1 non-alcoholic drink',
      'Snorkeling gear & local Guna guide',
      'Island landing fees on itinerary islands',
    ],
    es: [
      'Excursión en lancha compartida ida y vuelta desde Puerto Cartí',
      'Visita a 2 islas paradisíacas y Piscina Natural',
      'Almuerzo tradicional isleño y 1 bebida no alcohólica',
      'Equipo de snorkel y guía local guna',
      'Tarifas de entrada en las islas del itinerario',
    ],
  };
  portEntry.excluded = {
    en: [
      'Overland 4x4 ground transportation from Panama City',
      'Guna Yala border entrance tax ($22 foreign / $7 Panamanian resident, cash)',
      'Municipal port fee ($5 per person, cash)',
      'Additional drinks and personal expenses',
    ],
    es: [
      'Transporte terrestre 4x4 desde Ciudad de Panamá',
      'Impuesto de entrada a Guna Yala ($22 extranjeros / $7 residentes, en efectivo)',
      'Tasa portuaria municipal ($5 por persona, en efectivo)',
      'Bebidas adicionales y gastos personales',
    ],
  };
  portEntry.importantInfo = dayClassicExp?.importantInfo;
  portEntry.whatToBring = dayClassicExp?.whatToBring;

  return [pcEntry, portEntry];
}

function createIslandEntries(): PackageRouteEntry[] {
  const overnightBaseExp = EXPERIENCES_DATA.find((e) => e.id === 'overnight-island-stay');

  return ISLAND_PACKAGES.map((isl: IslandPackageDetail): PackageRouteEntry => {
    const isChichimeGrande = isl.id === 'chichime-grande';
    const rateNoteEn = isl.isPriceOnRequest
      ? 'Price on Request'
      : isl.firstNightRate.en;
    const rateNoteEs = isl.isPriceOnRequest
      ? 'Precio a consultar'
      : isl.firstNightRate.es;

    return {
      id: isl.id,
      slug: isl.id,
      kind: 'island-overnight',
      parentCategory: 'overnight-stays',
      enPath: `/san-blas-overnight-stays/${isl.id}`,
      esPath: `/es/san-blas-overnight-stays/${isl.id}`,
      parentEnPath: PARENT_PATHS['overnight-stays'].en,
      parentEsPath: PARENT_PATHS['overnight-stays'].es,
      parentTitle: PARENT_TITLES['overnight-stays'],
      title: {
        en: `${isl.name} Overnight Package`,
        es: `Estadía en Isla ${isl.name}`,
      },
      subtitle: isl.subtitle,
      description: isl.description,
      seoTitle: {
        en: `${isl.name} San Blas Overnight Stay | Guna Yala Panama Travel`,
        es: `Estadía en ${isl.name} San Blas | Guna Yala Panama Travel`,
      },
      seoDescription: {
        en: `${isl.name} (${rateNoteEn}). ${isl.accommodation.en} Includes 4x4 & boat transfers from Panama City and island meals.`,
        es: `${isl.name} (${rateNoteEs}). ${isl.accommodation.es} Incluye traslados 4x4 y lancha desde Ciudad de Panamá y comidas.`,
      },
      priceHeadline: isl.firstNightRate,
      priceSubline: isl.additionalNightRate,
      duration: {
        en: '1+ Nights (2+ Days) · Coordinated Island Stay',
        es: '1+ Noches (2+ Días) · Estadía Coordinada en Isla',
      },
      image: isl.image,
      isVerifiedImage: isl.isVerifiedImage,
      accommodation: isl.accommodation,
      transportation: isl.packageInclusions.transportation,
      meals: isl.packageInclusions.meals,
      excursions: isl.packageInclusions.excursions,
      optionalActivity: isl.optionalActivity,
      highlights: isl.highlights,
      included: isl.packageInclusions.included,
      excluded: isl.packageInclusions.excluded,
      importantInfo: overnightBaseExp?.importantInfo,
      whatToBring: overnightBaseExp?.whatToBring,
      plannerCategory: 'overnight',
      plannerOvernightIslandId: isl.id,
      legacyExperienceAliases: isChichimeGrande
        ? ['overnight-island-stay', 'overnight', 'chichime-grande']
        : [isl.id],
      ctaLabel: {
        en: `Request ${isl.name} Availability`,
        es: `Solicitar Disponibilidad en ${isl.name}`,
      },
    };
  });
}

function createExperienceEntries(): PackageRouteEntry[] {
  const multiDay = EXPERIENCES_DATA.find((e) => e.id === 'multi-day-exploration')!;
  const monohull = EXPERIENCES_DATA.find((e) => e.id === 'sailing-adventure')!;
  const catamaran = EXPERIENCES_DATA.find((e) => e.id === 'luxury-catamaran-charter')!;
  const privateExp = EXPERIENCES_DATA.find((e) => e.id === 'private-custom-experience')!;

  return [
    {
      id: multiDay.id,
      slug: 'multi-day-expedition',
      kind: 'experience',
      parentCategory: 'overnight-stays',
      enPath: '/san-blas-overnight-stays/multi-day-expedition',
      esPath: '/es/san-blas-overnight-stays/multi-day-expedition',
      parentEnPath: PARENT_PATHS['overnight-stays'].en,
      parentEsPath: PARENT_PATHS['overnight-stays'].es,
      parentTitle: PARENT_TITLES['overnight-stays'],
      title: multiDay.title,
      subtitle: multiDay.subtitle,
      description: multiDay.overview,
      seoTitle: {
        en: 'Multi-Day Guna Yala Expedition (3+ Days) | Guna Yala Panama Travel',
        es: 'Expedición Multidía en San Blas (3+ Días) | Guna Yala Panama Travel',
      },
      seoDescription: {
        en: 'Explore Cayos Holandeses, outer coral reefs, and Guna communities on a 3 to 5 day island-hopping expedition in San Blas, Panama.',
        es: 'Explore Cayos Holandeses, arrecifes exteriores y comunidades guna en una expedición multidía de 3 a 5 días en San Blas, Panamá.',
      },
      priceHeadline: multiDay.pricingNote,
      duration: multiDay.duration,
      image: '/pictures/multidaytravel.jpg',
      isVerifiedImage: true,
      accommodation: multiDay.accommodation,
      transportation: multiDay.transportation,
      highlights: multiDay.highlights,
      included: multiDay.included,
      excluded: multiDay.notIncluded,
      importantInfo: multiDay.importantInfo,
      whatToBring: multiDay.whatToBring,
      plannerCategory: 'multi-day',
      plannerOvernightIslandId: 'multi-day-exploration',
      legacyExperienceAliases: ['multi-day-exploration', 'multi-day'],
      ctaLabel: {
        en: 'Request Multi-Day Expedition',
        es: 'Solicitar Expedición Multidía',
      },
    },
    {
      id: monohull.id,
      slug: 'monohull-charter',
      kind: 'experience',
      parentCategory: 'sailing',
      enPath: '/san-blas-sailing/monohull-charter',
      esPath: '/es/san-blas-sailing/monohull-charter',
      parentEnPath: PARENT_PATHS.sailing.en,
      parentEsPath: PARENT_PATHS.sailing.es,
      parentTitle: PARENT_TITLES.sailing,
      title: monohull.title,
      subtitle: monohull.subtitle,
      description: monohull.overview,
      seoTitle: {
        en: 'Monohull Sailing Charter in San Blas | Guna Yala Panama Travel',
        es: 'Velero Monocasco en San Blas Panamá | Guna Yala Panama Travel',
      },
      seoDescription: {
        en: 'Classic wind-powered sailing charters in San Blas. Private cabins, full-board Caribbean meals, paddleboards & outer atoll exploration.',
        es: 'Navegación clásica en velero monocasco por San Blas. Cabinas privadas, pensión completa a bordo, paddleboard y atolones vírgenes.',
      },
      priceHeadline: monohull.pricingNote,
      duration: monohull.duration,
      image: '/pictures/09 Velero .jpg',
      isVerifiedImage: true,
      accommodation: monohull.accommodation,
      transportation: monohull.transportation,
      highlights: monohull.highlights,
      included: monohull.included,
      excluded: monohull.notIncluded,
      importantInfo: monohull.importantInfo,
      whatToBring: monohull.whatToBring,
      plannerCategory: 'sailing',
      legacyExperienceAliases: ['sailing-adventure', 'sailing'],
      ctaLabel: {
        en: 'Request Sailing Availability',
        es: 'Solicitar Disponibilidad de Velero',
      },
    },
    {
      id: catamaran.id,
      slug: 'catamaran-charter',
      kind: 'experience',
      parentCategory: 'sailing',
      enPath: '/san-blas-sailing/catamaran-charter',
      esPath: '/es/san-blas-sailing/catamaran-charter',
      parentEnPath: PARENT_PATHS.sailing.en,
      parentEsPath: PARENT_PATHS.sailing.es,
      parentTitle: PARENT_TITLES.sailing,
      title: catamaran.title,
      subtitle: catamaran.subtitle,
      description: catamaran.overview,
      seoTitle: {
        en: 'Private Catamaran Charter San Blas | Guna Yala Panama Travel',
        es: 'Chárter en Catamarán Privado en San Blas | Guna Yala Panama Travel',
      },
      seoDescription: {
        en: 'Sail Guna Yala aboard a private catamaran with en-suite cabins, onboard chef, and spacious decks across Cayos Holandeses.',
        es: 'Navegue por Guna Yala en catamarán privado con camarotes en suite, chef a bordo y amplias cubiertas en Cayos Holandeses.',
      },
      priceHeadline: catamaran.pricingNote,
      duration: catamaran.duration,
      image: '/pictures/catamaran.jpg',
      isVerifiedImage: true,
      accommodation: catamaran.accommodation,
      transportation: catamaran.transportation,
      highlights: catamaran.highlights,
      included: catamaran.included,
      excluded: catamaran.notIncluded,
      importantInfo: catamaran.importantInfo,
      whatToBring: catamaran.whatToBring,
      plannerCategory: 'catamaran',
      legacyExperienceAliases: ['luxury-catamaran-charter', 'catamaran'],
      ctaLabel: {
        en: 'Request Catamaran Quote',
        es: 'Solicitar Cotización de Catamarán',
      },
    },
    {
      id: privateExp.id,
      slug: 'private-custom',
      kind: 'experience',
      parentCategory: 'day-trips',
      enPath: '/san-blas-day-trips/private-custom',
      esPath: '/es/san-blas-day-trips/private-custom',
      parentEnPath: PARENT_PATHS['day-trips'].en,
      parentEsPath: PARENT_PATHS['day-trips'].es,
      parentTitle: PARENT_TITLES['day-trips'],
      title: privateExp.title,
      subtitle: privateExp.subtitle,
      description: privateExp.overview,
      seoTitle: {
        en: 'Private & Custom San Blas Tours | Guna Yala Panama Travel',
        es: 'Tours Privados y Personalizados en San Blas | Guna Yala Panama Travel',
      },
      seoDescription: {
        en: 'Bespoke private 4x4 and private Guna boat experiences in San Blas. Flexible schedules and tailored itineraries coordinated directly with Petra.',
        es: 'Experiencias privadas en 4x4 y lancha exclusiva en San Blas. Horarios flexibles e itinerarios a medida coordinados con Petra.',
      },
      priceHeadline: privateExp.pricingNote,
      duration: privateExp.duration,
      image: '/pictures/01 Boat Day Tour .jpg',
      isVerifiedImage: true,
      transportation: privateExp.transportation,
      highlights: privateExp.highlights,
      included: privateExp.included,
      excluded: privateExp.notIncluded,
      importantInfo: privateExp.importantInfo,
      whatToBring: privateExp.whatToBring,
      plannerCategory: 'private-custom',
      legacyExperienceAliases: ['private-custom-experience', 'private-custom'],
      ctaLabel: {
        en: 'Plan Private Experience',
        es: 'Planear Experiencia Privada',
      },
    },
  ];
}

export const ALL_PACKAGE_ROUTES: PackageRouteEntry[] = [
  ...createDayTourPackages(),
  ...createIslandEntries(),
  ...createExperienceEntries(),
];

export interface ResolvedPackageRoute {
  pkg: PackageRouteEntry;
  lang: Language;
}

export function getPackageRouteByPath(rawPathname: string): ResolvedPackageRoute | null {
  const norm = normalizePath(rawPathname);
  for (const pkg of ALL_PACKAGE_ROUTES) {
    if (norm === pkg.enPath) {
      return { pkg, lang: 'en' };
    }
    if (norm === pkg.esPath) {
      return { pkg, lang: 'es' };
    }
  }
  return null;
}

export function getPackageById(id: string): PackageRouteEntry | undefined {
  return ALL_PACKAGE_ROUTES.find((p) => p.id === id);
}

export function getPackageByLegacyExperienceParam(expParam: string): PackageRouteEntry | undefined {
  const normalized = (expParam || '').trim().toLowerCase();
  if (!normalized) return undefined;
  return ALL_PACKAGE_ROUTES.find(
    (p) =>
      p.id.toLowerCase() === normalized ||
      p.slug.toLowerCase() === normalized ||
      p.legacyExperienceAliases?.some((alias) => alias.toLowerCase() === normalized)
  );
}

export function getPackageUrl(
  pkgOrId: PackageRouteEntry | string,
  lang: Language,
  absolute: boolean = false
): string {
  const pkg = typeof pkgOrId === 'string' ? getPackageById(pkgOrId) : pkgOrId;
  if (!pkg) {
    const fallback = lang === 'es' ? '/?lang=es' : '/';
    return absolute ? `${SITE_ORIGIN}${fallback}` : fallback;
  }
  const path = lang === 'es' ? pkg.esPath : pkg.enPath;
  if (!absolute) return path;
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : SITE_ORIGIN;
  return `${origin}${path}`;
}

export function getPackagesByParentCategory(
  category: LandingExperienceType
): PackageRouteEntry[] {
  return ALL_PACKAGE_ROUTES.filter((p) => p.parentCategory === category);
}

export function buildPackageSeoConfig(pkg: PackageRouteEntry, lang: Language): SeoConfig {
  const canonicalPath = lang === 'es' ? pkg.esPath : pkg.enPath;
  return {
    title: pkg.seoTitle[lang],
    description: pkg.seoDescription[lang],
    canonical: `${SITE_ORIGIN}${canonicalPath}`,
    ogLocale: lang === 'es' ? 'es_PA' : 'en_US',
    langAttr: lang,
    ogImage: toAbsoluteImageUrl(pkg.image),
    hreflangEn: `${SITE_ORIGIN}${pkg.enPath}`,
    hreflangEs: `${SITE_ORIGIN}${pkg.esPath}`,
    hreflangXDefault: `${SITE_ORIGIN}${pkg.enPath}`,
  };
}

export function buildPackageSchemaJsonLd(pkg: PackageRouteEntry, lang: Language): object {
  const config = buildPackageSeoConfig(pkg, lang);
  const isEs = lang === 'es';
  const parentUrl = `${SITE_ORIGIN}${isEs ? pkg.parentEsPath : pkg.parentEnPath}`;

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${config.canonical}#breadcrumbs`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: isEs ? 'Inicio' : 'Home',
            item: isEs ? `${SITE_ORIGIN}/?lang=es` : `${SITE_ORIGIN}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: pkg.parentTitle[lang],
            item: parentUrl,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: pkg.title[lang],
            item: config.canonical,
          },
        ],
      },
      {
        '@type': 'TouristTrip',
        '@id': `${config.canonical}#package`,
        name: pkg.title[lang],
        description: pkg.seoDescription[lang],
        image: config.ogImage,
        provider: {
          '@id': `${SITE_ORIGIN}/#organization`,
        },
        touristType: isEs
          ? 'Viajeros e invitados internacionales'
          : 'International island travelers',
      },
    ],
  };
}
