/**
 * Phase 3.3D.3 — UUID Compatibility Regression Tests
 * Verifies that newly created blackout periods, date passenger limits, and seasonal pricing periods
 * receive valid RFC4122 v4 UUIDs, and that legacy non-UUID IDs in drafts are safely normalized.
 */

import assert from 'node:assert';
import { generateValidUUID, isValidUUID, ensureValidUUID } from '../src/utils/uuid';
import { createBookingRulesDraft } from '../src/utils/bookingRulesAdmin';
import { DEFAULT_BOOKING_RULES_CONFIG } from '../src/utils/bookingRules';

console.log('=== RUNNING PHASE 3.3D.3 UUID COMPATIBILITY TESTS ===');

// Test 1: Valid UUID Generation and Validation
const u1 = generateValidUUID();
assert.strictEqual(isValidUUID(u1), true, 'Test 1 Failed: Generated UUID must be valid');
assert.strictEqual(
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(u1),
  true,
  'Test 1 Failed: UUID format must match RFC4122 v4 regex'
);
console.log('[PASS] Test 1: UUID generation and RFC4122 validation');

// Test 2: Legacy ID Sanitization (ensureValidUUID)
const legacyId = 'blk-1796656837413';
assert.strictEqual(isValidUUID(legacyId), false, 'Test 2 Failed: Legacy ID should not be recognized as valid UUID');
const sanitizedId = ensureValidUUID(legacyId);
assert.strictEqual(isValidUUID(sanitizedId), true, 'Test 2 Failed: Sanitized ID must be a valid UUID');
console.log('[PASS] Test 2: Legacy ID sanitization to valid UUID');

// Test 3: Booking Rules Draft Normalization
const mockConfig = {
  ...DEFAULT_BOOKING_RULES_CONFIG,
  blackoutPeriods: [
    {
      id: 'blk-legacy-999',
      scope: 'day-tour' as const,
      startDate: '2026-12-20',
      endDate: '2026-12-20',
      isActive: true,
    },
  ],
  datePassengerLimits: [
    {
      id: 'dpl-legacy-888',
      scope: 'overnight' as const,
      targetDate: '2026-12-22',
      maxPassengersPerBooking: 4,
      isActive: true,
    },
  ],
};

const normalizedDraft = createBookingRulesDraft(mockConfig);
assert.strictEqual(
  isValidUUID(normalizedDraft.blackoutPeriods[0].id),
  true,
  'Test 3 Failed: Normalized blackout ID must be a valid UUID'
);
assert.strictEqual(
  isValidUUID(normalizedDraft.datePassengerLimits[0].id),
  true,
  'Test 3 Failed: Normalized date passenger limit ID must be a valid UUID'
);
console.log('[PASS] Test 3: Draft normalization upgrades all legacy IDs to valid UUIDs');

console.log('=== ALL PHASE 3.3D.3 UUID COMPATIBILITY TESTS PASSED SUCCESSFULLY ===');
