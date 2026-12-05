import assert from 'node:assert/strict';
import {
  DEFAULT_BOOKING_RULES_CONFIG,
  BookingRulesConfiguration,
  evaluateDateSelectability,
  evaluatePartySize,
  isBookingRulesApplicable,
  getPanamaMinSelectableDateISO,
} from '../src/utils/bookingRules';
import {
  isPersistentBookingRulesEnabled,
  validateAuthoritativeBookingRulesConfig,
  loadAuthoritativeBookingRulesConfig,
  validateNewBookingAgainstRules,
} from '../src/services/bookingRulesService';
import { sanitizeBookingRulesForPublicResponse } from '../netlify/functions/booking-rules';
import { executeAdminBookingRulesRequest } from '../netlify/functions/admin-booking-rules';
import { executeBookingRequest } from '../netlify/functions/booking-request';
import { handler as paymentCheckoutHandler } from '../netlify/functions/payment-checkout';

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`\x1b[32m[PASS]\x1b[0m ${name}`);
  } catch (err: any) {
    console.error(`\x1b[31m[FAIL]\x1b[0m ${name}`);
    console.error(err?.stack || err?.message || err);
    process.exit(1);
  }
}

console.log('=== RUNNING PHASE 3.2C.2 BOOKING RULES & SERVER VALIDATION TESTS ===');

await runTest('1. Feature flags default to false and preserve static default behavior', () => {
  assert.equal(isPersistentBookingRulesEnabled({}), false);
  assert.equal(isPersistentBookingRulesEnabled({ ENABLE_PERSISTENT_BOOKING_RULES: 'false' }), false);
  assert.equal(isPersistentBookingRulesEnabled({ ENABLE_PERSISTENT_BOOKING_RULES: 'true' }), true);
  assert.equal(isPersistentBookingRulesEnabled({ VITE_ENABLE_PERSISTENT_BOOKING_RULES: 'true' }), true);

  const config = DEFAULT_BOOKING_RULES_CONFIG;
  assert.equal(config.timezone, 'America/Panama');
  assert.equal(config.dayTour.allowSameDayBooking, false);
  assert.equal(config.overnight.allowSameDayBooking, true);
});

await runTest('2. Excluded packages (sailing & private charters) are never restricted', () => {
  assert.equal(isBookingRulesApplicable('private-charter', 'private-charter'), false);
  assert.equal(isBookingRulesApplicable('day-trip', 'sailing-adventure'), false);
  assert.equal(isBookingRulesApplicable('overnight', 'luxury-catamaran-charter'), false);
  assert.equal(isBookingRulesApplicable('overnight', 'chichime-grande'), true);

  const mockNow = new Date('2026-12-02T12:00:00-05:00');
  const evalResult = evaluateDateSelectability(
    '2026-12-02',
    'day-tour',
    DEFAULT_BOOKING_RULES_CONFIG,
    mockNow,
    'sailing-adventure'
  );
  assert.equal(evalResult.isSelectable, true);
});

await runTest('3. Single blocked date and inclusive date range selection evaluation', () => {
  const mockNow = new Date('2026-12-02T10:00:00-05:00');
  const customConfig: BookingRulesConfiguration = {
    ...DEFAULT_BOOKING_RULES_CONFIG,
    blackoutPeriods: [
      {
        id: 'blk-1',
        scope: 'day-tour',
        startDate: '2026-12-10',
        endDate: '2026-12-10',
        isActive: true,
        reason: { en: 'Port Maintenance Day', es: 'Día de mantenimiento portuario' },
      },
      {
        id: 'blk-2',
        scope: 'all',
        startDate: '2026-12-24',
        endDate: '2026-12-26',
        isActive: true,
        reason: { en: 'Christmas Holidays', es: 'Fiestas navideñas' },
      },
    ],
  };

  const res1 = evaluateDateSelectability('2026-12-10', 'day-tour', customConfig, mockNow);
  assert.equal(res1.isSelectable, false);
  assert.equal(res1.reasonCode, 'blocked_date');
  assert.ok(res1.reasonText?.en.includes('Port Maintenance Day'));

  assert.equal(evaluateDateSelectability('2026-12-24', 'overnight', customConfig, mockNow).isSelectable, false);
  assert.equal(evaluateDateSelectability('2026-12-25', 'overnight', customConfig, mockNow).isSelectable, false);
  assert.equal(evaluateDateSelectability('2026-12-26', 'overnight', customConfig, mockNow).isSelectable, false);
  assert.equal(evaluateDateSelectability('2026-12-27', 'overnight', customConfig, mockNow).isSelectable, true);
});

await runTest('4. Category-specific and package-specific restrictions with deterministic precedence', () => {
  const customConfig: BookingRulesConfiguration = {
    ...DEFAULT_BOOKING_RULES_CONFIG,
    dayTour: {
      ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
      maxPassengersPerBooking: 8,
    },
    packageOverrides: {
      'day-tour-panama-city': {
        packageId: 'day-tour-panama-city',
        category: 'day-tour',
        isActive: true,
        maxPassengersPerBooking: 4,
        allowSameDayBooking: false,
        cutoffEnabled: false,
        minAdvanceNoticeEnabled: false,
        blockedDaysOfWeek: [],
      },
    },
  };

  const partyEval = evaluatePartySize(5, 0, 'day-tour', customConfig, '2026-12-03', 'day-tour-panama-city');
  assert.equal(partyEval.valid, false);
  assert.equal(partyEval.appliedMaxPassengers, 4);
  assert.ok(partyEval.message?.en.includes('4 guests'));
});

await runTest('5. Next-day cutoff time boundaries (16:59 vs 17:00 Panama time)', () => {
  const configWithCutoff: BookingRulesConfiguration = {
    ...DEFAULT_BOOKING_RULES_CONFIG,
    dayTour: {
      ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
      cutoffEnabled: true,
      dailyCutoffTimePanama: '17:00',
      allowSameDayBooking: false,
    },
  };

  const beforeCutoff = new Date('2026-12-02T16:59:00-05:00');
  const evalBefore = evaluateDateSelectability('2026-12-03', 'day-tour', configWithCutoff, beforeCutoff);
  assert.equal(evalBefore.isSelectable, true);

  const atCutoff = new Date('2026-12-02T17:00:00-05:00');
  const evalAt = evaluateDateSelectability('2026-12-03', 'day-tour', configWithCutoff, atCutoff);
  assert.equal(evalAt.isSelectable, false);
  assert.equal(evalAt.reasonCode, 'cutoff_passed');
  assert.ok(evalAt.reasonText?.en.includes('17:00'));
});

await runTest('6. Minimum overnight advance notice & calendar-day calculations', () => {
  const mockNow = new Date('2026-12-02T10:00:00-05:00');
  const configWithNotice: BookingRulesConfiguration = {
    ...DEFAULT_BOOKING_RULES_CONFIG,
    overnight: {
      ...DEFAULT_BOOKING_RULES_CONFIG.overnight,
      minAdvanceNoticeDays: 2,
    },
  };

  assert.equal(evaluateDateSelectability('2026-12-02', 'overnight', configWithNotice, mockNow).isSelectable, false);
  assert.equal(evaluateDateSelectability('2026-12-03', 'overnight', configWithNotice, mockNow).isSelectable, false);
  assert.equal(evaluateDateSelectability('2026-12-04', 'overnight', configWithNotice, mockNow).isSelectable, true);

  const minDate = getPanamaMinSelectableDateISO('overnight', configWithNotice, 'chichime-grande', mockNow);
  assert.equal(minDate, '2026-12-04');
});

await runTest('7. Validation rejects invalid configurations', () => {
  const invalidPayload = {
    version: '2026.12',
    timezone: 'UTC',
    dayTour: {
      minAdvanceNoticeDays: 500,
    },
    overnight: {
      dailyCutoffTimePanama: '25:60',
    },
  };

  const res = validateAuthoritativeBookingRulesConfig(invalidPayload);
  assert.equal(res.valid, false);
  assert.ok(res.errors.length > 0);
});

await runTest('8. Public endpoint sanitizes internal admin reasons and metadata', () => {
  const rawConfig: BookingRulesConfiguration = {
    version: '2026.12.v2',
    versionNumber: 2,
    timezone: 'America/Panama',
    dayTour: {
      minAdvanceNoticeHours: 0,
      minAdvanceNoticeDays: 0,
      allowSameDayBooking: false,
      dailyCutoffTimePanama: '17:00',
      blockedDates: [],
      blockedRanges: [],
      blockedDaysOfWeek: [],
      maxPassengersPerBooking: null,
      largeGroupThreshold: 8,
      dailyCapacityLimit: null,
    },
    overnight: DEFAULT_BOOKING_RULES_CONFIG.overnight,
    blackoutPeriods: [
      {
        id: 'blk-secret',
        scope: 'day-tour',
        startDate: '2026-12-25',
        endDate: '2026-12-25',
        isActive: true,
        reason: { en: 'Public Holiday', es: 'Feriado nacional' },
        adminReason: 'Secret admin note',
      },
    ],
    datePassengerLimits: [],
  };

  const sanitized = sanitizeBookingRulesForPublicResponse(rawConfig);
  assert.equal(sanitized.blackoutPeriods?.[0].id, 'blk-secret');
  assert.equal((sanitized.blackoutPeriods?.[0] as any).adminReason, undefined);
});

await runTest('9. Authoritative server enforcement on booking-request rejects blocked dates', async () => {
  const mockDb = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'admin-1', email: 'admin@gunayalapanama.com' } }, error: null }),
    },
    from: (table: string) => {
      if (table === 'quotation_admins') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { user_id: 'admin-1' }, error: null }),
            }),
          }),
        };
      }
      return {
        insert: async () => ({ error: null }),
        select: () => ({}),
      };
    },
    rpc: async (rpcName: string) => {
      if (rpcName === 'get_published_booking_rules') {
        return {
          data: {
            version: '2026.12.v1',
            versionNumber: 1,
            timezone: 'America/Panama',
            generalRules: DEFAULT_BOOKING_RULES_CONFIG.generalRules,
            dayTour: {
              ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
              allowSameDayBooking: false,
              blockedDates: [{ date: '2026-12-10', reason: { en: 'Blocked', es: 'Bloqueado' } }],
            },
            overnight: DEFAULT_BOOKING_RULES_CONFIG.overnight,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };

  const reqEvent = {
    httpMethod: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      bookingType: 'day-trip',
      packageId: 'day-tour-panama-city',
      targetDate: '2026-12-10',
      adults: 2,
      customerName: 'Test Traveler',
      customerEmail: 'traveler@example.com',
      customerPhone: '+50760000000',
      customerLanguage: 'en',
      termsAccepted: true,
    }),
  };

  const res = await executeBookingRequest(reqEvent, {
    supabaseClient: mockDb,
    envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' },
    now: new Date('2026-12-02T10:00:00-05:00'),
  });

  assert.equal(res.statusCode, 400);
  const body = JSON.parse(res.body);
  assert.equal(body.success, false);
  assert.equal(body.bookingRuleViolation, true);
});

await runTest('10. Isolated payment-checkout pre-checkout guard validates day-trip bookings', async () => {
  const mockDb = {
    rpc: async (rpcName: string) => {
      if (rpcName === 'get_published_booking_rules') {
        return {
          data: {
            version: '2026.12.v1',
            versionNumber: 1,
            timezone: 'America/Panama',
            generalRules: DEFAULT_BOOKING_RULES_CONFIG.generalRules,
            dayTour: {
              ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
              maxPassengersEnabled: true,
              maxPassengersPerBooking: 3,
            },
            overnight: DEFAULT_BOOKING_RULES_CONFIG.overnight,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };

  const checkoutEvent = {
    httpMethod: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      bookingType: 'day-trip',
      packageId: 'day-tour-panama-city',
      dayTourPackageId: 'day-tour-panama-city',
      travelDate: '2026-12-15',
      adults: 5,
      children: 0,
      customerName: 'Large Group',
      customerEmail: 'large@example.com',
      customerPhone: '+50760000000',
      customerLanguage: 'en',
      idempotencyKey: 'idemp-12345',
    }),
  };

  const res = await paymentCheckoutHandler(checkoutEvent, {
    seasonalSupabaseClient: mockDb,
    envOverride: {
      ENABLE_PERSISTENT_BOOKING_RULES: 'true',
      PG_MERCHANT_ID: 'test-merchant',
      PG_API_KEY: 'test-key',
    },
    now: new Date('2026-12-02T10:00:00-05:00'),
  });

  assert.equal(res.statusCode, 400);
  const body = JSON.parse(res.body);
  assert.equal(body.success, false);
  assert.equal(body.bookingRuleViolation, true);
  assert.equal(body.appliedMaxPassengers, 3);
});

console.log('=== ALL PHASE 3.2C.2 BOOKING RULES TESTS PASSED SUCCESSFULLY ===');
