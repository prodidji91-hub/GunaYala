import { Language } from '../types';
import {
  getPanamaTodayDateISO,
  isValidOvernightCalendarDate,
} from './overnightBooking';

export type CharterTypeId =
  | 'private-day'
  | 'private-overnight'
  | 'sailboat'
  | 'catamaran'
  | 'custom-event';

export type CatamaranSubtype = 'overnight' | 'day-charter';
export type GroundTransportOption = 'shared-4x4' | 'private-4x4' | 'self-arranged';
export type BoatTransferOption = 'shared-boat' | 'private-boat';
export type DatePreferenceType = 'exact' | 'flexible' | 'undecided';

export interface CharterOption {
  id: CharterTypeId;
  title: { en: string; es: string };
  desc: { en: string; es: string };
}

export const CHARTER_OPTIONS: CharterOption[] = [
  {
    id: 'private-day',
    title: {
      en: 'Private Day Trip (Exclusive 4x4 & Boat)',
      es: 'Pasadía Privado (4x4 y Bote Exclusivo)',
    },
    desc: {
      en: 'Custom departure time, exclusive boat for your party',
      es: 'Horarios a su medida, sin compartir con otros grupos',
    },
  },
  {
    id: 'private-overnight',
    title: {
      en: 'Private Island Overnight Stay',
      es: 'Estadía Nocturna Privada en Isla',
    },
    desc: {
      en: 'Dedicated transfers and private beachfront cabana',
      es: 'Cabaña privada en la playa con traslados dedicados',
    },
  },
  {
    id: 'sailboat',
    title: {
      en: 'Private Monohull Sailboat Charter',
      es: 'Velero Monocasco Privado a Vela',
    },
    desc: {
      en: 'Wind sailing between secluded outer atolls',
      es: 'Navegación tradicional a vela entre arrecifes exteriores',
    },
  },
  {
    id: 'catamaran',
    title: {
      en: 'Catamaran Charter in Guna Yala',
      es: 'Alquiler de Catamarán en Guna Yala',
    },
    desc: {
      en: 'Wide sun decks, cabins, and maximum stability',
      es: 'Amplias cubiertas, camarotes y confort en alta mar',
    },
  },
  {
    id: 'custom-event',
    title: {
      en: 'Family Gathering / Special Event',
      es: 'Celebración Familiar / Viaje Especial',
    },
    desc: {
      en: 'Anniversaries, honeymoons, photography, or group travel',
      es: 'Cumpleaños, fotografía, luna de miel o evento privado',
    },
  },
];

export const COUNTRY_CODES = [
  { code: '+507', country: 'Panama (+507)' },
  { code: '+1', country: 'USA / Canada (+1)' },
  { code: '+44', country: 'United Kingdom (+44)' },
  { code: '+34', country: 'Spain (+34)' },
  { code: '+57', country: 'Colombia (+57)' },
  { code: '+52', country: 'Mexico (+52)' },
  { code: '+54', country: 'Argentina (+54)' },
  { code: '+56', country: 'Chile (+56)' },
  { code: '+506', country: 'Costa Rica (+506)' },
  { code: '+33', country: 'France (+33)' },
  { code: '+49', country: 'Germany (+49)' },
  { code: '+55', country: 'Brazil (+55)' },
  { code: '+41', country: 'Switzerland (+41)' },
  { code: '+39', country: 'Italy (+39)' },
];

export function resolveInitialCharterType(initial?: string | null): CharterTypeId {
  if (!initial) return 'private-day';
  const normalized = initial.trim().toLowerCase();
  if (normalized === 'sailing' || normalized === 'sailboat') return 'sailboat';
  if (normalized === 'catamaran') return 'catamaran';
  if (normalized === 'private-overnight') return 'private-overnight';
  if (normalized === 'custom-event') return 'custom-event';
  return 'private-day';
}

export function getCharterTitle(charterType: CharterTypeId, lang: Language): string {
  const option = CHARTER_OPTIONS.find((opt) => opt.id === charterType) || CHARTER_OPTIONS[0];
  return option.title[lang];
}

export interface PrivateCustomSubmissionDraft {
  idempotencyKey: string;
  charterType: CharterTypeId;
  catamaranSubtype?: CatamaranSubtype;
  datePreference?: DatePreferenceType;
  arrivalDate?: string;
  departureDate?: string;
  customerName: string;
  customerEmail: string;
  countryCode: string;
  customerPhone: string;
  targetDate: string;
  adults: number;
  children: number;
  childAges?: number[];
  estimatedGroupSize?: boolean;
  groundTransport?: GroundTransportOption;
  hotelPickupAddress?: string;
  boatTransferOption?: BoatTransferOption;
  interests: string[];
  message: string;
  termsAccepted: boolean;
  customerLanguage: Language;
}

export function validatePrivateCustomInquiry(params: {
  charterType: CharterTypeId;
  catamaranSubtype?: CatamaranSubtype;
  datePreference?: DatePreferenceType;
  arrivalDate?: string;
  departureDate?: string;
  fullName: string;
  email: string;
  countryCode: string;
  phone: string;
  targetDate: string;
  adults: number;
  children: number;
  childAges?: number[];
  groundTransport?: GroundTransportOption;
  hotelPickupAddress?: string;
  termsAccepted: boolean;
  customerLanguage: Language;
  todayISO?: string;
}): {
  valid: boolean;
  fieldErrors: { [key: string]: string };
  summaryError: string | null;
} {
  const isEs = params.customerLanguage === 'es';
  const fieldErrors: { [key: string]: string } = {};

  const trimmedName = params.fullName.trim();
  const trimmedEmail = params.email.trim();
  const trimmedPhone = params.phone.trim();
  const trimmedDate = params.targetDate.trim();
  const todayISO = params.todayISO || getPanamaTodayDateISO();

  if (!trimmedName) {
    fieldErrors.fullName = isEs
      ? 'Ingrese su nombre completo.'
      : 'Please enter your full name.';
  }

  if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    fieldErrors.email = isEs
      ? 'Ingrese un correo electrónico válido.'
      : 'Please enter a valid email address.';
  }

  // Mandatory country code selection and valid phone digits
  if (!params.countryCode || !params.countryCode.startsWith('+')) {
    fieldErrors.phone = isEs
      ? 'Seleccione un código de país válido para WhatsApp.'
      : 'Please select a valid WhatsApp country calling code.';
  }

  const digitCount = trimmedPhone.replace(/\D/g, '').length;
  if (!trimmedPhone || digitCount < 6) {
    fieldErrors.phone = isEs
      ? 'Ingrese un número de WhatsApp o teléfono válido.'
      : 'Please enter a valid WhatsApp or phone number.';
  }

  // Exact dates must be valid; supplied flexible dates must also be real and current.
  // Non-catamaran inquiries may omit their preferred date.
  const isCatamaran = params.charterType === 'catamaran';
  const isUndecided = isCatamaran && params.datePreference === 'undecided';
  const isExact = isCatamaran && params.datePreference === 'exact';
  if (!isUndecided) {
    if (isCatamaran && params.catamaranSubtype === 'overnight') {
      const arr = (params.arrivalDate || '').trim();
      const dep = (params.departureDate || '').trim();
      if (isExact || arr || dep) {
        if (!isValidOvernightCalendarDate(arr) || !isValidOvernightCalendarDate(dep)) {
          fieldErrors.dates = isEs
            ? 'Seleccione fechas de llegada y salida válidas para el catamarán (mínimo 2 días / 1 noche).'
            : 'Please select valid arrival and departure dates for the catamaran charter (minimum 2 days / 1 night).';
        } else if (arr < todayISO || dep <= arr) {
          fieldErrors.dates = isEs
            ? 'La llegada no puede estar en el pasado y la salida debe ser posterior a la llegada.'
            : 'Arrival cannot be in the past and departure must be after arrival.';
        }
      }
    } else if (isExact || trimmedDate) {
      if (!isValidOvernightCalendarDate(trimmedDate)) {
        fieldErrors.targetDate = isEs
          ? 'Seleccione una fecha de viaje válida.'
          : 'Please select a valid travel date.';
      } else if (trimmedDate < todayISO) {
        fieldErrors.targetDate = isEs
          ? 'La fecha de viaje no puede estar en el pasado.'
          : 'Target travel date cannot be in the past.';
      }
    }
  }

  // Hotel pickup address is STRICTLY OPTIONAL as requested by Petra.

  const adults = Number(params.adults) || 0;
  const children = Number(params.children) || 0;
  if (adults + children < 1) {
    fieldErrors.travelers = isEs
      ? 'Debe incluir al menos 1 viajero.'
      : 'At least 1 traveler is required.';
  } else if (adults > 50 || children > 50) {
    fieldErrors.travelers = isEs
      ? 'El tamaño del grupo supera el límite en línea (50). Contáctenos por WhatsApp para grupos grandes.'
      : 'Party size exceeds online limit (50). Contact us on WhatsApp for large group charters.';
  }

  if (!params.termsAccepted) {
    fieldErrors.termsAccepted = isEs
      ? 'Debe aceptar los Términos y Condiciones para enviar su solicitud.'
      : 'Please acknowledge the Terms & Conditions to submit your booking request.';
  }

  const errorValues = Object.values(fieldErrors);
  if (errorValues.length === 0) {
    return { valid: true, fieldErrors: {}, summaryError: null };
  }

  const summaryError =
    errorValues.length === 1
      ? errorValues[0]
      : isEs
      ? `Por favor corrija los campos marcados (${errorValues[0]})`
      : `Please complete the highlighted fields (${errorValues[0]})`;

  return { valid: false, fieldErrors, summaryError };
}

export function buildPrivateCustomBookingRequestPayload(draft: PrivateCustomSubmissionDraft) {
  const adults = Number.isFinite(Number(draft.adults))
    ? Math.min(50, Math.max(1, Math.floor(Number(draft.adults))))
    : 1;
  const children = Number.isFinite(Number(draft.children))
    ? Math.min(50, Math.max(0, Math.floor(Number(draft.children))))
    : 0;

  const isDayCharter = draft.charterType === 'catamaran' && draft.catamaranSubtype === 'day-charter';
  const isUndecided = draft.datePreference === 'undecided';

  const targetDateStr = isUndecided
    ? ''
    : draft.charterType === 'catamaran' && draft.catamaranSubtype === 'overnight'
    ? (draft.arrivalDate || draft.targetDate).trim()
    : draft.targetDate.trim();

  const departureDateStr = draft.charterType === 'catamaran' && !isDayCharter && !isUndecided ? (draft.departureDate || '').trim() : '';

  // Duration calculation rule:
  // - Day Charter: always 1 day.
  // - Overnight with exact dates: calculated nights.
  // - Overnight with undecided/flexible dates: Travel dates and duration pending confirmation.
  const nightsVal = isDayCharter
    ? '1 day'
    : isUndecided
    ? 'Travel dates and duration pending confirmation'
    : targetDateStr && departureDateStr
    ? String(Math.max(1, Math.round((new Date(departureDateStr).getTime() - new Date(targetDateStr).getTime()) / (1000 * 60 * 60 * 24))))
    : 'Travel dates and duration pending confirmation';

  const fullPhone = `${draft.countryCode} ${draft.customerPhone.trim()}`;
  const interestsPart = draft.interests.length > 0 ? draft.interests.join(', ') : 'General';
  const msgPart = draft.message.trim();

  let detailsNote = `Interests: ${interestsPart}`;
  if (draft.charterType === 'catamaran') {
    detailsNote += ` | Subtype: ${draft.catamaranSubtype || 'overnight'}`;
    detailsNote += ` | Date Preference: ${draft.datePreference || 'exact'}`;
    if (draft.groundTransport) detailsNote += ` | Ground Transport: ${draft.groundTransport}`;
    if (draft.hotelPickupAddress && draft.hotelPickupAddress.trim()) detailsNote += ` | Hotel Pickup: ${draft.hotelPickupAddress.trim()}`;
    if (draft.boatTransferOption) detailsNote += ` | Boat Transfer: ${draft.boatTransferOption}`;
    if (draft.estimatedGroupSize) detailsNote += ` | Estimated Group Size Flag: true`;
    if (draft.childAges && draft.childAges.length > 0) detailsNote += ` | Child Ages: ${draft.childAges.join(', ')}`;
  }
  if (msgPart) {
    detailsNote += ` | Message: ${msgPart}`;
  }

  // Accommodation preference must be null/empty for catamaran inquiries as requested.
  const accommodationPreference = draft.charterType === 'catamaran' ? '' : undefined;

  return {
    idempotencyKey: draft.idempotencyKey.trim(),
    bookingType: 'private-charter' as const,
    customerName: draft.customerName.trim(),
    customerEmail: draft.customerEmail.trim().toLowerCase(),
    customerPhone: fullPhone,
    experienceTitle: getCharterTitle(draft.charterType, draft.customerLanguage),
    targetDate: targetDateStr,
    departureDate: departureDateStr,
    nights: nightsVal,
    adults,
    children,
    accommodationPreference,
    pickupLocation: draft.hotelPickupAddress && draft.hotelPickupAddress.trim() ? `Hotel Pickup: ${draft.hotelPickupAddress.trim()}` : (draft.groundTransport ? `Ground Transport: ${draft.groundTransport}` : undefined),
    specialNotes: detailsNote,
    termsAccepted: Boolean(draft.termsAccepted),
    termsVersion: '2026-10-18',
    customerLanguage: draft.customerLanguage,
  };
}

export function computePrivateCustomDraftFingerprint(
  draft: Omit<PrivateCustomSubmissionDraft, 'idempotencyKey'>
): string {
  return [
    draft.charterType,
    draft.catamaranSubtype || '',
    draft.datePreference || 'exact',
    draft.arrivalDate || '',
    draft.departureDate || '',
    draft.customerName.trim().toLowerCase(),
    draft.customerEmail.trim().toLowerCase(),
    draft.countryCode,
    draft.customerPhone.trim(),
    draft.targetDate.trim(),
    String(draft.adults),
    String(draft.children),
    (draft.childAges || []).join(','),
    String(draft.estimatedGroupSize || false),
    draft.groundTransport || '',
    draft.hotelPickupAddress || '',
    draft.boatTransferOption || '',
    [...draft.interests].sort().join(','),
    draft.message.trim().toLowerCase(),
    draft.customerLanguage,
  ].join('|');
}

export function buildPrivateCustomWhatsappText(params: {
  charterType: CharterTypeId;
  catamaranSubtype?: CatamaranSubtype;
  datePreference?: DatePreferenceType;
  arrivalDate?: string;
  departureDate?: string;
  customerLanguage: Language;
  targetDate: string;
  adults: number;
  children: number;
  childAges?: number[];
  groundTransport?: GroundTransportOption;
  hotelPickupAddress?: string;
  boatTransferOption?: BoatTransferOption;
  interests: string[];
  message: string;
}): string {
  const isEs = params.customerLanguage === 'es';
  const charterTitle = getCharterTitle(params.charterType, params.customerLanguage);
  const isDay = params.charterType === 'catamaran' && params.catamaranSubtype === 'day-charter';
  const isUndecided = params.datePreference === 'undecided';

  const dateStr = isUndecided
    ? (isEs ? 'Fechas flexibles / por definir' : 'Flexible / Undecided dates')
    : isDay
    ? params.targetDate.trim() || (isEs ? 'Pasadía de 1 día' : '1 Day Charter')
    : params.arrivalDate && params.departureDate
    ? `${params.arrivalDate} al ${params.departureDate}`
    : params.targetDate.trim() || 'Flexible';

  const interestsStr = params.interests.length > 0 ? params.interests.join(', ') : 'General';
  const specialRequests = params.message.trim() || (isEs ? 'Ninguna' : 'None');

  if (isEs) {
    return encodeURIComponent(
      `¡Hola Guna Yala Panama Travel!\n\nMe gustaría solicitar información sobre una experiencia de ${charterTitle}.\n\nFechas: ${dateStr}\nAdultos: ${params.adults}\nNiños: ${params.children}${params.childAges && params.childAges.length > 0 ? ` (Edades: ${params.childAges.join(', ')})` : ''}\nTotal pasajeros: ${params.adults + params.children}\n${params.groundTransport ? `Transporte terrestre: ${params.groundTransport}\n` : ''}${params.hotelPickupAddress ? `Hotel/Recogida: ${params.hotelPickupAddress}\n` : ''}${params.boatTransferOption ? `Traslado en bote: ${params.boatTransferOption}\n` : ''}Intereses: ${interestsStr}\nSolicitudes especiales: ${specialRequests}\n\n¿Podrían confirmar disponibilidad y enviarme una cotización?`
    );
  }

  return encodeURIComponent(
    `Hello Guna Yala Panama Travel!\n\nI would like to inquire about a ${charterTitle} experience.\n\nDates: ${dateStr}\nAdults: ${params.adults}\nChildren: ${params.children}${params.childAges && params.childAges.length > 0 ? ` (Ages: ${params.childAges.join(', ')})` : ''}\nTotal guests: ${params.adults + params.children}\n${params.groundTransport ? `Ground Transport: ${params.groundTransport}\n` : ''}${params.hotelPickupAddress ? `Hotel Pickup: ${params.hotelPickupAddress}\n` : ''}${params.boatTransferOption ? `Boat Transfer: ${params.boatTransferOption}\n` : ''}Interests: ${interestsStr}\nSpecial requests: ${specialRequests}\n\nCould you please confirm availability and provide a quotation?`
  );
}
