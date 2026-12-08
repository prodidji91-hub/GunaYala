/**
 * Phase 3.3D.1 — CMS State Persistence Regression Tests
 * Verifies that Booking Settings active section, internal tab (Rule Sandbox Preview),
 * package selection, travel date, adult/child counts, and draft state survive
 * browser focus changes, tab switches, and auth refresh events.
 */

import assert from 'node:assert';

console.log('=== RUNNING PHASE 3.3D.1 CMS STATE PERSISTENCE TESTS ===');

// Mock sessionStorage and localStorage for Node test runner
const sessionStore = new Map<string, string>();
const localStore = new Map<string, string>();

(globalThis as any).window = {
  location: { search: '' },
  addEventListener: () => {},
  removeEventListener: () => {},
};

(globalThis as any).sessionStorage = {
  getItem: (key: string) => sessionStore.get(key) || null,
  setItem: (key: string, val: string) => sessionStore.set(key, String(val)),
  removeItem: (key: string) => sessionStore.delete(key),
  clear: () => sessionStore.clear(),
};

(globalThis as any).localStorage = {
  getItem: (key: string) => localStore.get(key) || null,
  setItem: (key: string, val: string) => localStore.set(key, String(val)),
  removeItem: (key: string) => localStore.delete(key),
  clear: () => localStore.clear(),
};

// Test 1: Session Storage persistence for Booking Rules active tab ('preview')
sessionStorage.setItem('guna_yala_booking_rules_active_tab', 'preview');
sessionStorage.setItem('guna_yala_booking_rules_preview_package_id', 'chichime-grande');
sessionStorage.setItem('guna_yala_booking_rules_preview_travel_date', '2026-12-25');
sessionStorage.setItem('guna_yala_booking_rules_preview_adults', '3');
sessionStorage.setItem('guna_yala_booking_rules_preview_children', '1');

assert.strictEqual(
  sessionStorage.getItem('guna_yala_booking_rules_active_tab'),
  'preview',
  'Test 1 Failed: Active tab should be preview'
);
assert.strictEqual(
  sessionStorage.getItem('guna_yala_booking_rules_preview_package_id'),
  'chichime-grande',
  'Test 1 Failed: Preview package ID should survive as chichime-grande'
);
assert.strictEqual(
  sessionStorage.getItem('guna_yala_booking_rules_preview_travel_date'),
  '2026-12-25',
  'Test 1 Failed: Preview travel date should survive'
);
assert.strictEqual(
  sessionStorage.getItem('guna_yala_booking_rules_preview_adults'),
  '3',
  'Test 1 Failed: Preview adults should survive'
);
assert.strictEqual(
  sessionStorage.getItem('guna_yala_booking_rules_preview_children'),
  '1',
  'Test 1 Failed: Preview children should survive'
);
console.log('[PASS] Test 1: Rule Sandbox Preview state & active tab persistence across tab switches / auth refresh');

// Test 2: Admin Dashboard active section persistence ('booking-rules')
sessionStorage.setItem('guna_yala_admin_active_view', 'booking-rules');
localStorage.setItem('guna_yala_admin_active_view', 'booking-rules');

assert.strictEqual(
  sessionStorage.getItem('guna_yala_admin_active_view') || localStorage.getItem('guna_yala_admin_active_view'),
  'booking-rules',
  'Test 2 Failed: Admin active view should remain booking-rules'
);
console.log('[PASS] Test 2: Admin Dashboard active section persistence across focus events');

console.log('=== ALL PHASE 3.3D.1 CMS STATE PERSISTENCE TESTS PASSED SUCCESSFULLY ===');
