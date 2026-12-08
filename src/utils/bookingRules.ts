/**
 * Guna Yala Panama Travel — Booking Rules Validation Architecture
 *
 * Modular, timezone-authoritative validation engine for customer-facing
 * calendars and server-side booking/checkout enforcement.
 *
 * Operational Timezone: America/Panama (UTC-5, Standard Time year-round).
 *
 * RULE PRECEDENCE & RESOLUTION ORDER (DETERMINISTIC, RESTRICTIVE-WINS):
 * 1. Scope & Exclusion Filter:
 *    - Sailing charters ('sailing-adventure', 'luxury-catamaran-charter',
 *      'private-custom-experience') and bookingType 'private-charter' are NEVER
 *      restricted by CMS day-tour, overnight, or general booking rules.
 * 2. Date Format & Past-Date Baseline:
 *    - Candidate date must be a strict real calendar YYYY-MM-DD >= today in Panama.
 * 3. Blackout Periods (Highest Operational Override):
 *    - Active blackouts matching 'all', category ('day-tour' | 'overnight'), or
 *      specific packageId block the date unconditionally. Cannot be bypassed by
 *      passenger-limit rules or permissive defaults.
 *    - Display reason priority: package-specific > single-date > category > 'all'.
 * 4. Same-Day Rule:
 *    - If any active applicable scope sets allowSameDayBooking = false (e.g.,
 *      Day Tours depart at 5:00 AM), today is blocked.
 * 5. Daily Cutoff Time (Next-Day Departures):
 *    - Across enabled cutoffs ('all', category, package override), the earliest
 *      (strictest) HH:MM Panama time wins. At or after HH:MM, tomorrow is blocked.
 * 6. Minimum Advance Notice (Local Panama Calendar Days):
 *    - Across enabled notice thresholds ('all', category, package override), the
 *      largest (strictest) calendar-day requirement wins. E.g., minAdvanceNoticeDays=2
 *      blocks today (0 days) and tomorrow (1 day) and allows today+2 (2 days).
 * 7. Per-Booking Passenger Limits:
 *    - Across active caps matching 'all', category, package override, and any active
 *      date-specific limit on travelDateISO, the smallest (strictest) positive cap
 *      applies per individual reservation (never aggregate daily capacity).
 */

function getPanamaTodayISOInternal(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Panama',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value || '1970';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

function isValidOvernightCalendarDate(dateStr: string): boolean {
  const trimmed = (dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;

  const [yStr, mStr, dStr] = trimmed.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  const day = parseInt(dStr, 10);

  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

function addDaysToISODate(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export type BookingScope = 'day-tour' | 'overnight';
export type BookingRuleScope = 'all' | 'day-tour' | 'overnight';

export const KNOWN_DAY_TOUR_PACKAGE_IDS = [
  'day-tour-panama-city',
  'day-tour-port',
] as const;

export const KNOWN_OVERNIGHT_PACKAGE_IDS = [
  'chichime-grande',
  'chichime-chico',
  'guasirdub',
  'perro-chico',
  'franklin-island',
  'yansailadub',
  'nurdub-community',
  'multi-day-exploration',
] as const;

export const EXCLUDED_BOOKING_RULE_PACKAGES = new Set<string>([
  'sailing-adventure',
  'luxury-catamaran-charter',
  'private-custom-experience',
  'monohull-charter',
  'catamaran-charter',
  'private-custom',
  'private-charter',
]);

/**
 * Suggested initial administrative defaults surfaced for future CMS convenience ONLY.
 * All new restrictions remain DISABLED by default in production configuration until
 * Petra explicitly enables and saves them.
 */
export const BOOKING_RULE_ADMIN_SUGGESTIONS = {
  dayTourCutoffTimePanama: '17:00',
  overnightMinAdvanceNoticeDays: 1,
  defaultMaxPassengersPerBooking: null as number | null,
  note: 'Suggested administrative values only — inactive by default until explicitly enabled.',
} as const;

export interface BlockedDateEntry {
  date: string; // YYYY-MM-DD
  reason?: { en: string; es: string };
}

export interface BlockedRangeEntry {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
  reason?: { en: string; es: string };
}

export interface BookingBlackoutPeriod {
  id: string;
  scope: BookingRuleScope;
  packageId?: string | null;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD (same as startDate for single-day block)
  isActive: boolean;
  reason?: { en: string; es: string }; // Publicly safe reason
  adminReason?: string | null; // Internal administrative note (excluded from public endpoints)
}

export interface DatePassengerLimitRule {
  id: string;
  scope: BookingRuleScope;
  packageId?: string | null;
  targetDate: string; // YYYY-MM-DD
  maxPassengersPerBooking: number;
  isActive: boolean;
  adminNote?: string | null; // Internal administrative note (excluded from public endpoints)
}

export interface ScopeBookingRules {
  /** Legacy hour threshold retained for compatibility; prefer calendar-day minAdvanceNoticeDays */
  minAdvanceNoticeHours: number;
  /** Minimum advance notice in whole Panama calendar days (0 or null = no extra days) */
  minAdvanceNoticeDays?: number | null;
  /** Whether minAdvanceNoticeDays is explicitly enabled (if undefined, true when > 0) */
  minAdvanceNoticeEnabled?: boolean;
  /** Same-day departure/inquiry allowed? (Default false for day-tour, true for overnight) */
  allowSameDayBooking: boolean;
  /** Daily next-day booking cutoff time in Panama 24h format "HH:MM" (e.g. "17:00") */
  dailyCutoffTimePanama: string | null;
  /** Whether dailyCutoffTimePanama is explicitly enabled (if undefined, true when non-null) */
  cutoffEnabled?: boolean;
  /** Specific blocked calendar dates (legacy/convenience inline structure) */
  blockedDates: BlockedDateEntry[];
  /** Blocked date ranges (legacy/convenience inline structure) */
  blockedRanges: BlockedRangeEntry[];
  /** Blocked days of week (0 = Sunday, 1 = Monday, ..., 6 = Saturday) */
  blockedDaysOfWeek: number[];
  /** Maximum passenger count per individual booking (null = inactive) */
  maxPassengersPerBooking: number | null;
  /** Whether maxPassengersPerBooking is explicitly enabled (if undefined, true when > 0) */
  maxPassengersEnabled?: boolean;
  /** Party size threshold that requires coordinator notice (null = inactive) */
  largeGroupThreshold: number | null;
  /** Retained optional placeholder only; aggregate capacity is NOT tracked here */
  dailyCapacityLimit: number | null;
}

export interface PackageBookingRuleOverride {
  packageId: string;
  category: BookingScope;
  isActive?: boolean;
  allowSameDayBooking?: boolean;
  cutoffEnabled?: boolean;
  dailyCutoffTimePanama?: string | null;
  minAdvanceNoticeEnabled?: boolean;
  minAdvanceNoticeDays?: number | null;
  maxPassengersEnabled?: boolean;
  maxPassengersPerBooking?: number | null;
  largeGroupThreshold?: number | null;
  blockedDaysOfWeek?: number[];
}

export interface BookingRulesConfiguration {
  version: string;
  versionNumber?: number;
  timezone: 'America/Panama';
  dayTour: ScopeBookingRules;
  overnight: ScopeBookingRules;
  generalRules?: ScopeBookingRules;
  blackoutPeriods?: BookingBlackoutPeriod[];
  datePassengerLimits?: DatePassengerLimitRule[];
  packageOverrides?: Record<string, PackageBookingRuleOverride>;
}

/**
 * Default production configuration preserving existing approved Phase 3.2C.1 behavior:
 * - Operating 365 days a year (no default blackouts)
 * - Day tours: Earliest online booking date is Tomorrow in Panama time (5:00 AM departure)
 * - Overnight stays: Inquiries allowed from today onward in Panama time (flexible or exact)
 * - All new optional restrictions (cutoffs, advance notice days, max passengers,
 *   blackouts, date-specific limits) remain DISABLED until configured by Petra.
 */
export const DEFAULT_BOOKING_RULES_CONFIG: BookingRulesConfiguration = {
  version: '2026.12.02',
  versionNumber: 1,
  timezone: 'America/Panama',
  generalRules: {
    minAdvanceNoticeHours: 0,
    minAdvanceNoticeDays: 0,
    allowSameDayBooking: true,
    dailyCutoffTimePanama: null,
    blockedDates: [],
    blockedRanges: [],
    blockedDaysOfWeek: [],
    maxPassengersPerBooking: null,
    largeGroupThreshold: null,
    dailyCapacityLimit: null,
  },
  dayTour: {
    minAdvanceNoticeHours: 0,
    minAdvanceNoticeDays: 0,
    allowSameDayBooking: false,
    dailyCutoffTimePanama: null,
    blockedDates: [],
    blockedRanges: [],
    blockedDaysOfWeek: [],
    maxPassengersPerBooking: null,
    largeGroupThreshold: null,
    dailyCapacityLimit: null,
  },
  overnight: {
    minAdvanceNoticeHours: 0,
    minAdvanceNoticeDays: 0,
    allowSameDayBooking: true,
    dailyCutoffTimePanama: null,
    blockedDates: [],
    blockedRanges: [],
    blockedDaysOfWeek: [],
    maxPassengersPerBooking: null,
    largeGroupThreshold: null,
    dailyCapacityLimit: null,
  },
  blackoutPeriods: [],
  datePassengerLimits: [],
  packageOverrides: {},
};

export interface PanamaDateTimeBreakdown {
  isoDate: string; // YYYY-MM-DD
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
  seconds: number;
  timeString24h: string; // HH:MM
}

/**
 * Returns current date and time elements computed in America/Panama timezone (UTC-5).
 */
export function getPanamaDateTime(now: Date = new Date()): PanamaDateTimeBreakdown {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Panama',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(now);
  const partMap: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      partMap[p.type] = p.value;
    }
  }

  const year = parseInt(partMap.year, 10);
  const month = parseInt(partMap.month, 10);
  const day = parseInt(partMap.day, 10);
  const rawHour = parseInt(partMap.hour, 10);
  const hours = rawHour === 24 ? 0 : rawHour;
  const minutes = parseInt(partMap.minute, 10);
  const seconds = parseInt(partMap.second, 10);

  const hhStr = String(hours).padStart(2, '0');
  const mmStr = String(minutes).padStart(2, '0');
  const isoDate = `${partMap.year}-${partMap.month}-${partMap.day}`;
  const timeString24h = `${hhStr}:${mmStr}`;

  return {
    isoDate,
    year,
    month,
    day,
    hours,
    minutes,
    seconds,
    timeString24h,
  };
}

/**
 * Pure calendar-day integer difference (toDateISO - fromDateISO) in whole UTC days.
 */
export function diffCalendarDaysISO(fromDateISO: string, toDateISO: string): number {
  const [fy, fm, fd] = fromDateISO.split('-').map(Number);
  const [ty, tm, td] = toDateISO.split('-').map(Number);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function isValidTime24hString(timeStr: string | null | undefined): boolean {
  if (!timeStr || typeof timeStr !== 'string') return false;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr.trim());
}

/**
 * Determines whether CMS booking rules apply to the requested booking type / package.
 * Sailing charters and private custom charters are strictly excluded.
 */
export function isBookingRulesApplicable(
  bookingTypeOrScope?: string | null,
  packageId?: string | null,
  experienceTitle?: string | null
): boolean {
  const bt = (bookingTypeOrScope || '').trim().toLowerCase();
  if (bt === 'private-charter' || bt === 'sailing' || bt === 'catamaran' || bt === 'private-custom') {
    return false;
  }

  const normalizedPkg = (packageId || '').trim().toLowerCase();
  if (normalizedPkg && EXCLUDED_BOOKING_RULE_PACKAGES.has(normalizedPkg)) {
    return false;
  }

  const normalizedTitle = (experienceTitle || '').trim().toLowerCase();
  if (normalizedTitle) {
    if (
      normalizedTitle.includes('sailing') ||
      normalizedTitle.includes('catamaran') ||
      normalizedTitle.includes('monohull') ||
      normalizedTitle.includes('velero') ||
      normalizedTitle.includes('catamarán') ||
      normalizedTitle.includes('private & custom') ||
      normalizedTitle.includes('experiencia privada y personalizada')
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Normalizes incoming API/frontend package identifiers and experience titles
 * into canonical package IDs and rule scopes.
 */
export function resolveBookingPackageContext(params: {
  bookingType?: string | null;
  packageId?: string | null;
  experienceTitle?: string | null;
}): {
  scope: BookingScope | 'private-charter';
  packageId: string | null;
  isExcluded: boolean;
} {
  const rawType = (params.bookingType || '').trim().toLowerCase();
  const rawPkg = (params.packageId || '').trim().toLowerCase();
  const rawTitle = (params.experienceTitle || '').trim().toLowerCase();

  if (!isBookingRulesApplicable(rawType, rawPkg, rawTitle)) {
    return {
      scope: 'private-charter',
      packageId: rawPkg || null,
      isExcluded: true,
    };
  }

  const scope: BookingScope =
    rawType === 'day-trip' || rawType === 'day-tour' ? 'day-tour' : 'overnight';

  // Explicit packageId lookup
  if (rawPkg) {
    if ((KNOWN_DAY_TOUR_PACKAGE_IDS as readonly string[]).includes(rawPkg)) {
      return { scope: 'day-tour', packageId: rawPkg, isExcluded: false };
    }
    if ((KNOWN_OVERNIGHT_PACKAGE_IDS as readonly string[]).includes(rawPkg)) {
      return { scope: 'overnight', packageId: rawPkg, isExcluded: false };
    }
    if (rawPkg === 'overnight-island-stay') {
      return { scope: 'overnight', packageId: 'chichime-grande', isExcluded: false };
    }
  }

  // Experience title heuristics
  if (rawTitle) {
    if (
      rawTitle.includes('cartí') ||
      rawTitle.includes('carti') ||
      rawTitle.includes('port')
    ) {
      return { scope: 'day-tour', packageId: 'day-tour-port', isExcluded: false };
    }
    if (scope === 'day-tour' || rawTitle.includes('day tour') || rawTitle.includes('un día')) {
      return { scope: 'day-tour', packageId: 'day-tour-panama-city', isExcluded: false };
    }
    for (const ovId of KNOWN_OVERNIGHT_PACKAGE_IDS) {
      const token = ovId.replace(/-/g, ' ');
      if (rawTitle.includes(ovId) || rawTitle.includes(token)) {
        return { scope: 'overnight', packageId: ovId, isExcluded: false };
      }
    }
    if (rawTitle.includes('multi-day') || rawTitle.includes('expedición multidía')) {
      return { scope: 'overnight', packageId: 'multi-day-exploration', isExcluded: false };
    }
  }

  return {
    scope,
    packageId: rawPkg || (scope === 'day-tour' ? 'day-tour-panama-city' : null),
    isExcluded: false,
  };
}

function isCutoffActive(rules?: Partial<ScopeBookingRules | PackageBookingRuleOverride> | null): boolean {
  if (!rules || !isValidTime24hString(rules.dailyCutoffTimePanama)) return false;
  if (rules.cutoffEnabled === false) return false;
  if (rules.cutoffEnabled === true) return true;
  return Boolean(rules.dailyCutoffTimePanama);
}

function isAdvanceNoticeActive(
  rules?: Partial<ScopeBookingRules | PackageBookingRuleOverride> | null
): boolean {
  if (!rules) return false;
  if (rules.minAdvanceNoticeEnabled === false) return false;
  if (rules.minAdvanceNoticeEnabled === true) return true;
  const days = rules.minAdvanceNoticeDays;
  return typeof days === 'number' && Number.isFinite(days) && days > 0;
}

function isMaxPassengersActive(
  rules?: Partial<ScopeBookingRules | PackageBookingRuleOverride> | null
): boolean {
  if (!rules) return false;
  if (rules.maxPassengersEnabled === false) return false;
  if (rules.maxPassengersEnabled === true) return true;
  const max = rules.maxPassengersPerBooking;
  return typeof max === 'number' && Number.isFinite(max) && max > 0;
}

function timeToMinutes(time24h: string): number {
  const [h, m] = time24h.split(':').map((n) => parseInt(n, 10));
  return h * 60 + m;
}

export interface ResolvedEffectiveBookingRules {
  scope: BookingScope;
  packageId: string | null;
  allowSameDayBooking: boolean;
  strictestCutoffTimePanama: string | null;
  strictestMinAdvanceNoticeDays: number;
  strictestMaxPassengersPerBooking: number | null;
  blockedDaysOfWeek: number[];
  largeGroupThreshold: number | null;
}

/**
 * Resolves effective deterministic rules across:
 *   1. generalRules ('all')
 *   2. category rules ('day-tour' | 'overnight')
 *   3. package-specific override (packageOverrides[packageId])
 * Restrictive operational settings ALWAYS take precedence over general permissive defaults.
 */
export function resolveEffectiveBookingRules(
  scope: BookingScope = 'day-tour',
  config: BookingRulesConfiguration = DEFAULT_BOOKING_RULES_CONFIG,
  packageId?: string | null,
  travelDateISO?: string | null
): ResolvedEffectiveBookingRules {
  const general = config.generalRules;
  const category = scope === 'day-tour' ? config.dayTour : config.overnight;
  const pkgOverride =
    packageId && config.packageOverrides && config.packageOverrides[packageId]?.isActive !== false
      ? config.packageOverrides[packageId]
      : undefined;

  // Allow same-day only if none of the active applicable layers forbid it
  const allowSameDayBooking =
    (general?.allowSameDayBooking ?? true) &&
    category.allowSameDayBooking &&
    (pkgOverride?.allowSameDayBooking ?? true);

  // Strictest (earliest) enabled next-day cutoff
  const candidateCutoffs: string[] = [];
  if (isCutoffActive(general) && general?.dailyCutoffTimePanama) {
    candidateCutoffs.push(general.dailyCutoffTimePanama);
  }
  if (isCutoffActive(category) && category.dailyCutoffTimePanama) {
    candidateCutoffs.push(category.dailyCutoffTimePanama);
  }
  if (isCutoffActive(pkgOverride) && pkgOverride?.dailyCutoffTimePanama) {
    candidateCutoffs.push(pkgOverride.dailyCutoffTimePanama);
  }

  let strictestCutoffTimePanama: string | null = null;
  for (const cutoff of candidateCutoffs) {
    if (
      !strictestCutoffTimePanama ||
      timeToMinutes(cutoff) < timeToMinutes(strictestCutoffTimePanama)
    ) {
      strictestCutoffTimePanama = cutoff;
    }
  }

  // Strictest (highest) enabled minimum advance notice days
  let strictestMinAdvanceNoticeDays = 0;
  for (const layer of [general, category, pkgOverride]) {
    if (isAdvanceNoticeActive(layer) && typeof layer?.minAdvanceNoticeDays === 'number') {
      strictestMinAdvanceNoticeDays = Math.max(
        strictestMinAdvanceNoticeDays,
        Math.floor(layer.minAdvanceNoticeDays)
      );
    }
  }

  // Strictest (lowest positive) per-booking max passengers across general, category, package, and date limit
  const candidateMaxCaps: number[] = [];
  for (const layer of [general, category, pkgOverride]) {
    if (isMaxPassengersActive(layer) && typeof layer?.maxPassengersPerBooking === 'number') {
      candidateMaxCaps.push(Math.floor(layer.maxPassengersPerBooking));
    }
  }

  if (travelDateISO && Array.isArray(config.datePassengerLimits)) {
    for (const dateLimit of config.datePassengerLimits) {
      if (!dateLimit.isActive || dateLimit.targetDate !== travelDateISO) continue;
      const scopeMatches = dateLimit.scope === 'all' || dateLimit.scope === scope;
      if (!scopeMatches) continue;
      if (dateLimit.packageId && dateLimit.packageId !== packageId) continue;
      if (dateLimit.maxPassengersPerBooking > 0) {
        candidateMaxCaps.push(Math.floor(dateLimit.maxPassengersPerBooking));
      }
    }
  }

  const strictestMaxPassengersPerBooking =
    candidateMaxCaps.length > 0 ? Math.min(...candidateMaxCaps) : null;

  // Union of blocked days of week
  const dowSet = new Set<number>([
    ...(general?.blockedDaysOfWeek || []),
    ...(category.blockedDaysOfWeek || []),
    ...(pkgOverride?.blockedDaysOfWeek || []),
  ]);

  const largeGroupCandidates = [
    general?.largeGroupThreshold,
    category.largeGroupThreshold,
    pkgOverride?.largeGroupThreshold,
  ].filter((n): n is number => typeof n === 'number' && n > 0);

  return {
    scope,
    packageId: packageId || null,
    allowSameDayBooking,
    strictestCutoffTimePanama,
    strictestMinAdvanceNoticeDays,
    strictestMaxPassengersPerBooking,
    blockedDaysOfWeek: Array.from(dowSet),
    largeGroupThreshold:
      largeGroupCandidates.length > 0 ? Math.min(...largeGroupCandidates) : null,
  };
}

/**
 * Returns the earliest selectable ISO calendar date for the given scope and package
 * in America/Panama timezone (accounts for same-day and minimum advance notice days).
 */
export function getPanamaMinSelectableDateISO(
  scope: BookingScope = 'day-tour',
  config: BookingRulesConfiguration = DEFAULT_BOOKING_RULES_CONFIG,
  packageId?: string | null,
  now: Date = new Date()
): string {
  const panamaNow = getPanamaDateTime(now);
  if (!isBookingRulesApplicable(scope, packageId)) {
    return panamaNow.isoDate;
  }

  const effective = resolveEffectiveBookingRules(scope, config, packageId);
  let minOffsetDays = effective.allowSameDayBooking ? 0 : 1;

  if (effective.strictestMinAdvanceNoticeDays > minOffsetDays) {
    minOffsetDays = effective.strictestMinAdvanceNoticeDays;
  }

  // If next-day cutoff has already passed in Panama for tomorrow, advance min selectable (Day Tours only)
  if (scope === 'day-tour' && minOffsetDays <= 1 && effective.strictestCutoffTimePanama) {
    const nowMins = panamaNow.hours * 60 + panamaNow.minutes;
    const cutoffMins = timeToMinutes(effective.strictestCutoffTimePanama);
    if (nowMins >= cutoffMins) {
      minOffsetDays = Math.max(minOffsetDays, 2);
    }
  }

  return addDaysToISODate(panamaNow.isoDate, minOffsetDays);
}

export type DateRestrictionReasonCode =
  | 'invalid_format'
  | 'past_date'
  | 'same_day_not_allowed'
  | 'advance_notice_required'
  | 'cutoff_passed'
  | 'blocked_date'
  | 'blocked_range'
  | 'blocked_day_of_week';

export interface DateRuleEvaluation {
  isSelectable: boolean;
  reasonCode?: DateRestrictionReasonCode;
  reasonText?: { en: string; es: string };
}

function findHighestPriorityBlackout(
  dateISO: string,
  scope: BookingScope,
  config: BookingRulesConfiguration,
  packageId?: string | null
): { kind: 'blocked_date' | 'blocked_range'; reason?: { en: string; es: string } } | null {
  const matches: Array<{
    priority: number;
    kind: 'blocked_date' | 'blocked_range';
    reason?: { en: string; es: string };
  }> = [];

  const categoryRules = scope === 'day-tour' ? config.dayTour : config.overnight;
  const generalRules = config.generalRules;

  // 1. Unified blackoutPeriods (authoritative DB & config periods)
  for (const period of config.blackoutPeriods || []) {
    if (!period.isActive) continue;
    if (period.scope !== 'all' && period.scope !== scope) continue;
    if (period.packageId && period.packageId !== packageId) continue;
    if (dateISO < period.startDate || dateISO > period.endDate) continue;

    const isSingleDay = period.startDate === period.endDate;
    let priority = 1; // scope === 'all' range
    if (period.packageId && period.packageId === packageId) priority += 40;
    else if (period.scope === scope) priority += 20;
    if (isSingleDay) priority += 10;

    matches.push({
      priority,
      kind: isSingleDay ? 'blocked_date' : 'blocked_range',
      reason: period.reason,
    });
  }

  // 2. Inline scope blockedDates / blockedRanges (preserves Test 17 & legacy callers)
  for (const [layerScope, layer] of [
    ['all', generalRules] as const,
    [scope, categoryRules] as const,
  ]) {
    if (!layer) continue;
    for (const bd of layer.blockedDates || []) {
      if (bd.date === dateISO) {
        matches.push({
          priority: layerScope === scope ? 35 : 15,
          kind: 'blocked_date',
          reason: bd.reason,
        });
      }
    }
    for (const br of layer.blockedRanges || []) {
      if (dateISO >= br.start && dateISO <= br.end) {
        matches.push({
          priority: layerScope === scope ? 25 : 5,
          kind: 'blocked_range',
          reason: br.reason,
        });
      }
    }
  }

  if (matches.length === 0) return null;
  matches.sort((a, b) => b.priority - a.priority);
  return { kind: matches[0].kind, reason: matches[0].reason };
}

/**
 * Validates a candidate travel date against operational rules in America/Panama timezone.
 */
export function evaluateDateSelectability(
  candidateDateISO: string,
  scope: BookingScope = 'day-tour',
  config: BookingRulesConfiguration = DEFAULT_BOOKING_RULES_CONFIG,
  now: Date = new Date(),
  packageId?: string | null
): DateRuleEvaluation {
  const dateTrimmed = (candidateDateISO || '').trim();

  // 1. Format check
  if (!isValidOvernightCalendarDate(dateTrimmed)) {
    return {
      isSelectable: false,
      reasonCode: 'invalid_format',
      reasonText: {
        en: 'Invalid calendar date format (YYYY-MM-DD required).',
        es: 'Formato de fecha de calendario inválido (se requiere AAAA-MM-DD).',
      },
    };
  }

  const panamaNow = getPanamaDateTime(now);
  const todayPanama = panamaNow.isoDate;

  // 2. Past date baseline check (always enforced)
  if (dateTrimmed < todayPanama) {
    return {
      isSelectable: false,
      reasonCode: 'past_date',
      reasonText: {
        en: 'Travel date cannot be in the past.',
        es: 'La fecha de viaje no puede estar en el pasado.',
      },
    };
  }

  // 3. Excluded sailing / private-charter experiences are never blocked by CMS booking rules
  if (!isBookingRulesApplicable(scope, packageId)) {
    return { isSelectable: true };
  }

  const tomorrowPanama = addDaysToISODate(todayPanama, 1);
  const effective = resolveEffectiveBookingRules(scope, config, packageId, dateTrimmed);

  // 4. Highest Operational Override: Blackout dates / ranges
  // Checked before timing rules so explicit blackouts cannot be bypassed and surface clear blackout reasons.
  const matchedBlackout = findHighestPriorityBlackout(dateTrimmed, scope, config, packageId);
  if (matchedBlackout) {
    return {
      isSelectable: false,
      reasonCode: matchedBlackout.kind,
      reasonText:
        matchedBlackout.reason ||
        (matchedBlackout.kind === 'blocked_date'
          ? {
              en: 'This date is currently unavailable for online reservations.',
              es: 'Esta fecha no está disponible actualmente para reservas en línea.',
            }
          : {
              en: 'This date falls within an unavailable operational period.',
              es: 'Esta fecha coincide con un periodo de operaciones no disponible.',
            }),
    };
  }

  // 5. Same-day booking check (tours depart at 5:00 AM)
  if (dateTrimmed === todayPanama && !effective.allowSameDayBooking) {
    return {
      isSelectable: false,
      reasonCode: 'same_day_not_allowed',
      reasonText: {
        en: 'Same-day departures are not available as tours depart at 5:00 AM. Earliest available date is tomorrow.',
        es: 'No es posible reservar para el mismo día ya que los tours salen a las 5:00 AM. La fecha más próxima es mañana.',
      },
    };
  }

  // 6. Minimum advance notice check (local Panama calendar-day boundary)
  if (effective.strictestMinAdvanceNoticeDays > 0) {
    const daysAhead = diffCalendarDaysISO(todayPanama, dateTrimmed);
    if (daysAhead < effective.strictestMinAdvanceNoticeDays) {
      return {
        isSelectable: false,
        reasonCode: 'advance_notice_required',
        reasonText: {
          en: `This experience requires at least ${effective.strictestMinAdvanceNoticeDays} days of advance notice in Panama time.`,
          es: `Esta experiencia requiere al menos ${effective.strictestMinAdvanceNoticeDays} días de anticipación según la hora de Panamá.`,
        },
      };
    }
  }

  // 7. Next-day booking cutoff time check (America/Panama HH:MM) — Day Tours only
  if (scope === 'day-tour' && dateTrimmed === tomorrowPanama && effective.strictestCutoffTimePanama) {
    const currentMinutesOfDay = panamaNow.hours * 60 + panamaNow.minutes;
    const cutoffMinutesOfDay = timeToMinutes(effective.strictestCutoffTimePanama);

    if (currentMinutesOfDay >= cutoffMinutesOfDay) {
      return {
        isSelectable: false,
        reasonCode: 'cutoff_passed',
        reasonText: {
          en: `Booking cutoff for tomorrow passed at ${effective.strictestCutoffTimePanama} Panama time. Please select a later available date.`,
          es: `El horario límite de reserva para mañana cerró a las ${effective.strictestCutoffTimePanama} hora de Panamá. Seleccione una fecha posterior disponible.`,
        },
      };
    }
  }

  // 8. Blocked days of week
  const [yStr, mStr, dStr] = dateTrimmed.split('-');
  const utcDate = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr), 12, 0, 0));
  const dayOfWeek = utcDate.getUTCDay(); // 0=Sunday, 6=Saturday
  if (effective.blockedDaysOfWeek.includes(dayOfWeek)) {
    return {
      isSelectable: false,
      reasonCode: 'blocked_day_of_week',
      reasonText: {
        en: 'Excursions are not scheduled on this day of the week.',
        es: 'No hay excursiones programadas para este día de la semana.',
      },
    };
  }

  return { isSelectable: true };
}

export interface PartySizeEvaluation {
  valid: boolean;
  isLargeGroup: boolean;
  appliedMaxPassengers?: number | null;
  message?: { en: string; es: string };
}

/**
 * Validates requested traveler counts against maximum per-booking limits
 * (never aggregate capacity) and coordinator threshold notices.
 */
export function evaluatePartySize(
  adults: number,
  children: number = 0,
  scope: BookingScope = 'day-tour',
  config: BookingRulesConfiguration = DEFAULT_BOOKING_RULES_CONFIG,
  travelDateISO?: string | null,
  packageId?: string | null
): PartySizeEvaluation {
  const safeAdults = Math.max(0, Math.floor(adults || 0));
  const safeChildren = Math.max(0, Math.floor(children || 0));
  const total = safeAdults + safeChildren;

  if (safeAdults < 1 || total < 1) {
    return {
      valid: false,
      isLargeGroup: false,
      message: {
        en: 'At least 1 adult traveler is required.',
        es: 'Se requiere al menos 1 pasajero adulto.',
      },
    };
  }

  // Sailing and private custom charters are excluded from CMS per-booking limits
  if (!isBookingRulesApplicable(scope, packageId)) {
    return {
      valid: true,
      isLargeGroup: false,
      appliedMaxPassengers: null,
    };
  }

  const effective = resolveEffectiveBookingRules(
    scope,
    config,
    packageId,
    travelDateISO && isValidOvernightCalendarDate(travelDateISO.trim())
      ? travelDateISO.trim()
      : undefined
  );

  if (
    effective.strictestMaxPassengersPerBooking !== null &&
    effective.strictestMaxPassengersPerBooking > 0 &&
    total > effective.strictestMaxPassengersPerBooking
  ) {
    return {
      valid: false,
      isLargeGroup: true,
      appliedMaxPassengers: effective.strictestMaxPassengersPerBooking,
      message: {
        en: `Online bookings are limited to ${effective.strictestMaxPassengersPerBooking} guests per reservation. For larger groups, please contact Petra directly on WhatsApp.`,
        es: `Las reservas en línea están limitadas a ${effective.strictestMaxPassengersPerBooking} personas por reserva. Para grupos más grandes, contáctenos directamente por WhatsApp.`,
      },
    };
  }

  const isLargeGroup =
    effective.largeGroupThreshold !== null &&
    effective.largeGroupThreshold > 0 &&
    total >= effective.largeGroupThreshold;

  return {
    valid: true,
    isLargeGroup,
    appliedMaxPassengers: effective.strictestMaxPassengersPerBooking,
    message: isLargeGroup
      ? {
          en: `Note: Bookings of ${effective.largeGroupThreshold}+ guests may be split across multiple 4x4 vehicles for comfort.`,
          es: `Nota: Los grupos de ${effective.largeGroupThreshold}+ personas pueden coordinarse en múltiples vehículos 4x4 para mayor comodidad.`,
        }
      : undefined,
  };
}
