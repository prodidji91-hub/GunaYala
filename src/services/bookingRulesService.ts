/**
 * Guna Yala Panama Travel — Authoritative Booking Rules Service
 *
 * Unified client & server loader, schema/domain validator, 60s TTL cache manager,
 * and authoritative server enforcement helper for persistent booking rules.
 *
 * CRITICAL BEHAVIOR:
 * - Preserves Phase 3.2C.1 static defaults when persistent booking rules are
 *   NOT explicitly enabled (`ENABLE_PERSISTENT_BOOKING_RULES !== 'true'`).
 * - When persistent booking rules ARE explicitly enabled, NEVER silently falls
 *   back to permissive defaults on DB, network, or validation failure. Instead
 *   returns an explicit unavailable result (fail-closed) so blocked dates,
 *   cutoffs, or passenger limits cannot be bypassed.
 */

import {
  BookingBlackoutPeriod,
  BookingRuleScope,
  BookingRulesConfiguration,
  BookingScope,
  DatePassengerLimitRule,
  DEFAULT_BOOKING_RULES_CONFIG,
  evaluateDateSelectability,
  evaluatePartySize,
  isBookingRulesApplicable,
  isValidTime24hString,
  PackageBookingRuleOverride,
  resolveBookingPackageContext,
  ScopeBookingRules,
} from '../utils/bookingRules';
import { isStrictCalendarDateISO } from './seasonalPricingService';

export interface BilingualBookingRuleMessage {
  en: string;
  es: string;
}

export interface BookingRulesLoadSuccess {
  ok: true;
  persistentEnabled: boolean;
  source: 'static_default' | 'persistent_database' | 'persistent_cache';
  config: BookingRulesConfiguration;
  version: string;
  loadedAtISO: string;
}

export interface BookingRulesLoadFailure {
  ok: false;
  persistentEnabled: true;
  source: 'unavailable';
  errorCode:
    | 'PERSISTENT_BOOKING_RULES_UNAVAILABLE'
    | 'INVALID_PERSISTENT_BOOKING_RULES'
    | 'PERSISTENT_BOOKING_RULES_MISMATCH';
  mismatchDetected?: boolean;
  error: string;
  userMessage: BilingualBookingRuleMessage;
}

export type BookingRulesLoadResult = BookingRulesLoadSuccess | BookingRulesLoadFailure;

export interface BookingRulesLoadOptions {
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
  config: BookingRulesConfiguration;
  loadedAtMs: number;
  loadedAtISO: string;
}

let inMemoryBookingRulesCache: CacheEntry | null = null;
const DEFAULT_CACHE_TTL_MS = 60_000;

export function resetBookingRulesServiceCache(): void {
  inMemoryBookingRulesCache = null;
}

/**
 * Server-only persistent booking rules activation check.
 * Depends EXCLUSIVELY on server-side ENABLE_PERSISTENT_BOOKING_RULES.
 * Never reads or falls back to VITE_ENABLE_PERSISTENT_BOOKING_RULES.
 */
export function isServerPersistentBookingRulesEnabled(
  envOverride?: Record<string, string | undefined>
): boolean {
  if (envOverride && envOverride.ENABLE_PERSISTENT_BOOKING_RULES !== undefined) {
    return envOverride.ENABLE_PERSISTENT_BOOKING_RULES === 'true';
  }
  if (typeof process !== 'undefined' && process.env && process.env.ENABLE_PERSISTENT_BOOKING_RULES !== undefined) {
    return process.env.ENABLE_PERSISTENT_BOOKING_RULES === 'true';
  }
  return false;
}

/**
 * Frontend-only persistent booking rules activation check.
 * Reads VITE_ENABLE_PERSISTENT_BOOKING_RULES exclusively.
 */
export function isFrontendPersistentBookingRulesEnabled(
  envOverride?: Record<string, string | undefined>
): boolean {
  if (envOverride && envOverride.VITE_ENABLE_PERSISTENT_BOOKING_RULES !== undefined) {
    return envOverride.VITE_ENABLE_PERSISTENT_BOOKING_RULES === 'true';
  }
  if (typeof process !== 'undefined' && process.env && process.env.VITE_ENABLE_PERSISTENT_BOOKING_RULES !== undefined) {
    return process.env.VITE_ENABLE_PERSISTENT_BOOKING_RULES === 'true';
  }
  if (typeof import.meta !== 'undefined' && (import.meta as any).env) {
    return (import.meta as any).env.VITE_ENABLE_PERSISTENT_BOOKING_RULES === 'true';
  }
  return false;
}

/**
 * Shared persistent booking rules flag resolution:
 * - Server flag ENABLE_PERSISTENT_BOOKING_RULES ALWAYS takes strict precedence.
 * - Explicit server-side "false" can NEVER be overridden by a VITE_* variable.
 * - Only falls back to VITE_* when no server flag is defined (browser/frontend runtime).
 */
export function isPersistentBookingRulesEnabled(
  envOverride?: Record<string, string | undefined>
): boolean {
  if (envOverride && envOverride.ENABLE_PERSISTENT_BOOKING_RULES !== undefined) {
    return envOverride.ENABLE_PERSISTENT_BOOKING_RULES === 'true';
  }
  if (
    typeof process !== 'undefined' &&
    process.env &&
    process.env.ENABLE_PERSISTENT_BOOKING_RULES !== undefined
  ) {
    return process.env.ENABLE_PERSISTENT_BOOKING_RULES === 'true';
  }
  return isFrontendPersistentBookingRulesEnabled(envOverride);
}

function isValidRuleScope(scope: unknown): scope is BookingRuleScope {
  return scope === 'all' || scope === 'day-tour' || scope === 'overnight';
}

function normalizeAndValidateScopeRules(
  raw: unknown,
  label: string,
  defaultAllowSameDay: boolean,
  errors: string[]
): ScopeBookingRules {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<ScopeBookingRules>;

  const cutoffStr =
    src.dailyCutoffTimePanama === null || src.dailyCutoffTimePanama === undefined || src.dailyCutoffTimePanama === ''
      ? null
      : String(src.dailyCutoffTimePanama).trim();

  if (cutoffStr !== null && !isValidTime24hString(cutoffStr)) {
    errors.push(`${label} has invalid dailyCutoffTimePanama ("${cutoffStr}"). Expected 24-hour HH:MM.`);
  }

  const cutoffEnabled = Boolean(src.cutoffEnabled && cutoffStr !== null);
  if (src.cutoffEnabled === true && cutoffStr === null) {
    errors.push(`${label} enables cutoff time without specifying a valid HH:MM cutoff.`);
  }

  const noticeDays =
    src.minAdvanceNoticeDays === null || src.minAdvanceNoticeDays === undefined
      ? 0
      : Number(src.minAdvanceNoticeDays);

  if (!Number.isInteger(noticeDays) || noticeDays < 0 || noticeDays > 365) {
    errors.push(`${label} has invalid minAdvanceNoticeDays (${src.minAdvanceNoticeDays}). Expected integer 0..365.`);
  }

  const maxPax =
    src.maxPassengersPerBooking === null || src.maxPassengersPerBooking === undefined
      ? null
      : Number(src.maxPassengersPerBooking);

  if (maxPax !== null && (!Number.isInteger(maxPax) || maxPax < 1 || maxPax > 50)) {
    errors.push(`${label} has invalid maxPassengersPerBooking (${src.maxPassengersPerBooking}). Expected integer 1..50.`);
  }

  const largeGroupThreshold =
    src.largeGroupThreshold === null || src.largeGroupThreshold === undefined
      ? null
      : Number(src.largeGroupThreshold);

  if (
    largeGroupThreshold !== null &&
    (!Number.isInteger(largeGroupThreshold) || largeGroupThreshold < 1 || largeGroupThreshold > 50)
  ) {
    errors.push(`${label} has invalid largeGroupThreshold (${src.largeGroupThreshold}).`);
  }

  const rawDow = Array.isArray(src.blockedDaysOfWeek) ? src.blockedDaysOfWeek : [];
  const blockedDaysOfWeek: number[] = [];
  for (const dow of rawDow) {
    const n = Number(dow);
    if (!Number.isInteger(n) || n < 0 || n > 6) {
      errors.push(`${label} contains invalid weekday number (${dow}). Expected 0..6.`);
    } else {
      blockedDaysOfWeek.push(n);
    }
  }

  return {
    minAdvanceNoticeHours: 0,
    minAdvanceNoticeDays: noticeDays,
    minAdvanceNoticeEnabled: Boolean(src.minAdvanceNoticeEnabled),
    allowSameDayBooking:
      typeof src.allowSameDayBooking === 'boolean'
        ? src.allowSameDayBooking
        : defaultAllowSameDay,
    dailyCutoffTimePanama: cutoffStr,
    cutoffEnabled,
    blockedDates: Array.isArray(src.blockedDates) ? src.blockedDates : [],
    blockedRanges: Array.isArray(src.blockedRanges) ? src.blockedRanges : [],
    blockedDaysOfWeek,
    maxPassengersPerBooking: maxPax,
    maxPassengersEnabled: Boolean(src.maxPassengersEnabled && maxPax !== null),
    largeGroupThreshold,
    dailyCapacityLimit: null,
  };
}

/**
 * Validates full persistent BookingRulesConfiguration shape & domain invariants.
 */
export function validateAuthoritativeBookingRulesConfig(
  rawConfig: unknown
): { valid: boolean; errors: string[]; config?: BookingRulesConfiguration } {
  const errors: string[] = [];

  if (!rawConfig || typeof rawConfig !== 'object') {
    return { valid: false, errors: ['Booking rules configuration payload is missing or invalid.'] };
  }

  const candidate = rawConfig as Partial<BookingRulesConfiguration>;

  if (!candidate.version || typeof candidate.version !== 'string' || !candidate.version.trim()) {
    errors.push('Booking rules version is required.');
  }

  if (candidate.timezone !== 'America/Panama') {
    errors.push('Booking rules timezone must be America/Panama.');
  }

  if (!candidate.dayTour || typeof candidate.dayTour !== 'object') {
    errors.push('dayTour rules object is required.');
  }
  if (!candidate.overnight || typeof candidate.overnight !== 'object') {
    errors.push('overnight rules object is required.');
  }

  const generalRules = normalizeAndValidateScopeRules(
    candidate.generalRules ?? DEFAULT_BOOKING_RULES_CONFIG.generalRules,
    'generalRules',
    true,
    errors
  );
  const dayTour = normalizeAndValidateScopeRules(
    candidate.dayTour,
    'dayTour',
    false,
    errors
  );
  const overnight = normalizeAndValidateScopeRules(
    candidate.overnight,
    'overnight',
    true,
    errors
  );

  // Package-level overrides validation
  const packageOverrides: Record<string, PackageBookingRuleOverride> = {};
  if (candidate.packageOverrides !== undefined) {
    if (!candidate.packageOverrides || typeof candidate.packageOverrides !== 'object') {
      errors.push('packageOverrides must be an object map.');
    } else {
      for (const [key, rawOv] of Object.entries(candidate.packageOverrides)) {
        if (!rawOv || typeof rawOv !== 'object') {
          errors.push(`packageOverrides["${key}"] is invalid.`);
          continue;
        }
        const pkgId = String(rawOv.packageId || key).trim();
        if (!pkgId) {
          errors.push('Package override missing packageId.');
          continue;
        }
        if (!isBookingRulesApplicable(rawOv.category, pkgId)) {
          errors.push(`Package "${pkgId}" cannot be restricted by CMS booking rules.`);
          continue;
        }
        if (rawOv.category !== 'day-tour' && rawOv.category !== 'overnight') {
          errors.push(`Package "${pkgId}" override has invalid category "${rawOv.category}".`);
          continue;
        }

        const normalizedOv = normalizeAndValidateScopeRules(
          rawOv,
          `packageOverride("${pkgId}")`,
          rawOv.category === 'overnight',
          errors
        );

        packageOverrides[pkgId] = {
          packageId: pkgId,
          category: rawOv.category,
          isActive: rawOv.isActive !== false,
          allowSameDayBooking: normalizedOv.allowSameDayBooking,
          cutoffEnabled: normalizedOv.cutoffEnabled,
          dailyCutoffTimePanama: normalizedOv.dailyCutoffTimePanama,
          minAdvanceNoticeEnabled: normalizedOv.minAdvanceNoticeEnabled,
          minAdvanceNoticeDays: normalizedOv.minAdvanceNoticeDays,
          maxPassengersEnabled: normalizedOv.maxPassengersEnabled,
          maxPassengersPerBooking: normalizedOv.maxPassengersPerBooking,
          largeGroupThreshold: normalizedOv.largeGroupThreshold,
          blockedDaysOfWeek: normalizedOv.blockedDaysOfWeek,
        };
      }
    }
  }

  // Blackout periods validation
  const blackoutPeriods: BookingBlackoutPeriod[] = [];
  if (candidate.blackoutPeriods !== undefined) {
    if (!Array.isArray(candidate.blackoutPeriods)) {
      errors.push('blackoutPeriods must be an array.');
    } else {
      for (const b of candidate.blackoutPeriods) {
        if (!b || typeof b !== 'object') {
          errors.push('Invalid blackout period entry.');
          continue;
        }
        if (!isValidRuleScope(b.scope)) {
          errors.push(`Blackout "${b.id || 'unknown'}" has invalid scope "${b.scope}".`);
          continue;
        }
        const pkgId = b.packageId ? String(b.packageId).trim() : null;
        if (pkgId && !isBookingRulesApplicable(b.scope, pkgId)) {
          errors.push(`Blackout cannot target excluded sailing/custom package "${pkgId}".`);
          continue;
        }
        if (pkgId && b.scope === 'all') {
          errors.push(`Blackout targeting package "${pkgId}" cannot use scope "all".`);
          continue;
        }
        if (!isStrictCalendarDateISO(b.startDate) || !isStrictCalendarDateISO(b.endDate)) {
          errors.push(
            `Blackout "${b.id || 'unknown'}" has invalid calendar dates (${b.startDate}..${b.endDate}).`
          );
          continue;
        }
        if (b.startDate > b.endDate) {
          errors.push(
            `Blackout "${b.id || 'unknown'}" startDate (${b.startDate}) cannot be after endDate (${b.endDate}).`
          );
          continue;
        }
        blackoutPeriods.push({
          id: String(b.id || `blk-${b.scope}-${b.startDate}-${b.endDate}`),
          scope: b.scope,
          packageId: pkgId,
          startDate: b.startDate,
          endDate: b.endDate,
          isActive: Boolean(b.isActive),
          reason:
            b.reason && b.reason.en && b.reason.es
              ? { en: String(b.reason.en).trim(), es: String(b.reason.es).trim() }
              : undefined,
        });
      }
    }
  }

  // Date-specific passenger limits validation
  const datePassengerLimits: DatePassengerLimitRule[] = [];
  if (candidate.datePassengerLimits !== undefined) {
    if (!Array.isArray(candidate.datePassengerLimits)) {
      errors.push('datePassengerLimits must be an array.');
    } else {
      for (const dl of candidate.datePassengerLimits) {
        if (!dl || typeof dl !== 'object') {
          errors.push('Invalid datePassengerLimits entry.');
          continue;
        }
        if (!isValidRuleScope(dl.scope)) {
          errors.push(`Date passenger limit "${dl.id || 'unknown'}" has invalid scope "${dl.scope}".`);
          continue;
        }
        const pkgId = dl.packageId ? String(dl.packageId).trim() : null;
        if (pkgId && (!isBookingRulesApplicable(dl.scope, pkgId) || dl.scope === 'all')) {
          errors.push(`Date passenger limit has invalid package scope ("${dl.scope}", "${pkgId}").`);
          continue;
        }
        if (!isStrictCalendarDateISO(dl.targetDate)) {
          errors.push(`Date passenger limit has invalid calendar date "${dl.targetDate}".`);
          continue;
        }
        const maxPax = Number(dl.maxPassengersPerBooking);
        if (!Number.isInteger(maxPax) || maxPax < 1 || maxPax > 50) {
          errors.push(
            `Date passenger limit "${dl.targetDate}" has invalid maxPassengersPerBooking (${dl.maxPassengersPerBooking}).`
          );
          continue;
        }
        datePassengerLimits.push({
          id: String(dl.id || `dpl-${dl.scope}-${dl.targetDate}`),
          scope: dl.scope,
          packageId: pkgId,
          targetDate: dl.targetDate,
          maxPassengersPerBooking: maxPax,
          isActive: Boolean(dl.isActive),
        });
      }
    }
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
      generalRules,
      dayTour,
      overnight,
      packageOverrides,
      blackoutPeriods,
      datePassengerLimits,
    },
  };
}

function unavailableResult(
  errorCode: BookingRulesLoadFailure['errorCode'],
  detail: string,
  mismatchDetected: boolean = false
): BookingRulesLoadFailure {
  return {
    ok: false,
    persistentEnabled: true,
    source: 'unavailable',
    errorCode,
    ...(mismatchDetected ? { mismatchDetected: true } : {}),
    error: detail,
    userMessage: mismatchDetected
      ? {
          en: 'Live booking availability rules are temporarily paused due to a system configuration mismatch. Online booking is locked—please refresh or contact Petra directly on WhatsApp.',
          es: 'Las reglas de disponibilidad en vivo están pausadas temporalmente por una discordancia de configuración del sistema. Las reservas en línea están bloqueadas; contacte a Petra por WhatsApp.',
        }
      : {
          en: 'Booking availability rules could not be verified temporarily. Please refresh the page or contact Petra directly on WhatsApp.',
          es: 'Las reglas de disponibilidad de reservas no pudieron verificarse en este momento. Por favor actualice la página o contacte a Petra por WhatsApp.',
        },
  };
}

/**
 * Loads authoritative booking rules:
 * - Returns static Phase 3.2C.1 default when persistent rules are disabled.
 * - Loads & strictly validates DB / API configuration when enabled, failing closed on error or mismatch.
 */
export async function loadAuthoritativeBookingRulesConfig(
  options: BookingRulesLoadOptions = {}
): Promise<BookingRulesLoadResult> {
  const nowMs = options.nowMs ?? Date.now();
  const nowISO = new Date(nowMs).toISOString();
  const authority = options.authority || 'auto';
  const persistentEnabled =
    authority === 'server'
      ? isServerPersistentBookingRulesEnabled(options.envOverride)
      : authority === 'frontend'
      ? isFrontendPersistentBookingRulesEnabled(options.envOverride)
      : isPersistentBookingRulesEnabled(options.envOverride);

  if (!persistentEnabled) {
    return {
      ok: true,
      persistentEnabled: false,
      source: 'static_default',
      config: DEFAULT_BOOKING_RULES_CONFIG,
      version: DEFAULT_BOOKING_RULES_CONFIG.version,
      loadedAtISO: nowISO,
    };
  }

  const ttlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  if (
    !options.forceRefresh &&
    inMemoryBookingRulesCache &&
    nowMs - inMemoryBookingRulesCache.loadedAtMs < ttlMs
  ) {
    return {
      ok: true,
      persistentEnabled: true,
      source: 'persistent_cache',
      config: inMemoryBookingRulesCache.config,
      version: inMemoryBookingRulesCache.config.version,
      loadedAtISO: inMemoryBookingRulesCache.loadedAtISO,
    };
  }

  try {
    let rawPayload: unknown = null;

    if (options.supabaseClient) {
      if (typeof options.supabaseClient.rpc === 'function') {
        const { data, error } = await options.supabaseClient.rpc('get_published_booking_rules');
        if (error) {
          return unavailableResult(
            'PERSISTENT_BOOKING_RULES_UNAVAILABLE',
            `Failed to load published booking rules from database: ${error.message}`
          );
        }
        rawPayload = data;
      } else {
        return unavailableResult(
          'PERSISTENT_BOOKING_RULES_UNAVAILABLE',
          'Supabase client does not support RPC loading.'
        );
      }
    } else {
      const fetchImpl = options.fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
      if (!fetchImpl) {
        return unavailableResult(
          'PERSISTENT_BOOKING_RULES_UNAVAILABLE',
          'No HTTP fetch implementation available to load published booking rules.'
        );
      }

      const endpoint = options.apiEndpoint || '/api/booking-rules';
      const actualFetch = fetchImpl === (typeof window !== 'undefined' ? window.fetch : fetch) && typeof window !== 'undefined' ? window.fetch.bind(window) : (fetchImpl || fetch);
      const response = await actualFetch(endpoint, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        return unavailableResult(
          'PERSISTENT_BOOKING_RULES_UNAVAILABLE',
          `Published booking rules endpoint returned HTTP ${response.status}.`
        );
      }

      const contentType = response.headers?.get?.('content-type') || '';
      if (contentType && !contentType.toLowerCase().includes('application/json')) {
        return unavailableResult(
          'PERSISTENT_BOOKING_RULES_UNAVAILABLE',
          'Published booking rules endpoint returned non-JSON response.'
        );
      }

      const body = await response.json();
      const backendFlag = body?.backendPersistentEnabled ?? body?.persistentEnabled;
      if (backendFlag === false) {
        inMemoryBookingRulesCache = null;
        return unavailableResult(
          'PERSISTENT_BOOKING_RULES_MISMATCH',
          'Frontend expects persistent booking rules, but backend reports ENABLE_PERSISTENT_BOOKING_RULES is disabled.',
          true
        );
      }
      rawPayload = body?.config ?? body;
    }

    const validation = validateAuthoritativeBookingRulesConfig(rawPayload);
    if (!validation.valid || !validation.config) {
      inMemoryBookingRulesCache = null;
      return unavailableResult(
        'INVALID_PERSISTENT_BOOKING_RULES',
        `Loaded booking rules configuration failed validation: ${validation.errors.join('; ')}`
      );
    }

    inMemoryBookingRulesCache = {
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
      'PERSISTENT_BOOKING_RULES_UNAVAILABLE',
      err?.message || 'Unexpected failure loading published booking rules configuration.'
    );
  }
}

export async function refreshAuthoritativeBookingRulesConfig(
  options: Omit<BookingRulesLoadOptions, 'forceRefresh'> = {}
): Promise<BookingRulesLoadResult> {
  return loadAuthoritativeBookingRulesConfig({ ...options, forceRefresh: true });
}

export interface BookingRulesEnforcementResult {
  valid: boolean;
  skippedBecauseExcluded: boolean;
  resolvedScope: BookingScope | 'private-charter';
  resolvedPackageId: string | null;
  statusCode?: 400 | 422;
  errorCode?: string;
  error?: BilingualBookingRuleMessage;
  appliedMaxPassengers?: number | null;
}

/**
 * Authoritative validation helper invoked for NEW reservations & day-tour checkouts.
 * - Strictly excludes sailing and private-charter workflows.
 * - Preserves flexible-date overnight inquiries (`targetDate === ''`) without inventing dates.
 * - Enforces blackouts, cutoffs, calendar-day advance notice, and per-booking passenger limits.
 */
export function validateNewBookingAgainstRules(params: {
  config: BookingRulesConfiguration;
  bookingType: 'day-trip' | 'overnight' | 'private-charter';
  packageId?: string | null;
  experienceTitle?: string | null;
  targetDate?: string | null;
  adults: number;
  children?: number;
  now?: Date;
}): BookingRulesEnforcementResult {
  const ctx = resolveBookingPackageContext({
    bookingType: params.bookingType,
    packageId: params.packageId,
    experienceTitle: params.experienceTitle,
  });

  if (ctx.isExcluded || ctx.scope === 'private-charter') {
    return {
      valid: true,
      skippedBecauseExcluded: true,
      resolvedScope: 'private-charter',
      resolvedPackageId: ctx.packageId,
    };
  }

  const trimmedDate = typeof params.targetDate === 'string' ? params.targetDate.trim() : '';
  const now = params.now || new Date();

  if (trimmedDate) {
    const dateEval = evaluateDateSelectability(
      trimmedDate,
      ctx.scope,
      params.config,
      now,
      ctx.packageId
    );
    if (!dateEval.isSelectable) {
      return {
        valid: false,
        skippedBecauseExcluded: false,
        resolvedScope: ctx.scope,
        resolvedPackageId: ctx.packageId,
        statusCode: 400,
        errorCode: dateEval.reasonCode || 'date_restricted',
        error: dateEval.reasonText || {
          en: 'The selected travel date is not available under current booking rules.',
          es: 'La fecha de viaje seleccionada no está disponible según las reglas vigentes.',
        },
      };
    }
  }

  const partyEval = evaluatePartySize(
    params.adults,
    params.children ?? 0,
    ctx.scope,
    params.config,
    trimmedDate || undefined,
    ctx.packageId
  );

  if (!partyEval.valid) {
    return {
      valid: false,
      skippedBecauseExcluded: false,
      resolvedScope: ctx.scope,
      resolvedPackageId: ctx.packageId,
      statusCode: 400,
      errorCode: 'max_passengers_exceeded',
      appliedMaxPassengers: partyEval.appliedMaxPassengers,
      error: partyEval.message || {
        en: 'Party size violates current online booking limits.',
        es: 'El número de pasajeros supera el límite vigente para reservas en línea.',
      },
    };
  }

  return {
    valid: true,
    skippedBecauseExcluded: false,
    resolvedScope: ctx.scope,
    resolvedPackageId: ctx.packageId,
    appliedMaxPassengers: partyEval.appliedMaxPassengers,
  };
}
