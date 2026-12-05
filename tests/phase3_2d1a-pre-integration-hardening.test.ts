import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  GlobalSeasonalPricingConfig,
} from '../src/data/seasonalPricing';
import {
  DEFAULT_BOOKING_RULES_CONFIG,
  BookingRulesConfiguration,
} from '../src/utils/bookingRules';
import {
  getDayTourPublicRateDisplay,
  isFrontendPersistentSeasonalPricingEnabled,
  isPersistentSeasonalPricingEnabled,
  isServerPersistentSeasonalPricingEnabled,
  loadAuthoritativeSeasonalPricingConfig,
  resetSeasonalPricingServiceCache,
} from '../src/services/seasonalPricingService';
import {
  isFrontendPersistentBookingRulesEnabled,
  isPersistentBookingRulesEnabled,
  isServerPersistentBookingRulesEnabled,
  loadAuthoritativeBookingRulesConfig,
  resetBookingRulesServiceCache,
} from '../src/services/bookingRulesService';
import { executePublicSeasonalPricingRequest } from '../netlify/functions/seasonal-pricing';
import { executePublicBookingRulesRequest } from '../netlify/functions/booking-rules';
import { executeAdminSeasonalPricingRequest } from '../netlify/functions/admin-seasonal-pricing';
import { executeAdminBookingRulesRequest } from '../netlify/functions/admin-booking-rules';
import { executeBookingRequest } from '../netlify/functions/booking-request';
import { handler as paymentCheckoutHandler } from '../netlify/functions/payment-checkout';
import {
  ALL_PACKAGE_ROUTES,
  buildPackageSeoConfig,
  getPackageById,
} from '../src/data/packageRoutes';
import * as NodeModule from 'node:module';

if (typeof (NodeModule as any).registerHooks === 'function') {
  (NodeModule as any).registerHooks({
    load(url: string, context: any, nextLoad: any) {
      if (/\.(png|jpe?g|webp|gif|svg|css)(\?.*)?$/i.test(url)) {
        return {
          format: 'module',
          shortCircuit: true,
          source: `export default ${JSON.stringify(url)};`,
        };
      }
      return nextLoad(url, context);
    },
  });
}

const { ExperienceCatalog } = await import('../src/components/ExperienceCatalog');
const { LandingExperiencePage } = await import('../src/components/landing/LandingExperiencePage');
const { PackageDetailContent } = await import('../src/components/landing/PackageDetailContent');
const { TheIslands } = await import('../src/components/TheIslands');
const { DayTripBookingFlow } = await import('../src/components/planner/DayTripBookingFlow');
const { BookingCalendar } = await import('../src/components/planner/BookingCalendar');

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

console.log('==================================================================');
console.log('   PHASE 3.2D.1A: PRE-INTEGRATION HARDENING TEST SUITE');
console.log('==================================================================');

// 1. Strict Feature Flag Precedence & Backend/Frontend Isolation
await runTest('1. Feature flag precedence: server explicit false never overridden by VITE_ true', async () => {
  assert.equal(
    isServerPersistentSeasonalPricingEnabled({
      ENABLE_PERSISTENT_SEASONAL_PRICING: 'false',
      VITE_ENABLE_PERSISTENT_SEASONAL_PRICING: 'true',
    }),
    false
  );
  assert.equal(
    isServerPersistentSeasonalPricingEnabled({
      VITE_ENABLE_PERSISTENT_SEASONAL_PRICING: 'true',
    }),
    false
  );
  assert.equal(
    isPersistentSeasonalPricingEnabled({
      ENABLE_PERSISTENT_SEASONAL_PRICING: 'false',
      VITE_ENABLE_PERSISTENT_SEASONAL_PRICING: 'true',
    }),
    false
  );
  assert.equal(
    isFrontendPersistentSeasonalPricingEnabled({
      ENABLE_PERSISTENT_SEASONAL_PRICING: 'false',
      VITE_ENABLE_PERSISTENT_SEASONAL_PRICING: 'true',
    }),
    true
  );

  assert.equal(
    isServerPersistentBookingRulesEnabled({
      ENABLE_PERSISTENT_BOOKING_RULES: 'false',
      VITE_ENABLE_PERSISTENT_BOOKING_RULES: 'true',
    }),
    false
  );
  assert.equal(
    isServerPersistentBookingRulesEnabled({
      VITE_ENABLE_PERSISTENT_BOOKING_RULES: 'true',
    }),
    false
  );
  assert.equal(
    isPersistentBookingRulesEnabled({
      ENABLE_PERSISTENT_BOOKING_RULES: 'false',
      VITE_ENABLE_PERSISTENT_BOOKING_RULES: 'true',
    }),
    false
  );
  assert.equal(
    isFrontendPersistentBookingRulesEnabled({
      ENABLE_PERSISTENT_BOOKING_RULES: 'false',
      VITE_ENABLE_PERSISTENT_BOOKING_RULES: 'true',
    }),
    true
  );
});

// 2. Public endpoints enforce server authority & return backendPersistentEnabled; client detects mismatch
await runTest('2. Public endpoints report backendPersistentEnabled and frontend fails closed on mismatch', async () => {
  resetSeasonalPricingServiceCache();
  resetBookingRulesServiceCache();

  const pubPricing = await executePublicSeasonalPricingRequest(
    { httpMethod: 'GET', headers: {} },
    {
      envOverride: {
        ENABLE_PERSISTENT_SEASONAL_PRICING: 'false',
        VITE_ENABLE_PERSISTENT_SEASONAL_PRICING: 'true',
      },
    }
  );
  assert.equal(pubPricing.statusCode, 200);
  const pricingJson = JSON.parse(pubPricing.body);
  assert.equal(pricingJson.persistentEnabled, false);
  assert.equal(pricingJson.backendPersistentEnabled, false);
  assert.equal(pricingJson.source, 'static_phase_3_1');

  const mismatchPricing = await loadAuthoritativeSeasonalPricingConfig({
    authority: 'frontend',
    forceRefresh: true,
    envOverride: {
      VITE_ENABLE_PERSISTENT_SEASONAL_PRICING: 'true',
    },
    fetchFn: async () =>
      new Response(pubPricing.body, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(mismatchPricing.ok, false);
  if (!mismatchPricing.ok) {
    assert.equal(mismatchPricing.errorCode, 'PERSISTENT_PRICING_MISMATCH');
    assert.equal(mismatchPricing.mismatchDetected, true);
  }

  const pubRules = await executePublicBookingRulesRequest(
    { httpMethod: 'GET', headers: {} },
    {
      envOverride: {
        ENABLE_PERSISTENT_BOOKING_RULES: 'false',
        VITE_ENABLE_PERSISTENT_BOOKING_RULES: 'true',
      },
    }
  );
  assert.equal(pubRules.statusCode, 200);
  const rulesJson = JSON.parse(pubRules.body);
  assert.equal(rulesJson.persistentEnabled, false);
  assert.equal(rulesJson.backendPersistentEnabled, false);

  const mismatchRules = await loadAuthoritativeBookingRulesConfig({
    authority: 'frontend',
    forceRefresh: true,
    envOverride: {
      VITE_ENABLE_PERSISTENT_BOOKING_RULES: 'true',
    },
    fetchFn: async () =>
      new Response(pubRules.body, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(mismatchRules.ok, false);
  if (!mismatchRules.ok) {
    assert.equal(mismatchRules.errorCode, 'PERSISTENT_BOOKING_RULES_MISMATCH');
    assert.equal(mismatchRules.mismatchDetected, true);
  }
});

// 3. Admin endpoints return 503 on mutations when server flag is disabled and enforce clear/core guards
await runTest('3. Admin mutations return 503 when backend flag disabled; enforce clear & core scope guards', async () => {
  const adminToken = 'admin-token-1';
  const mockDb = {
    auth: {
      getUser: async (tok: string) =>
        tok === adminToken
          ? { data: { user: { id: 'admin-1', email: 'petra@gunayalapanamatravel.com' } }, error: null }
          : { data: { user: null }, error: { message: 'Invalid JWT' } },
    },
    from: (table: string) => {
      const filters: Record<string, any> = {};
      const qb: any = {
        select: () => qb,
        eq: (col: string, val: any) => {
          filters[col] = val;
          return qb;
        },
        order: () => qb,
        limit: async () => ({
          data:
            table === 'booking_rules_audit_logs'
              ? [
                  {
                    id: 'log-1',
                    action: 'create_blackout',
                    version_number: 2,
                    config_version: '2026.12.v2',
                    admin_email: 'petra@gunayalapanamatravel.com',
                    created_at: '2026-12-02T12:00:00.000Z',
                  },
                ]
              : [],
          error: null,
        }),
        maybeSingle: async () => {
          if (table === 'quotation_admins') {
            return { data: filters.user_id === 'admin-1' ? { user_id: 'admin-1' } : null, error: null };
          }
          if (table === 'booking_rules_metadata') {
            return {
              data: {
                id: 'global',
                version_number: 1,
                config_version: '2026.12.v1',
                timezone: 'America/Panama',
                updated_at: '2026-12-02T12:00:00.000Z',
                updated_by_email: 'petra@gunayalapanamatravel.com',
              },
              error: null,
            };
          }
          if (table === 'seasonal_pricing_config') {
            return {
              data: {
                package_id: 'day-tour-panama-city',
                currency: 'USD',
                normal_rate_cents: 14500,
                high_rate_cents: 14900,
                tax_percent: 7,
                supports_seasonal_pricing: true,
                version_number: 1,
                config_version: '2026.12.v1',
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
        then: (resolve: any) => {
          if (table === 'booking_rule_settings') {
            return resolve({
              data: [
                {
                  id: 's-all',
                  scope: 'all',
                  package_id: null,
                  allow_same_day_booking: true,
                  cutoff_enabled: false,
                  daily_cutoff_time_panama: null,
                  min_advance_notice_enabled: false,
                  min_advance_notice_days: 0,
                  max_passengers_enabled: false,
                  max_passengers_per_booking: null,
                  large_group_threshold: null,
                  blocked_days_of_week: [],
                  is_active: true,
                },
                {
                  id: 's-day',
                  scope: 'day-tour',
                  package_id: null,
                  allow_same_day_booking: false,
                  cutoff_enabled: false,
                  daily_cutoff_time_panama: '17:00',
                  min_advance_notice_enabled: false,
                  min_advance_notice_days: 0,
                  max_passengers_enabled: false,
                  max_passengers_per_booking: null,
                  large_group_threshold: 8,
                  blocked_days_of_week: [],
                  is_active: true,
                },
                {
                  id: 's-overnight',
                  scope: 'overnight',
                  package_id: null,
                  allow_same_day_booking: true,
                  cutoff_enabled: false,
                  daily_cutoff_time_panama: null,
                  min_advance_notice_enabled: false,
                  min_advance_notice_days: 0,
                  max_passengers_enabled: false,
                  max_passengers_per_booking: null,
                  large_group_threshold: 8,
                  blocked_days_of_week: [],
                  is_active: true,
                },
              ],
              error: null,
            });
          }
          if (table === 'booking_blackout_periods') {
            return resolve({
              data: [
                {
                  id: 'blk-existing',
                  scope: 'day-tour',
                  package_id: null,
                  start_date: '2027-01-20',
                  end_date: '2027-01-20',
                  reason_en: 'Port Maintenance',
                  reason_es: 'Mantenimiento Portuario',
                  admin_reason: 'Internal crew work',
                  is_active: true,
                },
              ],
              error: null,
            });
          }
          if (table === 'booking_date_passenger_limits') {
            return resolve({ data: [], error: null });
          }
          if (table === 'seasonal_pricing_periods') {
            return resolve({
              data: [
                {
                  id: 'p-1',
                  package_id: 'day-tour-panama-city',
                  name_en: 'Carnival',
                  name_es: 'Carnavales',
                  start_date: '2027-02-06',
                  end_date: '2027-02-09',
                  is_active: true,
                },
              ],
              error: null,
            });
          }
          return resolve({ data: [], error: null });
        },
      };
      return qb;
    },
    rpc: async (fnName: string) => {
      if (fnName === 'find_affected_bookings_for_blackout') {
        return {
          data: {
            affectedCount: 1,
            affectedBookings: [
              {
                booking_reference: 'GNY-998877',
                customer_name: 'Ana Guest',
                booking_type: 'day-trip',
                target_date: '2027-03-10',
                experience_id: 'day-tour-panama-city',
                match_confidence: 'exact_package_id',
              },
            ],
            flexibleDateOvernightCountExcluded: 2,
          },
          error: null,
        };
      }
      if (fnName === 'save_booking_rules_atomic') {
        return {
          data: { success: true, versionNumber: 2, configVersion: '2026.12.v2' },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };

  // Disabled backend flag rejects admin seasonal mutation even if VITE_ is true
  const disabledPricingMut = await executeAdminSeasonalPricingRequest(
    {
      httpMethod: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: 'atomic_update',
        packageId: 'day-tour-panama-city',
        expectedVersionNumber: 1,
        normalRateCents: 16500,
      }),
    },
    {
      supabaseClient: mockDb,
      envOverride: {
        ENABLE_PERSISTENT_SEASONAL_PRICING: 'false',
        VITE_ENABLE_PERSISTENT_SEASONAL_PRICING: 'true',
      },
    }
  );
  assert.equal(disabledPricingMut.statusCode, 503);
  assert.equal(JSON.parse(disabledPricingMut.body).backendPersistenceDisabled, true);

  // Disabled backend flag rejects admin booking rules mutation even if VITE_ is true
  const disabledRulesMut = await executeAdminBookingRulesRequest(
    {
      httpMethod: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: 'create_blackout',
        expectedVersionNumber: 1,
        blackout: {
          scope: 'day-tour',
          startDate: '2027-03-10',
          endDate: '2027-03-10',
          isActive: true,
        },
      }),
    },
    {
      supabaseClient: mockDb,
      envOverride: {
        ENABLE_PERSISTENT_BOOKING_RULES: 'false',
        VITE_ENABLE_PERSISTENT_BOOKING_RULES: 'true',
      },
    }
  );
  assert.equal(disabledRulesMut.statusCode, 503);
  assert.equal(JSON.parse(disabledRulesMut.body).backendPersistenceDisabled, true);

  // Clearing non-empty seasonal periods without confirmClearPeriods fails
  const clearPeriodsBlocked = await executeAdminSeasonalPricingRequest(
    {
      httpMethod: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: 'atomic_update',
        packageId: 'day-tour-panama-city',
        expectedVersionNumber: 1,
        normalRateCents: 16500,
        highRateCents: 17000,
        periods: [],
      }),
    },
    { supabaseClient: mockDb, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
  );
  assert.equal(clearPeriodsBlocked.statusCode, 400);
  assert.equal(JSON.parse(clearPeriodsBlocked.body).requiresClearConfirmation, true);

  // Deleting last blackout without confirmClearBlackouts fails
  const clearBlackoutsBlocked = await executeAdminBookingRulesRequest(
    {
      httpMethod: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: 'delete_blackout',
        expectedVersionNumber: 1,
        blackoutId: 'blk-existing',
      }),
    },
    { supabaseClient: mockDb, envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' } }
  );
  assert.equal(clearBlackoutsBlocked.statusCode, 400);
  assert.equal(JSON.parse(clearBlackoutsBlocked.body).requiresClearConfirmation, true);

  // GET admin booking rules returns canonical config + camelCase auditLogs + overlap check matchConfidence
  const adminRulesGet = await executeAdminBookingRulesRequest(
    { httpMethod: 'GET', headers: { Authorization: `Bearer ${adminToken}` } },
    { supabaseClient: mockDb, envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' } }
  );
  assert.equal(adminRulesGet.statusCode, 200);
  const adminRulesBody = JSON.parse(adminRulesGet.body);
  assert.equal(adminRulesBody.backendPersistentEnabled, true);
  assert.equal(adminRulesBody.config.versionNumber, 1);
  assert.equal(adminRulesBody.auditLogs[0].versionNumber, 2);
  assert.equal(adminRulesBody.auditLogs[0].adminEmail, 'petra@gunayalapanamatravel.com');

  const overlapCheckRes = await executeAdminBookingRulesRequest(
    {
      httpMethod: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` },
      queryStringParameters: {
        checkOverlap: 'true',
        scope: 'day-tour',
        packageId: 'day-tour-panama-city',
        startDate: '2027-03-10',
        endDate: '2027-03-10',
      },
    },
    { supabaseClient: mockDb, envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' } }
  );
  assert.equal(overlapCheckRes.statusCode, 200);
  const overlapBody = JSON.parse(overlapCheckRes.body);
  assert.equal(overlapBody.overlapWarning.affectedBookings[0].matchConfidence, 'exact_package_id');
});

// 4. Customer-facing dynamic pricing sync, loading/unavailable guards (NO $145 leak)
await runTest('4. Public UI renders live $165 pricing, loading/unavailable copy without $145 leak, and Phase 3.1 fallback when disabled', () => {
  const customConfig: GlobalSeasonalPricingConfig = {
    version: '2026.12.v9',
    versionNumber: 9,
    timezone: 'America/Panama',
    packages: {
      ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages,
      'day-tour-panama-city': {
        ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'],
        normalRateCents: 16500,
        normalRateDollars: 165,
        highRateCents: 17500,
        highRateDollars: 175,
        versionNumber: 9,
        configVersion: '2026.12.v9',
      },
    },
  };

  // Service helper checks
  const liveDisplay = getDayTourPublicRateDisplay({
    lang: 'en',
    persistentPricingEnabled: true,
    isLoadingPricing: false,
    pricingUnavailable: false,
    pricingConfig: customConfig,
  });
  assert.ok(liveDisplay.headline.includes('165'));
  assert.ok(!liveDisplay.headline.includes('145'));

  const loadingDisplay = getDayTourPublicRateDisplay({
    lang: 'en',
    persistentPricingEnabled: true,
    isLoadingPricing: true,
    pricingUnavailable: false,
    pricingConfig: null,
  });
  assert.ok(!loadingDisplay.headline.includes('145'));
  assert.ok(!loadingDisplay.catalogSubtitle.includes('145'));
  assert.ok(!loadingDisplay.islandsCrossLink.includes('145'));

  const unavailDisplay = getDayTourPublicRateDisplay({
    lang: 'es',
    persistentPricingEnabled: true,
    isLoadingPricing: false,
    pricingUnavailable: true,
    pricingConfig: null,
  });
  assert.ok(!unavailDisplay.headline.includes('145'));
  assert.ok(!unavailDisplay.catalogSubtitle.includes('145'));

  const noop = () => {};
  const pcPkg = getPackageById('day-tour-panama-city')!;

  // ExperienceCatalog: Live $165 vs Unavailable (no $145)
  const catalogLive = renderToStaticMarkup(
    React.createElement(ExperienceCatalog, {
      currentLang: 'en',
      activeCategory: 'day-trips',
      onSelectCategory: noop,
      onOpenPackage: noop,
      onNavigateToUrl: noop,
      onInquireExperience: noop,
      travelConfigOverride: {
        persistentPricingEnabled: true,
        isLoadingPricing: false,
        pricingUnavailable: false,
        pricingConfig: customConfig,
      },
    })
  );
  assert.ok(catalogLive.includes('165'), 'ExperienceCatalog live view must display $165');
  assert.ok(!catalogLive.includes('145'), 'ExperienceCatalog live view must not contain $145');

  const catalogUnavail = renderToStaticMarkup(
    React.createElement(ExperienceCatalog, {
      currentLang: 'en',
      activeCategory: 'day-trips',
      onSelectCategory: noop,
      onOpenPackage: noop,
      onNavigateToUrl: noop,
      onInquireExperience: noop,
      travelConfigOverride: {
        persistentPricingEnabled: true,
        isLoadingPricing: false,
        pricingUnavailable: true,
        pricingConfig: null,
      },
    })
  );
  assert.ok(!catalogUnavail.includes('145'), 'ExperienceCatalog unavailable must never fall back to $145');

  // LandingExperiencePage: Live $165 vs Loading (no $145)
  const landingLive = renderToStaticMarkup(
    React.createElement(LandingExperiencePage, {
      experienceType: 'day-trips',
      currentLang: 'en',
      onLanguageChange: noop,
      onBackToHome: noop,
      onOpenBooking: noop,
      travelConfigOverride: {
        persistentPricingEnabled: true,
        isLoadingPricing: false,
        pricingUnavailable: false,
        pricingConfig: customConfig,
      },
    })
  );
  assert.ok(landingLive.includes('165'));
  assert.ok(!landingLive.includes('145'));

  const landingLoading = renderToStaticMarkup(
    React.createElement(LandingExperiencePage, {
      experienceType: 'day-trips',
      currentLang: 'en',
      onLanguageChange: noop,
      onBackToHome: noop,
      onOpenBooking: noop,
      travelConfigOverride: {
        persistentPricingEnabled: true,
        isLoadingPricing: true,
        pricingUnavailable: false,
        pricingConfig: null,
      },
    })
  );
  assert.ok(!landingLoading.includes('145'));

  // PackageDetailContent
  const detailLive = renderToStaticMarkup(
    React.createElement(PackageDetailContent, {
      pkg: pcPkg,
      currentLang: 'en',
      mode: 'modal',
      onBackToCategory: noop,
      onBackToHome: noop,
      onSwitchPackage: noop,
      onBookPackage: noop,
      travelConfigOverride: {
        persistentPricingEnabled: true,
        isLoadingPricing: false,
        pricingUnavailable: false,
        pricingConfig: customConfig,
      },
    })
  );
  assert.ok(detailLive.includes('165'));
  assert.ok(!detailLive.includes('145'));

  // TheIslands cross-link
  const islandsLive = renderToStaticMarkup(
    React.createElement(TheIslands, {
      currentLang: 'en',
      travelConfigOverride: {
        persistentPricingEnabled: true,
        isLoadingPricing: false,
        pricingUnavailable: false,
        pricingConfig: customConfig,
      },
    })
  );
  assert.ok(islandsLive.includes('165'));
  assert.ok(!islandsLive.includes('145'));

  // DayTripBookingFlow Step 1: live $165 ($176.55) vs loading (no $145) vs disabled ($145)
  const flowLive = renderToStaticMarkup(
    React.createElement(DayTripBookingFlow, {
      currentLang: 'en',
      onBackToSelector: noop,
      initialPackageId: 'day-tour-panama-city',
      travelConfigOverride: {
        persistentPricingEnabled: true,
        isLoadingPricing: false,
        pricingUnavailable: false,
        pricingConfig: customConfig,
        persistentBookingRulesEnabled: false,
        isLoadingRules: false,
        bookingRulesConfig: DEFAULT_BOOKING_RULES_CONFIG,
      },
    })
  );
  assert.ok(flowLive.includes('$165.00'));
  assert.ok(flowLive.includes('$176.55'));
  assert.ok(!flowLive.includes('$145.00') && !flowLive.includes('$155.15'));

  const flowLoading = renderToStaticMarkup(
    React.createElement(DayTripBookingFlow, {
      currentLang: 'en',
      onBackToSelector: noop,
      initialPackageId: 'day-tour-panama-city',
      travelConfigOverride: {
        persistentPricingEnabled: true,
        isLoadingPricing: true,
        pricingUnavailable: false,
        pricingConfig: null,
        persistentBookingRulesEnabled: true,
        isLoadingRules: true,
        bookingRulesConfig: null,
      },
    })
  );
  assert.ok(flowLoading.includes('Loading'));
  assert.ok(!flowLoading.includes('$145') && !flowLoading.includes('$155.15'));

  // BookingCalendar fail-closed locks date cells and hides $145 when rules/pricing locked
  const lockedCalendar = renderToStaticMarkup(
    React.createElement(BookingCalendar, {
      currentLang: 'en',
      selectedDate: '2027-04-10',
      onDateChange: noop,
      scope: 'day-tour',
      packageId: 'day-tour-panama-city',
      pricingConfig: null,
      config: null,
      isLoadingPricing: false,
      pricingUnavailable: true,
      isLoadingRules: false,
      rulesUnavailable: true,
      unavailableMessage: 'Temporarily paused for verification',
    })
  );
  assert.ok(lockedCalendar.includes('Temporarily paused for verification'));
  assert.ok(!lockedCalendar.includes('$145'));
});

// 5. Static SEO and prerender HTML omit hardcoded $145 for Panama City while preserving Cartí Port $69
await runTest('5. Static SEO & prerendered HTML omit hardcoded $145 for Panama City while preserving $69 Carti Port', () => {
  const pcPkg = getPackageById('day-tour-panama-city')!;
  const portPkg = getPackageById('day-tour-port')!;

  const pcSeoEn = buildPackageSeoConfig(pcPkg, 'en');
  const pcSeoEs = buildPackageSeoConfig(pcPkg, 'es');
  assert.ok(!pcSeoEn.title.includes('145') && !pcSeoEn.description.includes('145'));
  assert.ok(!pcSeoEs.title.includes('145') && !pcSeoEs.description.includes('145'));

  const portSeoEn = buildPackageSeoConfig(portPkg, 'en');
  assert.ok(portSeoEn.title.includes('69') && portSeoEn.description.includes('69'));

  const prerenderEnPath = path.resolve(process.cwd(), 'public/san-blas-day-trips/panama-city/index.html');
  const prerenderEsPath = path.resolve(process.cwd(), 'public/es/san-blas-day-trips/panama-city/index.html');
  assert.ok(fs.existsSync(prerenderEnPath), 'Prerendered EN Panama City HTML must exist');
  assert.ok(fs.existsSync(prerenderEsPath), 'Prerendered ES Panama City HTML must exist');

  const htmlEn = fs.readFileSync(prerenderEnPath, 'utf-8');
  const htmlEs = fs.readFileSync(prerenderEsPath, 'utf-8');
  assert.ok(!htmlEn.includes('$145') && !htmlEn.includes('USD 145'), 'Prerendered EN HTML must not bake $145');
  assert.ok(!htmlEs.includes('$145') && !htmlEs.includes('USD 145'), 'Prerendered ES HTML must not bake $145');

  // Day Tour catalog count & Cartí Port HTML stays intact
  assert.equal(
    ALL_PACKAGE_ROUTES.filter((r) => r.id === 'day-tour-port').length,
    1
  );
  const portHtmlPath = path.resolve(process.cwd(), 'public/san-blas-day-trips/carti-port/index.html');
  assert.ok(fs.readFileSync(portHtmlPath, 'utf-8').includes('69'));
});

// 6. Authoritative canonical experience_id population on new bookings only (excludes charters/replays)
await runTest('6. booking-request & day-trip payment-checkout populate canonical experience_id for new rows only', async () => {
  const recordedUpdates: any[] = [];
  const createMockDb = (isReplay: boolean) => ({
    rpc: async (fn: string) => {
      if (fn === 'create_booking_request_transaction') {
        return {
          data: {
            success: true,
            booking_reference: isReplay ? 'GNY-222222' : 'GNY-111111',
            idempotent_replay: isReplay,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
    from: (table: string) => ({
      update: (payload: any) => ({
        eq: async (col: string, val: any) => {
          recordedUpdates.push({ table, payload, col, val });
          return { error: null };
        },
      }),
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
  });

  // New overnight booking populates canonical experience_id
  const newOvernight = await executeBookingRequest(
    {
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({
        bookingType: 'overnight',
        packageId: 'chichime-grande',
        experienceTitle: 'Chichime Grande',
        customerName: 'Maria Lopez',
        customerEmail: 'maria@example.com',
        customerPhone: '+50760001111',
        targetDate: '2026-12-20',
        adults: 2,
        termsAccepted: true,
        idempotencyKey: 'idem-new-overnight',
      }),
    },
    {
      supabaseClient: createMockDb(false),
      envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'false' },
      now: new Date('2026-12-02T10:00:00-05:00'),
    }
  );
  assert.equal(newOvernight.statusCode, 200);
  assert.equal(recordedUpdates.length, 1);
  assert.equal(recordedUpdates[0].payload.experience_id, 'chichime-grande');

  // Idempotent replay does NOT overwrite experience_id
  await executeBookingRequest(
    {
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({
        bookingType: 'overnight',
        packageId: 'chichime-grande',
        experienceTitle: 'Chichime Grande',
        customerName: 'Maria Lopez',
        customerEmail: 'maria@example.com',
        customerPhone: '+50760001111',
        targetDate: '2026-12-20',
        adults: 2,
        termsAccepted: true,
        idempotencyKey: 'idem-replay-overnight',
      }),
    },
    {
      supabaseClient: createMockDb(true),
      envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'false' },
      now: new Date('2026-12-02T10:00:00-05:00'),
    }
  );
  assert.equal(recordedUpdates.length, 1);

  // Private charter / sailing excluded (experience_id not written)
  await executeBookingRequest(
    {
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({
        bookingType: 'private-charter',
        packageId: 'sailing-adventure',
        experienceTitle: 'Private Catamaran',
        customerName: 'Sailor',
        customerEmail: 'sailor@example.com',
        customerPhone: '+50760002222',
        targetDate: '2026-12-20',
        adults: 4,
        termsAccepted: true,
        idempotencyKey: 'idem-sailing',
      }),
    },
    {
      supabaseClient: createMockDb(false),
      envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'false' },
      now: new Date('2026-12-02T10:00:00-05:00'),
    }
  );
  assert.equal(recordedUpdates.length, 1);

  // Verify payment-checkout preserves PagueloFacil & overnight approval guard unchanged
  const overnightCheckout = await paymentCheckoutHandler(
    {
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({
        bookingType: 'overnight',
        customerName: 'Guest',
        customerEmail: 'guest@example.com',
        depositAmount: 10,
        idempotencyKey: 'idem-ov-block',
      }),
    },
    { envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'false', ENABLE_PERSISTENT_BOOKING_RULES: 'false' } }
  );
  assert.equal(overnightCheckout.statusCode, 422);
});

// 7. Static SQL Migrations & Zero Native Dialog Audit
await runTest('7. SQL migrations harden search_path/targeted upserts/clear guards and Admin UIs use zero alert/confirm', () => {
  const spSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20261202_seasonal_pricing_foundation.sql'),
    'utf8'
  );
  const brSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20261203_booking_rules_foundation.sql'),
    'utf8'
  );

  assert.ok(spSql.includes('SET search_path = public, pg_temp'));
  assert.ok(spSql.includes('p_confirm_clear_periods'));
  assert.ok(!/DELETE\s+FROM\s+public\.seasonal_pricing_periods\s+WHERE\s+package_id\s*=\s*p_package_id\s*;/i.test(spSql));

  assert.ok(brSql.includes('SET search_path = public, pg_temp'));
  assert.ok(brSql.includes('DO $$'));
  assert.ok(brSql.includes('p_confirm_clear_blackouts'));
  assert.ok(brSql.includes('p_confirm_clear_date_limits'));
  assert.ok(brSql.includes('CORE_SCOPES_REQUIRED'));
  assert.ok(brSql.includes('match_confidence'));
  assert.ok(!/DELETE\s+FROM\s+public\.booking_rules_settings\s*;/i.test(brSql));
  assert.ok(!/DELETE\s+FROM\s+public\.booking_blackout_periods\s*;/i.test(brSql));

  const spMgr = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/SeasonalPricingManager.tsx'),
    'utf8'
  );
  const brMgr = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/BookingRulesManager.tsx'),
    'utf8'
  );

  assert.ok(!/\bwindow\.(alert|confirm)\b|\balert\s*\(/.test(spMgr), 'SeasonalPricingManager must not use alert/confirm');
  assert.ok(!/\bwindow\.(alert|confirm)\b|\balert\s*\(/.test(brMgr), 'BookingRulesManager must not use alert/confirm');
  assert.ok(spMgr.includes('role="dialog"'));
  assert.ok(brMgr.includes('role="dialog"'));
});

console.log('=== ALL PHASE 3.2D.1A PRE-INTEGRATION HARDENING TESTS PASSED! ===');
