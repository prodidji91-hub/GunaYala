import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  BookingBlackoutPeriod,
  BookingRulesConfiguration,
  DatePassengerLimitRule,
  PackageBookingRuleOverride,
} from '../../src/utils/bookingRules.js';
import {
  isServerPersistentBookingRulesEnabled,
  loadAuthoritativeBookingRulesConfig,
  validateAuthoritativeBookingRulesConfig,
} from '../../src/services/bookingRulesService.js';

interface NetlifyEvent {
  httpMethod: string;
  headers: Record<string, string | undefined>;
}

export interface PublicBookingRulesDependencies {
  supabaseClient?: SupabaseClient | any;
  envOverride?: Record<string, string | undefined>;
}

/**
 * Strips all internal administrative metadata (adminReason, adminNote, audit fields)
 * and omits inactive blackouts / inactive date overrides from public responses.
 */
export function sanitizeBookingRulesForPublicResponse(
  config: BookingRulesConfiguration
): BookingRulesConfiguration {
  const cleanOverrides: Record<string, PackageBookingRuleOverride> = {};
  if (config.packageOverrides) {
    for (const [pkgId, ov] of Object.entries(config.packageOverrides)) {
      if (ov.isActive === false) continue;
      cleanOverrides[pkgId] = {
        packageId: ov.packageId,
        category: ov.category,
        isActive: true,
        allowSameDayBooking: ov.allowSameDayBooking,
        cutoffEnabled: ov.cutoffEnabled,
        dailyCutoffTimePanama: ov.dailyCutoffTimePanama ?? null,
        minAdvanceNoticeEnabled: ov.minAdvanceNoticeEnabled,
        minAdvanceNoticeDays: ov.minAdvanceNoticeDays ?? 0,
        maxPassengersEnabled: ov.maxPassengersEnabled,
        maxPassengersPerBooking: ov.maxPassengersPerBooking ?? null,
        largeGroupThreshold: ov.largeGroupThreshold ?? null,
        blockedDaysOfWeek: [...(ov.blockedDaysOfWeek || [])],
      };
    }
  }

  const cleanBlackouts: BookingBlackoutPeriod[] = (config.blackoutPeriods || [])
    .filter((b) => b.isActive)
    .map((b) => ({
      id: b.id,
      scope: b.scope,
      packageId: b.packageId || null,
      startDate: b.startDate,
      endDate: b.endDate,
      isActive: true,
      ...(b.reason && b.reason.en && b.reason.es
        ? { reason: { en: b.reason.en, es: b.reason.es } }
        : {}),
    }));

  const cleanDateLimits: DatePassengerLimitRule[] = (config.datePassengerLimits || [])
    .filter((dl) => dl.isActive)
    .map((dl) => ({
      id: dl.id,
      scope: dl.scope,
      packageId: dl.packageId || null,
      targetDate: dl.targetDate,
      maxPassengersPerBooking: dl.maxPassengersPerBooking,
      isActive: true,
    }));

  return {
    version: config.version,
    versionNumber: config.versionNumber,
    timezone: 'America/Panama',
    ...(config.generalRules ? { generalRules: { ...config.generalRules } } : {}),
    dayTour: { ...config.dayTour },
    overnight: { ...config.overnight },
    packageOverrides: cleanOverrides,
    blackoutPeriods: cleanBlackouts,
    datePassengerLimits: cleanDateLimits,
  };
}

export async function executePublicBookingRulesRequest(
  event: NetlifyEvent,
  deps: PublicBookingRulesDependencies = {}
) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=30, must-revalidate',
  };

  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: {
        ...headers,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
      body: '',
    };
  }

  if (event.httpMethod !== 'GET') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ success: false, error: 'Method Not Allowed. Use GET.' }),
    };
  }

  const envOverride = deps.envOverride;
  const persistentEnabled = isServerPersistentBookingRulesEnabled(envOverride);

  let supabaseClient = deps.supabaseClient;
  if (persistentEnabled && !supabaseClient) {
    const supabaseUrl = (envOverride?.SUPABASE_URL ?? process.env.SUPABASE_URL ?? '').trim();
    const supabaseKey = (
      envOverride?.SUPABASE_SERVICE_ROLE_KEY ??
      process.env.SUPABASE_SERVICE_ROLE_KEY ??
      ''
    ).trim();

    if (!supabaseUrl || !supabaseKey) {
      return {
        statusCode: 503,
        headers: {
          ...headers,
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
        body: JSON.stringify({
          success: false,
          persistentEnabled,
          backendPersistentEnabled: persistentEnabled,
          bookingRulesUnavailable: true,
          errorCode: 'PERSISTENT_BOOKING_RULES_UNAVAILABLE',
          error: 'Published booking rules database is not configured.',
        }),
      };
    }

    supabaseClient = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  const loaded = await loadAuthoritativeBookingRulesConfig({
    forceRefresh: true,
    authority: 'server',
    envOverride,
    supabaseClient,
  });

  if (!loaded.ok) {
    return {
      statusCode: 503,
      headers: {
        ...headers,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
      body: JSON.stringify({
        success: false,
        persistentEnabled,
        backendPersistentEnabled: persistentEnabled,
        bookingRulesUnavailable: true,
        errorCode: loaded.errorCode,
        error: loaded.error,
        userMessage: loaded.userMessage,
      }),
    };
  }

  const validation = validateAuthoritativeBookingRulesConfig(loaded.config);
  if (!validation.valid || !validation.config) {
    return {
      statusCode: 503,
      headers: {
        ...headers,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
      body: JSON.stringify({
        success: false,
        persistentEnabled,
        backendPersistentEnabled: persistentEnabled,
        bookingRulesUnavailable: true,
        errorCode: 'INVALID_PERSISTENT_BOOKING_RULES',
        error: 'Published booking rules configuration failed validation.',
      }),
    };
  }

  const safeConfig = sanitizeBookingRulesForPublicResponse(validation.config);

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      success: true,
      source: loaded.source,
      persistentEnabled: loaded.persistentEnabled,
      backendPersistentEnabled: loaded.persistentEnabled,
      config: safeConfig,
    }),
  };
}

export const handler = async (event: NetlifyEvent) => {
  return executePublicBookingRulesRequest(event);
};
