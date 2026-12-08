/**
 * Guna Yala Panama Travel — Authoritative Seasonal Pricing Service
 *
 * Unified client & server loader, validator, cache manager, and stale-pricing
 * protection layer for persistent seasonal pricing configuration.
 *
 * CRITICAL BEHAVIOR:
 * - Preserves Phase 3.1 static configuration when persistent seasonal pricing is
 *   NOT explicitly enabled (`ENABLE_PERSISTENT_SEASONAL_PRICING !== 'true'`).
 * - When persistent seasonal pricing IS explicitly enabled, NEVER silently falls
 *   back to hardcoded prices on database/network/validation errors. Instead returns
 *   an explicit unavailable result so payment transactions cannot use wrong rates.
 */

import {
  AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  GlobalSeasonalPricingConfig,
  PackagePricingConfig,
  SeasonalPeriod,
} from '../data/seasonalPricing';
import {
  calculateSeasonalDayTourPricing,
  SeasonalPricingResult,
  validateSeasonalPeriodsConfig,
} from '../utils/seasonalPricing';

export interface BilingualErrorMessage {
  en: string;
  es: string;
}

export interface SeasonalPricingLoadSuccess {
  ok: true;
  persistentEnabled: boolean;
  source: 'static_phase_3_1' | 'persistent_database' | 'persistent_cache';
  config: GlobalSeasonalPricingConfig;
  version: string;
  loadedAtISO: string;
}

export interface SeasonalPricingLoadFailure {
  ok: false;
  persistentEnabled: true;
  source: 'unavailable';
  errorCode:
    | 'PERSISTENT_PRICING_UNAVAILABLE'
    | 'INVALID_PERSISTENT_CONFIG'
    | 'MISSING_PACKAGE_CONFIG'
    | 'PERSISTENT_PRICING_MISMATCH';
  mismatchDetected?: boolean;
  error: string;
  userMessage: BilingualErrorMessage;
}

export type SeasonalPricingLoadResult =
  | SeasonalPricingLoadSuccess
  | SeasonalPricingLoadFailure;

export interface SeasonalPricingLoadOptions {
  forceRefresh?: boolean;
  cacheTtlMs?: number;
  envOverride?: Record<string, string | undefined>;
  authority?: 'auto' | 'server' | 'frontend';
  fetchFn?: typeof fetch;
  apiEndpoint?: string;
  supabaseClient?: any;
  nowMs?: number;
}

interface CacheEntry {
  config: GlobalSeasonalPricingConfig;
  loadedAtMs: number;
  loadedAtISO: string;
}

let inMemoryConfigCache: CacheEntry | null = null;
const DEFAULT_CACHE_TTL_MS = 60_000;

export function resetSeasonalPricingServiceCache(): void {
  inMemoryConfigCache = null;
}

/**
 * Server-only persistent seasonal pricing activation check.
 * Depends EXCLUSIVELY on server-side ENABLE_PERSISTENT_SEASONAL_PRICING.
 * Never reads or falls back to VITE_ENABLE_PERSISTENT_SEASONAL_PRICING.
 */
export function isServerPersistentSeasonalPricingEnabled(
  envOverride?: Record<string, string | undefined>
): boolean {
  if (envOverride && envOverride.ENABLE_PERSISTENT_SEASONAL_PRICING !== undefined) {
    return envOverride.ENABLE_PERSISTENT_SEASONAL_PRICING === 'true';
  }
  if (typeof process !== 'undefined' && process.env && process.env.ENABLE_PERSISTENT_SEASONAL_PRICING !== undefined) {
    return process.env.ENABLE_PERSISTENT_SEASONAL_PRICING === 'true';
  }
  return false;
}

/**
 * Frontend-only persistent seasonal pricing activation check.
 * Reads VITE_ENABLE_PERSISTENT_SEASONAL_PRICING exclusively.
 */
export function isFrontendPersistentSeasonalPricingEnabled(
  envOverride?: Record<string, string | undefined>
): boolean {
  if (envOverride && envOverride.VITE_ENABLE_PERSISTENT_SEASONAL_PRICING !== undefined) {
    return envOverride.VITE_ENABLE_PERSISTENT_SEASONAL_PRICING === 'true';
  }
  if (typeof process !== 'undefined' && process.env && process.env.VITE_ENABLE_PERSISTENT_SEASONAL_PRICING !== undefined) {
    return process.env.VITE_ENABLE_PERSISTENT_SEASONAL_PRICING === 'true';
  }
  if (typeof import.meta !== 'undefined' && (import.meta as any).env) {
    return (import.meta as any).env.VITE_ENABLE_PERSISTENT_SEASONAL_PRICING === 'true';
  }
  return false;
}

/**
 * Shared persistent seasonal pricing flag resolution:
 * - Server flag ENABLE_PERSISTENT_SEASONAL_PRICING ALWAYS takes strict precedence.
 * - Explicit server-side "false" can NEVER be overridden by a VITE_* variable.
 * - Only falls back to VITE_* when no server flag is defined (browser/frontend runtime).
 */
export function isPersistentSeasonalPricingEnabled(
  envOverride?: Record<string, string | undefined>
): boolean {
  if (envOverride && envOverride.ENABLE_PERSISTENT_SEASONAL_PRICING !== undefined) {
    return envOverride.ENABLE_PERSISTENT_SEASONAL_PRICING === 'true';
  }
  if (
    typeof process !== 'undefined' &&
    process.env &&
    process.env.ENABLE_PERSISTENT_SEASONAL_PRICING !== undefined
  ) {
    return process.env.ENABLE_PERSISTENT_SEASONAL_PRICING === 'true';
  }
  return isFrontendPersistentSeasonalPricingEnabled(envOverride);
}

/**
 * Strict UTC round-trip calendar validation (rejects e.g. 2027-02-30 or 2027-13-01).
 */
export function isStrictCalendarDateISO(dateStr: string): boolean {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [yStr, mStr, dStr] = dateStr.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  const day = parseInt(dStr, 10);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Validates full GlobalSeasonalPricingConfig shape, rates, taxes, and non-overlapping active periods.
 */
export function validateAuthoritativeSeasonalConfig(
  rawConfig: unknown
): { valid: boolean; errors: string[]; config?: GlobalSeasonalPricingConfig } {
  const errors: string[] = [];

  if (!rawConfig || typeof rawConfig !== 'object') {
    return { valid: false, errors: ['Seasonal pricing configuration payload is missing or invalid.'] };
  }

  const candidate = rawConfig as Partial<GlobalSeasonalPricingConfig>;

  if (!candidate.version || typeof candidate.version !== 'string' || !candidate.version.trim()) {
    errors.push('Configuration version is required.');
  }

  if (candidate.timezone !== 'America/Panama') {
    errors.push('Configuration timezone must be America/Panama.');
  }

  if (!candidate.packages || typeof candidate.packages !== 'object') {
    errors.push('Packages configuration map is required.');
    return { valid: false, errors };
  }

  const normalizedPackages: Record<string, PackagePricingConfig> = {};
  const pkgEntries = Object.entries(candidate.packages);
  if (pkgEntries.length === 0) {
    errors.push('At least one package pricing configuration is required.');
  }

  for (const [key, pkg] of pkgEntries) {
    if (!pkg || typeof pkg !== 'object') {
      errors.push(`Package "${key}" configuration is invalid.`);
      continue;
    }

    const pkgId = String(pkg.packageId || key).trim();
    if (!pkgId) {
      errors.push('Package configuration missing packageId.');
      continue;
    }

    if (pkg.currency !== 'USD') {
      errors.push(`Package "${pkgId}" must use currency USD.`);
    }

    if (
      !Number.isInteger(pkg.normalRateCents) ||
      pkg.normalRateCents < 100 ||
      pkg.normalRateCents > 10_000_000
    ) {
      errors.push(`Package "${pkgId}" has invalid normalRateCents (${pkg.normalRateCents}).`);
    }

    if (
      !Number.isInteger(pkg.highRateCents) ||
      pkg.highRateCents < 100 ||
      pkg.highRateCents > 10_000_000
    ) {
      errors.push(`Package "${pkgId}" has invalid highRateCents (${pkg.highRateCents}).`);
    }

    const taxPercent = Number(pkg.taxPercent);
    if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 100) {
      errors.push(`Package "${pkgId}" has invalid taxPercent (${pkg.taxPercent}).`);
    }

    if (typeof pkg.supportsSeasonalPricing !== 'boolean') {
      errors.push(`Package "${pkgId}" missing boolean supportsSeasonalPricing.`);
    }

    const periods = Array.isArray(pkg.periods) ? pkg.periods : [];
    const normalizedPeriods: SeasonalPeriod[] = [];

    for (const p of periods) {
      if (!p || typeof p !== 'object') {
        errors.push(`Package "${pkgId}" contains invalid period entry.`);
        continue;
      }
      const nameEn = String(p.name?.en || '').trim();
      const nameEs = String(p.name?.es || '').trim();
      if (!nameEn || !nameEs) {
        errors.push(`Period "${p.id || 'unknown'}" in "${pkgId}" must define bilingual EN/ES names.`);
      }
      if (!isStrictCalendarDateISO(p.startDate) || !isStrictCalendarDateISO(p.endDate)) {
        errors.push(
          `Period "${p.id || nameEn || 'unknown'}" in "${pkgId}" contains invalid calendar date (${p.startDate}..${p.endDate}).`
        );
      }
      normalizedPeriods.push({
        id: String(p.id || `${pkgId}-${p.startDate}-${p.endDate}`),
        name: { en: nameEn, es: nameEs },
        startDate: p.startDate,
        endDate: p.endDate,
        isActive: Boolean(p.isActive),
      });
    }

    const periodValidation = validateSeasonalPeriodsConfig(normalizedPeriods);
    if (!periodValidation.valid) {
      errors.push(...periodValidation.errors);
    }

    normalizedPackages[pkgId] = {
      packageId: pkgId,
      currency: 'USD',
      normalRateCents: pkg.normalRateCents,
      normalRateDollars: Number((pkg.normalRateCents / 100).toFixed(2)),
      highRateCents: pkg.highRateCents,
      highRateDollars: Number((pkg.highRateCents / 100).toFixed(2)),
      taxPercent,
      taxRate: Number((taxPercent / 100).toFixed(4)),
      supportsSeasonalPricing: Boolean(pkg.supportsSeasonalPricing),
      versionNumber: typeof pkg.versionNumber === 'number' ? pkg.versionNumber : 1,
      configVersion: pkg.configVersion || String(candidate.version).trim(),
      periods: normalizedPeriods,
    };
  }

  if (!normalizedPackages['day-tour-panama-city']) {
    errors.push('Authoritative configuration missing required day-tour-panama-city package.');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    config: {
      version: String(candidate.version).trim(),
      versionNumber:
        typeof candidate.versionNumber === 'number' ? candidate.versionNumber : undefined,
      timezone: 'America/Panama',
      packages: normalizedPackages,
    },
  };
}

function unavailableResult(
  errorCode: SeasonalPricingLoadFailure['errorCode'],
  detail: string,
  mismatchDetected: boolean = false
): SeasonalPricingLoadFailure {
  return {
    ok: false,
    persistentEnabled: true,
    source: 'unavailable',
    errorCode,
    ...(mismatchDetected ? { mismatchDetected: true } : {}),
    error: detail,
    userMessage: mismatchDetected
      ? {
          en: 'Live seasonal pricing is temporarily paused due to a system configuration mismatch. Online checkout is locked—please refresh or contact Petra on WhatsApp.',
          es: 'Las tarifas de temporada en vivo están pausadas temporalmente por una discordancia de configuración del sistema. El pago en línea está bloqueado; contacte a Petra por WhatsApp.',
        }
      : {
          en: 'Published seasonal rates are temporarily unavailable for verification. Online checkout is paused to protect pricing accuracy—please refresh or contact Petra on WhatsApp.',
          es: 'Las tarifas de temporada publicadas no pudieron verificarse en este momento. El pago en línea está pausado para proteger la exactitud del precio; por favor actualice o contacte a Petra por WhatsApp.',
        },
  };
}

/**
 * Loads seasonal pricing configuration safely:
 * - Static Phase 3.1 when persistent pricing is NOT enabled.
 * - Authoritative Supabase / API endpoint when persistent pricing IS enabled,
 *   returning explicit failure (never silent hardcoded fallback) on any error or mismatch.
 */
export async function loadAuthoritativeSeasonalPricingConfig(
  options: SeasonalPricingLoadOptions = {}
): Promise<SeasonalPricingLoadResult> {
  const nowMs = options.nowMs ?? Date.now();
  const nowISO = new Date(nowMs).toISOString();
  const authority = options.authority || 'auto';
  const persistentEnabled =
    authority === 'server'
      ? isServerPersistentSeasonalPricingEnabled(options.envOverride)
      : authority === 'frontend'
      ? isFrontendPersistentSeasonalPricingEnabled(options.envOverride)
      : isPersistentSeasonalPricingEnabled(options.envOverride);

  if (!persistentEnabled) {
    return {
      ok: true,
      persistentEnabled: false,
      source: 'static_phase_3_1',
      config: AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
      version: AUTHORITATIVE_SEASONAL_PRICING_CONFIG.version,
      loadedAtISO: nowISO,
    };
  }

  const ttlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  if (
    !options.forceRefresh &&
    inMemoryConfigCache &&
    nowMs - inMemoryConfigCache.loadedAtMs < ttlMs
  ) {
    return {
      ok: true,
      persistentEnabled: true,
      source: 'persistent_cache',
      config: inMemoryConfigCache.config,
      version: inMemoryConfigCache.config.version,
      loadedAtISO: inMemoryConfigCache.loadedAtISO,
    };
  }

  try {
    let rawPayload: unknown = null;

    if (options.supabaseClient) {
      if (typeof options.supabaseClient.rpc === 'function') {
        const { data, error } = await options.supabaseClient.rpc(
          'get_published_seasonal_pricing'
        );
        if (error) {
          return unavailableResult(
            'PERSISTENT_PRICING_UNAVAILABLE',
            `Failed to load published seasonal pricing from database: ${error.message}`
          );
        }
        rawPayload = data;
      } else {
        return unavailableResult(
          'PERSISTENT_PRICING_UNAVAILABLE',
          'Supabase client does not support RPC loading.'
        );
      }
    } else {
      const fetchImpl = options.fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
      if (!fetchImpl) {
        return unavailableResult(
          'PERSISTENT_PRICING_UNAVAILABLE',
          'No HTTP fetch implementation available to load published seasonal pricing.'
        );
      }

      const endpoint = options.apiEndpoint || '/api/seasonal-pricing';
      const actualFetch = fetchImpl === (typeof window !== 'undefined' ? window.fetch : fetch) && typeof window !== 'undefined' ? window.fetch.bind(window) : (fetchImpl || fetch);
      const response = await actualFetch(endpoint, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        return unavailableResult(
          'PERSISTENT_PRICING_UNAVAILABLE',
          `Published pricing endpoint returned HTTP ${response.status}.`
        );
      }

      const contentType = response.headers?.get?.('content-type') || '';
      if (contentType && !contentType.toLowerCase().includes('application/json')) {
        return unavailableResult(
          'PERSISTENT_PRICING_UNAVAILABLE',
          'Published pricing endpoint returned non-JSON response.'
        );
      }

      const body = await response.json();
      const backendFlag = body?.backendPersistentEnabled ?? body?.persistentEnabled;
      if (backendFlag === false) {
        inMemoryConfigCache = null;
        return unavailableResult(
          'PERSISTENT_PRICING_MISMATCH',
          'Frontend expects persistent seasonal pricing, but the backend reports ENABLE_PERSISTENT_SEASONAL_PRICING is disabled.',
          true
        );
      }
      rawPayload = body?.config ?? body;
    }

    const validation = validateAuthoritativeSeasonalConfig(rawPayload);
    if (!validation.valid || !validation.config) {
      inMemoryConfigCache = null;
      return unavailableResult(
        'INVALID_PERSISTENT_CONFIG',
        `Loaded seasonal pricing configuration failed validation: ${validation.errors.join('; ')}`
      );
    }

    inMemoryConfigCache = {
      config: validation.config,
      loadedAtMs: nowMs,
      loadedAtISO: nowISO,
    };

    return {
      ok: true,
      persistentEnabled: true,
      source: 'persistent_database',
      config: validation.config,
      version: validation.config.version,
      loadedAtISO: nowISO,
    };
  } catch (err: any) {
    return unavailableResult(
      'PERSISTENT_PRICING_UNAVAILABLE',
      err?.message || 'Unexpected failure loading published seasonal pricing configuration.'
    );
  }
}

export async function refreshAuthoritativeSeasonalPricingConfig(
  options: Omit<SeasonalPricingLoadOptions, 'forceRefresh'> = {}
): Promise<SeasonalPricingLoadResult> {
  return loadAuthoritativeSeasonalPricingConfig({ ...options, forceRefresh: true });
}

/**
 * Checks whether a client-submitted pricing config version matches the authoritative version.
 */
export function verifyPublishedPricingVersion(
  submittedConfigVersion: string | null | undefined,
  authoritativeConfig: GlobalSeasonalPricingConfig
): { matches: boolean; isStale: boolean; expectedVersion: string } {
  const expectedVersion = authoritativeConfig.version;
  if (!submittedConfigVersion || !submittedConfigVersion.trim()) {
    return { matches: true, isStale: false, expectedVersion };
  }
  const matches = submittedConfigVersion.trim() === expectedVersion;
  return {
    matches,
    isStale: !matches,
    expectedVersion,
  };
}

/**
 * Authoritative price calculation helper requiring an explicitly resolved config.
 */
export function calculateSeasonalPriceWithConfig(params: {
  packageId: string;
  adults: number;
  children?: number;
  travelDateISO?: string | null;
  config: GlobalSeasonalPricingConfig;
}): SeasonalPricingResult {
  const validation = validateAuthoritativeSeasonalConfig(params.config);
  if (!validation.valid || !validation.config) {
    throw new Error(`Invalid pricing configuration: ${validation.errors.join('; ')}`);
  }
  if (!validation.config.packages[params.packageId]) {
    throw new Error(`Package "${params.packageId}" not found in published pricing configuration.`);
  }
  return calculateSeasonalDayTourPricing({
    packageId: params.packageId,
    adults: params.adults,
    children: params.children,
    travelDateISO: params.travelDateISO,
    config: validation.config,
  });
}

export interface DayTourPackageStartingRates {
  packageId: string;
  normalRateCents: number;
  normalRateDollars: number;
  highRateCents: number;
  highRateDollars: number;
  taxPercent: number;
  singleTravelerNormalTotalCents: number;
  singleTravelerNormalTotalDollars: number;
  singleTravelerHighTotalCents: number;
  singleTravelerHighTotalDollars: number;
  supportsSeasonalPricing: boolean;
  hasActiveSeasonalPeriods: boolean;
  startingBaseRateDollars: number;
  startingTotalWithTaxDollars: number;
}

/**
 * Computes consistent starting rates and 1-person tax-inclusive totals from an authoritative
 * GlobalSeasonalPricingConfig so every public card, landing page, modal, and planner uses one source.
 */
export function getAuthoritativeDayTourStartingRates(
  config: GlobalSeasonalPricingConfig,
  packageId: string = 'day-tour-panama-city'
): DayTourPackageStartingRates {
  const pkgCfg =
    config.packages[packageId] ||
    AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages[packageId] ||
    AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'];

  const normalRateCents = Math.round(pkgCfg.normalRateCents);
  const normalRateDollars = Number((normalRateCents / 100).toFixed(2));
  const highRateCents = Math.round(pkgCfg.highRateCents);
  const highRateDollars = Number((highRateCents / 100).toFixed(2));
  const taxPercent = Number(pkgCfg.taxPercent || 0);

  const singleNormalTaxCents = Math.round((normalRateCents * taxPercent) / 100);
  const singleTravelerNormalTotalCents = normalRateCents + singleNormalTaxCents;
  const singleTravelerNormalTotalDollars = Number((singleTravelerNormalTotalCents / 100).toFixed(2));

  const singleHighTaxCents = Math.round((highRateCents * taxPercent) / 100);
  const singleTravelerHighTotalCents = highRateCents + singleHighTaxCents;
  const singleTravelerHighTotalDollars = Number((singleTravelerHighTotalCents / 100).toFixed(2));

  const hasActiveSeasonalPeriods =
    Boolean(pkgCfg.supportsSeasonalPricing) &&
    Array.isArray(pkgCfg.periods) &&
    pkgCfg.periods.some((p) => p.isActive);

  const startingBaseRateDollars = Math.min(normalRateDollars, highRateDollars);
  const startingTotalWithTaxDollars = Math.min(
    singleTravelerNormalTotalDollars,
    singleTravelerHighTotalDollars
  );

  return {
    packageId: pkgCfg.packageId,
    normalRateCents,
    normalRateDollars,
    highRateCents,
    highRateDollars,
    taxPercent,
    singleTravelerNormalTotalCents,
    singleTravelerNormalTotalDollars,
    singleTravelerHighTotalCents,
    singleTravelerHighTotalDollars,
    supportsSeasonalPricing: Boolean(pkgCfg.supportsSeasonalPricing),
    hasActiveSeasonalPeriods,
    startingBaseRateDollars,
    startingTotalWithTaxDollars,
  };
}

export interface DayTourPublicRateDisplay {
  status: 'static' | 'loading' | 'unavailable' | 'live';
  rates: DayTourPackageStartingRates | null;
  portRates: DayTourPackageStartingRates | null;
  headline: string;
  subline: string;
  shortPill: string;
  catalogSubtitle: string;
  catalogCardSnippet: string;
  islandsCrossLink: string;
  portHeadline: string;
}

function formatCompactDollar(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
}

/**
 * Formats bilingual public rate copy for Day Tours across catalog, landing pages,
 * package details, and cross-links.
 * - Preserves Phase 3.1 static text when persistentPricingEnabled === false.
 * - Shows explicit loading / unavailable messages (NEVER hardcoded $145) when
 *   persistentPricingEnabled === true and config is not yet loaded or failed/mismatched.
 */
export function getDayTourPublicRateDisplay(params: {
  lang: 'en' | 'es';
  persistentPricingEnabled: boolean;
  isLoadingPricing: boolean;
  pricingUnavailable: boolean;
  pricingConfig: GlobalSeasonalPricingConfig | null;
}): DayTourPublicRateDisplay {
  const isEs = params.lang === 'es';

  if (!params.persistentPricingEnabled) {
    const staticRates = getAuthoritativeDayTourStartingRates(
      AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
      'day-tour-panama-city'
    );
    const staticPort = getAuthoritativeDayTourStartingRates(
      AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
      'day-tour-port'
    );
    return {
      status: 'static',
      rates: staticRates,
      portRates: staticPort,
      headline: isEs
        ? 'Desde USD 145 por persona (+ 7% ITBMS)'
        : 'From USD 145 per person (+ 7% ITBMS)',
      subline: isEs
        ? 'Incluye transporte compartido 4x4 ida y vuelta desde Ciudad de Panamá · Pueden aplicar tarifas de temporada según la fecha de su viaje'
        : 'Includes round-trip shared 4x4 transport from Panama City · Seasonal rates may apply depending on your travel date',
      shortPill: isEs
        ? 'Ciudad de Panamá (Desde $145 + 7%)'
        : 'Panama City (From $145 + 7%)',
      catalogSubtitle: isEs
        ? 'Salidas garantizadas desde Ciudad de Panamá (desde USD 145 + 7% ITBMS; aplican tarifas de temporada según fecha) o embarque directo en Puerto Cartí ($69).'
        : 'Guaranteed departures from Panama City (from USD 145 + 7% ITBMS; seasonal rates may apply depending on travel date) or direct boarding at Cartí Port ($69).',
      catalogCardSnippet: isEs
        ? 'Ciudad de Panamá (desde USD 145 + 7% ITBMS) o Puerto Cartí ($69).'
        : 'Panama City (from USD 145 + 7% ITBMS) or Cartí Port ($69).',
      islandsCrossLink: isEs
        ? '¿Prefieres un pasadía de un día? Desde USD 145 (+ 7% ITBMS, según temporada) desde Ciudad de Panamá o USD 69 desde Puerto Cartí.'
        : 'Prefer a single-day trip? Day Tours start from USD 145 (+ 7% tax / ITBMS, seasonal rates may apply) from Panama City or USD 69 from Cartí Port.',
      portHeadline: isEs ? 'USD 69 por persona' : 'USD 69 per person',
    };
  }

  if (params.isLoadingPricing) {
    return {
      status: 'loading',
      rates: null,
      portRates: null,
      headline: isEs ? 'Cargando tarifas vigentes...' : 'Loading current seasonal rates...',
      subline: isEs
        ? 'Verificando tarifas publicadas para Ciudad de Panamá...'
        : 'Verifying published seasonal rates from Panama City...',
      shortPill: isEs ? 'Ciudad de Panamá (Cargando...)' : 'Panama City (Loading...)',
      catalogSubtitle: isEs
        ? 'Salidas garantizadas desde Ciudad de Panamá (cargando tarifas vigentes...) o embarque directo en Puerto Cartí ($69).'
        : 'Guaranteed departures from Panama City (loading current seasonal rates...) or direct boarding at Cartí Port ($69).',
      catalogCardSnippet: isEs
        ? 'Ciudad de Panamá (cargando tarifa...) o Puerto Cartí ($69).'
        : 'Panama City (loading rate...) or Cartí Port ($69).',
      islandsCrossLink: isEs
        ? '¿Prefieres un pasadía de un día? Cargando tarifas vigentes desde Ciudad de Panamá, o USD 69 desde Puerto Cartí.'
        : 'Prefer a single-day trip? Loading current Panama City Day Tour rates, or USD 69 from Cartí Port.',
      portHeadline: isEs ? 'USD 69 por persona' : 'USD 69 per person',
    };
  }

  if (params.pricingUnavailable || !params.pricingConfig) {
    return {
      status: 'unavailable',
      rates: null,
      portRates: null,
      headline: isEs
        ? 'Tarifas por temporada temporalmente no disponibles'
        : 'Seasonal rates temporarily unavailable',
      subline: isEs
        ? 'Las tarifas vigentes no pudieron verificarse en este momento. Contacte a Petra por WhatsApp.'
        : 'Published rates could not be verified right now. Please contact Petra on WhatsApp.',
      shortPill: isEs
        ? 'Ciudad de Panamá (Tarifa no disponible)'
        : 'Panama City (Rate unavailable)',
      catalogSubtitle: isEs
        ? 'Salidas desde Ciudad de Panamá (tarifas por temporada temporalmente no disponibles) o embarque directo en Puerto Cartí ($69).'
        : 'Departures from Panama City (seasonal rates temporarily unavailable) or direct boarding at Cartí Port ($69).',
      catalogCardSnippet: isEs
        ? 'Ciudad de Panamá (tarifas no disponibles) o Puerto Cartí ($69).'
        : 'Panama City (rates unavailable) or Cartí Port ($69).',
      islandsCrossLink: isEs
        ? '¿Prefieres un pasadía de un día? Tarifas por temporada temporalmente no disponibles desde Ciudad de Panamá, o USD 69 desde Puerto Cartí.'
        : 'Prefer a single-day trip? Seasonal rates from Panama City are temporarily unavailable, or USD 69 from Cartí Port.',
      portHeadline: isEs
        ? 'Tarifa temporalmente no disponible'
        : 'Rate temporarily unavailable',
    };
  }

  const rates = getAuthoritativeDayTourStartingRates(
    params.pricingConfig,
    'day-tour-panama-city'
  );
  const portRates = getAuthoritativeDayTourStartingRates(
    params.pricingConfig,
    'day-tour-port'
  );
  const baseStr = formatCompactDollar(rates.startingBaseRateDollars);
  const normalStr = formatCompactDollar(rates.normalRateDollars);
  const highStr = formatCompactDollar(rates.highRateDollars);
  const portStr = formatCompactDollar(portRates.startingBaseRateDollars);

  const subline =
    rates.hasActiveSeasonalPeriods && rates.highRateDollars !== rates.normalRateDollars
      ? isEs
        ? `Incluye transporte compartido 4x4 desde Ciudad de Panamá · Temp. Normal $${normalStr} / Alta $${highStr} (+ ${rates.taxPercent}% ITBMS)`
        : `Includes round-trip shared 4x4 transport from Panama City · Normal $${normalStr} / High $${highStr} (+ ${rates.taxPercent}% ITBMS)`
      : isEs
      ? 'Incluye transporte compartido 4x4 ida y vuelta desde Ciudad de Panamá · Pueden aplicar tarifas de temporada según la fecha de su viaje'
      : 'Includes round-trip shared 4x4 transport from Panama City · Seasonal rates may apply depending on your travel date';

  return {
    status: 'live',
    rates,
    portRates,
    headline: isEs
      ? `Desde USD ${baseStr} por persona (+ ${rates.taxPercent}% ITBMS)`
      : `From USD ${baseStr} per person (+ ${rates.taxPercent}% ITBMS)`,
    subline,
    shortPill: isEs
      ? `Ciudad de Panamá (Desde $${baseStr} + ${rates.taxPercent}%)`
      : `Panama City (From $${baseStr} + ${rates.taxPercent}%)`,
    catalogSubtitle: isEs
      ? `Salidas garantizadas desde Ciudad de Panamá (desde USD ${baseStr} + ${rates.taxPercent}% ITBMS; aplican tarifas de temporada según fecha) o embarque directo en Puerto Cartí ($${portStr}).`
      : `Guaranteed departures from Panama City (from USD ${baseStr} + ${rates.taxPercent}% ITBMS; seasonal rates may apply depending on travel date) or direct boarding at Cartí Port ($${portStr}).`,
    catalogCardSnippet: isEs
      ? `Ciudad de Panamá (desde USD ${baseStr} + ${rates.taxPercent}% ITBMS) o Puerto Cartí ($${portStr}).`
      : `Panama City (from USD ${baseStr} + ${rates.taxPercent}% ITBMS) or Cartí Port ($${portStr}).`,
    islandsCrossLink: isEs
      ? `¿Prefieres un pasadía de un día? Desde USD ${baseStr} (+ ${rates.taxPercent}% ITBMS, según temporada) desde Ciudad de Panamá o USD ${portStr} desde Puerto Cartí.`
      : `Prefer a single-day trip? Day Tours start from USD ${baseStr} (+ ${rates.taxPercent}% tax / ITBMS, seasonal rates may apply) from Panama City or USD ${portStr} from Cartí Port.`,
    portHeadline: isEs
      ? `USD ${portStr} por persona`
      : `USD ${portStr} per person`,
  };
}


