import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Save,
  Plus,
  Edit3,
  Trash2,
  Power,
  ShieldAlert,
  Lock,
  RefreshCw,
  Globe,
  Calculator,
  History,
  X,
} from 'lucide-react';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { isPersistentSeasonalPricingEnabled } from '../../services/seasonalPricingService';
import { calculateSeasonalDayTourPricing } from '../../utils/seasonalPricing';
import { SeasonalPeriod } from '../../data/seasonalPricing';
import {
  AdminLanguage,
  AdminPackageSnapshot,
  AdminPricingDraft,
  BilingualText,
  PeriodEditorFormState,
  SeasonalPricingAuditEntry,
  buildPreviewGlobalConfig,
  canDeleteSeasonalPeriod,
  computePerPersonRateSummary,
  createDraftFromSnapshot,
  fetchAdminSeasonalPricingConfig,
  formatCentsToUSD,
  getClientPanamaTodayISO,
  getStaticPhase31AdminSnapshots,
  hasUnsavedPricingChanges,
  parseDollarInputToCents,
  saveAdminSeasonalPricingConfig,
  validateAdminPricingDraft,
  validatePeriodCandidate,
} from '../../utils/seasonalPricingAdmin';

export type SeasonalPricingViewStatus =
  | 'loading'
  | 'disabled_preview'
  | 'ready'
  | 'saving'
  | 'unauthorized'
  | 'version_conflict'
  | 'unavailable';

export interface SeasonalPricingManagerProps {
  onBackToList?: () => void;
  language?: AdminLanguage;
  onLanguageChange?: (lang: AdminLanguage) => void;
  onDirtyChange?: (isDirty: boolean) => void;
  /** Optional dependency injection overrides for Business Suite reuse & isolated testing */
  apiEndpoint?: string;
  getAccessToken?: () => Promise<string | null>;
  fetchFn?: typeof fetch;
  persistentEnabledOverride?: boolean;
  supabaseConfiguredOverride?: boolean;
  panamaTodayOverride?: string;
  initialStateOverride?: {
    status: SeasonalPricingViewStatus;
    panamaCity?: AdminPackageSnapshot | null;
    cartiPort?: AdminPackageSnapshot | null;
    errorBanner?: BilingualText | null;
    conflictDetail?: {
      expectedVersion: number;
      currentVersion?: number;
      currentConfigVersion?: string;
    } | null;
    savedBanner?: { versionNumber: number; configVersion?: string } | null;
  };
}

const EMPTY_PERIOD_FORM: PeriodEditorFormState = {
  id: null,
  nameEn: '',
  nameEs: '',
  startDate: '',
  endDate: '',
  isActive: true,
};

export const SeasonalPricingManager: React.FC<SeasonalPricingManagerProps> = ({
  onBackToList,
  language = 'en',
  onLanguageChange,
  onDirtyChange,
  apiEndpoint = '/api/admin/seasonal-pricing',
  getAccessToken,
  fetchFn,
  persistentEnabledOverride,
  supabaseConfiguredOverride,
  panamaTodayOverride,
  initialStateOverride,
}) => {
  const [lang, setLang] = useState<AdminLanguage>(language);
  const tr = useCallback((en: string, es: string) => (lang === 'es' ? es : en), [lang]);

  useEffect(() => {
    setLang(language);
  }, [language]);

  const persistentEnabled =
    persistentEnabledOverride !== undefined
      ? persistentEnabledOverride
      : isPersistentSeasonalPricingEnabled();

  const supabaseReady =
    supabaseConfiguredOverride !== undefined
      ? supabaseConfiguredOverride
      : isSupabaseConfigured;

  const panamaTodayISO = panamaTodayOverride || getClientPanamaTodayISO();

  const staticDefaults = useMemo(
    () => (!persistentEnabled ? getStaticPhase31AdminSnapshots() : null),
    [persistentEnabled]
  );

  const [status, setStatus] = useState<SeasonalPricingViewStatus>(
    initialStateOverride?.status ?? (persistentEnabled ? 'loading' : 'disabled_preview')
  );
  const [publishedPanamaCity, setPublishedPanamaCity] = useState<AdminPackageSnapshot | null>(
    initialStateOverride?.panamaCity !== undefined
      ? initialStateOverride.panamaCity
      : staticDefaults?.panamaCity ?? null
  );
  const [publishedCartiPort, setPublishedCartiPort] = useState<AdminPackageSnapshot | null>(
    initialStateOverride?.cartiPort !== undefined
      ? initialStateOverride.cartiPort
      : staticDefaults?.cartiPort ?? null
  );
  const [draft, setDraft] = useState<AdminPricingDraft | null>(() => {
    const base =
      initialStateOverride?.panamaCity !== undefined
        ? initialStateOverride.panamaCity
        : staticDefaults?.panamaCity ?? null;
    return base ? createDraftFromSnapshot(base) : null;
  });
  const [auditLogs, setAuditLogs] = useState<SeasonalPricingAuditEntry[]>([]);

  // Feedback & Conflict States
  const [errorBanner, setErrorBanner] = useState<BilingualText | null>(
    initialStateOverride?.errorBanner ?? null
  );
  const [conflictDetail, setConflictDetail] = useState<{
    expectedVersion: number;
    currentVersion?: number;
    currentConfigVersion?: string;
  } | null>(initialStateOverride?.conflictDetail ?? null);
  const [savedBanner, setSavedBanner] = useState<{
    versionNumber: number;
    configVersion?: string;
  } | null>(initialStateOverride?.savedBanner ?? null);
  const [validationErrors, setValidationErrors] = useState<BilingualText[]>([]);

  // Period Form Modal / Inline Editor State
  const [isPeriodEditorOpen, setIsPeriodEditorOpen] = useState<boolean>(false);
  const [periodForm, setPeriodForm] = useState<PeriodEditorFormState>(EMPTY_PERIOD_FORM);
  const [periodFormErrors, setPeriodFormErrors] = useState<BilingualText[]>([]);

  // Discard Unsaved Changes & Clear-Periods Confirmation Modal States
  const [pendingDiscardAction, setPendingDiscardAction] = useState<'discard' | 'back' | null>(null);
  const [pendingConfirmClearPeriods, setPendingConfirmClearPeriods] = useState<boolean>(false);
  const [backendDisabledMismatch, setBackendDisabledMismatch] = useState<boolean>(false);

  // Interactive Price Preview Calculator State
  const [previewDate, setPreviewDate] = useState<string>('2026-12-24');
  const [previewTravelers, setPreviewTravelers] = useState<number>(2);

  const isDirty = useMemo(
    () => (persistentEnabled ? hasUnsavedPricingChanges(publishedPanamaCity, draft) : false),
    [persistentEnabled, publishedPanamaCity, draft]
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const resolveBearerToken = useCallback(async (): Promise<string | null> => {
    if (getAccessToken) {
      return getAccessToken();
    }
    if (!supabase) return null;
    const { data, error } = await supabase.auth.getSession();
    if (error || !data?.session?.access_token) {
      return null;
    }
    return data.session.access_token;
  }, [getAccessToken]);

  const loadConfiguration = useCallback(async () => {
    setStatus('loading');
    setErrorBanner(null);
    setConflictDetail(null);
    setValidationErrors([]);

    // Honest read-only preview when persistent pricing is disabled by default
    if (!persistentEnabled) {
      const staticSnapshots = getStaticPhase31AdminSnapshots();
      setPublishedPanamaCity(staticSnapshots.panamaCity);
      setPublishedCartiPort(staticSnapshots.cartiPort);
      setDraft(createDraftFromSnapshot(staticSnapshots.panamaCity));
      setAuditLogs([]);
      setStatus('disabled_preview');
      return;
    }

    const fetchImpl = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
    if (!fetchImpl || (!supabaseReady && !getAccessToken)) {
      setErrorBanner({
        en: 'Database session or network client is unavailable. Please ensure Supabase authentication is configured.',
        es: 'La sesión de base de datos o el cliente de red no están disponibles. Verifique la configuración de Supabase.',
      });
      setStatus('unavailable');
      return;
    }

    const token = await resolveBearerToken();
    const result = await fetchAdminSeasonalPricingConfig({
      apiEndpoint,
      token,
      fetchFn: fetchImpl,
    });

    if (!result.ok) {
      setErrorBanner(result.error);
      setStatus(result.status);
      return;
    }

    if (persistentEnabled && result.backendPersistentEnabled === false) {
      setBackendDisabledMismatch(true);
      setPublishedPanamaCity(result.panamaCity);
      setPublishedCartiPort(result.cartiPort);
      setDraft(createDraftFromSnapshot(result.panamaCity));
      setAuditLogs(result.auditLogs);
      setErrorBanner({
        en: 'Feature flag mismatch detected: Frontend persistent seasonal pricing is enabled, but the backend persistent flag (ENABLE_PERSISTENT_SEASONAL_PRICING) is disabled. Editing and saving are locked.',
        es: 'Desajuste de configuración detectado: los precios persistentes están habilitados en el cliente, pero deshabilitados en el servidor (ENABLE_PERSISTENT_SEASONAL_PRICING). La edición está bloqueada.',
      });
      setStatus('unavailable');
      return;
    }

    setBackendDisabledMismatch(false);
    setPublishedPanamaCity(result.panamaCity);
    setPublishedCartiPort(result.cartiPort);
    setDraft(createDraftFromSnapshot(result.panamaCity));
    setAuditLogs(result.auditLogs);
    setStatus('ready');
  }, [
    apiEndpoint,
    fetchFn,
    getAccessToken,
    persistentEnabled,
    resolveBearerToken,
    supabaseReady,
  ]);

  useEffect(() => {
    if (!initialStateOverride && persistentEnabled) {
      loadConfiguration();
    }
  }, [initialStateOverride, persistentEnabled, loadConfiguration]);

  const handleToggleLanguage = () => {
    const next: AdminLanguage = lang === 'en' ? 'es' : 'en';
    setLang(next);
    onLanguageChange?.(next);
  };

  // Rate input handlers
  const handleRateChange = (field: 'normalRateInput' | 'highRateInput', value: string) => {
    if (!draft || status === 'disabled_preview' || status === 'saving') return;
    setSavedBanner(null);
    setValidationErrors([]);
    setDraft({ ...draft, [field]: value });
  };

  // Period management handlers
  const handleOpenAddPeriod = () => {
    if (!draft || status === 'disabled_preview' || status === 'saving') return;
    setPeriodForm({
      ...EMPTY_PERIOD_FORM,
      startDate: panamaTodayISO > '2026-12-20' ? panamaTodayISO : '2027-06-01',
      endDate: panamaTodayISO > '2026-12-20' ? panamaTodayISO : '2027-06-05',
      isActive: true,
    });
    setPeriodFormErrors([]);
    setIsPeriodEditorOpen(true);
  };

  const handleOpenEditPeriod = (period: SeasonalPeriod) => {
    if (!draft || status === 'disabled_preview' || status === 'saving') return;
    setPeriodForm({
      id: period.id,
      nameEn: period.name.en,
      nameEs: period.name.es,
      startDate: period.startDate,
      endDate: period.endDate,
      isActive: period.isActive,
    });
    setPeriodFormErrors([]);
    setIsPeriodEditorOpen(true);
  };

  const handleApplyPeriodForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;

    const check = validatePeriodCandidate(periodForm, draft.periods);
    if (!check.valid || !check.normalized) {
      setPeriodFormErrors(check.errors);
      return;
    }

    const exists = draft.periods.some((p) => p.id === check.normalized!.id);
    const nextPeriods = exists
      ? draft.periods.map((p) => (p.id === check.normalized!.id ? check.normalized! : p))
      : [...draft.periods, check.normalized!];

    nextPeriods.sort((a, b) => a.startDate.localeCompare(b.startDate));

    setSavedBanner(null);
    setValidationErrors([]);
    setDraft({ ...draft, periods: nextPeriods });
    setIsPeriodEditorOpen(false);
    setPeriodForm(EMPTY_PERIOD_FORM);
    setPeriodFormErrors([]);
  };

  const handleTogglePeriodActive = (periodId: string) => {
    if (!draft || status === 'disabled_preview' || status === 'saving') return;
    const target = draft.periods.find((p) => p.id === periodId);
    if (!target) return;

    const nextActive = !target.isActive;
    // Check overlap if re-activating
    if (nextActive) {
      const check = validatePeriodCandidate(
        {
          id: target.id,
          nameEn: target.name.en,
          nameEs: target.name.es,
          startDate: target.startDate,
          endDate: target.endDate,
          isActive: true,
        },
        draft.periods
      );
      if (!check.valid) {
        setValidationErrors(check.errors);
        return;
      }
    }

    setSavedBanner(null);
    setValidationErrors([]);
    setDraft({
      ...draft,
      periods: draft.periods.map((p) => (p.id === periodId ? { ...p, isActive: nextActive } : p)),
    });
  };

  const handleDeletePeriod = (period: SeasonalPeriod) => {
    if (!draft || status === 'disabled_preview' || status === 'saving') return;
    const perm = canDeleteSeasonalPeriod(period, panamaTodayISO);
    if (!perm.allowed && perm.reason) {
      setValidationErrors([perm.reason]);
      return;
    }

    setSavedBanner(null);
    setValidationErrors([]);
    setDraft({
      ...draft,
      periods: draft.periods.filter((p) => p.id !== period.id),
    });
  };

  // Save atomically to /api/admin/seasonal-pricing
  const handleSaveChanges = async (confirmClearOverride = false) => {
    if (!draft || !publishedPanamaCity || !persistentEnabled || backendDisabledMismatch) return;

    const validation = validateAdminPricingDraft(draft);
    if (
      !validation.valid ||
      validation.normalRateCents === undefined ||
      validation.highRateCents === undefined
    ) {
      setValidationErrors(validation.errors);
      return;
    }

    // Confirm explicitly before clearing all existing seasonal periods
    if (
      publishedPanamaCity.periods.length > 0 &&
      draft.periods.length === 0 &&
      !confirmClearOverride
    ) {
      setPendingConfirmClearPeriods(true);
      return;
    }

    const fetchImpl = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
    if (!fetchImpl) {
      setErrorBanner({
        en: 'Network fetch client unavailable.',
        es: 'Cliente de red no disponible.',
      });
      setStatus('unavailable');
      return;
    }

    setStatus('saving');
    setErrorBanner(null);
    setConflictDetail(null);
    setSavedBanner(null);
    setValidationErrors([]);

    const token = await resolveBearerToken();
    const saveOutcome = await saveAdminSeasonalPricingConfig({
      apiEndpoint,
      token,
      fetchFn: fetchImpl,
      published: publishedPanamaCity,
      normalRateCents: validation.normalRateCents,
      highRateCents: validation.highRateCents,
      periods: draft.periods,
      confirmClearPeriods: confirmClearOverride,
    });

    if (!saveOutcome.ok) {
      if (saveOutcome.backendPersistenceDisabled) {
        setBackendDisabledMismatch(true);
        setErrorBanner(saveOutcome.error);
        setStatus('unavailable');
      } else if (saveOutcome.requiresClearConfirmation) {
        setPendingConfirmClearPeriods(true);
        setStatus('ready');
      } else if (saveOutcome.kind === 'unauthorized') {
        setErrorBanner(saveOutcome.error);
        setStatus('unauthorized');
      } else if (saveOutcome.kind === 'version_conflict') {
        setConflictDetail(
          saveOutcome.conflictDetail || {
            expectedVersion: publishedPanamaCity.versionNumber,
          }
        );
        setStatus('version_conflict');
      } else if (saveOutcome.kind === 'validation') {
        setValidationErrors([saveOutcome.error]);
        setStatus('ready');
      } else {
        setErrorBanner(saveOutcome.error);
        setStatus('unavailable');
      }
      return;
    }

    const updatedSnapshot = saveOutcome.updatedSnapshot;
    setPublishedPanamaCity(updatedSnapshot);
    setDraft(createDraftFromSnapshot(updatedSnapshot));
    setSavedBanner({
      versionNumber: updatedSnapshot.versionNumber,
      configVersion: updatedSnapshot.configVersion,
    });
    setStatus('ready');

    // Refresh audit log silently if available
    if (token) {
      const refreshed = await fetchAdminSeasonalPricingConfig({
        apiEndpoint,
        token,
        fetchFn: fetchImpl,
      });
      if (refreshed.ok) {
        setAuditLogs(refreshed.auditLogs);
      }
    }
  };

  const handleBackNavigation = () => {
    if (isDirty) {
      setPendingDiscardAction('back');
      return;
    }
    onBackToList?.();
  };

  const handleDiscardClick = () => {
    if (!isDirty) return;
    setPendingDiscardAction('discard');
  };

  const confirmPendingDiscard = () => {
    const action = pendingDiscardAction;
    setPendingDiscardAction(null);
    if (publishedPanamaCity) {
      setDraft(createDraftFromSnapshot(publishedPanamaCity));
    }
    setValidationErrors([]);
    setSavedBanner(null);
    setIsPeriodEditorOpen(false);
    if (action === 'back') {
      onBackToList?.();
    }
  };

  // Live rate breakdowns for Normal & High season fields
  const draftRateBreakdowns = useMemo(() => {
    if (!draft) return null;
    const normalParsed = parseDollarInputToCents(draft.normalRateInput);
    const highParsed = parseDollarInputToCents(draft.highRateInput);
    return {
      normalParsed,
      highParsed,
      normalSummary:
        normalParsed.valid && normalParsed.cents !== undefined
          ? computePerPersonRateSummary(normalParsed.cents, draft.taxPercent)
          : null,
      highSummary:
        highParsed.valid && highParsed.cents !== undefined
          ? computePerPersonRateSummary(highParsed.cents, draft.taxPercent)
          : null,
    };
  }, [draft]);

  // Interactive Price Preview calculations via the authoritative engine
  const previewComparisons = useMemo(() => {
    if (!publishedPanamaCity) return null;
    const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(previewDate) ? previewDate : null;
    const safeGuests = Math.max(1, Math.min(14, Math.floor(previewTravelers || 1)));

    const publishedConfig = buildPreviewGlobalConfig(publishedPanamaCity, publishedCartiPort);
    const publishedResult = calculateSeasonalDayTourPricing({
      packageId: 'day-tour-panama-city',
      adults: safeGuests,
      children: 0,
      travelDateISO: safeDate,
      config: publishedConfig,
    });

    let draftResult = publishedResult;
    if (draft && isDirty) {
      const draftConfig = buildPreviewGlobalConfig(draft, publishedCartiPort);
      draftResult = calculateSeasonalDayTourPricing({
        packageId: 'day-tour-panama-city',
        adults: safeGuests,
        children: 0,
        travelDateISO: safeDate,
        config: draftConfig,
      });
    }

    return {
      publishedResult,
      draftResult,
      hasDraftDiff: isDirty,
      safeGuests,
    };
  }, [draft, isDirty, previewDate, previewTravelers, publishedCartiPort, publishedPanamaCity]);

  const isReadOnlyMode = status === 'disabled_preview' || status === 'saving' || backendDisabledMismatch;

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-16">
      {/* Top Administration Header */}
      <div className="bg-[#0e3b2f] text-white rounded-xl p-6 sm:p-8 border border-[#22483d] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#a3c9bd]">
            <span>{tr('CMS Administration', 'Administración CMS')}</span>
            <span aria-hidden="true">·</span>
            <span>{tr('Panama City Day Tour', 'Excursión desde Ciudad de Panamá')}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[#e8dbbf]">America/Panama (UTC-5)</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-serif font-semibold text-[#f7f2ea]">
            {tr('Seasonal Pricing', 'Precios por Temporada')}
          </h1>
          <p className="text-xs sm:text-sm text-[#b2d6cc] max-w-2xl leading-relaxed">
            {tr(
              'Manage normal-season and high-season rates, active holiday windows, and preview exact online ITBMS calculations.',
              'Administre tarifas de temporada normal y alta, períodos festivos activos y previsualice el cálculo exacto con ITBMS.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {onBackToList && (
            <button
              type="button"
              onClick={handleBackNavigation}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#184437] hover:bg-[#205243] text-[#e8dbbf] font-medium text-xs rounded-lg transition-colors border border-[#2d5f50] whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{tr('Back to Quotations', 'Volver a Cotizaciones')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleLanguage}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-[#184437] hover:bg-[#205243] text-white font-medium text-xs rounded-lg transition-colors border border-[#2d5f50] whitespace-nowrap"
            aria-label={tr('Switch language to Spanish', 'Cambiar idioma a inglés')}
          >
            <Globe className="w-4 h-4 text-[#c9a96e]" />
            <span>{lang === 'es' ? 'ES' : 'EN'}</span>
          </button>
        </div>
      </div>

      {/* Persistent Pricing Disabled / Read-Only Preview Banner */}
      {status === 'disabled_preview' && (
        <div
          role="status"
          className="p-4 sm:p-5 bg-[#f7f2e7] border border-[#d6c297] rounded-xl text-xs text-[#3b2f16] flex flex-col sm:flex-row sm:items-start justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-[#9a732d] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="font-semibold text-sm text-[#1c242c]">
                {tr(
                  'Read-Only Preview — Persistent Database Pricing Disabled',
                  'Vista Previa de Solo Lectura — Precios Persistentes Desactivados'
                )}
              </h2>
              <p className="leading-relaxed text-[#4b4232]">
                {tr(
                  'The production database migration (20261202_seasonal_pricing_foundation.sql) has not been executed yet, and persistent pricing remains disabled by default. You are viewing the confirmed Phase 3.1 initial configuration in read-only mode. Editing and saving are locked so no unverified or local-only pricing is written.',
                  'La migración de base de datos en producción (20261202_seasonal_pricing_foundation.sql) aún no se ha ejecutado y los precios persistentes permanecen desactivados por defecto. Está viendo la configuración inicial confirmada de la Fase 3.1 en modo de solo lectura. La edición está bloqueada para evitar guardados locales ficticios.'
                )}
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono text-[#7c5c22] whitespace-nowrap shrink-0 self-start">
            {tr('Mode: Phase 3.1 Static', 'Modo: Estático Fase 3.1')}
          </span>
        </div>
      )}

      {/* Version Conflict Banner */}
      {status === 'version_conflict' && conflictDetail && (
        <div
          role="alert"
          className="p-4 sm:p-5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="font-semibold text-sm text-amber-950">
                {tr(
                  'Concurrent Edit Conflict Detected',
                  'Conflicto de Edición Concurrente Detectado'
                )}
              </h2>
              <p className="leading-relaxed">
                {tr(
                  `Another administrator updated the pricing configuration (version ${conflictDetail.currentVersion ?? 'newer'}) while you were editing version ${conflictDetail.expectedVersion}. Your draft was preserved—reload the latest published configuration before re-applying changes so newer rates are never overwritten.`,
                  `Otro administrador actualizó la configuración de precios (versión ${conflictDetail.currentVersion ?? 'más reciente'}) mientras usted editaba la versión ${conflictDetail.expectedVersion}. Recargue la última configuración publicada antes de guardar para no sobrescribir cambios recientes.`
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadConfiguration}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-amber-800 hover:bg-amber-900 text-white font-medium text-xs rounded-lg transition-colors shrink-0 whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" />
            <span>
              {tr('Reload Latest Published Configuration', 'Recargar Última Configuración')}
            </span>
          </button>
        </div>
      )}

      {/* Unauthorized / Unavailable Error Banner */}
      {(status === 'unauthorized' || status === 'unavailable') && errorBanner && (
        <div
          role="alert"
          className="p-4 sm:p-5 bg-red-50 border border-red-300 rounded-xl text-xs text-red-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            {status === 'unauthorized' ? (
              <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <h2 className="font-semibold text-sm text-red-950">
                {status === 'unauthorized'
                  ? tr('Administrator Authorization Required', 'Se Requiere Autorización de Administrador')
                  : tr('Seasonal Pricing Configuration Unavailable', 'Configuración de Precios No Disponible')}
              </h2>
              <p className="leading-relaxed">{lang === 'es' ? errorBanner.es : errorBanner.en}</p>
            </div>
          </div>
          {status === 'unavailable' && (
            <button
              type="button"
              onClick={loadConfiguration}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-red-800 hover:bg-red-900 text-white font-medium text-xs rounded-lg transition-colors shrink-0 whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{tr('Retry', 'Reintentar')}</span>
            </button>
          )}
        </div>
      )}

      {/* Confirmed Save Success Banner */}
      {savedBanner && (
        <div
          role="status"
          className="p-4 bg-emerald-50 border border-emerald-300 rounded-xl text-xs text-emerald-950 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
            <div>
              <span className="font-semibold">
                {tr(
                  'Seasonal pricing configuration saved and published.',
                  'Configuración de precios por temporada guardada y publicada.'
                )}
              </span>{' '}
              <span className="font-mono text-emerald-800">
                {tr('Version', 'Versión')} #{savedBanner.versionNumber}
                {savedBanner.configVersion ? ` · ${savedBanner.configVersion}` : ''}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSavedBanner(null)}
            className="p-1 text-emerald-700 hover:text-emerald-950"
            aria-label={tr('Dismiss message', 'Cerrar mensaje')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Validation Errors Summary */}
      {validationErrors.length > 0 && (
        <div
          role="alert"
          className="p-4 bg-red-50 border border-red-300 rounded-xl text-xs text-red-950 space-y-1.5"
        >
          <div className="flex items-center gap-2 font-semibold text-red-900">
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
            <span>
              {tr('Please resolve the following validation issues:', 'Corrija los siguientes errores de validación:')}
            </span>
          </div>
          <ul className="list-disc pl-6 space-y-1">
            {validationErrors.map((err, idx) => (
              <li key={idx}>{lang === 'es' ? err.es : err.en}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Unsaved Changes Action Bar */}
      {persistentEnabled && !backendDisabledMismatch && isDirty && status !== 'version_conflict' && (
        <div
          role="status"
          className="p-4 bg-[#f5efe2] border border-[#cbb687] rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-xs text-[#2d2618]">
            <AlertTriangle className="w-4 h-4 text-[#9a732d] shrink-0" />
            <span className="font-medium">
              {tr(
                'You have unsaved pricing or period changes. Public checkout continues using the last published version until you save.',
                'Tiene cambios sin guardar en tarifas o períodos. El pago en línea sigue usando la última versión publicada hasta que guarde.'
              )}
            </span>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleDiscardClick}
              disabled={status === 'saving'}
              className="px-4 py-2 bg-white hover:bg-[#faf8f5] text-[#1c242c] font-medium text-xs rounded-lg border border-[#cfc7b2] transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {tr('Discard Changes', 'Descartar Cambios')}
            </button>
            <button
              type="button"
              onClick={() => handleSaveChanges(false)}
              disabled={status === 'saving'}
              className="inline-flex items-center gap-2 px-5 py-2 bg-[#0e3b2f] hover:bg-[#154d3e] text-[#f7f2ea] font-semibold text-xs rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {status === 'saving' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#c9a96e]" />
                  <span>{tr('Saving...', 'Guardando...')}</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 text-[#c9a96e]" />
                  <span>{tr('Save & Publish Changes', 'Guardar y Publicar Cambios')}</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Loading State */}
      {status === 'loading' && (
        <div className="bg-white rounded-xl border border-[#e5dec9] p-16 flex flex-col items-center justify-center text-[#0e3b2f]">
          <Loader2 className="w-8 h-8 animate-spin text-[#c9a96e] mb-3" />
          <span className="text-xs font-mono font-medium">
            {tr('Loading seasonal pricing configuration...', 'Cargando configuración de precios por temporada...')}
          </span>
        </div>
      )}

      {/* Ready / Disabled Preview / Saving / Conflict Workspace */}
      {status !== 'loading' && draft && publishedPanamaCity && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Primary Management Column */}
          <div className="lg:col-span-8 space-y-6">
            {/* 1. Supported Package Pricing Settings */}
            <section className="bg-white rounded-xl border border-[#e5dec9] p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#efe9db]">
                <div>
                  <div className="text-xs text-[#687785] flex flex-wrap items-center gap-2 mb-1">
                    <span className="font-mono text-[#0e3b2f] font-medium">day-tour-panama-city</span>
                    <span aria-hidden="true">·</span>
                    <span>{tr('Currency: USD', 'Moneda: USD')}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      v{publishedPanamaCity.versionNumber} ({publishedPanamaCity.configVersion})
                    </span>
                  </div>
                  <h2 className="text-lg font-serif font-semibold text-[#0e3b2f]">
                    {tr(
                      'Panama City Day Tour — Base & Seasonal Rates',
                      'Tour de Día desde Ciudad de Panamá — Tarifas Base y de Temporada'
                    )}
                  </h2>
                </div>

                {persistentEnabled && !backendDisabledMismatch && (
                  <button
                    type="button"
                    onClick={() => handleSaveChanges(false)}
                    disabled={!isDirty || status === 'saving' || status === 'version_conflict'}
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0e3b2f] hover:bg-[#154d3e] disabled:bg-[#9aaea6] text-[#f7f2ea] font-medium text-xs rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {status === 'saving' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-[#c9a96e]" />
                        <span>{tr('Saving...', 'Guardando...')}</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4 text-[#c9a96e]" />
                        <span>{tr('Save & Publish', 'Guardar y Publicar')}</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {/* Normal-Season Price */}
                <div className="space-y-2">
                  <label
                    htmlFor="normal-season-price"
                    className="block text-xs font-semibold text-[#0e3b2f]"
                  >
                    {tr('Normal-Season Rate (USD)', 'Tarifa Temporada Normal (USD)')}
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-[#687785]">
                      $
                    </span>
                    <input
                      id="normal-season-price"
                      type="text"
                      inputMode="decimal"
                      disabled={isReadOnlyMode}
                      value={draft.normalRateInput}
                      onChange={(e) => handleRateChange('normalRateInput', e.target.value)}
                      className="w-full pl-7 pr-3 py-2.5 text-sm font-mono tabular-nums border border-[#cfc7b2] rounded-lg bg-[#faf8f5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0e3b2f] disabled:opacity-70 disabled:cursor-not-allowed"
                    />
                  </div>
                  {draftRateBreakdowns?.normalSummary ? (
                    <div className="text-xs text-[#4a5968] font-mono tabular-nums space-y-0.5">
                      <div>
                        + {draft.taxPercent}% ITBMS:{' '}
                        <span>{formatCentsToUSD(draftRateBreakdowns.normalSummary.taxCents)}</span>
                      </div>
                      <div className="font-semibold text-[#0e3b2f]">
                        {tr('Online total:', 'Total en línea:')}{' '}
                        {formatCentsToUSD(draftRateBreakdowns.normalSummary.totalCents)}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-red-700">
                      {lang === 'es'
                        ? draftRateBreakdowns?.normalParsed.error?.es
                        : draftRateBreakdowns?.normalParsed.error?.en}
                    </p>
                  )}
                </div>

                {/* High-Season Price */}
                <div className="space-y-2">
                  <label
                    htmlFor="high-season-price"
                    className="block text-xs font-semibold text-[#0e3b2f]"
                  >
                    {tr('High-Season Rate (USD)', 'Tarifa Temporada Alta (USD)')}
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-[#687785]">
                      $
                    </span>
                    <input
                      id="high-season-price"
                      type="text"
                      inputMode="decimal"
                      disabled={isReadOnlyMode}
                      value={draft.highRateInput}
                      onChange={(e) => handleRateChange('highRateInput', e.target.value)}
                      className="w-full pl-7 pr-3 py-2.5 text-sm font-mono tabular-nums border border-[#cfc7b2] rounded-lg bg-[#faf8f5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0e3b2f] disabled:opacity-70 disabled:cursor-not-allowed"
                    />
                  </div>
                  {draftRateBreakdowns?.highSummary ? (
                    <div className="text-xs text-[#4a5968] font-mono tabular-nums space-y-0.5">
                      <div>
                        + {draft.taxPercent}% ITBMS:{' '}
                        <span>{formatCentsToUSD(draftRateBreakdowns.highSummary.taxCents)}</span>
                      </div>
                      <div className="font-semibold text-[#0e3b2f]">
                        {tr('Online total:', 'Total en línea:')}{' '}
                        {formatCentsToUSD(draftRateBreakdowns.highSummary.totalCents)}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-red-700">
                      {lang === 'es'
                        ? draftRateBreakdowns?.highParsed.error?.es
                        : draftRateBreakdowns?.highParsed.error?.en}
                    </p>
                  )}
                </div>

                {/* Locked 7% ITBMS Display */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#0e3b2f] flex items-center gap-1.5">
                    <span>{tr('ITBMS Tax Rate', 'Tasa de ITBMS')}</span>
                    <Lock className="w-3.5 h-3.5 text-[#9a732d]" aria-hidden="true" />
                  </div>
                  <div className="w-full px-3 py-2.5 text-sm font-mono tabular-nums border border-[#e5dec9] rounded-lg bg-[#f3efe6] text-[#45525f]">
                    {draft.taxPercent.toFixed(0)}% ITBMS
                  </div>
                  <p className="text-xs text-[#687785] leading-relaxed">
                    {tr(
                      'Tax rate is fixed at 7% for Panama City online payments and cannot be altered here.',
                      'La tasa de impuesto está fijada en 7% para pagos en línea y no es editable aquí.'
                    )}
                  </p>
                </div>
              </div>

              {/* Protected Carti Port & Overnight Policy Row */}
              <div className="pt-4 border-t border-[#efe9db] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#52606d]">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#0e3b2f] shrink-0" />
                  <span>
                    <strong className="text-[#0e3b2f]">
                      {tr('Carti Port Day Tour (day-tour-port):', 'Tour de Día desde Puerto Cartí (day-tour-port):')}
                    </strong>{' '}
                    <span className="font-mono tabular-nums">
                      {formatCentsToUSD(publishedCartiPort?.normalRateCents ?? 6900)} USD · 0% ITBMS
                    </span>{' '}
                    {tr('(Protected fixed rate)', '(Tarifa fija protegida)')}
                  </span>
                </div>
                <span className="text-[#687785]">
                  {tr('Overnight stays & sailing excluded', 'Estadías y veleros excluidos')}
                </span>
              </div>
            </section>

            {/* 2. Seasonal High-Season Periods Management */}
            <section className="bg-white rounded-xl border border-[#e5dec9] p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#efe9db]">
                <div>
                  <h2 className="text-lg font-serif font-semibold text-[#0e3b2f]">
                    {tr('High-Season Calendar Periods', 'Períodos de Temporada Alta')}
                  </h2>
                  <p className="text-xs text-[#687785] mt-0.5">
                    {tr(
                      'Inclusive start and end dates in Panama time. Active high-season periods cannot overlap.',
                      'Fechas de inicio y fin inclusivas (hora de Panamá). Los períodos activos no pueden superponerse.'
                    )}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleOpenAddPeriod}
                  disabled={isReadOnlyMode}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0e3b2f] hover:bg-[#154d3e] disabled:bg-[#9aaea6] text-[#f7f2ea] font-medium text-xs rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4 text-[#c9a96e]" />
                  <span>{tr('Add Seasonal Period', 'Agregar Período')}</span>
                </button>
              </div>

              {/* Add / Edit Period Form */}
              {isPeriodEditorOpen && !isReadOnlyMode && (
                <form
                  onSubmit={handleApplyPeriodForm}
                  className="p-4 sm:p-5 bg-[#faf8f5] border border-[#cfc7b2] rounded-xl space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-serif font-semibold text-[#0e3b2f]">
                      {periodForm.id
                        ? tr('Edit Seasonal Period', 'Editar Período de Temporada')
                        : tr('New Future Seasonal Period', 'Nuevo Período de Temporada')}
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPeriodEditorOpen(false);
                        setPeriodFormErrors([]);
                      }}
                      className="p-1 text-[#687785] hover:text-[#1c242c]"
                      aria-label={tr('Close period form', 'Cerrar formulario')}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {periodFormErrors.length > 0 && (
                    <div
                      role="alert"
                      className="p-3 bg-red-50 border border-red-300 rounded-lg text-xs text-red-900 space-y-1"
                    >
                      {periodFormErrors.map((err, i) => (
                        <div key={i}>{lang === 'es' ? err.es : err.en}</div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="period-name-en" className="block text-xs font-semibold text-[#0e3b2f] mb-1">
                        {tr('Season Name (English)', 'Nombre de Temporada (Inglés)')}
                      </label>
                      <input
                        id="period-name-en"
                        type="text"
                        required
                        maxLength={120}
                        value={periodForm.nameEn}
                        onChange={(e) => setPeriodForm({ ...periodForm, nameEn: e.target.value })}
                        placeholder="e.g. National Holidays"
                        className="w-full px-3 py-2 text-xs border border-[#cfc7b2] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0e3b2f]"
                      />
                    </div>
                    <div>
                      <label htmlFor="period-name-es" className="block text-xs font-semibold text-[#0e3b2f] mb-1">
                        {tr('Season Name (Spanish)', 'Nombre de Temporada (Español)')}
                      </label>
                      <input
                        id="period-name-es"
                        type="text"
                        required
                        maxLength={120}
                        value={periodForm.nameEs}
                        onChange={(e) => setPeriodForm({ ...periodForm, nameEs: e.target.value })}
                        placeholder="ej. Fiestas Patrias"
                        className="w-full px-3 py-2 text-xs border border-[#cfc7b2] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0e3b2f]"
                      />
                    </div>
                    <div>
                      <label htmlFor="period-start-date" className="block text-xs font-semibold text-[#0e3b2f] mb-1">
                        {tr('Start Date (Inclusive)', 'Fecha de Inicio (Inclusiva)')}
                      </label>
                      <input
                        id="period-start-date"
                        type="date"
                        required
                        value={periodForm.startDate}
                        onChange={(e) => setPeriodForm({ ...periodForm, startDate: e.target.value })}
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-[#cfc7b2] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0e3b2f]"
                      />
                    </div>
                    <div>
                      <label htmlFor="period-end-date" className="block text-xs font-semibold text-[#0e3b2f] mb-1">
                        {tr('End Date (Inclusive)', 'Fecha de Fin (Inclusiva)')}
                      </label>
                      <input
                        id="period-end-date"
                        type="date"
                        required
                        value={periodForm.endDate}
                        onChange={(e) => setPeriodForm({ ...periodForm, endDate: e.target.value })}
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-[#cfc7b2] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0e3b2f]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                    <label className="inline-flex items-center gap-2 text-xs text-[#1c242c] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={periodForm.isActive}
                        onChange={(e) => setPeriodForm({ ...periodForm, isActive: e.target.checked })}
                        className="rounded border-[#cfc7b2] text-[#0e3b2f] focus:ring-[#0e3b2f]"
                      />
                      <span className="font-medium">
                        {tr('Active immediately upon publishing', 'Activo inmediatamente al publicar')}
                      </span>
                    </label>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsPeriodEditorOpen(false);
                          setPeriodFormErrors([]);
                        }}
                        className="px-4 py-2 text-xs font-medium text-[#52606d] hover:bg-[#eee7d8] rounded-lg transition-colors"
                      >
                        {tr('Cancel', 'Cancelar')}
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 text-xs font-semibold bg-[#0e3b2f] hover:bg-[#154d3e] text-white rounded-lg transition-colors"
                      >
                        {periodForm.id
                          ? tr('Update Period in Draft', 'Actualizar en Borrador')
                          : tr('Add Period to Draft', 'Agregar al Borrador')}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* Seasonal Periods Table */}
              {draft.periods.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#687785] border border-dashed border-[#dfd7c4] rounded-lg">
                  <Calendar className="w-8 h-8 text-[#a8b8a0] mx-auto mb-2 stroke-1" />
                  <p className="font-medium text-[#1c242c]">
                    {tr('No seasonal periods configured.', 'No hay períodos de temporada configurados.')}
                  </p>
                  <p className="mt-1">
                    {tr(
                      'All calendar dates will use the normal-season rate until a seasonal period is added.',
                      'Todas las fechas usarán la tarifa de temporada normal hasta que agregue un período.'
                    )}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-[#1c242c]">
                    <thead className="bg-[#f5f1e8] text-[#52606d] text-[11px] uppercase tracking-wider border-y border-[#e5dec9]">
                      <tr>
                        <th className="py-3 px-3 font-semibold">{tr('Season Name (EN / ES)', 'Temporada (EN / ES)')}</th>
                        <th className="py-3 px-3 font-semibold">{tr('Date Range', 'Rango de Fechas')}</th>
                        <th className="py-3 px-3 font-semibold text-right">{tr('Applicable Rate', 'Tarifa Aplicable')}</th>
                        <th className="py-3 px-3 font-semibold">{tr('Status', 'Estado')}</th>
                        <th className="py-3 px-3 font-semibold text-right">{tr('Actions', 'Acciones')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eee7d8]">
                      {draft.periods.map((period) => {
                        const deletePerm = canDeleteSeasonalPeriod(period, panamaTodayISO);
                        const applicableCents = period.isActive
                          ? draftRateBreakdowns?.highParsed.cents ?? publishedPanamaCity.highRateCents
                          : draftRateBreakdowns?.normalParsed.cents ?? publishedPanamaCity.normalRateCents;
                        const applicableSummary = computePerPersonRateSummary(
                          applicableCents,
                          draft.taxPercent
                        );

                        return (
                          <tr key={period.id} className="hover:bg-[#faf7f0] transition-colors">
                            <td className="py-3.5 px-3">
                              <div className="font-semibold text-[#0e3b2f]">{period.name.en}</div>
                              <div className="text-[11px] text-[#687785]">{period.name.es}</div>
                            </td>
                            <td className="py-3.5 px-3 font-mono tabular-nums text-[#334155] whitespace-nowrap">
                              <div>{period.startDate}</div>
                              <div className="text-[11px] text-[#687785]">→ {period.endDate}</div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-[#0e3b2f]">
                                {formatCentsToUSD(applicableCents)}
                              </div>
                              <div className="text-[11px] text-[#687785]">
                                {formatCentsToUSD(applicableSummary.totalCents)} {tr('incl. ITBMS', 'c/ ITBMS')}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                                  period.isActive ? 'text-emerald-800' : 'text-[#687785]'
                                }`}
                              >
                                {period.isActive ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                                ) : (
                                  <Power className="w-3.5 h-3.5 text-[#8a98a5]" aria-hidden="true" />
                                )}
                                <span>{period.isActive ? tr('Active', 'Activo') : tr('Inactive', 'Inactivo')}</span>
                              </span>
                            </td>
                            <td className="py-3.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isReadOnlyMode}
                                  onClick={() => handleOpenEditPeriod(period)}
                                  title={tr('Edit period', 'Editar período')}
                                  aria-label={tr(`Edit ${period.name.en}`, `Editar ${period.name.es}`)}
                                  className="p-2 text-[#0e3b2f] hover:bg-[#e4ede8] rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isReadOnlyMode}
                                  onClick={() => handleTogglePeriodActive(period.id)}
                                  title={
                                    period.isActive
                                      ? tr('Deactivate period', 'Desactivar período')
                                      : tr('Activate period', 'Activar período')
                                  }
                                  aria-label={
                                    period.isActive
                                      ? tr(`Deactivate ${period.name.en}`, `Desactivar ${period.name.es}`)
                                      : tr(`Activate ${period.name.en}`, `Activar ${period.name.es}`)
                                  }
                                  className="p-2 text-[#52606d] hover:bg-[#f0eadd] rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Power className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isReadOnlyMode || !deletePerm.allowed}
                                  onClick={() => handleDeletePeriod(period)}
                                  title={
                                    !deletePerm.allowed && deletePerm.reason
                                      ? lang === 'es'
                                        ? deletePerm.reason.es
                                        : deletePerm.reason.en
                                      : tr('Delete future or inactive period', 'Eliminar período futuro o inactivo')
                                  }
                                  aria-label={tr(`Delete ${period.name.en}`, `Eliminar ${period.name.es}`)}
                                  className="p-2 text-[#a84444] hover:bg-[#fcebeb] rounded transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* 3. Recent Audit History (Persistent Mode Only) */}
            {auditLogs.length > 0 && (
              <section className="bg-white rounded-xl border border-[#e5dec9] p-5 sm:p-6 space-y-4">
                <div className="flex items-center gap-2 pb-3 border-b border-[#efe9db]">
                  <History className="w-4 h-4 text-[#c9a96e]" />
                  <h2 className="text-base font-serif font-semibold text-[#0e3b2f]">
                    {tr('Recent Pricing Audit Log', 'Historial Reciente de Cambios')}
                  </h2>
                </div>
                <div className="divide-y divide-[#f0eae0] text-xs">
                  {auditLogs.slice(0, 8).map((log) => (
                    <div
                      key={log.id}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[#0e3b2f]">
                          v{log.version_number}
                        </span>
                        <span className="text-[#687785]">·</span>
                        <span className="text-[#1c242c] font-medium">{log.action}</span>
                        {log.admin_email && (
                          <>
                            <span className="text-[#687785]">·</span>
                            <span className="text-[#52606d]">{log.admin_email}</span>
                          </>
                        )}
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-[#687785]">
                        {new Date(log.created_at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right Column: Interactive Price Preview Calculator */}
          <aside className="lg:col-span-4 space-y-6">
            <section className="bg-white rounded-xl border border-[#e5dec9] p-5 sm:p-6 space-y-5">
              <div className="flex items-center gap-2.5 pb-3 border-b border-[#efe9db]">
                <Calculator className="w-4 h-4 text-[#c9a96e]" />
                <div>
                  <h2 className="text-base font-serif font-semibold text-[#0e3b2f]">
                    {tr('Price Preview Calculator', 'Calculadora de Vista Previa')}
                  </h2>
                  <p className="text-[11px] text-[#687785]">
                    {tr(
                      'Uses the authoritative checkout pricing engine.',
                      'Utiliza el motor oficial de precios de pago en línea.'
                    )}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label htmlFor="preview-travel-date" className="block text-xs font-semibold text-[#0e3b2f] mb-1">
                    {tr('Travel Date', 'Fecha de Viaje')}
                  </label>
                  <input
                    id="preview-travel-date"
                    type="date"
                    value={previewDate}
                    onChange={(e) => setPreviewDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-[#cfc7b2] rounded-lg bg-[#faf8f5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0e3b2f]"
                  />
                </div>

                <div>
                  <label htmlFor="preview-guests-count" className="block text-xs font-semibold text-[#0e3b2f] mb-1">
                    {tr('Passengers', 'Pasajeros')}
                  </label>
                  <input
                    id="preview-guests-count"
                    type="number"
                    min={1}
                    max={14}
                    value={previewTravelers}
                    onChange={(e) => setPreviewTravelers(Math.max(1, Math.min(14, Number(e.target.value) || 1)))}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-[#cfc7b2] rounded-lg bg-[#faf8f5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0e3b2f]"
                  />
                </div>
              </div>

              {previewComparisons && (
                <div className="space-y-4 pt-2">
                  {/* Published Pricing Breakdown */}
                  <div className="p-4 rounded-lg bg-[#faf8f5] border border-[#e5dec9] space-y-2.5 text-xs">
                    <div className="flex items-center justify-between border-b border-[#e5dec9] pb-2">
                      <span className="font-semibold text-[#0e3b2f]">
                        {tr('Published Pricing', 'Precio Publicado Actual')}
                      </span>
                      <span className="font-mono text-[11px] text-[#687785]">
                        {previewComparisons.publishedResult.configVersion}
                      </span>
                    </div>

                    <div className="flex justify-between gap-2">
                      <span className="text-[#52606d]">{tr('Applicable Season:', 'Temporada Aplicable:')}</span>
                      <span className="font-medium text-right text-[#0e3b2f]">
                        {previewComparisons.publishedResult.isHighSeason
                          ? `${tr('High Season', 'Temporada Alta')} (${
                              lang === 'es'
                                ? previewComparisons.publishedResult.seasonName?.es
                                : previewComparisons.publishedResult.seasonName?.en
                            })`
                          : tr('Normal Season', 'Temporada Normal')}
                      </span>
                    </div>

                    <div className="flex justify-between gap-2">
                      <span className="text-[#52606d]">{tr('Per-Person Rate:', 'Tarifa por Persona:')}</span>
                      <span className="font-mono tabular-nums font-medium">
                        {formatCentsToUSD(previewComparisons.publishedResult.ratePerPersonCents)}
                      </span>
                    </div>

                    <div className="flex justify-between gap-2">
                      <span className="text-[#52606d]">
                        {tr('ITBMS (7%):', 'ITBMS (7%):')}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatCentsToUSD(previewComparisons.publishedResult.taxCents)}
                      </span>
                    </div>

                    <div className="flex justify-between gap-2 pt-2 border-t border-[#e5dec9] text-sm font-semibold text-[#0e3b2f]">
                      <span>
                        {tr('Online Total:', 'Total en Línea:')} ({previewComparisons.safeGuests})
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatCentsToUSD(previewComparisons.publishedResult.onlineTotalCents)}
                      </span>
                    </div>
                  </div>

                  {/* Unsaved Draft Pricing Preview (Shown distinctly when editing) */}
                  {previewComparisons.hasDraftDiff && (
                    <div className="p-4 rounded-lg bg-[#0e3b2f] text-[#f7f2ea] space-y-2.5 text-xs">
                      <div className="flex items-center justify-between border-b border-[#255243] pb-2">
                        <span className="font-semibold text-[#e8dbbf]">
                          {tr('Unsaved Draft Pricing Preview', 'Vista Previa de Borrador Sin Guardar')}
                        </span>
                      </div>

                      <div className="flex justify-between gap-2">
                        <span className="text-[#b2d6cc]">{tr('Applicable Season:', 'Temporada Aplicable:')}</span>
                        <span className="font-medium text-right text-white">
                          {previewComparisons.draftResult.isHighSeason
                            ? `${tr('High Season', 'Temporada Alta')} (${
                                lang === 'es'
                                  ? previewComparisons.draftResult.seasonName?.es
                                  : previewComparisons.draftResult.seasonName?.en
                              })`
                            : tr('Normal Season', 'Temporada Normal')}
                        </span>
                      </div>

                      <div className="flex justify-between gap-2">
                        <span className="text-[#b2d6cc]">{tr('Per-Person Rate:', 'Tarifa por Persona:')}</span>
                        <span className="font-mono tabular-nums font-medium">
                          {formatCentsToUSD(previewComparisons.draftResult.ratePerPersonCents)}
                        </span>
                      </div>

                      <div className="flex justify-between gap-2">
                        <span className="text-[#b2d6cc]">{tr('ITBMS (7%):', 'ITBMS (7%):')}</span>
                        <span className="font-mono tabular-nums">
                          {formatCentsToUSD(previewComparisons.draftResult.taxCents)}
                        </span>
                      </div>

                      <div className="flex justify-between gap-2 pt-2 border-t border-[#255243] text-sm font-semibold text-[#e8dbbf]">
                        <span>
                          {tr('Draft Online Total:', 'Total Borrador:')} ({previewComparisons.safeGuests})
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatCentsToUSD(previewComparisons.draftResult.onlineTotalCents)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          </aside>
        </div>
      )}

      {/* Discard Unsaved Changes Confirmation Modal */}
      {pendingDiscardAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl max-w-md w-full p-6 border border-[#e5dec9] shadow-xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-700" />
              </div>
              <div>
                <h3 className="text-base font-serif font-semibold text-[#0e3b2f]">
                  {tr('Discard Unsaved Pricing Changes?', '¿Descartar Cambios Sin Guardar?')}
                </h3>
              </div>
            </div>
            <p className="text-xs text-[#334155] leading-relaxed">
              {tr(
                'You have unsaved seasonal pricing or period edits. Leaving or discarding now will revert back to the currently published configuration.',
                'Tiene cambios sin guardar en precios o períodos de temporada. Si sale o descarta ahora, volverá a la configuración publicada actual.'
              )}
            </p>
            <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#f0eae0]">
              <button
                type="button"
                onClick={() => setPendingDiscardAction(null)}
                className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors"
              >
                {tr('Keep Editing', 'Seguir Editando')}
              </button>
              <button
                type="button"
                onClick={confirmPendingDiscard}
                className="px-4 py-2 text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white rounded-lg transition-colors"
              >
                {tr('Discard Changes', 'Descartar Cambios')}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Confirm Clear All Seasonal Periods Modal */}
      {pendingConfirmClearPeriods && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl max-w-md w-full p-6 border border-[#e5dec9] shadow-xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-700" />
              </div>
              <div>
                <h3 className="text-base font-serif font-semibold text-[#0e3b2f]">
                  {tr('Confirm Removing All Seasonal Periods?', '¿Confirmar Eliminación de Todos los Períodos?')}
                </h3>
              </div>
            </div>
            <p className="text-xs text-[#334155] leading-relaxed">
              {tr(
                'All high-season calendar periods are about to be removed. All future calendar dates will use the normal-season rate until new seasonal windows are added. Confirm to publish this change.',
                'Está a punto de eliminar todos los períodos de temporada alta. Todas las fechas futuras usarán la tarifa de temporada normal hasta agregar nuevos períodos. Confirme para publicar este cambio.'
              )}
            </p>
            <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#f0eae0]">
              <button
                type="button"
                onClick={() => setPendingConfirmClearPeriods(false)}
                className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors"
              >
                {tr('Cancel', 'Cancelar')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingConfirmClearPeriods(false);
                  void handleSaveChanges(true);
                }}
                className="px-4 py-2 text-xs font-semibold bg-red-700 hover:bg-red-800 text-white rounded-lg transition-colors"
              >
                {tr('Confirm & Publish', 'Confirmar y Publicar')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
