import React, { useEffect, useRef, useState } from 'react';
import { Language } from '../../types';
import { CountryCodeSelector } from './CountryCodeSelector';
import { bookingRequestService } from '../../services/bookingRequestService';
import { getPanamaTodayDateISO, isValidOvernightCalendarDate } from '../../utils/overnightBooking';
import {
  CHARTER_OPTIONS,
  CharterTypeId,
  CatamaranSubtype,
  GroundTransportOption,
  BoatTransferOption,
  DatePreferenceType,
  COUNTRY_CODES,
  buildPrivateCustomBookingRequestPayload,
  buildPrivateCustomWhatsappText,
  computePrivateCustomDraftFingerprint,
  getCharterTitle,
  resolveInitialCharterType,
  validatePrivateCustomInquiry,
} from '../../utils/privateCustomBooking';
import {
  Sparkles,
  Send,
  MessageCircle,
  ArrowLeft,
  Check,
  Loader2,
  Info,
  AlertCircle,
  Anchor,
} from 'lucide-react';

interface PrivateCustomFlowProps {
  currentLang: Language;
  onBackToSelector: () => void;
  initialCharterType?: string | null;
}

export const PrivateCustomFlow: React.FC<PrivateCustomFlowProps> = ({
  currentLang,
  onBackToSelector,
  initialCharterType,
}) => {
  const isEs = currentLang === 'es';
  const panamaToday = getPanamaTodayDateISO();

  const [step, setStep] = useState<'form' | 'submitted'>('form');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [assignedBookingRef, setAssignedBookingRef] = useState<string>('');

  const submittingRef = useRef<boolean>(false);
  const idempotencyTrackerRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  // Form State
  const [charterType, setCharterType] = useState<CharterTypeId>(() =>
    resolveInitialCharterType(initialCharterType)
  );

  // Catamaran specific states
  const [catamaranSubtype, setCatamaranSubtype] = useState<CatamaranSubtype>('overnight');
  const [datePreference, setDatePreference] = useState<DatePreferenceType>('exact');
  const [arrivalDate, setArrivalDate] = useState<string>('');
  const [departureDate, setDepartureDate] = useState<string>('');
  const [targetDates, setTargetDates] = useState<string>('');
  const [adults, setAdults] = useState<number>(2);
  const [children, setChildren] = useState<number>(0);
  const [childAges, setChildAges] = useState<number[]>([]);
  const [estimatedGroupSize, setEstimatedGroupSize] = useState<boolean>(false);
  const [groundTransport, setGroundTransport] = useState<GroundTransportOption>('shared-4x4');
  const [hotelPickupAddress, setHotelPickupAddress] = useState<string>('');
  const [boatTransferOption, setBoatTransferOption] = useState<BoatTransferOption>('shared-boat');
  const [countryCode, setCountryCode] = useState<string>('+507');
  const [interests, setInterests] = useState<string[]>(['navigating', 'remote-islands', 'relaxation']);
  const [fullName, setFullName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [termsAccepted, setTermsAccepted] = useState<boolean>(false);
  const [formErrors, setFormErrors] = useState<{ [key: string]: string }>({});

  useEffect(() => {
    if (initialCharterType) {
      setCharterType(resolveInitialCharterType(initialCharterType));
    }
  }, [initialCharterType]);

  useEffect(() => {
    if (charterType === 'catamaran') {
      setInterests(['navigating', 'remote-islands', 'relaxation']);
    } else {
      setInterests(['snorkeling', 'relaxation']);
    }
  }, [charterType]);

  useEffect(() => {
    setChildAges((prev) => {
      if (children === 0) return [];
      const next = [...prev];
      if (next.length < children) {
        while (next.length < children) next.push(8);
      } else if (next.length > children) {
        next.length = children;
      }
      return next;
    });
  }, [children]);

  const generalInterests = [
    { id: 'relaxation', label: isEs ? 'Playas tranquilas & descanso' : 'Quiet beaches & relaxation' },
    { id: 'snorkeling', label: isEs ? 'Snorkel en arrecifes y barcos hundidos' : 'Reef & shipwreck snorkeling' },
    { id: 'culture', label: isEs ? 'Visita cultural a comunidad Guna' : 'Authentic Guna village cultural visit' },
    { id: 'sailing', label: isEs ? 'Navegación a vela en mar abierto' : 'Open-sea sailing & secluded atolls' },
    { id: 'seafood', label: isEs ? 'Almuerzo especial de langosta fresca' : 'Fresh lobster & seafood experience' },
  ];

  const catamaranInterestsList = [
    { id: 'navigating', label: isEs ? 'Navegar entre islas y atolones' : 'Navigating between islands' },
    { id: 'remote-islands', label: isEs ? 'Explorar islas remotas y menos visitadas en Guna Yala' : 'Exploring remote, less-visited islands in Guna Yala' },
    { id: 'gourmet', label: isEs ? 'Gastronomía a bordo / mariscos frescos' : 'Onboard dining / fresh seafood' },
    { id: 'snorkeling', label: isEs ? 'Snorkel y actividades acuáticas' : 'Snorkeling & water activities' },
    { id: 'relaxation', label: isEs ? 'Descanso y tomar el sol en cubiertas' : 'Relaxation & sunbathing' },
  ];

  const activeInterests = charterType === 'catamaran' ? catamaranInterestsList : generalInterests;

  const clearFieldError = (key: string) => {
    setFormErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSubmitError(null);
  };

  const toggleInterest = (id: string) => {
    setInterests((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  const scrollErrorIntoView = () => {
    setTimeout(() => {
      errorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 30);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;

    const validation = validatePrivateCustomInquiry({
      charterType,
      catamaranSubtype,
      datePreference,
      arrivalDate,
      departureDate,
      fullName,
      email,
      countryCode,
      phone,
      targetDate: targetDates,
      adults,
      children,
      childAges,
      groundTransport,
      hotelPickupAddress,
      termsAccepted,
      customerLanguage: currentLang,
      todayISO: getPanamaTodayDateISO(),
    });

    setFormErrors(validation.fieldErrors);
    if (!validation.valid) {
      setSubmitError(validation.summaryError);
      scrollErrorIntoView();
      return;
    }

    const draftWithoutKey = {
      charterType,
      catamaranSubtype: charterType === 'catamaran' ? catamaranSubtype : undefined,
      datePreference: charterType === 'catamaran' ? datePreference : undefined,
      arrivalDate: charterType === 'catamaran' && catamaranSubtype === 'overnight' ? arrivalDate : undefined,
      departureDate: charterType === 'catamaran' && catamaranSubtype === 'overnight' ? departureDate : undefined,
      customerName: fullName,
      customerEmail: email,
      countryCode,
      customerPhone: phone,
      targetDate: charterType === 'catamaran' && catamaranSubtype === 'overnight' ? arrivalDate : targetDates,
      adults,
      children,
      childAges: charterType === 'catamaran' ? childAges : undefined,
      estimatedGroupSize: charterType === 'catamaran' ? estimatedGroupSize : undefined,
      groundTransport: charterType === 'catamaran' ? groundTransport : undefined,
      hotelPickupAddress: charterType === 'catamaran' ? hotelPickupAddress : undefined,
      boatTransferOption: charterType === 'catamaran' ? boatTransferOption : undefined,
      interests,
      message,
      termsAccepted,
      customerLanguage: currentLang,
    };

    const fingerprint = computePrivateCustomDraftFingerprint(draftWithoutKey);
    if (!idempotencyTrackerRef.current || idempotencyTrackerRef.current.fingerprint !== fingerprint) {
      idempotencyTrackerRef.current = {
        fingerprint,
        key: bookingRequestService.generateIdempotencyKey(),
      };
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const payload = buildPrivateCustomBookingRequestPayload({
        ...draftWithoutKey,
        idempotencyKey: idempotencyTrackerRef.current.key,
      });

      const result = await bookingRequestService.submitBookingRequest(payload);

      if (result.success && result.bookingReference) {
        setAssignedBookingRef(result.bookingReference);
        setStep('submitted');
      } else {
        setSubmitError(
          result.error ||
            (isEs
              ? 'No pudimos enviar la solicitud en este momento. Por favor intente de nuevo o contáctenos por WhatsApp.'
              : 'Error submitting request. Please try again or reach us directly on WhatsApp.')
        );
        scrollErrorIntoView();
      }
    } catch (err: any) {
      console.error('[PrivateCustomFlow Error] Submission failed:', err);
      setSubmitError(
        err?.message ||
          (isEs
            ? 'Error al enviar la solicitud. Intente de nuevo.'
            : 'Error submitting request. Please try again.')
      );
      scrollErrorIntoView();
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const selectedCharterTitle = getCharterTitle(charterType, currentLang);

  const getWhatsappText = () =>
    buildPrivateCustomWhatsappText({
      charterType,
      catamaranSubtype: charterType === 'catamaran' ? catamaranSubtype : undefined,
      datePreference: charterType === 'catamaran' ? datePreference : undefined,
      arrivalDate: charterType === 'catamaran' && catamaranSubtype === 'overnight' ? arrivalDate : undefined,
      departureDate: charterType === 'catamaran' && catamaranSubtype === 'overnight' ? departureDate : undefined,
      customerLanguage: currentLang,
      targetDate: charterType === 'catamaran' && catamaranSubtype === 'overnight' ? arrivalDate : targetDates,
      adults,
      children,
      childAges: charterType === 'catamaran' ? childAges : undefined,
      groundTransport: charterType === 'catamaran' ? groundTransport : undefined,
      hotelPickupAddress: charterType === 'catamaran' ? hotelPickupAddress : undefined,
      boatTransferOption: charterType === 'catamaran' ? boatTransferOption : undefined,
      interests,
      message,
    });

  const totalGuestsIncludingSubmitter = adults + children;

  return (
    <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      {/* Top Header & Breadcrumb */}
      <div className="flex items-center justify-between gap-4 mb-6 pb-4 border-b border-[#e5dccb]">
        <button
          type="button"
          onClick={onBackToSelector}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#06121e] uppercase tracking-[0.14em] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{isEs ? 'Volver a Opciones' : 'Back to Options'}</span>
        </button>

        <div className="text-right">
          <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#0f766e]">
            {isEs ? 'Servicio Privado Exclusivo' : 'Private Custom Charter'}
          </div>
          <div className="text-xs text-[#64748b]">
            {isEs ? 'Diseño de Itinerario con Petra' : 'Itinerary Design with Petra'}
          </div>
        </div>
      </div>

      {step === 'form' && (
        <div className="space-y-6 animate-fadeIn">
          <div className="text-center max-w-2xl mx-auto mb-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0f766e]/10 text-[#0f766e] text-[11px] font-mono uppercase tracking-[0.2em] mb-3">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isEs ? 'Experiencias a Medida' : 'Bespoke Charters'}</span>
            </div>
            <h3 className="text-2xl sm:text-3xl font-display font-light text-[#06121e]">
              {isEs ? 'Diseñe su Viaje Privado en Guna Yala' : 'Plan Your Private Guna Yala Experience'}
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] font-light mt-1 max-w-lg mx-auto leading-relaxed">
              {isEs
                ? 'Para grupos privados, familias o veleros exclusivos. Petra estructura su itinerario personalizado y coordina los mejores capitanes y cayos.'
                : 'For private parties, families, or private yachts. Petra designs your custom schedule with trusted Guna captains and remote islands.'}
            </p>
          </div>

          <form
            noValidate
            onSubmit={handleSubmit}
            className="bg-white p-6 sm:p-8 rounded-3xl border border-[#e2d8c5] shadow-sm max-w-2xl mx-auto space-y-6"
          >
            {/* Step 1: What type of experience */}
            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-3">
                {isEs ? '1. ¿Qué tipo de experiencia privada busca?' : '1. What type of private experience are you planning?'}
              </label>
              <div className="space-y-2.5">
                {CHARTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setCharterType(opt.id)}
                    className={`w-full p-3.5 rounded-2xl border text-left transition-all flex items-start gap-3 cursor-pointer ${
                      charterType === opt.id
                        ? 'bg-[#f0fdfa] border-[#0f766e] ring-1 ring-[#0f766e]'
                        : 'bg-[#faf8f5] border-[#e2d8c5] hover:border-[#0f766e]'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                        charterType === opt.id ? 'border-[#0f766e] bg-[#0f766e] text-white' : 'border-[#cbd5e1]'
                      }`}
                    >
                      {charterType === opt.id && <Check className="w-3 h-3" />}
                    </div>
                    <div>
                      <div className="text-xs sm:text-sm font-semibold text-[#06121e]">{opt.title[currentLang]}</div>
                      <div className="text-xs text-[#64748b] font-light">{opt.desc[currentLang]}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Catamaran Specific Options if Catamaran Charter selected */}
            {charterType === 'catamaran' && (
              <div className="p-4 bg-[#f0fdfa]/60 border border-[#ccfbf1] rounded-2xl space-y-4 animate-fadeIn">
                <div className="flex items-center gap-2 text-[#0f766e] font-semibold text-xs uppercase tracking-wider">
                  <Anchor className="w-4 h-4" />
                  <span>{isEs ? 'Configuración de Catamarán' : 'Catamaran Charter Details'}</span>
                </div>

                {/* Charter Subtype */}
                <div>
                  <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-2">
                    {isEs ? 'Modalidad de Chárter:' : 'Charter Subtype:'}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCatamaranSubtype('overnight')}
                      className={`p-3 rounded-xl border text-left text-xs transition-all cursor-pointer ${
                        catamaranSubtype === 'overnight'
                          ? 'bg-[#0f766e] text-white border-[#0f766e] font-medium'
                          : 'bg-white text-[#475569] border-[#cbd5e1] hover:border-[#0f766e]'
                      }`}
                    >
                      <div className="font-bold">{isEs ? 'Chárter Nocturno (Recomendado)' : 'Overnight Charter (Recommended)'}</div>
                      <div className="text-[11px] opacity-90">{isEs ? 'Mínimo 2 días / 1 noche' : 'Minimum 2 days / 1 night'}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCatamaranSubtype('day-charter')}
                      className={`p-3 rounded-xl border text-left text-xs transition-all cursor-pointer ${
                        catamaranSubtype === 'day-charter'
                          ? 'bg-[#0f766e] text-white border-[#0f766e] font-medium'
                          : 'bg-white text-[#475569] border-[#cbd5e1] hover:border-[#0f766e]'
                      }`}
                    >
                      <div className="font-bold">{isEs ? 'Chárter de Día Excepcional' : 'Exceptional Day Charter'}</div>
                      <div className="text-[11px] opacity-90">{isEs ? 'Duración de 1 día (Sujeto a disponibilidad)' : '1 day duration (Subject to availability)'}</div>
                    </button>
                  </div>
                </div>

                {/* Ground Transportation Options */}
                <div>
                  <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-2">
                    {isEs ? 'Transporte Terrestre 4x4 desde Ciudad de Panamá:' : 'Ground Transportation from Panama City:'}
                  </label>
                  <div className="space-y-2">
                    {[
                      { id: 'shared-4x4', label: isEs ? 'Transporte compartido 4x4 ida y vuelta (recogida en el hotel incluida)' : 'Shared 4x4 round-trip from Panama City (hotel pickup included)' },
                      { id: 'private-4x4', label: isEs ? 'Traslado privado en vehículo 4x4 exclusivo ida y vuelta (recogida en el hotel incluida)' : 'Private dedicated 4x4 SUV round-trip transfer from Panama City (hotel pickup included)' },
                      { id: 'self-arranged', label: isEs ? 'Organizado por su cuenta / conduciendo su propio 4x4 ida y vuelta al puerto' : 'Self-arranged / driving own 4x4 round-trip to Cartí port' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setGroundTransport(opt.id as GroundTransportOption)}
                        className={`w-full p-2.5 rounded-xl border text-left text-xs transition-all flex items-center gap-2.5 cursor-pointer ${
                          groundTransport === opt.id
                            ? 'bg-white border-[#0f766e] text-[#0f766e] font-medium shadow-2xs'
                            : 'bg-white/60 border-[#cbd5e1] text-[#475569]'
                        }`}
                      >
                        <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${groundTransport === opt.id ? 'border-[#0f766e] bg-[#0f766e] text-white' : 'border-[#cbd5e1]'}`}>
                          {groundTransport === opt.id && <Check className="w-2.5 h-2.5" />}
                        </div>
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>

                  {/* Hotel Pickup Address Input (Strictly Optional) */}
                  {(groundTransport === 'shared-4x4' || groundTransport === 'private-4x4') && (
                    <div className="mt-2.5">
                      <input
                        type="text"
                        placeholder={isEs ? 'Nombre del hotel o alojamiento en Ciudad de Panamá' : 'Hotel name or accommodation details in Panama City'}
                        value={hotelPickupAddress}
                        onChange={(e) => setHotelPickupAddress(e.target.value)}
                        className="w-full px-3.5 py-2 text-xs rounded-xl border border-[#cbd5e1] bg-white focus:outline-none focus:border-[#0f766e]"
                      />
                      <p className="text-[10px] text-[#64748b] mt-1">
                        {isEs ? 'Indique los datos de su hotel o alojamiento si ya los conoce. Si todavía no ha reservado su alojamiento, puede proporcionar esta información más adelante.' : 'Please provide your hotel or accommodation details if already known. If you have not booked your accommodation yet, you can provide this information later.'}
                      </p>
                    </div>
                  )}
                </div>

                {/* Boat Transfer Options */}
                <div>
                  <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-2">
                    {isEs ? 'Traslado en Lancha desde el Puerto de Cartí:' : 'Port Boat Transfer to Catamaran:'}
                  </label>
                  <div className="space-y-2">
                    {[
                      { id: 'shared-boat', label: isEs ? 'Lancha compartida (puede incluir paradas en otros catamaranes y mayor tiempo de traslado)' : 'Shared motorboat transfer from Cartí port with intermediate stops at other catamarans and longer transfer times' },
                      { id: 'private-boat', label: isEs ? 'Lancha rápida privada y directa desde el puerto al catamarán' : 'Private dedicated speedboat transfer straight from Cartí port to your catamaran' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBoatTransferOption(opt.id as BoatTransferOption)}
                        className={`w-full p-2.5 rounded-xl border text-left text-xs transition-all flex items-center gap-2.5 cursor-pointer ${
                          boatTransferOption === opt.id
                            ? 'bg-white border-[#0f766e] text-[#0f766e] font-medium shadow-2xs'
                            : 'bg-white/60 border-[#cbd5e1] text-[#475569]'
                        }`}
                      >
                        <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${boatTransferOption === opt.id ? 'border-[#0f766e] bg-[#0f766e] text-white' : 'border-[#cbd5e1]'}`}>
                          {boatTransferOption === opt.id && <Check className="w-2.5 h-2.5" />}
                        </div>
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Catamaran Photo Discreet Caption */}
                <p className="text-[11px] text-[#0f766e] italic">
                  {isEs ? '* Imagen ilustrativa que muestra la clase estándar de catamarán operada en San Blas.' : '* Illustrative image showing standard catamaran class operated in San Blas.'}
                </p>
              </div>
            )}

            {/* Step 2: Dates & Group with Distinct Date Preference */}
            <div className="space-y-4 pt-2 border-t border-[#f1f5f9]">
              <label className="block text-xs font-mono uppercase tracking-wider text-[#475569]">
                {isEs ? '2. Fechas de Viaje y Viajeros' : '2. Travel Dates & Travelers'}
              </label>

              {/* Date Preference Selector for Catamaran */}
              {charterType === 'catamaran' && (
                <div className="grid grid-cols-3 gap-2 pb-2">
                  {[
                    { id: 'exact', label: isEs ? 'Fechas exactas' : 'Exact dates' },
                    { id: 'flexible', label: isEs ? 'Fechas flexibles' : 'Specific flexible dates' },
                    { id: 'undecided', label: isEs ? 'Por definir (Sin fecha)' : 'Undecided / No date yet' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDatePreference(opt.id as DatePreferenceType)}
                      className={`p-2 rounded-xl border text-center text-xs transition-all cursor-pointer ${
                        datePreference === opt.id
                          ? 'bg-[#0f766e] text-white border-[#0f766e] font-medium'
                          : 'bg-[#faf8f5] text-[#475569] border-[#cbd5e1] hover:border-[#0f766e]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {(charterType !== 'catamaran' || datePreference !== 'undecided') && (
                <>
                  {charterType === 'catamaran' && catamaranSubtype === 'overnight' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[11px] font-medium text-[#64748b] mb-1">
                          {isEs ? 'Fecha de Llegada (Check-in) *' : 'Arrival Date (Check-in) *'}
                        </label>
                        <input
                          type="date"
                          min={panamaToday}
                          value={arrivalDate}
                          onChange={(e) => {
                            setArrivalDate(e.target.value);
                            clearFieldError('dates');
                          }}
                          className={`w-full px-4 py-2.5 text-sm rounded-xl border ${
                            formErrors.dates ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                          } focus:outline-none focus:border-[#0f766e]`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-[#64748b] mb-1">
                          {isEs ? 'Fecha de Salida (Check-out) *' : 'Departure Date (Check-out) *'}
                        </label>
                        <input
                          type="date"
                          min={arrivalDate || panamaToday}
                          value={departureDate}
                          onChange={(e) => {
                            setDepartureDate(e.target.value);
                            clearFieldError('dates');
                          }}
                          className={`w-full px-4 py-2.5 text-sm rounded-xl border ${
                            formErrors.dates ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                          } focus:outline-none focus:border-[#0f766e]`}
                        />
                      </div>
                      {formErrors.dates && (
                        <p className="text-xs text-red-600 sm:col-span-2 mt-1">{formErrors.dates}</p>
                      )}
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-medium text-[#64748b] mb-1">
                        {isEs ? 'Fecha Preferida de Viaje' : 'Target Travel Date'}
                      </label>
                      <input
                        type="date"
                        min={panamaToday}
                        value={targetDates}
                        onChange={(e) => {
                          setTargetDates(e.target.value);
                          clearFieldError('targetDate');
                        }}
                        className={`w-full px-4 py-2.5 text-sm rounded-xl border ${
                          formErrors.targetDate ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                        } focus:outline-none focus:border-[#0f766e]`}
                      />
                      {formErrors.targetDate && (
                        <p className="text-xs text-red-600 mt-1">{formErrors.targetDate}</p>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* Travelers Selection & Total Guest Count Display */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div className="p-3 bg-[#faf8f5] rounded-xl border border-[#e2d8c5] flex items-center justify-between text-xs">
                  <span>{isEs ? 'Adultos:' : 'Adults:'}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setAdults((p) => Math.max(1, p - 1));
                        clearFieldError('travelers');
                      }}
                      className="w-6 h-6 rounded bg-white border border-[#cbd5e1] cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-6 text-center font-bold">{adults}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setAdults((p) => Math.min(50, p + 1));
                        clearFieldError('travelers');
                      }}
                      className="w-6 h-6 rounded bg-white border border-[#cbd5e1] cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="p-3 bg-[#faf8f5] rounded-xl border border-[#e2d8c5] flex items-center justify-between text-xs">
                  <span>{isEs ? 'Niños:' : 'Children:'}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setChildren((p) => Math.max(0, p - 1));
                        clearFieldError('travelers');
                      }}
                      className="w-6 h-6 rounded bg-white border border-[#cbd5e1] cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-6 text-center font-bold">{children}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setChildren((p) => Math.min(50, p + 1));
                        clearFieldError('travelers');
                      }}
                      className="w-6 h-6 rounded bg-white border border-[#cbd5e1] cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {/* Total Guest Count & Bilingual Instruction */}
              <div className="p-3 bg-[#f0fdfa] border border-[#ccfbf1] rounded-xl text-xs text-[#0f766e] space-y-1">
                <div className="flex items-center justify-between font-medium">
                  <span>{isEs ? 'Total de Pasajeros:' : 'Total Guests:'}</span>
                  <span className="font-mono font-bold text-sm">{adults + children} ({adults} {isEs ? 'Adultos' : 'Adults'}, {children} {isEs ? 'Niños' : 'Children'})</span>
                </div>
                <p className="text-[11px] text-[#047857] italic">
                  {isEs ? 'Por favor, inclúyete en el número total de pasajeros.' : 'Please include yourself in the guest count.'}
                </p>
              </div>

              {/* Estimated Group Size Checkbox for Catamaran */}
              {charterType === 'catamaran' && (
                <label className="flex items-center gap-2 text-xs text-[#475569] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={estimatedGroupSize}
                    onChange={(e) => setEstimatedGroupSize(e.target.checked)}
                    className="rounded border-[#cbd5e1] text-[#0f766e] focus:ring-[#0f766e]"
                  />
                  <span>{isEs ? 'Tamaño de grupo estimado (números exactos se finalizarán con el conserje)' : 'Estimated group size (exact numbers to be finalized with our concierge)'}</span>
                </label>
              )}

              {/* Dynamic Child Ages Inputs */}
              {children > 0 && (
                <div className="p-3 bg-[#faf8f5] rounded-xl border border-[#e2d8c5] space-y-2 animate-fadeIn">
                  <div className="text-xs font-medium text-[#475569]">
                    {isEs ? 'Edades de los niños:' : 'Ages of children:'}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {childAges.map((age, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <span className="text-[11px] text-[#64748b]">#{idx + 1}:</span>
                        <input
                          type="number"
                          min="0"
                          max="17"
                          value={age}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10) || 0;
                            setChildAges((prev) => {
                              const next = [...prev];
                              next[idx] = val;
                              return next;
                            });
                          }}
                          className="w-full px-2.5 py-1 text-xs rounded border border-[#cbd5e1] bg-white text-center"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {formErrors.travelers && <p className="text-xs text-red-600 mt-1">{formErrors.travelers}</p>}
            </div>

            {/* Step 3: Interests */}
            <div className="pt-2 border-t border-[#f1f5f9]">
              <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-2">
                {isEs ? '3. Intereses y Preferencias' : '3. Interests & Priorities'}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {activeInterests.map((item) => {
                  const isChecked = interests.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => toggleInterest(item.id)}
                      className={`p-2.5 rounded-xl border text-left text-xs transition-all flex items-center gap-2 cursor-pointer ${
                        isChecked
                          ? 'bg-[#f0fdfa] border-[#0f766e] text-[#0f766e] font-medium'
                          : 'bg-[#faf8f5] border-[#e2d8c5] text-[#475569]'
                      }`}
                    >
                      <div
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          isChecked ? 'bg-[#0f766e] border-[#0f766e] text-white' : 'border-[#cbd5e1]'
                        }`}
                      >
                        {isChecked && <Check className="w-3 h-3" />}
                      </div>
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 4: Contact Information with Explicit Country Code Selection */}
            <div className="space-y-4 pt-2 border-t border-[#f1f5f9]">
              <label className="block text-xs font-mono uppercase tracking-wider text-[#475569] mb-1">
                {isEs ? '4. Información de Contacto' : '4. Contact Information'}
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <input
                    type="text"
                    placeholder={isEs ? 'Su Nombre Completo *' : 'Your Full Name *'}
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      clearFieldError('fullName');
                    }}
                    className={`w-full px-4 py-2.5 text-sm rounded-xl border ${
                      formErrors.fullName ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                    } focus:outline-none focus:border-[#0f766e]`}
                  />
                  {formErrors.fullName && <p className="text-xs text-red-600 mt-1">{formErrors.fullName}</p>}
                </div>

                <div>
                  <input
                    type="email"
                    placeholder={isEs ? 'Correo Electrónico *' : 'Email Address *'}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearFieldError('email');
                    }}
                    className={`w-full px-4 py-2.5 text-sm rounded-xl border ${
                      formErrors.email ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                    } focus:outline-none focus:border-[#0f766e]`}
                  />
                  {formErrors.email && <p className="text-xs text-red-600 mt-1">{formErrors.email}</p>}
                </div>
              </div>

              {/* Explicit Country Code Selection & Phone */}
              <div className="flex gap-2">
                <div className="w-44">
                  <CountryCodeSelector
                    value={countryCode}
                    onChange={setCountryCode}
                    currentLang={currentLang}
                  />
                </div>

                <div className="flex-1">
                  <input
                    type="tel"
                    placeholder={isEs ? 'Número de WhatsApp / Móvil *' : 'WhatsApp / Mobile Number *'}
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      clearFieldError('phone');
                    }}
                    className={`w-full px-4 py-2.5 text-sm rounded-xl border ${
                      formErrors.phone ? 'border-red-400 bg-red-50/30' : 'border-[#cbd5e1] bg-[#faf8f5]'
                    } focus:outline-none focus:border-[#0f766e]`}
                  />
                </div>
              </div>
              {formErrors.phone && <p className="text-xs text-red-600 mt-1">{formErrors.phone}</p>}

              <div>
                <textarea
                  rows={3}
                  placeholder={
                    isEs
                      ? 'Cuéntenos más sobre su viaje, horarios deseados o requisitos particulares...'
                      : 'Tell us more about your ideal trip, timing, or special requests...'
                  }
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full px-4 py-2.5 text-sm rounded-xl border border-[#cbd5e1] bg-[#faf8f5] focus:outline-none focus:border-[#0f766e]"
                />
              </div>
            </div>

            {/* Terms & Conditions Agreement */}
            <div>
              <div
                className={`flex items-start gap-2.5 p-3.5 rounded-xl text-xs text-[#334155] border ${
                  formErrors.termsAccepted ? 'bg-red-50/40 border-red-400' : 'bg-[#FAF8F5] border-[#E2D8C5]'
                }`}
              >
                <input
                  type="checkbox"
                  id="private-charter-terms"
                  checked={termsAccepted}
                  onChange={(e) => {
                    setTermsAccepted(e.target.checked);
                    clearFieldError('termsAccepted');
                  }}
                  className="mt-0.5 rounded border-[#C8AC75] text-[#061815] focus:ring-[#061815] cursor-pointer"
                />
                <label htmlFor="private-charter-terms" className="cursor-pointer select-none leading-relaxed">
                  {isEs ? (
                    <>
                      Entiendo que esto es una solicitud de cotización personalizada y acepto los{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          window.dispatchEvent(new CustomEvent('open-terms', { detail: 'overnight' }));
                        }}
                        className="text-[#061815] font-semibold underline hover:text-[#0f766e]"
                      >
                        Términos y Condiciones
                      </button>{' '}
                      para reservas privadas. *
                    </>
                  ) : (
                    <>
                      I understand this is a custom quotation request and agree to the{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          window.dispatchEvent(new CustomEvent('open-terms', { detail: 'overnight' }));
                        }}
                        className="text-[#061815] font-semibold underline hover:text-[#0f766e]"
                      >
                        Terms &amp; Conditions
                      </button>{' '}
                      for private charters. *
                    </>
                  )}
                </label>
              </div>
              {formErrors.termsAccepted && (
                <p className="text-xs text-red-600 mt-1">{formErrors.termsAccepted}</p>
              )}
            </div>

            {/* Explicit Pre-Submission Notice */}
            <div className="p-3.5 bg-[#FEFCE8] border border-[#FEF08A] rounded-xl text-xs text-[#854D0E] flex items-start gap-2.5">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#A16207]" />
              <span className="leading-relaxed">
                {isEs
                  ? 'Su solicitud de chárter privado está sujeta a la verificación de disponibilidad y confirmación de itinerario por parte de Petra. Los detalles de pago se enviarán tras la verificación.'
                  : 'Your private charter request is subject to availability and custom itinerary confirmation by Petra. Payment details will be issued after availability check.'}
              </span>
            </div>

            {/* Inline Validation & Server Error Banner */}
            {submitError && (
              <div
                ref={errorBannerRef}
                role="alert"
                className="p-3.5 bg-red-50 border border-red-300 rounded-xl text-xs text-red-900 flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span className="font-medium leading-relaxed">{submitError}</span>
              </div>
            )}

            {/* Actions */}
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-4">
              <button
                type="button"
                onClick={onBackToSelector}
                className="text-xs font-medium uppercase tracking-[0.14em] text-[#64748b] hover:text-[#06121e] cursor-pointer"
              >
                {isEs ? 'Cancelar' : 'Cancel'}
              </button>

              <button
                type="submit"
                disabled={isSubmitting}
                className={`w-full sm:w-auto py-3.5 px-8 rounded-xl bg-[#06121e] hover:bg-[#0f766e] text-white text-xs uppercase tracking-[0.16em] font-medium transition-all flex items-center justify-center gap-2 shadow-sm ${
                  isSubmitting ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                    <span>{isEs ? 'Enviando Solicitud...' : 'Submitting Request...'}</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>{isEs ? 'Enviar Solicitud de Reserva Privada' : 'Submit Private Booking Request'}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {step === 'submitted' && (
        <div className="space-y-6 text-center max-w-xl mx-auto py-8 animate-fadeIn">
          <div className="w-16 h-16 rounded-full bg-[#0f766e]/10 text-[#0f766e] flex items-center justify-center mx-auto mb-4">
            <Check className="w-8 h-8" />
          </div>

          <h3 className="text-2xl sm:text-3xl font-display font-light text-[#06121e]">
            {isEs ? 'Solicitud Privada Recibida' : 'Custom Booking Request Received'}
          </h3>

          {assignedBookingRef && (
            <div className="inline-block bg-[#F1F5F9] border border-[#CBD5E1] text-[#0F172A] px-4 py-1.5 rounded-full font-mono font-bold text-sm tracking-wider shadow-xs">
              {isEs ? 'Código de Referencia:' : 'Booking Reference:'} {assignedBookingRef}
            </div>
          )}

          <p className="text-sm text-[#475569] font-light leading-relaxed">
            {isEs
              ? `¡Gracias, ${fullName}! Hemos recibido su solicitud para ${selectedCharterTitle}. Petra revisará su itinerario y le contactará con la propuesta confirmada.`
              : `Thank you, ${fullName}! Your private charter request for ${selectedCharterTitle} has been received. Petra will review availability and contact you with the tailored proposal.`}
          </p>

          <div className="p-5 bg-white rounded-2xl border border-[#e2d8c5] text-left text-xs space-y-2">
            <div className="font-semibold text-[#06121e] border-b border-[#f1f5f9] pb-2 flex justify-between items-center">
              <span>{isEs ? 'Detalles de la Solicitud:' : 'Inquiry Summary:'}</span>
              {assignedBookingRef && <span className="font-mono text-[11px] text-[#0f766e]">{assignedBookingRef}</span>}
            </div>
            <div><span className="text-[#64748b]">{isEs ? 'Tipo:' : 'Type:'}</span> {selectedCharterTitle}</div>
            <div><span className="text-[#64748b]">{isEs ? 'Fechas:' : 'Dates:'}</span> {charterType === 'catamaran' && datePreference === 'undecided' ? (isEs ? 'Flexibles / Por definir' : 'Flexible / Undecided') : charterType === 'catamaran' && catamaranSubtype === 'overnight' && arrivalDate && departureDate ? `${arrivalDate} al ${departureDate}` : targetDates || 'Flexible'}</div>
            <div><span className="text-[#64748b]">{isEs ? 'Total Huéspedes (incluyéndole):' : 'Total Guests (including yourself):'}</span> {totalGuestsIncludingSubmitter} ({adults} {isEs ? 'Adultos' : 'Adults'}, {children} {isEs ? 'Niños' : 'Children'})</div>
            <div><span className="text-[#64748b]">{isEs ? 'Contacto:' : 'Contact:'}</span> {email.trim().toLowerCase()} · {countryCode} {phone.trim()}</div>
          </div>

          {/* Direct WhatsApp Option */}
          <div className="p-5 bg-[#ecfdf5] border border-[#a7f3d0] rounded-2xl text-xs text-[#065f46] space-y-3">
            <p className="font-light">
              {isEs
                ? '¿Desea conversar directamente con Petra sobre esta solicitud privada? Envíela por WhatsApp con un solo clic:'
                : 'Want to discuss this private charter directly with Petra right now? Send it via WhatsApp with one click:'}
            </p>
            <a
              href={`https://wa.me/50764443649?text=${getWhatsappText()}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 py-2.5 px-6 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-medium shadow-sm transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              <span>{isEs ? 'Continuar en WhatsApp con Petra' : 'Continue on WhatsApp with Petra'}</span>
            </a>
          </div>

          <div className="pt-4">
            <button
              type="button"
              onClick={onBackToSelector}
              className="py-2.5 px-6 text-xs uppercase tracking-wider text-[#64748b] hover:text-[#06121e] cursor-pointer"
            >
              {isEs ? 'Volver al Inicio del Planificador' : 'Back to Experience Selection'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
