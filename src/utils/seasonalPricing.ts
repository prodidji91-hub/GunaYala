/**
 * Guna Yala Panama Travel — Centralized Seasonal Pricing Engine
 *
 * Provides authoritative calculation and validation for normal-season
 * and high-season rates using integer-cent arithmetic and Panama calendar dates.
 */

import {
  SeasonalPeriod,
  PackagePricingConfig,
  GlobalSeasonalPricingConfig,
  AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
} from '../data/seasonalPricing';

export interface SeasonalPricingResult {
  packageId: string;
  currency: 'USD';
  isHighSeason: boolean;
  seasonType: 'normal' | 'high';
  seasonName: { en: string; es: string } | null;
  travelDateISO: string | null;
  travelers: number;
  adults: number;
  children: number;
  ratePerPerson: number;
  ratePerPersonCents: number;
  subtotal: number;
  subtotalCents: number;
  taxRate: number;
  taxPercent: number;
  taxAmount: number;
  taxCents: number;
  onlineTotal: number;
  onlineTotalCents: number;
  configVersion: string;
}

/**
 * Checks whether a candidate travel date (YYYY-MM-DD) falls within an active high-season period.
 * Dates are compared inclusively as ISO strings in Panama calendar time.
 */
export function resolveSeasonalPeriod(
  travelDateISO: string | null | undefined,
  packageId = 'day-tour-panama-city',
  config: GlobalSeasonalPricingConfig = AUTHORITATIVE_SEASONAL_PRICING_CONFIG
): {
  isHighSeason: boolean;
  activePeriod: SeasonalPeriod | null;
} {
  if (!travelDateISO || typeof travelDateISO !== 'string') {
    return { isHighSeason: false, activePeriod: null };
  }

  const trimmedDate = travelDateISO.trim();
  const pkgConfig: PackagePricingConfig | undefined = config.packages[packageId];

  if (!pkgConfig || !pkgConfig.supportsSeasonalPricing) {
    return { isHighSeason: false, activePeriod: null };
  }

  const matched = pkgConfig.periods.find(
    (p) => p.isActive && trimmedDate >= p.startDate && trimmedDate <= p.endDate
  );

  return {
    isHighSeason: Boolean(matched),
    activePeriod: matched || null,
  };
}

/**
 * Quick boolean check for calendar cell styling or badges.
 */
export function isHighSeasonDate(
  travelDateISO: string | null | undefined,
  packageId = 'day-tour-panama-city',
  config: GlobalSeasonalPricingConfig = AUTHORITATIVE_SEASONAL_PRICING_CONFIG
): boolean {
  return resolveSeasonalPeriod(travelDateISO, packageId, config).isHighSeason;
}

/**
 * Authoritative price breakdown calculation using exact integer-cent arithmetic.
 *
 * Applicable rates for day-tour-panama-city:
 * - Normal: USD 145.00 + 7% ($10.15) = USD 155.15 total
 * - High:   USD 149.00 + 7% ($10.43) = USD 159.43 total
 *
 * Applicable rate for day-tour-port:
 * - Constant: USD 69.00 + 0% tax = USD 69.00 total
 */
export function calculateSeasonalDayTourPricing(params: {
  packageId: string;
  adults: number;
  children?: number;
  travelDateISO?: string | null;
  config?: GlobalSeasonalPricingConfig;
}): SeasonalPricingResult {
  const {
    packageId,
    adults,
    children = 0,
    travelDateISO = null,
    config = AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  } = params;

  const safeAdults = Number.isFinite(Number(adults))
    ? Math.max(0, Math.floor(Number(adults)))
    : 0;
  const safeChildren = Number.isFinite(Number(children))
    ? Math.max(0, Math.floor(Number(children)))
    : 0;
  const travelers = safeAdults + safeChildren;

  const pkgConfig: PackagePricingConfig =
    config.packages[packageId] || config.packages['day-tour-panama-city'];

  const { isHighSeason, activePeriod } = resolveSeasonalPeriod(
    travelDateISO,
    packageId,
    config
  );

  const ratePerPersonCents = isHighSeason
    ? pkgConfig.highRateCents
    : pkgConfig.normalRateCents;
  const ratePerPerson = Number((ratePerPersonCents / 100).toFixed(2));

  const subtotalCents = travelers * ratePerPersonCents;
  const taxCents =
    pkgConfig.taxPercent > 0
      ? Math.round((subtotalCents * pkgConfig.taxPercent) / 100)
      : 0;
  const onlineTotalCents = subtotalCents + taxCents;

  return {
    packageId: pkgConfig.packageId,
    currency: pkgConfig.currency,
    isHighSeason,
    seasonType: isHighSeason ? 'high' : 'normal',
    seasonName: activePeriod ? activePeriod.name : null,
    travelDateISO: travelDateISO ? travelDateISO.trim() : null,
    travelers,
    adults: safeAdults,
    children: safeChildren,
    ratePerPerson,
    ratePerPersonCents,
    subtotal: Number((subtotalCents / 100).toFixed(2)),
    subtotalCents,
    taxRate: pkgConfig.taxRate,
    taxPercent: pkgConfig.taxPercent,
    taxAmount: Number((taxCents / 100).toFixed(2)),
    taxCents,
    onlineTotal: Number((onlineTotalCents / 100).toFixed(2)),
    onlineTotalCents,
    configVersion: config.version,
  };
}

/**
 * Validates period definitions preventing invalid date formats or overlapping active periods.
 */
export function validateSeasonalPeriodsConfig(periods: SeasonalPeriod[]): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.startDate)) {
      errors.push(`Period "${p.id}" has invalid startDate format (YYYY-MM-DD required).`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.endDate)) {
      errors.push(`Period "${p.id}" has invalid endDate format (YYYY-MM-DD required).`);
    }
    if (p.startDate > p.endDate) {
      errors.push(`Period "${p.id}" has startDate after endDate (${p.startDate} > ${p.endDate}).`);
    }

    if (p.isActive) {
      for (let j = i + 1; j < periods.length; j++) {
        const other = periods[j];
        if (other.isActive) {
          const overlaps =
            p.startDate <= other.endDate && p.endDate >= other.startDate;
          if (overlaps) {
            errors.push(
              `Active periods "${p.id}" (${p.startDate}..${p.endDate}) and "${other.id}" (${other.startDate}..${other.endDate}) overlap.`
            );
          }
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
