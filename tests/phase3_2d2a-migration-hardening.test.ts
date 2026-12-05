import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { executeAdminSeasonalPricingRequest } from '../netlify/functions/admin-seasonal-pricing';
import { executeAdminBookingRulesRequest } from '../netlify/functions/admin-booking-rules';
import { saveAdminSeasonalPricingConfig } from '../src/utils/seasonalPricingAdmin';
import {
  DEFAULT_BOOKING_RULES_CONFIG,
} from '../src/utils/bookingRules';
import {
  createBookingRulesDraft,
  validateBookingRulesDraft,
} from '../src/utils/bookingRulesAdmin';
import { BookingRulesManager } from '../src/components/admin/BookingRulesManager';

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

function createHardenedPricingMockDb() {
  const adminToken = 'admin-jwt-petra';
  const periodA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const periodB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const periodC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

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
        updated_by_user_id: null,
        updated_by_email: null,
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
        id: periodA,
        package_id: 'day-tour-panama-city',
        period_key: 'future-a',
        name_en: 'Future Season A',
        name_es: 'Temporada A',
        start_date: '2028-06-01',
        end_date: '2028-06-05',
        is_active: true,
        updated_at: '2026-12-02T12:00:00.000Z',
      },
      {
        id: periodB,
        package_id: 'day-tour-panama-city',
        period_key: 'future-b',
        name_en: 'Future Season B',
        name_es: 'Temporada B',
        start_date: '2028-09-10',
        end_date: '2028-09-14',
        is_active: true,
        updated_at: '2026-12-02T12:00:00.000Z',
      },
      {
        id: periodC,
        package_id: 'day-tour-panama-city',
        period_key: 'active-current',
        name_en: 'Current Active Season',
        name_es: 'Temporada Activa Actual',
        start_date: '2026-12-01',
        end_date: '2026-12-20',
        is_active: true,
        updated_at: '2026-12-02T12:00:00.000Z',
      },
    ],
    rpcCalls: [] as Array<{ fn: string; params: any }>,
    auditLogs: [] as Array<any>,
    simulateOwnershipErrorOnRpc: false,
  };

  const client = {
    state,
    auth: {
      getUser: async (token: string) =>
        token === adminToken
          ? { data: { user: { id: 'admin-uuid-1', email: 'petra@gunayalapanamatravel.com' } }, error: null }
          : { data: { user: null }, error: { message: 'Invalid JWT' } },
    },
    from: (table: string) => {
      const filters: Array<{ col: string; val: any }> = [];
      const qb: any = {
        select: () => qb,
        eq: (col: string, val: any) => {
          filters.push({ col, val });
          return qb;
        },
        order: () => qb,
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => {
          if (table === 'quotation_admins') {
            const uid = filters.find((f) => f.col === 'user_id')?.val;
            return { data: uid === 'admin-uuid-1' ? { user_id: uid } : null, error: null };
          }
          if (table === 'seasonal_pricing_config') {
            const pkg = filters.find((f) => f.col === 'package_id')?.val;
            return { data: state.configs.find((c) => c.package_id === pkg) || null, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: any) => {
          if (table === 'seasonal_pricing_config') {
            return Promise.resolve({ data: [...state.configs], error: null }).then(resolve);
          }
          if (table === 'seasonal_pricing_periods') {
            const pkg = filters.find((f) => f.col === 'package_id')?.val;
            const rows = pkg ? state.periods.filter((p) => p.package_id === pkg) : [...state.periods];
            return Promise.resolve({ data: rows, error: null }).then(resolve);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };
      return qb;
    },
    rpc: async (fnName: string, params: any) => {
      state.rpcCalls.push({ fn: fnName, params });
      if (fnName !== 'save_seasonal_pricing_atomic') {
        return { data: null, error: { message: `Unknown RPC ${fnName}` } };
      }
      if (state.simulateOwnershipErrorOnRpc) {
        return {
          data: null,
          error: { message: 'PERIOD_OWNERSHIP_VIOLATION: Period belongs to another package' },
        };
      }
      const cfg = state.configs.find((c) => c.package_id === params.p_package_id);
      if (!cfg) return { data: null, error: { message: 'Not found' } };
      if (cfg.version_number !== params.p_expected_version_number) {
        return { data: null, error: { message: 'VERSION_CONFLICT' } };
      }
      cfg.normal_rate_cents = params.p_normal_rate_cents;
      cfg.high_rate_cents = params.p_high_rate_cents;
      cfg.version_number += 1;
      cfg.config_version = `2026.12.v${cfg.version_number}`;

      if (Array.isArray(params.p_delete_period_ids) && params.p_delete_period_ids.length > 0) {
        const delSet = new Set(params.p_delete_period_ids);
        state.periods = state.periods.filter(
          (p) => !(p.package_id === cfg.package_id && delSet.has(p.id))
        );
      }
      if (Array.isArray(params.p_periods)) {
        if (params.p_periods.length === 0 && params.p_confirm_clear_periods) {
          state.periods = state.periods.filter((p) => p.package_id !== cfg.package_id);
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
            const idx = state.periods.findIndex((p) => p.id === item.id);
            if (idx >= 0) state.periods[idx] = row;
            else state.periods.push(row);
          }
        }
      }
      return {
        data: {
          success: true,
          packageId: cfg.package_id,
          versionNumber: cfg.version_number,
          configVersion: cfg.config_version,
        },
        error: null,
      };
    },
  };

  return { client, adminToken, periodA, periodB, periodC };
}

function createHardenedRulesMockDb() {
  const adminToken = 'admin-jwt-petra';
  const ids = {
    all: '10000000-0000-4000-8000-000000000001',
    day: '10000000-0000-4000-8000-000000000002',
    overnight: '10000000-0000-4000-8000-000000000003',
    pkgOverride: '10000000-0000-4000-8000-000000000004',
    blk1: '20000000-0000-4000-8000-000000000001',
    blk2: '20000000-0000-4000-8000-000000000002',
    dpl1: '30000000-0000-4000-8000-000000000001',
    dpl2: '30000000-0000-4000-8000-000000000002',
  };

  const state = {
    metadata: {
      id: 'global',
      timezone: 'America/Panama',
      version_number: 1,
      config_version: '2026.12.v1',
      updated_at: '2026-12-03T10:00:00.000Z',
      updated_by_email: 'petra@gunayalapanamatravel.com',
    },
    settings: [
      {
        id: ids.all,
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
        id: ids.day,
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
        id: ids.overnight,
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
      {
        id: ids.pkgOverride,
        scope: 'overnight',
        package_id: 'chichime-grande',
        allow_same_day_booking: false,
        cutoff_enabled: false,
        daily_cutoff_time_panama: null,
        min_advance_notice_enabled: true,
        min_advance_notice_days: 2,
        max_passengers_enabled: false,
        max_passengers_per_booking: null,
        large_group_threshold: null,
        blocked_days_of_week: [],
        is_active: true,
      },
    ],
    blackouts: [
      {
        id: ids.blk1,
        scope: 'day-tour',
        package_id: null,
        start_date: '2027-04-01',
        end_date: '2027-04-02',
        reason_en: 'Comarca Meeting',
        reason_es: 'Reunión Comarcal',
        admin_reason: 'Internal crew calendar',
        is_active: true,
      },
      {
        id: ids.blk2,
        scope: 'overnight',
        package_id: 'perro-chico',
        start_date: '2027-05-10',
        end_date: '2027-05-12',
        reason_en: 'Island Maintenance',
        reason_es: 'Mantenimiento',
        admin_reason: 'Dock repairs',
        is_active: true,
      },
    ],
    dateLimits: [
      {
        id: ids.dpl1,
        scope: 'day-tour',
        package_id: null,
        target_date: '2027-06-01',
        max_passengers_per_booking: 6,
        admin_note: 'Boat limit',
        is_active: true,
      },
      {
        id: ids.dpl2,
        scope: 'overnight',
        package_id: null,
        target_date: '2027-06-02',
        max_passengers_per_booking: 4,
        admin_note: 'Cabin limit',
        is_active: true,
      },
    ],
    rpcCalls: [] as Array<{ fn: string; params: any }>,
    overlapResponse: null as any,
  };

  const client = {
    state,
    auth: {
      getUser: async (token: string) =>
        token === adminToken
          ? { data: { user: { id: 'admin-uuid-1', email: 'petra@gunayalapanamatravel.com' } }, error: null }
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
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => {
          if (table === 'quotation_admins') {
            return { data: filters.user_id === 'admin-uuid-1' ? { user_id: 'admin-uuid-1' } : null, error: null };
          }
          if (table === 'booking_rules_metadata') {
            return { data: { ...state.metadata }, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: any) => {
          if (table === 'booking_rule_settings') {
            return resolve({ data: [...state.settings], error: null });
          }
          if (table === 'booking_blackout_periods') {
            return resolve({ data: [...state.blackouts], error: null });
          }
          if (table === 'booking_date_passenger_limits') {
            return resolve({ data: [...state.dateLimits], error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return qb;
    },
    rpc: async (fnName: string, params: any) => {
      state.rpcCalls.push({ fn: fnName, params });
      if (fnName === 'find_affected_bookings_for_blackout') {
        if (state.overlapResponse) {
          return { data: state.overlapResponse, error: null };
        }
        return {
          data: {
            affectedCount: 245,
            displayedCount: 200,
            truncated: true,
            uncertainMatchCount: 3,
            overnightMissingExplicitDepartureCount: 2,
            flexibleDateOvernightCountExcluded: 4,
            unparseableDateCountExcluded: 1,
            affectedBookings: Array.from({ length: 200 }, (_, i) => ({
              booking_reference: `GNY-${String(i + 1).padStart(6, '0')}`,
              booking_type: i % 2 === 0 ? 'day-trip' : 'overnight',
              experience_id: i < 3 ? null : 'chichime-grande',
              target_date: '2027-07-10',
              departure_date: i % 2 === 0 ? null : '2027-07-12',
              match_confidence: i < 3 ? 'title_heuristic' : 'exact_package_id',
              is_uncertain_match: i < 3,
              missing_explicit_departure_date: i === 1 || i === 3,
            })),
          },
          error: null,
        };
      }
      if (fnName === 'save_booking_rules_atomic') {
        if (state.metadata.version_number !== params.p_expected_version_number) {
          return { data: null, error: { message: 'VERSION_CONFLICT' } };
        }
        state.metadata.version_number += 1;
        state.metadata.config_version = `2026.12.v${state.metadata.version_number}`;

        if (Array.isArray(params.p_delete_setting_ids) && params.p_delete_setting_ids.length > 0) {
          const del = new Set(params.p_delete_setting_ids);
          state.settings = state.settings.filter((s) => !del.has(s.id));
        }
        if (Array.isArray(params.p_delete_blackout_ids) && params.p_delete_blackout_ids.length > 0) {
          const del = new Set(params.p_delete_blackout_ids);
          state.blackouts = state.blackouts.filter((b) => !del.has(b.id));
        }
        if (Array.isArray(params.p_delete_date_limit_ids) && params.p_delete_date_limit_ids.length > 0) {
          const del = new Set(params.p_delete_date_limit_ids);
          state.dateLimits = state.dateLimits.filter((d) => !del.has(d.id));
        }
        if (Array.isArray(params.p_settings)) {
          for (const s of params.p_settings) {
            const row = {
              id: s.id,
              scope: s.scope,
              package_id: s.packageId || null,
              allow_same_day_booking: Boolean(s.allowSameDayBooking),
              cutoff_enabled: Boolean(s.cutoffEnabled),
              daily_cutoff_time_panama: s.dailyCutoffTimePanama || null,
              min_advance_notice_enabled: Boolean(s.minAdvanceNoticeEnabled),
              min_advance_notice_days: s.minAdvanceNoticeDays ?? 0,
              max_passengers_enabled: Boolean(s.maxPassengersEnabled),
              max_passengers_per_booking: s.maxPassengersPerBooking ?? null,
              large_group_threshold: s.largeGroupThreshold ?? null,
              blocked_days_of_week: s.blockedDaysOfWeek || [],
              is_active: s.isActive !== false,
            };
            const idx = state.settings.findIndex((x) => x.id === s.id);
            if (idx >= 0) state.settings[idx] = row;
            else state.settings.push(row);
          }
        }
        return {
          data: {
            success: true,
            versionNumber: state.metadata.version_number,
            configVersion: state.metadata.config_version,
          },
          error: null,
        };
      }
      return { data: null, error: { message: `Unknown RPC ${fnName}` } };
    },
  };

  return { client, adminToken, ids };
}

console.log('==================================================================');
console.log('   PHASE 3.2D.2A: SQL MIGRATION & CONFIG INTEGRITY HARDENING TESTS');
console.log('==================================================================');

async function main() {
  const spSqlPath = path.resolve(process.cwd(), 'supabase/migrations/20261202_seasonal_pricing_foundation.sql');
  const brSqlPath = path.resolve(process.cwd(), 'supabase/migrations/20261203_booking_rules_foundation.sql');
  const oldBrSqlPath = path.resolve(process.cwd(), 'supabase/migrations/20261202_booking_rules_foundation.sql');

  const spSql = fs.readFileSync(spSqlPath, 'utf8');
  const brSql = fs.readFileSync(brSqlPath, 'utf8');

  // 1. Execution order, unique filenames, transaction wrapping, and zero payment table touch
  runTest('Test 1: Migration filenames use unique execution order (20261202 -> 20261203), BEGIN/COMMIT, and zero ALTER on payment_transactions', () => {
    assert.equal(fs.existsSync(spSqlPath), true, 'Seasonal pricing migration must exist');
    assert.equal(fs.existsSync(brSqlPath), true, 'Booking rules migration must exist at 20261203');
    assert.equal(fs.existsSync(oldBrSqlPath), false, 'Duplicate 20261202 booking rules migration must be removed');

    assert.match(spSql.trim(), /^--[\s\S]*?\bBEGIN;/);
    assert.match(spSql.trim(), /\bCOMMIT;$/);
    assert.match(brSql.trim(), /^--[\s\S]*?\bBEGIN;/);
    assert.match(brSql.trim(), /\bCOMMIT;$/);

    // Zero payment table alterations or indexes in new migrations
    assert.ok(!/ALTER\s+TABLE\s+public\.payment_transactions/i.test(spSql), 'Must not alter payment_transactions');
    assert.ok(!/ALTER\s+TABLE\s+public\.payment_transactions/i.test(brSql), 'Must not alter payment_transactions');
    assert.ok(!/CREATE\s+INDEX[\s\S]*?payment_transactions/i.test(spSql), 'Must not index payment_transactions');

    // Dependency checks verified read-only
    assert.ok(spSql.includes("to_regclass('public.payment_transactions') IS NULL"));
    assert.ok(spSql.includes("column_name = 'audit_metadata'"));
    assert.ok(spSql.includes("column_name = 'amount_in_cents'"));
    assert.ok(brSql.includes("to_regclass('public.seasonal_pricing_config') IS NULL"));

    // Flag safety: all persistent feature flags remain disabled in .env.example
    const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
    assert.ok(envExample.includes('ENABLE_PERSISTENT_SEASONAL_PRICING="false"'));
    assert.ok(envExample.includes('VITE_ENABLE_PERSISTENT_SEASONAL_PRICING="false"'));
    assert.ok(envExample.includes('ENABLE_PERSISTENT_BOOKING_RULES="false"'));
    assert.ok(envExample.includes('VITE_ENABLE_PERSISTENT_BOOKING_RULES="false"'));
  });

  // 2. Permission architecture & direct table write bypass denial (Static SQL audit)
  runTest('Test 2: Migrations revoke all anon/authenticated table writes, enforce SELECT-only admin RLS, drop policies idempotently, and restrict write RPCs to service_role', () => {
    for (const [label, sql] of [
      ['seasonal_pricing', spSql],
      ['booking_rules', brSql],
    ] as const) {
      // No write policies for authenticated (scoped per SQL statement)
      assert.ok(!/CREATE\s+POLICY\s+[^;]*?FOR\s+ALL\s+TO\s+authenticated\b/i.test(sql), `${label}: must not grant FOR ALL TO authenticated`);
      assert.ok(!/CREATE\s+POLICY\s+[^;]*?FOR\s+(INSERT|UPDATE|DELETE)\s+TO\s+authenticated\b/i.test(sql), `${label}: must not grant write policies to authenticated`);
      assert.ok(!/GRANT\s+(ALL|INSERT|UPDATE|DELETE|TRUNCATE)\s+ON\s+(?!FUNCTION\b)[^;]*?TO\s+(anon|authenticated|PUBLIC)\b/i.test(sql), `${label}: must not grant write privileges on tables to anon/authenticated`);

      // SELECT-only for authenticated admins via is_quotation_admin()
      assert.match(sql, /GRANT\s+SELECT\s+ON\s+[^;]*?TO\s+authenticated;/);
      assert.match(sql, /FOR\s+SELECT\s+TO\s+authenticated\s+USING\s*\(public\.is_quotation_admin\(\)\)/);

      // Every CREATE POLICY is preceded by DROP POLICY IF EXISTS
      const createdPolicies = [...sql.matchAll(/CREATE\s+POLICY\s+"([^"]+)"/g)].map((m) => m[1]);
      assert.ok(createdPolicies.length >= 4, `${label}: expected multiple RLS policies`);
      for (const polName of createdPolicies) {
        assert.ok(
          sql.includes(`DROP POLICY IF EXISTS "${polName}"`),
          `${label}: CREATE POLICY "${polName}" must be preceded by DROP POLICY IF EXISTS`
        );
      }
    }

    // Old RPC signatures dropped cleanly
    assert.ok(spSql.includes('DROP FUNCTION IF EXISTS public.save_seasonal_pricing_atomic(TEXT, INTEGER, INTEGER, INTEGER, NUMERIC, BOOLEAN, JSONB, TEXT, UUID, TEXT, BOOLEAN);'));
    assert.ok(brSql.includes('DROP FUNCTION IF EXISTS public.save_booking_rules_atomic(INTEGER, JSONB, JSONB, JSONB, TEXT, UUID, TEXT, BOOLEAN, BOOLEAN);'));

    // Write & inspection RPCs strictly restricted to service_role
    assert.match(spSql, /REVOKE ALL ON FUNCTION public\.save_seasonal_pricing_atomic\([^)]+\) FROM PUBLIC, anon, authenticated;/);
    assert.match(spSql, /GRANT EXECUTE ON FUNCTION public\.save_seasonal_pricing_atomic\([^)]+\) TO service_role;/);
    assert.match(brSql, /REVOKE ALL ON FUNCTION public\.save_booking_rules_atomic\([^)]+\) FROM PUBLIC, anon, authenticated;/);
    assert.match(brSql, /GRANT EXECUTE ON FUNCTION public\.save_booking_rules_atomic\([^)]+\) TO service_role;/);
    assert.match(brSql, /REVOKE ALL ON FUNCTION public\.find_affected_bookings_for_blackout\([^)]+\) FROM PUBLIC, anon, authenticated;/);
    assert.match(brSql, /GRANT EXECUTE ON FUNCTION public\.find_affected_bookings_for_blackout\([^)]+\) TO service_role;/);
    assert.match(brSql, /REVOKE ALL ON FUNCTION public\.safe_parse_iso_date\(TEXT\) FROM PUBLIC, anon, authenticated;/);
    assert.match(brSql, /GRANT EXECUTE ON FUNCTION public\.safe_parse_iso_date\(TEXT\) TO service_role;/);
  });

  // 3. Pricing, tax protection & deferrable exclusion constraints
  runTest('Test 3: SQL enforces Panama City 7.00% ITBMS, Carti Port $69/0% lock, DEFERRABLE exclusion constraint, and package allowlists', () => {
    assert.ok(spSql.includes('chk_seasonal_pricing_pkg_domain'));
    assert.ok(spSql.includes("package_id = 'day-tour-panama-city' AND tax_percent = 7.00 AND supports_seasonal_pricing = true"));
    assert.ok(spSql.includes("package_id = 'day-tour-port' AND normal_rate_cents = 6900 AND high_rate_cents = 6900 AND tax_percent = 0.00 AND supports_seasonal_pricing = false"));
    assert.ok(spSql.includes('PROTECTED_TAX_CONFIG'));
    assert.ok(spSql.includes('PROTECTED_SEASONAL_FLAG'));
    assert.ok(spSql.includes('PROTECTED_PACKAGE'));
    assert.ok(spSql.includes('DEFERRABLE INITIALLY DEFERRED'));
    assert.ok(spSql.includes('SET CONSTRAINTS excl_no_overlapping_active_seasonal_periods IMMEDIATE;'));
    assert.ok(spSql.includes('PERIOD_OWNERSHIP_VIOLATION'));

    // Booking rules CHECK invariants & sailing exclusion
    assert.ok(brSql.includes('chk_booking_rule_cutoff_invariant'));
    assert.ok(brSql.includes('chk_booking_rule_notice_invariant'));
    assert.ok(brSql.includes('chk_booking_rule_max_pax_invariant'));
    assert.ok(brSql.includes('chk_booking_rule_weekdays_valid'));
    assert.ok(!brSql.includes('sailing-adventure'));
  });

  // 4. Admin Seasonal Pricing API: Tax tamper 403, partial omissions 400, explicit delete, and ownership 403
  await runAsyncTest('Test 4: admin-seasonal-pricing locks 7.00% ITBMS (403), prevents silent omission wipes (400), and handles explicit deletedPeriodIds', async () => {
    const { client, adminToken, periodA, periodB, periodC } = createHardenedPricingMockDb();

    // Tampering with taxPercent -> HTTP 403
    const taxTamper = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'update_rates',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 1,
          normalRateCents: 15000,
          taxPercent: 0,
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(taxTamper.statusCode, 403);

    // Tampering with supportsSeasonalPricing -> HTTP 403
    const flagTamper = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'update_rates',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 1,
          supportsSeasonalPricing: false,
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(flagTamper.statusCode, 403);

    // Rate-only update passes p_periods: null so existing periods stay 100% intact
    const rateOnlyRes = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'update_rates',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 1,
          normalRateCents: 15200,
          highRateCents: 15800,
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(rateOnlyRes.statusCode, 200);
    assert.equal(client.state.periods.length, 3);
    assert.equal(client.state.rpcCalls[0].params.p_periods, null);

    // Partial atomic_update omitting existing periodB without deletedPeriodIds -> HTTP 400
    const implicitOmitRes = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'atomic_update',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 2,
          normalRateCents: 15200,
          highRateCents: 15800,
          periods: [
            {
              id: periodA,
              name: { en: 'Future Season A', es: 'Temporada A' },
              startDate: '2028-06-01',
              endDate: '2028-06-05',
              isActive: true,
            },
          ],
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(implicitOmitRes.statusCode, 400);
    assert.ok(JSON.parse(implicitOmitRes.body).error.includes('deletedPeriodIds'));
    assert.equal(client.state.periods.length, 3);

    // Deleting active current periodC via deletedPeriodIds is rejected with HTTP 400
    const activeDeleteRes = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'atomic_update',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 2,
          normalRateCents: 15200,
          highRateCents: 15800,
          deletedPeriodIds: [periodC],
          periods: [
            {
              id: periodA,
              name: { en: 'Future Season A', es: 'Temporada A' },
              startDate: '2028-06-01',
              endDate: '2028-06-05',
              isActive: true,
            },
            {
              id: periodB,
              name: { en: 'Future Season B', es: 'Temporada B' },
              startDate: '2028-09-10',
              endDate: '2028-09-14',
              isActive: true,
            },
          ],
        }),
      },
      {
        supabaseClient: client,
        panamaTodayISO: '2026-12-03',
        envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
      }
    );
    assert.equal(activeDeleteRes.statusCode, 400);

    // Client save helper automatically emits deletedPeriodIds when removing future periodB
    const getRes = await executeAdminSeasonalPricingRequest(
      { httpMethod: 'GET', headers: { Authorization: `Bearer ${adminToken}` } },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    const snapshot = JSON.parse(getRes.body).packages.find((p: any) => p.packageId === 'day-tour-panama-city');

    const saveOutcome = await saveAdminSeasonalPricingConfig({
      apiEndpoint: '/api/admin/seasonal-pricing',
      token: adminToken,
      published: snapshot,
      normalRateCents: 15200,
      highRateCents: 15800,
      periods: snapshot.periods.filter((p: any) => p.id !== periodB),
      fetchFn: async (_url, init: any) => {
        const res = await executeAdminSeasonalPricingRequest(
          {
            httpMethod: init?.method || 'PUT',
            headers: init?.headers || {},
            body: typeof init?.body === 'string' ? init.body : undefined,
          },
          {
            supabaseClient: client,
            panamaTodayISO: '2026-12-03',
            envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' },
          }
        );
        return new Response(res.body, { status: res.statusCode });
      },
    });
    assert.equal(saveOutcome.ok, true);
    assert.equal(client.state.periods.length, 2);
    assert.equal(client.state.periods.some((p) => p.id === periodB), false);

    // Simulated SQL ownership violation maps to HTTP 403
    client.state.simulateOwnershipErrorOnRpc = true;
    const ownerViolation = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'update_rates',
          packageId: 'day-tour-panama-city',
          expectedVersionNumber: 3,
          normalRateCents: 15300,
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    assert.equal(ownerViolation.statusCode, 403);
  });

  // 5. Admin Booking Rules API & Validation: Invalid configs, core-scope protection, omission safety, explicit deletions
  await runAsyncTest('Test 5: admin-booking-rules rejects invalid rule configs, blocks core scope delete, and prevents implicit omissions', async () => {
    const { client, adminToken, ids } = createHardenedRulesMockDb();

    // Draft validator checks
    const badDraftCutoff = createBookingRulesDraft(DEFAULT_BOOKING_RULES_CONFIG);
    badDraftCutoff.dayTour.cutoffEnabled = true;
    badDraftCutoff.dayTour.dailyCutoffTimePanama = null;
    assert.ok(validateBookingRulesDraft(badDraftCutoff).length > 0, 'cutoffEnabled without time must fail validation');

    const badDraftNotice = createBookingRulesDraft(DEFAULT_BOOKING_RULES_CONFIG);
    badDraftNotice.overnight.minAdvanceNoticeEnabled = true;
    badDraftNotice.overnight.minAdvanceNoticeDays = 0;
    assert.ok(validateBookingRulesDraft(badDraftNotice).length > 0, 'minAdvanceNoticeEnabled with 0 days must fail validation');

    // API rejects minAdvanceNoticeEnabled: true with 0 days
    const badApiNotice = await executeAdminBookingRulesRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'update_settings',
          expectedVersionNumber: 1,
          setting: {
            scope: 'overnight',
            minAdvanceNoticeEnabled: true,
            minAdvanceNoticeDays: 0,
          },
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' } }
    );
    assert.equal(badApiNotice.statusCode, 400);

    // API rejects duplicate weekdays
    const dupWeekday = await executeAdminBookingRulesRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'update_settings',
          expectedVersionNumber: 1,
          setting: {
            scope: 'day-tour',
            blockedDaysOfWeek: [1, 1],
          },
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' } }
    );
    assert.equal(dupWeekday.statusCode, 400);

    // API rejects deleting core scope row in deletedSettingIds
    const deleteCoreScope = await executeAdminBookingRulesRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'atomic_update',
          expectedVersionNumber: 1,
          deletedSettingIds: [ids.day],
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' } }
    );
    assert.equal(deleteCoreScope.statusCode, 400);
    assert.ok(JSON.parse(deleteCoreScope.body).error.includes('cannot be deleted'));

    // Omitting pkgOverride or blk2 in atomic_update without deleted*Ids is rejected with HTTP 400
    const implicitOmitBlk = await executeAdminBookingRulesRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'atomic_update',
          expectedVersionNumber: 1,
          blackouts: [
            {
              id: ids.blk1,
              scope: 'day-tour',
              startDate: '2027-04-01',
              endDate: '2027-04-02',
              isActive: true,
            },
          ],
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' } }
    );
    assert.equal(implicitOmitBlk.statusCode, 400);
    assert.ok(JSON.parse(implicitOmitBlk.body).error.includes('deletedBlackoutIds'));

    // Explicit deletion via deletedSettingIds, deletedBlackoutIds, deletedDateLimitIds succeeds cleanly
    const explicitDelete = await executeAdminBookingRulesRequest(
      {
        httpMethod: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          action: 'atomic_update',
          expectedVersionNumber: 1,
          deletedSettingIds: [ids.pkgOverride],
          deletedBlackoutIds: [ids.blk2],
          deletedDateLimitIds: [ids.dpl2],
        }),
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' } }
    );
    assert.equal(explicitDelete.statusCode, 200);
    assert.equal(client.state.settings.length, 3);
    assert.equal(client.state.blackouts.length, 1);
    assert.equal(client.state.dateLimits.length, 1);
  });

  // 6. Accurate overlap warnings (SQL crash-safety, canonical ID precedence & unbounded affectedCount > 200)
  await runAsyncTest('Test 6: Blackout overlap detection handles invalid legacy dates, canonical experience_id precedence, overnight spans, and unbounded affectedCount > 200', async () => {
    // SQL verification
    assert.ok(brSql.includes('CREATE OR REPLACE FUNCTION public.safe_parse_iso_date(p_raw TEXT)'));
    assert.ok(brSql.includes('EXCEPTION') && brSql.includes('WHEN OTHERS THEN') && brSql.includes('RETURN NULL;'));
    assert.ok(brSql.includes("NULLIF(trim(COALESCE(br.experience_id, '')), '') IS NOT NULL"));
    assert.ok(brSql.includes('is_uncertain_match'));
    assert.ok(brSql.includes("daterange(ec.arrival_date, ec.effective_end_date, '[]') && daterange(np.start_date, np.end_date, '[]')"));
    assert.ok(brSql.includes("'affectedCount', (SELECT COUNT(*) FROM matched_all)"));
    assert.ok(brSql.includes("'displayedCount', (SELECT COUNT(*) FROM matched_display)"));
    assert.ok(brSql.includes("'truncated', ((SELECT COUNT(*) FROM matched_all) > 200)"));
    assert.ok(brSql.includes("'unparseableDateCountExcluded'"));
    assert.ok(brSql.includes("'overnightMissingExplicitDepartureCount'"));

    // API overlap inspection verification
    const { client, adminToken } = createHardenedRulesMockDb();
    const overlapRes = await executeAdminBookingRulesRequest(
      {
        httpMethod: 'GET',
        headers: { Authorization: `Bearer ${adminToken}` },
        queryStringParameters: {
          checkOverlap: 'true',
          scope: 'all',
          startDate: '2027-07-10',
          endDate: '2027-07-15',
        },
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' } }
    );
    assert.equal(overlapRes.statusCode, 200);
    const body = JSON.parse(overlapRes.body);
    assert.equal(body.overlapWarning.affectedCount, 245);
    assert.equal(body.overlapWarning.displayedCount, 200);
    assert.equal(body.overlapWarning.truncated, true);
    assert.equal(body.overlapWarning.uncertainMatchCount, 3);
    assert.equal(body.overlapWarning.unparseableDateCountExcluded, 1);
    assert.equal(body.overlapWarning.overnightMissingExplicitDepartureCount, 2);

    // BookingRulesManager renders min="1" for enabled overnight advance notice
    const mgrHtml = renderToStaticMarkup(
      React.createElement(BookingRulesManager, {
        language: 'en',
        persistentEnabledOverride: true,
        initialStateOverride: {
          status: 'ready',
          config: DEFAULT_BOOKING_RULES_CONFIG,
          auditLogs: [],
        },
      })
    );
    assert.ok(mgrHtml.includes('min="1"'), 'BookingRulesManager advance notice input must enforce min="1" when active');
  });

  console.log('\x1b[32mALL PHASE 3.2D.2A MIGRATION & CONFIG INTEGRITY HARDENING TESTS PASSED!\x1b[0m');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
