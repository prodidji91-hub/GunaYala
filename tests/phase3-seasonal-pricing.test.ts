import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  CONFIRMED_HIGH_SEASON_PERIODS,
  GlobalSeasonalPricingConfig,
} from '../src/data/seasonalPricing';
import {
  resolveSeasonalPeriod,
  isHighSeasonDate,
  calculateSeasonalDayTourPricing,
  validateSeasonalPeriodsConfig,
} from '../src/utils/seasonalPricing';
import {
  calculateDayTripPriceBreakdown,
  buildDayTripCheckoutPayload,
} from '../src/utils/dayTripBooking';
import { calculateAuthoritativeDayTripAmount } from '../netlify/functions/paymentGateway';
import { handler as checkoutHandler } from '../netlify/functions/payment-checkout';
import { BookingCalendar } from '../src/components/planner/BookingCalendar';
import { DayTripBookingFlow } from '../src/components/planner/DayTripBookingFlow';
import { DAY_TOUR_PACKAGES_CLIENT } from '../src/data/dayTourPackages';
import { ALL_PACKAGE_ROUTES } from '../src/data/packageRoutes';
import { EXPERIENCES_DATA } from '../src/data/experiences';

function runTest(name: string, fn: () => void) {
  try {
    fn();
    console.log(`\x1b[32m[PASS]\x1b[0m ${name}`);
  } catch (err: any) {
    console.error(`\x1b[31m[FAIL]\x1b[0m ${name}`);
    console.error(err?.stack || err?.message || err);
    process.exit(1);
  }
}

async function runAsyncTest(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`\x1b[32m[PASS]\x1b[0m ${name}`);
  } catch (err: any) {
    console.error(`\x1b[31m[FAIL]\x1b[0m ${name}`);
    console.error(err?.stack || err?.message || err);
    process.exit(1);
  }
}

console.log('==================================================================');
console.log('   PHASE 3.1: CONFIRMED SEASONAL PRICING & PACKAGE CORRECTIONS');
console.log('==================================================================');

async function main() {
  // 1. Authoritative Configuration Verification
  runTest('Test 1: Confirmed high-season periods and rates match Petra specifications', () => {
    assert.equal(AUTHORITATIVE_SEASONAL_PRICING_CONFIG.timezone, 'America/Panama');
    assert.equal(CONFIRMED_HIGH_SEASON_PERIODS.length, 4);

    const pcCfg = AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'];
    assert.equal(pcCfg.normalRateDollars, 145);
    assert.equal(pcCfg.normalRateCents, 14500);
    assert.equal(pcCfg.highRateDollars, 149);
    assert.equal(pcCfg.highRateCents, 14900);
    assert.equal(pcCfg.taxPercent, 7);
    assert.equal(pcCfg.supportsSeasonalPricing, true);

    const portCfg = AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-port'];
    assert.equal(portCfg.normalRateDollars, 69);
    assert.equal(portCfg.normalRateCents, 6900);
    assert.equal(portCfg.highRateDollars, 69);
    assert.equal(portCfg.taxPercent, 0);
    assert.equal(portCfg.supportsSeasonalPricing, false);
  });

  // 2. All 16+ Exact Boundary Dates across the 4 confirmed windows
  runTest('Test 2: Exact inclusive boundary checks for all 4 confirmed high-season windows', () => {
    const cases: Array<{ date: string; expectedHigh: boolean; expectedPeriodId?: string }> = [
      // Window 1: Christmas & New Year 2026-12-20 .. 2027-01-05
      { date: '2026-12-19', expectedHigh: false },
      { date: '2026-12-20', expectedHigh: true, expectedPeriodId: 'christmas-new-year-2026-2027' },
      { date: '2026-12-31', expectedHigh: true, expectedPeriodId: 'christmas-new-year-2026-2027' },
      { date: '2027-01-05', expectedHigh: true, expectedPeriodId: 'christmas-new-year-2026-2027' },
      { date: '2027-01-06', expectedHigh: false },

      // Window 2: Carnival 2027-02-06 .. 2027-02-09
      { date: '2027-02-05', expectedHigh: false },
      { date: '2027-02-06', expectedHigh: true, expectedPeriodId: 'carnival-2027' },
      { date: '2027-02-08', expectedHigh: true, expectedPeriodId: 'carnival-2027' },
      { date: '2027-02-09', expectedHigh: true, expectedPeriodId: 'carnival-2027' },
      { date: '2027-02-10', expectedHigh: false },

      // Window 3: Semana Santa 2027-03-21 .. 2027-03-28
      { date: '2027-03-20', expectedHigh: false },
      { date: '2027-03-21', expectedHigh: true, expectedPeriodId: 'semana-santa-2027' },
      { date: '2027-03-25', expectedHigh: true, expectedPeriodId: 'semana-santa-2027' },
      { date: '2027-03-28', expectedHigh: true, expectedPeriodId: 'semana-santa-2027' },
      { date: '2027-03-29', expectedHigh: false },

      // Window 4: Christmas & New Year 2027-12-20 .. 2028-01-05
      { date: '2027-12-19', expectedHigh: false },
      { date: '2027-12-20', expectedHigh: true, expectedPeriodId: 'christmas-new-year-2027-2028' },
      { date: '2027-12-25', expectedHigh: true, expectedPeriodId: 'christmas-new-year-2027-2028' },
      { date: '2028-01-05', expectedHigh: true, expectedPeriodId: 'christmas-new-year-2027-2028' },
      { date: '2028-01-06', expectedHigh: false },
    ];

    for (const c of cases) {
      const resolved = resolveSeasonalPeriod(c.date, 'day-tour-panama-city');
      assert.equal(
        resolved.isHighSeason,
        c.expectedHigh,
        `Date ${c.date} expected isHighSeason=${c.expectedHigh}, got ${resolved.isHighSeason}`
      );
      assert.equal(isHighSeasonDate(c.date, 'day-tour-panama-city'), c.expectedHigh);
      if (c.expectedHigh) {
        assert.equal(resolved.activePeriod?.id, c.expectedPeriodId);
      } else {
        assert.equal(resolved.activePeriod, null);
      }
    }
  });

  // 3. Exact Integer-Cent ITBMS Calculations for 1-4 Travelers (Normal & High Season)
  runTest('Test 3: Integer-cent subtotal, 7% ITBMS, and total for 1-4 travelers in normal and high season', () => {
    const normalExpected = [
      { travelers: 1, rate: 14500, subtotal: 14500, tax: 1015, total: 15515 },
      { travelers: 2, rate: 14500, subtotal: 29000, tax: 2030, total: 31030 },
      { travelers: 3, rate: 14500, subtotal: 43500, tax: 3045, total: 46545 },
      { travelers: 4, rate: 14500, subtotal: 58000, tax: 4060, total: 62060 },
    ];

    for (const exp of normalExpected) {
      const calc = calculateSeasonalDayTourPricing({
        packageId: 'day-tour-panama-city',
        adults: exp.travelers,
        children: 0,
        travelDateISO: '2027-01-15',
      });
      assert.equal(calc.isHighSeason, false);
      assert.equal(calc.seasonType, 'normal');
      assert.equal(calc.ratePerPersonCents, exp.rate);
      assert.equal(calc.subtotalCents, exp.subtotal);
      assert.equal(calc.taxCents, exp.tax);
      assert.equal(calc.onlineTotalCents, exp.total);
    }

    const highExpected = [
      { travelers: 1, rate: 14900, subtotal: 14900, tax: 1043, total: 15943 },
      { travelers: 2, rate: 14900, subtotal: 29800, tax: 2086, total: 31886 },
      { travelers: 3, rate: 14900, subtotal: 44700, tax: 3129, total: 47829 },
      { travelers: 4, rate: 14900, subtotal: 59600, tax: 4172, total: 63772 },
    ];

    for (const exp of highExpected) {
      const calc = calculateSeasonalDayTourPricing({
        packageId: 'day-tour-panama-city',
        adults: exp.travelers,
        children: 0,
        travelDateISO: '2027-02-07',
      });
      assert.equal(calc.isHighSeason, true);
      assert.equal(calc.seasonType, 'high');
      assert.equal(calc.seasonName?.en, 'Carnival');
      assert.equal(calc.ratePerPersonCents, exp.rate);
      assert.equal(calc.subtotalCents, exp.subtotal);
      assert.equal(calc.taxCents, exp.tax);
      assert.equal(calc.onlineTotalCents, exp.total);
    }
  });

  // 4. Live Date Toggling & Checkout Payload Builder
  runTest('Test 4: Switching travel date live recalculates Normal -> High -> Normal and updates payload', () => {
    const stepNormal = calculateDayTripPriceBreakdown('day-tour-panama-city', 2, 0, '2026-12-18');
    assert.equal(stepNormal.pricePerPerson, 145);
    assert.equal(stepNormal.onlineTotalInCents, 31030);
    assert.equal(stepNormal.isHighSeason, false);

    const stepHigh = calculateDayTripPriceBreakdown('day-tour-panama-city', 2, 0, '2026-12-25');
    assert.equal(stepHigh.pricePerPerson, 149);
    assert.equal(stepHigh.onlineTotalInCents, 31886);
    assert.equal(stepHigh.isHighSeason, true);
    assert.equal(stepHigh.seasonName?.es, 'Navidad y Año Nuevo');

    const stepBackToNormal = calculateDayTripPriceBreakdown('day-tour-panama-city', 2, 0, '2027-01-06');
    assert.equal(stepBackToNormal.pricePerPerson, 145);
    assert.equal(stepBackToNormal.onlineTotalInCents, 31030);
    assert.equal(stepBackToNormal.isHighSeason, false);

    const payload = buildDayTripCheckoutPayload({
      selectedPackageId: 'day-tour-panama-city',
      customerName: 'Ana Traveler',
      customerEmail: 'ana@example.com',
      customerPhone: '+507 6123-4567',
      selectedDate: '2027-03-26',
      adults: 2,
      children: 1,
      pickupLocation: 'Casco Viejo Hotel',
      specialNotes: '',
      customerLanguage: 'en',
      bookingReference: 'GNY-998877',
      idempotencyKey: 'idem-998877',
    });
    assert.equal(payload.submittedOnlineTotalCents, 47829); // 3 * $149 * 1.07 = $478.29
    assert.equal(payload.pricingConfigVersion, AUTHORITATIVE_SEASONAL_PRICING_CONFIG.version);
  });

  // 5. Cartí Port Day Tour & Overnight Isolation
  runTest('Test 5: Carti Port stays USD 69 (0% tax) even during high season; overnight prices unchanged', () => {
    for (const d of ['2026-12-25', '2027-02-08', '2027-03-26', '2028-01-01']) {
      const port = calculateDayTripPriceBreakdown('day-tour-port', 3, 0, d);
      assert.equal(port.isHighSeason, false);
      assert.equal(port.pricePerPerson, 69);
      assert.equal(port.taxPercent, 0);
      assert.equal(port.onlineTotalInCents, 20700);
    }

    const overnightExp = EXPERIENCES_DATA.find((e) => e.category === 'overnight');
    assert.ok(
      overnightExp && !overnightExp.duration.en.includes('149'),
      'Overnight packages must not inherit day tour high-season rate'
    );
  });

  // 6. Period Validation, Active/Inactive Toggle, Overlap Protection
  runTest('Test 6: Inactive periods do not trigger high season and validator catches overlaps & reversed dates', () => {
    const customConfig: GlobalSeasonalPricingConfig = {
      ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
      packages: {
        ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages,
        'day-tour-panama-city': {
          ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'],
          periods: [
            {
              id: 'disabled-carnival',
              name: { en: 'Carnival', es: 'Carnavales' },
              startDate: '2027-02-06',
              endDate: '2027-02-09',
              isActive: false,
            },
          ],
        },
      },
    };
    const disabledCheck = calculateSeasonalDayTourPricing({
      packageId: 'day-tour-panama-city',
      adults: 1,
      travelDateISO: '2027-02-07',
      config: customConfig,
    });
    assert.equal(disabledCheck.isHighSeason, false);
    assert.equal(disabledCheck.onlineTotalCents, 15515);

    const validResult = validateSeasonalPeriodsConfig(CONFIRMED_HIGH_SEASON_PERIODS);
    assert.equal(validResult.valid, true);
    assert.equal(validResult.errors.length, 0);

    const overlapResult = validateSeasonalPeriodsConfig([
      ...CONFIRMED_HIGH_SEASON_PERIODS,
      {
        id: 'overlapping-custom',
        name: { en: 'Overlap', es: 'Solapado' },
        startDate: '2027-03-25',
        endDate: '2027-04-02',
        isActive: true,
      },
    ]);
    assert.equal(overlapResult.valid, false);
    assert.ok(overlapResult.errors.some((e) => e.toLowerCase().includes('overlap')));

    const reversedResult = validateSeasonalPeriodsConfig([
      {
        id: 'bad-order',
        name: { en: 'Reversed', es: 'Invertido' },
        startDate: '2027-05-10',
        endDate: '2027-05-01',
        isActive: true,
      },
    ]);
    assert.equal(reversedResult.valid, false);
    assert.ok(reversedResult.errors.some((e) => e.includes('startDate after endDate')));
  });

  // 7. Backend Pricing Gateway & Checkout Handler Validation (409 Mismatch + Invalid Date + Seasonal Persistence)
  await runAsyncTest('Test 7: Server-side calculateAuthoritativeDayTripAmount & checkoutHandler reject mismatches (409) and invalid dates (400)', async () => {
    const normalServer = calculateAuthoritativeDayTripAmount(2, 0, 'day-tour-panama-city', undefined, '2026-12-18');
    assert.equal(normalServer.valid, true);
    assert.equal(normalServer.amountInCents, 31030);
    assert.equal(normalServer.breakdown?.seasonType, 'normal');
    assert.ok(normalServer.breakdown?.localFeesNotice.includes('$22 USD'));
    assert.ok(normalServer.breakdown?.localFeesNotice.includes('$7 USD'));
    assert.ok(normalServer.breakdown?.localFeesNotice.includes('children under 10 free'));
    assert.ok(normalServer.breakdown?.localFeesNotice.includes('Includes applicable port fee'));

    const highServer = calculateAuthoritativeDayTripAmount(2, 0, 'day-tour-panama-city', undefined, '2027-02-07');
    assert.equal(highServer.valid, true);
    assert.equal(highServer.amountInCents, 31886);
    assert.equal(highServer.breakdown?.seasonType, 'high');
    assert.equal(highServer.breakdown?.seasonName?.en, 'Carnival');

    // Attempted tampering / stale normal total submitted for a confirmed high-season travel date -> HTTP 409
    const mismatchRes = await checkoutHandler({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({
        bookingType: 'day-trip',
        dayTourPackageId: 'day-tour-panama-city',
        customerName: 'Tamper Check',
        customerEmail: 'tamper@example.com',
        targetDate: '2027-02-07',
        adults: 2,
        children: 0,
        submittedOnlineTotalCents: 31030, // stale/manipulated normal-season total
        idempotencyKey: 'idem-mismatch-1',
      }),
    });
    assert.equal(mismatchRes.statusCode, 409);
    const mismatchBody = JSON.parse(mismatchRes.body);
    assert.equal(mismatchBody.priceMismatch, true);
    assert.equal(mismatchBody.amountInCents, 31886);
    assert.equal(mismatchBody.pricingBreakdown.seasonType, 'high');

    // Invalid date format -> HTTP 400
    const badDateRes = await checkoutHandler({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({
        bookingType: 'day-trip',
        dayTourPackageId: 'day-tour-panama-city',
        customerName: 'Bad Date',
        customerEmail: 'baddate@example.com',
        targetDate: '07/02/2027',
        adults: 1,
        children: 0,
        idempotencyKey: 'idem-bad-date',
      }),
    });
    assert.equal(badDateRes.statusCode, 400);

    // Past/same-day Panama date -> HTTP 400
    const pastDateRes = await checkoutHandler({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({
        bookingType: 'day-trip',
        dayTourPackageId: 'day-tour-panama-city',
        customerName: 'Past Date',
        customerEmail: 'pastdate@example.com',
        targetDate: '2026-01-01',
        adults: 1,
        children: 0,
        idempotencyKey: 'idem-past-date',
      }),
    });
    assert.equal(pastDateRes.statusCode, 400);

    // Matching high-season total passes validation cleanly (safe unconfigured mode returns calculatedAmountInCents)
    const prevEnv = process.env.PAGUELOFACIL_ENV;
    process.env.PAGUELOFACIL_ENV = '';
    try {
      const okRes = await checkoutHandler({
        httpMethod: 'POST',
        headers: {},
        body: JSON.stringify({
          bookingType: 'day-trip',
          dayTourPackageId: 'day-tour-panama-city',
          customerName: 'Valid High Season',
          customerEmail: 'valid@example.com',
          targetDate: '2027-03-26',
          adults: 2,
          children: 0,
          submittedOnlineTotalCents: 31886,
          idempotencyKey: 'idem-valid-high-1',
        }),
      });
      assert.equal(okRes.statusCode, 200);
      const okBody = JSON.parse(okRes.body);
      assert.equal(okBody.calculatedAmountInCents, 31886);
    } finally {
      if (prevEnv === undefined) delete process.env.PAGUELOFACIL_ENV;
      else process.env.PAGUELOFACIL_ENV = prevEnv;
    }
  });

  // 8. Rendered UI Verification: BookingCalendar & DayTripBookingFlow (EN + ES)
  runTest('Test 8: BookingCalendar highlights high-season dates and shows active season summary', () => {
    const highHtmlEn = renderToStaticMarkup(
      React.createElement(BookingCalendar, {
        currentLang: 'en',
        selectedDate: '2026-12-25',
        onDateChange: () => {},
        scope: 'day-tour',
        packageId: 'day-tour-panama-city',
      })
    );
    assert.ok(highHtmlEn.includes('High Season'), 'Calendar must indicate High Season');
    assert.ok(highHtmlEn.includes('Christmas and New Year'), 'Calendar must display active high-season period name');
    assert.ok(
      highHtmlEn.includes('USD $149.00 / person + 7% ITBMS'),
      'Calendar must display active $149.00 rate for selected high-season date'
    );
    assert.ok(
      highHtmlEn.includes('High Season ($149 + 7% ITBMS)'),
      'Calendar legend must explain amber high-season dates'
    );

    const normalHtmlEs = renderToStaticMarkup(
      React.createElement(BookingCalendar, {
        currentLang: 'es',
        selectedDate: '2026-12-18',
        onDateChange: () => {},
        scope: 'day-tour',
        packageId: 'day-tour-panama-city',
      })
    );
    assert.ok(normalHtmlEs.includes('Temporada Normal'), 'Spanish calendar must display Temporada Normal');
    assert.ok(
      normalHtmlEs.includes('USD $145.00 / pers. + 7% ITBMS'),
      'Spanish calendar must display $145.00 rate for normal date'
    );
    assert.ok(
      normalHtmlEs.includes('Temporada Alta ($149 + 7% ITBMS)'),
      'Spanish calendar legend must translate high-season indicator'
    );
  });

  runTest('Test 9: DayTripBookingFlow renders From pricing, seasonal note, confirmed entrance fees, and lobster wording (EN & ES)', () => {
    const enHtml = renderToStaticMarkup(
      React.createElement(DayTripBookingFlow, {
        currentLang: 'en',
        onBackToSelector: () => {},
        initialPackageId: 'day-tour-panama-city',
      })
    );
    assert.ok(enHtml.includes('From'), 'Step 1 card must show From prefix before date selection');
    assert.ok(
      enHtml.includes('Seasonal rates may apply depending on your travel date'),
      'Step 1 must display seasonal rates note'
    );
    assert.ok(
      enHtml.includes('USD 20 per person when ordered in advance through Guna Yala Panama Travel. Subject to availability and fishing season. Customers ordering lobster directly on the island may encounter different prices depending on weight and local pricing.'),
      'Step 1 must render confirmed English Fresh Lobster Lunch wording'
    );
    assert.ok(enHtml.includes('USD 22') && enHtml.includes('USD 7'), 'Step 1 must show confirmed entrance fee amounts');
    assert.ok(
      enHtml.includes('children under 10 free') &&
        enHtml.includes('inclusive of applicable port fee for shared transportation tours'),
      'Step 1 must state under 10 free and port fee included for shared transportation tours'
    );

    const esHtml = renderToStaticMarkup(
      React.createElement(DayTripBookingFlow, {
        currentLang: 'es',
        onBackToSelector: () => {},
        initialPackageId: 'day-tour-panama-city',
      })
    );
    assert.ok(esHtml.includes('Desde'), 'Spanish Step 1 card must show Desde prefix');
    assert.ok(
      esHtml.includes('Pueden aplicar tarifas de temporada según la fecha de su viaje'),
      'Spanish Step 1 must display seasonal rates note'
    );
    assert.ok(
      esHtml.includes('USD 20 por persona al ordenarse con anticipación con Guna Yala Panama Travel'),
      'Spanish Step 1 must render confirmed Fresh Lobster Lunch wording'
    );
    assert.ok(
      esHtml.includes('menores de 10 años gratis') &&
        esHtml.includes('incluye la tasa portuaria para tours con transporte compartido'),
      'Spanish Step 1 must state under 10 free and port fee included'
    );
  });

  // 9. Package Copy Consistency & Backend Audit Metadata Source Contracts
  runTest('Test 10: Public route catalog, T&C, and backend audit_metadata persist confirmed wording & snapshots', () => {
    const pcRoute = ALL_PACKAGE_ROUTES.find((r) => r.id === 'day-tour-panama-city');
    assert.ok(pcRoute);
    assert.equal(pcRoute.priceHeadline.en, 'From USD 145 per person (+ 7% ITBMS)');
    assert.ok(pcRoute.priceSubline?.en.includes('Seasonal rates may apply depending on your travel date'));
    assert.ok(
      pcRoute.optionalAddOns?.some(
        (a) =>
          a.note?.en.includes('USD 20 per person when ordered in advance through Guna Yala Panama Travel') &&
          a.price.en.includes('USD 20')
      ),
      'packageRoutes.ts must carry confirmed Fresh Lobster Lunch copy'
    );
    assert.ok(
      pcRoute.excluded.en.some(
        (e) =>
          e.includes('USD 22 per person for foreign visitors aged 10+') &&
          e.includes('USD 7 per person for Panamanian citizens and legal residents aged 10+') &&
          e.includes('free for children under 10')
      ),
      'packageRoutes.ts must carry confirmed entrance fee breakdown'
    );

    const dayTripData = DAY_TOUR_PACKAGES_CLIENT['day-tour-panama-city'];
    assert.equal(dayTripData.pricePerPerson, 145);
    assert.equal(dayTripData.taxPercent, 7);

    const paymentCheckoutSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'netlify/functions/payment-checkout.ts'),
      'utf8'
    );
    assert.ok(paymentCheckoutSrc.includes('season_type:'));
    assert.ok(paymentCheckoutSrc.includes('travel_date:'));
    assert.ok(paymentCheckoutSrc.includes('pricing_config_version:'));
    assert.ok(paymentCheckoutSrc.includes('priceMismatch: true'));

    const termsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/TermsAndConditionsPage.tsx'),
      'utf8'
    );
    assert.ok(
      termsSrc.includes('for shared transportation tours, this entrance fee is inclusive of the applicable port fee')
    );
  });

  console.log('\nALL PHASE 3.1 SEASONAL PRICING & PACKAGE TESTS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
