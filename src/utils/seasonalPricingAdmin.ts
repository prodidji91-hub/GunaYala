/**
 * Guna Yala Panama Travel — Seasonal Pricing Admin Pure Helpers & Bilingual Copy
 *
 * Centralizes monetary integer-cent parsing, period validation, unsaved-change
 * tracking, and bilingual EN/ES copy for the Phase 3.2B Admin interface.
 */

import {
  AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  GlobalSeasonalPricingConfig,
  PackagePricingConfig,
  SeasonalPeriod,
} from '../data/seasonalPricing';
import {
  calculateSeasonalDayTourPricing,
  validateSeasonalPeriodsConfig,
} from './seasonalPricing';
import { isStrictCalendarDateISO } from '../services/seasonalPricingService';
import { ensureValidUUID, generateValidUUID } from './uuid';

export type AdminLanguage = 'en' | 'es';

export interface BilingualText {
  en: string;
  es: string;
}

export interface AdminPackageSnapshot {
  packageId: string;
  editable: boolean;
  currency: 'USD';
  normalRateCents: number;
  highRateCents: number;
  taxPercent: number;
  supportsSeasonalPricing: boolean;
  versionNumber: number;
  configVersion: string;
  updatedAt?: string | null;
  updatedByEmail?: string | null;
  periods: SeasonalPeriod[];
}

export interface SeasonalPricingAuditEntry {
  id: string;
  package_id: string;
  action: string;
  version_number: number;
  config_version: string;
  admin_email?: string | null;
  created_at: string;
}

export interface AdminPricingDraft {
  packageId: string;
  normalRateInput: string;
  highRateInput: string;
  taxPercent: number;
  supportsSeasonalPricing: boolean;
  versionNumber: number;
  configVersion: string;
  periods: SeasonalPeriod[];
}

export interface PeriodEditorFormState {
  id: string | null;
  nameEn: string;
  nameEs: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
}

/**
 * Formats integer cents into fixed 2-decimal dollar input string (e.g. 14500 -> "145.00").
 */
export function formatCentsToInputString(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0;
  return (safe / 100).toFixed(2);
}

/**
 * Formats integer cents as a USD currency string (e.g. 15515 -> "$155.15").
 */
export function formatCentsToUSD(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  return `$${(safe / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Parses a human dollar input string into exact integer cents without floating-point drift.
 * Valid range matches backend & SQL constraints: 100 ($1.00) to 10,000,000 ($100,000.00).
 */
export function parseDollarInputToCents(rawInput: string): {
  valid: boolean;
  cents?: number;
  error?: BilingualText;
} {
  const trimmed = String(rawInput ?? '').trim().replace(/^\$/, '');
  if (!trimmed) {
    return {
      valid: false,
      error: {
        en: 'Please enter a valid USD amount (e.g. 145.00).',
        es: 'Ingrese un monto válido en USD (ej. 145.00).',
      },
    };
  }

  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return {
      valid: false,
      error: {
        en: 'Price must be a positive number with up to 2 decimal places (e.g. 145.00).',
        es: 'El precio debe ser un número positivo con máximo 2 decimales (ej. 145.00).',
      },
    };
  }

  const [wholePart, fracPart = ''] = trimmed.split('.');
  const cents =
    parseInt(wholePart, 10) * 100 +
    parseInt(fracPart.padEnd(2, '0'), 10);

  if (!Number.isInteger(cents) || cents < 100 || cents > 10_000_000) {
    return {
      valid: false,
      error: {
        en: 'Price must be between $1.00 and $100,000.00 USD.',
        es: 'El precio debe estar entre $1.00 y $100,000.00 USD.',
      },
    };
  }

  return { valid: true, cents };
}

/**
 * Returns today's YYYY-MM-DD calendar date in America/Panama timezone.
 */
export function getClientPanamaTodayISO(now: Date = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Panama',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * Enforces the same backend safety rule in UI:
 * Active past or currently running seasonal periods cannot be deleted directly;
 * they must be deactivated first to preserve historical audit integrity.
 */
export function canDeleteSeasonalPeriod(
  period: SeasonalPeriod,
  panamaTodayISO: string = getClientPanamaTodayISO()
): { allowed: boolean; reason?: BilingualText } {
  if (period.isActive && period.startDate <= panamaTodayISO) {
    return {
      allowed: false,
      reason: {
        en: 'Active past or current periods cannot be deleted. Deactivate this period first to preserve historical audit integrity.',
        es: 'Los períodos activos pasados o en curso no pueden eliminarse. Desactívelo primero para preservar la integridad histórica.',
      },
    };
  }
  return { allowed: true };
}

/**
 * Builds an editable draft state from an authoritative package snapshot.
 */
export function createDraftFromSnapshot(snapshot: AdminPackageSnapshot): AdminPricingDraft {
  return {
    packageId: snapshot.packageId,
    normalRateInput: formatCentsToInputString(snapshot.normalRateCents),
    highRateInput: formatCentsToInputString(snapshot.highRateCents),
    taxPercent: snapshot.taxPercent,
    supportsSeasonalPricing: snapshot.supportsSeasonalPricing,
    versionNumber: snapshot.versionNumber,
    configVersion: snapshot.configVersion,
    periods: snapshot.periods.map((p) => ({
      id: ensureValidUUID(p.id),
      name: { en: p.name.en, es: p.name.es },
      startDate: p.startDate,
      endDate: p.endDate,
      isActive: Boolean(p.isActive),
    })),
  };
}

/**
 * Converts static Phase 3.1 config into AdminPackageSnapshot format for read-only preview
 * when persistent pricing is not yet enabled or provisioned.
 */
export function getStaticPhase31AdminSnapshots(): {
  panamaCity: AdminPackageSnapshot;
  cartiPort: AdminPackageSnapshot;
} {
  const pc = AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'];
  const cp = AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-port'];

  return {
    panamaCity: {
      packageId: pc.packageId,
      editable: true,
      currency: 'USD',
      normalRateCents: pc.normalRateCents,
      highRateCents: pc.highRateCents,
      taxPercent: pc.taxPercent,
      supportsSeasonalPricing: pc.supportsSeasonalPricing,
      versionNumber: pc.versionNumber ?? 1,
      configVersion: AUTHORITATIVE_SEASONAL_PRICING_CONFIG.version,
      updatedAt: null,
      updatedByEmail: null,
      periods: pc.periods.map((p) => ({
        id: p.id,
        name: { en: p.name.en, es: p.name.es },
        startDate: p.startDate,
        endDate: p.endDate,
        isActive: p.isActive,
      })),
    },
    cartiPort: {
      packageId: cp.packageId,
      editable: false,
      currency: 'USD',
      normalRateCents: cp.normalRateCents,
      highRateCents: cp.highRateCents,
      taxPercent: cp.taxPercent,
      supportsSeasonalPricing: cp.supportsSeasonalPricing,
      versionNumber: cp.versionNumber ?? 1,
      configVersion: AUTHORITATIVE_SEASONAL_PRICING_CONFIG.version,
      updatedAt: null,
      updatedByEmail: null,
      periods: [],
    },
  };
}

/**
 * Validates a single period candidate against calendar rules & existing active periods.
 */
export function validatePeriodCandidate(
  form: PeriodEditorFormState,
  existingPeriods: SeasonalPeriod[]
): { valid: boolean; errors: BilingualText[]; normalized?: SeasonalPeriod } {
  const errors: BilingualText[] = [];
  const nameEn = form.nameEn.trim();
  const nameEs = form.nameEs.trim();
  const startDate = form.startDate.trim();
  const endDate = form.endDate.trim();

  if (!nameEn || nameEn.length > 120) {
    errors.push({
      en: 'English season name is required (max 120 characters).',
      es: 'El nombre de la temporada en inglés es obligatorio (máx. 120 caracteres).',
    });
  }
  if (!nameEs || nameEs.length > 120) {
    errors.push({
      en: 'Spanish season name is required (max 120 characters).',
      es: 'El nombre de la temporada en español es obligatorio (máx. 120 caracteres).',
    });
  }

  const startOk = isStrictCalendarDateISO(startDate);
  const endOk = isStrictCalendarDateISO(endDate);
  if (!startOk || !endOk) {
    errors.push({
      en: 'Please provide valid start and end calendar dates (YYYY-MM-DD).',
      es: 'Ingrese fechas de calendario válidas para inicio y fin (AAAA-MM-DD).',
    });
  } else if (startDate > endDate) {
    errors.push({
      en: 'Start date must be before or equal to end date.',
      es: 'La fecha de inicio debe ser anterior o igual a la fecha de fin.',
    });
  }

  const candidateId =
    form.id && form.id.trim()
      ? ensureValidUUID(form.id)
      : generateValidUUID();

  const candidatePeriod: SeasonalPeriod = {
    id: candidateId,
    name: { en: nameEn, es: nameEs },
    startDate,
    endDate,
    isActive: Boolean(form.isActive),
  };

  if (startOk && endOk && startDate <= endDate && candidatePeriod.isActive) {
    const overlapping = existingPeriods.find(
      (other) =>
        other.id !== candidateId &&
        other.isActive &&
        candidatePeriod.startDate <= other.endDate &&
        candidatePeriod.endDate >= other.startDate
    );
    if (overlapping) {
      errors.push({
        en: `Active period dates overlap with "${overlapping.name.en}" (${overlapping.startDate} to ${overlapping.endDate}).`,
        es: `Las fechas del período activo se superponen con "${overlapping.name.es}" (${overlapping.startDate} a ${overlapping.endDate}).`,
      });
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true, errors: [], normalized: candidatePeriod };
}

/**
 * Validates the full draft state before enabling or submitting an atomic save.
 */
export function validateAdminPricingDraft(draft: AdminPricingDraft): {
  valid: boolean;
  normalRateCents?: number;
  highRateCents?: number;
  errors: BilingualText[];
} {
  const errors: BilingualText[] = [];

  const normalParsed = parseDollarInputToCents(draft.normalRateInput);
  if (!normalParsed.valid && normalParsed.error) {
    errors.push({
      en: `Normal-season price: ${normalParsed.error.en}`,
      es: `Precio de temporada normal: ${normalParsed.error.es}`,
    });
  }

  const highParsed = parseDollarInputToCents(draft.highRateInput);
  if (!highParsed.valid && highParsed.error) {
    errors.push({
      en: `High-season price: ${highParsed.error.en}`,
      es: `Precio de temporada alta: ${highParsed.error.es}`,
    });
  }

  for (const period of draft.periods) {
    if (!period.name.en.trim() || !period.name.es.trim()) {
      errors.push({
        en: `Period (${period.startDate}..${period.endDate}) must include both English and Spanish names.`,
        es: `El período (${period.startDate}..${period.endDate}) debe incluir nombres en inglés y español.`,
      });
    }
    if (!isStrictCalendarDateISO(period.startDate) || !isStrictCalendarDateISO(period.endDate)) {
      errors.push({
        en: `Period "${period.name.en || period.id}" contains an invalid calendar date.`,
        es: `El período "${period.name.es || period.id}" contiene una fecha de calendario inválida.`,
      });
    }
  }

  const periodCheck = validateSeasonalPeriodsConfig(draft.periods);
  if (!periodCheck.valid) {
    for (const msg of periodCheck.errors) {
      errors.push({
        en: msg,
        es: msg
          .replace('Active periods', 'Los períodos activos')
          .replace('and', 'y')
          .replace('overlap.', 'se superponen.')
          .replace('has startDate after endDate', 'tiene fecha de inicio posterior a la de fin'),
      });
    }
  }

  if (errors.length > 0 || normalParsed.cents === undefined || highParsed.cents === undefined) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    normalRateCents: normalParsed.cents,
    highRateCents: highParsed.cents,
    errors: [],
  };
}

/**
 * Checks whether the administrator has unsaved changes compared to the published snapshot.
 */
export function hasUnsavedPricingChanges(
  published: AdminPackageSnapshot | null,
  draft: AdminPricingDraft | null
): boolean {
  if (!published || !draft) return false;

  const normalParsed = parseDollarInputToCents(draft.normalRateInput);
  const highParsed = parseDollarInputToCents(draft.highRateInput);

  if (!normalParsed.valid || normalParsed.cents !== published.normalRateCents) {
    return true;
  }
  if (!highParsed.valid || highParsed.cents !== published.highRateCents) {
    return true;
  }

  if (draft.periods.length !== published.periods.length) {
    return true;
  }

  const sortByIdOrDate = (list: SeasonalPeriod[]) =>
    [...list].sort((a, b) =>
      `${a.startDate}:${a.id}`.localeCompare(`${b.startDate}:${b.id}`)
    );

  const pubSorted = sortByIdOrDate(published.periods);
  const draftSorted = sortByIdOrDate(draft.periods);

  for (let i = 0; i < pubSorted.length; i++) {
    const a = pubSorted[i];
    const b = draftSorted[i];
    if (
      a.id !== b.id ||
      a.name.en.trim() !== b.name.en.trim() ||
      a.name.es.trim() !== b.name.es.trim() ||
      a.startDate !== b.startDate ||
      a.endDate !== b.endDate ||
      Boolean(a.isActive) !== Boolean(b.isActive)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Converts an AdminPackageSnapshot or AdminPricingDraft into GlobalSeasonalPricingConfig
 * so the Price Preview Calculator runs the exact same authoritative engine used on checkout.
 */
export function buildPreviewGlobalConfig(
  source: AdminPackageSnapshot | AdminPricingDraft,
  fallbackCartiPort?: AdminPackageSnapshot | null
): GlobalSeasonalPricingConfig {
  let normalRateCents: number;
  let highRateCents: number;

  if ('normalRateInput' in source) {
    const n = parseDollarInputToCents(source.normalRateInput);
    const h = parseDollarInputToCents(source.highRateInput);
    normalRateCents =
      n.valid && n.cents !== undefined
        ? n.cents
        : AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'].normalRateCents;
    highRateCents =
      h.valid && h.cents !== undefined
        ? h.cents
        : AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-panama-city'].highRateCents;
  } else {
    normalRateCents = source.normalRateCents;
    highRateCents = source.highRateCents;
  }

  const panamaPkg: PackagePricingConfig = {
    packageId: 'day-tour-panama-city',
    currency: 'USD',
    normalRateCents,
    normalRateDollars: Number((normalRateCents / 100).toFixed(2)),
    highRateCents,
    highRateDollars: Number((highRateCents / 100).toFixed(2)),
    taxPercent: source.taxPercent,
    taxRate: Number((source.taxPercent / 100).toFixed(4)),
    supportsSeasonalPricing: source.supportsSeasonalPricing,
    versionNumber: source.versionNumber,
    configVersion: source.configVersion,
    periods: source.periods.map((p) => ({
      id: p.id,
      name: { en: p.name.en, es: p.name.es },
      startDate: p.startDate,
      endDate: p.endDate,
      isActive: Boolean(p.isActive),
    })),
  };

  const defaultCarti = AUTHORITATIVE_SEASONAL_PRICING_CONFIG.packages['day-tour-port'];
  const cartiPkg: PackagePricingConfig = fallbackCartiPort
    ? {
        packageId: 'day-tour-port',
        currency: 'USD',
        normalRateCents: fallbackCartiPort.normalRateCents,
        normalRateDollars: Number((fallbackCartiPort.normalRateCents / 100).toFixed(2)),
        highRateCents: fallbackCartiPort.highRateCents,
        highRateDollars: Number((fallbackCartiPort.highRateCents / 100).toFixed(2)),
        taxPercent: fallbackCartiPort.taxPercent,
        taxRate: Number((fallbackCartiPort.taxPercent / 100).toFixed(4)),
        supportsSeasonalPricing: false,
        versionNumber: fallbackCartiPort.versionNumber,
        configVersion: fallbackCartiPort.configVersion,
        periods: [],
      }
    : defaultCarti;

  return {
    version: source.configVersion || AUTHORITATIVE_SEASONAL_PRICING_CONFIG.version,
    versionNumber: source.versionNumber,
    timezone: 'America/Panama',
    packages: {
      'day-tour-panama-city': panamaPkg,
      'day-tour-port': cartiPkg,
    },
  };
}

/**
 * Computes single-person rate + 7% ITBMS + online total using the authoritative engine.
 */
export function computePerPersonRateSummary(
  rateCents: number,
  taxPercent: number,
  packageId = 'day-tour-panama-city'
): {
  baseCents: number;
  taxCents: number;
  totalCents: number;
} {
  const tempConfig: GlobalSeasonalPricingConfig = {
    version: 'preview',
    timezone: 'America/Panama',
    packages: {
      [packageId]: {
        packageId,
        currency: 'USD',
        normalRateCents: rateCents,
        normalRateDollars: Number((rateCents / 100).toFixed(2)),
        highRateCents: rateCents,
        highRateDollars: Number((rateCents / 100).toFixed(2)),
        taxPercent,
        taxRate: Number((taxPercent / 100).toFixed(4)),
        supportsSeasonalPricing: false,
        periods: [],
      },
    },
  };

  const result = calculateSeasonalDayTourPricing({
    packageId,
    adults: 1,
    children: 0,
    travelDateISO: null,
    config: tempConfig,
  });

  return {
    baseCents: result.subtotalCents,
    taxCents: result.taxCents,
    totalCents: result.onlineTotalCents,
  };
}

export type FetchAdminConfigOutcome =
  | {
      ok: true;
      backendPersistentEnabled: boolean;
      panamaCity: AdminPackageSnapshot;
      cartiPort: AdminPackageSnapshot;
      auditLogs: SeasonalPricingAuditEntry[];
    }
  | {
      ok: false;
      status: 'unauthorized' | 'unavailable';
      error: BilingualText;
    };

async function safeFetch(fetchFn: typeof fetch, url: string, init?: RequestInit): Promise<Response> {
  const f = fetchFn || (typeof window !== 'undefined' ? window.fetch : fetch);
  if (typeof window !== 'undefined' && (f === window.fetch || f === window.fetch?.bind(window))) {
    return window.fetch.bind(window)(url, init);
  }
  return f(url, init);
}

/**
 * Loads full seasonal pricing configuration & audit logs from /api/admin/seasonal-pricing.
 */
export async function fetchAdminSeasonalPricingConfig(params: {
  apiEndpoint: string;
  token: string | null;
  fetchFn: typeof fetch;
}): Promise<FetchAdminConfigOutcome> {
  if (!params.token) {
    return {
      ok: false,
      status: 'unauthorized',
      error: {
        en: 'Administrator authentication session missing or expired. Please sign in as an authorized administrator.',
        es: 'Sesión de administrador ausente o expirada. Inicie sesión como administrador autorizado.',
      },
    };
  }

  try {
    const response = await safeFetch(params.fetchFn, params.apiEndpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${params.token}`,
      },
    });

    const payload = await response.json().catch(() => null);

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        status: 'unauthorized',
        error: {
          en:
            payload?.error ||
            'Unauthorized: Access restricted to verified Guna Yala administrators.',
          es: 'No autorizado: Acceso restringido a administradores verificados de Guna Yala.',
        },
      };
    }

    if (!response.ok || !payload?.success || !Array.isArray(payload.packages)) {
      return {
        ok: false,
        status: 'unavailable',
        error: {
          en:
            payload?.error ||
            `Published pricing configuration could not be loaded (HTTP ${response.status}).`,
          es:
            payload?.error ||
            `No se pudo cargar la configuración de precios publicada (HTTP ${response.status}).`,
        },
      };
    }

    const pcPkg = payload.packages.find(
      (p: AdminPackageSnapshot) => p.packageId === 'day-tour-panama-city'
    );
    const cpPkg = payload.packages.find(
      (p: AdminPackageSnapshot) => p.packageId === 'day-tour-port'
    );

    if (!pcPkg) {
      return {
        ok: false,
        status: 'unavailable',
        error: {
          en: 'Panama City Day Tour pricing configuration was not found in the database.',
          es: 'No se encontró la configuración de precios para el Tour de Día desde Ciudad de Panamá.',
        },
      };
    }

    const backendPersistentEnabled =
      payload.backendPersistentEnabled !== undefined
        ? Boolean(payload.backendPersistentEnabled)
        : payload.persistentEnabled !== undefined
        ? Boolean(payload.persistentEnabled)
        : true;

    return {
      ok: true,
      backendPersistentEnabled,
      panamaCity: pcPkg,
      cartiPort: cpPkg || getStaticPhase31AdminSnapshots().cartiPort,
      auditLogs: Array.isArray(payload.auditLogs) ? payload.auditLogs : [],
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 'unavailable',
      error: {
        en: err?.message || 'Network error while connecting to seasonal pricing administration API.',
        es: 'Error de red al conectar con la API administrativa de precios por temporada.',
      },
    };
  }
}

export type SaveAdminConfigOutcome =
  | {
      ok: true;
      updatedSnapshot: AdminPackageSnapshot;
    }
  | {
      ok: false;
      kind: 'unauthorized' | 'version_conflict' | 'validation' | 'unavailable';
      backendPersistenceDisabled?: boolean;
      requiresClearConfirmation?: boolean;
      error: BilingualText;
      conflictDetail?: {
        expectedVersion: number;
        currentVersion?: number;
        currentConfigVersion?: string;
      };
    };

/**
 * Persists atomic seasonal pricing rate + period updates via /api/admin/seasonal-pricing.
 */
export async function saveAdminSeasonalPricingConfig(params: {
  apiEndpoint: string;
  token: string | null;
  fetchFn: typeof fetch;
  published: AdminPackageSnapshot;
  normalRateCents: number;
  highRateCents: number;
  periods: SeasonalPeriod[];
  confirmClearPeriods?: boolean;
}): Promise<SaveAdminConfigOutcome> {
  if (!params.token) {
    return {
      ok: false,
      kind: 'unauthorized',
      error: {
        en: 'Administrator session expired. Please sign in again before saving.',
        es: 'Su sesión de administrador expiró. Inicie sesión nuevamente antes de guardar.',
      },
    };
  }

  const survivingIds = new Set(params.periods.map((p) => p.id));
  const deletedPeriodIds = params.published.periods
    .filter((p) => !survivingIds.has(p.id))
    .map((p) => p.id);

  try {
    const response = await safeFetch(params.fetchFn, params.apiEndpoint, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${params.token}`,
      },
      body: JSON.stringify({
        action: 'atomic_update',
        packageId: 'day-tour-panama-city',
        expectedVersionNumber: params.published.versionNumber,
        normalRateCents: params.normalRateCents,
        highRateCents: params.highRateCents,
        taxPercent: params.published.taxPercent,
        supportsSeasonalPricing: true,
        periods: params.periods,
        ...(deletedPeriodIds.length > 0 ? { deletedPeriodIds } : {}),
        ...(params.confirmClearPeriods ? { confirmClearPeriods: true } : {}),
      }),
    });

    const payload = await response.json().catch(() => null);

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        kind: 'unauthorized',
        error: {
          en: payload?.error || 'Unauthorized to modify seasonal pricing configuration.',
          es: 'No autorizado para modificar la configuración de precios por temporada.',
        },
      };
    }

    if (response.status === 409 && payload?.versionConflict) {
      return {
        ok: false,
        kind: 'version_conflict',
        error: {
          en: payload?.error || 'Concurrent version conflict detected.',
          es: 'Se detectó un conflicto de versión concurrente.',
        },
        conflictDetail: {
          expectedVersion: params.published.versionNumber,
          currentVersion: payload.currentVersionNumber,
          currentConfigVersion: payload.currentConfigVersion,
        },
      };
    }

    if (response.status === 400) {
      return {
        ok: false,
        kind: 'validation',
        requiresClearConfirmation: Boolean(payload?.requiresClearConfirmation),
        error: {
          en: payload?.error || 'Validation failed on server.',
          es: payload?.error || 'Error de validación en el servidor.',
        },
      };
    }

    if (!response.ok || !payload?.success) {
      return {
        ok: false,
        kind: 'unavailable',
        backendPersistenceDisabled: Boolean(payload?.backendPersistenceDisabled),
        error: {
          en: payload?.error || `Failed to save pricing configuration (HTTP ${response.status}).`,
          es: payload?.error || `Error al guardar la configuración (HTTP ${response.status}).`,
        },
      };
    }

    return {
      ok: true,
      updatedSnapshot: {
        ...params.published,
        normalRateCents: payload.normalRateCents ?? params.normalRateCents,
        highRateCents: payload.highRateCents ?? params.highRateCents,
        taxPercent: payload.taxPercent ?? params.published.taxPercent,
        versionNumber: payload.versionNumber ?? params.published.versionNumber + 1,
        configVersion: payload.configVersion || params.published.configVersion,
        periods: Array.isArray(payload.periods) ? payload.periods : params.periods,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      kind: 'unavailable',
      error: {
        en: err?.message || 'Unexpected network failure while saving pricing changes.',
        es: 'Error de red inesperado al guardar los cambios de precios.',
      },
    };
  }
}

