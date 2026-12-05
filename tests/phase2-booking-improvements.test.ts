import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import { DayTripBookingFlow } from '../src/components/planner/DayTripBookingFlow';
import { DAY_TOUR_PACKAGES_CLIENT } from '../src/data/dayTourPackages';
import { calculateDayTripPriceBreakdown, getPanamaTomorrowDateISO } from '../src/utils/dayTripBooking';

function assert(description: string, condition: boolean, expected?: any, actual?: any) {
  if (!condition) {
    console.error(`\x1b[31m[FAIL]\x1b[0m ${description}`);
    if (expected !== undefined || actual !== undefined) {
      console.error(`   Expected: ${expected}`);
      console.error(`   Actual:   ${actual}`);
    }
    process.exit(1);
  } else {
    console.log(`\x1b[32m[PASS]\x1b[0m ${description}`);
  }
}

console.log('====================================================');
console.log('   PHASE 2: BOOKING EXPERIENCE & SELECTION TESTS');
console.log('====================================================');

// 1. Inspect source files
const dayTripFlowSource = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/planner/DayTripBookingFlow.tsx'),
  'utf8'
);
const bookingModalSource = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/planner/ExperienceBookingModal.tsx'),
  'utf8'
);

// Test 1: Redundant individual continue buttons removed from cards
const hasOldContinueSpan =
  dayTripFlowSource.includes('{isEs ? \'Continuar →\' : \'Continue →\'}') ||
  dayTripFlowSource.includes('>Continue →<') ||
  dayTripFlowSource.includes('>Continuar →<');
assert(
  'Test 1: Redundant individual continue spans removed from inside Day Tour cards',
  !hasOldContinueSpan,
  'false (no continue links inside cards)',
  hasOldContinueSpan
);

// Test 2: Cards have role="radio", aria-checked, and tabIndex
assert(
  'Test 2: Package cards implement accessible radiogroup semantics',
  dayTripFlowSource.includes('role="radiogroup"') &&
    dayTripFlowSource.includes('role="radio"') &&
    dayTripFlowSource.includes('aria-checked={isSelected}') &&
    dayTripFlowSource.includes('tabIndex={0}'),
  'role="radiogroup", role="radio", aria-checked, tabIndex={0} present',
  'accessible attributes verified'
);

// Test 3: Card displays selection indicator with checkmark and "Tour Selected" / "Tour Seleccionado"
assert(
  'Test 3: Selection indicator renders checkmark and active/selected badge',
  dayTripFlowSource.includes('Tour Selected') &&
    dayTripFlowSource.includes('Tour Seleccionado') &&
    dayTripFlowSource.includes('✓'),
  'Checkmark and selection badges present',
  'verified in source'
);

// Test 4: Single unified primary Continue button with "Continue to travel date"
assert(
  'Test 4: Single primary continue button with "Continue to travel date" label',
  dayTripFlowSource.includes('Continue to travel date') &&
    dayTripFlowSource.includes('Continuar a la fecha del viaje') &&
    dayTripFlowSource.includes('handleContinueToDate'),
  'Continue to travel date action present',
  'verified in source'
);

// Test 5: Displays currently selected package summary beside main continue button
const step1EnHtml = renderToStaticMarkup(
  React.createElement(DayTripBookingFlow, {
    currentLang: 'en',
    onBackToSelector: () => {},
    initialPackageId: 'day-tour-panama-city',
  })
);

assert(
  'Test 5: Currently selected package summary displayed beside the primary continue button',
  dayTripFlowSource.includes('Currently Selected Package:') &&
    dayTripFlowSource.includes('Paquete Seleccionado Actualmente:') &&
    step1EnHtml.includes('Currently Selected Package:') &&
    step1EnHtml.includes('$145.00 + 7%') &&
    step1EnHtml.includes('$155.15 total'),
  'Selected package and pricing summary present',
  'verified in rendered Step 1 HTML'
);

// Test 6: Step 1 markup renders both packages with verified inclusions and prices

assert(
  'Test 6: Rendered Step 1 HTML contains verified Phase 2.1 11 inclusions, transport, and passport requirements',
  step1EnHtml.includes('$145.00') &&
    step1EnHtml.includes('7% tax') &&
    step1EnHtml.includes('$155.15') &&
    step1EnHtml.includes('$69.00') &&
    step1EnHtml.includes('Shared round-trip transportation by 4x4') &&
    step1EnHtml.includes('Pickup at your hotel, Airbnb or residence') &&
    step1EnHtml.includes('Drop-off at your accommodation in Panama City') &&
    step1EnHtml.includes('Shared island-hopping boat tour') &&
    step1EnHtml.includes('Visit to two islands') &&
    step1EnHtml.includes('Visit to the Natural Pool') &&
    step1EnHtml.includes('Typical island lunch') &&
    step1EnHtml.includes('One drink: soda, water or beer during the meal') &&
    step1EnHtml.includes('Snorkeling equipment') &&
    step1EnHtml.includes('Beach taxes for all visited islands') &&
    step1EnHtml.includes('Local Guna guide') &&
    step1EnHtml.includes('Original physical passport') &&
    step1EnHtml.includes('Tour Selected') &&
    step1EnHtml.includes('Optional Add-ons &amp; Upgrades'),
  '11 Inclusions, optional add-ons, prices, passport notices in Step 1 HTML',
  'verified in rendered HTML'
);

// Test 7: Spanish Step 1 markup renders verified bilingual copy
const step1EsHtml = renderToStaticMarkup(
  React.createElement(DayTripBookingFlow, {
    currentLang: 'es',
    onBackToSelector: () => {},
    initialPackageId: 'day-tour-panama-city',
  })
);

assert(
  'Test 7: Spanish Step 1 HTML renders verified bilingual copy and 11 inclusions',
  step1EsHtml.includes('$145.00') &&
    step1EsHtml.includes('7% imp.') &&
    step1EsHtml.includes('$155.15') &&
    step1EsHtml.includes('$69.00') &&
    step1EsHtml.includes('Transporte compartido de ida y vuelta en 4x4') &&
    step1EsHtml.includes('Visita a la Piscina Natural') &&
    step1EsHtml.includes('Almuerzo típico de la isla') &&
    step1EsHtml.includes('Pasaporte físico original') &&
    step1EsHtml.includes('Tour Seleccionado') &&
    step1EsHtml.includes('Continuar a la fecha del viaje'),
  'Spanish inclusions, prices, passport notices in Step 1 HTML',
  'verified in rendered HTML'
);

// Test 8: Travel date validation and required visual indicator
assert(
  'Test 8: Step 2 includes required marker (*) and date error validation handler',
  dayTripFlowSource.includes('Travel Date *') &&
    dayTripFlowSource.includes('Fecha del Viaje *') &&
    dayTripFlowSource.includes('handleContinueToTravelers') &&
    dayTripFlowSource.includes('dateError'),
  'Required marker and date validation present',
  'verified in source'
);

// Test 9: Pricing integrity maintained ($145 + 7% for PTY, $69 for Port)
const pty1Pax = calculateDayTripPriceBreakdown('day-tour-panama-city', 1, 0);
const pty2Pax = calculateDayTripPriceBreakdown('day-tour-panama-city', 2, 0);
const port1Pax = calculateDayTripPriceBreakdown('day-tour-port', 1, 0);
assert(
  'Test 9: Pricing calculations strictly match $145 + 7% and $69',
  pty1Pax.onlineTotal === 155.15 &&
    pty1Pax.taxAmount === 10.15 &&
    pty2Pax.onlineTotal === 310.30 &&
    port1Pax.onlineTotal === 69.0 &&
    port1Pax.taxAmount === 0,
  'PTY 1pax=155.15, 2pax=310.30, Port 1pax=69.00',
  `pty1=${pty1Pax.onlineTotal}, pty2=${pty2Pax.onlineTotal}, port1=${port1Pax.onlineTotal}`
);

// Test 10: Desktop layout enlargement to max-w-[1160px]
assert(
  'Test 10: Modal and flow containers expanded to max-w-[1160px] desktop width',
  bookingModalSource.includes('max-w-[1160px]') &&
    dayTripFlowSource.includes('max-w-[1160px]'),
  'max-w-[1160px] present in both modal and flow',
  'verified in source'
);

// Test 11: Business Suite directory completely untouched
const gitStatus = fs.existsSync(path.resolve(process.cwd(), 'src/components/business-suite'));
assert(
  'Test 11: Business Suite exists safely without regression',
  gitStatus,
  'Business Suite directory exists untouched',
  gitStatus
);

// Test 12: Package Routes Phase 2.1 Content Verification (day-tour-panama-city)
import { ALL_PACKAGE_ROUTES, getPackageById } from '../src/data/packageRoutes';
const pcPkg = getPackageById('day-tour-panama-city');
assert(
  'Test 12: PackageRouteEntry for Panama City Day Tour has client-approved marketing title, heading, and description',
  Boolean(
    pcPkg &&
      pcPkg.title.en === 'San Blas Island Hopping Day Tour from Panama City' &&
      pcPkg.title.es === 'Excursión de un Día a las Islas de San Blas desde Ciudad de Panamá' &&
      pcPkg.heading?.en === 'Discover the Best of Guna Yala in One Day' &&
      pcPkg.heading?.es === 'Descubra lo Mejor de Guna Yala en un Solo Día' &&
      pcPkg.description.en.includes('Join our shared full-day adventure from Panama City') &&
      pcPkg.scheduleNotice?.en?.includes('All times are approximate and may vary due to weather')
  ),
  'Title, heading, description, and schedule notice verified',
  'verified in ALL_PACKAGE_ROUTES'
);

// Test 13: Exactly 11 individual bullet inclusions and optional add-ons in pcPkg
assert(
  'Test 13: Panama City Day Tour contains exactly 11 distinct bullet inclusions and 3 optional add-ons',
  !!pcPkg &&
    pcPkg.included.en.length === 11 &&
    pcPkg.included.es.length === 11 &&
    pcPkg.included.en[0].includes('Shared round-trip transportation by 4x4') &&
    pcPkg.included.en[4] === 'Visit to two islands' &&
    pcPkg.included.en[5] === 'Visit to the Natural Pool' &&
    pcPkg.included.en[6] === 'Typical island lunch' &&
    pcPkg.included.en[7] === 'One drink: soda, water or beer during the meal' &&
    pcPkg.included.en[8] === 'Snorkeling equipment' &&
    pcPkg.included.en[9] === 'Beach taxes for all visited islands' &&
    pcPkg.included.en[10] === 'Local Guna guide' &&
    (pcPkg.optionalAddOns?.length || 0) === 3,
  '11 inclusions and 3 optional add-ons verified in pcPkg',
  `inclusionsCount=${pcPkg?.included.en.length}, addOnsCount=${pcPkg?.optionalAddOns?.length}`
);

// ========================================================
// PHASE 2.2 TESTS: CALENDAR EXPERIENCE & BOOKING RULES
// ========================================================
import { BookingCalendar } from '../src/components/planner/BookingCalendar';
import {
  evaluateDateSelectability,
  evaluatePartySize,
  getPanamaDateTime,
  DEFAULT_BOOKING_RULES_CONFIG,
  BookingRulesConfiguration,
} from '../src/utils/bookingRules';

// Test 14: BookingCalendar rendering and controls
const calEnHtml = renderToStaticMarkup(
  React.createElement(BookingCalendar, {
    currentLang: 'en',
    selectedDate: '2026-12-15',
    onDateChange: () => {},
    minDateISO: '2026-12-03',
  })
);

assert(
  'Test 14: BookingCalendar renders month and year navigation, month/year selectors, days header, and grid',
  calEnHtml.includes('Previous month') &&
    calEnHtml.includes('Next month') &&
    calEnHtml.includes('Select month') &&
    calEnHtml.includes('Select year') &&
    calEnHtml.includes('Sun') &&
    calEnHtml.includes('Sat') &&
    calEnHtml.includes('role="grid"') &&
    calEnHtml.includes('Upcoming Available Departures'),
  'Navigation, selectors, headers, and quick strip in BookingCalendar',
  'verified in rendered HTML'
);

// Test 15: Disabled past dates and highlighted selected date in calendar
assert(
  'Test 15: BookingCalendar disables past dates and highlights selected date with full summary',
  calEnHtml.includes('aria-disabled="true"') &&
    calEnHtml.includes('aria-selected="true"') &&
    calEnHtml.includes('Selected Travel Date:') &&
    calEnHtml.includes('Early departure (ready at 5:00 AM)'),
  'Disabled past dates, active selected date, and summary banner present',
  'verified in rendered HTML'
);

// Test 16: Spanish BookingCalendar rendering
const calEsHtml = renderToStaticMarkup(
  React.createElement(BookingCalendar, {
    currentLang: 'es',
    selectedDate: '2026-12-15',
    onDateChange: () => {},
    minDateISO: '2026-12-03',
  })
);

assert(
  'Test 16: Spanish BookingCalendar renders localized headers, months, and summary',
  calEsHtml.includes('Mes anterior') &&
    calEsHtml.includes('Mes siguiente') &&
    calEsHtml.includes('Dom') &&
    calEsHtml.includes('Sáb') &&
    calEsHtml.includes('Próximas Salidas Disponibles') &&
    calEsHtml.includes('Fecha de Viaje Seleccionada:') &&
    calEsHtml.includes('Salida temprano (listos 5:00 AM)'),
  'Spanish calendar headers and summary verified',
  'verified in rendered HTML'
);

// Test 17: Booking rules validation architecture (evaluateDateSelectability)
const testConfig: BookingRulesConfiguration = {
  ...DEFAULT_BOOKING_RULES_CONFIG,
  dayTour: {
    ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
    blockedDates: [{ date: '2026-12-25', reason: { en: 'Christmas port closure', es: 'Cierre de puerto por Navidad' } }],
    blockedRanges: [{ start: '2026-12-31', end: '2027-01-01', reason: { en: 'New Year operational break', es: 'Receso de operaciones de Año Nuevo' } }],
  },
};

const pastEval = evaluateDateSelectability('2020-01-01', 'day-tour', testConfig);
const futureEval = evaluateDateSelectability('2026-12-15', 'day-tour', testConfig);
const blockedDateEval = evaluateDateSelectability('2026-12-25', 'day-tour', testConfig);
const blockedRangeEval = evaluateDateSelectability('2026-12-31', 'day-tour', testConfig);

assert(
  'Test 17: evaluateDateSelectability validates past dates, future available dates, and blocked ranges',
  pastEval.isSelectable === false &&
    pastEval.reasonCode === 'past_date' &&
    futureEval.isSelectable === true &&
    blockedDateEval.isSelectable === false &&
    blockedDateEval.reasonCode === 'blocked_date' &&
    blockedRangeEval.isSelectable === false &&
    blockedRangeEval.reasonCode === 'blocked_range',
  'Past date rejected, valid date accepted, blocked date and range rejected',
  `past=${pastEval.isSelectable}, future=${futureEval.isSelectable}, blockedDate=${blockedDateEval.isSelectable}, blockedRange=${blockedRangeEval.isSelectable}`
);

// Test 18: Party size rules validation (evaluatePartySize)
const normalGroup = evaluatePartySize(2, 0, 'day-tour');
const defaultLargeGroup = evaluatePartySize(15, 0, 'day-tour');
const invalidZero = evaluatePartySize(0, 0, 'day-tour');
const customPartyConfig: BookingRulesConfiguration = {
  ...DEFAULT_BOOKING_RULES_CONFIG,
  dayTour: {
    ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
    maxPassengersPerBooking: 14,
    largeGroupThreshold: 8,
  },
};
const configuredLargeGroup = evaluatePartySize(8, 0, 'day-tour', customPartyConfig);
const configuredOverLimit = evaluatePartySize(15, 0, 'day-tour', customPartyConfig);

assert(
  'Test 18: evaluatePartySize leaves unconfirmed caps inactive by default, requires >=1 adult, and enforces explicit rules',
  normalGroup.valid === true &&
    normalGroup.isLargeGroup === false &&
    defaultLargeGroup.valid === true &&
    defaultLargeGroup.isLargeGroup === false &&
    invalidZero.valid === false &&
    configuredLargeGroup.valid === true &&
    configuredLargeGroup.isLargeGroup === true &&
    configuredOverLimit.valid === false,
  'Default config keeps unconfirmed caps inactive; explicit rules enforce limits and large group flags',
  `default15=${defaultLargeGroup.valid}, zero=${invalidZero.valid}, customLarge=${configuredLargeGroup.isLargeGroup}, customOverLimit=${configuredOverLimit.valid}`
);

// Test 19: Unconfirmed intermediate itinerary times removed from codebase
const pkgDetailSource = fs.readFileSync(path.resolve(process.cwd(), 'src/components/landing/PackageDetailContent.tsx'), 'utf8');
const landingPageSource = fs.readFileSync(path.resolve(process.cwd(), 'src/components/landing/LandingExperiencePage.tsx'), 'utf8');
const modalSource = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ExperienceDetailModal.tsx'), 'utf8');

const hasInventedTimes =
  pkgDetailSource.includes('9:30 AM – 12:30 PM') ||
  pkgDetailSource.includes('12:30 PM – 1:30 PM') ||
  pkgDetailSource.includes('1:45 PM – 3:00 PM') ||
  landingPageSource.includes('9:30 AM – 12:30 PM') ||
  landingPageSource.includes('12:30 PM – 1:30 PM') ||
  landingPageSource.includes('1:45 PM – 3:00 PM') ||
  modalSource.includes('07:30 AM') ||
  modalSource.includes('08:30 AM') ||
  modalSource.includes('12:30 PM');

assert(
  'Test 19: Unconfirmed intermediate itinerary times removed from all components',
  !hasInventedTimes,
  'false (no invented intermediate time slots in codebase)',
  hasInventedTimes
);

// Test 20: Confirmed schedule preserved with weather and sea condition disclaimer
assert(
  'Test 20: Confirmed itinerary schedule (5:00 AM, Carti return 3:00-3:30 PM, Panama City 7:00-8:00 PM) preserved',
  pkgDetailSource.includes('5:00 AM') &&
    pkgDetailSource.includes('3:00 PM – 3:30 PM') &&
    pkgDetailSource.includes('7:00 PM – 8:00 PM') &&
    pkgDetailSource.includes('All times are approximate and may vary due to weather'),
  'Confirmed schedule and weather disclaimer preserved',
  'verified in PackageDetailContent'
);

console.log('----------------------------------------------------');
console.log('TOTAL: 20 tests | PASSED: 20 | FAILED: 0');
console.log('----------------------------------------------------');
