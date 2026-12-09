import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Language, ExperienceCategory } from '../types';
import { LandingExperienceType } from '../utils/landingRoutes';
import {
  getPackagesByParentCategory,
  getPackageUrl,
  PackageRouteEntry,
  SITE_ORIGIN,
} from '../data/packageRoutes';
import {
  AuthoritativeTravelConfigState,
  useAuthoritativeTravelConfig,
} from '../hooks/useAuthoritativeTravelConfig';
import { getDayTourPublicRateDisplay } from '../services/seasonalPricingService';
import { SharePackageButton } from './SharePackageButton';
import { SailingPackageCard } from './SailingPackageCard';
import { FlagUS, FlagPanama } from './FlagIcons';
import {
  Anchor,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Clock,
  MapPin,
  Moon,
  Sun,
  X,
} from 'lucide-react';

export interface PortalOriginRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type PortalLifecyclePhase =
  | 'idle'
  | 'response'
  | 'expand'
  | 'glass-cover'
  | 'glass-part'
  | 'reveal'
  | 'open'
  | 'switch-cover'
  | 'switch-part'
  | 'closing-enter'
  | 'closing-curtain'
  | 'closing-reveal';

export interface ExperienceCategoryPortalProps {
  isOpen: boolean;
  category: LandingExperienceType | null;
  originRect: PortalOriginRect | null;
  openSignal: number;
  currentLang: Language;
  onLanguageChange: (lang: Language) => void;
  onSwitchCategory: (category: LandingExperienceType) => void;
  onRequestClose: () => void;
  onCloseComplete: () => void;
  onOpenPackage: (pkg: PackageRouteEntry) => void;
  onOpenBooking: (
    category: ExperienceCategory,
    dayTourPackageId?: 'day-tour-panama-city' | 'day-tour-port',
    overnightIslandId?: string
  ) => void;
  disableEscape?: boolean;
  travelConfigOverride?: Partial<AuthoritativeTravelConfigState>;
}

interface GlassFacet {
  id: number;
  clipPath: string;
  polygonPoints: string;
  exitTransform: string;
  staggerMs: number;
  gradient: string;
}

const GLASS_FACETS: GlassFacet[] = [
  {
    id: 0,
    clipPath: 'polygon(0% 0%, 46% 0%, 30% 56%, 0% 44%)',
    polygonPoints: '0,0 46,0 30,56 0,44',
    exitTransform: 'translate3d(-38vw, -26vh, 0) rotate(-3deg) scale(1.03)',
    staggerMs: 0,
    gradient:
      'linear-gradient(135deg, rgba(10,38,34,0.86) 0%, rgba(18,74,66,0.66) 55%, rgba(85,184,179,0.28) 100%)',
  },
  {
    id: 1,
    clipPath: 'polygon(44% 0%, 82% 0%, 66% 52%, 28% 55%)',
    polygonPoints: '44,0 82,0 66,52 28,55',
    exitTransform: 'translate3d(14vw, -36vh, 0) rotate(2deg) scale(1.03)',
    staggerMs: 35,
    gradient:
      'linear-gradient(145deg, rgba(7,23,34,0.84) 0%, rgba(16,66,58,0.68) 52%, rgba(197,164,107,0.26) 100%)',
  },
  {
    id: 2,
    clipPath: 'polygon(80% 0%, 100% 0%, 100% 60%, 64% 50%)',
    polygonPoints: '80,0 100,0 100,60 64,50',
    exitTransform: 'translate3d(42vw, -16vh, 0) rotate(3.2deg) scale(1.03)',
    staggerMs: 65,
    gradient:
      'linear-gradient(155deg, rgba(11,41,36,0.86) 0%, rgba(22,82,74,0.62) 58%, rgba(85,184,179,0.32) 100%)',
  },
  {
    id: 3,
    clipPath: 'polygon(0% 42%, 31% 54%, 56% 100%, 0% 100%)',
    polygonPoints: '0,42 31,54 56,100 0,100',
    exitTransform: 'translate3d(-36vw, 32vh, 0) rotate(2.4deg) scale(1.03)',
    staggerMs: 45,
    gradient:
      'linear-gradient(125deg, rgba(7,23,34,0.86) 0%, rgba(14,56,49,0.68) 50%, rgba(197,164,107,0.28) 100%)',
  },
  {
    id: 4,
    clipPath: 'polygon(29% 52%, 100% 58%, 100% 100%, 54% 100%)',
    polygonPoints: '29,52 100,58 100,100 54,100',
    exitTransform: 'translate3d(38vw, 30vh, 0) rotate(-2.8deg) scale(1.03)',
    staggerMs: 80,
    gradient:
      'linear-gradient(130deg, rgba(11,41,36,0.84) 0%, rgba(18,72,66,0.64) 55%, rgba(85,184,179,0.3) 100%)',
  },
];

export const PORTAL_CATEGORY_IMAGES: Record<LandingExperienceType, string> = {
  'day-trips': '/pictures/perrochico.jpg',
  'overnight-stays': '/pictures/multidaytravel.jpg',
  sailing: '/pictures/catamaran.jpg',
};

export function isSailingVesselPackage(pkg: PackageRouteEntry): boolean {
  return (
    pkg.id === 'sailing-adventure' ||
    pkg.id === 'luxury-catamaran-charter' ||
    pkg.slug === 'monohull-charter' ||
    pkg.slug === 'catamaran-charter'
  );
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const ExperienceCategoryPortal: React.FC<ExperienceCategoryPortalProps> = ({
  isOpen,
  category,
  originRect,
  openSignal,
  currentLang,
  onLanguageChange,
  onSwitchCategory,
  onRequestClose,
  onCloseComplete,
  onOpenPackage,
  onOpenBooking,
  disableEscape = false,
  travelConfigOverride,
}) => {
  const isEs = currentLang === 'es';
  const [phase, setPhase] = useState<PortalLifecyclePhase>('idle');
  const [renderedCategory, setRenderedCategory] = useState<LandingExperienceType | null>(category);
  const [transitionRect, setTransitionRect] = useState<PortalOriginRect | null>(originRect);
  const [cardAnimKey, setCardAnimKey] = useState<number>(0);

  const timersRef = useRef<number[]>([]);
  const portalRootRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const prevOpenRef = useRef<boolean>(false);
  const prevOpenSignalRef = useRef<number>(openSignal);
  const prevCategoryRef = useRef<LandingExperienceType | null>(category);
  const onCloseCompleteRef = useRef(onCloseComplete);
  onCloseCompleteRef.current = onCloseComplete;

  const clearAllTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  const schedule = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  };

  const travelConfig = useAuthoritativeTravelConfig({
    loadPricing: isOpen && (renderedCategory === 'day-trips' || category === 'day-trips'),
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

  // Coordinate opening, category switching, and closing transitions deterministically
  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current;
    const prevSignal = prevOpenSignalRef.current;
    const prevCategory = prevCategoryRef.current;

    prevOpenRef.current = isOpen;
    prevOpenSignalRef.current = openSignal;
    prevCategoryRef.current = category;

    // 1. OPENING TRANSITION (Homepage -> Portal, or fresh openSignal)
    if (isOpen && category && (!wasOpen || openSignal !== prevSignal)) {
      clearAllTimers();
      setRenderedCategory(category);
      setTransitionRect(originRect);
      setCardAnimKey((k) => k + 1);

      if (prefersReducedMotion()) {
        setPhase('open');
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
        }
        return;
      }

      // Stage A: Immediate selection response (0-110ms)
      setPhase('response');
      // Stage B: Cinematic photographic expansion (110-410ms)
      schedule(() => setPhase('expand'), 110);
      // Stage C1: Mount closed 5-panel glass veil over expanded photo & mount portal underneath (410-455ms)
      schedule(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
        }
        setPhase('glass-cover');
      }, 410);
      // Stage C2: Part the 5 glass panels diagonally outward (455-760ms)
      schedule(() => setPhase('glass-part'), 455);
      // Stage D: Portal hero & package cards settle (760-930ms)
      schedule(() => setPhase('reveal'), 760);
      // Final interactive settled state + bounded cleanup (930ms)
      schedule(() => setPhase('open'), 930);
      return;
    }

    // 2. IN-PORTAL CATEGORY SWITCHING
    if (isOpen && wasOpen && category && prevCategory && category !== prevCategory) {
      clearAllTimers();
      setRenderedCategory(category);
      setCardAnimKey((k) => k + 1);

      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }

      if (prefersReducedMotion()) {
        setPhase('open');
        return;
      }

      setPhase('switch-cover');
      schedule(() => setPhase('switch-part'), 50);
      schedule(() => setPhase('open'), 430);
      return;
    }

    // 3. CLOSING TRANSITION (Portal -> Stationary Homepage underneath)
    if (!isOpen && wasOpen) {
      clearAllTimers();

      if (prefersReducedMotion()) {
        setPhase('idle');
        setRenderedCategory(null);
        onCloseCompleteRef.current();
        return;
      }

      // Mount glass panels parted at edges, then smoothly sweep inward over portal (0-250ms)
      setPhase('closing-enter');
      schedule(() => setPhase('closing-curtain'), 30);
      // Unmount portal content revealing stationary homepage; part glass panels outward (250-540ms)
      schedule(() => setPhase('closing-reveal'), 250);
      // Cleanup & focus restoration (540ms)
      schedule(() => {
        setPhase('idle');
        setRenderedCategory(null);
        onCloseCompleteRef.current();
      }, 540);
      return;
    }
  }, [isOpen, category, originRect, openSignal]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => clearAllTimers();
  }, []);

  // Focus portal root when settled open for accessibility
  useEffect(() => {
    if (phase === 'open' && !disableEscape && portalRootRef.current) {
      portalRootRef.current.focus({ preventScroll: true });
    }
  }, [phase, disableEscape]);

  // Escape key & Tab focus trapping inside portal when no child modal is active
  useEffect(() => {
    if (!isOpen || disableEscape) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onRequestClose();
        return;
      }

      if (e.key === 'Tab' && portalRootRef.current) {
        const focusable = portalRootRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, disableEscape, onRequestClose]);

  if (phase === 'idle' || !renderedCategory) {
    return null;
  }

  const activeCategory = renderedCategory;
  const packages = getPackagesByParentCategory(activeCategory);
  const categoryImage = PORTAL_CATEGORY_IMAGES[activeCategory];

  const categoryCopy: Record<
    LandingExperienceType,
    {
      label: string;
      h1: string;
      description: string;
      atmosphereNote: string;
      heroBgClass: string;
      heroSeamGradient: string;
      imagePositionClass: string;
      ctaCategory: ExperienceCategory;
      ctaText: string;
      url: string;
    }
  > = {
    'day-trips': {
      label: isEs
        ? `Pasadías en San Blas · ${packages.length} Opciones`
        : `San Blas Day Tours · ${packages.length} Options`,
      h1: isEs ? 'Pasadías en San Blas' : 'San Blas Day Tours',
      description: isEs
        ? 'Aguas turquesas del Caribe, dos islas tropicales y la Piscina Natural en un solo día, con salidas desde Ciudad de Panamá, Puerto Cartí o en excursión privada personalizada.'
        : 'Turquoise Caribbean waters, two tropical islands, and the famous Natural Pool in one seamless day — departing from Panama City, Cartí Port, or as a private custom day tour.',
      atmosphereNote: isEs
        ? 'Aventura tropical · Salidas diarias coordinadas con capitanes guna'
        : 'Tropical discovery · Daily departures with licensed Guna captains',
      heroBgClass: 'bg-[#082221]',
      heroSeamGradient:
        'from-[#082221] via-[#082221]/60 to-transparent',
      imagePositionClass: 'object-[52%_48%]',
      ctaCategory: 'day-trip',
      ctaText: isEs ? 'Reservar Pasadía' : 'Book Day Tour',
      url: isEs ? '/es/san-blas-day-trips' : '/san-blas-day-trips',
    },
    'overnight-stays': {
      label: isEs
        ? `Estadías en Islas · ${packages.length} Experiencias`
        : `Overnight Island Stays · ${packages.length} Experiences`,
      h1: isEs ? 'Estadías en Islas San Blas' : 'Overnight Island Stays',
      description: isEs
        ? 'Despierta frente al mar Caribe en auténticas cabañas isleñas operadas por familias anfitrionas guna, con las tres comidas diarias y excursiones en bote incluidas.'
        : 'Wake up steps from the Caribbean sea in authentic island cabanas hosted by local Guna families, with three daily meals and guided outer-island boat excursions included.',
      atmosphereNote: isEs
        ? '7 islas anfitrionas y expedición multidía · Desconexión genuina'
        : '7 host islands & multi-day expedition · Peaceful island living',
      heroBgClass: 'bg-[#0B2520]',
      heroSeamGradient:
        'from-[#0B2520] via-[#0B2520]/60 to-transparent',
      imagePositionClass: 'object-[62%_66%]',
      ctaCategory: 'overnight',
      ctaText: isEs ? 'Consultar Cabaña' : 'Check Cabana Availability',
      url: isEs ? '/es/san-blas-overnight-stays' : '/san-blas-overnight-stays',
    },
    sailing: {
      label: isEs
        ? `Veleros y Chárteres Privados · ${packages.length} Embarcaciones`
        : `Sailing & Private Charters · ${packages.length} Vessels`,
      h1: isEs ? 'Veleros y Chárteres Privados' : 'Sailing & Private Charters',
      description: isEs
        ? 'Veleros monocasco y catamaranes privados, con experiencias de navegación personalizadas adaptadas a sus fechas de viaje y grupo.'
        : 'Private monohull sailboats and catamarans, with personalized sailing experiences tailored to your travel dates and group.',
      atmosphereNote: isEs
        ? 'Travesías privadas con capitán y pensión completa por cayos vírgenes'
        : 'Private voyages with skipper & full board across remote outer cays',
      heroBgClass: 'bg-[#071C22]',
      heroSeamGradient:
        'from-[#071C22] via-[#071C22]/60 to-transparent',
      imagePositionClass: 'object-[52%_68%]',
      ctaCategory: 'sailing',
      ctaText: isEs ? 'Solicitar Cotización' : 'Request Sailing Quote',
      url: isEs ? '/es/san-blas-sailing' : '/san-blas-sailing',
    },
  };

  const activeCopy = categoryCopy[activeCategory];
  const categoryOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : SITE_ORIGIN;
  const categoryShareUrl = `${categoryOrigin}${activeCopy.url}`;

  const getDepartureLabel = (pkg: PackageRouteEntry): string => {
    if (pkg.id === 'day-tour-panama-city') {
      return isEs
        ? 'Salida: Ciudad de Panamá · 4x4 incluido'
        : 'Departs Panama City · 4x4 included';
    }
    if (pkg.id === 'day-tour-port') {
      return isEs
        ? 'Salida: Puerto Cartí · Embarque directo'
        : 'Departs Cartí Port · Direct boarding';
    }
    if (pkg.parentCategory === 'overnight-stays') {
      return isEs
        ? 'Ciudad de Panamá · 4x4 y lancha incluidos'
        : 'Panama City · 4x4 & boat included';
    }
    return isEs
      ? 'Chárter privado · Comarca Guna Yala'
      : 'Private Charter · Guna Yala';
  };

  // Visibility flags for coordinated transition stages
  const showPortalContent =
    phase === 'glass-cover' ||
    phase === 'glass-part' ||
    phase === 'reveal' ||
    phase === 'open' ||
    phase === 'switch-cover' ||
    phase === 'switch-part' ||
    phase === 'closing-enter' ||
    phase === 'closing-curtain';

  const showPhotoExpansion =
    phase === 'response' || phase === 'expand' || phase === 'glass-cover';

  const showGlassCurtain =
    phase === 'glass-cover' ||
    phase === 'glass-part' ||
    phase === 'reveal' ||
    phase === 'switch-cover' ||
    phase === 'switch-part' ||
    phase === 'closing-enter' ||
    phase === 'closing-curtain' ||
    phase === 'closing-reveal';

  const glassPanelsParted =
    phase === 'glass-part' ||
    phase === 'reveal' ||
    phase === 'switch-part' ||
    phase === 'closing-enter' ||
    phase === 'closing-reveal';

  const glassPanelsOpacityZero =
    phase === 'glass-part' ||
    phase === 'reveal' ||
    phase === 'switch-part' ||
    phase === 'closing-enter' ||
    phase === 'closing-reveal';

  // Photographic expansion geometry
  const fallbackRect: PortalOriginRect = {
    top: typeof window !== 'undefined' ? window.innerHeight * 0.35 : 280,
    left: typeof window !== 'undefined' ? window.innerWidth * 0.3 : 420,
    width: 360,
    height: 170,
  };
  const rect = transitionRect || fallbackRect;
  const isExpanded = phase === 'expand' || phase === 'glass-cover';

  const photoContainerStyle: React.CSSProperties = isExpanded
    ? {
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100dvh',
        borderRadius: '0px',
        opacity: phase === 'glass-cover' ? 0 : 1,
        transform: 'scale(1)',
        boxShadow: '0 0 0 0 rgba(197, 164, 107, 0)',
        transition:
          phase === 'glass-cover'
            ? 'opacity 200ms ease-out'
            : 'top 300ms cubic-bezier(0.22, 1, 0.36, 1), left 300ms cubic-bezier(0.22, 1, 0.36, 1), width 300ms cubic-bezier(0.22, 1, 0.36, 1), height 300ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 300ms cubic-bezier(0.22, 1, 0.36, 1), transform 300ms cubic-bezier(0.22, 1, 0.36, 1)',
      }
    : {
        position: 'fixed',
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        borderRadius: '20px',
        opacity: 1,
        transform: 'scale(1.02)',
        boxShadow: '0 0 0 2px #C5A46B, 0 18px 48px rgba(197, 164, 107, 0.45)',
        transition: 'transform 110ms ease-out, box-shadow 110ms ease-out',
      };

  const categoryNavItems: {
    id: LandingExperienceType;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
    href: string;
  }[] = [
    {
      id: 'day-trips',
      label: isEs ? 'Pasadías' : 'Day Tours',
      shortLabel: isEs ? 'Pasadías' : 'Day Tours',
      icon: <Sun className="w-3.5 h-3.5 shrink-0" />,
      href: isEs ? '/es/san-blas-day-trips' : '/san-blas-day-trips',
    },
    {
      id: 'overnight-stays',
      label: isEs ? 'Estadías en Islas' : 'Overnight Stays',
      shortLabel: isEs ? 'Estadías' : 'Overnight',
      icon: <Moon className="w-3.5 h-3.5 shrink-0" />,
      href: isEs ? '/es/san-blas-overnight-stays' : '/san-blas-overnight-stays',
    },
    {
      id: 'sailing',
      label: isEs ? 'Veleros y Privados' : 'Sailing & Private Charters',
      shortLabel: isEs ? 'Veleros' : 'Sailing',
      icon: <Anchor className="w-3.5 h-3.5 shrink-0" />,
      href: isEs ? '/es/san-blas-sailing' : '/san-blas-sailing',
    },
  ];

  return (
    <>
      {/* ============================================================
          1. FULL-SCREEN IMMERSIVE EXPERIENCE PORTAL (MOUNTED ABOVE HOMEPAGE)
         ============================================================ */}
      {showPortalContent && (
        <div
          ref={portalRootRef}
          role="dialog"
          aria-modal="true"
          aria-label={activeCopy.h1}
          tabIndex={-1}
          data-experience-portal="true"
          data-portal-category={activeCategory}
          data-portal-phase={phase}
          className={`fixed inset-0 h-[100dvh] z-[55] flex flex-col overflow-hidden bg-[#FAF8F2] text-[#173D36] outline-none transition-all duration-300 ${
            phase === 'closing-curtain'
              ? 'scale-[0.985] opacity-85'
              : 'scale-100 opacity-100'
          }`}
        >
          {/* Fixed Flex-Column Portal Top Navigation Bar (shrink-0 above single scroll container) */}
          <header className="relative z-30 shrink-0 bg-[#071722]/96 backdrop-blur-xl border-b border-[#C5A46B]/30 text-[#FAF8F2] shadow-lg">
            <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
              <div className="flex items-center justify-between gap-2 sm:gap-4 min-h-[60px] sm:min-h-[68px] py-2">
                {/* Left: Back to Experiences + Brand Mark */}
                <div className="flex items-center gap-3 sm:gap-4 min-w-0 shrink-0">
                  <button
                    type="button"
                    onClick={onRequestClose}
                    data-portal-back="true"
                    className="group inline-flex items-center gap-2 min-h-[40px] px-3 sm:px-3.5 py-2 rounded-xl bg-white/8 hover:bg-[#C5A46B]/20 border border-[#C5A46B]/35 hover:border-[#C5A46B] text-[#F7E8C8] hover:text-white text-xs font-medium tracking-wide transition-all cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C5A46B]"
                  >
                    <ArrowLeft className="w-4 h-4 text-[#C5A46B] transition-transform duration-200 group-hover:-translate-x-0.5 shrink-0" />
                    <span>{isEs ? 'Volver a las experiencias' : 'Back to Experiences'}</span>
                  </button>

                  <span className="hidden xl:inline-block h-5 w-px bg-[#C5A46B]/30" aria-hidden="true" />
                  <span className="hidden xl:inline-block font-brand text-sm tracking-[0.22em] text-[#D6BA80] whitespace-nowrap">
                    GUNA YALA
                  </span>
                </div>

                {/* Center: Responsive Category Navigation Bar (Desktop) */}
                <nav
                  aria-label={isEs ? 'Categorías de experiencias' : 'Experience categories'}
                  className="hidden md:flex items-center gap-1 p-1 rounded-2xl bg-[#0B2924]/90 border border-[#C5A46B]/35 shadow-inner"
                >
                  {categoryNavItems.map((item) => {
                    const isActive = activeCategory === item.id;
                    return (
                      <a
                        key={item.id}
                        href={item.href}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                            return;
                          }
                          e.preventDefault();
                          if (item.id !== activeCategory) {
                            onSwitchCategory(item.id);
                          }
                        }}
                        aria-current={isActive ? 'page' : undefined}
                        className={`inline-flex items-center gap-1.5 px-3.5 lg:px-4 py-2 rounded-xl text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C5A46B] ${
                          isActive
                            ? 'bg-[#C5A46B] text-[#071722] font-semibold shadow-sm'
                            : 'text-[#FAF8F2]/85 hover:text-white hover:bg-white/10'
                        }`}
                      >
                        <span className={isActive ? 'text-[#071722]' : 'text-[#55B8B3]'}>
                          {item.icon}
                        </span>
                        <span>{item.label}</span>
                      </a>
                    );
                  })}
                </nav>

                {/* Right: Language Switcher + Close */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex items-center gap-0.5 bg-[#0B2924]/80 border border-[#C5A46B]/30 rounded-xl p-0.5 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => onLanguageChange('en')}
                      className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg transition-colors cursor-pointer ${
                        currentLang === 'en'
                          ? 'bg-[#C5A46B] text-[#071722] font-bold'
                          : 'text-[#FAF8F2]/80 hover:text-white'
                      }`}
                      aria-label="Switch to English"
                    >
                      <FlagUS className="w-3.5 h-2.5" />
                      <span>EN</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onLanguageChange('es')}
                      className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg transition-colors cursor-pointer ${
                        currentLang === 'es'
                          ? 'bg-[#C5A46B] text-[#071722] font-bold'
                          : 'text-[#FAF8F2]/80 hover:text-white'
                      }`}
                      aria-label="Cambiar a Español"
                    >
                      <FlagPanama className="w-3.5 h-2.5" />
                      <span>ES</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={onRequestClose}
                    aria-label={isEs ? 'Cerrar portal de experiencias' : 'Close experience portal'}
                    className="min-w-[40px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] inline-flex items-center justify-center rounded-xl text-[#FAF8F2]/80 hover:text-white hover:bg-white/10 border border-transparent hover:border-[#C5A46B]/30 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C5A46B]"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Mobile / Small Tablet Responsive Category Switcher Bar (Zero Horizontal Overflow) */}
              <nav
                aria-label={isEs ? 'Categorías de experiencias' : 'Experience categories'}
                className="grid grid-cols-3 gap-1 pb-2.5 md:hidden"
              >
                {categoryNavItems.map((item) => {
                  const isActive = activeCategory === item.id;
                  return (
                    <a
                      key={item.id}
                      href={item.href}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                          return;
                        }
                        e.preventDefault();
                        if (item.id !== activeCategory) {
                          onSwitchCategory(item.id);
                        }
                      }}
                      aria-current={isActive ? 'page' : undefined}
                      className={`flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-[11px] font-medium transition-all text-center truncate cursor-pointer border ${
                        isActive
                          ? 'bg-[#C5A46B] text-[#071722] border-[#C5A46B] font-semibold shadow-sm'
                          : 'bg-[#0B2924]/85 text-[#FAF8F2]/85 border-[#C5A46B]/25 hover:text-white'
                      }`}
                    >
                      <span className={isActive ? 'text-[#071722]' : 'text-[#55B8B3]'}>
                        {item.icon}
                      </span>
                      <span className="truncate">{item.shortLabel}</span>
                    </a>
                  );
                })}
              </nav>
            </div>
          </header>

          {/* Single Vertical Scrollable Portal Content Container */}
          <div
            ref={scrollContainerRef}
            data-portal-scroll-container="true"
            className={`flex-1 min-h-0 overflow-x-hidden overscroll-contain scroll-smooth ${
              disableEscape ? 'overflow-y-hidden' : 'overflow-y-auto'
            }`}
          >
            {/* Compact Full-Width 45%/55% Split Editorial Hero — Normal Document Flow, Zero Clipping */}
            <section
              key={`hero-${activeCategory}-${cardAnimKey}`}
              className={`relative w-full ${activeCopy.heroBgClass} text-[#FAF8F2] border-b border-[#C5A46B]/40 animate-portal-hero`}
            >
              <div className="w-full grid grid-cols-1 lg:grid-cols-[45%_55%] items-stretch">
                {/* Left 45% Editorial Typography — Vertically Centered, Natural Height, Aligned with Catalog */}
                <div className="relative z-10 px-4 sm:px-6 lg:pl-[max(2rem,calc((100vw-80rem)/2+2rem))] lg:pr-8 py-8 lg:py-9 flex flex-col justify-center gap-3 lg:min-h-[324px]">
                  <div className="text-xs font-mono tracking-[0.16em] text-[#D6BA80]">
                    {activeCopy.label}
                  </div>

                  <h1 className="text-3xl sm:text-4xl lg:text-[2.45rem] font-serif font-normal text-white leading-[1.12] tracking-tight text-balance">
                    {activeCopy.h1}
                  </h1>

                  <p className="text-sm sm:text-[15px] text-[#E9DFCE] leading-relaxed font-light max-w-lg">
                    {activeCopy.description}
                  </p>

                  <div className="w-16 h-px bg-gradient-to-r from-[#C5A46B] to-transparent" aria-hidden="true" />

                  <div className="flex flex-wrap items-center gap-3 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onOpenBooking(activeCopy.ctaCategory)}
                      className="min-h-[40px] px-5 py-2 rounded-xl bg-[#C5A46B] hover:bg-[#d5b57a] text-[#071722] text-xs font-semibold tracking-wide transition-colors inline-flex items-center gap-2 shadow-md cursor-pointer whitespace-nowrap"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span>{activeCopy.ctaText}</span>
                    </button>

                    <SharePackageButton
                      shareUrl={categoryShareUrl}
                      packageTitle={activeCopy.h1}
                      currentLang={currentLang}
                      variant="outline"
                    />
                  </div>
                </div>

                {/* Right 55% Full-Bleed Destination Photography — Absolute-Fitted Inside Bounded Column */}
                <div className="relative w-full h-[220px] sm:h-[260px] lg:h-auto lg:min-h-[324px] overflow-hidden">
                  <img
                    src={categoryImage}
                    alt={activeCopy.h1}
                    className={`absolute inset-0 w-full h-full object-cover ${activeCopy.imagePositionClass}`}
                    loading="eager"
                  />
                  {/* Smooth Emerald Seam Blend Between Left Text Column and Vivid Photograph */}
                  <div
                    className={`hidden lg:block absolute inset-y-0 left-0 w-32 bg-gradient-to-r ${activeCopy.heroSeamGradient} pointer-events-none`}
                    aria-hidden="true"
                  />
                  <div
                    className={`lg:hidden absolute inset-x-0 top-0 h-14 bg-gradient-to-b ${activeCopy.heroSeamGradient} pointer-events-none`}
                    aria-hidden="true"
                  />
                  {/* Subtle Bottom Champagne-Gold Atmosphere Caption */}
                  <div className="absolute bottom-3 right-3 sm:bottom-4 sm:right-5 bg-[#071722]/75 backdrop-blur-md border border-[#C5A46B]/35 rounded-xl px-3.5 py-1.5 text-[11px] text-[#F7E8C8] max-w-[90%]">
                    {activeCopy.atmosphereNote}
                  </div>
                </div>
              </div>
            </section>

            {/* Immediate Package Catalog Grid — Normal Document Flow, Compact Top Padding */}
            <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-7 pb-14 space-y-5 sm:space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-[#E2D2BB] pb-3">
                <div className="space-y-1">
                  <div className="text-xs font-mono text-[#9E7C44] tracking-wider">
                    {activeCategory === 'day-trips'
                      ? isEs
                        ? `Paquetes disponibles · ${packages.length} pasadías`
                        : `Available packages · ${packages.length} day tours`
                      : activeCategory === 'overnight-stays'
                      ? isEs
                        ? `Islas anfitrionas y expedición · ${packages.length} opciones`
                        : `Host islands & expedition · ${packages.length} stays`
                      : isEs
                      ? `Embarcaciones privadas · ${packages.length} opciones`
                      : `Private vessels · ${packages.length} charter options`}
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-serif font-normal text-[#173D36]">
                    {activeCategory === 'day-trips'
                      ? isEs
                        ? 'Elige tu pasadía en San Blas'
                        : 'Choose Your San Blas Day Tour'
                      : activeCategory === 'overnight-stays'
                      ? isEs
                        ? 'Elige tu isla anfitriona o expedición'
                        : 'Choose Your Host Island or Expedition'
                      : isEs
                      ? 'Veleros monocasco y catamaranes privados'
                      : 'Private Monohull Sailboats & Catamarans'}
                  </h2>
                </div>
              </div>

              <div
                key={`grid-${activeCategory}-${cardAnimKey}`}
                className={`grid grid-cols-1 gap-6 sm:gap-7 items-stretch ${
                  packages.length === 2
                    ? 'md:grid-cols-2'
                    : packages.length === 3
                    ? 'md:grid-cols-3'
                    : 'md:grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {packages.map((pkg, index) => {
                  const pkgUrl = getPackageUrl(pkg, currentLang);
                  const pkgShareUrl = getPackageUrl(pkg, currentLang, true);
                  const isVesselCard = isSailingVesselPackage(pkg);

                  if (isVesselCard) {
                    return (
                      <SailingPackageCard
                        key={pkg.id}
                        pkg={pkg}
                        currentLang={currentLang}
                        index={index}
                        animateEntrance
                        onOpenPackage={onOpenPackage}
                        onOpenBooking={onOpenBooking}
                      />
                    );
                  }

                  const departureLabel = getDepartureLabel(pkg);

                  const displayPriceHeadline =
                    pkg.id === 'day-tour-panama-city'
                      ? dayTourRatesDisplay.headline
                      : pkg.id === 'day-tour-port'
                      ? dayTourRatesDisplay.portHeadline
                      : pkg.priceHeadline[currentLang];

                  const displayPriceSubline =
                    pkg.id === 'day-tour-panama-city'
                      ? dayTourRatesDisplay.subline
                      : pkg.priceSubline?.[currentLang];

                  const handleOpenPkg = (e: React.MouseEvent<HTMLAnchorElement>) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                      return;
                    }
                    e.preventDefault();
                    onOpenPackage(pkg);
                  };

                  return (
                    <article
                      key={pkg.id}
                      style={{ animationDelay: `${Math.min(index, 6) * 55}ms` }}
                      className="animate-portal-card group bg-white rounded-3xl border border-[#E2D2BB] hover:border-[#C5A46B] shadow-xs hover:shadow-xl transition-all duration-300 overflow-hidden flex flex-col justify-between h-full"
                    >
                      <div>
                        {/* Card Photography — Full Vessel Framing (No Overlays on Hulls) for Sailing */}
                        <a
                          href={pkgUrl}
                          onClick={handleOpenPkg}
                          className={`block relative overflow-hidden ${
                            isVesselCard
                              ? 'aspect-[16/10] bg-gradient-to-b from-[#071722] to-[#0B2924] p-3'
                              : 'aspect-[16/10] bg-[#071722]'
                          }`}
                        >
                          <img
                            src={pkg.image}
                            alt={pkg.title[currentLang]}
                            className={`w-full h-full ${
                              isVesselCard ? 'object-contain' : 'object-cover'
                            } group-hover:scale-[1.03] transition-transform duration-500`}
                            loading={index < 3 ? 'eager' : 'lazy'}
                          />
                        </a>

                        {/* Card Details Body */}
                        <div className="p-5 sm:p-6 space-y-3.5">
                          {/* Clean Unboxed Metadata Row */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#53645E]">
                            <span className="inline-flex items-center gap-1 min-w-0">
                              <MapPin className="w-3.5 h-3.5 text-[#C5A46B] shrink-0" />
                              <span className="truncate">{departureLabel}</span>
                            </span>
                            <span aria-hidden="true" className="text-[#C5A46B]">·</span>
                            <span className="inline-flex items-center gap-1 shrink-0">
                              <Clock className="w-3.5 h-3.5 text-[#55B8B3] shrink-0" />
                              <span>{pkg.duration[currentLang]}</span>
                            </span>
                          </div>

                          <h3 className="text-xl sm:text-[1.35rem] font-serif font-semibold text-[#173D36] leading-snug group-hover:text-[#0B2924] transition-colors">
                            <a href={pkgUrl} onClick={handleOpenPkg} className="hover:underline">
                              {pkg.title[currentLang]}
                            </a>
                          </h3>

                          <p className="text-xs sm:text-sm text-[#4A5568] font-light leading-relaxed line-clamp-3">
                            {pkg.subtitle[currentLang]}
                          </p>

                          {/* Pricing Information Banner Cleanly Below Photograph */}
                          <div className="p-3.5 rounded-2xl bg-[#FAF8F2] border border-[#E2D2BB] space-y-0.5">
                            <div className="text-sm sm:text-base font-mono tabular-nums font-bold text-[#173D36]">
                              {displayPriceHeadline}
                            </div>
                            {displayPriceSubline && (
                              <p className="text-[11px] font-mono text-[#53645E]">
                                {displayPriceSubline}
                              </p>
                            )}
                          </div>

                          {/* Verified Experience Highlights */}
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

                      {/* Card Actions */}
                      <div className="px-5 sm:px-6 pb-5 sm:pb-6 pt-2 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenBooking(
                                pkg.plannerCategory,
                                pkg.plannerDayTourPackageId,
                                pkg.plannerOvernightIslandId
                              )
                            }
                            className="flex-1 min-w-[136px] min-h-[44px] py-2.5 px-4 rounded-xl bg-[#173D36] hover:bg-[#0E2E28] text-white text-xs font-semibold tracking-wide transition-colors flex items-center justify-center gap-2 shadow-xs cursor-pointer whitespace-nowrap"
                          >
                            <Calendar className="w-3.5 h-3.5 text-[#C5A46B]" />
                            <span>
                              {pkg.kind === 'day-tour'
                                ? isEs
                                  ? 'Reservar ahora'
                                  : 'Book Now'
                                : isEs
                                ? 'Solicitar'
                                : 'Request'}
                            </span>
                          </button>

                          <a
                            href={pkgUrl}
                            onClick={handleOpenPkg}
                            className="min-h-[44px] py-2.5 px-4 rounded-xl bg-[#FAF8F2] hover:bg-[#F0E7D8] border border-[#E2D2BB] text-[#173D36] text-xs font-semibold tracking-wide transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            <span>{isEs ? 'Explorar' : 'Explore'}</span>
                            <ArrowRight className="w-3.5 h-3.5 text-[#C5A46B]" />
                          </a>
                        </div>

                        <div className="flex items-center justify-end pt-0.5">
                          <SharePackageButton
                            shareUrl={pkgShareUrl}
                            packageTitle={pkg.title[currentLang]}
                            currentLang={currentLang}
                            variant="subtle"
                          />
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Bottom Return & Direct Coordination Strip */}
              <div className="pt-4 border-t border-[#E2D2BB] flex flex-col sm:flex-row items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={onRequestClose}
                  className="inline-flex items-center gap-2 text-sm font-medium text-[#173D36] hover:text-[#9E7C44] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4 text-[#C5A46B]" />
                  <span>{isEs ? 'Volver a las experiencias' : 'Back to Experiences'}</span>
                </button>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenBooking(activeCopy.ctaCategory)}
                    className="min-h-[42px] px-5 py-2.5 rounded-xl bg-[#173D36] hover:bg-[#0E2E28] text-white text-xs font-semibold tracking-wide transition-colors cursor-pointer"
                  >
                    {activeCopy.ctaText}
                  </button>
                  <a
                    href="https://wa.me/50764443649"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[42px] px-4 py-2.5 rounded-xl border border-[#E2D2BB] hover:border-[#C5A46B] bg-white text-[#173D36] text-xs font-semibold tracking-wide transition-colors inline-flex items-center"
                  >
                    WhatsApp Petra
                  </a>
                </div>
              </div>
            </main>
          </div>
        </div>
      )}

      {/* ============================================================
          2. CINEMATIC PHOTOGRAPHIC EXPANSION LAYER (STAGES A & B)
             Always pointer-events-none — never blocks clicks
         ============================================================ */}
      {showPhotoExpansion && (
        <div
          aria-hidden="true"
          data-portal-photo-expansion="true"
          className="fixed inset-0 z-[58] pointer-events-none overflow-hidden"
        >
          <div style={photoContainerStyle} className="overflow-hidden bg-[#071722]">
            <img
              src={categoryImage}
              alt=""
              className={`w-full h-full object-cover ${activeCopy.imagePositionClass} brightness-105 saturate-110`}
            />
            <div
              className="absolute inset-0 transition-opacity duration-300"
              style={{
                background:
                  'linear-gradient(155deg, rgba(7,23,34,0.35) 0%, rgba(11,41,36,0.52) 55%, rgba(7,23,34,0.72) 100%)',
              }}
            />
            <div
              className={`absolute inset-0 flex flex-col items-center justify-center p-6 text-center transition-all duration-300 ${
                phase === 'expand' ? 'opacity-100 scale-100' : 'opacity-0 scale-95'
              }`}
            >
              <span className="text-[11px] font-mono uppercase tracking-[0.26em] text-[#E5CFA0] mb-2">
                Guna Yala Panama Travel
              </span>
              <span className="text-2xl sm:text-4xl font-serif text-white tracking-tight drop-shadow-md">
                {activeCopy.h1}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          3. LUXURY 5-PANEL TRANSLUCENT GLASS-CURTAIN LAYER (STAGE C & REVERSE)
             Always pointer-events-none — never blocks clicks
         ============================================================ */}
      {showGlassCurtain && (
        <div
          aria-hidden="true"
          data-portal-glass-curtain="true"
          className="fixed inset-0 z-[59] pointer-events-none overflow-hidden"
        >
          {GLASS_FACETS.map((facet) => {
            const isParted = glassPanelsParted;
            const isFadedOut = glassPanelsOpacityZero;
            const isInstantSetup =
              phase === 'glass-cover' ||
              phase === 'switch-cover' ||
              phase === 'closing-enter';
            const durationMs =
              phase === 'closing-curtain'
                ? 210
                : phase === 'closing-reveal'
                ? 280
                : 350;
            return (
              <div
                key={facet.id}
                className="absolute inset-0 will-change-transform"
                style={{
                  clipPath: facet.clipPath,
                  background: facet.gradient,
                  backdropFilter: 'blur(14px) saturate(135%)',
                  WebkitBackdropFilter: 'blur(14px) saturate(135%)',
                  transform: isParted
                    ? facet.exitTransform
                    : 'translate3d(0, 0, 0) rotate(0deg) scale(1)',
                  opacity: isFadedOut ? 0 : phase === 'switch-cover' ? 0.82 : 0.95,
                  transition: isInstantSetup
                    ? 'none'
                    : `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1) ${facet.staggerMs}ms, opacity ${durationMs}ms ease-out ${facet.staggerMs}ms`,
                }}
              >
                {/* Luminous champagne-gold beveled edges & subtle turquoise sheen */}
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="w-full h-full block"
                >
                  <defs>
                    <linearGradient id={`goldEdge-${facet.id}`} x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#F7E8C8" stopOpacity="0.8" />
                      <stop offset="50%" stopColor="#C5A46B" stopOpacity="0.55" />
                      <stop offset="100%" stopColor="#55B8B3" stopOpacity="0.65" />
                    </linearGradient>
                  </defs>
                  <polygon
                    points={facet.polygonPoints}
                    fill="none"
                    stroke={`url(#goldEdge-${facet.id})`}
                    strokeWidth="0.45"
                  />
                </svg>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
};
