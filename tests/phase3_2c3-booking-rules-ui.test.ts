import assert from 'node:assert/strict';
import {
  DEFAULT_BOOKING_RULES_CONFIG,
  BookingRulesConfiguration,
} from '../src/utils/bookingRules';
import {
  createBookingRulesDraft,
  hasUnsavedBookingRulesChanges,
  validateBookingRulesDraft,
} from '../src/utils/bookingRulesAdmin';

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

console.log('=== RUNNING PHASE 3.2C.3 BOOKING RULES UI & ADMIN TESTS ===');

await runTest('1. Draft creation and initial clone equality', () => {
  const draft = createBookingRulesDraft(DEFAULT_BOOKING_RULES_CONFIG);
  assert.equal(draft.version, DEFAULT_BOOKING_RULES_CONFIG.version);
  assert.equal(draft.timezone, 'America/Panama');
  assert.equal(hasUnsavedBookingRulesChanges(DEFAULT_BOOKING_RULES_CONFIG, draft), false);
});

await runTest('2. Unsaved changes detection', () => {
  const draft = createBookingRulesDraft(DEFAULT_BOOKING_RULES_CONFIG);
  draft.dayTour.maxPassengersPerBooking = 8;
  assert.equal(hasUnsavedBookingRulesChanges(DEFAULT_BOOKING_RULES_CONFIG, draft), true);
});

await runTest('3. Draft validation catches invalid settings', () => {
  const draft = createBookingRulesDraft(DEFAULT_BOOKING_RULES_CONFIG);
  draft.dayTour.dailyCutoffTimePanama = '25:99'; // Invalid time
  draft.overnight.minAdvanceNoticeDays = 999; // Out of range
  draft.datePassengerLimits = [
    {
      id: 'dpl-1',
      scope: 'day-tour',
      packageId: null,
      targetDate: '', // Invalid empty date
      maxPassengersPerBooking: 100, // Out of range (>50)
      isActive: true,
    },
  ];

  const errors = validateBookingRulesDraft(draft);
  assert.ok(errors.length > 0);
  assert.ok(errors.some((e) => e.en.includes('Cutoff time')));
  assert.ok(errors.some((e) => e.en.includes('Advance notice')));
});

await runTest('4. Blackout period and private admin reason structure', () => {
  const draft = createBookingRulesDraft(DEFAULT_BOOKING_RULES_CONFIG);
  draft.blackoutPeriods.push({
    id: 'blk-test',
    scope: 'day-tour',
    packageId: 'day-tour-panama-city',
    startDate: '2026-12-24',
    endDate: '2026-12-25',
    adminReason: 'Internal boat engine overhaul required',
    reason: { en: 'Holiday closure', es: 'Cierre festivo' },
    isActive: true,
  });

  assert.equal(draft.blackoutPeriods.length, 1);
  assert.equal(draft.blackoutPeriods[0].adminReason, 'Internal boat engine overhaul required');
  assert.equal(draft.blackoutPeriods[0].reason?.en, 'Holiday closure');
});

await runTest('5. Date-specific passenger limit validation', () => {
  const draft = createBookingRulesDraft(DEFAULT_BOOKING_RULES_CONFIG);
  draft.datePassengerLimits = [
    {
      id: 'dpl-dec24',
      scope: 'day-tour',
      packageId: null,
      targetDate: '2026-12-24',
      maxPassengersPerBooking: 5,
      adminNote: 'Transfer capacity constraint',
      isActive: true,
    },
  ];

  const errors = validateBookingRulesDraft(draft);
  assert.equal(errors.length, 0);
  assert.equal(draft.datePassengerLimits[0].maxPassengersPerBooking, 5);
});

console.log('=== ALL PHASE 3.2C.3 BOOKING RULES UI & ADMIN TESTS PASSED SUCCESSFULLY ===');
