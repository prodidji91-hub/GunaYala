import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  isServerPersistentSeasonalPricingEnabled,
  loadAuthoritativeSeasonalPricingConfig,
  validateAuthoritativeSeasonalConfig,
} from '../../src/services/seasonalPricingService.js';
import { GlobalSeasonalPricingConfig, PackagePricingConfig } from '../../src/data/seasonalPricing.js';

interface NetlifyEvent {
  httpMethod: string;
  headers: Record<string, string | undefined>;
}

export interface PublicSeasonalPricingDependencies {
  supabaseClient?: SupabaseClient | any;
  envOverride?: Record<string, string | undefined>;
}

/**
 * Strips any administrative metadata before returning configuration to public visitors.
 */
export function sanitizeConfigForPublicResponse(
  config: GlobalSeasonalPricingConfig
): GlobalSeasonalPricingConfig {
  const sanitizedPackages: Record<string, PackagePricingConfig> = {};

  for (const [pkgId, pkg] of Object.entries(config.packages)) {
    sanitizedPackages[pkgId] = {
      packageId: pkg.packageId,
      currency: pkg.currency,
      normalRateDollars: pkg.normalRateDollars,
      normalRateCents: pkg.normalRateCents,
      highRateDollars: pkg.highRateCents ? Number((pkg.highRateCents / 100).toFixed(2)) : pkg.highRateDollars,
      highRateCents: pkg.highRateCents,
      taxPercent: pkg.taxPercent,
      taxRate: pkg.taxRate,
      supportsSeasonalPricing: pkg.supportsSeasonalPricing,
      periods: pkg.periods.map((p) => ({
        id: p.id,
        name: { en: p.name.en, es: p.name.es },
        startDate: p.startDate,
        endDate: p.endDate,
        isActive: Boolean(p.isActive),
      })),
    };
  }

  return {
    version: config.version,
    timezone: 'America/Panama',
    packages: sanitizedPackages,
  };
}

export async function executePublicSeasonalPricingRequest(
  event: NetlifyEvent,
  deps: PublicSeasonalPricingDependencies = {}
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
  const persistentEnabled = isServerPersistentSeasonalPricingEnabled(envOverride);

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
          pricingUnavailable: true,
          errorCode: 'PERSISTENT_PRICING_UNAVAILABLE',
          error: 'Published seasonal pricing database is not configured.',
        }),
      };
    }

    supabaseClient = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  const loaded = await loadAuthoritativeSeasonalPricingConfig({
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
        pricingUnavailable: true,
        errorCode: loaded.errorCode,
        error: loaded.error,
        userMessage: loaded.userMessage,
      }),
    };
  }

  const validation = validateAuthoritativeSeasonalConfig(loaded.config);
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
        pricingUnavailable: true,
        errorCode: 'INVALID_PERSISTENT_CONFIG',
        error: 'Published seasonal pricing configuration is invalid.',
      }),
    };
  }

  const safeConfig = sanitizeConfigForPublicResponse(validation.config);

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
  return executePublicSeasonalPricingRequest(event);
};
