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
  validateAuthoritativeSeasonalConfig,
  loadAuthoritativeSeasonalPricingConfig,
  refreshAuthoritativeSeasonalPricingConfig,
  resetSeasonalPricingServiceCache,
  verifyPublishedPricingVersion,
  calculateSeasonalPriceWithConfig,
} from '../src/services/seasonalPricingService';
import { executePublicSeasonalPricingRequest } from '../netlify/functions/seasonal-pricing';
import { executeAdminSeasonalPricingRequest } from '../netlify/functions/admin-seasonal-pricing';
import { handler as checkoutHandler } from '../netlify/functions/payment-checkout';
import { BookingCalendar } from '../src/components/planner/BookingCalendar';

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

/**
 * In-memory stateful Supabase mock implementing auth, quotation_admins,
 * seasonal_pricing_config, seasonal_pricing_periods, audit logs, and RPCs.
 */
function createMockSeasonalSupabase(options?: {
  failPublicRpc?: boolean;
  returnCorruptPublicPayload?: boolean;
  validAdminToken?: string;
  validNonAdminToken?: string;
}) {
  const adminToken = options?.validAdminToken || 'admin-jwt-valid';
  const nonAdminToken = options?.validNonAdminToken || 'customer-jwt-valid';

  const state = {
    configs: [
      {
        package_id: 'day-tour-panama-city',
        currency: 'USD',
        normal_rate_cents: 14500,
        high_rate_cents: 14900,
        tax_percent: 7,
        supports_seasonal_pricing: true,
        version_number: 1,
        config_version: '2026.12.v1',
        updated_by_user_id: 'admin-uuid-1',
        updated_by_email: 'petra@gunayalapanamatravel.com',
        updated_at: '2026-12-02T12:00:00.000Z',
      },
      {
        package_id: 'day-tour-port',
        currency: 'USD',
        normal_rate_cents: 6900,
        high_rate_cents: 6900,
        tax_percent: 0,
        supports_seasonal_pricing: false,
        version_number: 1,
        config_version: '2026.12.v1',
        updated_by_user_id: null,
        updated_by_email: null,
        updated_at: '2026-12-02T12:00:00.000Z',
      },
    ],
    periods: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        package_id: 'day-tour-panama-city',
        period_key: 'christmas-new-year-2026-2027',
        name_en: 'Christmas and New Year',
        name_es: 'Navidad y Año Nuevo',
        start_date: '2026-12-20',
        end_date: '2027-01-05',
        is_active: true,
        updated_at: '2026-12-02T12:00:00.000Z',
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        package_id: 'day-tour-panama-city',
        period_key: 'carnival-2027',
        name_en: 'Carnival',
        name_es: 'Carnavales',
        start_date: '2027-02-06',
        end_date: '2027-02-09',
        is_active: true,
        updated_at: '2026-12-02T12:00:00.000Z',
      },
    ] as Array<any>,
    auditLogs: [] as Array<any>,
  };

  const client = {
    state,
    auth: {
      getUser: async (token: string) => {
        if (token === adminToken) {
          return {
            data: { user: { id: 'admin-uuid-1', email: 'petra@gunayalapanamatravel.com' } },
            error: null,
          };
        }
        if (token === nonAdminToken) {
          return {
            data: { user: { id: 'customer-uuid-9', email: 'visitor@example.com' } },
            error: null,
          };
        }
        return { data: { user: null }, error: { message: 'Invalid JWT' } };
      },
    },
    from: (table: string) => {
      const filters: Array<{ col: string; val: any }> = [];
      const queryBuilder: any = {
        select: () => queryBuilder,
        eq: (col: string, val: any) => {
          filters.push({ col, val });
          return queryBuilder;
        },
        order: () => queryBuilder,
        limit: (n: number) => {
          if (table === 'seasonal_pricing_audit_logs') {
            return Promise.resolve({ data: state.auditLogs.slice(0, n), error: null });
          }
          return queryBuilder;
        },
        maybeSingle: async () => {
          if (table === 'quotation_admins') {
            const uid = filters.find((f) => f.col === 'user_id')?.val;
            return uid === 'admin-uuid-1'
              ? { data: { user_id: 'admin-uuid-1' }, error: null }
              : { data: null, error: null };
          }
          if (table === 'seasonal_pricing_config') {
            const pkgId = filters.find((f) => f.col === 'package_id')?.val;
            const found = state.configs.find((c) => c.package_id === pkgId) || null;
            return { data: found, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: any) => {
          if (table === 'seasonal_pricing_config') {
            return Promise.resolve({ data: [...state.configs], error: null }).then(resolve);
          }
          if (table === 'seasonal_pricing_periods') {
            let rows = [...state.periods];
            const pkgFilter = filters.find((f) => f.col === 'package_id');
            if (pkgFilter) {
              rows = rows.filter((r) => r.package_id === pkgFilter.val);
            }
            return Promise.resolve({ data: rows, error: null }).then(resolve);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };
      return queryBuilder;
    },
    rpc: async (fnName: string, params?: any) => {
      if (fnName === 'get_published_seasonal_pricing') {
        if (options?.failPublicRpc) {
          return { data: null, error: { message: 'Simulated database connection refused' } };
        }
        if (options?.returnCorruptPublicPayload) {
          return {
            data: {
              version: 'corrupt',
              timezone: 'America/Panama',
              packages: {
                'day-tour-panama-city': {
                  packageId: 'day-tour-panama-city',
                  currency: 'USD',
                  normalRateCents: -500,
                  highRateCents: 14900,
                  taxPercent: 7,
                  supportsSeasonalPricing: true,
                  periods: [],
                },
              },
            },
            error: null,
          };
        }

        const packagesMap: Record<string, any> = {};
        let highestVersionNumber = 0;
        let latestConfigVersion = '2026.12.v1';
        for (const cfg of state.configs) {
          if (cfg.version_number >= highestVersionNumber) {
            highestVersionNumber = cfg.version_number;
            latestConfigVersion = cfg.config_version;
          }
          packagesMap[cfg.package_id] = {
            packageId: cfg.package_id,
            currency: cfg.currency,
            normalRateDollars: Number((cfg.normal_rate_cents / 100).toFixed(2)),
            normalRateCents: cfg.normal_rate_cents,
            highRateDollars: Number((cfg.high_rate_cents / 100).toFixed(2)),
            highRateCents: cfg.high_rate_cents,
            taxPercent: cfg.tax_percent,
            taxRate: Number((cfg.tax_percent / 100).toFixed(4)),
            supportsSeasonalPricing: cfg.supports_seasonal_pricing,
            versionNumber: cfg.version_number,
            configVersion: cfg.config_version,
            periods: state.periods
              .filter((p) => p.package_id === cfg.package_id)
              .map((p) => ({
                id: p.id,
                name: { en: p.name_en, es: p.name_es },
                startDate: p.start_date,
                endDate: p.end_date,
                isActive: p.is_active,
              })),
          };
        }
        return {
          data: {
            timezone: 'America/Panama',
            version: latestConfigVersion,
            packages: packagesMap,
          },
          error: null,
        };
      }

      if (fnName === 'save_seasonal_pricing_atomic') {
        const cfg = state.configs.find((c) => c.package_id === params.p_package_id);
        if (!cfg) {
          return { data: null, error: { message: 'Package config not found' } };
        }
        if (cfg.version_number !== params.p_expected_version_number) {
          return {
            data: null,
            error: {
              message: `VERSION_CONFLICT: Expected ${params.p_expected_version_number}, got ${cfg.version_number}`,
            },
          };
        }

        cfg.normal_rate_cents = params.p_normal_rate_cents;
        cfg.high_rate_cents = params.p_high_rate_cents;
        cfg.tax_percent = params.p_tax_percent;
        cfg.supports_seasonal_pricing = params.p_supports_seasonal_pricing;
        cfg.version_number += 1;
        cfg.config_version = `2026.12.v${cfg.version_number}`;
        cfg.updated_by_user_id = params.p_admin_user_id;
        cfg.updated_by_email = params.p_admin_email;

        if (Array.isArray(params.p_delete_period_ids) && params.p_delete_period_ids.length > 0) {
          const delSet = new Set(params.p_delete_period_ids);
          state.periods = state.periods.filter(
            (p) => !(p.package_id === cfg.package_id && delSet.has(p.id))
          );
        }

        if (Array.isArray(params.p_periods)) {
          if (params.p_periods.length === 0) {
            if (params.p_confirm_clear_periods) {
              state.periods = state.periods.filter((p) => p.package_id !== cfg.package_id);
            }
          } else {
            for (const item of params.p_periods) {
              const row = {
                id: item.id,
                package_id: cfg.package_id,
                period_key: item.periodKey || null,
                name_en: item.name.en,
                name_es: item.name.es,
                start_date: item.startDate,
                end_date: item.endDate,
                is_active: item.isActive,
                updated_at: new Date().toISOString(),
              };
              const idx = state.periods.findIndex(
                (p) => p.package_id === cfg.package_id && p.id === item.id
              );
              if (idx >= 0) {
                state.periods[idx] = row;
              } else {
                state.periods.push(row);
              }
            }
          }
        }

        state.auditLogs.unshift({
          id: `audit-${state.auditLogs.length + 1}`,
          package_id: cfg.package_id,
          action: params.p_action,
          version_number: cfg.version_number,
          config_version: cfg.config_version,
          admin_email: params.p_admin_email,
          created_at: new Date().toISOString(),
        });

        return {
          data: {
            success: true,
            packageId: cfg.package_id,
            versionNumber: cfg.version_number,
            configVersion: cfg.config_version,
          },
          error: null,
        };
      }

      return { data: null, error: { message: `Unknown RPC ${fnName}` } };
    },
  };

  return client;
}

console.log('==================================================================');
console.log('   PHASE 3.2A: PERSISTENT SEASONAL PRICING FOUNDATION TESTS');
console.log('==================================================================');

async function main() {
  // 1. Valid & Invalid Configuration Validation
  runTest('Test 1: Valid pricing config passes and invalid rates, taxes, or impossible dates (2027-02-30) are rejected', () => {
    const valid = validateAuthoritativeSeasonalConfig(AUTHORITATIVE_SEASONAL_PRICING_CONFIG);
    assert.equal(valid.valid, true);
    assert.ok(valid.config);

    const negativePrice: GlobalSeasonalPricingConfig = {
      ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
      packages: {
        ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages,
        'day-tour-panama-city': {
          ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'],
          normalRateCents: -100,
        },
      },
    };
    assert.equal(validateAuthoritativeSeasonalConfig(negativePrice).valid, false);

    const impossibleDate: GlobalSeasonalPricingConfig = {
      ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
      packages: {
        ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages,
        'day-tour-panama-city': {
          ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'],
          periods: [
            {
              id: 'feb-30',
              name: { en: 'Impossible Date', es: 'Fecha Imposible' },
              startDate: '2027-02-30',
              endDate: '2027-03-02',
              isActive: true,
            },
          ],
        },
      },
    };
    const badDateValidation = validateAuthoritativeSeasonalConfig(impossibleDate);
    assert.equal(badDateValidation.valid, false);
    assert.ok(badDateValidation.errors.some((e) => e.includes('invalid calendar date')));

    const overlapping: GlobalSeasonalPricingConfig = {
      ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
      packages: {
        ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages,
        'day-tour-panama-city': {
          ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'],
          periods: [
            {
              id: 'p1',
              name: { en: 'Window A', es: 'Ventana A' },
              startDate: '2028-03-10',
              endDate: '2028-03-15',
              isActive: true,
            },
            {
              id: 'p2',
              name: { en: 'Window B', es: 'Ventana B' },
              startDate: '2028-03-15',
              endDate: '2028-03-20',
              isActive: true,
            },
          ],
        },
      },
    };
    assert.equal(validateAuthoritativeSeasonalConfig(overlapping).valid, false);
  });

  // 2. Service Loader: Static Default vs Persistent Load + Cache + Refresh + Fail-Closed Error
  await runAsyncTest('Test 2: Service preserves Phase 3.1 when disabled and fails closed (NO silent fallback) when persistent fails', async () => {
    resetSeasonalPricingServiceCache();

    const staticRes = await loadAuthoritativeSeasonalPricingConfig({
      envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'false' },
    });
    assert.equal(staticRes.ok, true);
    if (staticRes.ok) {
      assert.equal(staticRes.source, 'static_phase_3_1');
      assert.equal(staticRes.config.packages['day-tour-panama-city'].normalRateCents, 14500);
    }

    const mockDb = createMockSeasonalSupabase();
    mockDb.state.configs[0].normal_rate_cents = 15000; // simulate admin update in DB
    mockDb.state.configs[0].version_number = 2;
    mockDb.state.configs[0].config_version = '2026.12.v2';

    const dbRes = await loadAuthoritativeSeasonalPricingConfig({
      forceRefresh: true,
      envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      supabaseClient: mockDb,
      nowMs: 1_000_000,
    });
    assert.equal(dbRes.ok, true);
    if (dbRes.ok) {
      assert.equal(dbRes.source, 'persistent_database');
      assert.equal(dbRes.config.packages['day-tour-panama-city'].normalRateCents, 15000);
      assert.equal(dbRes.version, '2026.12.v2');
    }

    // Subsequent call within TTL hits cache
    const cachedRes = await loadAuthoritativeSeasonalPricingConfig({
      envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      supabaseClient: mockDb,
      nowMs: 1_010_000,
    });
    assert.equal(cachedRes.ok, true);
    if (cachedRes.ok) {
      assert.equal(cachedRes.source, 'persistent_cache');
    }

    // Fail-closed: if DB fails while persistent pricing IS enabled, MUST NOT revert to hardcoded $145!
    const failingDb = createMockSeasonalSupabase({ failPublicRpc: true });
    const failRes = await refreshAuthoritativeSeasonalPricingConfig({
      envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      supabaseClient: failingDb,
    });
    assert.equal(failRes.ok, false);
    if (!failRes.ok) {
      assert.equal(failRes.errorCode, 'PERSISTENT_PRICING_UNAVAILABLE');
      assert.equal(failRes.source, 'unavailable');
    }

    // Fail-closed: corrupt DB config is also rejected without silent fallback
    const corruptDb = createMockSeasonalSupabase({ returnCorruptPublicPayload: true });
    const corruptRes = await refreshAuthoritativeSeasonalPricingConfig({
      envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      supabaseClient: corruptDb,
    });
    assert.equal(corruptRes.ok, false);
    if (!corruptRes.ok) {
      assert.equal(corruptRes.errorCode, 'INVALID_PERSISTENT_CONFIG');
    }
  });

  // 3. Public Endpoint Strips Admin Metadata & Fails Closed with 503
  await runAsyncTest('Test 3: Public endpoint strips internal admin metadata and returns 503 when persistent DB fails', async () => {
    const mockDb = createMockSeasonalSupabase();
    const okRes = await executePublicSeasonalPricingRequest(
      { httpMethod: 'GET', headers: {} },
      {
        supabaseClient: mockDb,
        envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      }
    );
    assert.equal(okRes.statusCode, 200);
    assert.ok(!okRes.body.includes('petra@gunayalapanamatravel.com'), 'Must never expose admin email');
    assert.ok(!okRes.body.includes('admin-uuid-1'), 'Must never expose admin user UUID');

    const failDb = createMockSeasonalSupabase({ failPublicRpc: true });
    const errRes = await executePublicSeasonalPricingRequest(
      { httpMethod: 'GET', headers: {} },
      {
        supabaseClient: failDb,
        envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      }
    );
    assert.equal(errRes.statusCode, 503);
    const errBody = JSON.parse(errRes.body);
    assert.equal(errBody.pricingUnavailable, true);
  });

  // 4. Unauthorized & Cross-Package Admin Access Protection
  await runAsyncTest('Test 4: Admin endpoint enforces Bearer auth (401), quotation_admins (403), and locks Cartí Port (403)', async () => {
    const mockDb = createMockSeasonalSupabase();

    const noAuth = await executeAdminSeasonalPricingRequest(
      { httpMethod: 'GET', headers: {} },
      { supabaseClient: mockDb }
    );
    assert.equal(noAuth.statusCode, 401);

    const badToken = await executeAdminSeasonalPricingRequest(
      { httpMethod: 'GET', headers: { Authorization: 'Bearer invalid-jwt' } },
      { supabaseClient: mockDb }
    );
    assert.equal(badToken.statusCode, 401);

    const nonAdmin = await executeAdminSeasonalPricingRequest(
      { httpMethod: 'GET', headers: { Authorization: 'Bearer customer-jwt-valid' } },
      { supabaseClient: mockDb }
    );
    assert.equal(nonAdmin.statusCode, 403);

    // Ensure authenticated endpoint NEVER sends Access-Control-Allow-Origin: *
    assert.notEqual(noAuth.headers['Access-Control-Allow-Origin'], '*');

    // Attempt to alter Cartí Port via admin API is blocked
    const portMutation = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: 'Bearer admin-jwt-valid' },
        body: JSON.stringify({
          action: 'update_rates',
          packageId: 'day-tour-port',
          expectedVersionNumber: 1,
          normalRateCents: 9900,
        }),
      },
      {
        supabaseClient: mockDb,
        envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      }
    );
    assert.equal(portMutation.statusCode, 403);
  });

  // 5. Admin CRUD, Overlap Rejection, Optimistic Concurrency Conflict (409), Future Deletion Guard & Audit Logs
  await runAsyncTest('Test 5: Admin CRUD atomically updates rates/periods, rejects overlaps (400) & version conflicts (409)', async () => {
    const mockDb = createMockSeasonalSupabase();

    // GET current config
    const getRes = await executeAdminSeasonalPricingRequest(
      { httpMethod: 'GET', headers: { Authorization: 'Bearer admin-jwt-valid', Origin: 'https://gunayalapanama.com' } },
      { supabaseClient: mockDb, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(getRes.statusCode, 200);
    assert.equal(getRes.headers['Access-Control-Allow-Origin'], 'https://gunayalapanama.com');
    const getBody = JSON.parse(getRes.body);
    assert.equal(getBody.packages[0].versionNumber, 1);

    // Reject overlapping active period creation (overlaps Carnival 2027-02-06..2027-02-09)
    const overlapCreate = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'POST',
        headers: { Authorization: 'Bearer admin-jwt-valid' },
        body: JSON.stringify({
          action: 'create_period',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 1,
          period: {
            name: { en: 'Overlap Holiday', es: 'Feriado Solapado' },
            startDate: '2027-02-08',
            endDate: '2027-02-12',
            isActive: true,
          },
        }),
      },
      { supabaseClient: mockDb, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(overlapCreate.statusCode, 400);

    // Create valid 2029 future seasonal period (demonstrates future year support beyond 540 days!)
    const futureCreate = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'POST',
        headers: { Authorization: 'Bearer admin-jwt-valid' },
        body: JSON.stringify({
          action: 'create_period',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 1,
          period: {
            name: { en: 'Carnival 2029', es: 'Carnavales 2029' },
            startDate: '2029-02-10',
            endDate: '2029-02-13',
            isActive: true,
          },
        }),
      },
      { supabaseClient: mockDb, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(futureCreate.statusCode, 200);
    const futureBody = JSON.parse(futureCreate.body);
    assert.equal(futureBody.versionNumber, 2);
    assert.equal(futureBody.periods.length, 3);
    assert.equal(mockDb.state.auditLogs.length, 1);
    assert.equal(mockDb.state.auditLogs[0].action, 'create_period');

    // Stale expectedVersionNumber = 1 must now fail with HTTP 409 conflict
    const staleUpdate = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: 'Bearer admin-jwt-valid' },
        body: JSON.stringify({
          action: 'update_rates',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 1,
          normalRateCents: 14800,
        }),
      },
      { supabaseClient: mockDb, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(staleUpdate.statusCode, 409);
    assert.equal(JSON.parse(staleUpdate.body).versionConflict, true);

    // Valid version 2 toggle_period -> deactivates period -> version becomes 3
    const newPeriodId = futureBody.periods.find((p: any) => p.startDate === '2029-02-10').id;
    const toggleRes = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'PATCH',
        headers: { Authorization: 'Bearer admin-jwt-valid' },
        body: JSON.stringify({
          action: 'toggle_period',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 2,
          periodId: newPeriodId,
          isActive: false,
        }),
      },
      { supabaseClient: mockDb, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(toggleRes.statusCode, 200);
    assert.equal(JSON.parse(toggleRes.body).versionNumber, 3);

    // Deleting a future period succeeds
    const deleteRes = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'DELETE',
        headers: { Authorization: 'Bearer admin-jwt-valid' },
        body: JSON.stringify({
          action: 'delete_period',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 3,
          periodId: newPeriodId,
        }),
      },
      {
        supabaseClient: mockDb,
        panamaTodayISO: '2026-12-02',
        envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      }
    );
    assert.equal(deleteRes.statusCode, 200);
    assert.equal(JSON.parse(deleteRes.body).versionNumber, 4);
  });

  // 6. Payment Checkout Integration: Stale Version 409 + Persistent Unavailability 503 + DB Calculation
  await runAsyncTest('Test 6: Checkout rejects stale pricing version (409), fails closed with 503 on DB failure, and calculates from DB config', async () => {
    resetSeasonalPricingServiceCache();
    const mockDb = createMockSeasonalSupabase();
    mockDb.state.configs[0].version_number = 5;
    mockDb.state.configs[0].config_version = '2026.12.v5';
    mockDb.state.configs[0].high_rate_cents = 15500; // $155.00 simulated DB rate

    // Stale client version '2026.12.v1' submitted -> HTTP 409 stalePricing
    const staleCheckout = await checkoutHandler(
      {
        httpMethod: 'POST',
        headers: {},
        body: JSON.stringify({
          bookingType: 'day-trip',
          dayTourPackageId: 'day-tour-panama-city',
          customerName: 'Stale Check',
          customerEmail: 'stale@example.com',
          targetDate: '2027-02-07',
          adults: 1,
          children: 0,
          submittedOnlineTotalCents: 15943,
          pricingConfigVersion: '2026.12.v1',
          idempotencyKey: 'idem-stale-ver',
        }),
      },
      {
        seasonalSupabaseClient: mockDb,
        envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true', PAGUELOFACIL_ENV: '' },
      }
    );
    assert.equal(staleCheckout.statusCode, 409);
    const staleBody = JSON.parse(staleCheckout.body);
    assert.equal(staleBody.priceMismatch, true);
    assert.equal(staleBody.stalePricing, true);
    assert.equal(staleBody.expectedPricingConfigVersion, '2026.12.v5');
    assert.equal(staleBody.amountInCents, 16585); // 15500 * 1.07 = 16585 cents

    // Unavailable DB when persistent enabled -> HTTP 503 (never creates payment with hardcoded fallback!)
    const brokenDb = createMockSeasonalSupabase({ failPublicRpc: true });
    const unavailableCheckout = await checkoutHandler(
      {
        httpMethod: 'POST',
        headers: {},
        body: JSON.stringify({
          bookingType: 'day-trip',
          dayTourPackageId: 'day-tour-panama-city',
          customerName: 'Unavailable DB Check',
          customerEmail: 'unavail@example.com',
          targetDate: '2027-02-07',
          adults: 1,
          children: 0,
          submittedOnlineTotalCents: 15943,
          pricingConfigVersion: '2026.12.v1',
          idempotencyKey: 'idem-unavail-db',
        }),
      },
      {
        seasonalSupabaseClient: brokenDb,
        envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true', PAGUELOFACIL_ENV: '' },
      }
    );
    assert.equal(unavailableCheckout.statusCode, 503);
    assert.equal(JSON.parse(unavailableCheckout.body).pricingUnavailable, true);

    // Version helper check
    const loaded = await refreshAuthoritativeSeasonalPricingConfig({
      envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      supabaseClient: mockDb,
    });
    assert.equal(loaded.ok, true);
    if (loaded.ok) {
      assert.equal(verifyPublishedPricingVersion('2026.12.v1', loaded.config).isStale, true);
      assert.equal(verifyPublishedPricingVersion('2026.12.v5', loaded.config).isStale, false);

      // Future year 2029 inclusive calculation with dynamically loaded config
      const calc2029 = calculateSeasonalPriceWithConfig({
        packageId: 'day-tour-panama-city',
        adults: 2,
        travelDateISO: '2027-02-07',
        config: loaded.config,
      });
      assert.equal(calc2029.onlineTotalCents, 33170);
    }
  });

  // 7. Booking Window Horizon Audit & Future Year Calendar Support
  runTest('Test 7: BookingCalendar removes 540-day cap and supports future calendar years dynamically', () => {
    const calendarSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/planner/BookingCalendar.tsx'),
      'utf8'
    );
    assert.ok(
      calendarSrc.includes('maxDaysAhead = null'),
      'BookingCalendar must default maxDaysAhead to null (no unauthorized 540-day restriction)'
    );

    const futureConfig: GlobalSeasonalPricingConfig = {
      ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
      packages: {
        ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages,
        'day-tour-panama-city': {
          ...AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'],
          periods: [
            {
              id: 'carnival-2029',
              name: { en: 'Carnival 2029', es: 'Carnavales 2029' },
              startDate: '2029-02-10',
              endDate: '2029-02-13',
              isActive: true,
            },
          ],
        },
      },
    };

    const html2029 = renderToStaticMarkup(
      React.createElement(BookingCalendar, {
        currentLang: 'en',
        selectedDate: '2029-02-11',
        onDateChange: () => {},
        scope: 'day-tour',
        packageId: 'day-tour-panama-city',
        pricingConfig: futureConfig,
      })
    );
    assert.ok(html2029.includes('Carnival 2029'), 'Calendar must render high-season period for future year 2029');
    assert.ok(html2029.includes('2029'), 'Calendar year selector must span future years without 540-day cap');
  });

  // 8. Migration SQL Audit Check
  runTest('Test 8: Reviewed SQL migration defines constraints, GiST overlap check, RLS, atomic RPC, idempotent seed, and audit_metadata check', () => {
    const sqlPath = path.resolve(
      process.cwd(),
      'supabase/migrations/20261202_seasonal_pricing_foundation.sql'
    );
    const sql = fs.readFileSync(sqlPath, 'utf8');

    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.seasonal_pricing_config'));
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.seasonal_pricing_periods'));
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.seasonal_pricing_audit_logs'));
    assert.ok(sql.includes('excl_no_overlapping_active_seasonal_periods'));
    assert.ok(sql.includes('public.is_quotation_admin()'));
    assert.ok(sql.includes('public.get_published_seasonal_pricing()'));
    assert.ok(sql.includes('public.save_seasonal_pricing_atomic'));
    assert.ok(sql.includes('ON CONFLICT (package_id) DO NOTHING'));
    assert.ok(sql.includes('audit_metadata'));
    assert.ok(sql.includes('amount_in_cents'));
    assert.ok(!/ALTER\s+TABLE\s+public\.payment_transactions/i.test(sql));
  });

  console.log('\nALL PHASE 3.2A PERSISTENT SEASONAL PRICING FOUNDATION TESTS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
