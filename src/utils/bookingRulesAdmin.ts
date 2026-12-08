import { ensureValidUUID } from './uuid';
import {
  BookingRulesConfiguration,
  BookingRuleScope,
  DEFAULT_BOOKING_RULES_CONFIG,
  BookingBlackoutPeriod,
  DatePassengerLimitRule,
  PackageBookingRuleOverride,
  ScopeBookingRules,
} from './bookingRules';

export type AdminLanguage = 'en' | 'es';

export interface BilingualText {
  en: string;
  es: string;
}

export interface BookingRulesAuditEntry {
  id: string;
  performed_at: string;
  admin_email: string;
  action_type: string;
  version_number: number;
  details: any;
}

export interface BookingRulesAdminDraft {
  version: string;
  versionNumber: number;
  timezone: 'America/Panama';
  generalRules: ScopeBookingRules;
  dayTour: ScopeBookingRules;
  overnight: ScopeBookingRules;
  blackoutPeriods: BookingBlackoutPeriod[];
  datePassengerLimits: DatePassengerLimitRule[];
  packageOverrides: Record<string, PackageBookingRuleOverride>;
}

export function createBookingRulesDraft(config: BookingRulesConfiguration): BookingRulesAdminDraft {
  const cloned: BookingRulesAdminDraft = JSON.parse(JSON.stringify(config));
  if (Array.isArray(cloned.blackoutPeriods)) {
    cloned.blackoutPeriods = cloned.blackoutPeriods.map((b) => ({
      ...b,
      id: ensureValidUUID(b.id),
    }));
  }
  if (Array.isArray(cloned.datePassengerLimits)) {
    cloned.datePassengerLimits = cloned.datePassengerLimits.map((l) => ({
      ...l,
      id: ensureValidUUID(l.id),
    }));
  }
  return cloned;
}

export function hasUnsavedBookingRulesChanges(
  published: BookingRulesConfiguration | null,
  draft: BookingRulesAdminDraft | null
): boolean {
  if (!published || !draft) return false;
  return JSON.stringify(published) !== JSON.stringify(draft);
}

export function validateBookingRulesDraft(draft: BookingRulesAdminDraft): BilingualText[] {
  const errors: BilingualText[] = [];

  if (!draft.version || !draft.version.trim()) {
    errors.push({
      en: 'Configuration version string is required.',
      es: 'Se requiere la versión de configuración.',
    });
  }

  // Validate cutoff times if enabled
  for (const [scopeName, rules] of [
    ['General', draft.generalRules],
    ['Day Tour', draft.dayTour],
    ['Overnight', draft.overnight],
  ] as const) {
    if (rules.dailyCutoffTimePanama && rules.dailyCutoffTimePanama.trim()) {
      const parts = rules.dailyCutoffTimePanama.trim().split(':');
      if (parts.length !== 2) {
        errors.push({
          en: `${scopeName}: Cutoff time must be in HH:mm format.`,
          es: `${scopeName}: El horario límite debe estar en formato HH:mm.`,
        });
      } else {
        const h = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10);
        if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) {
          errors.push({
            en: `${scopeName}: Cutoff time has invalid hours (00-23) or minutes (00-59).`,
            es: `${scopeName}: El horario límite tiene horas (00-23) o minutos (00-59) inválidos.`,
          });
        }
      }
    }

    if (rules.cutoffEnabled && (!rules.dailyCutoffTimePanama || !rules.dailyCutoffTimePanama.trim())) {
      errors.push({
        en: `${scopeName}: A valid HH:mm cutoff time is required when cutoff enforcement is enabled.`,
        es: `${scopeName}: Se requiere un horario límite HH:mm válido cuando el horario límite está activo.`,
      });
    }

    if (
      typeof rules.minAdvanceNoticeDays === 'number' &&
      (rules.minAdvanceNoticeDays < 0 || rules.minAdvanceNoticeDays > 365)
    ) {
      errors.push({
        en: `${scopeName}: Advance notice must be between 0 and 365 days.`,
        es: `${scopeName}: La anticipación debe estar entre 0 y 365 días.`,
      });
    }

    if (
      rules.minAdvanceNoticeEnabled &&
      (typeof rules.minAdvanceNoticeDays !== 'number' ||
        rules.minAdvanceNoticeDays < 1 ||
        rules.minAdvanceNoticeDays > 365)
    ) {
      errors.push({
        en: `${scopeName}: Enabled minimum advance notice requires at least 1 day (1–365).`,
        es: `${scopeName}: La anticipación mínima habilitada requiere al menos 1 día (1–365).`,
      });
    }

    if (
      rules.maxPassengersPerBooking !== null &&
      rules.maxPassengersPerBooking !== undefined &&
      (rules.maxPassengersPerBooking < 1 || rules.maxPassengersPerBooking > 50)
    ) {
      errors.push({
        en: `${scopeName}: Max passengers per reservation must be between 1 and 50.`,
        es: `${scopeName}: El máximo de pasajeros por reserva debe estar entre 1 y 50.`,
      });
    }

    if (
      rules.maxPassengersEnabled &&
      (rules.maxPassengersPerBooking === null ||
        rules.maxPassengersPerBooking === undefined ||
        rules.maxPassengersPerBooking < 1 ||
        rules.maxPassengersPerBooking > 50)
    ) {
      errors.push({
        en: `${scopeName}: Enabled passenger limit requires a value between 1 and 50.`,
        es: `${scopeName}: El límite de pasajeros habilitado requiere un valor entre 1 y 50.`,
      });
    }
  }

  // Validate blackouts
  for (const blk of draft.blackoutPeriods || []) {
    if (!blk.startDate || !blk.endDate) {
      errors.push({
        en: 'Blackout period requires both start and end dates.',
        es: 'El periodo de bloqueo requiere fecha de inicio y fin.',
      });
    } else if (blk.startDate > blk.endDate) {
      errors.push({
        en: `Blackout start date (${blk.startDate}) cannot be after end date (${blk.endDate}).`,
        es: `La fecha de inicio del bloqueo (${blk.startDate}) no puede ser posterior a la fecha de fin (${blk.endDate}).`,
      });
    }
  }

  // Validate date passenger limits
  for (const dpl of draft.datePassengerLimits || []) {
    if (!dpl.targetDate) {
      errors.push({
        en: 'Date-specific passenger limit requires a target date.',
        es: 'El límite de pasajeros por fecha requiere una fecha específica.',
      });
    }
    if (!dpl.maxPassengersPerBooking || dpl.maxPassengersPerBooking < 1 || dpl.maxPassengersPerBooking > 50) {
      errors.push({
        en: `Date-specific passenger limit for ${dpl.targetDate || 'date'} must be between 1 and 50.`,
        es: `El límite de pasajeros para ${dpl.targetDate || 'la fecha'} debe estar entre 1 y 50.`,
      });
    }
  }

  return errors;
}
