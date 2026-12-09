import React, { useEffect, useState } from 'react';
import { Language } from '../../types';
import {
  PackageRouteEntry,
  getPackageUrl,
  getPackagesByParentCategory,
} from '../../data/packageRoutes';
import { SharePackageButton } from '../SharePackageButton';
import {
  AuthoritativeTravelConfigState,
  useAuthoritativeTravelConfig,
} from '../../hooks/useAuthoritativeTravelConfig';
import { getDayTourPublicRateDisplay } from '../../services/seasonalPricingService';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bed,
  Calendar,
  Car,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Luggage,
  MapPin,
  MessageCircle,
  ShieldAlert,
  Ship,
  Sparkles,
  Utensils,
  X,
} from 'lucide-react';

export type PackageDetailTab = 'overview' | 'inclusions' | 'itinerary' | 'important';

interface PackageDetailContentProps {
  pkg: PackageRouteEntry;
  currentLang: Language;
  mode: 'standalone' | 'modal';
  titleId?: string;
  onBackToCategory: () => void;
  onBackToHome: () => void;
  onSwitchPackage: (targetPkg: PackageRouteEntry) => void;
  onBookPackage: () => void;
  onCloseModal?: () => void;
  travelConfigOverride?: Partial<AuthoritativeTravelConfigState>;
}

function getPackageItinerarySteps(
  pkg: PackageRouteEntry,
  isEs: boolean
): { time: string; title: string; desc: string }[] {
  if (pkg.id === 'day-tour-panama-city') {
    return isEs
      ? [
          {
            time: '5:00 AM',
            title: 'Salida desde Ciudad de Panamá',
            desc: 'Los clientes deben estar listos en su hotel, Airbnb o residencia a las 5:00 AM. La hora exacta de recogida se confirmará el día anterior al tour.',
          },
          {
            time: 'Mañana',
            title: 'Llegada a Puerto Cartí y Abordaje',
            desc: 'Llegada al puerto de San Blas (Cartí), registro en el puesto de control comarcal con pasaporte físico original y abordaje en la lancha para iniciar la aventura compartida.',
          },
          {
            time: 'Durante el Día',
            title: 'Islas de San Blas, Almuerzo Típico y Piscina Natural',
            desc: 'Excursión compartida en lancha visitando dos islas tropicales, baño en la famosa Piscina Natural, almuerzo típico de la isla con una bebida incluida, equipo de snorkel y guía local guna.',
          },
          {
            time: '3:00 PM – 3:30 PM',
            title: 'Regreso en Lancha a Puerto Cartí',
            desc: 'La lancha regresa al puerto de Cartí aproximadamente a las 3:00–3:30 PM, donde el transporte 4x4 compartido estará listo para el viaje de regreso.',
          },
          {
            time: '7:00 PM – 8:00 PM',
            title: 'Llegada Estimada a Ciudad de Panamá',
            desc: 'La llegada estimada a su alojamiento en Ciudad de Panamá es entre las 7:00 PM y las 8:00 PM.',
          },
        ]
      : [
          {
            time: '5:00 AM',
            title: 'Departure from Panama City',
            desc: 'Customers should be ready at their hotel, Airbnb or residence at 5:00 AM. Exact pickup time will be confirmed the day before the tour.',
          },
          {
            time: 'Morning',
            title: 'Arrival at Cartí Port & Boat Boarding',
            desc: 'Checkpoint check-in with original physical passport, arrival at San Blas Port (Cartí), boat boarding, and beginning of the shared island-hopping adventure.',
          },
          {
            time: 'During the Day',
            title: 'Island Hopping, Typical Lunch & Natural Pool',
            desc: 'Shared island-hopping boat tour visiting two islands, swimming at the famous Natural Pool, enjoying a typical island lunch with one drink included, snorkeling equipment, and local Guna guide.',
          },
          {
            time: '3:00 PM – 3:30 PM',
            title: 'Boat Return to Cartí Port',
            desc: 'The boat returns to Cartí Port at approximately 3:00–3:30 PM, connecting to your shared 4x4 transport.',
          },
          {
            time: '7:00 PM – 8:00 PM',
            title: 'Expected Arrival in Panama City',
            desc: 'Expected arrival at your accommodation in Panama City is between 7:00 PM and 8:00 PM.',
          },
        ];
  }

  if (pkg.id === 'day-tour-port') {
    return isEs
      ? [
          {
            time: '8:30 AM',
            title: 'Encuentro Directo en Puerto Cartí',
            desc: 'Presentarse con pasaporte físico original en el muelle de Puerto Cartí para el registro y abordaje de la lancha compartida (no incluye transporte terrestre 4x4).',
          },
          {
            time: 'Durante el Día',
            title: 'Islas de San Blas, Almuerzo Típico y Piscina Natural',
            desc: 'Excursión compartida en lancha visitando dos islas paradisíacas, parada en la Piscina Natural, almuerzo típico de la isla con una bebida no alcohólica, equipo de snorkel y guía local guna.',
          },
          {
            time: '3:00 PM – 3:30 PM',
            title: 'Regreso a Puerto Cartí',
            desc: 'Desembarque en Puerto Cartí aproximadamente a las 3:00–3:30 PM con su capitán guna.',
          },
        ]
      : [
          {
            time: '8:30 AM',
            title: 'Meet Directly at Cartí Port',
            desc: 'Check in at Cartí Port dock with your original physical passport and board the shared Guna motorboat (4x4 overland transport excluded).',
          },
          {
            time: 'During the Day',
            title: 'Island Hopping, Typical Lunch & Natural Pool',
            desc: 'Shared boat excursion visiting two paradise islands, swimming at the shallow Natural Pool sandbank, typical island lunch with beverage, snorkel gear, and local Guna guide.',
          },
          {
            time: '3:00 PM – 3:30 PM',
            title: 'Return to Cartí Port',
            desc: 'Return motorboat arrival back at Cartí Port dock at approximately 3:00–3:30 PM.',
          },
        ];
  }

  if (pkg.parentCategory === 'sailing') {
    return isEs
      ? [
          {
            time: 'Día 1 · Embarque',
            title: 'Recepción y Primer Fondeo',
            desc: 'Traslado al puerto (coordinado bajo solicitud), abordaje en dinghy y primer fondeo en laguna protegida.',
          },
          {
            time: 'Días Intermedios',
            title: 'Cayos Holandeses, Coco Bandero y Arrecifes',
            desc: 'Navegación a vela entre atolones exteriores, snorkel profundo, paddleboard (SUP) y comidas preparadas a bordo.',
          },
          {
            time: 'Día Final · Desembarque',
            title: 'Desayuno en Cubierta y Retorno',
            desc: 'Último baño matutino en el Caribe, navegación de vuelta a puerto Cartí y traslado de regreso.',
          },
        ]
      : [
          {
            time: 'Day 1 · Embarkation',
            title: 'Welcome Aboard & First Anchorage',
            desc: 'Port check-in (4x4 transfer coordinated upon request), dinghy transfer to your vessel, and sail to a calm turquoise cay.',
          },
          {
            time: 'Intermediate Days',
            title: 'Cayos Holandeses, Coco Bandero & Outer Reefs',
            desc: 'Wind-powered cruising across untouched outer atolls with full board meals, deep-wall snorkeling, and paddleboards.',
          },
          {
            time: 'Final Day · Return',
            title: 'Breakfast on Deck & Port Transit',
            desc: 'Final morning swim, sail back toward Cartí Port, and return ground logistics to Panama City.',
          },
        ];
  }

  return isEs
    ? [
        {
          time: 'Día 1 · Mañana',
          title: 'Traslado 4x4, Bote y Llegada a la Isla',
          desc: 'Salida 5:00 AM en 4x4 desde Ciudad de Panamá, llegada a Puerto Cartí y navegación en lancha hacia su isla anfitriona (~10:00 AM).',
        },
        {
          time: 'Día 1 · Tarde y Noche',
          title: 'Almuerzo, Excursión en Bote y Cena Bajo las Estrellas',
          desc: 'Almuerzo de bienvenida, paseo en bote a arrecifes cercanos y cena isleña tradicional junto al mar.',
        },
        {
          time: 'Días Completos',
          title: 'Desconexión y Excursiones Diarias',
          desc: 'Plan de 3 comidas diarias y excursiones guiadas en bote a cayos vecinos, Piscina Natural y arrecifes.',
        },
        {
          time: 'Día de Salida',
          title: 'Desayuno y Retorno',
          desc: 'Desayuno isleño y salida matutina hacia Puerto Cartí (late checkout opcional con almuerzo disponible por $35 p/p).',
        },
      ]
    : [
        {
          time: 'Day 1 · Morning',
          title: '4x4 Drive, Motorboat & Island Check-In',
          desc: '5:00 AM 4x4 pickup in Panama City, Cartí Port transfer, and motorboat arrival on your host island around 10:00 AM.',
        },
        {
          time: 'Day 1 · Afternoon & Night',
          title: 'Lunch, Reef Excursion & Starlit Dinner',
          desc: 'Fresh lunch on arrival, afternoon boat hop to coral reefs, and family-style Caribbean dinner.',
        },
        {
          time: 'Full Island Days',
          title: 'All Meals & Daily Guided Boat Trips',
          desc: 'Three fresh meals per full day plus daily boat excursions to neighboring cays and starfish sandbanks.',
        },
        {
          time: 'Departure Day',
          title: 'Morning Breakfast & Return Transfer',
          desc: 'Breakfast and morning boat return to Cartí Port (optional afternoon late checkout with extra lunch available for $35/pax).',
        },
      ];
}

export const PackageDetailContent: React.FC<PackageDetailContentProps> = ({
  pkg,
  currentLang,
  mode,
  titleId,
  onBackToCategory,
  onBackToHome,
  onSwitchPackage,
  onBookPackage,
  onCloseModal,
  travelConfigOverride,
}) => {
  const isEs = currentLang === 'es';
  const [activeTab, setActiveTab] = useState<PackageDetailTab>('overview');
  const travelConfig = useAuthoritativeTravelConfig({
    loadPricing: pkg.parentCategory === 'day-trips',
    loadBookingRules: false,
    stateOverride: travelConfigOverride,
  });
  const dayTourRatesDisplay = getDayTourPublicRateDisplay({
    lang: currentLang,
    persistentPricingEnabled: travelConfig.persistentPricingEnabled,
    isLoadingPricing: travelConfig.isLoadingPricing,
    pricingUnavailable: travelConfig.pricingUnavailable || travelConfig.pricingMismatch,
    pricingConfig: travelConfig.pricingConfig,
  });

  // Reset tab smoothly when switching to another package
  useEffect(() => {
    setActiveTab('overview');
  }, [pkg.id]);

  const siblingPackages = getPackagesByParentCategory(pkg.parentCategory);
  const parentUrl = isEs ? pkg.parentEsPath : pkg.parentEnPath;
  const shareUrl = getPackageUrl(pkg, currentLang, true);
  const itinerarySteps = getPackageItinerarySteps(pkg, isEs);

  const departureSummary =
    pkg.id === 'day-tour-panama-city'
      ? isEs
        ? 'Salida desde Ciudad de Panamá · Transporte 4x4 incluido'
        : 'Departs Panama City · Round-trip 4x4 pickup included'
      : pkg.id === 'day-tour-port'
      ? isEs
        ? 'Salida directa desde Puerto Cartí · Bote incluido'
        : 'Departs Cartí Port · Direct boat boarding (4x4 excluded)'
      : pkg.parentCategory === 'overnight-stays'
      ? isEs
        ? 'Traslados 4x4 y lancha desde Ciudad de Panamá incluidos'
        : 'Panama City 4x4 & boat transfers included'
      : isEs
      ? 'Salida desde Puerto Cartí / Ciudad de Panamá'
      : 'Departs Cartí Port / Panama City';

  const whatsappDirectText = encodeURIComponent(
    isEs
      ? `Hola Petra, me gustaría consultar disponibilidad para "${pkg.title.es}" (${shareUrl}).`
      : `Hello Petra, I would like to inquire about "${pkg.title.en}" (${shareUrl}).`
  );

  const tabs: { id: PackageDetailTab; label: string }[] = [
    { id: 'overview', label: isEs ? 'Resumen' : 'Overview' },
    { id: 'inclusions', label: isEs ? 'Incluye / No Incluye' : 'Inclusions' },
    { id: 'itinerary', label: isEs ? 'Itinerario' : 'Itinerary' },
    { id: 'important', label: isEs ? 'Info Importante' : 'Important Info' },
  ];

  const TitleTag = mode === 'standalone' ? 'h1' : 'h2';

  return (
    <div className="bg-[#FAF8F2] text-[#173D36]">
      {/* ========================================================
          1. COMPACT PACKAGE HEADER & IMMEDIATE PACKAGE SWITCHER
         ======================================================== */}
      <div
        className={`bg-gradient-to-br from-[#071722] via-[#0B2924] to-[#0E3B2F] text-[#FAF8F2] border-b border-[#C5A46B]/40 px-4 sm:px-6 lg:px-8 ${
          mode === 'standalone' ? 'pt-[102px] sm:pt-[114px] pb-6 sm:pb-8' : 'pt-5 sm:pt-6 pb-6'
        }`}
      >
        <div className="max-w-[1200px] mx-auto space-y-4">
          {/* Top Bar: Breadcrumbs + Close / Back Action */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <nav
              aria-label="Breadcrumb"
              className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs font-mono text-[#C8AC75] min-w-0"
            >
              <button
                type="button"
                onClick={onBackToHome}
                className="hover:text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                {isEs ? 'Inicio' : 'Home'}
              </button>
              <span aria-hidden="true">/</span>
              <a
                href={parentUrl}
                onClick={(e) => {
                  e.preventDefault();
                  onBackToCategory();
                }}
                className="hover:text-white transition-colors whitespace-nowrap"
              >
                {pkg.parentTitle[currentLang]}
              </a>
              <span aria-hidden="true">/</span>
              <span className="text-white/95 font-medium truncate max-w-[180px] sm:max-w-xs">
                {pkg.title[currentLang]}
              </span>
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={mode === 'modal' && onCloseModal ? onCloseModal : onBackToCategory}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-mono uppercase tracking-wider text-[#FAF8F2] transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#C5A46B]" />
                <span>
                  {mode === 'modal'
                    ? isEs
                      ? 'Volver al Catálogo'
                      : 'Back to Catalog'
                    : isEs
                    ? `Volver a ${pkg.parentTitle.es}`
                    : `Back to ${pkg.parentTitle.en}`}
                </span>
              </button>

              {mode === 'modal' && onCloseModal && (
                <button
                  type="button"
                  onClick={onCloseModal}
                  aria-label={isEs ? 'Cerrar detalle del paquete' : 'Close package details'}
                  className="p-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[#FAF8F2] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Direct Sibling Package Switcher Bar (Always Visible at Top) */}
          {siblingPackages.length > 1 && (
            <div className="pt-1 pb-0.5">
              <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                <span className="text-[10px] font-mono uppercase tracking-widest text-[#C8AC75] shrink-0 pr-1">
                  {isEs ? 'Cambiar Opción:' : 'Switch Package:'}
                </span>
                {siblingPackages.map((sib) => {
                  const isActive = sib.id === pkg.id;
                  const shortLabel =
                    sib.id === 'day-tour-panama-city'
                      ? dayTourRatesDisplay.shortPill
                      : sib.id === 'day-tour-port'
                      ? isEs
                        ? `Puerto Cartí ($${dayTourRatesDisplay.portRates?.startingBaseRateDollars ?? 69})`
                        : `Cartí Port ($${dayTourRatesDisplay.portRates?.startingBaseRateDollars ?? 69})`
                      : sib.title[currentLang].replace(/\s+Overnight Package$/i, '').replace(/^Estadía en Isla\s+/i, '');

                  return (
                    <a
                      key={sib.id}
                      href={getPackageUrl(sib, currentLang)}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={(e) => {
                        e.preventDefault();
                        if (!isActive) {
                          onSwitchPackage(sib);
                        }
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-mono whitespace-nowrap shrink-0 transition-all border ${
                        isActive
                          ? 'bg-[#C5A46B] text-[#071722] border-[#C5A46B] font-bold shadow-xs cursor-default'
                          : 'bg-white/10 text-[#E2D2BB] border-white/15 hover:bg-white/20 hover:text-white cursor-pointer'
                      }`}
                    >
                      {shortLabel}
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {/* Compact Header Split: Key Info + Authentic Photo */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center pt-1">
            <div className="lg:col-span-7 space-y-3">
              <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.18em] text-[#C8AC75]">
                <Compass className="w-3.5 h-3.5 text-[#55B8B3]" />
                <span>{pkg.parentTitle[currentLang]} · Guna Yala</span>
              </div>

              <TitleTag
                id={titleId}
                className="text-2xl sm:text-3xl lg:text-4xl font-serif font-normal text-white tracking-tight leading-tight"
              >
                {pkg.title[currentLang]}
              </TitleTag>

              <p className="text-sm sm:text-base text-[#E2D2BB] font-serif italic leading-relaxed max-w-2xl">
                {pkg.subtitle[currentLang]}
              </p>

              <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#C5A46B]/20 border border-[#C5A46B]/50 text-[#F7E8C8] font-bold">
                  <Sparkles className="w-3.5 h-3.5 text-[#C5A46B]" />
                  <span>
                    {pkg.id === 'day-tour-panama-city'
                      ? dayTourRatesDisplay.headline
                      : pkg.id === 'day-tour-port'
                      ? dayTourRatesDisplay.portHeadline
                      : pkg.priceHeadline[currentLang]}
                  </span>
                </span>

                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-white">
                  <Clock className="w-3.5 h-3.5 text-[#55B8B3]" />
                  <span>{pkg.duration[currentLang]}</span>
                </span>

                <span className="inline-flex items-center gap-1.5 text-[#E2D2BB]/90">
                  <MapPin className="w-3.5 h-3.5 text-[#C5A46B] shrink-0" />
                  <span>{departureSummary}</span>
                </span>
              </div>

              {/* Primary CTA + Discreet Share Row */}
              <div className="pt-2 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={onBookPackage}
                  className="px-6 py-3 bg-[#C5A46B] hover:bg-[#d8b87d] text-[#071722] text-xs font-mono font-bold uppercase tracking-wider rounded-xl transition-all shadow-lg flex items-center gap-2 cursor-pointer"
                >
                  <Calendar className="w-4 h-4" />
                  <span>{pkg.ctaLabel[currentLang]}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <a
                  href={`https://wa.me/50764443649?text=${whatsappDirectText}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-3 bg-white/10 hover:bg-white/15 text-white text-xs font-mono uppercase tracking-wider rounded-xl transition-colors border border-white/20 inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-[#55B8B3]" />
                  <span>WhatsApp</span>
                </a>

                <SharePackageButton
                  shareUrl={shareUrl}
                  packageTitle={pkg.title[currentLang]}
                  currentLang={currentLang}
                  variant="outline"
                />
              </div>
            </div>

            {/* Authentic Package Image (Shown Once) */}
            <div className="lg:col-span-5">
              <div className="relative aspect-[16/10] rounded-2xl overflow-hidden border border-[#C5A46B]/40 shadow-xl bg-[#071722]">
                <img
                  src={pkg.image}
                  alt={pkg.title[currentLang]}
                  className={`w-full h-full ${pkg.id === 'monohull-charter' || pkg.id === 'catamaran-charter' ? 'object-contain bg-[#071722] p-4' : 'object-cover'}`}
                  loading="eager"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent pointer-events-none" />
              </div>
              {pkg.plannerCategory === 'catamaran' && (
                <p className="text-[11px] text-[#A39379] italic mt-2 text-center lg:text-left">
                  {isEs ? '* Imagen ilustrativa que muestra la clase estándar de catamarán operada en San Blas.' : '* Illustrative image showing standard catamaran class operated in San Blas.'}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================
          2. CONCISE TABBED PACKAGE DETAILS (NO FULL-PAGE SCROLL NEEDED)
         ======================================================== */}
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {/* Section Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2D2BB] pb-3">
          <div
            role="tablist"
            aria-label={isEs ? 'Secciones del paquete' : 'Package information sections'}
            className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5 scrollbar-none"
          >
            {tabs.map((tab) => {
              const isTabActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={isTabActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-4 py-2 rounded-xl text-xs font-mono uppercase tracking-wider whitespace-nowrap shrink-0 transition-all cursor-pointer border ${
                    isTabActive
                      ? 'bg-[#173D36] text-white border-[#173D36] font-semibold shadow-xs'
                      : 'bg-white text-[#53645E] border-[#E2D2BB] hover:border-[#C5A46B] hover:text-[#173D36]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {pkg.priceSubline && (
            <span className="text-xs font-mono text-[#53645E]">
              {pkg.id === 'day-tour-panama-city'
                ? dayTourRatesDisplay.subline
                : pkg.priceSubline[currentLang]}
            </span>
          )}
        </div>

        {/* Tab 1: Overview */}
        {activeTab === 'overview' && (
          <div role="tabpanel" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-4 bg-white border border-[#E2D2BB] rounded-2xl p-5 sm:p-6 shadow-2xs">
                <div>
                  <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#C5A46B] font-semibold block">
                    {isEs ? 'Descripción del Paquete' : 'Package Overview'}
                  </span>
                  {pkg.heading && (
                    <h3 className="text-base sm:text-lg font-serif font-bold text-[#173D36] mt-1.5 leading-snug">
                      {pkg.heading[currentLang]}
                    </h3>
                  )}
                </div>
                <div className="text-sm text-[#4A5568] font-light leading-relaxed whitespace-pre-line space-y-2">
                  {pkg.description[currentLang]}
                </div>

                {pkg.accommodation && (
                  <div className="p-3.5 rounded-xl bg-[#FAF8F2] border border-[#E2D2BB] space-y-1">
                    <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-widest text-[#C5A46B] font-semibold">
                      <Bed className="w-3.5 h-3.5 text-[#55B8B3]" />
                      <span>{isEs ? 'Alojamiento:' : 'Accommodation:'}</span>
                    </div>
                    <p className="text-xs text-[#173D36] font-medium leading-relaxed">
                      {pkg.accommodation[currentLang]}
                    </p>
                  </div>
                )}

                {pkg.optionalActivity && (
                  <div className="p-3.5 rounded-xl bg-[#FAF8F2] border border-[#E2D2BB] text-xs text-[#173D36] leading-relaxed">
                    {pkg.optionalActivity[currentLang]}
                  </div>
                )}
              </div>

              <div className="lg:col-span-7 space-y-3">
                <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#C5A46B] font-semibold block">
                  {isEs ? 'Aspectos Destacados' : 'Key Package Highlights'}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {pkg.highlights[currentLang].map((hl, idx) => (
                    <div
                      key={idx}
                      className="bg-white border border-[#E2D2BB] rounded-xl p-4 shadow-2xs flex items-start gap-2.5"
                    >
                      <Check className="w-4 h-4 text-[#55B8B3] shrink-0 mt-0.5" />
                      <span className="text-xs sm:text-sm text-[#2D3748] font-light leading-relaxed">
                        {hl}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {(pkg.transportation || pkg.meals || pkg.excursions) && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {pkg.transportation && (
                  <div className="bg-white border border-[#E2D2BB] rounded-xl p-5 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#C5A46B] font-semibold">
                      <Car className="w-4 h-4 text-[#55B8B3]" />
                      <span>{isEs ? 'Transporte' : 'Transportation'}</span>
                    </div>
                    <p className="text-xs text-[#4A5568] font-light leading-relaxed">
                      {pkg.transportation[currentLang]}
                    </p>
                  </div>
                )}

                {pkg.meals && (
                  <div className="bg-white border border-[#E2D2BB] rounded-xl p-5 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#C5A46B] font-semibold">
                      <Utensils className="w-4 h-4 text-[#55B8B3]" />
                      <span>{isEs ? 'Alimentación' : 'Meals'}</span>
                    </div>
                    <p className="text-xs text-[#4A5568] font-light leading-relaxed">
                      {pkg.meals[currentLang]}
                    </p>
                  </div>
                )}

                {pkg.excursions && (
                  <div className="bg-white border border-[#E2D2BB] rounded-xl p-5 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#C5A46B] font-semibold">
                      <Ship className="w-4 h-4 text-[#55B8B3]" />
                      <span>{isEs ? 'Excursiones' : 'Excursions'}</span>
                    </div>
                    <p className="text-xs text-[#4A5568] font-light leading-relaxed">
                      {pkg.excursions[currentLang]}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Inclusions */}
        {activeTab === 'inclusions' && (
          <div role="tabpanel" className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white border-2 border-emerald-600/30 rounded-2xl p-6 space-y-4 shadow-xs">
              <div className="flex items-center gap-2.5 border-b border-emerald-100 pb-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                <h3 className="text-lg font-serif font-bold text-emerald-950">
                  {isEs ? 'Lo Que Incluye El Paquete' : 'What Is Included'}
                </h3>
              </div>
              <ul className="space-y-2.5 text-xs sm:text-sm text-[#2D3748]">
                {pkg.included[currentLang].map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="text-emerald-700 font-bold">✓</span>
                    <span className="leading-relaxed">{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-white border-2 border-amber-600/30 rounded-2xl p-6 space-y-4 shadow-xs">
              <div className="flex items-center gap-2.5 border-b border-amber-100 pb-3">
                <AlertCircle className="w-5 h-5 text-amber-700 shrink-0" />
                <h3 className="text-lg font-serif font-bold text-amber-950">
                  {isEs ? 'No Incluido · Pagos en Efectivo' : 'Not Included · Cash Fees on Site'}
                </h3>
              </div>
              <ul className="space-y-2.5 text-xs sm:text-sm text-[#2D3748]">
                {pkg.excluded[currentLang].map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <X className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-1" />
                    <span className="leading-relaxed">{item}</span>
                  </li>
                ))}
              </ul>
              <p className="pt-2 border-t border-amber-100 text-[11px] text-amber-900/80 italic">
                {isEs
                  ? 'Nota: En la Comarca Guna Yala no hay cajeros automáticos ni terminales de tarjeta.'
                  : 'Note: There are zero ATMs or card terminals in Guna Yala; bring small USD bills for local fees.'}
              </p>
            </div>

            {pkg.optionalAddOns && pkg.optionalAddOns.length > 0 && (
              <div className="md:col-span-2 bg-[#FAF8F2] border border-[#E2D2BB] rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2.5 border-b border-[#E2D2BB] pb-3">
                  <Sparkles className="w-5 h-5 text-[#C5A46B] shrink-0" />
                  <div>
                    <h3 className="text-base font-serif font-bold text-[#173D36]">
                      {isEs ? 'Opciones y Servicios Adicionales (Opcional)' : 'Optional Add-ons & Upgrades'}
                    </h3>
                    <p className="text-xs text-[#53645E]">
                      {isEs
                        ? 'Servicios informativos a solicitud previa (tarifas adicionales no agregadas automáticamente al total en línea):'
                        : 'Informational options available upon advance request (not automatically added to the online total):'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {pkg.optionalAddOns.map((addon, idx) => (
                    <div
                      key={idx}
                      className="bg-white border border-[#E2D2BB] rounded-xl p-4 space-y-1.5 shadow-2xs"
                    >
                      <div className="text-xs font-semibold text-[#173D36]">
                        {addon.title[currentLang]}
                      </div>
                      <div className="text-xs font-mono font-bold text-[#0e7490]">
                        {addon.price[currentLang]}
                      </div>
                      {addon.note && (
                        <div className="text-[11px] text-[#64748b] leading-tight">
                          {addon.note[currentLang]}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Itinerary */}
        {activeTab === 'itinerary' && (
          <div role="tabpanel" className="bg-white border border-[#E2D2BB] rounded-2xl p-6 sm:p-8 space-y-6">
            <div>
              <span className="text-[11px] font-mono uppercase tracking-widest text-[#C5A46B] font-semibold block">
                {isEs ? 'Cronograma y Logística' : 'Schedule & Logistics'}
              </span>
              <h3 className="text-xl font-serif font-bold text-[#173D36] mt-0.5">
                {isEs ? 'Itinerario de la Experiencia' : 'Experience Itinerary'}
              </h3>
            </div>

            <div className="space-y-5">
              {itinerarySteps.map((step, idx) => (
                <div
                  key={idx}
                  className="flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-6 pb-4 border-b border-[#F0E7D8] last:border-b-0 last:pb-0"
                >
                  <div className="sm:w-44 shrink-0 font-mono text-xs font-semibold text-[#C5A46B]">
                    {step.time}
                  </div>
                  <div className="space-y-1 flex-1">
                    <h4 className="font-serif font-bold text-[#173D36] text-sm sm:text-base">
                      {step.title}
                    </h4>
                    <p className="text-xs sm:text-sm text-[#4A5568] font-light leading-relaxed">
                      {step.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-4 bg-[#FAF8F2] border border-[#E2D2BB] rounded-xl flex items-start gap-2.5 text-xs text-[#53645E]">
              <AlertCircle className="w-4 h-4 text-[#C5A46B] shrink-0 mt-0.5" />
              <p className="leading-relaxed font-light">
                {pkg.scheduleNotice
                  ? pkg.scheduleNotice[currentLang]
                  : isEs
                  ? 'Aviso Importante: Todos los horarios son aproximados y pueden variar debido al clima, las condiciones del mar, el tráfico y la logística local.'
                  : 'Important Notice: All times are approximate and may vary due to weather, sea conditions, traffic and local logistics.'}
              </p>
            </div>
          </div>
        )}

        {/* Tab 4: Important Information & What to Bring */}
        {activeTab === 'important' && (
          <div role="tabpanel" className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white border border-[#E2D2BB] rounded-2xl p-6 space-y-3">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#173D36] font-semibold">
                <ShieldAlert className="w-4 h-4 text-[#C5A46B]" />
                <span>{isEs ? 'Información Importante y Requisitos' : 'Important Requirements'}</span>
              </div>
              <ul className="space-y-2 text-xs sm:text-sm text-[#4A5568] font-light">
                {(pkg.importantInfo?.[currentLang] || [
                  isEs
                    ? 'Pasaporte físico original vigente (o cédula panameña) obligatorio para cruzar el puesto fronterizo.'
                    : 'Original physical passport (or Panamanian cédula) is strictly required at the Guna Yala border checkpoint.',
                  isEs
                    ? 'Todas las salidas marítimas operan bajo las normativas de seguridad de SINAPROC.'
                    : 'All boat excursions operate in strict compliance with SINAPROC maritime advisories.',
                ]).map((info, i) => (
                  <li key={i} className="leading-relaxed">
                    • {info}
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-white border border-[#E2D2BB] rounded-2xl p-6 space-y-3">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#173D36] font-semibold">
                <Luggage className="w-4 h-4 text-[#55B8B3]" />
                <span>{isEs ? 'Qué Llevar' : 'What to Bring'}</span>
              </div>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs sm:text-sm text-[#4A5568] font-light">
                {(pkg.whatToBring?.[currentLang] || [
                  isEs ? 'Pasaporte físico original' : 'Original physical passport',
                  isEs ? 'Efectivo en billetes pequeños' : 'Cash in small USD bills',
                  isEs ? 'Protector solar biodegradable' : 'Reef-safe sunscreen',
                  isEs ? 'Toalla y traje de baño' : 'Swimwear & beach towel',
                  isEs ? 'Bolso flexible (evitar maleta rígida)' : 'Soft backpack or duffel',
                  isEs ? 'Repelente e impermeable ligero' : 'Insect repellent & light layer',
                ]).map((item, i) => (
                  <li key={i}>• {item}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
