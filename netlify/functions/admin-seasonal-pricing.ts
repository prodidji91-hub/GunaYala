import crypto from 'node:crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { SeasonalPeriod } from '../../src/data/seasonalPricing.js';
import { validateSeasonalPeriodsConfig } from '../../src/utils/seasonalPricing.js';
import {
  isServerPersistentSeasonalPricingEnabled,
  isStrictCalendarDateISO,
  resetSeasonalPricingServiceCache,
} from '../../src/services/seasonalPricingService.js';
import { getPanamaTodayISO } from './booking-request.js';

interface NetlifyEvent {
  httpMethod: string;
  body?: string | null;
  headers: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
}

export interface AdminSeasonalPricingDependencies {
  supabaseClient?: SupabaseClient | any;
  envOverride?: Record<string, string | undefined>;
  panamaTodayISO?: string;
}

const EDITABLE_SEASONAL_PACKAGE_IDS = new Set(['day-tour-panama-city']);

function getSafeAdminResponseHeaders(requestOrigin?: string, appUrl?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Vary': 'Origin',
  };

  // Never emit Access-Control-Allow-Origin: * on authenticated admin endpoints
  const allowedOrigins = new Set<string>([
    'https://gunayalapanama.com',
    'https://www.gunayalapanama.com',
  ]);
  if (appUrl && appUrl.trim()) {
    try {
      allowedOrigins.add(new URL(appUrl.trim()).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }

  if (requestOrigin && allowedOrigins.has(requestOrigin.trim())) {
    headers['Access-Control-Allow-Origin'] = requestOrigin.trim();
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
  }

  return headers;
}

async function authenticateQuotationAdmin(
  authHeader: string | undefined,
  supabase: any
): Promise<
  | { ok: true; adminUserId: string; adminEmail: string }
  | { ok: false; statusCode: number; error: string }
> {
  if (!authHeader || !authHeader.trim()) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Unauthorized: Administrator Bearer token is required.',
    };
  }

  const cleanToken = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!cleanToken) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Unauthorized: Invalid Authorization header format.',
    };
  }

  const { data: authData, error: authError } = await supabase.auth.getUser(cleanToken);
  if (authError || !authData?.user?.id) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Unauthorized: Invalid or expired administrator credentials.',
    };
  }

  const adminUserId = authData.user.id;
  const { data: adminRecord, error: adminError } = await supabase
    .from('quotation_admins')
    .select('user_id')
    .eq('user_id', adminUserId)
    .maybeSingle();

  if (adminError || !adminRecord?.user_id) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Forbidden: Access restricted to authorized administrators.',
    };
  }

  return {
    ok: true,
    adminUserId,
    adminEmail: authData.user.email || 'admin@gunayalapanama.com',
  };
}

interface AdminPeriodInput {
  id?: string;
  periodKey?: string | null;
  name?: { en?: string; es?: string };
  nameEn?: string;
  nameEs?: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
}

type AdminActionType =
  | 'update_rates'
  | 'create_period'
  | 'update_period'
  | 'toggle_period'
  | 'delete_period'
  | 'atomic_update';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AdminMutationBody {
  action?: AdminActionType;
  packageId?: string;
  expectedVersionNumber?: number;
  normalRateCents?: number;
  highRateCents?: number;
  taxPercent?: number;
  supportsSeasonalPricing?: boolean;
  period?: AdminPeriodInput;
  periodId?: string;
  isActive?: boolean;
  periods?: AdminPeriodInput[];
  deletedPeriodIds?: string[];
  confirmClearPeriods?: boolean;
}

function normalizePeriodInput(input: AdminPeriodInput): {
  valid: boolean;
  error?: string;
  period?: SeasonalPeriod & { periodKey?: string | null };
} {
  if (!input || typeof input !== 'object') {
    return { valid: false, error: 'Period payload must be an object.' };
  }
  const nameEn = String(input.name?.en ?? input.nameEn ?? '').trim();
  const nameEs = String(input.name?.es ?? input.nameEs ?? '').trim();
  const startDate = String(input.startDate || '').trim();
  const endDate = String(input.endDate || '').trim();

  if (!nameEn || nameEn.length > 120 || !nameEs || nameEs.length > 120) {
    return {
      valid: false,
      error: 'Period must provide non-empty bilingual names (EN and ES, max 120 chars).',
    };
  }
  if (!isStrictCalendarDateISO(startDate) || !isStrictCalendarDateISO(endDate)) {
    return {
      valid: false,
      error: `Invalid calendar date format or impossible date (${startDate}..${endDate}). Expected YYYY-MM-DD.`,
    };
  }
  if (startDate > endDate) {
    return {
      valid: false,
      error: `Period startDate (${startDate}) cannot be after endDate (${endDate}).`,
    };
  }

  let resolvedId: string;
  if (input.id !== undefined && input.id !== null && String(input.id).trim() !== '') {
    resolvedId = String(input.id).trim();
    if (!UUID_REGEX.test(resolvedId)) {
      return {
        valid: false,
        error: `Invalid period UUID "${resolvedId}".`,
      };
    }
  } else {
    resolvedId = crypto.randomUUID();
  }

  return {
    valid: true,
    period: {
      id: resolvedId,
      periodKey: input.periodKey ?? null,
      name: { en: nameEn, es: nameEs },
      startDate,
      endDate,
      isActive: typeof input.isActive === 'boolean' ? input.isActive : true,
    },
  };
}

export async function executeAdminSeasonalPricingRequest(
  event: NetlifyEvent,
  deps: AdminSeasonalPricingDependencies = {}
) {
  const envOverride = deps.envOverride;
  const appUrl = envOverride?.APP_URL ?? process.env.APP_URL;
  const requestOrigin = event.headers['origin'] || event.headers['Origin'];
  const headers = getSafeAdminResponseHeaders(requestOrigin, appUrl);

  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers,
      body: '',
    };
  }

  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(event.httpMethod)) {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ success: false, error: 'Method Not Allowed.' }),
    };
  }

  let supabase = deps.supabaseClient;
  if (!supabase) {
    const supabaseUrl = (envOverride?.SUPABASE_URL ?? process.env.SUPABASE_URL ?? '').trim();
    const supabaseServiceKey = (
      envOverride?.SUPABASE_SERVICE_ROLE_KEY ??
      process.env.SUPABASE_SERVICE_ROLE_KEY ??
      ''
    ).trim();

    if (!supabaseUrl || !supabaseServiceKey) {
      return {
        statusCode: 503,
        headers,
        body: JSON.stringify({
          success: false,
          error: 'Server database credentials are not configured.',
        }),
      };
    }

    supabase = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  // Server-side administrator authentication and quotation_admins verification
  const authHeader = event.headers['authorization'] || event.headers['Authorization'];
  const authResult = await authenticateQuotationAdmin(authHeader, supabase);
  if (!authResult.ok) {
    return {
      statusCode: authResult.statusCode,
      headers,
      body: JSON.stringify({ success: false, error: authResult.error }),
    };
  }

  const backendPersistentEnabled = isServerPersistentSeasonalPricingEnabled(envOverride);

  // 1. GET: Read full configuration (with admin metadata) and recent audit log
  if (event.httpMethod === 'GET') {
    const { data: configs, error: cfgErr } = await supabase
      .from('seasonal_pricing_config')
      .select('*')
      .order('package_id', { ascending: true });

    if (cfgErr) {
      if (!backendPersistentEnabled) {
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            persistentEnabled: false,
            backendPersistentEnabled: false,
            packages: [],
            auditLogs: [],
          }),
        };
      }
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ success: false, error: `Failed to read pricing config: ${cfgErr.message}` }),
      };
    }

    const { data: periods, error: perErr } = await supabase
      .from('seasonal_pricing_periods')
      .select('*')
      .order('start_date', { ascending: true });

    if (perErr) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ success: false, error: `Failed to read seasonal periods: ${perErr.message}` }),
      };
    }

    const { data: auditLogs } = await supabase
      .from('seasonal_pricing_audit_logs')
      .select('id, package_id, action, version_number, config_version, admin_email, created_at')
      .order('created_at', { ascending: false })
      .limit(25);

    const formattedPackages = (configs || []).map((cfg: any) => ({
      packageId: cfg.package_id,
      editable: EDITABLE_SEASONAL_PACKAGE_IDS.has(cfg.package_id),
      currency: cfg.currency,
      normalRateCents: cfg.normal_rate_cents,
      highRateCents: cfg.high_rate_cents,
      taxPercent: Number(cfg.tax_percent),
      supportsSeasonalPricing: Boolean(cfg.supports_seasonal_pricing),
      versionNumber: cfg.version_number,
      configVersion: cfg.config_version,
      updatedAt: cfg.updated_at,
      updatedByEmail: cfg.updated_by_email || null,
      periods: (periods || [])
        .filter((p: any) => p.package_id === cfg.package_id)
        .map((p: any) => ({
          id: p.id,
          periodKey: p.period_key || null,
          name: { en: p.name_en, es: p.name_es },
          startDate: p.start_date,
          endDate: p.end_date,
          isActive: Boolean(p.is_active),
          updatedAt: p.updated_at,
        })),
    }));

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        persistentEnabled: backendPersistentEnabled,
        backendPersistentEnabled,
        packages: formattedPackages,
        auditLogs: auditLogs || [],
      }),
    };
  }

  // 2. Mutations: POST / PUT / PATCH / DELETE
  if (!backendPersistentEnabled) {
    return {
      statusCode: 503,
      headers,
      body: JSON.stringify({
        success: false,
        backendPersistenceDisabled: true,
        persistentEnabled: false,
        backendPersistentEnabled: false,
        error:
          'Persistent seasonal pricing backend is disabled (ENABLE_PERSISTENT_SEASONAL_PRICING is not set to true). Live changes cannot be saved.',
      }),
    };
  }

  let body: AdminMutationBody;
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body || '{}') : (event.body as any) || {};
  } catch {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ success: false, error: 'Invalid JSON request body.' }),
    };
  }

  const packageId = String(body.packageId || 'day-tour-panama-city').trim();
  if (!EDITABLE_SEASONAL_PACKAGE_IDS.has(packageId)) {
    return {
      statusCode: 403,
      headers,
      body: JSON.stringify({
        success: false,
        error: `Package "${packageId}" pricing is locked and cannot be modified through seasonal pricing endpoints.`,
      }),
    };
  }

  const expectedVersionNumber = body.expectedVersionNumber;
  if (
    typeof expectedVersionNumber !== 'number' ||
    !Number.isInteger(expectedVersionNumber) ||
    expectedVersionNumber < 1
  ) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({
        success: false,
        error: 'expectedVersionNumber (positive integer) is required for concurrency protection.',
      }),
    };
  }

  // Load current package row & existing periods
  const { data: currentPkg, error: pkgFetchErr } = await supabase
    .from('seasonal_pricing_config')
    .select('*')
    .eq('package_id', packageId)
    .maybeSingle();

  if (pkgFetchErr || !currentPkg) {
    return {
      statusCode: 404,
      headers,
      body: JSON.stringify({
        success: false,
        error: pkgFetchErr?.message || `Pricing configuration for "${packageId}" not found.`,
      }),
    };
  }

  if (currentPkg.version_number !== expectedVersionNumber) {
    return {
      statusCode: 409,
      headers,
      body: JSON.stringify({
        success: false,
        versionConflict: true,
        error: `Concurrent update conflict: expected version ${expectedVersionNumber}, but current version is ${currentPkg.version_number}. Reload the latest configuration before saving.`,
        currentVersionNumber: currentPkg.version_number,
        currentConfigVersion: currentPkg.config_version,
      }),
    };
  }

  const { data: currentPeriodRows, error: curPeriodsErr } = await supabase
    .from('seasonal_pricing_periods')
    .select('*')
    .eq('package_id', packageId)
    .order('start_date', { ascending: true });

  if (curPeriodsErr) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        success: false,
        error: `Failed to fetch existing seasonal periods: ${curPeriodsErr.message}`,
      }),
    };
  }

  const currentPeriods: Array<SeasonalPeriod & { periodKey?: string | null }> = (
    currentPeriodRows || []
  ).map((r: any) => ({
    id: r.id,
    periodKey: r.period_key || null,
    name: { en: r.name_en, es: r.name_es },
    startDate: r.start_date,
    endDate: r.end_date,
    isActive: Boolean(r.is_active),
  }));

  // Resolve action
  const action: AdminActionType =
    body.action ||
    (event.httpMethod === 'DELETE'
      ? 'delete_period'
      : event.httpMethod === 'POST'
      ? 'create_period'
      : event.httpMethod === 'PATCH'
      ? 'toggle_period'
      : 'atomic_update');

  let nextNormalRateCents = currentPkg.normal_rate_cents;
  let nextHighRateCents = currentPkg.high_rate_cents;
  let nextTaxPercent = Number(currentPkg.tax_percent);
  let nextSupportsSeasonal = Boolean(currentPkg.supports_seasonal_pricing);
  let nextPeriods = [...currentPeriods];
  let rpcPeriodsPayload: Array<SeasonalPeriod & { periodKey?: string | null }> | null = null;
  let deletePeriodIds: string[] = [];
  const panamaToday = deps.panamaTodayISO || getPanamaTodayISO();

  if (action === 'update_rates' || action === 'atomic_update') {
    if (body.normalRateCents !== undefined) {
      if (!Number.isInteger(body.normalRateCents) || body.normalRateCents < 100 || body.normalRateCents > 10_000_000) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: 'normalRateCents must be an integer between 100 ($1.00) and 10,000,000.',
          }),
        };
      }
      nextNormalRateCents = body.normalRateCents;
    }

    if (body.highRateCents !== undefined) {
      if (!Number.isInteger(body.highRateCents) || body.highRateCents < 100 || body.highRateCents > 10_000_000) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: 'highRateCents must be an integer between 100 ($1.00) and 10,000,000.',
          }),
        };
      }
      nextHighRateCents = body.highRateCents;
    }

    // Protect Panama City 7.00% ITBMS tax rate and seasonal flag against administrative tampering
    if (body.taxPercent !== undefined) {
      const parsedTax = Number(body.taxPercent);
      if (!Number.isFinite(parsedTax) || Number(parsedTax.toFixed(2)) !== 7) {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({
            success: false,
            error: 'Tax percentage for day-tour-panama-city is protected at 7.00% ITBMS and cannot be altered.',
          }),
        };
      }
      nextTaxPercent = 7;
    }

    if (body.supportsSeasonalPricing !== undefined) {
      if (body.supportsSeasonalPricing !== true) {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({
            success: false,
            error: 'supportsSeasonalPricing for day-tour-panama-city is locked to true.',
          }),
        };
      }
      nextSupportsSeasonal = true;
    }

    // Validate explicit deletedPeriodIds if supplied
    if (body.deletedPeriodIds !== undefined) {
      if (!Array.isArray(body.deletedPeriodIds)) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: 'deletedPeriodIds must be an array of period UUIDs.',
          }),
        };
      }
      const seenDeletes = new Set<string>();
      for (const rawDelId of body.deletedPeriodIds) {
        const delId = String(rawDelId || '').trim();
        if (!UUID_REGEX.test(delId)) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Invalid UUID "${delId}" in deletedPeriodIds.`,
            }),
          };
        }
        if (seenDeletes.has(delId)) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Duplicate period ID "${delId}" in deletedPeriodIds.`,
            }),
          };
        }
        const target = currentPeriods.find((p) => p.id === delId);
        if (!target) {
          return {
            statusCode: 404,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Period "${delId}" in deletedPeriodIds does not belong to package "${packageId}" or does not exist.`,
            }),
          };
        }
        if (target.isActive && target.startDate <= panamaToday) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Cannot delete active past or current seasonal period "${target.name.en}" (${target.startDate}..${target.endDate}). Deactivate it first.`,
            }),
          };
        }
        seenDeletes.add(delId);
        deletePeriodIds.push(delId);
      }
    }

    if (action === 'atomic_update' && Array.isArray(body.periods)) {
      const normalizedList: Array<SeasonalPeriod & { periodKey?: string | null }> = [];
      const seenIncomingIds = new Set<string>();
      const deleteSet = new Set(deletePeriodIds);

      for (const rawP of body.periods) {
        const res = normalizePeriodInput(rawP);
        if (!res.valid || !res.period) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({ success: false, error: res.error }),
          };
        }
        if (seenIncomingIds.has(res.period.id)) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Duplicate period ID "${res.period.id}" in periods submission.`,
            }),
          };
        }
        if (deleteSet.has(res.period.id)) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Period ID "${res.period.id}" cannot appear in both periods and deletedPeriodIds.`,
            }),
          };
        }
        seenIncomingIds.add(res.period.id);
        normalizedList.push(res.period);
      }

      if (normalizedList.length === 0) {
        if (currentPeriods.length > 0 && !body.confirmClearPeriods) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              requiresClearConfirmation: true,
              error:
                'Clearing all seasonal periods requires explicit confirmation (confirmClearPeriods: true).',
            }),
          };
        }
        for (const curP of currentPeriods) {
          if (curP.isActive && curP.startDate <= panamaToday) {
            return {
              statusCode: 400,
              headers,
              body: JSON.stringify({
                success: false,
                error: `Cannot clear active past or current seasonal period "${curP.name.en}". Deactivate it first.`,
              }),
            };
          }
        }
        nextPeriods = [];
        rpcPeriodsPayload = [];
      } else {
        // Omission safety: any existing persisted period missing from non-empty body.periods
        // MUST be explicitly declared in deletedPeriodIds (prevents accidental wipe on partial payload)
        const omittedExistingIds = currentPeriods
          .filter((cp) => !seenIncomingIds.has(cp.id))
          .map((cp) => cp.id);
        const undeclaredOmissions = omittedExistingIds.filter((id) => !deleteSet.has(id));
        if (undeclaredOmissions.length > 0) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Omitted existing seasonal period(s) (${undeclaredOmissions.join(', ')}) cannot be deleted implicitly. Include explicit IDs in deletedPeriodIds to delete.`,
            }),
          };
        }

        // Apply explicit deletions + upserts to construct full post-mutation list for overlap check & response
        const mergedMap = new Map<string, SeasonalPeriod & { periodKey?: string | null }>();
        for (const cp of currentPeriods) {
          if (!deleteSet.has(cp.id)) {
            mergedMap.set(cp.id, cp);
          }
        }
        for (const np of normalizedList) {
          mergedMap.set(np.id, np);
        }
        nextPeriods = Array.from(mergedMap.values()).sort((a, b) =>
          a.startDate.localeCompare(b.startDate)
        );
        rpcPeriodsPayload = normalizedList;
      }
    } else if (deletePeriodIds.length > 0) {
      const deleteSet = new Set(deletePeriodIds);
      nextPeriods = currentPeriods.filter((p) => !deleteSet.has(p.id));
      rpcPeriodsPayload = null;
    } else {
      // Rate-only update: NEVER touch existing periods
      rpcPeriodsPayload = null;
    }
  } else if (action === 'create_period') {
    if (!body.period) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'Missing period object.' }),
      };
    }
    const res = normalizePeriodInput(body.period);
    if (!res.valid || !res.period) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: res.error }),
      };
    }
    nextPeriods.push(res.period);
    rpcPeriodsPayload = [res.period];
  } else if (action === 'update_period') {
    if (!body.period || !body.period.id) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'period.id is required for update_period.' }),
      };
    }
    const targetIdx = nextPeriods.findIndex((p) => p.id === body.period!.id);
    if (targetIdx === -1) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ success: false, error: `Period "${body.period.id}" not found.` }),
      };
    }
    const res = normalizePeriodInput(body.period);
    if (!res.valid || !res.period) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: res.error }),
      };
    }
    nextPeriods[targetIdx] = res.period;
    rpcPeriodsPayload = [res.period];
  } else if (action === 'toggle_period') {
    const targetId = body.periodId || body.period?.id;
    if (!targetId || typeof body.isActive !== 'boolean') {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          success: false,
          error: 'periodId and boolean isActive are required for toggle_period.',
        }),
      };
    }
    const targetIdx = nextPeriods.findIndex((p) => p.id === targetId);
    if (targetIdx === -1) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ success: false, error: `Period "${targetId}" not found.` }),
      };
    }
    const updatedPeriod = {
      ...nextPeriods[targetIdx],
      isActive: body.isActive,
    };
    nextPeriods[targetIdx] = updatedPeriod;
    rpcPeriodsPayload = [updatedPeriod];
  } else if (action === 'delete_period') {
    const targetId = body.periodId || body.period?.id || event.queryStringParameters?.periodId;
    if (!targetId || !UUID_REGEX.test(String(targetId).trim())) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'Valid periodId UUID is required for delete_period.' }),
      };
    }
    const cleanTargetId = String(targetId).trim();
    const target = nextPeriods.find((p) => p.id === cleanTargetId);
    if (!target) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ success: false, error: `Period "${cleanTargetId}" not found.` }),
      };
    }
    if (target.isActive && target.startDate <= panamaToday) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          success: false,
          error: 'Cannot delete an active past or currently running seasonal period. Deactivate it instead to preserve historical audit integrity.',
        }),
      };
    }
    nextPeriods = nextPeriods.filter((p) => p.id !== cleanTargetId);
    deletePeriodIds = [cleanTargetId];
    rpcPeriodsPayload = null;
  } else {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ success: false, error: `Unsupported action "${action}".` }),
    };
  }

  // Validate active period overlap & date integrity before hitting DB RPC
  const periodValidation = validateSeasonalPeriodsConfig(nextPeriods);
  if (!periodValidation.valid) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({
        success: false,
        error: periodValidation.errors.join(' '),
        errors: periodValidation.errors,
      }),
    };
  }

  const { data: rpcResult, error: rpcErr } = await supabase.rpc('save_seasonal_pricing_atomic', {
    p_package_id: packageId,
    p_expected_version_number: expectedVersionNumber,
    p_normal_rate_cents: nextNormalRateCents,
    p_high_rate_cents: nextHighRateCents,
    p_tax_percent: nextTaxPercent,
    p_supports_seasonal_pricing: nextSupportsSeasonal,
    p_periods: rpcPeriodsPayload,
    p_action: action,
    p_admin_user_id: authResult.adminUserId,
    p_admin_email: authResult.adminEmail,
    p_confirm_clear_periods: Boolean(body.confirmClearPeriods),
    p_delete_period_ids: deletePeriodIds,
  });

  if (rpcErr) {
    const msg = String(rpcErr.message || '');
    if (msg.includes('VERSION_CONFLICT')) {
      return {
        statusCode: 409,
        headers,
        body: JSON.stringify({
          success: false,
          versionConflict: true,
          error: 'Concurrent update conflict detected while saving. Please refresh and retry.',
        }),
      };
    }
    if (
      msg.includes('PROTECTED_PACKAGE') ||
      msg.includes('PROTECTED_TAX_CONFIG') ||
      msg.includes('PROTECTED_SEASONAL_FLAG') ||
      msg.includes('PERIOD_OWNERSHIP_VIOLATION')
    ) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({
          success: false,
          error: msg,
        }),
      };
    }
    if (
      msg.includes('excl_no_overlapping_active_seasonal_periods') ||
      msg.includes('DUPLICATE_') ||
      msg.includes('INVALID_') ||
      msg.includes('ACTIVE_PAST_OR_CURRENT_PERIOD_DELETE_FORBIDDEN') ||
      msg.includes('CONFIRM_CLEAR_PERIODS_REQUIRED') ||
      msg.includes('CONFLICTING_PERIOD_MUTATION')
    ) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          success: false,
          error: msg.includes('excl_no_overlapping_active_seasonal_periods')
            ? 'Active seasonal periods cannot overlap.'
            : msg,
        }),
      };
    }
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        success: false,
        error: rpcErr.message || 'Failed to persist seasonal pricing changes atomically.',
      }),
    };
  }

  resetSeasonalPricingServiceCache();

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      success: true,
      action,
      packageId,
      versionNumber: rpcResult?.versionNumber ?? expectedVersionNumber + 1,
      configVersion: rpcResult?.configVersion,
      normalRateCents: nextNormalRateCents,
      highRateCents: nextHighRateCents,
      taxPercent: nextTaxPercent,
      supportsSeasonalPricing: nextSupportsSeasonal,
      periods: nextPeriods,
    }),
  };
}

export const handler = async (event: NetlifyEvent) => {
  return executeAdminSeasonalPricingRequest(event);
};
