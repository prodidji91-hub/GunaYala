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
  Clock,
  Users,
  ShieldCheck,
  Check,
  Ban,
} from 'lucide-react';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import {
  isPersistentBookingRulesEnabled,
  loadAuthoritativeBookingRulesConfig,
  validateNewBookingAgainstRules,
} from '../../services/bookingRulesService';
import { ensureValidUUID } from '../../utils/uuid';
import {
  BookingRulesConfiguration,
  BookingRuleScope,
  DEFAULT_BOOKING_RULES_CONFIG,
  BookingBlackoutPeriod,
  DatePassengerLimitRule,
  PackageBookingRuleOverride,
  KNOWN_DAY_TOUR_PACKAGE_IDS,
  KNOWN_OVERNIGHT_PACKAGE_IDS,
  evaluateDateSelectability,
  evaluatePartySize,
} from '../../utils/bookingRules';
import {
  AdminLanguage,
  BilingualText,
  BookingRulesAuditEntry,
  BookingRulesAdminDraft,
  createBookingRulesDraft,
  hasUnsavedBookingRulesChanges,
  validateBookingRulesDraft,
} from '../../utils/bookingRulesAdmin';

export type BookingRulesViewStatus =
  | 'loading'
  | 'disabled_preview'
  | 'ready'
  | 'saving'
  | 'unauthorized'
  | 'version_conflict'
  | 'unavailable';

export interface BookingRulesManagerProps {
  onBackToList?: () => void;
  language?: AdminLanguage;
  onLanguageChange?: (lang: AdminLanguage) => void;
  onDirtyChange?: (isDirty: boolean) => void;
  apiEndpoint?: string;
  getAccessToken?: () => Promise<string | null>;
  fetchFn?: typeof fetch;
  persistentEnabledOverride?: boolean;
  supabaseConfiguredOverride?: boolean;
  panamaTodayOverride?: string;
  initialStateOverride?: {
    status?: BookingRulesViewStatus;
    config?: BookingRulesConfiguration | null;
    errorBanner?: BilingualText | null;
    conflictDetail?: { expectedVersion: number; currentVersion?: number } | null;
    savedBanner?: { versionNumber: number } | null;
  };
}

export const BookingRulesManager: React.FC<BookingRulesManagerProps> = ({
  onBackToList,
  language = 'en',
  onLanguageChange,
  onDirtyChange,
  apiEndpoint = '/api/admin/booking-rules',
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
      : isPersistentBookingRulesEnabled();

  const supabaseReady =
    supabaseConfiguredOverride !== undefined
      ? supabaseConfiguredOverride
      : isSupabaseConfigured;

  const [status, setStatus] = useState<BookingRulesViewStatus>(
    initialStateOverride?.status ?? (persistentEnabled ? 'loading' : 'disabled_preview')
  );

  const [publishedConfig, setPublishedConfig] = useState<BookingRulesConfiguration | null>(
    initialStateOverride?.config !== undefined
      ? initialStateOverride.config
      : !persistentEnabled
      ? DEFAULT_BOOKING_RULES_CONFIG
      : null
  );

  const [draft, setDraft] = useState<BookingRulesAdminDraft | null>(() => {
    try {
      if (typeof window !== 'undefined') {
        const savedDraft = localStorage.getItem('guna_yala_booking_rules_admin_draft');
        if (savedDraft) {
          const parsed = JSON.parse(savedDraft);
          if (parsed && typeof parsed === 'object') {
            return parsed;
          }
        }
      }
    } catch (e) {}
    const base = initialStateOverride?.config || (!persistentEnabled ? DEFAULT_BOOKING_RULES_CONFIG : null);
    return base ? createBookingRulesDraft(base) : null;
  });

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && draft) {
        localStorage.setItem('guna_yala_booking_rules_admin_draft', JSON.stringify(draft));
      }
    } catch (e) {}
  }, [draft]);

  const [auditLogs, setAuditLogs] = useState<BookingRulesAuditEntry[]>([]);
  const [publishedSettingRows, setPublishedSettingRows] = useState<
    Array<{ id: string; scope: string; packageId?: string | null }>
  >([]);
  const [activeTab, setActiveTab] = useState<'rules' | 'blackouts' | 'limits' | 'preview' | 'audit'>(() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = sessionStorage.getItem('guna_yala_booking_rules_active_tab');
        if (saved && ['rules', 'blackouts', 'limits', 'preview', 'audit'].includes(saved)) {
          return saved as any;
        }
      }
    } catch (e) {}
    return 'rules';
  });

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('guna_yala_booking_rules_active_tab', activeTab);
      }
    } catch (e) {}
  }, [activeTab]);

  // Feedback States
  const [errorBanner, setErrorBanner] = useState<BilingualText | null>(
    initialStateOverride?.errorBanner ?? null
  );
  const [conflictDetail, setConflictDetail] = useState<{
    expectedVersion: number;
    currentVersion?: number;
  } | null>(initialStateOverride?.conflictDetail ?? null);
  const [savedBanner, setSavedBanner] = useState<{ versionNumber: number } | null>(
    initialStateOverride?.savedBanner ?? null
  );
  const [validationErrors, setValidationErrors] = useState<BilingualText[]>([]);

  // Discard Unsaved Changes, Delete Item, Clear Collections & Mismatch Modal States
  const [pendingDiscardAction, setPendingDiscardAction] = useState<'discard' | 'back' | null>(null);
  const [pendingDeleteItem, setPendingDeleteItem] = useState<{
    kind: 'blackout' | 'limit';
    id: string;
    label: string;
  } | null>(null);
  const [pendingConfirmClear, setPendingConfirmClear] = useState<{
    clearBlackouts: boolean;
    clearDateLimits: boolean;
  } | null>(null);
  const [backendDisabledMismatch, setBackendDisabledMismatch] = useState<boolean>(false);
  const [overlapWarnings, setOverlapWarnings] = useState<any[]>([]);

  // Blackout Editor Modal State
  const [isBlackoutModalOpen, setIsBlackoutModalOpen] = useState(false);
  const [editingBlackoutId, setEditingBlackoutId] = useState<string | null>(null);
  const [blackoutFormError, setBlackoutFormError] = useState<BilingualText | null>(null);
  const [blackoutForm, setBlackoutForm] = useState<{
    scope: BookingRuleScope;
    packageId: string;
    startDate: string;
    endDate: string;
    adminReason: string;
    reasonEn: string;
    reasonEs: string;
    isActive: boolean;
  }>({
    scope: 'day-tour',
    packageId: '',
    startDate: '',
    endDate: '',
    adminReason: '',
    reasonEn: '',
    reasonEs: '',
    isActive: true,
  });

  // Date Passenger Limit Modal State
  const [isLimitModalOpen, setIsLimitModalOpen] = useState(false);
  const [editingLimitId, setEditingLimitId] = useState<string | null>(null);
  const [limitFormError, setLimitFormError] = useState<BilingualText | null>(null);
  const [limitForm, setLimitForm] = useState<{
    scope: BookingRuleScope;
    packageId: string;
    targetDate: string;
    maxPassengersPerBooking: number;
    adminNote: string;
    isActive: boolean;
  }>({
    scope: 'day-tour',
    packageId: '',
    targetDate: '',
    maxPassengersPerBooking: 5,
    adminNote: '',
    isActive: true,
  });

  // Interactive Sandbox Preview State
  const [previewPackageId, setPreviewPackageId] = useState<string>(() => {
    try {
      if (typeof window !== 'undefined') {
        return sessionStorage.getItem('guna_yala_booking_rules_preview_package_id') || 'day-tour-panama-city';
      }
    } catch (e) {}
    return 'day-tour-panama-city';
  });

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('guna_yala_booking_rules_preview_package_id', previewPackageId);
      }
    } catch (e) {}
  }, [previewPackageId]);

  const [previewTravelDate, setPreviewTravelDate] = useState<string>(() => {
    try {
      if (typeof window !== 'undefined') {
        return sessionStorage.getItem('guna_yala_booking_rules_preview_travel_date') || '2026-12-15';
      }
    } catch (e) {}
    return '2026-12-15';
  });

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('guna_yala_booking_rules_preview_travel_date', previewTravelDate);
      }
    } catch (e) {}
  }, [previewTravelDate]);

  const [previewAdults, setPreviewAdults] = useState<number>(() => {
    try {
      if (typeof window !== 'undefined') {
        const val = sessionStorage.getItem('guna_yala_booking_rules_preview_adults');
        if (val !== null) {
          const n = parseInt(val, 10);
          if (!isNaN(n) && n > 0) return n;
        }
      }
    } catch (e) {}
    return 2;
  });

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('guna_yala_booking_rules_preview_adults', String(previewAdults));
      }
    } catch (e) {}
  }, [previewAdults]);

  const [previewChildren, setPreviewChildren] = useState<number>(() => {
    try {
      if (typeof window !== 'undefined') {
        const val = sessionStorage.getItem('guna_yala_booking_rules_preview_children');
        if (val !== null) {
          const n = parseInt(val, 10);
          if (!isNaN(n) && n >= 0) return n;
        }
      }
    } catch (e) {}
    return 0;
  });

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('guna_yala_booking_rules_preview_children', String(previewChildren));
      }
    } catch (e) {}
  }, [previewChildren]);

  const isDirty = useMemo(
    () => (persistentEnabled ? hasUnsavedBookingRulesChanges(publishedConfig, draft) : false),
    [persistentEnabled, publishedConfig, draft]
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
    if (!persistentEnabled) {
      setStatus('disabled_preview');
      setPublishedConfig(DEFAULT_BOOKING_RULES_CONFIG);
      setDraft(createBookingRulesDraft(DEFAULT_BOOKING_RULES_CONFIG));
      return;
    }

    setStatus('loading');
    setErrorBanner(null);

    try {
      const token = await resolveBearerToken();
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const f = fetchFn || fetch;
      const res = await f(apiEndpoint, { method: 'GET', headers });

      if (res.status === 401 || res.status === 403) {
        setStatus('unauthorized');
        setErrorBanner({
          en: 'Administrator authorization required to access booking rules configuration.',
          es: 'Se requiere autorización de administrador para acceder a la configuración de reservas.',
        });
        return;
      }

      if (!res.ok) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }

      const data = await res.json();
      const loadedCfg = data.config || data;
      setPublishedConfig(loadedCfg);
      setDraft((prevDraft) => {
        if (!prevDraft || !hasUnsavedBookingRulesChanges(loadedCfg, prevDraft)) {
          return createBookingRulesDraft(loadedCfg);
        }
        return prevDraft;
      });
      if (Array.isArray(data.settings)) {
        setPublishedSettingRows(data.settings);
      }
      if (Array.isArray(data.auditLogs)) {
        setAuditLogs(data.auditLogs);
      }

      const backendDisabled =
        data?.backendPersistentEnabled === false || data?.persistentEnabled === false;
      if (persistentEnabled && backendDisabled) {
        setBackendDisabledMismatch(true);
        setErrorBanner({
          en: 'Feature flag mismatch detected: Frontend persistent booking rules are enabled, but the backend persistent flag (ENABLE_PERSISTENT_BOOKING_RULES) is disabled. Editing and publishing are locked.',
          es: 'Desajuste de configuración detectado: las reglas persistentes están activas en el cliente, pero deshabilitadas en el servidor (ENABLE_PERSISTENT_BOOKING_RULES). La edición está bloqueada.',
        });
        setStatus('unavailable');
        return;
      }

      setBackendDisabledMismatch(false);
      setStatus('ready');
    } catch (err: any) {
      console.error('Error loading booking rules configuration:', err);
      setStatus('unavailable');
      setErrorBanner({
        en: err?.message || 'Failed to load booking rules configuration from server.',
        es: err?.message || 'No se pudo cargar la configuración de reglas de reserva desde el servidor.',
      });
    }
  }, [persistentEnabled, apiEndpoint, fetchFn, resolveBearerToken]);

  useEffect(() => {
    if (!initialStateOverride?.status) {
      loadConfiguration();
    }
  }, [loadConfiguration, initialStateOverride]);

  const isEditingLocked = !persistentEnabled || backendDisabledMismatch;

  const handleSaveConfiguration = async (clearConfirmOpts?: {
    confirmClearBlackouts?: boolean;
    confirmClearDateLimits?: boolean;
  }) => {
    if (isEditingLocked || !draft) return;

    const errors = validateBookingRulesDraft(draft);
    if (errors.length > 0) {
      setValidationErrors(errors);
      setErrorBanner({
        en: 'Please fix validation errors before saving.',
        es: 'Por favor corrija los errores de validación antes de guardar.',
      });
      return;
    }

    const willClearBlackouts =
      (publishedConfig?.blackoutPeriods?.length || 0) > 0 &&
      (draft.blackoutPeriods?.length || 0) === 0 &&
      !clearConfirmOpts?.confirmClearBlackouts;
    const willClearDateLimits =
      (publishedConfig?.datePassengerLimits?.length || 0) > 0 &&
      (draft.datePassengerLimits?.length || 0) === 0 &&
      !clearConfirmOpts?.confirmClearDateLimits;

    if (willClearBlackouts || willClearDateLimits) {
      setPendingConfirmClear({
        clearBlackouts: willClearBlackouts,
        clearDateLimits: willClearDateLimits,
      });
      return;
    }

    setValidationErrors([]);
    setStatus('saving');
    setErrorBanner(null);

    try {
      const token = await resolveBearerToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const expectedVersionNumber = publishedConfig?.versionNumber ?? 1;

      const draftBlackoutIds = new Set((draft.blackoutPeriods || []).map((b) => b.id));
      const deletedBlackoutIds = (publishedConfig?.blackoutPeriods || [])
        .filter((b) => b.id && !draftBlackoutIds.has(b.id))
        .map((b) => b.id);

      const draftDateLimitIds = new Set((draft.datePassengerLimits || []).map((d) => d.id));
      const deletedDateLimitIds = (publishedConfig?.datePassengerLimits || [])
        .filter((d) => d.id && !draftDateLimitIds.has(d.id))
        .map((d) => d.id);

      const draftOverrideKeys = new Set(
        Object.entries(draft.packageOverrides || {}).map(
          ([k, v]) => `${v.category}::${v.packageId || k}`
        )
      );
      const deletedSettingIds = publishedSettingRows
        .filter((s) => s.id && s.packageId && !draftOverrideKeys.has(`${s.scope}::${s.packageId}`))
        .map((s) => s.id);

      const f = fetchFn || fetch;
      const res = await f(apiEndpoint, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          action: 'atomic_update',
          expectedVersionNumber,
          config: draft,
          ...(deletedSettingIds.length > 0 ? { deletedSettingIds } : {}),
          ...(deletedBlackoutIds.length > 0 ? { deletedBlackoutIds } : {}),
          ...(deletedDateLimitIds.length > 0 ? { deletedDateLimitIds } : {}),
          ...(clearConfirmOpts?.confirmClearBlackouts ? { confirmClearBlackouts: true } : {}),
          ...(clearConfirmOpts?.confirmClearDateLimits ? { confirmClearDateLimits: true } : {}),
        }),
      });

      if (res.status === 409) {
        const body = await res.json();
        setStatus('version_conflict');
        setConflictDetail({
          expectedVersion: expectedVersionNumber,
          currentVersion: body.currentVersionNumber,
        });
        setErrorBanner({
          en: 'Configuration version conflict: Another administrator has updated booking rules. Please reload the latest version.',
          es: 'Conflicto de versión: Otro administrador ha actualizado las reglas de reserva. Por favor recargue la última versión.',
        });
        return;
      }

      if (res.status === 401 || res.status === 403) {
        setStatus('unauthorized');
        setErrorBanner({
          en: 'Unauthorized action. Administrator credentials required.',
          es: 'Acción no autorizada. Se requieren credenciales de administrador.',
        });
        return;
      }

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        if (errBody?.backendPersistenceDisabled) {
          setBackendDisabledMismatch(true);
          setStatus('unavailable');
          setErrorBanner({
            en:
              errBody.error ||
              'Persistent booking rules backend is disabled (ENABLE_PERSISTENT_BOOKING_RULES=false). Publishing is locked.',
            es: 'El backend de reglas persistentes está desactivado (ENABLE_PERSISTENT_BOOKING_RULES=false). La publicación está bloqueada.',
          });
          return;
        }
        if (errBody?.requiresClearConfirmation) {
          setPendingConfirmClear({
            clearBlackouts: errBody.clearTarget === 'blackouts' || (draft.blackoutPeriods?.length || 0) === 0,
            clearDateLimits: errBody.clearTarget === 'dateLimits' || (draft.datePassengerLimits?.length || 0) === 0,
          });
          setStatus('ready');
          return;
        }
        throw new Error(errBody.error || `Server error ${res.status}`);
      }

      const result = await res.json();
      const updatedCfg = result.config || draft;
      setPublishedConfig(updatedCfg);
      setDraft(createBookingRulesDraft(updatedCfg));
      try {
        localStorage.removeItem('guna_yala_booking_rules_admin_draft');
      } catch (e) {}
      if (Array.isArray(result.settings)) {
        setPublishedSettingRows(result.settings);
      }
      if (Array.isArray(result.auditLogs)) {
        setAuditLogs(result.auditLogs);
      }
      if (Array.isArray(result.overlapWarning?.affectedBookings) && result.overlapWarning.affectedBookings.length > 0) {
        setOverlapWarnings([result.overlapWarning]);
      } else if (Array.isArray(result.overlapWarning) && result.overlapWarning.length > 0) {
        setOverlapWarnings(result.overlapWarning);
      } else {
        setOverlapWarnings([]);
      }
      setSavedBanner({ versionNumber: updatedCfg.versionNumber || (expectedVersionNumber + 1) });
      setStatus('ready');
      setTimeout(() => setSavedBanner(null), 4000);
    } catch (err: any) {
      console.error('Error saving booking rules:', err);
      setStatus('ready');
      setErrorBanner({
        en: err?.message || 'Failed to save booking rules configuration.',
        es: err?.message || 'No se pudo guardar la configuración de reglas de reserva.',
      });
    }
  };

  const handleBackNavigation = () => {
    if (isDirty) {
      setPendingDiscardAction('back');
      return;
    }
    onBackToList?.();
  };

  const confirmPendingDiscard = () => {
    const action = pendingDiscardAction;
    setPendingDiscardAction(null);
    if (publishedConfig) {
      setDraft(createBookingRulesDraft(publishedConfig));
    }
    try {
      localStorage.removeItem('guna_yala_booking_rules_admin_draft');
    } catch (e) {}
    setValidationErrors([]);
    setErrorBanner(null);
    if (action === 'back') {
      onBackToList?.();
    }
  };

  const handleOpenNewBlackout = () => {
    setEditingBlackoutId(null);
    setBlackoutFormError(null);
    setBlackoutForm({
      scope: 'day-tour',
      packageId: '',
      startDate: '',
      endDate: '',
      adminReason: '',
      reasonEn: '',
      reasonEs: '',
      isActive: true,
    });
    setIsBlackoutModalOpen(true);
  };

  const handleEditBlackout = (blk: BookingBlackoutPeriod) => {
    setEditingBlackoutId(blk.id);
    setBlackoutFormError(null);
    setBlackoutForm({
      scope: blk.scope,
      packageId: blk.packageId || '',
      startDate: blk.startDate,
      endDate: blk.endDate,
      adminReason: blk.adminReason || '',
      reasonEn: blk.reason?.en || '',
      reasonEs: blk.reason?.es || '',
      isActive: blk.isActive,
    });
    setIsBlackoutModalOpen(true);
  };

  const handleSaveBlackoutModal = () => {
    if (!draft) return;
    if (!blackoutForm.startDate || !blackoutForm.endDate) {
      setBlackoutFormError({
        en: 'Start and end dates are required.',
        es: 'Se requieren fechas de inicio y fin.',
      });
      return;
    }
    if (blackoutForm.startDate > blackoutForm.endDate) {
      setBlackoutFormError({
        en: 'Start date cannot be after end date.',
        es: 'La fecha de inicio no puede ser posterior a la fecha de fin.',
      });
      return;
    }

    setBlackoutFormError(null);
    const newBlackout: BookingBlackoutPeriod = {
      id: ensureValidUUID(editingBlackoutId),
      scope: blackoutForm.scope,
      packageId: blackoutForm.packageId ? blackoutForm.packageId : null,
      startDate: blackoutForm.startDate,
      endDate: blackoutForm.endDate,
      adminReason: blackoutForm.adminReason ? blackoutForm.adminReason.trim() : null,
      reason:
        blackoutForm.reasonEn || blackoutForm.reasonEs
          ? { en: blackoutForm.reasonEn.trim(), es: blackoutForm.reasonEs.trim() }
          : undefined,
      isActive: blackoutForm.isActive,
    };

    const updatedBlackouts = editingBlackoutId
      ? draft.blackoutPeriods.map((b) => (b.id === editingBlackoutId ? newBlackout : b))
      : [newBlackout, ...draft.blackoutPeriods];

    setDraft({
      ...draft,
      blackoutPeriods: updatedBlackouts,
    });
    setIsBlackoutModalOpen(false);
  };

  const handleDeleteBlackout = (blk: BookingBlackoutPeriod) => {
    if (!draft || isEditingLocked) return;
    const rangeLabel = blk.startDate === blk.endDate ? blk.startDate : `${blk.startDate} → ${blk.endDate}`;
    setPendingDeleteItem({
      kind: 'blackout',
      id: blk.id,
      label: rangeLabel,
    });
  };

  const handleOpenNewLimit = () => {
    setEditingLimitId(null);
    setLimitFormError(null);
    setLimitForm({
      scope: 'day-tour',
      packageId: '',
      targetDate: '',
      maxPassengersPerBooking: 4,
      adminNote: '',
      isActive: true,
    });
    setIsLimitModalOpen(true);
  };

  const handleEditLimit = (lim: DatePassengerLimitRule) => {
    setEditingLimitId(lim.id);
    setLimitFormError(null);
    setLimitForm({
      scope: lim.scope,
      packageId: lim.packageId || '',
      targetDate: lim.targetDate,
      maxPassengersPerBooking: lim.maxPassengersPerBooking,
      adminNote: lim.adminNote || '',
      isActive: lim.isActive,
    });
    setIsLimitModalOpen(true);
  };

  const handleSaveLimitModal = () => {
    if (!draft) return;
    if (!limitForm.targetDate) {
      setLimitFormError({
        en: 'Target date is required.',
        es: 'Se requiere una fecha específica.',
      });
      return;
    }

    const parsedMax = Number(limitForm.maxPassengersPerBooking);
    if (!Number.isInteger(parsedMax) || parsedMax < 1 || parsedMax > 50) {
      setLimitFormError({
        en: 'Max passengers per booking must be between 1 and 50.',
        es: 'El máximo de pasajeros por reserva debe estar entre 1 y 50.',
      });
      return;
    }

    setLimitFormError(null);
    const newLimit: DatePassengerLimitRule = {
      id: ensureValidUUID(editingLimitId),
      scope: limitForm.scope,
      packageId: limitForm.packageId ? limitForm.packageId : null,
      targetDate: limitForm.targetDate,
      maxPassengersPerBooking: parsedMax,
      adminNote: limitForm.adminNote ? limitForm.adminNote.trim() : null,
      isActive: limitForm.isActive,
    };

    const updatedLimits = editingLimitId
      ? (draft.datePassengerLimits || []).map((l) => (l.id === editingLimitId ? newLimit : l))
      : [newLimit, ...(draft.datePassengerLimits || [])];

    setDraft({
      ...draft,
      datePassengerLimits: updatedLimits,
    });
    setIsLimitModalOpen(false);
  };

  const handleDeleteLimit = (lim: DatePassengerLimitRule) => {
    if (!draft || isEditingLocked) return;
    setPendingDeleteItem({
      kind: 'limit',
      id: lim.id,
      label: `${lim.targetDate} (${lim.maxPassengersPerBooking} max)`,
    });
  };

  const confirmDeletePendingItem = () => {
    if (!draft || !pendingDeleteItem) return;
    if (pendingDeleteItem.kind === 'blackout') {
      setDraft({
        ...draft,
        blackoutPeriods: draft.blackoutPeriods.filter((b) => b.id !== pendingDeleteItem.id),
      });
    } else {
      setDraft({
        ...draft,
        datePassengerLimits: (draft.datePassengerLimits || []).filter((l) => l.id !== pendingDeleteItem.id),
      });
    }
    setPendingDeleteItem(null);
  };

  // Interactive Sandbox Preview Evaluation
  const previewEvaluation = useMemo(() => {
    const cfg = draft || publishedConfig || DEFAULT_BOOKING_RULES_CONFIG;
    const now = new Date();
    return validateNewBookingAgainstRules({
      config: cfg,
      bookingType: previewPackageId.startsWith('overnight') || previewPackageId === 'chichime-grande' || previewPackageId === 'aguja-island' || previewPackageId === 'multi-day-exploration' ? 'overnight' : 'day-trip',
      packageId: previewPackageId,
      targetDate: previewTravelDate,
      adults: previewAdults,
      children: previewChildren,
      now,
    });
  }, [draft, publishedConfig, previewPackageId, previewTravelDate, previewAdults, previewChildren]);

  if (status === 'loading') {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-[#0e3b2f]">
        <Loader2 className="w-8 h-8 animate-spin text-[#c9a96e] mb-3" />
        <span className="text-xs font-mono font-medium">
          {tr('Loading booking rules configuration...', 'Cargando configuración de reglas de reserva...')}
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-16">
      {/* Top Header & Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-[#e5dec9]">
        <div>
          <div className="flex items-center gap-3">
            <button
              onClick={handleBackNavigation}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-white hover:bg-[#f7f4ed] text-[#0e3b2f] border border-[#cfc7b2] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{tr('Back to Dashboard', 'Volver al Panel')}</span>
            </button>
            <span className="text-xs bg-[#0e3b2f] text-[#e8dbbf] px-2.5 py-0.5 rounded font-mono uppercase tracking-wide">
              {tr('Phase 3.2C.3 CMS', 'CMS Fase 3.2C.3')}
            </span>
          </div>
          <h1 className="text-2xl font-serif text-[#1c242c] font-semibold mt-2">
            {tr('Booking Settings & Operational Rules', 'Configuración de Reservas y Reglas Operativas')}
          </h1>
          <p className="text-xs text-[#52606d] mt-1">
            {tr(
              'Manage authoritative booking blackouts, next-day cutoffs, advance notice days, and passenger limits for Guna Yala excursions.',
              'Administre bloqueos autorizados, horarios límite para el día siguiente, días de anticipación y límites de pasajeros para excursiones a Guna Yala.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {/* Language Toggle */}
          <button
            onClick={() => {
              const next = lang === 'en' ? 'es' : 'en';
              setLang(next);
              onLanguageChange?.(next);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white hover:bg-[#f7f4ed] text-[#0e3b2f] rounded border border-[#cfc7b2] shadow-2xs transition-colors"
          >
            <Globe className="w-3.5 h-3.5 text-[#c9a96e]" />
            <span>{lang === 'en' ? 'Español' : 'English'}</span>
          </button>

          {!isEditingLocked && draft && isDirty && (
            <button
              type="button"
              onClick={() => setPendingDiscardAction('discard')}
              disabled={status === 'saving'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium bg-white hover:bg-[#f7f4ed] text-[#1c242c] rounded border border-[#cfc7b2] transition-colors"
            >
              <span>{tr('Discard Changes', 'Descartar Cambios')}</span>
            </button>
          )}

          {!isEditingLocked && draft && (
            <button
              onClick={() => void handleSaveConfiguration()}
              disabled={status === 'saving' || !isDirty}
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded shadow-sm transition-colors ${
                isDirty
                  ? 'bg-[#0e3b2f] hover:bg-[#155243] text-white cursor-pointer'
                  : 'bg-slate-200 text-slate-500 cursor-not-allowed'
              }`}
            >
              {status === 'saving' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                  <span>{tr('Saving Changes...', 'Guardando cambios...')}</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 text-[#c9a96e]" />
                  <span>{tr('Publish Booking Rules', 'Publicar Reglas de Reserva')}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Disabled / Read-Only Notice Banner when persistent rules are disabled */}
      {!persistentEnabled && (
        <div className="p-4 bg-amber-50 border-l-4 border-amber-600 rounded-lg shadow-xs flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs text-amber-900 leading-relaxed">
            <strong className="font-semibold block text-amber-950 text-sm">
              {tr(
                'Persistent Booking Rules Database Not Yet Provisioned (ENABLE_PERSISTENT_BOOKING_RULES=false)',
                'Base de datos de reglas persistentes aún no habilitada (ENABLE_PERSISTENT_BOOKING_RULES=false)'
              )}
            </strong>
            <p>
              {tr(
                'You are viewing an honest read-only preview of default booking rules. Optional operational restrictions (cutoffs, advance notice days, custom passenger limits, and blackouts) remain inactive until Petra provisions the database and enables persistent rules.',
                'Está viendo una vista previa de lectura y solo lectura de las reglas predeterminadas. Las restricciones operativas opcionales (horarios límite, anticipación, límites de pasajeros y bloqueos) permanecen inactivas hasta que Petra habilite la base de datos.'
              )}
            </p>
          </div>
        </div>
      )}

      {/* Success / Conflict / Overlap / Error Banners */}
      {savedBanner && (
        <div className="p-4 bg-emerald-50 border-l-4 border-emerald-600 rounded-lg text-xs text-emerald-900 flex items-center gap-2 shadow-sm">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            {tr(
              `Booking rules successfully published (Version number #${savedBanner.versionNumber}).`,
              `Reglas de reserva publicadas exitosamente (Versión #${savedBanner.versionNumber}).`
            )}
          </span>
        </div>
      )}

      {overlapWarnings.length > 0 && (
        <div role="status" className="p-4 bg-amber-50 border-l-4 border-amber-600 rounded-lg text-xs text-amber-950 space-y-2 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <strong className="font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {tr(
                  'Existing Reservations Detected in Newly Added/Updated Blackouts (Existing Bookings Preserved)',
                  'Reservas Existentes Detectadas en Bloqueos Nuevos/Actualizados (Reservas Preservadas)'
                )}
              </span>
            </strong>
            <button
              type="button"
              onClick={() => setOverlapWarnings([])}
              className="text-amber-800 hover:text-amber-950 p-1"
              aria-label={tr('Dismiss warning', 'Cerrar aviso')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {overlapWarnings.map((warn, idx) => (
            <div key={idx} className="space-y-1 pl-6">
              <div className="font-mono text-[11px]">
                {warn.startDate} → {warn.endDate} ({warn.scope}
                {warn.packageId ? ` / ${warn.packageId}` : ''}): {warn.affectedCount}{' '}
                {tr('affected booking(s)', 'reserva(s) afectada(s)')}
              </div>
              {Array.isArray(warn.affectedBookings) && warn.affectedBookings.length > 0 && (
                <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                  {warn.affectedBookings.slice(0, 10).map((b: any, bIdx: number) => {
                    const conf = b.matchConfidence || b.match_confidence || 'scope_wide';
                    const confLabel =
                      conf === 'exact_package_id'
                        ? tr('Exact package ID', 'ID de paquete exacto')
                        : conf === 'title_heuristic'
                        ? tr('Title match', 'Coincidencia por título')
                        : tr('All packages', 'Todos los paquetes');
                    return (
                      <li key={bIdx}>
                        <span className="font-mono font-semibold">{b.booking_reference}</span> ({b.target_date}) —{' '}
                        {b.experience_title} [{confLabel}]
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}

      {errorBanner && (
        <div className="p-4 bg-red-50 border-l-4 border-red-600 rounded-lg text-xs text-red-900 flex items-start gap-3 shadow-sm">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <strong className="font-semibold block">
              {tr('Configuration Notice:', 'Aviso de configuración:')}
            </strong>
            <span>{errorBanner[lang]}</span>
          </div>
        </div>
      )}

      {/* Navigation Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#e5dec9] pb-3">
        <button
          onClick={() => setActiveTab('rules')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors ${
            activeTab === 'rules'
              ? 'bg-[#0e3b2f] text-white shadow-xs'
              : 'bg-white hover:bg-[#f7f4ed] text-[#0e3b2f] border border-[#cfc7b2]'
          }`}
        >
          <Clock className="w-3.5 h-3.5 text-[#c9a96e]" />
          <span>{tr('Cutoffs & Notice', 'Horarios y Anticipación')}</span>
        </button>

        <button
          onClick={() => setActiveTab('blackouts')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors ${
            activeTab === 'blackouts'
              ? 'bg-[#0e3b2f] text-white shadow-xs'
              : 'bg-white hover:bg-[#f7f4ed] text-[#0e3b2f] border border-[#cfc7b2]'
          }`}
        >
          <Ban className="w-3.5 h-3.5 text-[#c9a96e]" />
          <span>{tr('Blackout Dates', 'Fechas Bloqueadas')} ({draft?.blackoutPeriods?.length || 0})</span>
        </button>

        <button
          onClick={() => setActiveTab('limits')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors ${
            activeTab === 'limits'
              ? 'bg-[#0e3b2f] text-white shadow-xs'
              : 'bg-white hover:bg-[#f7f4ed] text-[#0e3b2f] border border-[#cfc7b2]'
          }`}
        >
          <Users className="w-3.5 h-3.5 text-[#c9a96e]" />
          <span>{tr('Passenger Limits', 'Límites de Pasajeros')} ({draft?.datePassengerLimits?.length || 0})</span>
        </button>

        <button
          onClick={() => setActiveTab('preview')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors ${
            activeTab === 'preview'
              ? 'bg-[#0e3b2f] text-white shadow-xs'
              : 'bg-white hover:bg-[#f7f4ed] text-[#0e3b2f] border border-[#cfc7b2]'
          }`}
        >
          <Calculator className="w-3.5 h-3.5 text-[#c9a96e]" />
          <span>{tr('Rule Sandbox Preview', 'Vista Previa Interactiva')}</span>
        </button>

        <button
          onClick={() => setActiveTab('audit')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors ${
            activeTab === 'audit'
              ? 'bg-[#0e3b2f] text-white shadow-xs'
              : 'bg-white hover:bg-[#f7f4ed] text-[#0e3b2f] border border-[#cfc7b2]'
          }`}
        >
          <History className="w-3.5 h-3.5 text-[#c9a96e]" />
          <span>{tr('Activity History', 'Historial de Actividad')} ({auditLogs.length})</span>
        </button>
      </div>

      {/* TAB 1: CUTOFFS & ADVANCE NOTICE & MAX PASSENGERS */}
      {activeTab === 'rules' && draft && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Day Tour Next-Day Cutoff Card */}
          <div className="bg-white rounded-xl p-6 border border-[#e5dec9] shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#f0eae0]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#0e3b2f]/10 flex items-center justify-center text-[#0e3b2f]">
                  <Clock className="w-4 h-4 text-[#0e3b2f]" />
                </div>
                <div>
                  <h3 className="font-serif font-semibold text-sm text-[#0e3b2f]">
                    {tr('Day Tour Next-Day Cutoff Time', 'Horario Límite de Tour de 1 Día')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">America/Panama Timezone</span>
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft.dayTour.cutoffEnabled && draft.dayTour.dailyCutoffTimePanama)}
                  disabled={!persistentEnabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDraft({
                      ...draft,
                      dayTour: {
                        ...draft.dayTour,
                        cutoffEnabled: checked,
                        dailyCutoffTimePanama: checked ? draft.dayTour.dailyCutoffTimePanama || '17:00' : null,
                      },
                    });
                  }}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[#0e3b2f]"></div>
              </label>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {tr(
                'When enabled, customers cannot book next-day Day Tours online at or after the configured Panama local cutoff time (suggested: 17:00 / 5:00 PM).',
                'Cuando está activo, los clientes no pueden reservar tours de 1 día para el día siguiente a partir de la hora límite configurada en hora de Panamá (sugerido: 17:00 / 5:00 PM).'
              )}
            </p>

            <div className="space-y-2 pt-2">
              <label className="block text-xs font-semibold text-[#0e3b2f]">
                {tr('Daily Cutoff Time (HH:mm 24h)', 'Hora Límite Diaria (HH:mm 24h)')}
              </label>
              <input
                type="text"
                value={draft.dayTour.dailyCutoffTimePanama || '17:00'}
                disabled={!persistentEnabled || !draft.dayTour.cutoffEnabled}
                onChange={(e) => {
                  setDraft({
                    ...draft,
                    dayTour: {
                      ...draft.dayTour,
                      dailyCutoffTimePanama: e.target.value,
                    },
                  });
                }}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0e3b2f] outline-hidden disabled:opacity-50"
                placeholder="17:00"
              />
              <span className="text-[11px] text-slate-500">
                {tr(
                  'Suggested inactive default: 17:00 (5:00 PM Panama time).',
                  'Valor sugerido inactivo predeterminado: 17:00 (5:00 PM hora de Panamá).'
                )}
              </span>
            </div>
          </div>

          {/* Overnight Minimum Advance Notice Card */}
          <div className="bg-white rounded-xl p-6 border border-[#e5dec9] shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#f0eae0]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#0e3b2f]/10 flex items-center justify-center text-[#0e3b2f]">
                  <Calendar className="w-4 h-4 text-[#0e3b2f]" />
                </div>
                <div>
                  <h3 className="font-serif font-semibold text-sm text-[#0e3b2f]">
                    {tr('Overnight Minimum Advance Notice', 'Anticipación Mínima para Estadías Nocturnas')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">Local Calendar Days</span>
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft.overnight.minAdvanceNoticeEnabled && (draft.overnight.minAdvanceNoticeDays || 0) > 0)}
                  disabled={!persistentEnabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDraft({
                      ...draft,
                      overnight: {
                        ...draft.overnight,
                        minAdvanceNoticeEnabled: checked,
                        minAdvanceNoticeDays: checked ? draft.overnight.minAdvanceNoticeDays || 1 : 0,
                      },
                    });
                  }}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[#0e3b2f]"></div>
              </label>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {tr(
                'Requires a minimum number of Panama calendar days between booking date and arrival date for overnight stays (suggested: 1 day). Flexible-date inquiries remain supported.',
                'Requiere un número mínimo de días de calendario en Panamá entre la fecha de reserva y la fecha de llegada para estadías nocturnas (sugerido: 1 día).'
              )}
            </p>

            <div className="space-y-2 pt-2">
              <label className="block text-xs font-semibold text-[#0e3b2f]">
                {tr('Required Advance Notice Days', 'Días de Anticipación Requeridos')}
              </label>
              <input
                type="number"
                min={draft.overnight.minAdvanceNoticeEnabled ? '1' : '0'}
                max="365"
                value={draft.overnight.minAdvanceNoticeDays ?? 1}
                disabled={!persistentEnabled || !draft.overnight.minAdvanceNoticeEnabled}
                onChange={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  setDraft({
                    ...draft,
                    overnight: {
                      ...draft.overnight,
                      minAdvanceNoticeDays: draft.overnight.minAdvanceNoticeEnabled
                        ? Math.max(1, Number.isNaN(parsed) ? 1 : parsed)
                        : Number.isNaN(parsed)
                        ? 0
                        : parsed,
                    },
                  });
                }}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0e3b2f] outline-hidden disabled:opacity-50"
              />
            </div>
          </div>

          {/* Maximum Passengers Per Booking Card */}
          <div className="bg-white rounded-xl p-6 border border-[#e5dec9] shadow-sm space-y-4 lg:col-span-2">
            <div className="flex items-center justify-between pb-3 border-b border-[#f0eae0]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#0e3b2f]/10 flex items-center justify-center text-[#0e3b2f]">
                  <Users className="w-4 h-4 text-[#0e3b2f]" />
                </div>
                <div>
                  <h3 className="font-serif font-semibold text-sm text-[#0e3b2f]">
                    {tr('Maximum Passengers Per Individual Reservation', 'Máximo de Pasajeros por Reserva Individual')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">Online Booking Ceiling</span>
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft.dayTour.maxPassengersEnabled && draft.dayTour.maxPassengersPerBooking !== null)}
                  disabled={!persistentEnabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDraft({
                      ...draft,
                      dayTour: {
                        ...draft.dayTour,
                        maxPassengersEnabled: checked,
                        maxPassengersPerBooking: checked ? draft.dayTour.maxPassengersPerBooking || 10 : null,
                      },
                    });
                  }}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[#0e3b2f]"></div>
              </label>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {tr(
                'Configure the maximum number of travelers permitted in a single online booking. For larger groups exceeding this threshold, customers are instructed to contact Petra directly on WhatsApp. This module does not manage aggregate daily vehicle/boat capacity.',
                'Configure el número máximo de viajeros permitidos en una sola reserva en línea. Para grupos más grandes, se indica a los clientes que contacten a Petra por WhatsApp. Este módulo no gestiona capacidad diaria agregada.'
              )}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#0e3b2f]">
                  {tr('Day Tour Max Passengers Per Booking', 'Tour de 1 Día: Máx. Pasajeros por Reserva')}
                </label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  value={draft.dayTour.maxPassengersPerBooking ?? 12}
                  disabled={!persistentEnabled || !draft.dayTour.maxPassengersEnabled}
                  onChange={(e) => {
                    setDraft({
                      ...draft,
                      dayTour: {
                        ...draft.dayTour,
                        maxPassengersPerBooking: parseInt(e.target.value, 10) || null,
                      },
                    });
                  }}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0e3b2f] outline-hidden disabled:opacity-50"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#0e3b2f]">
                  {tr('Overnight Max Passengers Per Booking', 'Estadía Nocturna: Máx. Pasajeros por Reserva')}
                </label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  value={draft.overnight.maxPassengersPerBooking ?? 10}
                  disabled={!persistentEnabled || !draft.overnight.maxPassengersEnabled}
                  onChange={(e) => {
                    setDraft({
                      ...draft,
                      overnight: {
                        ...draft.overnight,
                        maxPassengersPerBooking: parseInt(e.target.value, 10) || null,
                      },
                    });
                  }}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0e3b2f] outline-hidden disabled:opacity-50"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: BLACKOUT DATES */}
      {activeTab === 'blackouts' && draft && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-serif font-semibold text-base text-[#0e3b2f]">
                {tr('Blocked Dates & Blackout Periods', 'Fechas Bloqueadas y Periodos de Mantenimiento')}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {tr(
                  'Block individual dates or inclusive date ranges for specific experiences or all tours.',
                  'Bloquee fechas individuales o rangos de fechas inclusivos para experiencias específicas o todos los tours.'
                )}
              </p>
            </div>

            <button
              onClick={handleOpenNewBlackout}
              disabled={!persistentEnabled}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0e3b2f] hover:bg-[#155243] text-white text-xs font-semibold rounded-lg transition-colors shadow-xs disabled:opacity-50"
            >
              <Plus className="w-4 h-4 text-[#c9a96e]" />
              <span>{tr('Add Blackout Period', 'Agregar Periodo de Bloqueo')}</span>
            </button>
          </div>

          <div className="bg-white rounded-xl border border-[#e5dec9] shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#f7f4ed] border-b border-[#e5dec9] text-[#0e3b2f] font-semibold font-serif">
                    <th className="py-3 px-4">Scope / Package</th>
                    <th className="py-3 px-4">Date Range</th>
                    <th className="py-3 px-4">Public Reason</th>
                    <th className="py-3 px-4">Private Admin Reason</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0eae0]">
                  {(!draft.blackoutPeriods || draft.blackoutPeriods.length === 0) ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-500">
                        {tr('No blackout periods configured.', 'No hay periodos de bloqueo configurados.')}
                      </td>
                    </tr>
                  ) : (
                    draft.blackoutPeriods.map((blk) => (
                      <tr key={blk.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3.5 px-4 font-mono text-[11px]">
                          <span className="font-semibold uppercase bg-slate-100 px-2 py-0.5 rounded text-slate-700">
                            {blk.scope}
                          </span>
                          {blk.packageId && <span className="block text-slate-500 mt-0.5">{blk.packageId}</span>}
                        </td>
                        <td className="py-3.5 px-4 font-medium text-[#1c242c]">
                          {blk.startDate === blk.endDate ? blk.startDate : `${blk.startDate} → ${blk.endDate}`}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600">
                          {blk.reason?.en || blk.reason?.es ? (
                            <span>{blk.reason?.en || blk.reason?.es}</span>
                          ) : (
                            <span className="text-slate-400 italic">Standard unavailable notice</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-amber-800 font-mono text-[11px]">
                          {blk.adminReason ? (
                            <span className="bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                              🔒 {blk.adminReason}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${
                              blk.isActive
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {blk.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right space-x-2">
                          <button
                            onClick={() => handleEditBlackout(blk)}
                            disabled={isEditingLocked}
                            className="p-1.5 text-slate-600 hover:text-[#0e3b2f] hover:bg-slate-100 rounded transition-colors"
                            title="Edit"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDeleteBlackout(blk)}
                            disabled={isEditingLocked}
                            className="p-1.5 text-red-600 hover:text-red-800 hover:bg-red-50 rounded transition-colors"
                            title="Delete"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: DATE-SPECIFIC PASSENGER LIMITS */}
      {activeTab === 'limits' && draft && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-serif font-semibold text-base text-[#0e3b2f]">
                {tr('Date-Specific Passenger Limits', 'Límites de Pasajeros por Fecha Específica')}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {tr(
                  'Set specific max passengers per reservation for special dates (e.g. December 24 max 5).',
                  'Establezca un máximo de pasajeros por reserva para fechas especiales (ej. 24 de diciembre máx 5).'
                )}
              </p>
            </div>

            <button
              onClick={handleOpenNewLimit}
              disabled={!persistentEnabled}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0e3b2f] hover:bg-[#155243] text-white text-xs font-semibold rounded-lg transition-colors shadow-xs disabled:opacity-50"
            >
              <Plus className="w-4 h-4 text-[#c9a96e]" />
              <span>{tr('Add Date Passenger Limit', 'Agregar Límite por Fecha')}</span>
            </button>
          </div>

          <div className="bg-white rounded-xl border border-[#e5dec9] shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#f7f4ed] border-b border-[#e5dec9] text-[#0e3b2f] font-semibold font-serif">
                    <th className="py-3 px-4">Target Date</th>
                    <th className="py-3 px-4">Scope / Package</th>
                    <th className="py-3 px-4">Max Passengers / Booking</th>
                    <th className="py-3 px-4">Private Admin Note</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0eae0]">
                  {(!draft.datePassengerLimits || draft.datePassengerLimits.length === 0) ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-500">
                        {tr('No date-specific passenger limits configured.', 'No hay límites de pasajeros configurados por fecha.')}
                      </td>
                    </tr>
                  ) : (
                    draft.datePassengerLimits.map((lim) => (
                      <tr key={lim.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3.5 px-4 font-mono font-bold text-[#0e3b2f]">
                          {lim.targetDate}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px]">
                          <span className="uppercase bg-slate-100 px-2 py-0.5 rounded text-slate-700">
                            {lim.scope}
                          </span>
                          {lim.packageId && <span className="block text-slate-500 mt-0.5">{lim.packageId}</span>}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-[#1c242c]">
                          {lim.maxPassengersPerBooking} guests max
                        </td>
                        <td className="py-3.5 px-4 text-amber-800 font-mono text-[11px]">
                          {lim.adminNote ? (
                            <span className="bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                              🔒 {lim.adminNote}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${
                              lim.isActive
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {lim.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right space-x-2">
                          <button
                            onClick={() => handleEditLimit(lim)}
                            disabled={isEditingLocked}
                            className="p-1.5 text-slate-600 hover:text-[#0e3b2f] hover:bg-slate-100 rounded transition-colors"
                            title="Edit"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDeleteLimit(lim)}
                            disabled={isEditingLocked}
                            className="p-1.5 text-red-600 hover:text-red-800 hover:bg-red-50 rounded transition-colors"
                            title="Delete"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: RULE SANDBOX PREVIEW */}
      {activeTab === 'preview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white rounded-xl p-6 border border-[#e5dec9] shadow-sm space-y-4 lg:col-span-1">
            <h3 className="font-serif font-semibold text-sm text-[#0e3b2f]">
              {tr('Sandbox Simulator Controls', 'Controles del Simulador')}
            </h3>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {tr('Package / Experience', 'Paquete / Experiencia')}
                </label>
                <select
                  value={previewPackageId}
                  onChange={(e) => setPreviewPackageId(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg text-xs"
                >
                  <optgroup label="Day Tours">
                    <option value="day-tour-panama-city">Day Tour from Panama City</option>
                    <option value="day-tour-port">Carti Port Day Tour</option>
                  </optgroup>
                  <optgroup label="Overnight Stays">
                    <option value="chichime-grande">Chichime Island Overnight</option>
                    <option value="aguja-island">Aguja Island Stay</option>
                    <option value="multi-day-exploration">Multi-Day Expedition</option>
                  </optgroup>
                  <optgroup label="Excluded (Never Restricted)">
                    <option value="sailing-adventure">Sailing Adventure</option>
                    <option value="private-charter">Private Custom Charter</option>
                  </optgroup>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {tr('Travel Date (YYYY-MM-DD)', 'Fecha de Viaje (AAAA-MM-DD)')}
                </label>
                <input
                  type="date"
                  value={previewTravelDate}
                  onChange={(e) => setPreviewTravelDate(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Adults</label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={previewAdults}
                    onChange={(e) => setPreviewAdults(parseInt(e.target.value, 10) || 1)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Children</label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    value={previewChildren}
                    onChange={(e) => setPreviewChildren(parseInt(e.target.value, 10) || 0)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl p-6 border border-[#e5dec9] shadow-sm space-y-4 lg:col-span-2">
            <h3 className="font-serif font-semibold text-sm text-[#0e3b2f]">
              {tr('Evaluation Result under Draft Rules', 'Resultado de Evaluación')}
            </h3>

            <div
              className={`p-5 rounded-xl border ${
                previewEvaluation.valid
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-red-50 border-red-300 text-red-900'
              } space-y-3`}
            >
              <div className="flex items-center gap-2 font-semibold">
                {previewEvaluation.valid ? (
                  <>
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>{tr('Eligible under current online booking rules.', 'Elegible bajo las reglas vigentes.')}</span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
                    <span>{tr('Restricted / Blocked by rules.', 'Restringido / Bloqueado por reglas.')}</span>
                  </>
                )}
              </div>

              <p className="text-xs leading-relaxed font-sans">
                {previewEvaluation.valid
                  ? tr(
                      'This booking configuration satisfies all active blackout dates, cutoff times, advance notice requirements, and passenger limits.',
                      'Esta configuración cumple con todas las fechas bloqueadas, horarios límite, anticipación y límites de pasajeros.'
                    )
                  : previewEvaluation.error?.[lang] || previewEvaluation.error?.en}
              </p>

              <div className="pt-3 border-t border-black/10 text-[11px] font-mono space-y-1">
                <div>Resolved Scope: <strong className="uppercase">{previewEvaluation.resolvedScope}</strong></div>
                <div>Resolved Package: <strong>{previewEvaluation.resolvedPackageId || 'None'}</strong></div>
                {previewEvaluation.appliedMaxPassengers && (
                  <div>Applied Max Passengers: <strong>{previewEvaluation.appliedMaxPassengers}</strong></div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: ACTIVITY HISTORY */}
      {activeTab === 'audit' && (
        <div className="bg-white rounded-xl border border-[#e5dec9] shadow-sm overflow-hidden">
          <div className="p-4 bg-[#f7f4ed] border-b border-[#e5dec9] font-serif font-semibold text-xs text-[#0e3b2f]">
            {tr('Recent Administrative Activity Logs', 'Registros de Actividad Administrativa')}
          </div>
          <div className="divide-y divide-[#f0eae0]">
            {auditLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {tr('No recorded audit logs yet in this session.', 'No hay registros de auditoría en esta sesión.')}
              </div>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="p-4 text-xs space-y-1 hover:bg-slate-50 transition-colors">
                  <div className="flex items-center justify-between text-slate-500 font-mono text-[11px]">
                    <span>{new Date(log.performed_at).toLocaleString()}</span>
                    <span className="bg-slate-100 px-2 py-0.5 rounded text-slate-700 font-semibold">{log.action_type}</span>
                  </div>
                  <div className="text-[#0e3b2f] font-medium">
                    Admin: <span className="font-mono text-slate-700">{log.admin_email}</span> (Version #{log.version_number})
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* BLACKOUT MODAL */}
      {isBlackoutModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 border border-[#e5dec9] shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#f0eae0]">
              <h3 className="font-serif font-semibold text-base text-[#0e3b2f]">
                {editingBlackoutId ? tr('Edit Blackout Period', 'Editar Periodo de Bloqueo') : tr('New Blackout Period', 'Nuevo Periodo de Bloqueo')}
              </h3>
              <button onClick={() => setIsBlackoutModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            {blackoutFormError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-300 rounded-lg text-xs text-red-900">
                {blackoutFormError[lang]}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Scope</label>
                  <select
                    value={blackoutForm.scope}
                    onChange={(e) => setBlackoutForm({ ...blackoutForm, scope: e.target.value as any })}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs"
                  >
                    <option value="all">All Packages</option>
                    <option value="day-tour">Day Tours Only</option>
                    <option value="overnight">Overnight Stays Only</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Start Date</label>
                  <input
                    type="date"
                    value={blackoutForm.startDate}
                    onChange={(e) => setBlackoutForm({ ...blackoutForm, startDate: e.target.value })}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">End Date</label>
                  <input
                    type="date"
                    value={blackoutForm.endDate}
                    onChange={(e) => setBlackoutForm({ ...blackoutForm, endDate: e.target.value })}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={blackoutForm.isActive ? 'true' : 'false'}
                    onChange={(e) => setBlackoutForm({ ...blackoutForm, isActive: e.target.value === 'true' })}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs"
                  >
                    <option value="true">Active</option>
                    <option value="false">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-amber-900 mb-1">
                  🔒 Private Admin Reason (Never exposed publicly)
                </label>
                <input
                  type="text"
                  value={blackoutForm.adminReason}
                  onChange={(e) => setBlackoutForm({ ...blackoutForm, adminReason: e.target.value })}
                  placeholder="e.g. Captain maintenance & boat inspection"
                  className="w-full p-2 bg-amber-50/50 border border-amber-300 rounded-lg text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Public Reason (EN)</label>
                  <input
                    type="text"
                    value={blackoutForm.reasonEn}
                    onChange={(e) => setBlackoutForm({ ...blackoutForm, reasonEn: e.target.value })}
                    placeholder="Port Maintenance Day"
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Public Reason (ES)</label>
                  <input
                    type="text"
                    value={blackoutForm.reasonEs}
                    onChange={(e) => setBlackoutForm({ ...blackoutForm, reasonEs: e.target.value })}
                    placeholder="Mantenimiento Portuario"
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#f0eae0]">
              <button
                onClick={() => setIsBlackoutModalOpen(false)}
                className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveBlackoutModal}
                className="px-4 py-2 text-xs font-semibold bg-[#0e3b2f] hover:bg-[#155243] text-white rounded-lg"
              >
                Save Blackout
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DATE PASSENGER LIMIT MODAL */}
      {isLimitModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 border border-[#e5dec9] shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#f0eae0]">
              <h3 className="font-serif font-semibold text-base text-[#0e3b2f]">
                {editingLimitId ? tr('Edit Date Passenger Limit', 'Editar Límite por Fecha') : tr('New Date Passenger Limit', 'Nuevo Límite por Fecha')}
              </h3>
              <button onClick={() => setIsLimitModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            {limitFormError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-300 rounded-lg text-xs text-red-900">
                {limitFormError[lang]}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Target Date</label>
                  <input
                    type="date"
                    value={limitForm.targetDate}
                    onChange={(e) => setLimitForm({ ...limitForm, targetDate: e.target.value })}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Max Passengers</label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={limitForm.maxPassengersPerBooking}
                    onChange={(e) => setLimitForm({ ...limitForm, maxPassengersPerBooking: parseInt(e.target.value, 10) || 1 })}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-amber-900 mb-1">
                  🔒 Private Internal Note
                </label>
                <input
                  type="text"
                  value={limitForm.adminNote}
                  onChange={(e) => setLimitForm({ ...limitForm, adminNote: e.target.value })}
                  placeholder="e.g. Christmas Eve peak transfer constraint"
                  className="w-full p-2 bg-amber-50/50 border border-amber-300 rounded-lg text-xs"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={limitForm.isActive ? 'true' : 'false'}
                  onChange={(e) => setLimitForm({ ...limitForm, isActive: e.target.value === 'true' })}
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs"
                >
                  <option value="true">Active</option>
                  <option value="false">Inactive</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#f0eae0]">
              <button
                onClick={() => setIsLimitModalOpen(false)}
                className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveLimitModal}
                className="px-4 py-2 text-xs font-semibold bg-[#0e3b2f] hover:bg-[#155243] text-white rounded-lg"
              >
                Save Limit
              </button>
            </div>
          </div>
        </div>
      )}
      {/* DELETE ITEM CONFIRMATION MODAL */}
      {pendingDeleteItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl max-w-md w-full p-6 border border-[#e5dec9] shadow-2xl space-y-4">
            <h3 className="font-serif font-semibold text-base text-[#0e3b2f]">
              {pendingDeleteItem.kind === 'blackout'
                ? tr('Delete Blackout Period?', '¿Eliminar Periodo de Bloqueo?')
                : tr('Delete Date Passenger Limit?', '¿Eliminar Límite de Pasajeros?')}
            </h3>
            <p className="text-xs text-slate-600">
              {tr('Selected entry:', 'Elemento seleccionado:')}{' '}
              <strong className="font-mono">{pendingDeleteItem.label}</strong>
            </p>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#f0eae0]">
              <button
                type="button"
                onClick={() => setPendingDeleteItem(null)}
                className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
              >
                {tr('Cancel', 'Cancelar')}
              </button>
              <button
                type="button"
                onClick={confirmDeletePendingItem}
                className="px-4 py-2 text-xs font-semibold bg-red-700 hover:bg-red-800 text-white rounded-lg"
              >
                {tr('Delete', 'Eliminar')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM CLEAR COLLECTIONS MODAL */}
      {pendingConfirmClear && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl max-w-md w-full p-6 border border-[#e5dec9] shadow-2xl space-y-4">
            <h3 className="font-serif font-semibold text-base text-[#0e3b2f]">
              {tr('Confirm Clearing All Entries?', '¿Confirmar Eliminación Total?')}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {tr(
                'You are removing all configured items from a previously populated list. Confirm to publish this change.',
                'Está eliminando todos los elementos configurados de una lista que contenía registros. Confirme para publicar este cambio.'
              )}
            </p>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#f0eae0]">
              <button
                type="button"
                onClick={() => setPendingConfirmClear(null)}
                className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
              >
                {tr('Cancel', 'Cancelar')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const confirmFlags = pendingConfirmClear;
                  setPendingConfirmClear(null);
                  void handleSaveConfiguration({
                    confirmClearBlackouts: confirmFlags.clearBlackouts,
                    confirmClearDateLimits: confirmFlags.clearDateLimits,
                  });
                }}
                className="px-4 py-2 text-xs font-semibold bg-red-700 hover:bg-red-800 text-white rounded-lg"
              >
                {tr('Confirm & Publish', 'Confirmar y Publicar')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DISCARD UNSAVED CHANGES MODAL */}
      {pendingDiscardAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl max-w-md w-full p-6 border border-[#e5dec9] shadow-2xl space-y-4">
            <h3 className="font-serif font-semibold text-base text-[#0e3b2f]">
              {tr('Discard Unsaved Booking Rules Changes?', '¿Descartar Cambios Sin Guardar?')}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {tr(
                'You have unpublished changes to booking rules. Discarding will revert to the currently published configuration.',
                'Tiene cambios sin publicar en las reglas de reserva. Descartar revertirá a la configuración publicada actual.'
              )}
            </p>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#f0eae0]">
              <button
                type="button"
                onClick={() => setPendingDiscardAction(null)}
                className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
              >
                {tr('Keep Editing', 'Seguir Editando')}
              </button>
              <button
                type="button"
                onClick={confirmPendingDiscard}
                className="px-4 py-2 text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white rounded-lg"
              >
                {tr('Discard Changes', 'Descartar Cambios')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
