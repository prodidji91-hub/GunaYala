import React, { useState, useMemo, useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Clock, AlertCircle, Moon, X } from 'lucide-react';
import { Language } from '../../types';
import {
  evaluateDateSelectability,
  getPanamaDateTime,
  getPanamaMinSelectableDateISO,
  BookingScope,
  BookingRulesConfiguration,
  DEFAULT_BOOKING_RULES_CONFIG,
} from '../../utils/bookingRules';
import { addDaysToISODate } from '../../utils/dayTripBooking';
import {
  resolveSeasonalPeriod,
  calculateSeasonalDayTourPricing,
} from '../../utils/seasonalPricing';
import {
  AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  GlobalSeasonalPricingConfig,
} from '../../data/seasonalPricing';

export interface BookingCalendarProps {
  currentLang: Language;
  selectedDate: string; // ISO YYYY-MM-DD (or '' when optional/cleared in overnight)
  onDateChange: (dateISO: string) => void;
  scope?: BookingScope;
  packageId?: string;
  pricingConfig?: GlobalSeasonalPricingConfig | null;
  config?: BookingRulesConfiguration | null;
  isLoadingPricing?: boolean;
  pricingUnavailable?: boolean;
  isLoadingRules?: boolean;
  rulesUnavailable?: boolean;
  unavailableMessage?: string | null;
  minDateISO?: string; // Earliest allowed date (default: tomorrow in Panama for day-tour)
  min?: string; // Optional alias for minDateISO
  maxDaysAhead?: number | null; // Optional ceiling; null = no arbitrary booking horizon restriction
  showQuickSuggestions?: boolean; // Defaults to true for day-tour, false for overnight
  allowClear?: boolean; // Defaults to true for overnight so travelers can revert to flexible dates
  dateError?: string | null;
}

const MONTH_NAMES = {
  en: [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ],
  es: [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
  ],
};

const DAY_HEADERS = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  es: ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'],
};

/**
 * Computes a synchronized 7-day Quick Departure window.
 * - If selectedDateISO falls within the initial window [minDateISO, minDateISO + windowSize - 1],
 *   anchors the window at minDateISO.
 * - If selectedDateISO falls outside that initial range, shifts the window around selectedDateISO
 *   so the selected date is visible and highlighted inside the strip (crossing month/year boundaries cleanly).
 */
export function computeQuickDepartureWindowDates(
  selectedDateISO: string,
  minDateISO: string,
  windowSize: number = 7,
  maxDateISO: string | null = null
): string[] {
  const isValidISO = /^\d{4}-\d{2}-\d{2}$/.test(selectedDateISO);
  if (!isValidISO || selectedDateISO < minDateISO) {
    return Array.from({ length: windowSize }, (_, i) => addDaysToISODate(minDateISO, i));
  }

  const initialWindowEnd = addDaysToISODate(minDateISO, windowSize - 1);
  let windowStart = minDateISO;

  if (selectedDateISO > initialWindowEnd) {
    const halfOffset = Math.floor(windowSize / 2);
    windowStart = addDaysToISODate(selectedDateISO, -halfOffset);
    if (windowStart < minDateISO) {
      windowStart = minDateISO;
    }
    if (maxDateISO) {
      const candidateEnd = addDaysToISODate(windowStart, windowSize - 1);
      if (candidateEnd > maxDateISO) {
        const shiftedStart = addDaysToISODate(maxDateISO, -(windowSize - 1));
        windowStart = shiftedStart >= minDateISO ? shiftedStart : minDateISO;
      }
    }
  }

  return Array.from({ length: windowSize }, (_, i) => addDaysToISODate(windowStart, i));
}

export const BookingCalendar: React.FC<BookingCalendarProps> = ({
  currentLang,
  selectedDate,
  onDateChange,
  scope = 'day-tour',
  packageId = 'day-tour-panama-city',
  pricingConfig = AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  config = DEFAULT_BOOKING_RULES_CONFIG,
  isLoadingPricing = false,
  pricingUnavailable = false,
  isLoadingRules = false,
  rulesUnavailable = false,
  unavailableMessage = null,
  minDateISO,
  min,
  maxDaysAhead = null,
  showQuickSuggestions,
  allowClear,
  dateError,
}) => {
  const isEs = currentLang === 'es';
  const effectiveRulesConfig = config || DEFAULT_BOOKING_RULES_CONFIG;
  const isRulesLocked = Boolean(isLoadingRules || rulesUnavailable || !config);
  const isPricingLocked = Boolean(
    scope === 'day-tour' && (isLoadingPricing || pricingUnavailable || !pricingConfig)
  );
  const resolvedPricingConfig = pricingConfig || AUTHORITATIVE_SEASONAL_PRICING_CONFIG;
  const activePkgConfig = isPricingLocked ? null : resolvedPricingConfig.packages[packageId];
  const pkgSupportsSeason = Boolean(
    scope === 'day-tour' &&
      (activePkgConfig?.supportsSeasonalPricing ??
        (isPricingLocked && packageId === 'day-tour-panama-city'))
  );
  const shouldShowQuickStrip = showQuickSuggestions ?? scope === 'day-tour';
  const canClearSelection = allowClear ?? scope === 'overnight';

  // Panama current time breakdown
  const panamaNow = useMemo(() => getPanamaDateTime(), []);
  const explicitMin = minDateISO || min;
  const defaultMinDate = useMemo(
    () =>
      explicitMin ||
      getPanamaMinSelectableDateISO(scope, effectiveRulesConfig, packageId),
    [explicitMin, scope, effectiveRulesConfig, packageId]
  );

  // Initial viewing month/year derived from selectedDate or defaultMinDate
  const initialYearMonth = useMemo(() => {
    const target = selectedDate && selectedDate >= defaultMinDate ? selectedDate : defaultMinDate;
    const [y, m] = target.split('-').map(Number);
    return {
      year: y || panamaNow.year,
      month: m ? m - 1 : panamaNow.month - 1,
    };
  }, [selectedDate, defaultMinDate, panamaNow.year, panamaNow.month]);

  // Viewing month/year navigation state (browsing NEVER alters selectedDate)
  const [viewYear, setViewYear] = useState<number>(initialYearMonth.year);
  const [viewMonth, setViewMonth] = useState<number>(initialYearMonth.month); // 0-indexed

  // Sync viewing month/year ONLY when selectedDate itself changes externally
  const lastSyncedSelectedDateRef = useRef<string>(selectedDate);
  useEffect(() => {
    if (selectedDate !== lastSyncedSelectedDateRef.current) {
      lastSyncedSelectedDateRef.current = selectedDate;
      if (/^\d{4}-\d{2}-\d{2}$/.test(selectedDate) && selectedDate >= defaultMinDate) {
        const [y, m] = selectedDate.split('-').map(Number);
        if (y && m) {
          setViewYear(y);
          setViewMonth(m - 1);
        }
      }
    }
  }, [selectedDate, defaultMinDate]);

  // Min and max bounds for month navigation
  const minYearMonth = useMemo(() => {
    const [y, m] = defaultMinDate.split('-').map(Number);
    return { year: y, month: m - 1 };
  }, [defaultMinDate]);

  const maxDateISO = useMemo(
    () => (typeof maxDaysAhead === 'number' && maxDaysAhead > 0 ? addDaysToISODate(defaultMinDate, maxDaysAhead) : null),
    [defaultMinDate, maxDaysAhead]
  );
  const maxYearMonth = useMemo(() => {
    if (maxDateISO) {
      const [y, m] = maxDateISO.split('-').map(Number);
      return { year: y, month: m - 1 };
    }
    // Support future calendar years without enforcing an arbitrary horizon cutoff
    return { year: minYearMonth.year + 5, month: 11 };
  }, [maxDateISO, minYearMonth.year]);

  const canGoPrevious = useMemo(() => {
    if (viewYear > minYearMonth.year) return true;
    if (viewYear === minYearMonth.year && viewMonth > minYearMonth.month) return true;
    return false;
  }, [viewYear, viewMonth, minYearMonth]);

  const canGoNext = useMemo(() => {
    if (viewYear < maxYearMonth.year) return true;
    if (viewYear === maxYearMonth.year && viewMonth < maxYearMonth.month) return true;
    return false;
  }, [viewYear, viewMonth, maxYearMonth]);

  const handlePreviousMonth = () => {
    if (!canGoPrevious) return;
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear(viewYear - 1);
    } else {
      setViewMonth(viewMonth - 1);
    }
  };

  const handleNextMonth = () => {
    if (!canGoNext) return;
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear(viewYear + 1);
    } else {
      setViewMonth(viewMonth + 1);
    }
  };

  const handleMonthSelect = (newMonth: number) => {
    setViewMonth(newMonth);
  };

  const handleYearSelect = (newYear: number) => {
    setViewYear(newYear);
  };

  // Calendar days grid computation
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay(); // 0 = Sun

  const calendarDays = useMemo(() => {
    const days: Array<{
      dayNumber: number;
      iso: string;
      isSelectable: boolean;
      isSelected: boolean;
      isToday: boolean;
      isHighSeason: boolean;
      seasonLabel?: string;
      reasonText?: string;
    }> = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(viewMonth + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      const iso = `${viewYear}-${mm}-${dd}`;

      const evalResult = evaluateDateSelectability(iso, scope, effectiveRulesConfig, new Date(), packageId);
      const isPastMin = iso < defaultMinDate;
      const isSelectable =
        !isRulesLocked &&
        evalResult.isSelectable &&
        !isPastMin &&
        (maxDateISO ? iso <= maxDateISO : true);
      const isSelected = selectedDate === iso;
      const isToday = iso === panamaNow.isoDate;
      const seasonInfo =
        pkgSupportsSeason && !isPricingLocked
          ? resolveSeasonalPeriod(iso, packageId, resolvedPricingConfig)
          : { isHighSeason: false, activePeriod: null };

      days.push({
        dayNumber: d,
        iso,
        isSelectable,
        isSelected,
        isToday,
        isHighSeason: seasonInfo.isHighSeason,
        seasonLabel: seasonInfo.activePeriod?.name[currentLang],
        reasonText: isRulesLocked
          ? isLoadingRules
            ? isEs
              ? 'Verificando disponibilidad...'
              : 'Verifying availability...'
            : isEs
            ? 'Disponibilidad temporalmente no disponible'
            : 'Availability temporarily unavailable'
          : evalResult.reasonText
          ? evalResult.reasonText[currentLang]
          : undefined,
      });
    }

    return days;
  }, [viewYear, viewMonth, daysInMonth, selectedDate, defaultMinDate, maxDateISO, scope, packageId, pkgSupportsSeason, isPricingLocked, resolvedPricingConfig, effectiveRulesConfig, isRulesLocked, isLoadingRules, isEs, currentLang, panamaNow.isoDate]);

  // Synchronized quick suggestion strip (automatically shifts range to contain selectedDate when out of initial 7 days)
  const quickSuggestions = useMemo(() => {
    if (!shouldShowQuickStrip) return [];
    const locale = isEs ? 'es-PA' : 'en-US';
    const windowDates = computeQuickDepartureWindowDates(
      selectedDate,
      defaultMinDate,
      7,
      maxDateISO
    );

    return windowDates.map((iso) => {
      const [y, m, d] = iso.split('-').map(Number);
      const dateUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      const evalResult = evaluateDateSelectability(iso, scope, effectiveRulesConfig, new Date(), packageId);
      const isSelectable =
        !isRulesLocked &&
        evalResult.isSelectable &&
        iso >= defaultMinDate &&
        (maxDateISO ? iso <= maxDateISO : true);
      const seasonInfo =
        pkgSupportsSeason && !isPricingLocked
          ? resolveSeasonalPeriod(iso, packageId, resolvedPricingConfig)
          : { isHighSeason: false, activePeriod: null };
      return {
        iso,
        dayName: dateUtc.toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' }),
        dayNumber: d,
        monthName: dateUtc.toLocaleDateString(locale, { month: 'short', timeZone: 'UTC' }),
        isHighSeason: seasonInfo.isHighSeason,
        isSelectable,
      };
    });
  }, [shouldShowQuickStrip, selectedDate, defaultMinDate, maxDateISO, isEs, scope, effectiveRulesConfig, isRulesLocked, pkgSupportsSeason, isPricingLocked, packageId, resolvedPricingConfig]);

  const handleSelectQuickDate = (iso: string) => {
    onDateChange(iso);
    // Synchronize viewing month/year if selected date is in a different month
    const [y, m] = iso.split('-').map(Number);
    if (y !== viewYear || m - 1 !== viewMonth) {
      setViewYear(y);
      setViewMonth(m - 1);
    }
  };

  // Full summary format of currently selected date
  const selectedDateSummary = useMemo(() => {
    if (!selectedDate) return null;
    const [y, m, d] = selectedDate.split('-').map(Number);
    if (!y || !m || !d) return null;
    const dateUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const locale = isEs ? 'es-PA' : 'en-US';
    const weekday = dateUtc.toLocaleDateString(locale, { weekday: 'long', timeZone: 'UTC' });
    const formatted = dateUtc.toLocaleDateString(locale, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    });
    return {
      weekday: weekday.charAt(0).toUpperCase() + weekday.slice(1),
      formatted: formatted.charAt(0).toUpperCase() + formatted.slice(1),
      iso: selectedDate,
    };
  }, [selectedDate, isEs]);

  // Available year options
  const yearOptions = useMemo(() => {
    const startYear = minYearMonth.year;
    const endYear = maxYearMonth.year;
    const years: number[] = [];
    for (let y = startYear; y <= endYear; y++) {
      years.push(y);
    }
    return years;
  }, [minYearMonth.year, maxYearMonth.year]);

  const highSeasonBadgeTooltip = activePkgConfig
    ? isEs
      ? `Temporada alta ($${activePkgConfig.highRateDollars} + ${activePkgConfig.taxPercent}% ITBMS)`
      : `High season ($${activePkgConfig.highRateDollars} + ${activePkgConfig.taxPercent}% ITBMS)`
    : '';

  return (
    <div className="space-y-5 min-w-0 w-full">
      {/* Quick Suggestions Strip (Synchronized with selectedDate for Day Tours) */}
      {shouldShowQuickStrip && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono uppercase tracking-wider text-[#64748b] font-semibold text-[11px]">
              {isEs ? 'Próximas Salidas Disponibles:' : 'Upcoming Available Departures:'}
            </span>
            <span className="text-[11px] text-[#0e7490] font-mono">
              {isEs ? 'Tours los 365 días' : 'Tours depart 365 days/year'}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
            {quickSuggestions.map((item) => {
              const isSelected = selectedDate === item.iso;
              return (
                <button
                  key={item.iso}
                  type="button"
                  disabled={!item.isSelectable}
                  onClick={() => item.isSelectable && handleSelectQuickDate(item.iso)}
                  className={`py-2 px-1.5 rounded-xl border text-center transition-all flex flex-col items-center justify-center min-h-[58px] relative ${
                    !item.isSelectable
                      ? 'bg-slate-50 border-slate-200 text-slate-300 cursor-not-allowed opacity-60'
                      : isSelected
                      ? 'bg-[#173D36] text-white border-[#173D36] shadow-md ring-2 ring-[#C5A46B]/60 scale-[1.02] cursor-pointer'
                      : item.isHighSeason
                      ? 'bg-amber-50/70 border-amber-300/80 text-[#334155] hover:border-[#173D36] hover:bg-white cursor-pointer'
                      : 'bg-[#faf8f5] border-[#e2d8c5] text-[#334155] hover:border-[#173D36] hover:bg-white cursor-pointer'
                  }`}
                  aria-label={`${item.dayName} ${item.dayNumber} ${item.monthName}`}
                  aria-pressed={isSelected}
                  data-quick-date={item.iso}
                >
                  {item.isHighSeason && item.isSelectable && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full absolute top-1.5 right-1.5 ${
                        isSelected ? 'bg-[#C5A46B]' : 'bg-amber-500'
                      }`}
                      title={highSeasonBadgeTooltip}
                    />
                  )}
                  <span className="text-[10px] uppercase font-mono tracking-wider opacity-80">
                    {item.dayName}
                  </span>
                  <span className="text-base font-bold my-0.5 leading-tight">{item.dayNumber}</span>
                  <span className="text-[10px] uppercase font-mono tracking-wider opacity-80">
                    {item.monthName}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Monthly Calendar Container */}
      <div className="p-4 sm:p-6 bg-white rounded-3xl border border-[#e2d8c5] shadow-sm space-y-4">
        {/* Calendar Header with Navigation and Selectors */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pb-3.5 border-b border-[#f1f5f9]">
          <div className="flex items-center justify-between sm:justify-start gap-2">
            {/* Previous Month */}
            <button
              type="button"
              onClick={handlePreviousMonth}
              disabled={!canGoPrevious}
              className={`min-h-[44px] min-w-[44px] p-2 rounded-xl border transition-colors flex items-center justify-center ${
                canGoPrevious
                  ? 'border-[#e2d8c5] hover:bg-[#faf8f5] text-[#173D36] cursor-pointer'
                  : 'border-slate-200 text-slate-300 cursor-not-allowed opacity-50'
              }`}
              aria-label={isEs ? 'Mes anterior' : 'Previous month'}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {/* Month & Year Jump Selectors */}
            <div className="flex items-center gap-1.5">
              <select
                value={viewMonth}
                onChange={(e) => handleMonthSelect(Number(e.target.value))}
                className="min-h-[44px] px-2.5 py-1.5 text-xs font-semibold text-[#173D36] bg-[#faf8f5] border border-[#e2d8c5] rounded-xl focus:outline-none focus:ring-1 focus:ring-[#173D36] cursor-pointer"
                aria-label={isEs ? 'Seleccionar mes' : 'Select month'}
              >
                {MONTH_NAMES[currentLang].map((mName, idx) => (
                  <option key={mName} value={idx}>
                    {mName}
                  </option>
                ))}
              </select>

              <select
                value={viewYear}
                onChange={(e) => handleYearSelect(Number(e.target.value))}
                className="min-h-[44px] px-2.5 py-1.5 text-xs font-semibold text-[#173D36] bg-[#faf8f5] border border-[#e2d8c5] rounded-xl focus:outline-none focus:ring-1 focus:ring-[#173D36] cursor-pointer"
                aria-label={isEs ? 'Seleccionar año' : 'Select year'}
              >
                {yearOptions.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>

            {/* Next Month */}
            <button
              type="button"
              onClick={handleNextMonth}
              disabled={!canGoNext}
              className={`min-h-[44px] min-w-[44px] p-2 rounded-xl border transition-colors flex items-center justify-center ${
                canGoNext
                  ? 'border-[#e2d8c5] hover:bg-[#faf8f5] text-[#173D36] cursor-pointer'
                  : 'border-slate-200 text-slate-300 cursor-not-allowed opacity-50'
              }`}
              aria-label={isEs ? 'Mes siguiente' : 'Next month'}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Month Label & Year Display */}
          <div className="text-right hidden sm:block">
            <span className="text-sm font-display font-medium text-[#173D36]">
              {MONTH_NAMES[currentLang][viewMonth]} {viewYear}
            </span>
          </div>
        </div>

        {/* Days of Week Header */}
        <div className="grid grid-cols-7 gap-1 text-center" role="row">
          {DAY_HEADERS[currentLang].map((dayH) => (
            <div
              key={dayH}
              className="py-1 text-[11px] font-mono uppercase tracking-wider text-[#64748b] font-semibold"
            >
              {dayH}
            </div>
          ))}
        </div>

        {/* Calendar Days Grid */}
        <div className="grid grid-cols-7 gap-1 sm:gap-1.5" role="grid" aria-label={isEs ? 'Calendario de reservas' : 'Booking calendar'}>
          {/* Empty cell padding before 1st day of month */}
          {Array.from({ length: firstDayOfWeek }).map((_, padIdx) => (
            <div key={`pad-${padIdx}`} className="min-h-[44px] h-11 sm:h-12" aria-hidden="true" />
          ))}

          {/* Calendar day cells */}
          {calendarDays.map((day) => {
            if (!day.isSelectable) {
              return (
                <div
                  key={day.iso}
                  className="min-h-[44px] h-11 sm:h-12 rounded-xl border border-slate-100 bg-slate-50/60 flex items-center justify-center text-slate-300 text-xs font-mono cursor-not-allowed select-none relative group"
                  aria-disabled="true"
                  title={day.reasonText || (isEs ? 'Fecha no disponible' : 'Date unavailable')}
                >
                  <span className="line-through opacity-60">{day.dayNumber}</span>
                  {day.reasonText && (
                    <div className="hidden group-hover:block absolute bottom-full mb-1 z-20 px-2 py-1 bg-[#06121e] text-white text-[10px] rounded shadow-lg whitespace-nowrap">
                      {day.reasonText}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <button
                key={day.iso}
                type="button"
                onClick={() => onDateChange(day.iso)}
                title={
                  day.isHighSeason && day.seasonLabel && activePkgConfig
                    ? `${day.seasonLabel} (${isEs ? 'Temporada Alta' : 'High Season'}: $${activePkgConfig.highRateDollars} + ${activePkgConfig.taxPercent}% ITBMS)`
                    : undefined
                }
                className={`min-h-[44px] h-11 sm:h-12 rounded-xl text-xs sm:text-sm font-medium transition-all flex flex-col items-center justify-center cursor-pointer relative ${
                  day.isSelected
                    ? 'bg-[#173D36] text-white border-2 border-[#C5A46B] shadow-md ring-2 ring-[#173D36]/20 font-bold'
                    : day.isHighSeason
                    ? 'bg-amber-50/75 border border-amber-300/80 text-[#173D36] hover:bg-amber-100/70 hover:border-[#173D36] hover:scale-[1.02]'
                    : 'bg-[#faf8f5] border border-[#e2d8c5]/80 text-[#173D36] hover:bg-emerald-50/60 hover:border-[#173D36] hover:scale-[1.02]'
                }`}
                aria-label={day.iso}
                aria-selected={day.isSelected}
              >
                <span>{day.dayNumber}</span>
                {day.isHighSeason && !day.isSelected && (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mt-0.5" aria-hidden="true" />
                )}
                {day.isToday && !day.isSelected && !day.isHighSeason && (
                  <span className="text-[9px] font-mono uppercase text-[#0e7490] leading-none mt-0.5">
                    {isEs ? 'Hoy' : 'Today'}
                  </span>
                )}
                {day.isSelected && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#C5A46B] mt-0.5" />
                )}
              </button>
            );
          })}
        </div>

        {/* Fail-closed Rules / Pricing Status Notice */}
        {(isRulesLocked || isPricingLocked) && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-950 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              {unavailableMessage ||
                (isLoadingRules || isLoadingPricing
                  ? isEs
                    ? 'Cargando disponibilidad y tarifas vigentes publicadas...'
                    : 'Loading published availability rules and seasonal rates...'
                  : isEs
                  ? 'Las reglas o tarifas vigentes no pudieron verificarse en este momento. La selección está pausada temporalmente.'
                  : 'Published availability rules or seasonal rates could not be verified right now. Date selection is temporarily paused.')}
            </span>
          </div>
        )}

        {/* Subtle Seasonal Legend (Day Tours with Seasonal Pricing only) */}
        {pkgSupportsSeason && activePkgConfig && !isPricingLocked && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-[#64748b]">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#faf8f5] border border-[#e2d8c5]" />
                <span>
                  {isEs
                    ? `Temporada Normal ($${activePkgConfig.normalRateDollars} + ${activePkgConfig.taxPercent}% ITBMS)`
                    : `Normal Season ($${activePkgConfig.normalRateDollars} + ${activePkgConfig.taxPercent}% ITBMS)`}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-100 border border-amber-400 flex items-center justify-center">
                  <span className="w-1 h-1 rounded-full bg-amber-600" />
                </span>
                <span>
                  {isEs
                    ? `Temporada Alta ($${activePkgConfig.highRateDollars} + ${activePkgConfig.taxPercent}% ITBMS)`
                    : `High Season ($${activePkgConfig.highRateDollars} + ${activePkgConfig.taxPercent}% ITBMS)`}
                </span>
              </div>
            </div>
            <span className="text-[10px] italic">
              {isEs ? 'Todas las fechas resaltadas están disponibles' : 'All highlighted dates are available'}
            </span>
          </div>
        )}

        {/* Selected Date Summary Banner */}
        {selectedDateSummary ? (
          (() => {
            const selectedPricing =
              scope === 'day-tour' && !isPricingLocked
                ? calculateSeasonalDayTourPricing({
                    packageId,
                    adults: 1,
                    children: 0,
                    travelDateISO: selectedDateSummary.iso,
                    config: resolvedPricingConfig,
                  })
                : null;
            return (
              <div className="p-4 bg-[#faf8f5] border border-[#e2d8c5] rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#173D36] text-[#C5A46B] flex items-center justify-center shrink-0 shadow-xs">
                    {scope === 'overnight' ? (
                      <Moon className="w-5 h-5" />
                    ) : (
                      <CalendarIcon className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[#64748b]">
                      {scope === 'overnight'
                        ? isEs
                          ? 'Fecha de Llegada Deseada:'
                          : 'Preferred Arrival Date:'
                        : isEs
                        ? 'Fecha de Viaje Seleccionada:'
                        : 'Selected Travel Date:'}
                    </div>
                    <div className="text-sm font-display font-semibold text-[#173D36]">
                      {selectedDateSummary.formatted}
                    </div>
                    {selectedPricing && pkgSupportsSeason && (
                      <div className="text-[11px] font-mono mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded-full font-semibold ${
                            selectedPricing.isHighSeason
                              ? 'bg-amber-100 text-amber-900 border border-amber-300'
                              : 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                          }`}
                        >
                          {selectedPricing.isHighSeason
                            ? `${isEs ? 'Temporada Alta' : 'High Season'}${
                                selectedPricing.seasonName ? ` — ${selectedPricing.seasonName[currentLang]}` : ''
                              }`
                            : isEs
                            ? 'Temporada Normal'
                            : 'Normal Season'}
                        </span>
                        <span className="text-[#0e7490] font-semibold">
                          USD ${selectedPricing.ratePerPerson.toFixed(2)} / {isEs ? 'pers.' : 'person'} + {selectedPricing.taxPercent}% ITBMS
                        </span>
                      </div>
                    )}
                    {scope === 'day-tour' && pkgSupportsSeason && isPricingLocked && (
                      <div className="text-[11px] font-mono mt-0.5 text-amber-800">
                        {isLoadingPricing
                          ? isEs
                            ? 'Cargando tarifa para esta fecha...'
                            : 'Loading seasonal rate for this date...'
                          : isEs
                          ? 'Tarifa temporalmente no disponible'
                          : 'Seasonal rate temporarily unavailable'}
                      </div>
                    )}
                  </div>
                </div>

                {scope === 'day-tour' ? (
                  <div className="flex items-center gap-1.5 text-xs text-[#0e7490] font-mono bg-white px-3 py-1.5 rounded-xl border border-[#e2d8c5]/70 shrink-0">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>{isEs ? 'Salida temprano (listos 5:00 AM)' : 'Early departure (ready at 5:00 AM)'}</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <div className="flex items-center gap-1.5 text-xs text-[#173D36] font-mono bg-white px-3 py-1.5 rounded-xl border border-[#e2d8c5]/70">
                      <Moon className="w-3.5 h-3.5 shrink-0 text-[#C5A46B]" />
                      <span>
                        {isEs ? 'Disponibilidad confirmada con Petra' : 'Availability confirmed with Petra'}
                      </span>
                    </div>
                    {canClearSelection && (
                      <button
                        type="button"
                        onClick={() => onDateChange('')}
                        className="min-h-[36px] px-2.5 py-1 rounded-xl border border-[#e2d8c5] bg-white hover:bg-slate-50 text-[11px] font-mono text-[#64748b] hover:text-[#173D36] flex items-center gap-1 cursor-pointer transition-colors"
                        aria-label={isEs ? 'Limpiar fecha seleccionada' : 'Clear selected date'}
                      >
                        <X className="w-3 h-3" />
                        <span>{isEs ? 'Flexible' : 'Clear'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()
        ) : scope === 'overnight' ? (
          <div className="p-3.5 bg-[#faf8f5] border border-[#e2d8c5] rounded-2xl text-xs text-[#475569] flex items-center gap-2.5">
            <Moon className="w-4 h-4 text-[#C5A46B] shrink-0" />
            <span>
              {isEs
                ? 'Opcional: Seleccione una fecha de llegada deseada arriba, o déjela flexible para coordinar con Petra.'
                : 'Optional: Select a preferred arrival date above, or leave flexible for Petra to coordinate open island dates.'}
            </span>
          </div>
        ) : (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {isEs
                ? 'Por favor elija una fecha en el calendario para su viaje.'
                : 'Please select a travel date from the calendar to continue.'}
            </span>
          </div>
        )}

        {/* Date Validation Error Alert if any */}
        {dateError && (
          <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{dateError}</span>
          </div>
        )}
      </div>
    </div>
  );
};
