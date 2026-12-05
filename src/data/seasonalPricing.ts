/**
 * Guna Yala Panama Travel — Confirmed Seasonal Pricing Configuration
 *
 * Source of truth for package pricing rules, high-season periods,
 * and tax rates confirmed by Petra.
 */

export interface SeasonalPeriod {
  id: string;
  name: {
    en: string;
    es: string;
  };
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  isActive: boolean;
}

export interface PackagePricingConfig {
  packageId: string;
  currency: 'USD';
  normalRateDollars: number;
  normalRateCents: number;
  highRateDollars: number;
  highRateCents: number;
  taxPercent: number; // e.g. 7 for 7% ITBMS
  taxRate: number; // e.g. 0.07
  supportsSeasonalPricing: boolean;
  versionNumber?: number;
  configVersion?: string;
  periods: SeasonalPeriod[];
}

export interface GlobalSeasonalPricingConfig {
  version: string;
  versionNumber?: number;
  timezone: 'America/Panama';
  packages: Record<string, PackagePricingConfig>;
}

/**
 * Confirmed high-season periods for Panama City Day Tour (day-tour-panama-city)
 * Exact dates confirmed by Petra. Both start and end dates are inclusive.
 */
export const CONFIRMED_HIGH_SEASON_PERIODS: SeasonalPeriod[] = [
  {
    id: 'christmas-new-year-2026-2027',
    name: {
      en: 'Christmas and New Year',
      es: 'Navidad y Año Nuevo',
    },
    startDate: '2026-12-20',
    endDate: '2027-01-05',
    isActive: true,
  },
  {
    id: 'carnival-2027',
    name: {
      en: 'Carnival',
      es: 'Carnavales',
    },
    startDate: '2027-02-06',
    endDate: '2027-02-09',
    isActive: true,
  },
  {
    id: 'semana-santa-2027',
    name: {
      en: 'Semana Santa',
      es: 'Semana Santa',
    },
    startDate: '2027-03-21',
    endDate: '2027-03-28',
    isActive: true,
  },
  {
    id: 'christmas-new-year-2027-2028',
    name: {
      en: 'Christmas and New Year',
      es: 'Navidad y Año Nuevo',
    },
    startDate: '2027-12-20',
    endDate: '2028-01-05',
    isActive: true,
  },
];

export const AUTHORITATIVE_SEASONAL_PRICING_CONFIG: GlobalSeasonalPricingConfig = {
  version: '2026.12.v1',
  timezone: 'America/Panama',
  packages: {
    'day-tour-panama-city': {
      packageId: 'day-tour-panama-city',
      currency: 'USD',
      normalRateDollars: 145.0,
      normalRateCents: 14500,
      highRateDollars: 149.0,
      highRateCents: 14900,
      taxPercent: 7,
      taxRate: 0.07,
      supportsSeasonalPricing: true,
      periods: CONFIRMED_HIGH_SEASON_PERIODS,
    },
    'day-tour-port': {
      packageId: 'day-tour-port',
      currency: 'USD',
      normalRateDollars: 69.0,
      normalRateCents: 6900,
      highRateDollars: 69.0,
      highRateCents: 6900,
      taxPercent: 0,
      taxRate: 0,
      supportsSeasonalPricing: false,
      periods: [],
    },
  },
};
