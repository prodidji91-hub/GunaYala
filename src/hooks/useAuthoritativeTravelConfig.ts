import { useState, useEffect, useCallback, useRef } from 'react';
import {
  AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  GlobalSeasonalPricingConfig,
} from '../data/seasonalPricing';
import {
  BookingRulesConfiguration,
  DEFAULT_BOOKING_RULES_CONFIG,
} from '../utils/bookingRules';
import {
  BilingualErrorMessage,
  isFrontendPersistentSeasonalPricingEnabled,
  loadAuthoritativeSeasonalPricingConfig,
  refreshAuthoritativeSeasonalPricingConfig,
} from '../services/seasonalPricingService';
import {
  BilingualBookingRuleMessage,
  isFrontendPersistentBookingRulesEnabled,
  loadAuthoritativeBookingRulesConfig,
  refreshAuthoritativeBookingRulesConfig,
} from '../services/bookingRulesService';

export interface UseAuthoritativeTravelConfigOptions {
  loadPricing?: boolean;
  loadBookingRules?: boolean;
  isOpen?: boolean;
  refreshThrottleMs?: number;
  stateOverride?: Partial<AuthoritativeTravelConfigState>;
}

export interface AuthoritativeTravelConfigState {
  persistentPricingEnabled: boolean;
  persistentBookingRulesEnabled: boolean;
  isLoadingPricing: boolean;
  pricingUnavailable: boolean;
  pricingMismatch: boolean;
  pricingError: BilingualErrorMessage | null;
  pricingConfig: GlobalSeasonalPricingConfig | null;
  isLoadingRules: boolean;
  rulesUnavailable: boolean;
  rulesMismatch: boolean;
  rulesError: BilingualBookingRuleMessage | null;
  bookingRulesConfig: BookingRulesConfiguration | null;
  refreshNow: (opts?: { force?: boolean }) => Promise<{
    pricingConfig: GlobalSeasonalPricingConfig | null;
    pricingOk: boolean;
    pricingError: BilingualErrorMessage | null;
    bookingRulesConfig: BookingRulesConfiguration | null;
    rulesOk: boolean;
    rulesError: BilingualBookingRuleMessage | null;
  }>;
}

const DEFAULT_THROTTLE_MS = 15_000;

export function useAuthoritativeTravelConfig(
  options: UseAuthoritativeTravelConfigOptions = {}
): AuthoritativeTravelConfigState {
  const {
    loadPricing = true,
    loadBookingRules = false,
    isOpen = true,
    refreshThrottleMs = DEFAULT_THROTTLE_MS,
    stateOverride,
  } = options;

  const persistentPricingEnabled =
    stateOverride?.persistentPricingEnabled ?? isFrontendPersistentSeasonalPricingEnabled();
  const persistentBookingRulesEnabled =
    stateOverride?.persistentBookingRulesEnabled ?? isFrontendPersistentBookingRulesEnabled();

  const [isLoadingPricing, setIsLoadingPricing] = useState<boolean>(
    stateOverride?.isLoadingPricing ?? Boolean(loadPricing && persistentPricingEnabled)
  );
  const [pricingUnavailable, setPricingUnavailable] = useState<boolean>(
    stateOverride?.pricingUnavailable ?? false
  );
  const [pricingMismatch, setPricingMismatch] = useState<boolean>(
    stateOverride?.pricingMismatch ?? false
  );
  const [pricingError, setPricingError] = useState<BilingualErrorMessage | null>(
    stateOverride?.pricingError ?? null
  );
  const [pricingConfig, setPricingConfig] = useState<GlobalSeasonalPricingConfig | null>(
    stateOverride?.pricingConfig !== undefined
      ? stateOverride.pricingConfig
      : persistentPricingEnabled
      ? null
      : AUTHORITATIVE_SEASONAL_PRICING_CONFIG
  );

  const [isLoadingRules, setIsLoadingRules] = useState<boolean>(
    stateOverride?.isLoadingRules ?? Boolean(loadBookingRules && persistentBookingRulesEnabled)
  );
  const [rulesUnavailable, setRulesUnavailable] = useState<boolean>(
    stateOverride?.rulesUnavailable ?? false
  );
  const [rulesMismatch, setRulesMismatch] = useState<boolean>(
    stateOverride?.rulesMismatch ?? false
  );
  const [rulesError, setRulesError] = useState<BilingualBookingRuleMessage | null>(
    stateOverride?.rulesError ?? null
  );
  const [bookingRulesConfig, setBookingRulesConfig] = useState<BookingRulesConfiguration | null>(
    stateOverride?.bookingRulesConfig !== undefined
      ? stateOverride.bookingRulesConfig
      : persistentBookingRulesEnabled
      ? null
      : DEFAULT_BOOKING_RULES_CONFIG
  );

  const lastFetchTimeRef = useRef<number>(0);
  const isMountedRef = useRef<boolean>(true);
  const inFlightPromiseRef = useRef<ReturnType<AuthoritativeTravelConfigState['refreshNow']> | null>(
    null
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const refreshNow = useCallback(
    async (opts?: { force?: boolean }) => {
      const force = Boolean(opts?.force);
      const now = Date.now();
      if (!force && inFlightPromiseRef.current) {
        return inFlightPromiseRef.current;
      }

      const task = (async () => {
        let nextPricingCfg: GlobalSeasonalPricingConfig | null = persistentPricingEnabled
          ? null
          : AUTHORITATIVE_SEASONAL_PRICING_CONFIG;
        let nextPricingOk = !persistentPricingEnabled;
        let nextPricingErr: BilingualErrorMessage | null = null;

        let nextRulesCfg: BookingRulesConfiguration | null = persistentBookingRulesEnabled
          ? null
          : DEFAULT_BOOKING_RULES_CONFIG;
        let nextRulesOk = !persistentBookingRulesEnabled;
        let nextRulesErr: BilingualBookingRuleMessage | null = null;

        if (loadPricing && persistentPricingEnabled) {
          if (isMountedRef.current) {
            setIsLoadingPricing(true);
          }
          const res = force
            ? await refreshAuthoritativeSeasonalPricingConfig({ authority: 'frontend' })
            : await loadAuthoritativeSeasonalPricingConfig({ authority: 'frontend' });

          if (res.ok) {
            nextPricingCfg = res.config;
            nextPricingOk = true;
            nextPricingErr = null;
            if (isMountedRef.current) {
              setPricingConfig(res.config);
              setPricingUnavailable(false);
              setPricingMismatch(false);
              setPricingError(null);
              setIsLoadingPricing(false);
            }
          } else {
            nextPricingCfg = null;
            nextPricingOk = false;
            nextPricingErr = res.userMessage;
            if (isMountedRef.current) {
              setPricingConfig(null);
              setPricingUnavailable(true);
              setPricingMismatch(Boolean(res.mismatchDetected));
              setPricingError(res.userMessage);
              setIsLoadingPricing(false);
            }
          }
        } else if (loadPricing && !persistentPricingEnabled && isMountedRef.current) {
          setPricingConfig(AUTHORITATIVE_SEASONAL_PRICING_CONFIG);
          setPricingUnavailable(false);
          setPricingMismatch(false);
          setPricingError(null);
          setIsLoadingPricing(false);
        }

        if (loadBookingRules && persistentBookingRulesEnabled) {
          if (isMountedRef.current) {
            setIsLoadingRules(true);
          }
          const res = force
            ? await refreshAuthoritativeBookingRulesConfig({ authority: 'frontend' })
            : await loadAuthoritativeBookingRulesConfig({ authority: 'frontend' });

          if (res.ok) {
            nextRulesCfg = res.config;
            nextRulesOk = true;
            nextRulesErr = null;
            if (isMountedRef.current) {
              setBookingRulesConfig(res.config);
              setRulesUnavailable(false);
              setRulesMismatch(false);
              setRulesError(null);
              setIsLoadingRules(false);
            }
          } else {
            nextRulesCfg = null;
            nextRulesOk = false;
            nextRulesErr = res.userMessage;
            if (isMountedRef.current) {
              setBookingRulesConfig(null);
              setRulesUnavailable(true);
              setRulesMismatch(Boolean(res.mismatchDetected));
              setRulesError(res.userMessage);
              setIsLoadingRules(false);
            }
          }
        } else if (loadBookingRules && !persistentBookingRulesEnabled && isMountedRef.current) {
          setBookingRulesConfig(DEFAULT_BOOKING_RULES_CONFIG);
          setRulesUnavailable(false);
          setRulesMismatch(false);
          setRulesError(null);
          setIsLoadingRules(false);
        }

        lastFetchTimeRef.current = now;
        return {
          pricingConfig: nextPricingCfg,
          pricingOk: nextPricingOk,
          pricingError: nextPricingErr,
          bookingRulesConfig: nextRulesCfg,
          rulesOk: nextRulesOk,
          rulesError: nextRulesErr,
        };
      })();

      inFlightPromiseRef.current = task;
      try {
        return await task;
      } finally {
        if (inFlightPromiseRef.current === task) {
          inFlightPromiseRef.current = null;
        }
      }
    },
    [loadPricing, loadBookingRules, persistentPricingEnabled, persistentBookingRulesEnabled]
  );

  // Initial load on mount / when modal/panel becomes open
  useEffect(() => {
    if (!isOpen || stateOverride) return;
    if (!persistentPricingEnabled && !persistentBookingRulesEnabled) return;
    void refreshNow({ force: true });
  }, [isOpen, stateOverride, persistentPricingEnabled, persistentBookingRulesEnabled, refreshNow]);

  // Throttled focus & visibilitychange refresh (>= 15s)
  useEffect(() => {
    if (!isOpen || stateOverride || typeof window === 'undefined') return;
    if (!persistentPricingEnabled && !persistentBookingRulesEnabled) return;

    const handleThrottledRefresh = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const elapsed = Date.now() - lastFetchTimeRef.current;
      if (elapsed >= refreshThrottleMs) {
        void refreshNow({ force: true });
      }
    };

    window.addEventListener('focus', handleThrottledRefresh);
    document.addEventListener('visibilitychange', handleThrottledRefresh);
    return () => {
      window.removeEventListener('focus', handleThrottledRefresh);
      document.removeEventListener('visibilitychange', handleThrottledRefresh);
    };
  }, [
    isOpen,
    persistentPricingEnabled,
    persistentBookingRulesEnabled,
    refreshThrottleMs,
    refreshNow,
  ]);

  return {
    persistentPricingEnabled,
    persistentBookingRulesEnabled,
    isLoadingPricing,
    pricingUnavailable,
    pricingMismatch,
    pricingError,
    pricingConfig,
    isLoadingRules,
    rulesUnavailable,
    rulesMismatch,
    rulesError,
    bookingRulesConfig,
    refreshNow,
  };
}
