import assert from 'node:assert';
import fs from 'node:fs';
import { register } from 'node:module';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BookingCalendar,
  computeQuickDepartureWindowDates,
} from '../src/components/planner/BookingCalendar';
import {
  DEFAULT_BOOKING_RULES_CONFIG,
  evaluateDateSelectability,
  evaluatePartySize,
  getPanamaDateTime,
} from '../src/utils/bookingRules';
import { calculateDayTripPriceBreakdown, addDaysToISODate } from '../src/utils/dayTripBooking';
import {
  validateOvernightInquiry,
  buildOvernightWhatsappText,
  getPanamaTodayDateISO,
} from '../src/utils/overnightBooking';

// Register lightweight image stub hook in Node ESM test runtime so OvernightFlow (which renders <VisualAsset>) can SSR cleanly
const assetLoaderSource = `
export async function load(url, context, nextLoad) {
  if (/\\.(jpg|jpeg|png|webp|svg|mp4)$/i.test(url)) {
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export default ' + JSON.stringify(url) + ';',
    };
  }
  return nextLoad(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(assetLoaderSource)}`);

const { OvernightFlow } = await import('../src/components/planner/OvernightFlow');

let passed = 0;
let failed = 0;

function runTest(name: string, fn: () => void) {
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`[FAIL] ${name}: ${err?.message || err}`);
    failed++;
  }
}

console.log('====================================================');
console.log('PHASE 3.2C.1: CUSTOMER CALENDAR & OVERNIGHT SYNC TESTS');
console.log('====================================================');

// -----------------------------------------------------------------
// 1. Two-way quick departure synchronization
// -----------------------------------------------------------------
runTest('Test 1: Quick departure window stays anchored when selectedDate is within initial 7-day range', () => {
  const windowDates = computeQuickDepartureWindowDates('2026-12-06', '2026-12-03', 7);
  assert.strictEqual(windowDates.length, 7);
  assert.strictEqual(windowDates[0], '2026-12-03');
  assert.strictEqual(windowDates[6], '2026-12-09');
  assert.ok(windowDates.includes('2026-12-06'));
});

runTest('Test 2: Quick departure window shifts dynamically to include selectedDate outside initial 7 days & crosses month/year boundary', () => {
  const dec24Window = computeQuickDepartureWindowDates('2026-12-24', '2026-12-03', 7);
  assert.strictEqual(dec24Window.length, 7);
  assert.ok(dec24Window.includes('2026-12-24'), 'Strip must include 2026-12-24');
  assert.strictEqual(dec24Window[0], '2026-12-21');
  assert.strictEqual(dec24Window[6], '2026-12-27');

  const dec31Window = computeQuickDepartureWindowDates('2026-12-31', '2026-12-03', 7);
  assert.ok(dec31Window.includes('2026-12-31'), 'Strip must include Dec 31');
  assert.ok(dec31Window.includes('2027-01-01'), 'Strip must seamlessly cross into Jan 2027');

  const calHtml = renderToStaticMarkup(
    React.createElement(BookingCalendar, {
      currentLang: 'en',
      selectedDate: '2026-12-24',
      onDateChange: () => {},
      scope: 'day-tour',
      packageId: 'day-tour-panama-city',
      minDateISO: '2026-12-03',
    })
  );
  assert.ok(
    calHtml.includes('data-quick-date="2026-12-24"'),
    'Rendered Quick Departure strip must include 2026-12-24 pill'
  );
  assert.ok(
    calHtml.includes('aria-pressed="true"') && calHtml.includes('aria-selected="true"'),
    'Both Quick Departure pill and monthly grid cell must highlight selectedDate'
  );
  assert.ok(
    calHtml.includes('USD $149.00 / person + 7% ITBMS'),
    'Selected high-season date must show $149.00 + 7% ITBMS'
  );
});

// -----------------------------------------------------------------
// 2. Month browsing independence & seasonal rate recalculation
// -----------------------------------------------------------------
runTest('Test 3: BookingCalendar preserves selectedDate when browsing months and accurately recalculates normal vs high season prices', () => {
  const calSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/planner/BookingCalendar.tsx'),
    'utf8'
  );
  // Previous/Next/Month/Year handlers only change viewMonth/viewYear and never invoke onDateChange
  assert.ok(!calSrc.includes('setViewMonth(newMonth);\n    onDateChange'));
  assert.ok(!calSrc.includes('setViewYear(newYear);\n    onDateChange'));
  assert.ok(calSrc.includes('lastSyncedSelectedDateRef'));

  const normalBreakdown = calculateDayTripPriceBreakdown('day-tour-panama-city', 2, 0, '2026-12-10');
  const highBreakdown = calculateDayTripPriceBreakdown('day-tour-panama-city', 2, 0, '2026-12-24');
  const portBreakdown = calculateDayTripPriceBreakdown('day-tour-port', 2, 0, '2026-12-24');

  assert.strictEqual(normalBreakdown.pricePerPerson, 145);
  assert.strictEqual(normalBreakdown.onlineTotal, 310.3);
  assert.strictEqual(highBreakdown.pricePerPerson, 149);
  assert.strictEqual(highBreakdown.onlineTotal, 318.86);
  assert.strictEqual(portBreakdown.pricePerPerson, 69);
  assert.strictEqual(portBreakdown.onlineTotal, 138);
});

// -----------------------------------------------------------------
// 3. Overnight Stay BookingCalendar integration (no native <input type="date">)
// -----------------------------------------------------------------
runTest('Test 4: OvernightFlow replaces native <input type="date"> with BookingCalendar without day-tour pricing or 5 AM copy', () => {
  const overnightSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/planner/OvernightFlow.tsx'),
    'utf8'
  );
  assert.ok(!overnightSrc.includes('type="date"'), 'OvernightFlow must NOT render a native <input type="date">');
  assert.ok(overnightSrc.includes('<BookingCalendar'), 'OvernightFlow must use BookingCalendar');

  const overnightEnHtml = renderToStaticMarkup(
    React.createElement(OvernightFlow, {
      currentLang: 'en',
      onBackToSelector: () => {},
      initialExperienceId: 'franklin-island',
    })
  );

  assert.ok(overnightEnHtml.includes('role="grid"'), 'OvernightFlow must render BookingCalendar grid');
  assert.ok(overnightEnHtml.includes('Previous month') && overnightEnHtml.includes('Next month'));
  assert.ok(overnightEnHtml.includes('Flexible (±2 days)') && overnightEnHtml.includes('Exact Date'));
  assert.ok(overnightEnHtml.includes('1 Night') && overnightEnHtml.includes('2 Nights') && overnightEnHtml.includes('3+ Nights'));
  assert.ok(
    !overnightEnHtml.includes('145.00') &&
      !overnightEnHtml.includes('149.00') &&
      !overnightEnHtml.includes('7% ITBMS') &&
      !overnightEnHtml.includes('5:00 AM') &&
      !overnightEnHtml.includes('Upcoming Available Departures'),
    'Overnight calendar must NOT display day-tour seasonal pricing, 5 AM copy, or day-tour departure strip'
  );

  const overnightEsHtml = renderToStaticMarkup(
    React.createElement(OvernightFlow, {
      currentLang: 'es',
      onBackToSelector: () => {},
      initialExperienceId: 'franklin-island',
    })
  );
  assert.ok(overnightEsHtml.includes('Mes anterior') && overnightEsHtml.includes('Mes siguiente'));
  assert.ok(overnightEsHtml.includes('Fecha Deseada (Opcional)'));
  assert.ok(!overnightEsHtml.includes('Salida temprano (listos 5:00 AM)'));
});

runTest('Test 5: Overnight BookingCalendar selected-date banner displays calm availability copy and Clear/Flexible option', () => {
  const overnightCalEn = renderToStaticMarkup(
    React.createElement(BookingCalendar, {
      currentLang: 'en',
      selectedDate: '2026-12-24',
      onDateChange: () => {},
      scope: 'overnight',
      packageId: 'franklin-island',
      minDateISO: '2026-12-03',
    })
  );
  assert.ok(overnightCalEn.includes('Preferred Arrival Date:'));
  assert.ok(overnightCalEn.includes('Availability confirmed with Petra'));
  assert.ok(overnightCalEn.includes('Clear selected date'));
  assert.ok(!overnightCalEn.includes('$149') && !overnightCalEn.includes('ITBMS') && !overnightCalEn.includes('5:00 AM'));

  const overnightCalEs = renderToStaticMarkup(
    React.createElement(BookingCalendar, {
      currentLang: 'es',
      selectedDate: '2026-12-24',
      onDateChange: () => {},
      scope: 'overnight',
      packageId: 'franklin-island',
      minDateISO: '2026-12-03',
    })
  );
  assert.ok(overnightCalEs.includes('Fecha de Llegada Deseada:'));
  assert.ok(overnightCalEs.includes('Disponibilidad confirmada con Petra'));
  assert.ok(overnightCalEs.includes('Limpiar fecha seleccionada'));

  // Preserves overnight inquiry validation & WhatsApp formatter
  const todayISO = getPanamaTodayDateISO();
  const futureISO = addDaysToISODate(todayISO, 10);
  const validWithDate = validateOvernightInquiry({
    fullName: 'Elena Diaz',
    email: 'elena@example.com',
    phone: '+507 6000-1111',
    targetDate: futureISO,
    adults: 2,
    children: 1,
    termsAccepted: true,
    customerLanguage: 'en',
    todayISO,
  });
  assert.strictEqual(validWithDate.valid, true);

  const validFlexible = validateOvernightInquiry({
    fullName: 'Elena Diaz',
    email: 'elena@example.com',
    phone: '+507 6000-1111',
    targetDate: '',
    adults: 2,
    children: 0,
    termsAccepted: true,
    customerLanguage: 'es',
    todayISO,
  });
  assert.strictEqual(validFlexible.valid, true);

  const waUrl = decodeURIComponent(
    buildOvernightWhatsappText({
      packageId: 'franklin-island',
      customerLanguage: 'en',
      targetDate: futureISO,
      adults: 2,
      children: 1,
      nights: '2',
      specialNotes: 'Near beach',
    })
  );
  assert.ok(waUrl.includes(futureISO) && waUrl.includes('Nights: 2'));
});

// -----------------------------------------------------------------
// 4. Unconfirmed booking limits audit verification
// -----------------------------------------------------------------
runTest('Test 6: Unconfirmed booking caps (14, 20, 8+, cutoff, daily capacity) remain inactive by default while preserving established rules', () => {
  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.dayTour.maxPassengersPerBooking, null);
  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.dayTour.largeGroupThreshold, null);
  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.dayTour.dailyCutoffTimePanama, null);
  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.dayTour.dailyCapacityLimit, null);
  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.dayTour.allowSameDayBooking, false);

  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.overnight.maxPassengersPerBooking, null);
  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.overnight.largeGroupThreshold, null);
  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.overnight.dailyCutoffTimePanama, null);
  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.overnight.dailyCapacityLimit, null);
  assert.strictEqual(DEFAULT_BOOKING_RULES_CONFIG.overnight.allowSameDayBooking, true);

  // Unconfirmed party size caps must NOT block >14 or flag 8+ under default rules
  const group16 = evaluatePartySize(16, 4, 'day-tour');
  assert.strictEqual(group16.valid, true);
  assert.strictEqual(group16.isLargeGroup, false);
  assert.strictEqual(group16.message, undefined);

  // Established minimum 1 adult still enforced
  const zeroAdults = evaluatePartySize(0, 2, 'day-tour');
  assert.strictEqual(zeroAdults.valid, false);

  // Established Panama same-day vs overnight rules
  const fixedNow = new Date('2026-12-02T15:00:00.000Z'); // 10:00 AM Panama
  const panamaToday = getPanamaDateTime(fixedNow).isoDate;
  const sameDayTour = evaluateDateSelectability(panamaToday, 'day-tour', DEFAULT_BOOKING_RULES_CONFIG, fixedNow);
  const sameDayOvernight = evaluateDateSelectability(panamaToday, 'overnight', DEFAULT_BOOKING_RULES_CONFIG, fixedNow);
  const pastDay = evaluateDateSelectability('2026-12-01', 'day-tour', DEFAULT_BOOKING_RULES_CONFIG, fixedNow);

  assert.strictEqual(sameDayTour.isSelectable, false);
  assert.strictEqual(sameDayTour.reasonCode, 'same_day_not_allowed');
  assert.strictEqual(sameDayOvernight.isSelectable, true);
  assert.strictEqual(pastDay.isSelectable, false);
  assert.strictEqual(pastDay.reasonCode, 'past_date');

  // Verify DayTripBookingFlow removed invented 14/10 client caps
  const dayTripSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/planner/DayTripBookingFlow.tsx'),
    'utf8'
  );
  assert.ok(!dayTripSrc.includes('Math.min(14,') && !dayTripSrc.includes('Math.min(10,'));
});

// -----------------------------------------------------------------
// 5. Mobile & visual consistency verification
// -----------------------------------------------------------------
runTest('Test 7: BookingCalendar preserves Guna Yala forest-green/gold/ivory palette and 44px mobile touch targets', () => {
  const calSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/planner/BookingCalendar.tsx'),
    'utf8'
  );
  assert.ok(calSrc.includes('#173D36') && calSrc.includes('#C5A46B') && calSrc.includes('#faf8f5'));
  assert.ok(calSrc.includes('min-h-[44px]') && calSrc.includes('min-w-0'));
});

console.log('----------------------------------------------------');
console.log(`TOTAL: ${passed + failed} tests | PASSED: ${passed} | FAILED: ${failed}`);
console.log('----------------------------------------------------');

if (failed > 0) {
  process.exit(1);
}
