import React, { useState, useRef, useMemo } from 'react';
import { Language } from '../../types';
import { VisualAsset } from '../../pictures';
import { DAY_TOUR_PACKAGES_CLIENT, DayTourPackageInfo } from '../../data/dayTourPackages';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import {
  DayTourPackageId,
  calculateDayTripPriceBreakdown,
  getPanamaTomorrowDateISO,
  getDayTripPickupDefault,
  validateDayTripStep4,
  validateDayTripCheckoutStep,
  computeDayTripDraftFingerprint,
  buildDayTripCheckoutPayload,
} from '../../utils/dayTripBooking';
import { BookingCalendar } from './BookingCalendar';
import {
  BookingRulesConfiguration,
  DEFAULT_BOOKING_RULES_CONFIG,
  evaluateDateSelectability,
  evaluatePartySize,
} from '../../utils/bookingRules';
import { validateNewBookingAgainstRules } from '../../services/bookingRulesService';
import {
  AUTHORITATIVE_SEASONAL_PRICING_CONFIG,
  GlobalSeasonalPricingConfig,
} from '../../data/seasonalPricing';
import { getAuthoritativeDayTourStartingRates } from '../../services/seasonalPricingService';
import {
  AuthoritativeTravelConfigState,
  useAuthoritativeTravelConfig,
} from '../../hooks/useAuthoritativeTravelConfig';
import {
  Calendar,
  Users,
  MapPin,
  Clock,
  ArrowRight,
  ArrowLeft,
  Check,
  ShieldCheck,
  Sparkles,
  Lock,
  Mail,
  Phone,
  FileText,
  AlertCircle,
  CreditCard,
  Loader2,
} from 'lucide-react';

interface DayTripBookingFlowProps {
  currentLang: Language;
  onBackToSelector: () => void;
  initialPackageId?: DayTourPackageId;
  travelConfigOverride?: Partial<AuthoritativeTravelConfigState>;
}

export const DayTripBookingFlow: React.FC<DayTripBookingFlowProps> = ({
  currentLang,
  onBackToSelector,
  initialPackageId = 'day-tour-panama-city',
  travelConfigOverride,
}) => {
  const isEs = currentLang === 'es';

  const SESSION_STORAGE_KEY = 'gy_day_trip_draft_v1';

  const readSessionDraft = (): {
    selectedPackageId?: DayTourPackageId;
    selectedDate?: string;
    adults?: number;
    children?: number;
  } => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };

  const sessionDraft = useMemo(() => readSessionDraft(), []);

  // Selected Day Tour Package State (explicit initialPackageId always wins over cached session draft)
  const resolvedInitialPackageId: DayTourPackageId =
    initialPackageId && DAY_TOUR_PACKAGES_CLIENT[initialPackageId]
      ? initialPackageId
      : sessionDraft.selectedPackageId && DAY_TOUR_PACKAGES_CLIENT[sessionDraft.selectedPackageId]
      ? sessionDraft.selectedPackageId
      : 'day-tour-panama-city';

  const [selectedPackageId, setSelectedPackageId] = useState<DayTourPackageId>(resolvedInitialPackageId);

  const currentPkg: DayTourPackageInfo =
    DAY_TOUR_PACKAGES_CLIENT[selectedPackageId] || DAY_TOUR_PACKAGES_CLIENT['day-tour-panama-city'];

  // Progressive Steps: 1: Experience | 2: Date | 3: Travelers | 4: Trip Info | 5: Review | 6: Secure Checkout
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);

  // Authoritative seasonal pricing & booking rules (synchronized on mount, focus, Step 4->5, and pre-submit)
  const travelConfig = useAuthoritativeTravelConfig({
    loadPricing: true,
    loadBookingRules: true,
    stateOverride: travelConfigOverride,
  });

  const persistentPricingEnabled = travelConfig.persistentPricingEnabled;
  const isLoadingPricingConfig = travelConfig.isLoadingPricing;
  const isPricingUnavailable =
    persistentPricingEnabled &&
    (travelConfig.pricingUnavailable || travelConfig.pricingMismatch || !travelConfig.pricingConfig);
  const pricingUnavailableError = isPricingUnavailable
    ? travelConfig.pricingError?.[currentLang] ||
      (isEs
        ? 'Las tarifas de temporada publicadas no pudieron verificarse en este momento. El pago en línea está pausado.'
        : 'Published seasonal rates are temporarily unavailable for verification. Online checkout is paused.')
    : null;
  const activePricingConfig: GlobalSeasonalPricingConfig =
    travelConfig.pricingConfig || AUTHORITATIVE_SEASONAL_PRICING_CONFIG;

  const persistentBookingRulesEnabled = travelConfig.persistentBookingRulesEnabled;
  const isLoadingBookingRules = travelConfig.isLoadingRules;
  const isBookingRulesUnavailable =
    persistentBookingRulesEnabled &&
    (travelConfig.rulesUnavailable ||
      travelConfig.rulesMismatch ||
      !travelConfig.bookingRulesConfig);
  const bookingRulesUnavailableError = isBookingRulesUnavailable
    ? travelConfig.rulesError?.[currentLang] ||
      (isEs
        ? 'Las reglas de disponibilidad vigentes no pudieron verificarse en este momento.'
        : 'Published booking rules are temporarily unavailable for verification.')
    : null;
  const activeBookingRulesConfig: BookingRulesConfiguration =
    travelConfig.bookingRulesConfig || DEFAULT_BOOKING_RULES_CONFIG;

  const [partySizeError, setPartySizeError] = useState<string | null>(null);
  const [isRefreshingForReview, setIsRefreshingForReview] = useState<boolean>(false);
  const [step4RefreshError, setStep4RefreshError] = useState<string | null>(null);
  const [priceChangeNotice, setPriceChangeNotice] = useState<string | null>(null);

  // Panama-timezone calendar dates (never shifted by UTC evening rollover)
  const defaultDateStr = useMemo(() => getPanamaTomorrowDateISO(), []);
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    if (sessionDraft.selectedDate && sessionDraft.selectedDate >= defaultDateStr) {
      return sessionDraft.selectedDate;
    }
    return defaultDateStr;
  });

  // Travelers State (non-sensitive counts preserved during active session; 50 = backend safety bound)
  const [adults, setAdults] = useState<number>(() =>
    typeof sessionDraft.adults === 'number' && sessionDraft.adults >= 1 && sessionDraft.adults <= 50
      ? sessionDraft.adults
      : 2
  );
  const [children, setChildren] = useState<number>(() =>
    typeof sessionDraft.children === 'number' && sessionDraft.children >= 0 && sessionDraft.children <= 50
      ? sessionDraft.children
      : 0
  );

  // Customer & Pickup Details State
  const [fullName, setFullName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [pickupLocation, setPickupLocation] = useState<string>(
    getDayTripPickupDefault(resolvedInitialPackageId)
  );

  React.useEffect(() => {
    if (initialPackageId && DAY_TOUR_PACKAGES_CLIENT[initialPackageId]) {
      setSelectedPackageId(initialPackageId);
      setPickupLocation(getDayTripPickupDefault(initialPackageId));
    }
  }, [initialPackageId]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          selectedPackageId,
          selectedDate,
          adults,
          children,
        })
      );
    } catch {
      // ignore storage failures in private browsing
    }
  }, [selectedPackageId, selectedDate, adults, children]);

  const [specialNotes, setSpecialNotes] = useState<string>('');
  const [formErrors, setFormErrors] = useState<{ [key: string]: string }>({});
  const [packageSelectionError, setPackageSelectionError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);

  const handleSelectPackage = (pkgId: DayTourPackageId) => {
    setSelectedPackageId(pkgId);
    setPackageSelectionError(null);
    setPriceChangeNotice(null);
    if (pkgId === 'day-tour-port') {
      setPickupLocation('Cartí Port (Puerto Cartí)');
    } else if (pickupLocation === 'Cartí Port (Puerto Cartí)') {
      setPickupLocation('');
    }
  };

  const handleContinueToDate = () => {
    if (persistentPricingEnabled && (isLoadingPricingConfig || isPricingUnavailable)) {
      setPackageSelectionError(
        pricingUnavailableError ||
          (isEs
            ? 'Cargando tarifas vigentes. Por favor espere un momento.'
            : 'Loading published seasonal rates. Please wait a moment.')
      );
      return;
    }
    if (!selectedPackageId || !DAY_TOUR_PACKAGES_CLIENT[selectedPackageId]) {
      setPackageSelectionError(
        isEs
          ? 'Por favor seleccione una de las opciones de pasadía para continuar.'
          : 'Please select one of the day tour packages to continue.'
      );
      return;
    }
    setPackageSelectionError(null);
    setCurrentStep(2);
  };

  const handleContinueToTravelers = () => {
    if (persistentPricingEnabled && (isPricingUnavailable || isLoadingPricingConfig)) {
      setDateError(
        pricingUnavailableError ||
          (isEs
            ? 'Verificando tarifas publicadas. Por favor espere un momento e intente de nuevo.'
            : 'Verifying published seasonal rates. Please wait a moment and try again.')
      );
      return;
    }
    if (persistentBookingRulesEnabled && (bookingRulesUnavailableError || isLoadingBookingRules)) {
      setDateError(
        bookingRulesUnavailableError ||
          (isEs
            ? 'Verificando disponibilidad vigente. Por favor espere un momento e intente de nuevo.'
            : 'Verifying published booking rules. Please wait a moment and try again.')
      );
      return;
    }
    if (!selectedDate || selectedDate < defaultDateStr) {
      setDateError(
        isEs
          ? 'Por favor seleccione una fecha válida para su viaje antes de continuar.'
          : 'Please select a valid travel date before continuing.'
      );
      return;
    }
    const evalResult = evaluateDateSelectability(
      selectedDate,
      'day-tour',
      activeBookingRulesConfig,
      new Date(),
      selectedPackageId
    );
    if (!evalResult.isSelectable) {
      setDateError(
        evalResult.reasonText
          ? evalResult.reasonText[currentLang]
          : isEs
          ? 'La fecha seleccionada no está disponible.'
          : 'The selected date is not available.'
      );
      return;
    }
    setDateError(null);
    setPartySizeError(null);
    setCurrentStep(3);
  };

  // Checkout & Submission State
  const [termsAccepted, setTermsAccepted] = useState<boolean>(true);
  const [beforeYouTravelAccepted, setBeforeYouTravelAccepted] = useState<boolean>(true);
  const [isProcessingCheckout, setIsProcessingCheckout] = useState<boolean>(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const submittingRef = useRef<boolean>(false);
  const idempotencyByFingerprintRef = useRef<Record<string, string>>({});
  const bookingRefByFingerprintRef = useRef<Record<string, string>>({});

  const getOrCreateAttemptKeys = (fingerprint: string) => {
    if (!idempotencyByFingerprintRef.current[fingerprint]) {
      idempotencyByFingerprintRef.current[fingerprint] =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `daytour_${Date.now()}_${Math.random().toString(36).substring(2, 10)}`;
    }
    if (!bookingRefByFingerprintRef.current[fingerprint]) {
      bookingRefByFingerprintRef.current[fingerprint] = `GNY-${Math.floor(
        100000 + Math.random() * 900000
      )}`;
    }
    return {
      idempotencyKey: idempotencyByFingerprintRef.current[fingerprint],
      bookingReference: bookingRefByFingerprintRef.current[fingerprint],
    };
  };

  // Calculate exact integer-cent seasonal pricing based on travel date (subtotal + applicable ITBMS)
  const priceBreakdown = calculateDayTripPriceBreakdown(
    selectedPackageId,
    adults,
    children,
    selectedDate,
    activePricingConfig
  );
  const pricePerPerson = priceBreakdown.pricePerPerson;
  const subtotal = priceBreakdown.subtotal;
  const taxAmount = priceBreakdown.taxAmount;
  const taxPercent = priceBreakdown.taxPercent;
  const onlineTotal = priceBreakdown.onlineTotal;
  const isHighSeason = Boolean(priceBreakdown.isHighSeason);
  const seasonLabel = isHighSeason
    ? `${isEs ? 'Temporada Alta' : 'High Season'}${
        priceBreakdown.seasonName ? ` — ${priceBreakdown.seasonName[currentLang]}` : ''
      }`
    : isEs
    ? 'Temporada Normal'
    : 'Normal Season';

  const validateStep4 = () => {
    const result = validateDayTripStep4({
      selectedPackageId,
      fullName,
      email,
      phone,
      pickupLocation,
      customerLanguage: currentLang,
    });
    setFormErrors(result.fieldErrors);
    return result.valid;
  };

  const handleProceedToReview = async () => {
    if (!validateStep4()) return;
    setStep4RefreshError(null);
    setPriceChangeNotice(null);

    const prevTotalCents = priceBreakdown.onlineTotalInCents;
    const prevRateCents = priceBreakdown.priceInCents;
    const prevSeason = priceBreakdown.seasonType;

    if (persistentPricingEnabled || persistentBookingRulesEnabled) {
      setIsRefreshingForReview(true);
      const fresh = await travelConfig.refreshNow({ force: true });
      setIsRefreshingForReview(false);

      if (persistentPricingEnabled && (!fresh.pricingOk || !fresh.pricingConfig)) {
        setStep4RefreshError(
          fresh.pricingError?.[currentLang] ||
            (isEs
              ? 'No se pudieron verificar las tarifas vigentes en este momento. Intente nuevamente.'
              : 'Unable to verify current seasonal rates right now. Please try again.')
        );
        return;
      }

      if (persistentBookingRulesEnabled && (!fresh.rulesOk || !fresh.bookingRulesConfig)) {
        setStep4RefreshError(
          fresh.rulesError?.[currentLang] ||
            (isEs
              ? 'No se pudieron verificar las reglas de disponibilidad vigentes. Intente nuevamente.'
              : 'Unable to verify current booking availability rules right now. Please try again.')
        );
        return;
      }

      const freshRules = fresh.bookingRulesConfig || DEFAULT_BOOKING_RULES_CONFIG;
      const ruleEval = validateNewBookingAgainstRules({
        config: freshRules,
        bookingType: 'day-trip',
        packageId: selectedPackageId,
        targetDate: selectedDate,
        adults,
        children,
      });
      if (!ruleEval.valid) {
        setStep4RefreshError(
          ruleEval.error?.[currentLang] ||
            (isEs
              ? 'La fecha o cantidad de pasajeros ya no cumple con las reglas de disponibilidad vigentes.'
              : 'Your selected travel date or party size no longer meets current booking availability rules.')
        );
        return;
      }

      const freshPricing = fresh.pricingConfig || AUTHORITATIVE_SEASONAL_PRICING_CONFIG;
      const freshBreakdown = calculateDayTripPriceBreakdown(
        selectedPackageId,
        adults,
        children,
        selectedDate,
        freshPricing
      );

      if (
        persistentPricingEnabled &&
        (freshBreakdown.onlineTotalInCents !== prevTotalCents ||
          freshBreakdown.priceInCents !== prevRateCents ||
          freshBreakdown.seasonType !== prevSeason)
      ) {
        setPriceChangeNotice(
          isEs
            ? `Aviso de tarifa actualizada: la tarifa vigente para ${selectedDate} cambió de $${(
                prevTotalCents / 100
              ).toFixed(2)} a $${freshBreakdown.onlineTotal.toFixed(
                2
              )} USD ($${freshBreakdown.pricePerPerson.toFixed(
                2
              )} USD/persona). Por favor revise el desglose actualizado antes de continuar.`
            : `Updated rate notice: published pricing for ${selectedDate} changed from $${(
                prevTotalCents / 100
              ).toFixed(2)} to $${freshBreakdown.onlineTotal.toFixed(
                2
              )} USD ($${freshBreakdown.pricePerPerson.toFixed(
                2
              )} USD/person). Please review the updated breakdown before continuing.`
        );
      }
    }

    setCurrentStep(5);
  };

  const handleBookAndPayNow = async () => {
    if (submittingRef.current || isProcessingCheckout) return;

    if (persistentPricingEnabled && (pricingUnavailableError || isLoadingPricingConfig)) {
      setCheckoutError(
        pricingUnavailableError ||
          (isEs
            ? 'Verificando tarifas publicadas. Por favor espere un momento e intente de nuevo.'
            : 'Verifying published seasonal rates. Please wait a moment and try again.')
      );
      return;
    }

    if (persistentBookingRulesEnabled && (bookingRulesUnavailableError || isLoadingBookingRules)) {
      setCheckoutError(
        bookingRulesUnavailableError ||
          (isEs
            ? 'Verificando reglas de disponibilidad vigentes. Por favor espere un momento e intente de nuevo.'
            : 'Verifying published booking rules. Please wait a moment and try again.')
      );
      return;
    }

    const checkoutCheck = validateDayTripCheckoutStep({
      selectedDate,
      adults,
      children,
      termsAccepted,
      beforeYouTravelAccepted,
      customerLanguage: currentLang,
    });
    if (!checkoutCheck.valid) {
      setCheckoutError(checkoutCheck.error);
      return;
    }

    const step4Check = validateDayTripStep4({
      selectedPackageId,
      fullName,
      email,
      phone,
      pickupLocation,
      customerLanguage: currentLang,
    });
    if (!step4Check.valid) {
      setFormErrors(step4Check.fieldErrors);
      setCurrentStep(4);
      return;
    }

    submittingRef.current = true;
    setIsProcessingCheckout(true);
    setCheckoutError(null);

    try {
      let effectivePricingForSubmit = activePricingConfig;
      let effectiveRulesForSubmit = activeBookingRulesConfig;

      if (persistentPricingEnabled || persistentBookingRulesEnabled) {
        const reviewedTotalCents = priceBreakdown.onlineTotalInCents;
        const reviewedRateCents = priceBreakdown.priceInCents;
        const reviewedSeason = priceBreakdown.seasonType;

        const fresh = await travelConfig.refreshNow({ force: true });

        if (persistentPricingEnabled && (!fresh.pricingOk || !fresh.pricingConfig)) {
          setCheckoutError(
            fresh.pricingError?.[currentLang] ||
              (isEs
                ? 'Las tarifas publicadas no pudieron verificarse. El pago en línea está pausado.'
                : 'Published seasonal rates could not be verified. Online checkout is paused.')
          );
          setIsProcessingCheckout(false);
          return;
        }

        if (persistentBookingRulesEnabled && (!fresh.rulesOk || !fresh.bookingRulesConfig)) {
          setCheckoutError(
            fresh.rulesError?.[currentLang] ||
              (isEs
                ? 'Las reglas de disponibilidad vigentes no pudieron verificarse. El pago en línea está pausado.'
                : 'Published booking rules could not be verified. Online checkout is paused.')
          );
          setIsProcessingCheckout(false);
          return;
        }

        effectivePricingForSubmit = fresh.pricingConfig || AUTHORITATIVE_SEASONAL_PRICING_CONFIG;
        effectiveRulesForSubmit = fresh.bookingRulesConfig || DEFAULT_BOOKING_RULES_CONFIG;

        const freshBreakdown = calculateDayTripPriceBreakdown(
          selectedPackageId,
          adults,
          children,
          selectedDate,
          effectivePricingForSubmit
        );

        if (
          persistentPricingEnabled &&
          (freshBreakdown.onlineTotalInCents !== reviewedTotalCents ||
            freshBreakdown.priceInCents !== reviewedRateCents ||
            freshBreakdown.seasonType !== reviewedSeason)
        ) {
          const msg = isEs
            ? `La tarifa vigente cambió antes de iniciar el pago (de $${(
                reviewedTotalCents / 100
              ).toFixed(2)} a $${freshBreakdown.onlineTotal.toFixed(
                2
              )} USD). Revise el total actualizado arriba y haga clic nuevamente en RESERVAR Y PAGAR para confirmar.`
            : `Published seasonal pricing changed before starting checkout (from $${(
                reviewedTotalCents / 100
              ).toFixed(2)} to $${freshBreakdown.onlineTotal.toFixed(
                2
              )} USD). Please review the updated total above and click BOOK & PAY NOW again to confirm.`;
          setPriceChangeNotice(msg);
          setCheckoutError(msg);
          setIsProcessingCheckout(false);
          return;
        }
      }

      const freshRuleEval = validateNewBookingAgainstRules({
        config: effectiveRulesForSubmit,
        bookingType: 'day-trip',
        packageId: selectedPackageId,
        targetDate: selectedDate,
        adults,
        children,
      });
      if (!freshRuleEval.valid) {
        setCheckoutError(
          freshRuleEval.error?.[currentLang] ||
            (isEs
              ? 'La fecha o cantidad de pasajeros ya no cumple con las reglas de disponibilidad vigentes.'
              : 'The selected travel date or traveler count no longer meets current booking rules.')
        );
        setIsProcessingCheckout(false);
        return;
      }

      const draftInput = {
        selectedPackageId,
        customerName: fullName,
        customerEmail: email,
        customerPhone: phone,
        selectedDate,
        adults,
        children,
        pickupLocation,
        specialNotes,
        customerLanguage: currentLang,
      };
      const fingerprint = computeDayTripDraftFingerprint(draftInput);
      const { idempotencyKey, bookingReference } = getOrCreateAttemptKeys(fingerprint);

      const payload = buildDayTripCheckoutPayload({
        ...draftInput,
        bookingReference,
        idempotencyKey,
        pricingConfig: effectivePricingForSubmit,
      });

      let adminToken = '';
      if (isSupabaseConfigured && supabase) {
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (session?.access_token) {
            adminToken = session.access_token;
          }
        } catch (e) {}
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': idempotencyKey,
      };
      if (adminToken) {
        headers['Authorization'] = `Bearer ${adminToken}`;
      }

      const response = await fetch('/api/payment-checkout', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        throw new Error(
          isEs
            ? 'Entorno de vista previa local: Las funciones de Netlify (/api/payment-checkout) requieren el entorno desplegado en Netlify para procesar pasarelas de pago reales. En vista previa, por favor use el modo sandbox o despliegue a Netlify.'
            : 'Local preview environment: Netlify Functions (/api/payment-checkout) require a deployed Netlify runtime to execute payment checkouts. In preview, please deploy to Netlify or use sandbox testing mode.'
        );
      }

      let data: any = {};
      try {
        const text = await response.text();
        data = text ? JSON.parse(text) : {};
      } catch (parseErr) {
        throw new Error(
          isEs
            ? 'Respuesta inválida de la pasarela de pago (formato JSON no recibido).'
            : 'Invalid JSON response received from payment gateway endpoint.'
        );
      }

      if (response.ok && data.success && data.paymentUrl) {
        // Redirect browser to validated HTTPS PagueloFacil checkout URL
        window.location.href = data.paymentUrl;
        return;
      }

      if (response.status === 503 || data.pricingUnavailable || data.bookingRulesUnavailable) {
        if (persistentPricingEnabled || persistentBookingRulesEnabled) {
          await travelConfig.refreshNow({ force: true });
        }
        const msg =
          data.userMessage?.[currentLang] ||
          data.error ||
          (isEs
            ? 'Las condiciones vigentes no pudieron verificarse temporalmente. El pago en línea está pausado.'
            : 'Published rates or booking rules could not be verified temporarily. Online checkout is paused.');
        setCheckoutError(msg);
        setIsProcessingCheckout(false);
        return;
      }

      if (data.bookingRuleViolation) {
        if (persistentBookingRulesEnabled) {
          await travelConfig.refreshNow({ force: true });
        }
        setCheckoutError(
          data.userMessage?.[currentLang] ||
            data.error ||
            (isEs
              ? 'Su selección no cumple con las reglas de disponibilidad vigentes.'
              : 'Your selection does not meet current booking availability rules.')
        );
        setIsProcessingCheckout(false);
        return;
      }

      if (response.status === 409 || data.priceMismatch) {
        if (persistentPricingEnabled) {
          await travelConfig.refreshNow({ force: true });
        }
        const serverTotal = data.pricingBreakdown?.onlineTotal
          ? `$${Number(data.pricingBreakdown.onlineTotal).toFixed(2)} USD`
          : `$${onlineTotal.toFixed(2)} USD`;
        const serverRate = data.pricingBreakdown?.ratePerPerson
          ? `$${Number(data.pricingBreakdown.ratePerPerson).toFixed(2)}`
          : `$${pricePerPerson.toFixed(2)}`;
        const conflictMsg = isEs
          ? `La tarifa vigente para la fecha seleccionada (${selectedDate}) se actualizó a ${serverRate} USD por persona (Total en línea: ${serverTotal}). Por favor revise el desglose actualizado y haga clic en RESERVAR Y PAGAR nuevamente para confirmar.`
          : `The applicable rate for your selected travel date (${selectedDate}) resolved to ${serverRate} USD per person (Online Total: ${serverTotal}). Please review the updated breakdown and click BOOK & PAY NOW again to confirm.`;
        setPriceChangeNotice(conflictMsg);
        setCheckoutError(conflictMsg);
        setIsProcessingCheckout(false);
        return;
      }

      setCheckoutError(
        data.error ||
          data.message ||
          (isEs
            ? 'El sistema de pago no está disponible temporalmente o la pasarela requiere configuración. Por favor verifique sus datos o intente más tarde.'
            : 'Payment gateway session could not be established. Please verify your connection or try again.')
      );
      setIsProcessingCheckout(false);
    } catch (err: any) {
      console.error('[DayTripBookingFlow] Checkout error:', err);
      setCheckoutError(
        err?.message ||
          (isEs
            ? 'Error de conexión con la pasarela de pago.'
            : 'Network error connecting to secure payment gateway.')
      );
      setIsProcessingCheckout(false);
    } finally {
      submittingRef.current = false;
    }
  };

  const stepTitles = [
    { num: 1, label: isEs ? 'Tour' : 'Tour' },
    { num: 2, label: isEs ? 'Fecha' : 'Date' },
    { num: 3, label: isEs ? 'Viajeros' : 'Travelers' },
    { num: 4, label: isEs ? 'Detalles' : 'Details' },
    { num: 5, label: isEs ? 'Revisión' : 'Review' },
    { num: 6, label: isEs ? 'Pago' : 'Checkout' },
  ];

  return (
    <div className="w-full max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
      {/* Top Navigation & Breadcrumb */}
      <div className="flex items-center justify-between gap-4 mb-6 pb-4 border-b border-[#e5dccb]">
        <button
          type="button"
          onClick={currentStep === 1 ? onBackToSelector : () => setCurrentStep((prev) => (prev > 1 ? ((prev - 1) as any) : 1))}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#06121e] uppercase tracking-[0.14em] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{currentStep === 1 ? (isEs ? 'Volver a Opciones' : 'Back to Options') : (isEs ? 'Paso Anterior' : 'Previous Step')}</span>
        </button>

        <div className="text-right">
          <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#0e7490] font-bold">
            {isEs ? 'Reserva y Pago Directo Instantáneo' : 'Instant Direct Booking & Payment'}
          </div>
          <div className="text-xs text-[#64748b]">
            {isEs ? 'Paso' : 'Step'} {currentStep} {isEs ? 'de' : 'of'} 6
          </div>
        </div>
      </div>

      {/* Progressive Step Indicator (Steps 1-6) */}
      <div className="mb-8">
        <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
          {stepTitles.map((s) => (
            <div key={s.num} className="flex flex-col items-center text-center">
              <div
                className={`w-full h-1.5 rounded-full transition-all duration-300 ${
                  currentStep >= s.num ? 'bg-[#0e7490]' : 'bg-[#e2e8f0]'
                }`}
              />
              <span
                className={`hidden sm:block text-[10px] font-mono tracking-wider uppercase mt-2 ${
                  currentStep === s.num
                    ? 'text-[#0e7490] font-bold'
                    : currentStep > s.num
                    ? 'text-[#06121e]'
                    : 'text-[#94a3b8]'
                }`}
              >
                {s.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* ========================================================
          STEP 1: SELECT DAY TOUR PACKAGE
         ======================================================== */}
      {currentStep === 1 && (
        <div className="space-y-6 animate-fadeIn">
          <div className="text-center max-w-2xl mx-auto mb-6">
            <h3 className="text-2xl sm:text-3xl lg:text-4xl font-display font-light text-[#06121e]">
              {isEs ? 'Seleccione su Excursión de Pasadía' : 'Choose Your Day Tour Package'}
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] font-light mt-2 leading-relaxed">
              {isEs
                ? 'Elija entre el pasadía completo con transporte 4x4 incluido desde Ciudad de Panamá o el pasadía marítimo con salida directa desde Puerto Cartí.'
                : 'Choose between the full day tour with 4x4 transport included from Panama City or the maritime tour departing directly from Cartí Port.'}
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label={isEs ? 'Opciones de Excursión de Pasadía' : 'Day Tour Package Options'}
            className="grid grid-cols-1 lg:grid-cols-2 gap-6"
          >
            {Object.values(DAY_TOUR_PACKAGES_CLIENT).map((pkg) => {
              const isSelected = selectedPackageId === pkg.id;
              const isPanamaCity = pkg.id === 'day-tour-panama-city';

              return (
                <div
                  key={pkg.id}
                  role="radio"
                  aria-checked={isSelected}
                  tabIndex={0}
                  onClick={() => handleSelectPackage(pkg.id as DayTourPackageId)}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault();
                      handleSelectPackage(pkg.id as DayTourPackageId);
                    }
                  }}
                  className={`rounded-3xl border-2 p-6 sm:p-7 flex flex-col justify-between transition-all cursor-pointer select-none text-left focus:outline-none focus:ring-2 focus:ring-[#0e7490] ${
                    isSelected
                      ? 'border-[#0e7490] bg-[#f0f9ff]/40 shadow-md ring-2 ring-[#0e7490]/25'
                      : 'border-[#e2d8c5] bg-white hover:border-[#0e7490]/60 hover:shadow-xs shadow-2xs'
                  }`}
                >
                  <div className="space-y-4">
                    {/* Header pill & Price */}
                    <div className="flex items-start justify-between gap-3">
                      <span className={`px-3 py-1 text-[10px] font-mono uppercase tracking-wider rounded-full font-semibold ${
                        isPanamaCity
                          ? 'bg-[#06121e] text-white'
                          : 'bg-[#173D36] text-[#FAF8F2]'
                      }`}>
                        {pkg.includesTransport
                          ? (isEs ? 'Con Transporte 4x4 Incluido' : 'Includes 4x4 Transport')
                          : (isEs ? 'Desde Puerto Cartí (Conducción Propia)' : 'From Cartí Port (Self-Drive)')}
                      </span>
                      <div className="text-right font-mono">
                        {persistentPricingEnabled && isLoadingPricingConfig ? (
                          <div className="space-y-1">
                            <div className="text-sm font-semibold text-[#0e7490]">
                              {isEs ? 'Cargando tarifa...' : 'Loading rate...'}
                            </div>
                            <div className="text-[11px] text-[#64748b]">
                              {isEs ? 'Verificando tarifa vigente' : 'Verifying published pricing'}
                            </div>
                          </div>
                        ) : persistentPricingEnabled && isPricingUnavailable ? (
                          <div className="space-y-1">
                            <div className="text-sm font-semibold text-amber-700">
                              {isEs ? 'Tarifa no disponible' : 'Rate unavailable'}
                            </div>
                            <div className="text-[11px] text-[#64748b]">
                              {isEs ? 'Verificación temporalmente pausada' : 'Verification temporarily paused'}
                            </div>
                          </div>
                        ) : (() => {
                          const startingRates = getAuthoritativeDayTourStartingRates(
                            activePricingConfig,
                            pkg.id
                          );
                          const displayBase = persistentPricingEnabled
                            ? startingRates.startingBaseRateDollars
                            : pkg.pricePerPerson;
                          const displayTaxPercent = persistentPricingEnabled
                            ? startingRates.taxPercent
                            : pkg.taxPercent;
                          const displayTotalWithTax = persistentPricingEnabled
                            ? startingRates.startingTotalWithTaxDollars
                            : Number((pkg.pricePerPerson * (1 + pkg.taxPercent / 100)).toFixed(2));
                          return (
                            <>
                              {isPanamaCity && (
                                <div className="text-[10px] uppercase tracking-wider text-[#64748b] font-semibold">
                                  {isEs ? 'Desde' : 'From'}
                                </div>
                              )}
                              <div className="text-2xl font-bold text-[#06121e]">
                                ${displayBase.toFixed(2)}
                              </div>
                              <div className="text-[11px] text-[#64748b]">
                                {displayTaxPercent > 0
                                  ? isEs
                                    ? `USD / persona + ${displayTaxPercent}% imp. (ITBMS)`
                                    : `USD / person + ${displayTaxPercent}% tax (ITBMS)`
                                  : isEs
                                  ? 'USD / persona (0% imp.)'
                                  : 'USD / person (0% tax)'}
                              </div>
                              <div className="text-[10px] font-semibold text-[#0e7490] mt-0.5">
                                {displayTaxPercent > 0
                                  ? isEs
                                    ? `Desde $${displayTotalWithTax.toFixed(2)} USD / pers. con imp.`
                                    : `Total: $${displayTotalWithTax.toFixed(2)} USD / pers. with tax`
                                  : isEs
                                  ? `Total: $${displayBase.toFixed(2)} USD / pers.`
                                  : `Total: $${displayBase.toFixed(2)} USD / pers.`}
                              </div>
                              {isPanamaCity && (
                                <div className="text-[10px] text-[#64748b] font-sans italic mt-1 max-w-[200px] ml-auto leading-tight">
                                  {isEs
                                    ? 'Pueden aplicar tarifas de temporada según la fecha de su viaje'
                                    : 'Seasonal rates may apply depending on your travel date'}
                                </div>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    </div>

                    {/* Title & Subtitle */}
                    <div>
                      <h4 className="text-xl font-display font-medium text-[#06121e]">
                        {pkg.title[currentLang]}
                      </h4>
                      <div className="flex items-center gap-1.5 text-xs text-[#0e7490] font-mono mt-1">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>{pkg.duration[currentLang]}</span>
                      </div>
                      <p className="text-xs text-[#475569] font-light leading-relaxed mt-2">
                        {pkg.subtitle[currentLang]}
                      </p>
                    </div>

                    {/* Verified Inclusions */}
                    <div className="pt-2 border-t border-[#f1f5f9] space-y-2">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-[#64748b] block font-semibold">
                        {isEs ? 'Servicios Incluidos:' : 'Included Services:'}
                      </span>
                      <div className="space-y-1.5 text-xs text-[#334155] font-light">
                        {isPanamaCity ? (
                          <>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Transporte compartido de ida y vuelta en 4x4 entre Ciudad de Panamá y el puerto de Guna Yala' : 'Shared round-trip transportation by 4x4 between Panama City and Guna Yala Port'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Recogida en su hotel, Airbnb o residencia dentro de Ciudad de Panamá' : 'Pickup at your hotel, Airbnb or residence within Panama City'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Retorno a su alojamiento en Ciudad de Panamá' : 'Drop-off at your accommodation in Panama City'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Excursión compartida en lancha entre las islas' : 'Shared island-hopping boat tour'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Visita a dos islas' : 'Visit to two islands'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Visita a la Piscina Natural' : 'Visit to the Natural Pool'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Almuerzo típico de la isla' : 'Typical island lunch'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Una bebida: refresco, agua o cerveza durante la comida' : 'One drink: soda, water or beer during the meal'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Equipo de snorkel' : 'Snorkeling equipment'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Impuestos de playa de todas las islas visitadas' : 'Beach taxes for all visited islands'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Guía local guna' : 'Local Guna guide'}</span>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Excursión en lancha compartida saliendo directamente desde Puerto Cartí' : 'Shared motorboat excursion departing directly from Cartí Port'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Visita a 2 islas paradisíacas y banco de arena de la Piscina Natural' : 'Visits to 2 paradise islands & shallow Natural Pool starfish sandbank'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Almuerzo tradicional isleño recién preparado con bebida refrescante' : 'Freshly prepared traditional island lunch with refreshing beverage'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Equipo de snorkel y guía local guna certificado' : 'Snorkeling gear & certified local Guna guide'}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="text-emerald-700 font-bold shrink-0">✓</span>
                              <span>{isEs ? 'Tarifas de entrada a las islas del itinerario incluidas' : 'Island landing fees on itinerary islands included'}</span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Exclusions & Required Documents Box */}
                    <div className="pt-2 border-t border-[#f1f5f9] space-y-1.5 text-[11px] text-[#64748b]">
                      <div className="flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          {isPanamaCity
                            ? (isEs
                                ? 'No incluye tarifa de entrada a Guna Yala (USD 22 visitantes extranjeros de 10+ años / USD 7 ciudadanos y residentes panameños de 10+ años; menores de 10 años gratis; en efectivo en el puesto de control, incluye la tasa portuaria para tours con transporte compartido) ni bebidas o gastos personales adicionales.'
                                : 'Excludes Guna Yala visitor entrance fee (USD 22 foreign visitors age 10+ / USD 7 Panamanian citizens and legal residents age 10+; children under 10 free; payable in cash at checkpoint, inclusive of applicable port fee for shared transportation tours) and additional personal expenses.')
                            : (isEs
                                ? 'No incluye transporte 4x4 terrestre desde Ciudad de Panamá. Llegada a Puerto Cartí antes de las 8:30 AM.'
                                : 'Ground 4x4 transport excluded. Arrival at Cartí Port required by no later than 8:30 AM.')}
                        </span>
                      </div>
                      <div className="flex items-start gap-1.5 text-slate-700 font-medium">
                        <ShieldCheck className="w-3.5 h-3.5 text-[#0e7490] shrink-0 mt-0.5" />
                        <span>
                          {isEs
                            ? 'Obligatorio: Pasaporte físico original (extranjeros) o cédula original (panameños). No se admiten mascotas.'
                            : 'Mandatory: Original physical passport (foreigners) or original cédula (Panamanians). Pets not permitted.'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Selection Indicator Bar (NO "Continue ->" link here) */}
                  <div className={`mt-6 pt-4 border-t flex items-center justify-between transition-colors ${
                    isSelected ? 'border-[#0e7490]/25' : 'border-[#f1f5f9]'
                  }`}>
                    {isSelected ? (
                      <div className="inline-flex items-center gap-2 text-xs font-mono font-bold text-[#0e7490]">
                        <span className="w-5 h-5 rounded-full bg-[#0e7490] text-white flex items-center justify-center text-xs">
                          ✓
                        </span>
                        <span>{isEs ? 'Tour Seleccionado' : 'Tour Selected'}</span>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-2 text-xs font-mono text-[#64748b]">
                        <span className="w-5 h-5 rounded-full border-2 border-[#cbd5e1] flex items-center justify-center text-xs" />
                        <span>{isEs ? 'Haga clic para seleccionar' : 'Click to select this tour'}</span>
                      </div>
                    )}

                    <span className={`text-[11px] font-mono uppercase tracking-wider font-semibold ${
                      isSelected ? 'text-[#0e7490]' : 'text-[#94a3b8]'
                    }`}>
                      {isSelected ? (isEs ? 'Activo' : 'Active') : (isEs ? 'Disponible' : 'Available')}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Optional Add-ons Informational Card */}
          {selectedPackageId === 'day-tour-panama-city' && (
            <div className="p-4 sm:p-5 bg-white border border-[#e2d8c5] rounded-3xl text-xs text-[#334155] space-y-3 shadow-xs">
              <div className="flex items-center gap-2 text-[#173D36] font-semibold">
                <Sparkles className="w-4 h-4 text-[#C5A46B] shrink-0" />
                <span>
                  {isEs ? 'Opciones y Servicios Adicionales (A solicitud previa):' : 'Optional Add-ons & Upgrades (Upon advance request):'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 bg-[#faf8f5] rounded-2xl border border-[#e2d8c5]/70 space-y-1">
                  <div className="font-semibold text-[#173D36]">
                    {isEs ? 'Transporte 4x4 Privado' : 'Private 4x4 Transportation'}
                  </div>
                  <div className="font-mono text-[#0e7490] font-bold">
                    {isEs ? 'Precio a solicitud' : 'Price on request'}
                  </div>
                  <div className="text-[11px] text-[#64748b]">
                    {isEs ? 'Entre Ciudad de Panamá y el puerto' : 'Between Panama City and the port'}
                  </div>
                </div>

                <div className="p-3 bg-[#faf8f5] rounded-2xl border border-[#e2d8c5]/70 space-y-1">
                  <div className="font-semibold text-[#173D36]">
                    {isEs ? 'Almuerzo de Langosta Fresca' : 'Fresh Lobster Lunch'}
                  </div>
                  <div className="font-mono text-[#0e7490] font-bold">
                    {isEs ? 'USD 20 por persona (reserva previa)' : 'USD 20 per person (when ordered in advance)'}
                  </div>
                  <div className="text-[11px] text-[#64748b] leading-snug">
                    {isEs
                      ? 'USD 20 por persona al ordenarse con anticipación con Guna Yala Panama Travel. Sujeto a disponibilidad y temporada de pesca. Los clientes que ordenen langosta directamente en la isla pueden encontrar precios diferentes según el peso y las tarifas locales.'
                      : 'USD 20 per person when ordered in advance through Guna Yala Panama Travel. Subject to availability and fishing season. Customers ordering lobster directly on the island may encounter different prices depending on weight and local pricing.'}
                  </div>
                </div>

                <div className="p-3 bg-[#faf8f5] rounded-2xl border border-[#e2d8c5]/70 space-y-1">
                  <div className="font-semibold text-[#173D36]">
                    {isEs ? 'Recogida Fuera de Ciudad de Panamá' : 'Pickup Outside Panama City'}
                  </div>
                  <div className="font-mono text-[#0e7490] font-bold">
                    USD $20 {isEs ? '/ persona' : '/ person'}
                  </div>
                  <div className="text-[11px] text-[#64748b]">
                    {isEs ? 'Westin, Dreams, Clayton, Paraíso, Summit, Gamboa' : 'Westin, Dreams, Clayton, Paraiso, Summit, Gamboa'}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[#64748b] italic">
                {isEs
                  ? '* Estas opciones se coordinan directamente con Petra antes del viaje y no se suman automáticamente al total de pago en línea.'
                  : '* These options are coordinated directly with Petra prior to travel and are not automatically added to the online payment total.'}
              </p>
            </div>
          )}

          {/* Self-Drive Notice if Cartí Port is selected */}
          {selectedPackageId === 'day-tour-port' && (
            <div className="p-4 sm:p-5 bg-amber-50/80 border border-amber-200 rounded-2xl text-xs text-amber-900 space-y-2">
              <div className="font-semibold flex items-center gap-2 text-amber-950">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  {isEs
                    ? 'Aviso Importante para Conducción Propia (Self-Drive — Puerto Cartí):'
                    : 'Important Self-Drive Advisory (Cartí Port):'}
                </span>
              </div>
              <p className="leading-relaxed font-light">
                {isEs
                  ? 'Se requiere estrictamente un vehículo SUV 4x4 genuino (los vehículos 2WD están prohibidos por el Congreso General Guna). Presentación obligatoria en el muelle de Cartí antes de las 8:30 AM. Tasas en el sitio: Entrada vehicular a la Comarca desde ~$15, estacionamiento en el muelle de $3 por vehículo, más las tasas de entrada por persona ($22 extranjeros / $7 nacionales en efectivo). Tiempo de viaje estimado desde Ciudad de Panamá: 2.5 a 3 horas.'
                  : 'Genuine 4x4 SUV strictly required (2WD vehicles prohibited by Guna authorities). Arrival at Cartí Port meeting point required by no later than 8:30 AM. On-site fees: Comarca vehicle fee ~$15+, port parking $3 per vehicle, plus individual entry fees ($22 foreign / $7 national cash). Allow 2.5 to 3 hours travel from Panama City.'}
              </p>
            </div>
          )}

          {/* Package Selection or Pricing Unavailability Error if any */}
          {(packageSelectionError || (persistentPricingEnabled && isPricingUnavailable)) && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-900 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{packageSelectionError || pricingUnavailableError}</span>
            </div>
          )}

          {/* Unified Single Primary Continue Bar */}
          <div className="mt-8 p-4 sm:p-6 bg-white border border-[#e2d8c5] rounded-3xl shadow-sm flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#64748b]">
                {isEs ? 'Paquete Seleccionado Actualmente:' : 'Currently Selected Package:'}
              </div>
              <div className="text-sm sm:text-base font-display font-medium text-[#06121e]">
                {persistentPricingEnabled && isLoadingPricingConfig ? (
                  <span>
                    {selectedPackageId === 'day-tour-panama-city'
                      ? isEs
                        ? 'Pasadía desde Ciudad de Panamá'
                        : 'Panama City Day Tour'
                      : isEs
                      ? 'Pasadía desde Puerto Cartí'
                      : 'Cartí Port Day Tour'}{' '}
                    <span className="font-mono text-xs sm:text-sm text-[#0e7490] font-semibold">
                      ({isEs ? 'Cargando tarifa vigente...' : 'Loading published rate...'})
                    </span>
                  </span>
                ) : persistentPricingEnabled && isPricingUnavailable ? (
                  <span>
                    {selectedPackageId === 'day-tour-panama-city'
                      ? isEs
                        ? 'Pasadía desde Ciudad de Panamá'
                        : 'Panama City Day Tour'
                      : isEs
                      ? 'Pasadía desde Puerto Cartí'
                      : 'Cartí Port Day Tour'}{' '}
                    <span className="font-mono text-xs sm:text-sm text-amber-700 font-semibold">
                      ({isEs ? 'Tarifa temporalmente no disponible' : 'Rate temporarily unavailable'})
                    </span>
                  </span>
                ) : selectedPackageId === 'day-tour-panama-city' ? (
                  (() => {
                    const pcRates = getAuthoritativeDayTourStartingRates(
                      activePricingConfig,
                      'day-tour-panama-city'
                    );
                    const baseRate = persistentPricingEnabled
                      ? pcRates.startingBaseRateDollars
                      : 145;
                    const taxPct = persistentPricingEnabled ? pcRates.taxPercent : 7;
                    const totalWithTax = persistentPricingEnabled
                      ? pcRates.startingTotalWithTaxDollars
                      : 155.15;
                    return (
                      <span>
                        {isEs ? 'Pasadía desde Ciudad de Panamá' : 'Panama City Day Tour'}{' '}
                        <span className="font-mono text-xs sm:text-sm text-[#0e7490] font-semibold">
                          ({isEs ? 'Desde ' : 'From '}${baseRate.toFixed(2)} + {taxPct}%{' '}
                          {isEs
                            ? `impuesto = $${totalWithTax.toFixed(2)} total / pers.`
                            : `tax = $${totalWithTax.toFixed(2)} total / pers.`}
                          )
                        </span>
                        <span className="block text-[11px] text-[#64748b] font-sans font-normal mt-0.5">
                          {isEs
                            ? 'Pueden aplicar tarifas de temporada según la fecha de su viaje'
                            : 'Seasonal rates may apply depending on your travel date'}
                        </span>
                      </span>
                    );
                  })()
                ) : (
                  (() => {
                    const portRates = getAuthoritativeDayTourStartingRates(
                      activePricingConfig,
                      'day-tour-port'
                    );
                    const portRate = persistentPricingEnabled
                      ? portRates.startingBaseRateDollars
                      : 69;
                    return (
                      <span>
                        {isEs ? 'Pasadía desde Puerto Cartí' : 'Cartí Port Day Tour'}{' '}
                        <span className="font-mono text-xs sm:text-sm text-[#0e7490] font-semibold">
                          (${portRate.toFixed(2)} USD /{' '}
                          {isEs ? 'pers. sin transporte' : 'pers. port departure'})
                        </span>
                      </span>
                    );
                  })()
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleContinueToDate}
              disabled={persistentPricingEnabled && (isLoadingPricingConfig || isPricingUnavailable)}
              className={`min-h-[48px] py-3.5 px-8 rounded-2xl text-xs uppercase tracking-[0.16em] font-medium transition-all flex items-center justify-center gap-2.5 shrink-0 ${
                persistentPricingEnabled && (isLoadingPricingConfig || isPricingUnavailable)
                  ? 'bg-slate-300 text-slate-600 cursor-not-allowed'
                  : 'bg-[#06121e] hover:bg-[#0e7490] text-white shadow-md hover:shadow-lg cursor-pointer'
              }`}
            >
              <span>{isEs ? 'Continuar a la fecha del viaje' : 'Continue to travel date'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ========================================================
          STEP 2: CHOOSE DATE
         ======================================================== */}
      {currentStep === 2 && (
        <div className="space-y-6 animate-fadeIn">
          <div className="text-center max-w-xl mx-auto mb-6">
            <h3 className="text-2xl sm:text-3xl lg:text-4xl font-display font-light text-[#06121e]">
              {isEs ? '¿Cuándo Desea Viajar?' : 'When Would You Like to Travel?'}
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] font-light mt-1.5 leading-relaxed">
              {isEs
                ? 'Seleccione la fecha de su excursión a Guna Yala. Todas las excursiones operan los 365 días del año con salida temprano en la mañana (listos a las 5:00 AM).'
                : 'Select the date for your Guna Yala day excursion. Tours operate 365 days a year departing early in the morning (ready at 5:00 AM).'}
            </p>
          </div>

          <div className="max-w-2xl mx-auto space-y-2">
            <div className="flex items-center justify-between px-1">
              <label className="block text-xs font-mono uppercase tracking-[0.18em] text-[#06121e] font-semibold">
                {isEs ? 'Fecha del Viaje *' : 'Travel Date *'}
              </label>
              {selectedDate && (
                <span className="text-xs font-mono text-[#0e7490] font-medium">
                  {isEs ? `Seleccionada: ${selectedDate}` : `Selected: ${selectedDate}`}
                </span>
              )}
            </div>

            <BookingCalendar
              currentLang={currentLang}
              selectedDate={selectedDate}
              onDateChange={(newDateISO) => {
                setSelectedDate(newDateISO);
                setDateError(null);
                setPriceChangeNotice(null);
              }}
              scope="day-tour"
              packageId={selectedPackageId}
              pricingConfig={
                persistentPricingEnabled && (isLoadingPricingConfig || isPricingUnavailable)
                  ? null
                  : activePricingConfig
              }
              config={
                persistentBookingRulesEnabled && (isLoadingBookingRules || isBookingRulesUnavailable)
                  ? null
                  : activeBookingRulesConfig
              }
              isLoadingPricing={isLoadingPricingConfig}
              pricingUnavailable={isPricingUnavailable}
              isLoadingRules={isLoadingBookingRules}
              rulesUnavailable={isBookingRulesUnavailable}
              unavailableMessage={pricingUnavailableError || bookingRulesUnavailableError}
              minDateISO={defaultDateStr}
              dateError={dateError}
            />
          </div>

          <div className="flex items-center justify-between pt-4 max-w-2xl mx-auto">
            <button
              type="button"
              onClick={() => setCurrentStep(1)}
              className="min-h-[44px] py-3 px-5 text-xs font-medium uppercase tracking-[0.14em] text-[#64748b] hover:text-[#06121e] transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{isEs ? 'Volver a selección de tour' : 'Back to tour package'}</span>
            </button>
            <button
              type="button"
              onClick={handleContinueToTravelers}
              className="min-h-[48px] py-3.5 px-8 rounded-2xl bg-[#06121e] hover:bg-[#0e7490] text-white text-xs uppercase tracking-[0.16em] font-medium transition-all flex items-center gap-2 shadow-md hover:shadow-lg cursor-pointer"
            >
              <span>{isEs ? 'Continuar a Viajeros' : 'Continue to Travelers'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ========================================================
          STEP 3: TRAVELERS
         ======================================================== */}
      {currentStep === 3 && (
        <div className="space-y-6 animate-fadeIn">
          <div className="text-center max-w-xl mx-auto mb-6">
            <h3 className="text-2xl sm:text-3xl font-display font-light text-[#06121e]">
              {isEs ? 'Número de Viajeros' : 'Number of Travelers'}
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] font-light mt-1">
              {persistentPricingEnabled && (isLoadingPricingConfig || isPricingUnavailable)
                ? isEs
                  ? `Fecha: ${selectedDate} • ${pricingUnavailableError || 'Cargando tarifa vigente...'}`
                  : `Date: ${selectedDate} • ${pricingUnavailableError || 'Loading published rate...'}`
                : isEs
                ? `Fecha: ${selectedDate} (${seasonLabel}) • Tarifa: $${pricePerPerson.toFixed(2)} USD por persona${taxPercent > 0 ? ` + ${taxPercent}% ITBMS` : ''}.`
                : `Date: ${selectedDate} (${seasonLabel}) • Rate: $${pricePerPerson.toFixed(2)} USD per person${taxPercent > 0 ? ` + ${taxPercent}% ITBMS` : ''}.`}
            </p>
          </div>

          <div className="bg-white p-6 sm:p-8 rounded-3xl border border-[#e2d8c5] shadow-sm max-w-md mx-auto space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-[#06121e]">
                  {isEs ? 'Adultos' : 'Adults'}
                </div>
                <div className="text-xs text-[#64748b] font-light">
                  {isEs ? '12 años o más' : '12+ years'} &bull; ${pricePerPerson.toFixed(2)} c/u
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setAdults((prev) => Math.max(1, prev - 1))}
                  className="w-10 h-10 rounded-full border border-[#cbd5e1] hover:border-[#06121e] flex items-center justify-center text-lg font-medium text-[#06121e] transition-colors cursor-pointer"
                >
                  -
                </button>
                <span className="w-8 text-center text-lg font-bold font-mono text-[#06121e]">
                  {adults}
                </span>
                <button
                  type="button"
                  onClick={() => setAdults((prev) => Math.min(50, prev + 1))}
                  className="w-10 h-10 rounded-full border border-[#cbd5e1] hover:border-[#06121e] flex items-center justify-center text-lg font-medium text-[#06121e] transition-colors cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-[#f1f5f9]">
              <div>
                <div className="text-sm font-medium text-[#06121e]">
                  {isEs ? 'Niños' : 'Children'}
                </div>
                <div className="text-xs text-[#64748b] font-light">
                  {isEs ? 'Menores de 12 años' : 'Under 12 years'} &bull; ${pricePerPerson.toFixed(2)} c/u
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setChildren((prev) => Math.max(0, prev - 1))}
                  className="w-10 h-10 rounded-full border border-[#cbd5e1] hover:border-[#06121e] flex items-center justify-center text-lg font-medium text-[#06121e] transition-colors cursor-pointer"
                >
                  -
                </button>
                <span className="w-8 text-center text-lg font-bold font-mono text-[#06121e]">
                  {children}
                </span>
                <button
                  type="button"
                  onClick={() => setChildren((prev) => Math.min(50, prev + 1))}
                  className="w-10 h-10 rounded-full border border-[#cbd5e1] hover:border-[#06121e] flex items-center justify-center text-lg font-medium text-[#06121e] transition-colors cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <div className="p-4 bg-[#f8fafc] border border-[#e2e8f0] rounded-2xl space-y-2 text-xs">
              <div className="flex items-center justify-between text-[#475569]">
                <span>{isEs ? 'Temporada Aplicada:' : 'Applicable Season:'}</span>
                <span className={`font-mono font-semibold ${isHighSeason ? 'text-amber-700' : 'text-emerald-700'}`}>
                  {seasonLabel}
                </span>
              </div>
              <div className="flex items-center justify-between text-[#475569]">
                <span>
                  {isEs ? 'Subtotal' : 'Subtotal'} ({adults + children} &times; ${pricePerPerson.toFixed(2)}):
                </span>
                <span className="font-mono font-medium text-[#06121e]">${subtotal.toFixed(2)} USD</span>
              </div>
              {taxPercent > 0 && (
                <div className="flex items-center justify-between text-[#475569]">
                  <span>{isEs ? `ITBMS (${taxPercent}%):` : `Tax (${taxPercent}%) ITBMS:`}</span>
                  <span className="font-mono font-medium text-[#06121e]">+${taxAmount.toFixed(2)} USD</span>
                </div>
              )}
              <div className="flex items-center justify-between pt-2 border-t border-[#e2e8f0]">
                <span className="font-mono uppercase tracking-wider text-[#64748b] font-semibold">
                  {isEs ? 'Total en Línea:' : 'Online Total:'}
                </span>
                <span className="font-bold text-sm text-[#0e7490] font-mono">
                  ${onlineTotal.toFixed(2)} USD ({adults + children} {isEs ? 'pasajeros' : 'travelers'})
                </span>
              </div>
            </div>

            {(() => {
              const livePartyEval = evaluatePartySize(
                adults,
                children,
                'day-tour',
                activeBookingRulesConfig,
                selectedDate,
                selectedPackageId
              );
              const displayedError = partySizeError || (!livePartyEval.valid ? livePartyEval.message?.[currentLang] : null);
              if (!displayedError && (!livePartyEval.message || !livePartyEval.isLargeGroup)) {
                return null;
              }
              return (
                <div
                  className={`p-3.5 rounded-xl border text-xs flex items-start gap-2 ${
                    displayedError
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${displayedError ? 'text-red-600' : 'text-amber-700'}`} />
                  <span>{displayedError || livePartyEval.message?.[currentLang]}</span>
                </div>
              );
            })()}
          </div>

          <div className="flex items-center justify-between pt-4 max-w-md mx-auto">
            <button
              type="button"
              onClick={() => {
                setPartySizeError(null);
                setCurrentStep(2);
              }}
              className="min-h-[44px] py-3 px-5 text-xs font-medium uppercase tracking-[0.14em] text-[#64748b] hover:text-[#06121e] transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{isEs ? 'Volver a Fecha' : 'Back to Travel Date'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const partyEval = evaluatePartySize(
                  adults,
                  children,
                  'day-tour',
                  activeBookingRulesConfig,
                  selectedDate,
                  selectedPackageId
                );
                if (!partyEval.valid) {
                  setPartySizeError(
                    partyEval.message?.[currentLang] ||
                      (isEs
                        ? 'El número de pasajeros supera el límite permitido.'
                        : 'Party size exceeds the maximum allowed per booking.')
                  );
                  return;
                }
                setPartySizeError(null);
                setCurrentStep(4);
              }}
              className="min-h-[48px] py-3.5 px-6 rounded-xl bg-[#06121e] hover:bg-[#0e7490] text-white text-xs uppercase tracking-[0.16em] font-medium transition-all flex items-center gap-2 shadow-sm cursor-pointer"
            >
              <span>{isEs ? 'Continuar a Contacto' : 'Continue to Contact'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ========================================================
          STEP 4: TRIP INFORMATION
         ======================================================== */}
      {currentStep === 4 && (
        <div className="space-y-6 animate-fadeIn">
          <div className="text-center max-w-xl mx-auto mb-6">
            <h3 className="text-2xl sm:text-3xl font-display font-light text-[#06121e]">
              {isEs ? 'Información de Contacto y Recogida' : 'Contact & Pickup Information'}
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] font-light mt-1">
              {isEs
                ? 'Necesitamos estos datos para coordinar el transporte 4x4 y la confirmación.'
                : 'Required to coordinate 4x4 pickup and booking confirmation.'}
            </p>
          </div>

          <div className="bg-white p-6 sm:p-8 rounded-3xl border border-[#e2d8c5] shadow-sm max-w-xl mx-auto space-y-4">
            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-1.5">
                {isEs ? 'Nombre Completo *' : 'Full Name *'}
              </label>
              <input
                type="text"
                placeholder={isEs ? 'Ej. María Pérez' : 'e.g., Sarah Jenkins'}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className={`w-full px-4 py-3 text-sm rounded-xl border ${
                  formErrors.fullName ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                } focus:outline-none focus:border-[#0e7490]`}
              />
              {formErrors.fullName && <p className="text-xs text-red-500 mt-1">{formErrors.fullName}</p>}
            </div>

            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-1.5">
                {isEs ? 'Correo Electrónico (para el recibo y comprobante) *' : 'Email Address (for receipt & voucher) *'}
              </label>
              <input
                type="email"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={`w-full px-4 py-3 text-sm rounded-xl border ${
                  formErrors.email ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                } focus:outline-none focus:border-[#0e7490]`}
              />
              {formErrors.email && <p className="text-xs text-red-500 mt-1">{formErrors.email}</p>}
            </div>

            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-1.5">
                {isEs ? 'WhatsApp / Teléfono Móvil *' : 'WhatsApp / Mobile Phone *'}
              </label>
              <input
                type="tel"
                placeholder="+507 6000-0000"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className={`w-full px-4 py-3 text-sm rounded-xl border ${
                  formErrors.phone ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                } focus:outline-none focus:border-[#0e7490]`}
              />
              {formErrors.phone && <p className="text-xs text-red-500 mt-1">{formErrors.phone}</p>}
            </div>

            {selectedPackageId === 'day-tour-panama-city' ? (
              <div>
                <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-1.5">
                  {isEs ? 'Hotel o Dirección de Recogida en Ciudad de Panamá *' : 'Hotel or Pickup Address in Panama City *'}
                </label>
                <input
                  type="text"
                  placeholder={isEs ? 'Ej. Hotel La Compañía, Casco Viejo' : 'e.g., Hotel La Compañía, Casco Viejo'}
                  value={pickupLocation}
                  onChange={(e) => setPickupLocation(e.target.value)}
                  className={`w-full px-4 py-3 text-sm rounded-xl border ${
                    formErrors.pickupLocation ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                  } focus:outline-none focus:border-[#0e7490]`}
                />
                {formErrors.pickupLocation && <p className="text-xs text-red-500 mt-1">{formErrors.pickupLocation}</p>}
              </div>
            ) : (
              <div className="p-3.5 bg-[#f8fafc] border border-[#e2e8f0] rounded-xl text-xs text-[#334155] space-y-1">
                <span className="font-semibold text-[#06121e]">
                  {isEs ? 'Punto de Encuentro: Puerto Cartí' : 'Meeting Point: Cartí Port'}
                </span>
                <p className="text-[11px] text-[#64748b]">
                  {isEs
                    ? 'Dado que eligió el pasadía desde el puerto, usted organiza su propio traslado hasta el muelle de Cartí (llegada antes de las 8:30 AM).'
                    : 'Since you selected the port day tour, you arrange your own ground transport to Cartí Port (arrival by 8:30 AM).'}
                </p>
              </div>
            )}

            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-1.5">
                {isEs ? 'Notas Especiales o Alergias (Opcional)' : 'Special Notes or Dietary Preferences (Optional)'}
              </label>
              <textarea
                rows={2}
                placeholder={isEs ? 'Ej. Almuerzo vegetariano...' : 'e.g., Vegetarian lunch request...'}
                value={specialNotes}
                onChange={(e) => setSpecialNotes(e.target.value)}
                className="w-full px-4 py-2.5 text-sm rounded-xl border border-[#cbd5e1] bg-[#faf8f5] focus:outline-none focus:border-[#0e7490]"
              />
            </div>
          </div>

          {step4RefreshError && (
            <div
              role="alert"
              className="max-w-xl mx-auto p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{step4RefreshError}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-4 max-w-xl mx-auto">
            <button
              type="button"
              onClick={() => setCurrentStep(3)}
              disabled={isRefreshingForReview}
              className="min-h-[44px] py-3 px-5 text-xs font-medium uppercase tracking-[0.14em] text-[#64748b] hover:text-[#06121e] transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{isEs ? 'Volver a Viajeros' : 'Back to Travelers'}</span>
            </button>
            <button
              type="button"
              onClick={handleProceedToReview}
              disabled={isRefreshingForReview}
              className={`min-h-[48px] py-3.5 px-6 rounded-xl text-white text-xs uppercase tracking-[0.16em] font-medium transition-all flex items-center gap-2 shadow-sm ${
                isRefreshingForReview
                  ? 'bg-slate-400 cursor-wait'
                  : 'bg-[#06121e] hover:bg-[#0e7490] cursor-pointer'
              }`}
            >
              {isRefreshingForReview ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{isEs ? 'Verificando disponibilidad...' : 'Verifying availability...'}</span>
                </>
              ) : (
                <>
                  <span>{isEs ? 'Revisar Reserva y Pago' : 'Review Reservation & Payment'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ========================================================
          STEP 5: REVIEW RESERVATION & PRICE BREAKDOWN
         ======================================================== */}
      {currentStep === 5 && (
        <div className="space-y-6 animate-fadeIn">
          <div className="text-center max-w-xl mx-auto mb-6">
            <h3 className="text-2xl sm:text-3xl font-display font-light text-[#06121e]">
              {isEs ? 'Resumen y Desglose de Precios' : 'Review & Price Breakdown'}
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] font-light mt-1">
              {isEs
                ? 'Verifique el desglose del pago en línea y las tarifas locales pagaderas en efectivo.'
                : 'Verify online payment total and separate local cash fees.'}
            </p>
          </div>

          {priceChangeNotice && (
            <div
              role="status"
              className="max-w-2xl mx-auto p-4 bg-amber-50 border border-amber-300 rounded-2xl text-xs text-amber-950 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{priceChangeNotice}</span>
            </div>
          )}

          {(pricingUnavailableError || bookingRulesUnavailableError) && (
            <div
              role="alert"
              className="max-w-2xl mx-auto p-4 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-900 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{pricingUnavailableError || bookingRulesUnavailableError}</span>
            </div>
          )}

          <div className="bg-white rounded-3xl border border-[#e2d8c5] shadow-sm overflow-hidden max-w-2xl mx-auto">
            <div className="bg-[#06121e] text-white p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#38bdf8]">
                  {isEs ? 'Excursión Seleccionada' : 'Selected Tour'}
                </span>
                <h4 className="text-xl font-display font-light">
                  {currentPkg.title[currentLang]}
                </h4>
              </div>
              <div className="text-right font-mono">
                <span className="text-xs text-white/70 block">
                  {isEs ? 'Total Pagadero en Línea:' : 'Online Payment Total:'}
                </span>
                <span className="text-xl font-bold text-cyan-300">
                  {persistentPricingEnabled && (isLoadingPricingConfig || isPricingUnavailable)
                    ? isEs
                      ? 'No disponible'
                      : 'Unavailable'
                    : `$${onlineTotal.toFixed(2)} USD`}
                </span>
              </div>
            </div>

            <div className="p-6 sm:p-8 space-y-5 text-xs">
              {/* Itemized Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-3.5 bg-[#f8fafc] rounded-2xl border border-[#f1f5f9]">
                  <span className="text-[#64748b] font-mono uppercase tracking-wider block mb-1">
                    {isEs ? 'Fecha de Excursión' : 'Excursion Date'}
                  </span>
                  <span className="font-semibold text-sm text-[#06121e] block">{selectedDate}</span>
                  {selectedPackageId === 'day-tour-panama-city' && (
                    <span className={`inline-block text-[10px] font-mono font-semibold mt-1 px-2 py-0.5 rounded-full ${
                      isHighSeason ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-emerald-800'
                    }`}>
                      {seasonLabel}
                    </span>
                  )}
                </div>

                <div className="p-3.5 bg-[#f8fafc] rounded-2xl border border-[#f1f5f9]">
                  <span className="text-[#64748b] font-mono uppercase tracking-wider block mb-1">
                    {isEs ? 'Pasajeros' : 'Travelers'}
                  </span>
                  <span className="font-semibold text-sm text-[#06121e]">
                    {adults + children} ({adults} {isEs ? 'Adultos' : 'Adults'}{children > 0 ? `, ${children} ${isEs ? 'Niños' : 'Children'}` : ''})
                  </span>
                </div>

                <div className="p-3.5 bg-[#f8fafc] rounded-2xl border border-[#f1f5f9]">
                  <span className="text-[#64748b] font-mono uppercase tracking-wider block mb-1">
                    {isEs ? 'Punto de Recogida' : 'Pickup / Meeting Point'}
                  </span>
                  <span className="font-semibold text-sm text-[#06121e] line-clamp-1">{pickupLocation}</span>
                </div>

                <div className="p-3.5 bg-[#f8fafc] rounded-2xl border border-[#f1f5f9]">
                  <span className="text-[#64748b] font-mono uppercase tracking-wider block mb-1">
                    {isEs ? 'Titular de Reserva' : 'Lead Traveler'}
                  </span>
                  <span className="font-semibold text-sm text-[#06121e] line-clamp-1">{fullName} ({phone})</span>
                </div>
              </div>

              {/* Price Breakdown Table */}
              <div className="border border-[#e2d8c5] rounded-2xl overflow-hidden">
                <div className="bg-[#faf8f5] px-4 py-2.5 border-b border-[#e2d8c5] font-mono text-[11px] uppercase tracking-wider text-[#06121e] font-semibold flex items-center justify-between gap-2">
                  <span>{isEs ? 'Desglose Financiero Autorizado' : 'Authorized Financial Breakdown'}</span>
                  {selectedPackageId === 'day-tour-panama-city' && (
                    <span className={isHighSeason ? 'text-amber-700' : 'text-emerald-700'}>{seasonLabel}</span>
                  )}
                </div>
                <div className="p-4 space-y-2 text-[#334155]">
                  <div className="flex justify-between items-center">
                    <span>
                      {currentPkg.title[currentLang]} &times; {adults + children} {isEs ? 'pax' : 'travelers'} (${pricePerPerson.toFixed(2)} {isEs ? 'c/u' : 'each'})
                    </span>
                    <span className="font-mono font-semibold">${subtotal.toFixed(2)} USD</span>
                  </div>

                  {taxPercent > 0 && (
                    <div className="flex justify-between items-center text-[#475569]">
                      <span>{isEs ? `ITBMS (${taxPercent}%)` : `Tax (${taxPercent}%) ITBMS`}</span>
                      <span className="font-mono font-semibold">${taxAmount.toFixed(2)} USD</span>
                    </div>
                  )}

                  <div className="flex justify-between items-center pt-2 border-t border-[#f1f5f9] text-emerald-800 font-medium">
                    <span>{isEs ? 'Total Pagadero Ahora en Línea (PagueloFacil)' : 'Online Total Payable Now'}</span>
                    <span className="font-mono font-bold text-sm">${onlineTotal.toFixed(2)} USD</span>
                  </div>
                </div>
              </div>

              {/* Separate Local Cash Fees Notice */}
              <div className="p-4 bg-[#fffbeb] border border-[#fde68a] rounded-2xl text-[#92400e] space-y-1.5">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>{isEs ? 'Tarifas de Entrada Locales (Pagaderas en Efectivo en el Sitio):' : 'Local Entrance Fees (Payable Locally in Cash USD):'}</span>
                </div>
                {selectedPackageId === 'day-tour-panama-city' ? (
                  <ul className="list-disc pl-5 space-y-1 font-light text-[11px]">
                    <li>
                      {isEs
                        ? 'Visitantes extranjeros de 10 años o más: USD 22 por persona.'
                        : 'Foreign visitors aged 10 and older: USD 22 per person.'}
                    </li>
                    <li>
                      {isEs
                        ? 'Ciudadanos panameños y residentes legales de 10 años o más: USD 7 por persona.'
                        : 'Panamanian citizens and legal residents aged 10 and older: USD 7 per person.'}
                    </li>
                    <li>
                      {isEs
                        ? 'Niños menores de 10 años: Entrada gratuita.'
                        : 'Children under 10 years old: Free admission.'}
                    </li>
                    <li className="font-medium">
                      {isEs
                        ? 'Pagadero en efectivo en el puesto de control de Guna Yala; incluye la tasa portuaria aplicable para tours con transporte compartido.'
                        : 'Payable in cash at the Guna Yala checkpoint; inclusive of the applicable port fee for shared transportation tours.'}
                    </li>
                  </ul>
                ) : (
                  <ul className="list-disc pl-5 space-y-1 font-light text-[11px]">
                    <li>
                      {isEs
                        ? 'Entrada a la Comarca Guna Yala: $22 USD por visitante extranjero (10+ años) o $7 USD por ciudadano/residente panameño (10+ años); menores de 10 años gratis, en efectivo en el puesto de control.'
                        : 'Guna Yala Comarca Entrance Fee: $22 USD per foreign visitor (ages 10+) or $7 USD per Panamanian citizen/resident (ages 10+); under 10 free, payable in cash at the checkpoint.'}
                    </li>
                    <li>
                      {isEs
                        ? 'Conducción propia en Puerto Cartí: Entrada vehicular desde ~$15 y estacionamiento en el muelle de $3 por vehículo (pagadero en el sitio en efectivo).'
                        : 'Cartí Port self-drive: Vehicle Comarca fee ~$15+ and port parking $3 per vehicle (payable locally in cash).'}
                    </li>
                  </ul>
                )}
              </div>

              {/* Before You Travel / Antes de Viajar Summary Box */}
              <div className="p-4 bg-[#f8fafc] border border-[#e2e8f0] rounded-2xl text-[#334155] space-y-2">
                <div className="font-semibold text-xs text-[#06121e] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#0e7490] shrink-0" />
                  <span>{isEs ? 'Antes de Viajar — Requisitos Clave:' : 'Before You Travel — Key Requirements:'}</span>
                </div>
                <ul className="list-disc pl-5 space-y-1 font-light text-[11px] text-[#475569]">
                  <li>
                    {isEs
                      ? 'Identificación obligatoria: Pasaporte físico original (extranjeros) o cédula/residencia original (panameños/residentes). Copias digitales no aceptadas.'
                      : 'Mandatory ID: Original physical passport (foreigners) or original cédula/residency card (Panamanians/residents). Digital copies not accepted.'}
                  </li>
                  {selectedPackageId === 'day-tour-port' && (
                    <li className="font-medium text-amber-900">
                      {isEs
                        ? 'Conducción Propia (Self-Drive): SUV 4x4 genuino obligatorio (2WD prohibido). Llegada al muelle de Cartí antes de las 8:30 AM. Tasa vehicular desde ~$15, estacionamiento $3.'
                        : 'Self-Drive: Genuine 4x4 SUV mandatory (2WD prohibited). Arrival at Cartí Port by 8:30 AM. Vehicle entry fee ~ $15+, parking $3.'}
                    </li>
                  )}
                </ul>
              </div>
            </div>

            <div className="p-6 bg-[#faf8f5] border-t border-[#e2d8c5] flex flex-col sm:flex-row items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => setCurrentStep(4)}
                className="min-h-[44px] text-xs font-medium uppercase tracking-[0.14em] text-[#64748b] hover:text-[#06121e] transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{isEs ? 'Modificar Datos' : 'Edit Booking Details'}</span>
              </button>

              <button
                type="button"
                onClick={() => setCurrentStep(6)}
                disabled={
                  (persistentPricingEnabled && (isLoadingPricingConfig || isPricingUnavailable)) ||
                  (persistentBookingRulesEnabled && (isLoadingBookingRules || isBookingRulesUnavailable))
                }
                className={`w-full sm:w-auto min-h-[48px] py-3.5 px-8 rounded-xl text-xs uppercase tracking-[0.16em] font-medium transition-all flex items-center justify-center gap-2 shadow-sm ${
                  (persistentPricingEnabled && (isLoadingPricingConfig || isPricingUnavailable)) ||
                  (persistentBookingRulesEnabled && (isLoadingBookingRules || isBookingRulesUnavailable))
                    ? 'bg-slate-300 text-slate-600 cursor-not-allowed'
                    : 'bg-[#06121e] hover:bg-[#0e7490] text-white cursor-pointer'
                }`}
              >
                <span>{isEs ? 'CONTINUAR AL PAGO SEGURO' : 'CONTINUE TO SECURE PAYMENT'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          STEP 6: SECURE CHECKOUT / BOOK & PAY NOW
         ======================================================== */}
      {currentStep === 6 && (
        <div className="space-y-6 animate-fadeIn">
          <div className="text-center max-w-xl mx-auto mb-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-100 text-emerald-900 text-[11px] font-mono uppercase tracking-[0.18em] mb-3">
              <Lock className="w-4 h-4 text-emerald-700" />
              <span>{isEs ? 'Pago Seguro Encriptado • PagueloFacil' : 'Secure Encrypted Checkout • PagueloFacil'}</span>
            </div>
            <h3 className="text-2xl sm:text-3xl font-display font-light text-[#06121e]">
              {isEs ? 'Finalizar Reserva de Pasadía' : 'Finalize Day Tour Reservation'}
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] font-light mt-1">
              {isEs
                ? 'Haga clic en el botón de pago para abrir la pasarela oficial encriptada.'
                : 'Click below to establish a secure encrypted session with PagueloFacil.'}
            </p>
          </div>

          <div className="bg-white rounded-3xl border border-[#e2d8c5] shadow-sm p-6 sm:p-8 max-w-xl mx-auto space-y-6">
            <div className="p-4 bg-[#f8fafc] rounded-2xl border border-[#e2e8f0] space-y-2.5 text-xs text-[#334155]">
              <div className="flex justify-between">
                <span className="text-[#64748b]">{isEs ? 'Excursión:' : 'Tour:'}</span>
                <span className="font-semibold text-[#06121e]">{currentPkg.title[currentLang]}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748b]">{isEs ? 'Fecha:' : 'Date:'}</span>
                <span className="font-semibold text-[#06121e]">{selectedDate}</span>
              </div>
              {selectedPackageId === 'day-tour-panama-city' && (
                <>
                  <div className="flex justify-between">
                    <span className="text-[#64748b]">{isEs ? 'Temporada:' : 'Season:'}</span>
                    <span className={`font-semibold ${isHighSeason ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {seasonLabel}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748b]">{isEs ? 'Tarifa por persona:' : 'Rate per person:'}</span>
                    <span className="font-mono font-medium text-[#06121e]">${pricePerPerson.toFixed(2)} USD</span>
                  </div>
                </>
              )}
              <div className="flex justify-between">
                <span className="text-[#64748b]">{isEs ? 'Pasajeros:' : 'Travelers:'}</span>
                <span className="font-semibold text-[#06121e]">{adults + children}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-[#e2e8f0]">
                <span className="text-[#64748b]">{isEs ? 'Subtotal:' : 'Subtotal:'}</span>
                <span className="font-mono font-medium text-[#06121e]">${subtotal.toFixed(2)} USD</span>
              </div>
              {taxPercent > 0 && (
                <div className="flex justify-between">
                  <span className="text-[#64748b]">{isEs ? `ITBMS (${taxPercent}%):` : `Tax (${taxPercent}%) ITBMS:`}</span>
                  <span className="font-mono font-medium text-[#06121e]">${taxAmount.toFixed(2)} USD</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-[#e2e8f0] font-bold text-[#06121e]">
                <span>{isEs ? 'Total Final en Línea:' : 'Final Online Total:'}</span>
                <span className="text-emerald-700 font-mono text-sm">${onlineTotal.toFixed(2)} USD</span>
              </div>
            </div>

            {/* Terms and Conditions Acceptance */}
            <div className="space-y-4 pt-2">
              <div className="flex items-start gap-2.5 p-3.5 bg-[#FAF8F5] border border-[#E2D8C5] rounded-xl text-xs text-[#334155]">
                <input
                  type="checkbox"
                  id="day-tour-checkout-terms"
                  checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  className="mt-0.5 rounded border-[#C8AC75] text-[#061815] focus:ring-[#061815]"
                />
                <label htmlFor="day-tour-checkout-terms" className="cursor-pointer select-none">
                  {isEs ? (
                    <>
                      He leído y acepto los{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          window.history.pushState({}, '', '/terms-and-conditions/day-tour');
                          window.dispatchEvent(new Event('popstate'));
                        }}
                        className="text-[#061815] font-semibold underline hover:text-[#C8AC75]"
                      >
                        Términos y condiciones
                      </button>
                      {' '}de los tours de día.
                    </>
                  ) : (
                    <>
                      I have read and agree to the{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          window.history.pushState({}, '', '/terms-and-conditions/day-tour');
                          window.dispatchEvent(new Event('popstate'));
                        }}
                        className="text-[#061815] font-semibold underline hover:text-[#C8AC75]"
                      >
                        Terms & Conditions
                      </button>
                      {' '}for day tours.
                    </>
                  )}
                </label>
              </div>

              {/* Before You Travel / Antes de Viajar Mandatory Checkbox */}
              <div className="flex items-start gap-2.5 p-3.5 bg-[#FAF8F5] border border-[#E2D8C5] rounded-xl text-xs text-[#334155]">
                <input
                  type="checkbox"
                  id="day-tour-before-you-travel"
                  checked={beforeYouTravelAccepted}
                  onChange={(e) => setBeforeYouTravelAccepted(e.target.checked)}
                  className="mt-0.5 rounded border-[#C8AC75] text-[#061815] focus:ring-[#061815]"
                />
                <label htmlFor="day-tour-before-you-travel" className="cursor-pointer select-none">
                  {selectedPackageId === 'day-tour-panama-city' ? (
                    isEs ? (
                      <>
                        Reconozco las tarifas de entrada a Guna Yala en efectivo en el puesto de control (USD 22 extranjeros de 10+ años / USD 7 ciudadanos y residentes panameños de 10+ años; menores de 10 años gratis; incluye la tasa portuaria para tours con transporte compartido) y la exigencia de pasaporte o cédula física original. Ver detalles en{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            window.history.pushState({}, '', '/terms-and-conditions/day-tour');
                            window.dispatchEvent(new Event('popstate'));
                          }}
                          className="text-[#061815] font-semibold underline hover:text-[#C8AC75]"
                        >
                          Antes de Viajar
                        </button>.
                      </>
                    ) : (
                      <>
                        I acknowledge the Guna Yala entrance fees payable in cash at the checkpoint (USD 22 foreign visitors age 10+ / USD 7 Panamanian citizens and legal residents age 10+; children under 10 free; inclusive of applicable port fee for shared transportation tours) and the mandatory original physical ID requirement. See{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            window.history.pushState({}, '', '/terms-and-conditions/day-tour');
                            window.dispatchEvent(new Event('popstate'));
                          }}
                          className="text-[#061815] font-semibold underline hover:text-[#C8AC75]"
                        >
                          Before You Travel
                        </button>.
                      </>
                    )
                  ) : isEs ? (
                    <>
                      Reconozco las tasas de entrada a Guna Yala ($22 extranjeros 10+ / $7 panameños y residentes 10+ en efectivo; menores de 10 años gratis), la exigencia de pasaporte o cédula física original y los requisitos de vehículo 4x4 (prohibido 2WD). Ver detalles en{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          window.history.pushState({}, '', '/terms-and-conditions/day-tour');
                          window.dispatchEvent(new Event('popstate'));
                        }}
                        className="text-[#061815] font-semibold underline hover:text-[#C8AC75]"
                      >
                        Antes de Viajar
                      </button>.
                    </>
                  ) : (
                    <>
                      I acknowledge the Guna Yala entrance fees ($22 foreign 10+ / $7 Panamanian citizens and residents 10+ in cash; under 10 free), mandatory original physical ID, and 4x4 self-drive requirements (2WD prohibited). See{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          window.history.pushState({}, '', '/terms-and-conditions/day-tour');
                          window.dispatchEvent(new Event('popstate'));
                        }}
                        className="text-[#061815] font-semibold underline hover:text-[#C8AC75]"
                      >
                        Before You Travel
                      </button>.
                    </>
                  )}
                </label>
              </div>

              {priceChangeNotice && !checkoutError && (
                <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>{isEs ? 'Tarifa actualizada' : 'Updated Rate Notice'}</span>
                  </div>
                  <p>{priceChangeNotice}</p>
                </div>
              )}

              {(pricingUnavailableError || bookingRulesUnavailableError) && (
                <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>{isEs ? 'Verificación de tarifa requerida' : 'Rate Verification Required'}</span>
                  </div>
                  <p>{pricingUnavailableError || bookingRulesUnavailableError}</p>
                </div>
              )}

              {checkoutError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>{isEs ? 'Error en la pasarela de pago' : 'Payment Gateway Error'}</span>
                  </div>
                  <p>{checkoutError}</p>
                </div>
              )}

              <button
                type="button"
                onClick={handleBookAndPayNow}
                disabled={
                  isProcessingCheckout ||
                  Boolean(pricingUnavailableError) ||
                  Boolean(bookingRulesUnavailableError)
                }
                className={`w-full py-4 px-6 rounded-xl text-xs uppercase tracking-[0.18em] font-semibold transition-all flex items-center justify-center gap-2.5 shadow-md cursor-pointer ${
                  isProcessingCheckout
                    ? 'bg-gray-400 text-white cursor-wait'
                    : termsAccepted && beforeYouTravelAccepted
                    ? 'bg-[#06121e] hover:bg-[#0e7490] text-white shadow-lg'
                    : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                }`}
              >
                {isProcessingCheckout ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                    <span>{isEs ? 'Conectando con PagueloFacil...' : 'Establishing Secure Session...'}</span>
                  </>
                ) : (
                  <>
                    <CreditCard className="w-4 h-4 text-amber-300" />
                    <span>{isEs ? 'RESERVAR Y PAGAR' : 'BOOK & PAY NOW'}</span>
                  </>
                )}
              </button>

              <div className="flex items-center justify-center gap-2 text-[11px] text-[#64748b]">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>{isEs ? 'PagueloFacil 3D Secure Encriptado SSL' : 'PagueloFacil 3D Secure SSL Encryption'}</span>
              </div>

              <button
                type="button"
                onClick={() => setCurrentStep(5)}
                className="w-full min-h-[44px] py-2.5 text-xs text-[#64748b] hover:text-[#06121e] uppercase tracking-wider font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{isEs ? 'Volver al Resumen' : 'Back to Review'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
