import React from 'react';
import { Language, Experience, ExperienceCategory } from '../types';
import {
  PackageRouteEntry,
  getPackageUrl,
  getPackagesByParentCategory,
} from '../data/packageRoutes';
import { LandingExperienceType } from '../utils/landingRoutes';
import { PortalOriginRect, isSailingVesselPackage } from './ExperienceCategoryPortal';
import { SharePackageButton } from './SharePackageButton';
import {
  AuthoritativeTravelConfigState,
  useAuthoritativeTravelConfig,
} from '../hooks/useAuthoritativeTravelConfig';
import { getDayTourPublicRateDisplay } from '../services/seasonalPricingService';
import {
  Anchor,
  ArrowRight,
  Calendar,
  Check,
  Clock,
  Compass,
  MapPin,
  Moon,
  Sparkles,
  Sun,
} from 'lucide-react';

interface ExperienceCatalogProps {
  currentLang: Language;
  activeCategory: LandingExperienceType;
  highlightedCategory?: LandingExperienceType | null;
  onSelectCategory: (
    category: LandingExperienceType,
    originRect?: PortalOriginRect,
    triggerElement?: HTMLElement | null
  ) => void;
  onOpenPackage: (pkg: PackageRouteEntry) => void;
  onOpenDetails?: (experience: Experience) => void;
  onNavigateToUrl: (url: string) => void;
  onInquireExperience: (
    category: ExperienceCategory,
    dayTourPackageId?: 'day-tour-panama-city' | 'day-tour-port',
    overnightIslandId?: string
  ) => void;
  travelConfigOverride?: Partial<AuthoritativeTravelConfigState>;
}

export const ExperienceCatalog: React.FC<ExperienceCatalogProps> = ({
  currentLang,
  activeCategory,
  highlightedCategory = null,
  onSelectCategory,
  onOpenPackage,
  onNavigateToUrl,
  onInquireExperience,
  travelConfigOverride,
}) => {
  const isEs = currentLang === 'es';
  const travelConfig = useAuthoritativeTravelConfig({
    loadPricing: true,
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

  const dayTourPackages = getPackagesByParentCategory('day-trips');
  const overnightPackages = getPackagesByParentCategory('overnight-stays');
  const sailingPackages = getPackagesByParentCategory('sailing');

  const handleCategorySelect = (
    category: LandingExperienceType,
    e: React.MouseEvent<HTMLAnchorElement>
  ) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    onSelectCategory(
      category,
      {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      },
      e.currentTarget
    );
  };

  const categoryMeta: Record<
    LandingExperienceType,
    {
      url: string;
      eyebrow: string;
      title: string;
      subtitle: string;
      packages: PackageRouteEntry[];
      guideLabel: string;
    }
  > = {
    'day-trips': {
      url: isEs ? '/es/san-blas-day-trips' : '/san-blas-day-trips',
      eyebrow: isEs ? 'Pasadías en San Blas · 1 Día' : 'San Blas Day Tours · Full Day',
      title: isEs ? 'Elige Tu Pasadía' : 'Choose Your Day Tour',
      subtitle: isEs
        ? 'Excursiones clásicas en lancha rápida, salidas desde puerto y opciones de pasadías privados personalizados.'
        : 'Classic speed boat day tours, port departures, and customized private day trip experiences.',
      packages: dayTourPackages,
      guideLabel: isEs ? 'Guía de Pasadías' : 'Day Tours Guide',
    },
    'overnight-stays': {
      url: isEs ? '/es/san-blas-overnight-stays' : '/san-blas-overnight-stays',
      eyebrow: isEs ? 'Estadías en Islas y Multidía' : 'Overnight Island Stays',
      title: isEs ? 'Elige Tu Isla o Expedición Multidía' : 'Choose Your Host Island or Expedition',
      subtitle: isEs
        ? 'Cabañas frente al mar y sobre el agua en 7 islas anfitrionas más expedición multidía con comidas y excursiones.'
        : 'Beachfront and overwater cabanas across 7 host islands plus our multi-day expedition with meals and boat tours.',
      packages: overnightPackages,
      guideLabel: isEs ? 'Guía de Estadías' : 'Overnight Guide',
    },
    sailing: {
      url: isEs ? '/es/san-blas-sailing' : '/san-blas-sailing',
      eyebrow: isEs ? 'Veleros y Experiencias Privadas' : 'Sailing & Private Charters',
      title: isEs
        ? 'Veleros Monocasco y Catamaranes Privados'
        : 'Private Monohull Sailboats & Catamarans',
      subtitle: isEs
        ? 'Explora Guna Yala a bordo de veleros monocasco y catamaranes privados, con experiencias de navegación personalizadas según tus fechas de viaje y grupo.'
        : 'Explore Guna Yala aboard private monohull sailboats and catamarans, with personalized sailing experiences tailored to your travel dates and group.',
      packages: sailingPackages,
      guideLabel: isEs ? 'Guía Náutica' : 'Sailing Guide',
    },
  };

  const activeMeta = categoryMeta[activeCategory];

  const getDepartureLabel = (pkg: PackageRouteEntry): string => {
    if (pkg.id === 'day-tour-panama-city') {
      return isEs
        ? 'Salida: Ciudad de Panamá · 4x4 Incluido'
        : 'Departs Panama City · 4x4 Included';
    }
    if (pkg.id === 'day-tour-port') {
      return isEs
        ? 'Salida: Puerto Cartí · Embarque Directo'
        : 'Departs Cartí Port · Direct Boarding';
    }
    if (pkg.parentCategory === 'overnight-stays') {
      return isEs
        ? 'Traslados 4x4 y lancha desde Panamá'
        : 'Panama City 4x4 & Boat Transfers';
    }
    return isEs
      ? 'Chárter privado · Comarca Guna Yala'
      : 'Private Charter · Guna Yala';
  };

  const renderPackageCard = (pkg: PackageRouteEntry, featuredDayTour = false) => {
    const pkgUrl = getPackageUrl(pkg, currentLang);
    const shareUrl = getPackageUrl(pkg, currentLang, true);
    const badgeLabel =
      pkg.parentCategory === 'day-trips'
        ? isEs
          ? 'Pasadía · 1 Día'
          : 'Day Tour'
        : pkg.parentCategory === 'overnight-stays'
        ? pkg.id === 'multi-day-exploration'
          ? isEs
            ? 'Expedición Multidía'
            : 'Multi-Day Expedition'
          : isEs
          ? 'Estadía en Isla'
          : 'Overnight Stay'
        : isEs
        ? 'Velero / Privado'
        : 'Sailing & Private';

    const departureLabel = getDepartureLabel(pkg);

    const handleOpen = (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
        return;
      }
      e.preventDefault();
      onOpenPackage(pkg);
    };

    const isSailingCard =
      isSailingVesselPackage(pkg) ||
      pkg.id === 'sailing-adventure' ||
      pkg.id === 'luxury-catamaran-charter';

    return (
      <article
        key={pkg.id}
        className={`group bg-white rounded-3xl overflow-hidden flex flex-col justify-between transition-all duration-300 h-full ${
          featuredDayTour
            ? 'border-2 border-[#C5A46B]/60 shadow-md hover:shadow-xl'
            : 'border border-[#E2D2BB] hover:border-[#C5A46B] shadow-xs hover:shadow-xl'
        }`}
      >
        <div>
          <a
            href={pkgUrl}
            onClick={handleOpen}
            className={`block relative aspect-[16/10] overflow-hidden ${isSailingCard ? 'bg-[#071722] p-3' : 'bg-[#071722]'}`}
          >
            <img
              src={pkg.image}
              alt={pkg.title[currentLang]}
              className={`w-full h-full ${isSailingCard ? 'object-contain' : 'object-cover'} group-hover:scale-105 transition-transform duration-700`}
              loading="lazy"
            />
            {!isSailingCard && <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent pointer-events-none" />}

            <div className="absolute top-3.5 left-3.5 bg-[#071722]/85 backdrop-blur-md text-[#E2D2BB] text-[10px] font-mono uppercase tracking-[0.18em] px-3 py-1 rounded-full border border-[#C5A46B]/40">
              {badgeLabel}
            </div>

            {!isSailingCard && (
              <div className="absolute bottom-3.5 left-3.5 right-3.5 flex items-center justify-between gap-2">
                <span className="bg-[#071722]/90 backdrop-blur-md text-[#F7E8C8] text-xs font-mono font-semibold px-3 py-1.5 rounded-xl border border-[#C5A46B]/40">
                  {pkg.id === 'day-tour-panama-city'
                    ? dayTourRatesDisplay.headline
                    : pkg.id === 'day-tour-port'
                    ? dayTourRatesDisplay.portHeadline
                    : pkg.priceHeadline[currentLang]}
                </span>
              </div>
            )}
          </a>

          <div className="p-5 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#53645E]">
              <span className="inline-flex items-center gap-1.5 truncate min-w-0">
                <MapPin className="w-3.5 h-3.5 text-[#C5A46B] shrink-0" />
                <span className="truncate">{departureLabel}</span>
              </span>
              <span className="inline-flex items-center gap-1 shrink-0">
                <Clock className="w-3.5 h-3.5 text-[#55B8B3] shrink-0" />
                <span>{pkg.duration[currentLang]}</span>
              </span>
            </div>

            <h3 className="text-xl font-serif font-bold text-[#173D36] leading-snug group-hover:text-[#0E3B2F] transition-colors">
              <a href={pkgUrl} onClick={handleOpen} className="hover:underline">
                {pkg.title[currentLang]}
              </a>
            </h3>

            <p className="text-xs sm:text-sm text-[#4A5568] font-light leading-relaxed line-clamp-2">
              {pkg.subtitle[currentLang]}
            </p>

            {isSailingCard && (
              <div className="p-3.5 rounded-2xl bg-[#FAF8F2] border border-[#E2D2BB] space-y-1">
                <div className="text-sm sm:text-base font-mono font-bold text-[#173D36]">
                  {pkg.priceHeadline[currentLang]}
                </div>
              </div>
            )}

            {pkg.priceSubline && (
              <p className="text-[11px] font-mono text-[#173D36]/85 bg-[#FAF8F2] border border-[#E2D2BB]/70 rounded-xl px-3 py-1.5">
                {pkg.id === 'day-tour-panama-city'
                  ? dayTourRatesDisplay.subline
                  : pkg.priceSubline[currentLang]}
              </p>
            )}

            <ul className="space-y-1.5 pt-2 border-t border-[#F0E7D8] text-xs text-[#2D3748] font-light">
              {pkg.included[currentLang].slice(0, 3).map((inc, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#55B8B3] shrink-0 mt-0.5" />
                  <span className="line-clamp-1">{inc}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="px-5 sm:px-6 pb-5 sm:pb-6 pt-2 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onInquireExperience(
                  pkg.plannerCategory,
                  pkg.plannerDayTourPackageId,
                  pkg.plannerOvernightIslandId
                )
              }
              className="flex-1 min-w-[140px] min-h-[44px] py-2.5 px-4 rounded-xl bg-[#173D36] hover:bg-[#1f5047] text-white text-xs font-mono font-semibold uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5 text-[#C5A46B]" />
              <span>
                {pkg.kind === 'day-tour' ? (isEs ? 'Reservar' : 'Book Now') : isEs ? 'Consultar' : 'Request'}
              </span>
            </button>

            <a
              href={pkgUrl}
              onClick={handleOpen}
              className="min-h-[44px] py-2.5 px-4 rounded-xl bg-[#FAF8F2] hover:bg-[#F0E7D8] border border-[#E2D2BB] text-[#173D36] text-xs font-mono font-semibold uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5"
            >
              <span>{isEs ? 'Ver Detalles' : 'Explore'}</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#C5A46B]" />
            </a>
          </div>

          <div className="flex items-center justify-end pt-0.5">
            <SharePackageButton
              shareUrl={shareUrl}
              packageTitle={pkg.title[currentLang]}
              currentLang={currentLang}
              variant="subtle"
            />
          </div>
        </div>
      </article>
    );
  };

  const isDayTripsActive = activeCategory === 'day-trips';
  const isOvernightActive = activeCategory === 'overnight-stays';
  const isSailingActive = activeCategory === 'sailing';

  return (
    <section
      id="experiences"
      className="py-14 sm:py-20 bg-[#FAF8F2] text-[#173D36] relative scroll-mt-24 sm:scroll-mt-28 border-b border-[#E2D2BB]"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-9">
        {/* ========================================================
            1. UNIFIED SECTION HEADER
           ======================================================== */}
        <div className="text-center max-w-3xl mx-auto space-y-2.5">
          <div className="inline-flex items-center gap-2 text-[#173D36] text-[11px] font-mono uppercase tracking-[0.22em]">
            <Compass className="w-3.5 h-3.5 text-[#55B8B3]" />
            <span>{isEs ? 'Elige Tu Experiencia' : 'Choose Your Experience'}</span>
          </div>

          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-serif font-normal text-[#173D36] tracking-tight text-balance">
            {isEs ? 'Pasadías y Estadías en San Blas' : 'San Blas Day Tours & Overnight Stays'}
          </h2>

          <p className="text-sm sm:text-base text-[#53645E] font-light leading-relaxed">
            {isEs
              ? 'Selecciona una categoría para comparar al instante los paquetes, salidas y tarifas sin cambiar de página.'
              : 'Select a category below to compare routes, islands, and transparent pricing right in place.'}
          </p>
        </div>

        {/* ========================================================
            2. SINGLE UNIFIED 3-CATEGORY INTERACTIVE SELECTOR
           ======================================================== */}
        <div
          role="group"
          aria-label={isEs ? 'Categorías de experiencias' : 'Experience categories'}
          className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5"
        >
          {/* 1. SAN BLAS DAY TOURS */}
          <a
            href={categoryMeta['day-trips'].url}
            data-category-card="day-trips"
            onClick={(e) => handleCategorySelect('day-trips', e)}
            aria-current={isDayTripsActive ? 'true' : undefined}
            className={`text-left rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 transition-all duration-200 cursor-pointer min-h-[148px] bg-gradient-to-br from-[#071722] via-[#0B2924] to-[#0E3B2F] text-[#FAF8F2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C5A46B] ${
              isDayTripsActive
                ? 'border-2 border-[#C5A46B] ring-2 ring-[#C5A46B]/55 shadow-2xl'
                : 'border border-[#C5A46B]/45 hover:border-[#C5A46B] shadow-lg opacity-90 hover:opacity-100'
            } ${highlightedCategory === 'day-trips' ? 'animate-portal-return-highlight' : ''}`}
          >
            <div className="flex items-start gap-3.5">
              <div className="w-16 h-16 rounded-2xl overflow-hidden border border-[#C5A46B]/40 shrink-0 bg-[#071722]">
                <img
                  src="/pictures/10 Boat Day Tour.jpg"
                  alt={isEs ? 'Pasadías en San Blas' : 'San Blas Day Tours'}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-widest text-[#C8AC75]">
                  <span className="inline-flex items-center gap-1">
                    <Sun className="w-3.5 h-3.5 text-[#55B8B3]" />
                    <span>
                      {isEs
                        ? `${dayTourPackages.length} Opciones · 1 Día`
                        : `${dayTourPackages.length} Options · 1 Day`}
                    </span>
                  </span>
                  {isDayTripsActive && (
                    <span className="inline-flex items-center gap-1 text-[#F7E8C8] font-bold">
                      <Check className="w-3 h-3 text-[#55B8B3]" />
                      {isEs ? 'Activo' : 'Active'}
                    </span>
                  )}
                </div>
                <h3 className="text-xl sm:text-2xl font-serif text-white leading-tight">
                  {isEs ? 'Pasadías en San Blas' : 'San Blas Day Tours'}
                </h3>
                <p className="text-xs text-[#E2D2BB]/90 font-light line-clamp-2">
                  {dayTourRatesDisplay.catalogCardSnippet}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-white/10 text-[11px] font-mono uppercase tracking-wider text-[#F7E8C8]">
              <span>{isEs ? 'Ver Pasadías' : 'View Day Tours'}</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#C5A46B]" />
            </div>
          </a>

          {/* 2. OVERNIGHT ISLAND STAYS */}
          <a
            href={categoryMeta['overnight-stays'].url}
            data-category-card="overnight-stays"
            onClick={(e) => handleCategorySelect('overnight-stays', e)}
            aria-current={isOvernightActive ? 'true' : undefined}
            className={`text-left rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 transition-all duration-200 cursor-pointer min-h-[148px] bg-white text-[#173D36] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#173D36] ${
              isOvernightActive
                ? 'border-2 border-[#173D36] ring-2 ring-[#C5A46B]/65 shadow-2xl'
                : 'border border-[#E2D2BB] hover:border-[#C5A46B] shadow-sm'
            } ${highlightedCategory === 'overnight-stays' ? 'animate-portal-return-highlight' : ''}`}
          >
            <div className="flex items-start gap-3.5">
              <div className="w-16 h-16 rounded-2xl overflow-hidden border border-[#E2D2BB] shrink-0 bg-[#FAF8F2]">
                <img
                  src="/pictures/04 Franklin.jpg"
                  alt={isEs ? 'Estadías en Islas San Blas' : 'Overnight Island Stays'}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-widest text-[#C5A46B] font-semibold">
                  <span className="inline-flex items-center gap-1">
                    <Moon className="w-3.5 h-3.5 text-[#55B8B3]" />
                    <span>{isEs ? `${overnightPackages.length} Paquetes` : `${overnightPackages.length} Packages`}</span>
                  </span>
                  {isOvernightActive && (
                    <span className="inline-flex items-center gap-1 text-[#173D36] font-bold">
                      <Check className="w-3 h-3 text-[#55B8B3]" />
                      {isEs ? 'Activo' : 'Active'}
                    </span>
                  )}
                </div>
                <h3 className="text-xl sm:text-2xl font-serif text-[#173D36] leading-tight">
                  {isEs ? 'Estadías en Islas' : 'Overnight Island Stays'}
                </h3>
                <p className="text-xs text-[#53645E] font-light line-clamp-2">
                  {isEs
                    ? 'Cabañas frente al mar en 7 islas anfitrionas y expedición multidía.'
                    : 'Beachfront & overwater cabanas across 7 islands plus multi-day stays.'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-[#F0E7D8] text-[11px] font-mono uppercase tracking-wider text-[#173D36] font-semibold">
              <span>{isEs ? 'Ver Estadías' : 'View Overnight Stays'}</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#C5A46B]" />
            </div>
          </a>

          {/* 3. SAILING & PRIVATE CHARTERS */}
          <a
            href={categoryMeta.sailing.url}
            data-category-card="sailing"
            onClick={(e) => handleCategorySelect('sailing', e)}
            aria-current={isSailingActive ? 'true' : undefined}
            className={`text-left rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 transition-all duration-200 cursor-pointer min-h-[148px] bg-white text-[#173D36] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#173D36] ${
              isSailingActive
                ? 'border-2 border-[#173D36] ring-2 ring-[#C5A46B]/65 shadow-2xl'
                : 'border border-[#E2D2BB] hover:border-[#C5A46B] shadow-sm'
            } ${highlightedCategory === 'sailing' ? 'animate-portal-return-highlight' : ''}`}
          >
            <div className="flex items-start gap-3.5">
              <div className="w-16 h-16 rounded-2xl overflow-hidden border border-[#E2D2BB] shrink-0 bg-[#071722]">
                <img
                  src="/pictures/catamaran.jpg"
                  alt={isEs ? 'Veleros y Catamaranes Privados' : 'Sailing & Private Charters'}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-widest text-[#C5A46B] font-semibold">
                  <span className="inline-flex items-center gap-1">
                    <Anchor className="w-3.5 h-3.5 text-[#55B8B3]" />
                    <span>{isEs ? `${sailingPackages.length} Opciones` : `${sailingPackages.length} Options`}</span>
                  </span>
                  {isSailingActive && (
                    <span className="inline-flex items-center gap-1 text-[#173D36] font-bold">
                      <Check className="w-3 h-3 text-[#55B8B3]" />
                      {isEs ? 'Activo' : 'Active'}
                    </span>
                  )}
                </div>
                <h3 className="text-xl sm:text-2xl font-serif text-[#173D36] leading-tight">
                  {isEs ? 'Veleros y Privados' : 'Sailing & Private Charters'}
                </h3>
                <p className="text-xs text-[#53645E] font-light line-clamp-2">
                  {isEs
                    ? 'Veleros monocasco y catamaranes privados adaptados a sus fechas de viaje y grupo.'
                    : 'Private monohull sailboats and catamarans tailored to your travel dates and group.'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-[#F0E7D8] text-[11px] font-mono uppercase tracking-wider text-[#173D36] font-semibold">
              <span>{isEs ? 'Ver Veleros' : 'View Sailing'}</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#C5A46B]" />
            </div>
          </a>
        </div>

        {/* ========================================================
            3. IN-PLACE FILTERED PACKAGE RESULTS (STRICT CATEGORY ISOLATION)
           ======================================================== */}
        <div id="experience-packages-list" className="space-y-6 pt-2">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-[#E2D2BB] pb-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-widest text-[#C5A46B] font-semibold">
                <Sparkles className="w-3.5 h-3.5 text-[#55B8B3]" />
                <span>{activeMeta.eyebrow}</span>
              </div>
              <h3 className="text-2xl sm:text-3xl font-serif text-[#173D36]">
                {activeMeta.title}
              </h3>
              <p className="text-xs sm:text-sm text-[#53645E] font-light max-w-2xl">
                {activeMeta.subtitle}
              </p>
            </div>

            <a
              href={activeMeta.url}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                  return;
                }
                e.preventDefault();
                onNavigateToUrl(activeMeta.url);
              }}
              className="text-xs font-mono uppercase tracking-wider text-[#173D36] hover:text-[#C5A46B] inline-flex items-center gap-1.5 shrink-0 py-1.5 underline underline-offset-4"
            >
              <span>{activeMeta.guideLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>

          <div
            className={`grid gap-6 ${
              activeCategory === 'day-trips'
                ? 'grid-cols-1 md:grid-cols-2'
                : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
            }`}
          >
            {activeMeta.packages.map((pkg) =>
              renderPackageCard(pkg, activeCategory === 'day-trips')
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
