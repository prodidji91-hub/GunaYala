import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SeasonalPricingManager } from '../src/components/admin/SeasonalPricingManager';
import { AdminHeader } from '../src/components/admin/AdminHeader';
import { QuotationList } from '../src/components/admin/QuotationList';
import {
  AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  CONFIRMED_HIGH_SEASON_PERIODS,
} from '../src/data/seasonalPricing';
import { calculateSeasonalDayTourPricing } from '../src/utils/seasonalPricing';
import {
  buildPreviewGlobalConfig,
  canDeleteSeasonalPeriod,
  computePerPersonRateSummary,
  createDraftFromSnapshot,
  fetchAdminSeasonalPricingConfig,
  formatCentsToInputString,
  formatCentsToUSD,
  getStaticPhase31AdminSnapshots,
  hasUnsavedPricingChanges,
  parseDollarInputToCents,
  saveAdminSeasonalPricingConfig,
  validateAdminPricingDraft,
  validatePeriodCandidate,
} from '../src/utils/seasonalPricingAdmin';
import { executeAdminSeasonalPricingRequest } from '../netlify/functions/admin-seasonal-pricing';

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

function createMockAdminSupabase() {
  const adminToken = 'admin-jwt-petra';
  const nonAdminToken = 'visitor-jwt-unauthorized';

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
    periods: CONFIRMED_HIGH_SEASON_PERIODS.map((p, idx) => ({
      id: `00000000-0000-4000-8000-00000000000${idx + 1}`,
      package_id: 'day-tour-panama-city',
      period_key: p.id,
      name_en: p.name.en,
      name_es: p.name.es,
      start_date: p.startDate,
      end_date: p.endDate,
      is_active: p.isActive,
      updated_at: '2026-12-02T12:00:00.000Z',
    })),
    auditLogs: [] as Array<any>,
  };

  const client = {
    state,
    auth: {
      getUser: async (token: string) => {
        if (token === adminToken) {
          return {
            data: { user: { id: 'admin-petra-id', email: 'petra@gunayalapanamatravel.com' } },
            error: null,
          };
        }
        if (token === nonAdminToken) {
          return {
            data: { user: { id: 'visitor-user-id', email: 'visitor@example.com' } },
            error: null,
          };
        }
        return { data: { user: null }, error: { message: 'Invalid JWT' } };
      },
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
        limit: async (n: number) => {
          if (table === 'seasonal_pricing_audit_logs') {
            return { data: state.auditLogs.slice(0, n), error: null };
          }
          return { data: [], error: null };
        },
        maybeSingle: async () => {
          if (table === 'quotation_admins') {
            const uid = filters.find((f) => f.col === 'user_id')?.val;
            if (uid === 'admin-petra-id') {
              return { data: { user_id: uid }, error: null };
            }
            return { data: null, error: null };
          }
          if (table === 'seasonal_pricing_config') {
            const pid = filters.find((f) => f.col === 'package_id')?.val;
            const found = state.configs.find((c) => c.package_id === pid) || null;
            return { data: found, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: any) => {
          if (table === 'seasonal_pricing_config') {
            return resolve({ data: [...state.configs], error: null });
          }
          if (table === 'seasonal_pricing_periods') {
            const pid = filters.find((f) => f.col === 'package_id')?.val;
            const list = pid
              ? state.periods.filter((p) => p.package_id === pid)
              : [...state.periods];
            return resolve({ data: list, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return qb;
    },
    rpc: async (fnName: string, args: any) => {
      if (fnName !== 'save_seasonal_pricing_atomic') {
        return { data: null, error: { message: `Unknown RPC ${fnName}` } };
      }
      const cfg = state.configs.find((c) => c.package_id === args.p_package_id);
      if (!cfg) {
        return { data: null, error: { message: 'Package not found' } };
      }
      if (cfg.version_number !== args.p_expected_version_number) {
        return {
          data: null,
          error: {
            message: `VERSION_CONFLICT: Expected version ${args.p_expected_version_number}, current is ${cfg.version_number}`,
          },
        };
      }
      const nextVersion = cfg.version_number + 1;
      const nextConfigVersion = `2026.12.v${nextVersion}`;
      cfg.normal_rate_cents = args.p_normal_rate_cents;
      cfg.high_rate_cents = args.p_high_rate_cents;
      cfg.tax_percent = args.p_tax_percent;
      cfg.supports_seasonal_pricing = args.p_supports_seasonal_pricing;
      cfg.version_number = nextVersion;
      cfg.config_version = nextConfigVersion;
      cfg.updated_by_email = args.p_admin_email;

      if (Array.isArray(args.p_delete_period_ids) && args.p_delete_period_ids.length > 0) {
        const delSet = new Set(args.p_delete_period_ids);
        state.periods = state.periods.filter(
          (p) => !(p.package_id === args.p_package_id && delSet.has(p.id))
        );
      }

      if (Array.isArray(args.p_periods)) {
        if (args.p_periods.length === 0) {
          if (args.p_confirm_clear_periods) {
            state.periods = state.periods.filter((p) => p.package_id !== args.p_package_id);
          }
        } else {
          for (const p of args.p_periods) {
            const row = {
              id: p.id,
              package_id: args.p_package_id,
              period_key: p.periodKey || null,
              name_en: p.name.en,
              name_es: p.name.es,
              start_date: p.startDate,
              end_date: p.endDate,
              is_active: Boolean(p.isActive),
              updated_at: new Date().toISOString(),
            };
            const idx = state.periods.findIndex(
              (cur) => cur.package_id === args.p_package_id && cur.id === p.id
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
        package_id: args.p_package_id,
        action: args.p_action,
        version_number: nextVersion,
        config_version: nextConfigVersion,
        admin_email: args.p_admin_email,
        created_at: new Date().toISOString(),
      });

      return {
        data: {
          success: true,
          packageId: args.p_package_id,
          versionNumber: nextVersion,
          configVersion: nextConfigVersion,
        },
        error: null,
      };
    },
  };

  return { client, adminToken, nonAdminToken };
}

console.log('--- Phase 3.2B Seasonal Pricing Admin UI Tests ---');

runTest('1. Admin navigation exposes Seasonal Pricing in QuotationList & AdminHeader', () => {
  const listHtml = renderToStaticMarkup(
    React.createElement(QuotationList, {
      quotations: [],
      onCreateNew: () => {},
      onEdit: () => {},
      onDuplicate: () => {},
      onCreateRevision: () => {},
      onDelete: () => {},
      onPreview: () => {},
      onManageSeasonalPricing: () => {},
    })
  );
  assert.ok(listHtml.includes('Seasonal Pricing'), 'QuotationList should render Seasonal Pricing button');

  const headerHtml = renderToStaticMarkup(
    React.createElement(AdminHeader, {
      onBackToWebsite: () => {},
      onResetData: () => {},
      activeView: 'seasonal-pricing',
      onNavigateList: () => {},
    })
  );
  assert.ok(headerHtml.includes('Seasonal Pricing'), 'AdminHeader breadcrumb should show Seasonal Pricing');
});

runTest('2. Persistent pricing disabled state renders honest Read-Only Preview without fake saves', () => {
  const staticSnapshots = getStaticPhase31AdminSnapshots();
  assert.equal(staticSnapshots.panamaCity.normalRateCents, 14500);
  assert.equal(staticSnapshots.panamaCity.highRateCents, 14900);
  assert.equal(staticSnapshots.panamaCity.taxPercent, 7);
  assert.equal(staticSnapshots.panamaCity.periods.length, 4);
  assert.equal(staticSnapshots.cartiPort.normalRateCents, 6900);
  assert.equal(staticSnapshots.cartiPort.editable, false);

  const enHtml = renderToStaticMarkup(
    React.createElement(SeasonalPricingManager, {
      language: 'en',
      persistentEnabledOverride: false,
      onBackToList: () => {},
    })
  );
  assert.ok(enHtml.includes('Seasonal Pricing'));
  assert.ok(enHtml.includes('Read-Only Preview'));
  assert.ok(enHtml.includes('$155.15'));
  assert.ok(enHtml.includes('$159.43'));
  assert.ok(enHtml.includes('7% ITBMS'));
  assert.ok(enHtml.includes('$69.00'));
  assert.ok(enHtml.includes('Christmas and New Year'));
  assert.ok(enHtml.includes('Carnival'));
  assert.ok(enHtml.includes('Semana Santa'));
  assert.ok(enHtml.includes('2026-12-20'));
  assert.ok(enHtml.includes('2028-01-05'));

  const esHtml = renderToStaticMarkup(
    React.createElement(SeasonalPricingManager, {
      language: 'es',
      persistentEnabledOverride: false,
      onBackToList: () => {},
    })
  );
  assert.ok(esHtml.includes('Precios por Temporada'));
  assert.ok(esHtml.includes('Vista Previa de Solo Lectura'));
  assert.ok(esHtml.includes('Navidad y Año Nuevo'));
  assert.ok(esHtml.includes('Carnavales'));
});

runTest('3. Monetary integer-cent parsing & ITBMS calculation match authoritative checkout math', () => {
  const validNormal = parseDollarInputToCents('145.00');
  assert.equal(validNormal.valid, true);
  assert.equal(validNormal.cents, 14500);

  const validHigh = parseDollarInputToCents('149');
  assert.equal(validHigh.valid, true);
  assert.equal(validHigh.cents, 14900);

  const normalSummary = computePerPersonRateSummary(14500, 7);
  assert.equal(normalSummary.taxCents, 1015);
  assert.equal(normalSummary.totalCents, 15515);
  assert.equal(formatCentsToUSD(normalSummary.totalCents), '$155.15');

  const highSummary = computePerPersonRateSummary(14900, 7);
  assert.equal(highSummary.taxCents, 1043);
  assert.equal(highSummary.totalCents, 15943);
  assert.equal(formatCentsToUSD(highSummary.totalCents), '$159.43');

  // Invalid price inputs rejected cleanly
  for (const bad of ['', '-10.00', '0.50', 'abc', '145.123', '250000.00']) {
    const res = parseDollarInputToCents(bad);
    assert.equal(res.valid, false, `Expected "${bad}" to be invalid`);
    assert.ok(res.error?.en && res.error?.es, 'Invalid input should provide bilingual EN/ES messages');
  }
});

runTest('4. Seasonal period validation rejects missing names, invalid date ranges, and active overlaps', () => {
  const initial = getStaticPhase31AdminSnapshots().panamaCity.periods;

  // Missing names
  const missingNames = validatePeriodCandidate(
    { id: null, nameEn: '  ', nameEs: '', startDate: '2028-05-01', endDate: '2028-05-05', isActive: true },
    initial
  );
  assert.equal(missingNames.valid, false);
  assert.ok(missingNames.errors.length >= 2);

  // Start after end
  const invertedDates = validatePeriodCandidate(
    { id: null, nameEn: 'Spring', nameEs: 'Primavera', startDate: '2028-05-10', endDate: '2028-05-05', isActive: true },
    initial
  );
  assert.equal(invertedDates.valid, false);
  assert.ok(invertedDates.errors.some((e) => e.en.includes('Start date must be before or equal')));

  // Impossible calendar date
  const impossibleDate = validatePeriodCandidate(
    { id: null, nameEn: 'Feb Test', nameEs: 'Prueba Feb', startDate: '2027-02-29', endDate: '2027-03-01', isActive: true },
    initial
  );
  assert.equal(impossibleDate.valid, false);

  // Overlapping active period (overlaps Carnival 2027-02-06..2027-02-09)
  const overlapActive = validatePeriodCandidate(
    { id: null, nameEn: 'Overlap Fest', nameEs: 'Festival', startDate: '2027-02-08', endDate: '2027-02-12', isActive: true },
    initial
  );
  assert.equal(overlapActive.valid, false);
  assert.ok(overlapActive.errors.some((e) => e.en.includes('overlap') && e.es.includes('superponen')));

  // Non-overlapping future period succeeds
  const validFuture = validatePeriodCandidate(
    { id: null, nameEn: 'Panama Independence', nameEs: 'Fiestas Patrias', startDate: '2027-11-03', endDate: '2027-11-05', isActive: true },
    initial
  );
  assert.equal(validFuture.valid, true);
  assert.ok(validFuture.normalized?.id);

  // Inactive period overlapping an active date is allowed (only active overlap is forbidden)
  const overlapInactive = validatePeriodCandidate(
    { id: null, nameEn: 'Archived Carnival', nameEs: 'Carnaval Archivado', startDate: '2027-02-06', endDate: '2027-02-09', isActive: false },
    initial
  );
  assert.equal(overlapInactive.valid, true);
});

runTest('5. Unsaved changes tracking, active/past delete safety, and Price Preview Calculator diff', () => {
  const published = getStaticPhase31AdminSnapshots().panamaCity;
  const draft = createDraftFromSnapshot(published);

  assert.equal(hasUnsavedPricingChanges(published, draft), false);

  // Edit normal rate -> marks dirty
  draft.normalRateInput = '150.00';
  assert.equal(hasUnsavedPricingChanges(published, draft), true);

  // Verify draft preview vs published preview
  const pubCfg = buildPreviewGlobalConfig(published);
  const draftCfg = buildPreviewGlobalConfig(draft);

  const pubNormalDay = calculateSeasonalDayTourPricing({
    packageId: 'day-tour-panama-city',
    adults: 2,
    travelDateISO: '2027-05-15',
    config: pubCfg,
  });
  const draftNormalDay = calculateSeasonalDayTourPricing({
    packageId: 'day-tour-panama-city',
    adults: 2,
    travelDateISO: '2027-05-15',
    config: draftCfg,
  });
  assert.equal(pubNormalDay.onlineTotalCents, 31030); // 2 * 155.15
  assert.equal(draftNormalDay.ratePerPersonCents, 15000);
  assert.equal(draftNormalDay.taxCents, 2100); // 7% of 300.00
  assert.equal(draftNormalDay.onlineTotalCents, 32100); // 321.00

  // Revert -> clean again
  draft.normalRateInput = formatCentsToInputString(published.normalRateCents);
  assert.equal(hasUnsavedPricingChanges(published, draft), false);

  // Deactivate period & check delete permission rule
  const activeCurrentPeriod = {
    ...published.periods[0],
    startDate: '2026-12-01',
    endDate: '2026-12-10',
    isActive: true,
  };
  const blockedDelete = canDeleteSeasonalPeriod(activeCurrentPeriod, '2026-12-02');
  assert.equal(blockedDelete.allowed, false);
  assert.ok(blockedDelete.reason?.en && blockedDelete.reason?.es);

  const allowedAfterDeactivate = canDeleteSeasonalPeriod(
    { ...activeCurrentPeriod, isActive: false },
    '2026-12-02'
  );
  assert.equal(allowedAfterDeactivate.allowed, true);

  const allowedFutureActiveDelete = canDeleteSeasonalPeriod(
    { ...activeCurrentPeriod, startDate: '2027-06-01', endDate: '2027-06-05', isActive: true },
    '2026-12-02'
  );
  assert.equal(allowedFutureActiveDelete.allowed, true);

  // Draft validation fails if full draft has invalid rate
  draft.highRateInput = 'bad';
  const fullCheck = validateAdminPricingDraft(draft);
  assert.equal(fullCheck.valid, false);
  assert.ok(fullCheck.errors.length >= 1);
});

await runAsyncTest('6. Authenticated API integration: GET load, atomic_update save, auth errors, locked Carti Port & 409 version conflict', async () => {
  const { client, adminToken, nonAdminToken } = createMockAdminSupabase();

  // Unauthorized without token
  const noAuthRes = await executeAdminSeasonalPricingRequest(
    { httpMethod: 'GET', headers: {} },
    { supabaseClient: client }
  );
  assert.equal(noAuthRes.statusCode, 401);

  // Forbidden for non-admin user
  const nonAdminRes = await executeAdminSeasonalPricingRequest(
    { httpMethod: 'GET', headers: { authorization: `Bearer ${nonAdminToken}` } },
    { supabaseClient: client }
  );
  assert.equal(nonAdminRes.statusCode, 403);

  // Authorized GET load returns confirmed Phase 3.1 initial state
  const getRes = await executeAdminSeasonalPricingRequest(
    { httpMethod: 'GET', headers: { authorization: `Bearer ${adminToken}` } },
    { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
  );
  assert.equal(getRes.statusCode, 200);
  const getBody = JSON.parse(getRes.body);
  assert.equal(getBody.success, true);
  const pcPkg = getBody.packages.find((p: any) => p.packageId === 'day-tour-panama-city');
  const cpPkg = getBody.packages.find((p: any) => p.packageId === 'day-tour-port');
  assert.equal(pcPkg.normalRateCents, 14500);
  assert.equal(pcPkg.highRateCents, 14900);
  assert.equal(pcPkg.periods.length, 4);
  assert.equal(cpPkg.editable, false);

  // Cannot modify locked Carti Port package
  const lockedRes = await executeAdminSeasonalPricingRequest(
    {
      httpMethod: 'PUT',
      headers: { authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: 'atomic_update',
        packageId: 'day-tour-port',
        expectedVersionNumber: 1,
        normalRateCents: 7500,
      }),
    },
    { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
  );
  assert.equal(lockedRes.statusCode, 403);

  // Atomic update editing rates + adding future period + toggling existing period
  const draft = createDraftFromSnapshot(pcPkg);
  draft.normalRateInput = '150.00';
  draft.highRateInput = '155.00';
  const periodCandidate = validatePeriodCandidate(
    {
      id: null,
      nameEn: 'Independence Days',
      nameEs: 'Fiestas Patrias',
      startDate: '2027-11-03',
      endDate: '2027-11-05',
      isActive: true,
    },
    draft.periods
  );
  assert.equal(periodCandidate.valid, true);
  draft.periods.push(periodCandidate.normalized!);

  const draftCheck = validateAdminPricingDraft(draft);
  assert.equal(draftCheck.valid, true);

  const saveRes = await executeAdminSeasonalPricingRequest(
    {
      httpMethod: 'PUT',
      headers: { authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: 'atomic_update',
        packageId: 'day-tour-panama-city',
        expectedVersionNumber: pcPkg.versionNumber,
        normalRateCents: draftCheck.normalRateCents,
        highRateCents: draftCheck.highRateCents,
        taxPercent: pcPkg.taxPercent,
        supportsSeasonalPricing: true,
        periods: draft.periods,
      }),
    },
    { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
  );
  assert.equal(saveRes.statusCode, 200);
  const saveBody = JSON.parse(saveRes.body);
  assert.equal(saveBody.versionNumber, 2);
  assert.equal(saveBody.normalRateCents, 15000);
  assert.equal(saveBody.highRateCents, 15500);
  assert.equal(saveBody.periods.length, 5);

  // Concurrent stale edit triggers 409 versionConflict instead of overwriting version 2
  const staleRes = await executeAdminSeasonalPricingRequest(
    {
      httpMethod: 'PUT',
      headers: { authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: 'atomic_update',
        packageId: 'day-tour-panama-city',
        expectedVersionNumber: 1, // stale!
        normalRateCents: 14000,
        highRateCents: 14500,
        taxPercent: 7,
        supportsSeasonalPricing: true,
        periods: draft.periods,
      }),
    },
    { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
  );
  assert.equal(staleRes.statusCode, 409);
  const staleBody = JSON.parse(staleRes.body);
  assert.equal(staleBody.versionConflict, true);
  assert.equal(staleBody.currentVersionNumber, 2);

  // Confirm static Phase 3.1 file wasn't touched
  assert.equal(
    AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'].normalRateCents,
    14500
  );
});

await runAsyncTest('7. Client fetch/save helpers & UI states (ready, saved, unauthorized, version_conflict, unavailable)', async () => {
  const { client, adminToken, nonAdminToken } = createMockAdminSupabase();

  const mockFetch: typeof fetch = async (input: any, init?: any) => {
    const res = await executeAdminSeasonalPricingRequest(
      {
        httpMethod: init?.method || 'GET',
        headers: init?.headers || {},
        body: typeof init?.body === 'string' ? init.body : undefined,
      },
      { supabaseClient: client, envOverride: { ENABLE_PERSISTENT_SEASONAL_PRICING: 'true' } }
    );
    return new Response(res.body, {
      status: res.statusCode,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  // Unauthorized fetch helper
  const unauthFetch = await fetchAdminSeasonalPricingConfig({
    apiEndpoint: '/api/admin/seasonal-pricing',
    token: nonAdminToken,
    fetchFn: mockFetch,
  });
  assert.equal(unauthFetch.ok, false);
  if (!unauthFetch.ok) assert.equal(unauthFetch.status, 'unauthorized');

  // Network/unavailable fetch helper
  const failedFetch = await fetchAdminSeasonalPricingConfig({
    apiEndpoint: '/api/admin/seasonal-pricing',
    token: adminToken,
    fetchFn: async () => new Response(JSON.stringify({ success: false, error: 'DB offline' }), { status: 503 }),
  });
  assert.equal(failedFetch.ok, false);
  if (!failedFetch.ok) assert.equal(failedFetch.status, 'unavailable');

  // Successful load
  const loaded = await fetchAdminSeasonalPricingConfig({
    apiEndpoint: '/api/admin/seasonal-pricing',
    token: adminToken,
    fetchFn: mockFetch,
  });
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;

  // Successful save via saveAdminSeasonalPricingConfig
  const saved = await saveAdminSeasonalPricingConfig({
    apiEndpoint: '/api/admin/seasonal-pricing',
    token: adminToken,
    fetchFn: mockFetch,
    published: loaded.panamaCity,
    normalRateCents: 14800,
    highRateCents: 15200,
    periods: loaded.panamaCity.periods,
  });
  assert.equal(saved.ok, true);
  if (saved.ok) {
    assert.equal(saved.updatedSnapshot.versionNumber, 2);
    assert.equal(saved.updatedSnapshot.normalRateCents, 14800);
  }

  // Version conflict via saveAdminSeasonalPricingConfig
  const conflictSave = await saveAdminSeasonalPricingConfig({
    apiEndpoint: '/api/admin/seasonal-pricing',
    token: adminToken,
    fetchFn: mockFetch,
    published: loaded.panamaCity, // still v1!
    normalRateCents: 14600,
    highRateCents: 15000,
    periods: loaded.panamaCity.periods,
  });
  assert.equal(conflictSave.ok, false);
  if (!conflictSave.ok) {
    assert.equal(conflictSave.kind, 'version_conflict');
    assert.equal(conflictSave.conflictDetail?.currentVersion, 2);
  }

  // Failed save (503) via saveAdminSeasonalPricingConfig
  const failedSave = await saveAdminSeasonalPricingConfig({
    apiEndpoint: '/api/admin/seasonal-pricing',
    token: adminToken,
    fetchFn: async () => new Response(JSON.stringify({ success: false, error: 'Database unavailable' }), { status: 503 }),
    published: loaded.panamaCity,
    normalRateCents: 14600,
    highRateCents: 15000,
    periods: loaded.panamaCity.periods,
  });
  assert.equal(failedSave.ok, false);
  if (!failedSave.ok) assert.equal(failedSave.kind, 'unavailable');

  // Render UI states cleanly in EN and ES
  const conflictHtml = renderToStaticMarkup(
    React.createElement(SeasonalPricingManager, {
      language: 'en',
      persistentEnabledOverride: true,
      initialStateOverride: {
        status: 'version_conflict',
        panamaCity: loaded.panamaCity,
        cartiPort: loaded.cartiPort,
        conflictDetail: { expectedVersion: 1, currentVersion: 2 },
      },
    })
  );
  assert.ok(conflictHtml.includes('Concurrent Edit Conflict Detected'));
  assert.ok(conflictHtml.includes('Reload Latest Published Configuration'));

  const unauthorizedEsHtml = renderToStaticMarkup(
    React.createElement(SeasonalPricingManager, {
      language: 'es',
      persistentEnabledOverride: true,
      initialStateOverride: {
        status: 'unauthorized',
        errorBanner: { en: 'Unauthorized', es: 'No autorizado para editar precios.' },
      },
    })
  );
  assert.ok(unauthorizedEsHtml.includes('Se Requiere Autorización de Administrador'));
  assert.ok(unauthorizedEsHtml.includes('No autorizado para editar precios.'));

  const savedHtml = renderToStaticMarkup(
    React.createElement(SeasonalPricingManager, {
      language: 'en',
      persistentEnabledOverride: true,
      initialStateOverride: {
        status: 'ready',
        panamaCity: loaded.panamaCity,
        cartiPort: loaded.cartiPort,
        savedBanner: { versionNumber: 2, configVersion: '2026.12.v2' },
      },
    })
  );
  assert.ok(savedHtml.includes('Seasonal pricing configuration saved and published.'));
  assert.ok(savedHtml.includes('2026.12.v2'));
});

console.log('\x1b[32mAll Phase 3.2B Seasonal Pricing Admin UI tests passed!\x1b[0m');
