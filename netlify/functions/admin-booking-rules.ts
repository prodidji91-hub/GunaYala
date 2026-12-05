import crypto from 'node:crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  BOOKING_RULE_ADMIN_SUGGESTIONS,
  BookingRuleScope,
  BookingRulesConfiguration,
  DEFAULT_BOOKING_RULES_CONFIG,
  isBookingRulesApplicable,
  isValidTime24hString,
  KNOWN_DAY_TOUR_PACKAGE_IDS,
  KNOWN_OVERNIGHT_PACKAGE_IDS,
  PackageBookingRuleOverride,
  ScopeBookingRules,
} from '../../src/utils/bookingRules.js';
import { isStrictCalendarDateISO } from '../../src/services/seasonalPricingService.js';
import {
  isServerPersistentBookingRulesEnabled,
  resetBookingRulesServiceCache,
} from '../../src/services/bookingRulesService.js';

interface NetlifyEvent {
  httpMethod: string;
  body?: string | null;
  headers: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
}

export interface AdminBookingRulesDependencies {
  supabaseClient?: SupabaseClient | any;
  envOverride?: Record<string, string | undefined>;
}

function getSafeAdminResponseHeaders(requestOrigin?: string, appUrl?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Vary: 'Origin',
  };

  // Never allow wildcard CORS on authenticated administrative endpoints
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

interface AdminSettingInput {
  id?: string;
  scope: BookingRuleScope;
  packageId?: string | null;
  allowSameDayBooking?: boolean;
  cutoffEnabled?: boolean;
  dailyCutoffTimePanama?: string | null;
  minAdvanceNoticeEnabled?: boolean;
  minAdvanceNoticeDays?: number | null;
  maxPassengersEnabled?: boolean;
  maxPassengersPerBooking?: number | null;
  largeGroupThreshold?: number | null;
  blockedDaysOfWeek?: number[];
  isActive?: boolean;
}

interface AdminBlackoutInput {
  id?: string;
  scope: BookingRuleScope;
  packageId?: string | null;
  startDate: string;
  endDate?: string;
  reason?: { en?: string; es?: string };
  reasonEn?: string;
  reasonEs?: string;
  adminReason?: string | null;
  isActive?: boolean;
}

interface AdminDateLimitInput {
  id?: string;
  scope: BookingRuleScope;
  packageId?: string | null;
  targetDate: string;
  maxPassengersPerBooking: number;
  adminNote?: string | null;
  isActive?: boolean;
}

type AdminActionType =
  | 'update_settings'
  | 'create_blackout'
  | 'update_blackout'
  | 'toggle_blackout'
  | 'delete_blackout'
  | 'upsert_date_limit'
  | 'delete_date_limit'
  | 'atomic_update';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AdminBookingRulesMutationBody {
  action?: AdminActionType;
  expectedVersionNumber?: number;
  config?: BookingRulesConfiguration;
  settings?: AdminSettingInput[];
  setting?: AdminSettingInput;
  blackouts?: AdminBlackoutInput[];
  blackout?: AdminBlackoutInput;
  blackoutId?: string;
  dateLimits?: AdminDateLimitInput[];
  dateLimit?: AdminDateLimitInput;
  dateLimitId?: string;
  deletedSettingIds?: string[];
  deletedBlackoutIds?: string[];
  deletedDateLimitIds?: string[];
  isActive?: boolean;
  confirmClearBlackouts?: boolean;
  confirmClearDateLimits?: boolean;
}

function toScopeBookingRules(
  s: AdminSettingInput | undefined,
  fallback: ScopeBookingRules
): ScopeBookingRules {
  if (!s) return { ...fallback };
  return {
    minAdvanceNoticeHours: 0,
    minAdvanceNoticeDays: s.minAdvanceNoticeDays ?? fallback.minAdvanceNoticeDays ?? 0,
    minAdvanceNoticeEnabled: Boolean(s.minAdvanceNoticeEnabled),
    allowSameDayBooking:
      typeof s.allowSameDayBooking === 'boolean'
        ? s.allowSameDayBooking
        : fallback.allowSameDayBooking,
    dailyCutoffTimePanama: s.dailyCutoffTimePanama ?? null,
    cutoffEnabled: Boolean(s.cutoffEnabled && s.dailyCutoffTimePanama),
    blockedDates: [],
    blockedRanges: [],
    blockedDaysOfWeek: Array.isArray(s.blockedDaysOfWeek) ? [...s.blockedDaysOfWeek] : [],
    maxPassengersPerBooking: s.maxPassengersPerBooking ?? null,
    maxPassengersEnabled: Boolean(s.maxPassengersEnabled && s.maxPassengersPerBooking !== null),
    largeGroupThreshold: s.largeGroupThreshold ?? null,
    dailyCapacityLimit: null,
  };
}

function buildCanonicalBookingRulesConfig(params: {
  configVersion: string;
  versionNumber: number;
  settings: AdminSettingInput[];
  blackouts: AdminBlackoutInput[];
  dateLimits: AdminDateLimitInput[];
}): BookingRulesConfiguration {
  const generalRow = params.settings.find((s) => s.scope === 'all' && !s.packageId);
  const dayTourRow = params.settings.find((s) => s.scope === 'day-tour' && !s.packageId);
  const overnightRow = params.settings.find((s) => s.scope === 'overnight' && !s.packageId);

  const packageOverrides: Record<string, PackageBookingRuleOverride> = {};
  for (const s of params.settings) {
    if (!s.packageId || (s.scope !== 'day-tour' && s.scope !== 'overnight')) continue;
    packageOverrides[s.packageId] = {
      packageId: s.packageId,
      category: s.scope,
      isActive: s.isActive !== false,
      allowSameDayBooking: s.allowSameDayBooking,
      cutoffEnabled: s.cutoffEnabled,
      dailyCutoffTimePanama: s.dailyCutoffTimePanama ?? null,
      minAdvanceNoticeEnabled: s.minAdvanceNoticeEnabled,
      minAdvanceNoticeDays: s.minAdvanceNoticeDays ?? 0,
      maxPassengersEnabled: s.maxPassengersEnabled,
      maxPassengersPerBooking: s.maxPassengersPerBooking ?? null,
      largeGroupThreshold: s.largeGroupThreshold ?? null,
      blockedDaysOfWeek: Array.isArray(s.blockedDaysOfWeek) ? [...s.blockedDaysOfWeek] : [],
    };
  }

  return {
    version: params.configVersion || '2026.12.v1',
    versionNumber: params.versionNumber,
    timezone: 'America/Panama',
    generalRules: toScopeBookingRules(
      generalRow,
      DEFAULT_BOOKING_RULES_CONFIG.generalRules!
    ),
    dayTour: toScopeBookingRules(dayTourRow, DEFAULT_BOOKING_RULES_CONFIG.dayTour),
    overnight: toScopeBookingRules(overnightRow, DEFAULT_BOOKING_RULES_CONFIG.overnight),
    packageOverrides,
    blackoutPeriods: params.blackouts.map((b) => ({
      id: String(b.id || ''),
      scope: b.scope,
      packageId: b.packageId || null,
      startDate: b.startDate,
      endDate: b.endDate || b.startDate,
      isActive: b.isActive !== false,
      ...(b.reason && b.reason.en && b.reason.es
        ? { reason: { en: b.reason.en, es: b.reason.es } }
        : {}),
      ...(b.adminReason ? { adminReason: b.adminReason } : {}),
    })),
    datePassengerLimits: params.dateLimits.map((d) => ({
      id: String(d.id || ''),
      scope: d.scope,
      packageId: d.packageId || null,
      targetDate: d.targetDate,
      maxPassengersPerBooking: d.maxPassengersPerBooking,
      isActive: d.isActive !== false,
      ...(d.adminNote ? { adminNote: d.adminNote } : {}),
    })),
  };
}

function formatAuditLogsForResponse(rows: any[] | null | undefined) {
  return (rows || []).map((row: any) => {
    const action = row.action || row.action_type || 'update';
    const performedAt = row.performed_at || row.created_at || new Date().toISOString();
    const versionNumber = row.version_number ?? row.versionNumber ?? null;
    const configVersion = row.config_version ?? row.configVersion ?? null;
    const adminEmail = row.admin_email ?? row.adminEmail ?? null;
    return {
      ...row,
      action,
      action_type: row.action_type || action,
      actionType: action,
      created_at: row.created_at || performedAt,
      performed_at: performedAt,
      performedAt,
      version_number: versionNumber,
      versionNumber,
      config_version: configVersion,
      configVersion,
      admin_email: adminEmail,
      adminEmail,
      details: row.details || configVersion || '',
    };
  });
}

function validateScopeAndPackage(
  scope: unknown,
  packageId: string | null | undefined
): { valid: boolean; error?: string; scope?: BookingRuleScope; packageId: string | null } {
  if (scope !== 'all' && scope !== 'day-tour' && scope !== 'overnight') {
    return {
      valid: false,
      packageId: null,
      error: `Invalid rule scope "${String(scope)}". Expected 'all', 'day-tour', or 'overnight'.`,
    };
  }

  const trimmedPkg = packageId ? String(packageId).trim() : null;
  if (!trimmedPkg) {
    return { valid: true, scope, packageId: null };
  }

  if (scope === 'all') {
    return {
      valid: false,
      packageId: trimmedPkg,
      error: `Package-specific rules ("${trimmedPkg}") must use scope 'day-tour' or 'overnight', not 'all'.`,
    };
  }

  if (!isBookingRulesApplicable(scope, trimmedPkg)) {
    return {
      valid: false,
      packageId: trimmedPkg,
      error: `Package "${trimmedPkg}" belongs to sailing/private charter workflows and cannot be restricted via booking rules.`,
    };
  }

  if (
    scope === 'day-tour' &&
    !(KNOWN_DAY_TOUR_PACKAGE_IDS as readonly string[]).includes(trimmedPkg)
  ) {
    return {
      valid: false,
      packageId: trimmedPkg,
      error: `Unknown or mismatched day-tour packageId "${trimmedPkg}".`,
    };
  }

  if (
    scope === 'overnight' &&
    !(KNOWN_OVERNIGHT_PACKAGE_IDS as readonly string[]).includes(trimmedPkg)
  ) {
    return {
      valid: false,
      packageId: trimmedPkg,
      error: `Unknown or mismatched overnight packageId "${trimmedPkg}".`,
    };
  }

  return { valid: true, scope, packageId: trimmedPkg };
}

function normalizeSettingInput(input: AdminSettingInput): {
  valid: boolean;
  error?: string;
  setting?: AdminSettingInput & { id: string; packageId: string | null };
} {
  if (!input || typeof input !== 'object') {
    return { valid: false, error: 'Setting item must be an object.' };
  }

  const scopeCheck = validateScopeAndPackage(input.scope, input.packageId);
  if (!scopeCheck.valid || !scopeCheck.scope) {
    return { valid: false, error: scopeCheck.error };
  }

  const cutoffRaw =
    input.dailyCutoffTimePanama === null ||
    input.dailyCutoffTimePanama === undefined ||
    String(input.dailyCutoffTimePanama).trim() === ''
      ? null
      : String(input.dailyCutoffTimePanama).trim();

  if (cutoffRaw !== null && !isValidTime24hString(cutoffRaw)) {
    return {
      valid: false,
      error: `Invalid dailyCutoffTimePanama "${cutoffRaw}". Expected 24-hour HH:MM in America/Panama time.`,
    };
  }

  const cutoffEnabled = Boolean(input.cutoffEnabled && cutoffRaw !== null);
  if (input.cutoffEnabled === true && cutoffRaw === null) {
    return {
      valid: false,
      error: 'Cannot enable cutoff time without specifying a valid HH:MM cutoff in dailyCutoffTimePanama.',
    };
  }

  const noticeDays =
    input.minAdvanceNoticeDays === null || input.minAdvanceNoticeDays === undefined
      ? 0
      : Number(input.minAdvanceNoticeDays);
  if (!Number.isInteger(noticeDays) || noticeDays < 0 || noticeDays > 365) {
    return {
      valid: false,
      error: `Invalid minAdvanceNoticeDays "${input.minAdvanceNoticeDays}". Must be an integer between 0 and 365.`,
    };
  }
  const minAdvanceNoticeEnabled = Boolean(input.minAdvanceNoticeEnabled);
  if (minAdvanceNoticeEnabled && (noticeDays < 1 || noticeDays > 365)) {
    return {
      valid: false,
      error: 'Cannot enable minimum advance notice without specifying minAdvanceNoticeDays between 1 and 365.',
    };
  }

  const maxPax =
    input.maxPassengersPerBooking === null || input.maxPassengersPerBooking === undefined
      ? null
      : Number(input.maxPassengersPerBooking);
  if (maxPax !== null && (!Number.isInteger(maxPax) || maxPax < 1 || maxPax > 50)) {
    return {
      valid: false,
      error: `Invalid maxPassengersPerBooking "${input.maxPassengersPerBooking}". Must be an integer between 1 and 50.`,
    };
  }
  const maxPassengersEnabled = Boolean(input.maxPassengersEnabled && maxPax !== null);
  if (input.maxPassengersEnabled === true && maxPax === null) {
    return {
      valid: false,
      error: 'Cannot enable maxPassengersPerBooking without specifying an integer limit (1..50).',
    };
  }

  const largeGroupThreshold =
    input.largeGroupThreshold === null || input.largeGroupThreshold === undefined
      ? null
      : Number(input.largeGroupThreshold);
  if (
    largeGroupThreshold !== null &&
    (!Number.isInteger(largeGroupThreshold) || largeGroupThreshold < 1 || largeGroupThreshold > 50)
  ) {
    return {
      valid: false,
      error: `Invalid largeGroupThreshold "${input.largeGroupThreshold}". Must be an integer between 1 and 50.`,
    };
  }

  const blockedDaysOfWeek = Array.isArray(input.blockedDaysOfWeek)
    ? input.blockedDaysOfWeek.map(Number)
    : [];
  const seenWeekdays = new Set<number>();
  for (const dow of blockedDaysOfWeek) {
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
      return {
        valid: false,
        error: `Invalid weekday index "${dow}" in blockedDaysOfWeek. Expected 0..6.`,
      };
    }
    if (seenWeekdays.has(dow)) {
      return {
        valid: false,
        error: `Duplicate weekday index "${dow}" in blockedDaysOfWeek.`,
      };
    }
    seenWeekdays.add(dow);
  }

  const defaultAllowSameDay = scopeCheck.scope !== 'day-tour';

  return {
    valid: true,
    setting: {
      id: input.id && String(input.id).trim() ? String(input.id).trim() : crypto.randomUUID(),
      scope: scopeCheck.scope,
      packageId: scopeCheck.packageId,
      allowSameDayBooking:
        typeof input.allowSameDayBooking === 'boolean'
          ? input.allowSameDayBooking
          : defaultAllowSameDay,
      cutoffEnabled,
      dailyCutoffTimePanama: cutoffRaw,
      minAdvanceNoticeEnabled,
      minAdvanceNoticeDays: noticeDays,
      maxPassengersEnabled,
      maxPassengersPerBooking: maxPax,
      largeGroupThreshold,
      blockedDaysOfWeek,
      isActive: typeof input.isActive === 'boolean' ? input.isActive : true,
    },
  };
}

function normalizeBlackoutInput(input: AdminBlackoutInput): {
  valid: boolean;
  error?: string;
  blackout?: AdminBlackoutInput & { id: string; packageId: string | null; endDate: string; isActive: boolean };
} {
  if (!input || typeof input !== 'object') {
    return { valid: false, error: 'Blackout payload must be an object.' };
  }

  const scopeCheck = validateScopeAndPackage(input.scope, input.packageId);
  if (!scopeCheck.valid || !scopeCheck.scope) {
    return { valid: false, error: scopeCheck.error };
  }

  const startDate = String(input.startDate || '').trim();
  const endDate = String(input.endDate || startDate).trim();

  if (!isStrictCalendarDateISO(startDate) || !isStrictCalendarDateISO(endDate)) {
    return {
      valid: false,
      error: `Invalid calendar date in blackout (${startDate}..${endDate}). Expected valid YYYY-MM-DD.`,
    };
  }

  if (startDate > endDate) {
    return {
      valid: false,
      error: `Blackout startDate (${startDate}) cannot be after endDate (${endDate}).`,
    };
  }

  const reasonEn = String(input.reason?.en ?? input.reasonEn ?? '').trim();
  const reasonEs = String(input.reason?.es ?? input.reasonEs ?? '').trim();
  const adminReason = input.adminReason ? String(input.adminReason).trim() : null;

  if (reasonEn.length > 240 || reasonEs.length > 240) {
    return {
      valid: false,
      error: 'Customer-facing blackout reason cannot exceed 240 characters.',
    };
  }
  if (adminReason && adminReason.length > 500) {
    return {
      valid: false,
      error: 'Internal adminReason cannot exceed 500 characters.',
    };
  }

  return {
    valid: true,
    blackout: {
      id: input.id && String(input.id).trim() ? String(input.id).trim() : crypto.randomUUID(),
      scope: scopeCheck.scope,
      packageId: scopeCheck.packageId,
      startDate,
      endDate,
      ...(reasonEn && reasonEs ? { reason: { en: reasonEn, es: reasonEs } } : {}),
      adminReason,
      isActive: typeof input.isActive === 'boolean' ? input.isActive : true,
    },
  };
}

function normalizeDateLimitInput(input: AdminDateLimitInput): {
  valid: boolean;
  error?: string;
  dateLimit?: AdminDateLimitInput & { id: string; packageId: string | null; isActive: boolean };
} {
  if (!input || typeof input !== 'object') {
    return { valid: false, error: 'Date passenger limit payload must be an object.' };
  }

  const scopeCheck = validateScopeAndPackage(input.scope, input.packageId);
  if (!scopeCheck.valid || !scopeCheck.scope) {
    return { valid: false, error: scopeCheck.error };
  }

  const targetDate = String(input.targetDate || '').trim();
  if (!isStrictCalendarDateISO(targetDate)) {
    return {
      valid: false,
      error: `Invalid calendar date "${targetDate}" in date passenger limit. Expected YYYY-MM-DD.`,
    };
  }

  const maxPax = Number(input.maxPassengersPerBooking);
  if (!Number.isInteger(maxPax) || maxPax < 1 || maxPax > 50) {
    return {
      valid: false,
      error: `Invalid maxPassengersPerBooking "${input.maxPassengersPerBooking}". Expected integer 1..50.`,
    };
  }

  const adminNote = input.adminNote ? String(input.adminNote).trim() : null;
  if (adminNote && adminNote.length > 500) {
    return {
      valid: false,
      error: 'Internal adminNote cannot exceed 500 characters.',
    };
  }

  return {
    valid: true,
    dateLimit: {
      id: input.id && String(input.id).trim() ? String(input.id).trim() : crypto.randomUUID(),
      scope: scopeCheck.scope,
      packageId: scopeCheck.packageId,
      targetDate,
      maxPassengersPerBooking: maxPax,
      adminNote,
      isActive: typeof input.isActive === 'boolean' ? input.isActive : true,
    },
  };
}

async function inspectAffectedBookings(
  supabase: any,
  blackouts: Array<{
    scope: BookingRuleScope;
    packageId?: string | null;
    startDate: string;
    endDate: string;
    isActive: boolean;
  }>
) {
  const activeBlackouts = blackouts.filter((b) => b.isActive);
  if (activeBlackouts.length === 0) {
    return null;
  }

  const allMatches: any[] = [];
  let maxFlexibleExcludedCount = 0;
  let maxUnparseableExcludedCount = 0;
  let maxOvernightMissingDepCount = 0;
  let maxRpcTotalAffectedCount = 0;
  let anyTruncated = false;

  for (const blk of activeBlackouts) {
    if (typeof supabase.rpc === 'function') {
      const { data, error } = await supabase.rpc('find_affected_bookings_for_blackout', {
        p_start_date: blk.startDate,
        p_end_date: blk.endDate,
        p_scope: blk.scope,
        p_package_id: blk.packageId || null,
      });
      if (!error && data) {
        const list = Array.isArray(data.affectedBookings) ? data.affectedBookings : [];
        if (typeof data.affectedCount === 'number') {
          maxRpcTotalAffectedCount = Math.max(maxRpcTotalAffectedCount, data.affectedCount);
        }
        if (data.truncated === true) {
          anyTruncated = true;
        }
        for (const item of list) {
          const matchConfidence =
            item.matchConfidence ||
            item.match_confidence ||
            (!blk.packageId
              ? 'scope_wide'
              : item.experience_id && item.experience_id === blk.packageId
              ? 'exact_package_id'
              : 'title_heuristic');
          const isUncertainMatch =
            typeof item.is_uncertain_match === 'boolean'
              ? item.is_uncertain_match
              : matchConfidence === 'title_heuristic';
          allMatches.push({
            ...item,
            matchConfidence,
            isUncertainMatch,
            blackoutRange: `${blk.startDate}..${blk.endDate}`,
          });
        }
        if (typeof data.flexibleDateOvernightCountExcluded === 'number') {
          maxFlexibleExcludedCount = Math.max(
            maxFlexibleExcludedCount,
            data.flexibleDateOvernightCountExcluded
          );
        }
        if (typeof data.unparseableDateCountExcluded === 'number') {
          maxUnparseableExcludedCount = Math.max(
            maxUnparseableExcludedCount,
            data.unparseableDateCountExcluded
          );
        }
        if (typeof data.overnightMissingExplicitDepartureCount === 'number') {
          maxOvernightMissingDepCount = Math.max(
            maxOvernightMissingDepCount,
            data.overnightMissingExplicitDepartureCount
          );
        }
      }
    }
  }

  // Deduplicate displayed rows by booking_reference
  const dedupedMap = new Map<string, any>();
  for (const m of allMatches) {
    if (m.booking_reference && !dedupedMap.has(m.booking_reference)) {
      dedupedMap.set(m.booking_reference, m);
    }
  }
  const affectedBookings = Array.from(dedupedMap.values());
  const totalAffectedCount = Math.max(affectedBookings.length, maxRpcTotalAffectedCount);
  const uncertainMatchCount = affectedBookings.filter((b) => b.isUncertainMatch).length;
  const truncated = anyTruncated || totalAffectedCount > affectedBookings.length;

  return {
    affectedCount: totalAffectedCount,
    displayedCount: affectedBookings.length,
    truncated,
    uncertainMatchCount,
    affectedBookings,
    flexibleDateOvernightCountExcluded: maxFlexibleExcludedCount,
    unparseableDateCountExcluded: maxUnparseableExcludedCount,
    overnightMissingExplicitDepartureCount: maxOvernightMissingDepCount,
    note:
      totalAffectedCount > 0
        ? 'Existing non-cancelled reservations intersect this blackout period. Historical reservations were NOT automatically cancelled or modified.'
        : 'No fixed-date active reservations intersect this blackout period.',
    schemaLimitationAdvisory:
      'Flexible-date overnight inquiries (empty target_date) and malformed legacy date strings are excluded from calendar matching, and legacy rows missing experience_id use uncertain experience_title heuristics (flagged as uncertain).',
  };
}

export async function executeAdminBookingRulesRequest(
  event: NetlifyEvent,
  deps: AdminBookingRulesDependencies = {}
) {
  const envOverride = deps.envOverride;
  const appUrl = envOverride?.APP_URL ?? process.env.APP_URL;
  const requestOrigin = event.headers['origin'] || event.headers['Origin'];
  const headers = getSafeAdminResponseHeaders(requestOrigin, appUrl);

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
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

  // Server-side administrator Bearer JWT + quotation_admins authorization check
  const authHeader = event.headers['authorization'] || event.headers['Authorization'];
  const authResult = await authenticateQuotationAdmin(authHeader, supabase);
  if (!authResult.ok) {
    return {
      statusCode: authResult.statusCode,
      headers,
      body: JSON.stringify({ success: false, error: authResult.error }),
    };
  }

  const backendPersistentEnabled = isServerPersistentBookingRulesEnabled(envOverride);

  // 1. GET: Read full admin configuration or read-only overlap inspection
  if (event.httpMethod === 'GET') {
    const qs = event.queryStringParameters || {};
    if (qs.checkOverlap === 'true') {
      const startDate = String(qs.startDate || '').trim();
      const endDate = String(qs.endDate || startDate).trim();
      const scopeCheck = validateScopeAndPackage(qs.scope || 'all', qs.packageId || null);

      if (
        !scopeCheck.valid ||
        !scopeCheck.scope ||
        !isStrictCalendarDateISO(startDate) ||
        !isStrictCalendarDateISO(endDate) ||
        startDate > endDate
      ) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: scopeCheck.error || 'Invalid startDate/endDate for overlap check.',
          }),
        };
      }

      const overlapWarning = await inspectAffectedBookings(supabase, [
        {
          scope: scopeCheck.scope,
          packageId: scopeCheck.packageId,
          startDate,
          endDate,
          isActive: true,
        },
      ]);

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          persistentEnabled: backendPersistentEnabled,
          backendPersistentEnabled,
          overlapWarning,
        }),
      };
    }

    const { data: metaRow, error: metaErr } = await supabase
      .from('booking_rules_metadata')
      .select('*')
      .eq('id', 'global')
      .maybeSingle();

    if (metaErr || !metaRow) {
      if (!backendPersistentEnabled) {
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            persistentEnabled: false,
            backendPersistentEnabled: false,
            metadata: {
              versionNumber: 1,
              configVersion: DEFAULT_BOOKING_RULES_CONFIG.version,
              timezone: 'America/Panama',
              updatedAt: null,
              updatedByEmail: null,
            },
            settings: [],
            blackouts: [],
            dateLimits: [],
            config: DEFAULT_BOOKING_RULES_CONFIG,
            suggestions: BOOKING_RULE_ADMIN_SUGGESTIONS,
            auditLogs: [],
          }),
        };
      }
      return {
        statusCode: metaErr ? 500 : 404,
        headers,
        body: JSON.stringify({
          success: false,
          error: metaErr?.message || 'Booking rules metadata not found.',
        }),
      };
    }

    const { data: settingsRows, error: setErr } = await supabase
      .from('booking_rule_settings')
      .select('*')
      .order('scope', { ascending: true });

    if (setErr) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({
          success: false,
          error: `Failed to read booking rule settings: ${setErr.message}`,
        }),
      };
    }

    const { data: blackoutRows, error: blkErr } = await supabase
      .from('booking_blackout_periods')
      .select('*')
      .order('start_date', { ascending: true });

    if (blkErr) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({
          success: false,
          error: `Failed to read booking blackout periods: ${blkErr.message}`,
        }),
      };
    }

    const { data: dateLimitRows, error: dlErr } = await supabase
      .from('booking_date_passenger_limits')
      .select('*')
      .order('target_date', { ascending: true });

    if (dlErr) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({
          success: false,
          error: `Failed to read date passenger limits: ${dlErr.message}`,
        }),
      };
    }

    const { data: auditLogs } = await supabase
      .from('booking_rules_audit_logs')
      .select('id, action, version_number, config_version, admin_email, created_at')
      .order('created_at', { ascending: false })
      .limit(25);

    const formattedSettings = (settingsRows || []).map((s: any) => ({
      id: s.id,
      scope: s.scope,
      packageId: s.package_id || null,
      allowSameDayBooking: Boolean(s.allow_same_day_booking),
      cutoffEnabled: Boolean(s.cutoff_enabled),
      dailyCutoffTimePanama: s.daily_cutoff_time_panama || null,
      minAdvanceNoticeEnabled: Boolean(s.min_advance_notice_enabled),
      minAdvanceNoticeDays: s.min_advance_notice_days ?? 0,
      maxPassengersEnabled: Boolean(s.max_passengers_enabled),
      maxPassengersPerBooking: s.max_passengers_per_booking ?? null,
      largeGroupThreshold: s.large_group_threshold ?? null,
      blockedDaysOfWeek: s.blocked_days_of_week || [],
      isActive: Boolean(s.is_active),
      updatedAt: s.updated_at,
    }));

    const formattedBlackouts = (blackoutRows || []).map((b: any) => ({
      id: b.id,
      scope: b.scope,
      packageId: b.package_id || null,
      startDate: b.start_date,
      endDate: b.end_date,
      reason:
        b.reason_en && b.reason_es
          ? { en: b.reason_en, es: b.reason_es }
          : undefined,
      adminReason: b.admin_reason || null,
      isActive: Boolean(b.is_active),
      updatedAt: b.updated_at,
    }));

    const formattedDateLimits = (dateLimitRows || []).map((d: any) => ({
      id: d.id,
      scope: d.scope,
      packageId: d.package_id || null,
      targetDate: d.target_date,
      maxPassengersPerBooking: d.max_passengers_per_booking,
      adminNote: d.admin_note || null,
      isActive: Boolean(d.is_active),
      updatedAt: d.updated_at,
    }));

    const canonicalConfig = buildCanonicalBookingRulesConfig({
      configVersion: metaRow.config_version,
      versionNumber: metaRow.version_number,
      settings: formattedSettings,
      blackouts: formattedBlackouts,
      dateLimits: formattedDateLimits,
    });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        persistentEnabled: backendPersistentEnabled,
        backendPersistentEnabled,
        metadata: {
          versionNumber: metaRow.version_number,
          configVersion: metaRow.config_version,
          timezone: metaRow.timezone,
          updatedAt: metaRow.updated_at,
          updatedByEmail: metaRow.updated_by_email || null,
        },
        settings: formattedSettings,
        blackouts: formattedBlackouts,
        dateLimits: formattedDateLimits,
        config: canonicalConfig,
        suggestions: BOOKING_RULE_ADMIN_SUGGESTIONS,
        auditLogs: formatAuditLogsForResponse(auditLogs),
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
          'Persistent booking rules backend is disabled (ENABLE_PERSISTENT_BOOKING_RULES is not set to true). Live changes cannot be saved.',
      }),
    };
  }

  let body: AdminBookingRulesMutationBody;
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body || '{}') : (event.body as any) || {};
  } catch {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ success: false, error: 'Invalid JSON request body.' }),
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

  const { data: metaRow, error: metaFetchErr } = await supabase
    .from('booking_rules_metadata')
    .select('*')
    .eq('id', 'global')
    .maybeSingle();

  if (metaFetchErr || !metaRow) {
    return {
      statusCode: metaFetchErr ? 500 : 404,
      headers,
      body: JSON.stringify({
        success: false,
        error: metaFetchErr?.message || 'Booking rules metadata not found.',
      }),
    };
  }

  if (metaRow.version_number !== expectedVersionNumber) {
    return {
      statusCode: 409,
      headers,
      body: JSON.stringify({
        success: false,
        versionConflict: true,
        error: `Concurrent update conflict: expected version ${expectedVersionNumber}, but current version is ${metaRow.version_number}. Reload before saving.`,
        currentVersionNumber: metaRow.version_number,
        currentConfigVersion: metaRow.config_version,
      }),
    };
  }

  const [{ data: curSettings }, { data: curBlackouts }, { data: curDateLimits }] =
    await Promise.all([
      supabase.from('booking_rule_settings').select('*'),
      supabase.from('booking_blackout_periods').select('*'),
      supabase.from('booking_date_passenger_limits').select('*'),
    ]);

  let nextSettings: Array<AdminSettingInput & { id: string; packageId: string | null }> = (
    curSettings || []
  ).map((s: any) => ({
    id: s.id,
    scope: s.scope,
    packageId: s.package_id || null,
    allowSameDayBooking: Boolean(s.allow_same_day_booking),
    cutoffEnabled: Boolean(s.cutoff_enabled),
    dailyCutoffTimePanama: s.daily_cutoff_time_panama || null,
    minAdvanceNoticeEnabled: Boolean(s.min_advance_notice_enabled),
    minAdvanceNoticeDays: s.min_advance_notice_days ?? 0,
    maxPassengersEnabled: Boolean(s.max_passengers_enabled),
    maxPassengersPerBooking: s.max_passengers_per_booking ?? null,
    largeGroupThreshold: s.large_group_threshold ?? null,
    blockedDaysOfWeek: s.blocked_days_of_week || [],
    isActive: Boolean(s.is_active),
  }));

  let nextBlackouts: Array<
    AdminBlackoutInput & { id: string; packageId: string | null; endDate: string; isActive: boolean }
  > = (curBlackouts || []).map((b: any) => ({
    id: b.id,
    scope: b.scope,
    packageId: b.package_id || null,
    startDate: b.start_date,
    endDate: b.end_date,
    ...(b.reason_en && b.reason_es ? { reason: { en: b.reason_en, es: b.reason_es } } : {}),
    adminReason: b.admin_reason || null,
    isActive: Boolean(b.is_active),
  }));

  let nextDateLimits: Array<
    AdminDateLimitInput & { id: string; packageId: string | null; isActive: boolean }
  > = (curDateLimits || []).map((d: any) => ({
    id: d.id,
    scope: d.scope,
    packageId: d.package_id || null,
    targetDate: d.target_date,
    maxPassengersPerBooking: d.max_passengers_per_booking,
    adminNote: d.admin_note || null,
    isActive: Boolean(d.is_active),
  }));

  const action: AdminActionType =
    body.action ||
    (event.httpMethod === 'DELETE'
      ? body.dateLimitId
        ? 'delete_date_limit'
        : 'delete_blackout'
      : event.httpMethod === 'POST'
      ? 'create_blackout'
      : event.httpMethod === 'PATCH'
      ? 'toggle_blackout'
      : 'atomic_update');

  let blackoutsToInspectOverlap: typeof nextBlackouts = [];
  let rpcSettingsPayload: typeof nextSettings | null = null;
  let rpcBlackoutsPayload: typeof nextBlackouts | null = null;
  let rpcDateLimitsPayload: typeof nextDateLimits | null = null;
  let deleteSettingIds: string[] = [];
  let deleteBlackoutIds: string[] = [];
  let deleteDateLimitIds: string[] = [];

  const validateDeleteIds = (
    rawList: unknown,
    fieldName: string,
    existingRows: Array<{ id: string; scope?: string; packageId?: string | null }>
  ): { ok: true; ids: string[] } | { ok: false; statusCode: number; error: string } => {
    if (rawList === undefined) return { ok: true, ids: [] };
    if (!Array.isArray(rawList)) {
      return { ok: false, statusCode: 400, error: `${fieldName} must be an array of IDs.` };
    }
    const seen = new Set<string>();
    const validated: string[] = [];
    for (const rawId of rawList) {
      const idStr = String(rawId || '').trim();
      if (!idStr) {
        return { ok: false, statusCode: 400, error: `Empty ID is not allowed in ${fieldName}.` };
      }
      if (seen.has(idStr)) {
        return { ok: false, statusCode: 400, error: `Duplicate ID "${idStr}" in ${fieldName}.` };
      }
      const existing = existingRows.find((r) => r.id === idStr);
      if (!existing) {
        return {
          ok: false,
          statusCode: UUID_REGEX.test(idStr) ? 404 : 400,
          error: `Delete target "${idStr}" in ${fieldName} does not exist or is invalid.`,
        };
      }
      if (
        fieldName === 'deletedSettingIds' &&
        !existing.packageId &&
        (existing.scope === 'all' || existing.scope === 'day-tour' || existing.scope === 'overnight')
      ) {
        return {
          ok: false,
          statusCode: 400,
          error: `Core booking rule scope "${existing.scope}" (${idStr}) cannot be deleted.`,
        };
      }
      seen.add(idStr);
      validated.push(idStr);
    }
    return { ok: true, ids: validated };
  };

  if (action === 'atomic_update' || action === 'update_settings') {
    const delSetCheck = validateDeleteIds(body.deletedSettingIds, 'deletedSettingIds', nextSettings);
    if (!delSetCheck.ok) {
      return {
        statusCode: delSetCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: delSetCheck.error }),
      };
    }
    deleteSettingIds = delSetCheck.ids;

    const delBlkCheck = validateDeleteIds(body.deletedBlackoutIds, 'deletedBlackoutIds', nextBlackouts);
    if (!delBlkCheck.ok) {
      return {
        statusCode: delBlkCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: delBlkCheck.error }),
      };
    }
    deleteBlackoutIds = delBlkCheck.ids;

    const delLimCheck = validateDeleteIds(
      body.deletedDateLimitIds,
      'deletedDateLimitIds',
      nextDateLimits
    );
    if (!delLimCheck.ok) {
      return {
        statusCode: delLimCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: delLimCheck.error }),
      };
    }
    deleteDateLimitIds = delLimCheck.ids;

    // Normalize canonical body.config payload (used by BookingRulesManager) into tabular arrays if provided
    let incomingSettings: AdminSettingInput[] | undefined = Array.isArray(body.settings)
      ? body.settings
      : undefined;
    let incomingBlackouts: AdminBlackoutInput[] | undefined = Array.isArray(body.blackouts)
      ? body.blackouts
      : undefined;
    let incomingDateLimits: AdminDateLimitInput[] | undefined = Array.isArray(body.dateLimits)
      ? body.dateLimits
      : undefined;

    if (body.config && typeof body.config === 'object') {
      const cfg = body.config;
      const findExistingSettingId = (scope: BookingRuleScope, packageId: string | null) =>
        nextSettings.find((s) => s.scope === scope && (s.packageId || null) === packageId)?.id;

      if (!incomingSettings) {
        const derived: AdminSettingInput[] = [
          {
            id: findExistingSettingId('all', null),
            scope: 'all',
            packageId: null,
            ...(cfg.generalRules || DEFAULT_BOOKING_RULES_CONFIG.generalRules),
            isActive: true,
          },
          {
            id: findExistingSettingId('day-tour', null),
            scope: 'day-tour',
            packageId: null,
            ...(cfg.dayTour || DEFAULT_BOOKING_RULES_CONFIG.dayTour),
            isActive: true,
          },
          {
            id: findExistingSettingId('overnight', null),
            scope: 'overnight',
            packageId: null,
            ...(cfg.overnight || DEFAULT_BOOKING_RULES_CONFIG.overnight),
            isActive: true,
          },
        ];
        if (cfg.packageOverrides && typeof cfg.packageOverrides === 'object') {
          for (const [pkgKey, ov] of Object.entries(cfg.packageOverrides)) {
            if (!ov || typeof ov !== 'object') continue;
            const pkgId = String(ov.packageId || pkgKey).trim();
            derived.push({
              id: findExistingSettingId(ov.category, pkgId),
              scope: ov.category,
              packageId: pkgId,
              allowSameDayBooking: ov.allowSameDayBooking,
              cutoffEnabled: ov.cutoffEnabled,
              dailyCutoffTimePanama: ov.dailyCutoffTimePanama,
              minAdvanceNoticeEnabled: ov.minAdvanceNoticeEnabled,
              minAdvanceNoticeDays: ov.minAdvanceNoticeDays,
              maxPassengersEnabled: ov.maxPassengersEnabled,
              maxPassengersPerBooking: ov.maxPassengersPerBooking,
              largeGroupThreshold: ov.largeGroupThreshold,
              blockedDaysOfWeek: ov.blockedDaysOfWeek,
              isActive: ov.isActive !== false,
            });
          }
        }
        incomingSettings = derived;
      }

      if (!incomingBlackouts && Array.isArray(cfg.blackoutPeriods)) {
        incomingBlackouts = cfg.blackoutPeriods.map((b) => ({
          id: b.id,
          scope: b.scope,
          packageId: b.packageId || null,
          startDate: b.startDate,
          endDate: b.endDate || b.startDate,
          reason: b.reason,
          adminReason: b.adminReason ?? null,
          isActive: b.isActive !== false,
        }));
      }

      if (!incomingDateLimits && Array.isArray(cfg.datePassengerLimits)) {
        incomingDateLimits = cfg.datePassengerLimits.map((d) => ({
          id: d.id,
          scope: d.scope,
          packageId: d.packageId || null,
          targetDate: d.targetDate,
          maxPassengersPerBooking: d.maxPassengersPerBooking,
          adminNote: d.adminNote ?? null,
          isActive: d.isActive !== false,
        }));
      }
    }

    if (Array.isArray(incomingSettings)) {
      if (incomingSettings.length === 0) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: 'Core booking rule scopes (all, day-tour, overnight) cannot be empty.',
          }),
        };
      }
      const normalizedSettings: typeof nextSettings = [];
      const seenKeys = new Set<string>();
      const seenIds = new Set<string>();
      const deleteSet = new Set(deleteSettingIds);
      for (const rawS of incomingSettings) {
        const res = normalizeSettingInput(rawS);
        if (!res.valid || !res.setting) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({ success: false, error: res.error }),
          };
        }
        const key = `${res.setting.scope}::${res.setting.packageId || '__DEFAULT__'}`;
        if (seenKeys.has(key)) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Duplicate booking rule setting for scope "${res.setting.scope}" package "${res.setting.packageId || 'default'}".`,
            }),
          };
        }
        if (seenIds.has(res.setting.id) || deleteSet.has(res.setting.id)) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Conflicting or duplicate setting ID "${res.setting.id}".`,
            }),
          };
        }
        seenKeys.add(key);
        seenIds.add(res.setting.id);
        normalizedSettings.push(res.setting);
      }

      // Omission safety: existing settings omitted from non-empty submission require explicit deletedSettingIds
      const omittedSettingIds = nextSettings
        .filter((s) => !seenIds.has(s.id))
        .map((s) => s.id)
        .filter((id) => !deleteSet.has(id));
      if (omittedSettingIds.length > 0) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: `Omitted existing setting row(s) (${omittedSettingIds.join(', ')}) cannot be removed implicitly; include them in deletedSettingIds if removing package overrides.`,
          }),
        };
      }

      const mergedMap = new Map<string, (typeof nextSettings)[number]>();
      for (const cur of nextSettings) {
        if (!deleteSet.has(cur.id)) mergedMap.set(cur.id, cur);
      }
      for (const upd of normalizedSettings) {
        mergedMap.set(upd.id, upd);
      }
      nextSettings = Array.from(mergedMap.values());
      rpcSettingsPayload = normalizedSettings;
    } else if (body.setting) {
      const res = normalizeSettingInput(body.setting);
      if (!res.valid || !res.setting) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ success: false, error: res.error }),
        };
      }
      const matchIdx = nextSettings.findIndex(
        (s) => s.scope === res.setting!.scope && (s.packageId || null) === res.setting!.packageId
      );
      const updatedSetting =
        matchIdx >= 0 ? { ...res.setting, id: nextSettings[matchIdx].id } : res.setting;
      if (matchIdx >= 0) {
        nextSettings[matchIdx] = updatedSetting;
      } else {
        nextSettings.push(updatedSetting);
      }
      rpcSettingsPayload = [updatedSetting];
    } else if (deleteSettingIds.length > 0) {
      const delSet = new Set(deleteSettingIds);
      nextSettings = nextSettings.filter((s) => !delSet.has(s.id));
    }

    if (Array.isArray(incomingBlackouts)) {
      const normalizedBlackouts: typeof nextBlackouts = [];
      const seenBlkIds = new Set<string>();
      const deleteSet = new Set(deleteBlackoutIds);
      for (const rawB of incomingBlackouts) {
        const res = normalizeBlackoutInput(rawB);
        if (!res.valid || !res.blackout) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({ success: false, error: res.error }),
          };
        }
        if (seenBlkIds.has(res.blackout.id) || deleteSet.has(res.blackout.id)) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Conflicting or duplicate blackout ID "${res.blackout.id}".`,
            }),
          };
        }
        seenBlkIds.add(res.blackout.id);
        normalizedBlackouts.push(res.blackout);
      }

      if (normalizedBlackouts.length === 0) {
        if ((curBlackouts || []).length > 0 && !body.confirmClearBlackouts) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              requiresClearConfirmation: true,
              clearTarget: 'blackouts',
              error:
                'Clearing all blackout periods requires explicit confirmation (confirmClearBlackouts: true).',
            }),
          };
        }
        nextBlackouts = [];
        rpcBlackoutsPayload = [];
      } else {
        const omittedBlackoutIds = nextBlackouts
          .filter((b) => !seenBlkIds.has(b.id))
          .map((b) => b.id)
          .filter((id) => !deleteSet.has(id));
        if (omittedBlackoutIds.length > 0) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Omitted existing blackout period(s) (${omittedBlackoutIds.join(', ')}) cannot be deleted implicitly; pass explicit IDs in deletedBlackoutIds.`,
            }),
          };
        }
        const mergedMap = new Map<string, (typeof nextBlackouts)[number]>();
        for (const cur of nextBlackouts) {
          if (!deleteSet.has(cur.id)) mergedMap.set(cur.id, cur);
        }
        for (const upd of normalizedBlackouts) {
          mergedMap.set(upd.id, upd);
        }
        nextBlackouts = Array.from(mergedMap.values());
        rpcBlackoutsPayload = normalizedBlackouts;
        blackoutsToInspectOverlap = normalizedBlackouts.filter((b) => b.isActive);
      }
    } else if (deleteBlackoutIds.length > 0) {
      const delSet = new Set(deleteBlackoutIds);
      nextBlackouts = nextBlackouts.filter((b) => !delSet.has(b.id));
    }

    if (Array.isArray(incomingDateLimits)) {
      const normalizedDateLimits: typeof nextDateLimits = [];
      const seenKeys = new Set<string>();
      const seenIds = new Set<string>();
      const deleteSet = new Set(deleteDateLimitIds);
      for (const rawD of incomingDateLimits) {
        const res = normalizeDateLimitInput(rawD);
        if (!res.valid || !res.dateLimit) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({ success: false, error: res.error }),
          };
        }
        const key = `${res.dateLimit.scope}::${res.dateLimit.packageId || '__DEFAULT__'}::${res.dateLimit.targetDate}`;
        if (seenKeys.has(key)) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Duplicate date passenger limit for ${res.dateLimit.targetDate} (${res.dateLimit.scope}).`,
            }),
          };
        }
        if (seenIds.has(res.dateLimit.id) || deleteSet.has(res.dateLimit.id)) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Conflicting or duplicate date limit ID "${res.dateLimit.id}".`,
            }),
          };
        }
        seenKeys.add(key);
        seenIds.add(res.dateLimit.id);
        normalizedDateLimits.push(res.dateLimit);
      }

      if (normalizedDateLimits.length === 0) {
        if ((curDateLimits || []).length > 0 && !body.confirmClearDateLimits) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              requiresClearConfirmation: true,
              clearTarget: 'dateLimits',
              error:
                'Clearing all date passenger limits requires explicit confirmation (confirmClearDateLimits: true).',
            }),
          };
        }
        nextDateLimits = [];
        rpcDateLimitsPayload = [];
      } else {
        const omittedLimitIds = nextDateLimits
          .filter((d) => !seenIds.has(d.id))
          .map((d) => d.id)
          .filter((id) => !deleteSet.has(id));
        if (omittedLimitIds.length > 0) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: `Omitted existing date passenger limit(s) (${omittedLimitIds.join(', ')}) cannot be deleted implicitly; pass explicit IDs in deletedDateLimitIds.`,
            }),
          };
        }
        const mergedMap = new Map<string, (typeof nextDateLimits)[number]>();
        for (const cur of nextDateLimits) {
          if (!deleteSet.has(cur.id)) mergedMap.set(cur.id, cur);
        }
        for (const upd of normalizedDateLimits) {
          mergedMap.set(upd.id, upd);
        }
        nextDateLimits = Array.from(mergedMap.values());
        rpcDateLimitsPayload = normalizedDateLimits;
      }
    } else if (deleteDateLimitIds.length > 0) {
      const delSet = new Set(deleteDateLimitIds);
      nextDateLimits = nextDateLimits.filter((d) => !delSet.has(d.id));
    }
  } else if (action === 'create_blackout') {
    if (!body.blackout) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'blackout object is required.' }),
      };
    }
    const res = normalizeBlackoutInput(body.blackout);
    if (!res.valid || !res.blackout) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: res.error }),
      };
    }
    nextBlackouts.push(res.blackout);
    rpcBlackoutsPayload = [res.blackout];
    if (res.blackout.isActive) {
      blackoutsToInspectOverlap = [res.blackout];
    }
  } else if (action === 'update_blackout') {
    if (!body.blackout || !body.blackout.id) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'blackout.id is required for update_blackout.' }),
      };
    }
    const targetIdx = nextBlackouts.findIndex((b) => b.id === body.blackout!.id);
    if (targetIdx === -1) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ success: false, error: `Blackout "${body.blackout.id}" not found.` }),
      };
    }
    const res = normalizeBlackoutInput(body.blackout);
    if (!res.valid || !res.blackout) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: res.error }),
      };
    }
    nextBlackouts[targetIdx] = res.blackout;
    rpcBlackoutsPayload = [res.blackout];
    if (res.blackout.isActive) {
      blackoutsToInspectOverlap = [res.blackout];
    }
  } else if (action === 'toggle_blackout') {
    const targetId = body.blackoutId || body.blackout?.id;
    if (!targetId || typeof body.isActive !== 'boolean') {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          success: false,
          error: 'blackoutId and boolean isActive are required for toggle_blackout.',
        }),
      };
    }
    const targetIdx = nextBlackouts.findIndex((b) => b.id === targetId);
    if (targetIdx === -1) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ success: false, error: `Blackout "${targetId}" not found.` }),
      };
    }
    const updatedBlk = { ...nextBlackouts[targetIdx], isActive: body.isActive };
    nextBlackouts[targetIdx] = updatedBlk;
    rpcBlackoutsPayload = [updatedBlk];
    if (body.isActive) {
      blackoutsToInspectOverlap = [updatedBlk];
    }
  } else if (action === 'delete_blackout') {
    const targetId =
      body.blackoutId || body.blackout?.id || event.queryStringParameters?.blackoutId;
    if (!targetId) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'blackoutId is required.' }),
      };
    }
    const cleanId = String(targetId).trim();
    const exists = nextBlackouts.some((b) => b.id === cleanId);
    if (!exists) {
      return {
        statusCode: UUID_REGEX.test(cleanId) ? 404 : 400,
        headers,
        body: JSON.stringify({ success: false, error: `Blackout "${cleanId}" not found or invalid.` }),
      };
    }
    nextBlackouts = nextBlackouts.filter((b) => b.id !== cleanId);
    if (nextBlackouts.length === 0) {
      if (!body.confirmClearBlackouts) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            requiresClearConfirmation: true,
            clearTarget: 'blackouts',
            error:
              'Clearing all blackout periods requires explicit confirmation (confirmClearBlackouts: true).',
          }),
        };
      }
    }
    deleteBlackoutIds = [cleanId];
  } else if (action === 'upsert_date_limit') {
    if (!body.dateLimit) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'dateLimit object is required.' }),
      };
    }
    const res = normalizeDateLimitInput(body.dateLimit);
    if (!res.valid || !res.dateLimit) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: res.error }),
      };
    }
    const matchIdx = nextDateLimits.findIndex(
      (d) =>
        d.id === res.dateLimit!.id ||
        (d.scope === res.dateLimit!.scope &&
          (d.packageId || null) === res.dateLimit!.packageId &&
          d.targetDate === res.dateLimit!.targetDate)
    );
    const updatedLim =
      matchIdx >= 0 ? { ...res.dateLimit, id: nextDateLimits[matchIdx].id } : res.dateLimit;
    if (matchIdx >= 0) {
      nextDateLimits[matchIdx] = updatedLim;
    } else {
      nextDateLimits.push(updatedLim);
    }
    rpcDateLimitsPayload = [updatedLim];
  } else if (action === 'delete_date_limit') {
    const targetId =
      body.dateLimitId || body.dateLimit?.id || event.queryStringParameters?.dateLimitId;
    if (!targetId) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'dateLimitId is required.' }),
      };
    }
    const cleanId = String(targetId).trim();
    const exists = nextDateLimits.some((d) => d.id === cleanId);
    if (!exists) {
      return {
        statusCode: UUID_REGEX.test(cleanId) ? 404 : 400,
        headers,
        body: JSON.stringify({
          success: false,
          error: `Date passenger limit "${cleanId}" not found or invalid.`,
        }),
      };
    }
    nextDateLimits = nextDateLimits.filter((d) => d.id !== cleanId);
    if (nextDateLimits.length === 0 && !body.confirmClearDateLimits) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          success: false,
          requiresClearConfirmation: true,
          clearTarget: 'dateLimits',
          error:
            'Clearing all date passenger limits requires explicit confirmation (confirmClearDateLimits: true).',
        }),
      };
    }
    deleteDateLimitIds = [cleanId];
  } else {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ success: false, error: `Unsupported action "${action}".` }),
    };
  }

  // Core settings invariant: 'all', 'day-tour', and 'overnight' base scope settings cannot be accidentally wiped
  const hasCoreScopes =
    nextSettings.some((s) => s.scope === 'all' && !s.packageId) &&
    nextSettings.some((s) => s.scope === 'day-tour' && !s.packageId) &&
    nextSettings.some((s) => s.scope === 'overnight' && !s.packageId);
  if (!hasCoreScopes) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({
        success: false,
        error:
          'Core booking rule scopes (all, day-tour, overnight) are required and cannot be cleared.',
      }),
    };
  }

  // Non-empty collection clear guards
  if ((curBlackouts || []).length > 0 && nextBlackouts.length === 0 && !body.confirmClearBlackouts) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({
        success: false,
        requiresClearConfirmation: true,
        clearTarget: 'blackouts',
        error:
          'Clearing all blackout periods requires explicit confirmation (confirmClearBlackouts: true).',
      }),
    };
  }

  if ((curDateLimits || []).length > 0 && nextDateLimits.length === 0 && !body.confirmClearDateLimits) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({
        success: false,
        requiresClearConfirmation: true,
        clearTarget: 'dateLimits',
        error:
          'Clearing all date passenger limits requires explicit confirmation (confirmClearDateLimits: true).',
      }),
    };
  }

  // Read-only reservation overlap inspection (NEVER mutates historical bookings)
  const overlapWarning = await inspectAffectedBookings(supabase, blackoutsToInspectOverlap);

  const { data: rpcResult, error: rpcErr } = await supabase.rpc('save_booking_rules_atomic', {
    p_expected_version_number: expectedVersionNumber,
    p_settings: rpcSettingsPayload,
    p_blackouts: rpcBlackoutsPayload,
    p_date_limits: rpcDateLimitsPayload,
    p_action: action,
    p_admin_user_id: authResult.adminUserId,
    p_admin_email: authResult.adminEmail,
    p_confirm_clear_blackouts: Boolean(body.confirmClearBlackouts),
    p_confirm_clear_date_limits: Boolean(body.confirmClearDateLimits),
    p_delete_setting_ids: deleteSettingIds,
    p_delete_blackout_ids: deleteBlackoutIds,
    p_delete_date_limit_ids: deleteDateLimitIds,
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
          error: 'Concurrent update conflict detected while saving booking rules. Please refresh and retry.',
        }),
      };
    }
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        success: false,
        error: rpcErr.message || 'Failed to persist booking rules changes atomically.',
      }),
    };
  }

  resetBookingRulesServiceCache();

  const updatedVersionNumber = rpcResult?.versionNumber ?? expectedVersionNumber + 1;
  const updatedConfigVersion =
    rpcResult?.configVersion || `2026.12.v${updatedVersionNumber}`;

  const canonicalUpdatedConfig = buildCanonicalBookingRulesConfig({
    configVersion: updatedConfigVersion,
    versionNumber: updatedVersionNumber,
    settings: nextSettings,
    blackouts: nextBlackouts,
    dateLimits: nextDateLimits,
  });

  const { data: latestAuditLogs } = await supabase
    .from('booking_rules_audit_logs')
    .select('id, action, version_number, config_version, admin_email, created_at')
    .order('created_at', { ascending: false })
    .limit(25);

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      success: true,
      persistentEnabled: backendPersistentEnabled,
      backendPersistentEnabled,
      action,
      versionNumber: updatedVersionNumber,
      configVersion: updatedConfigVersion,
      settings: nextSettings,
      blackouts: nextBlackouts,
      dateLimits: nextDateLimits,
      config: canonicalUpdatedConfig,
      auditLogs: formatAuditLogsForResponse(latestAuditLogs),
      ...(overlapWarning ? { overlapWarning } : {}),
    }),
  };
}

export const handler = async (event: NetlifyEvent) => {
  return executeAdminBookingRulesRequest(event);
};
