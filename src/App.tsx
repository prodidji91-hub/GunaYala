import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Language, Experience, ExperienceCategory } from './types';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { ExperienceCatalog } from './components/ExperienceCatalog';
import { WhyUs } from './components/WhyUs';
import { ExperienceMatcher } from './components/ExperienceMatcher';
import { TheIslands } from './components/TheIslands';
import { InteractiveTravelMap } from './components/InteractiveTravelMap';
import { FloatingGallery } from './components/FloatingGallery';
import { ExperienceDetailModal } from './components/ExperienceDetailModal';
import { GunaStory } from './components/GunaStory';
import { Reviews } from './components/Reviews';
import { FaqSection } from './components/FaqSection';
import { TripPlannerSection } from './components/TripPlannerSection';
import { ExperienceBookingModal } from './components/planner/ExperienceBookingModal';
import { FinalCta } from './components/FinalCta';
import { Footer } from './components/Footer';
import { AdminAuthGuard } from './components/admin/AdminAuthGuard';
import { IslandDesignPreview } from './components/preview/IslandDesignPreview';
import { TermsAndConditionsPage } from './components/TermsAndConditionsPage';
import { LandingExperiencePage } from './components/landing/LandingExperiencePage';
import { PackageDetailPage } from './components/landing/PackageDetailPage';
import { PackageDetailModal } from './components/landing/PackageDetailModal';
import {
  ExperienceCategoryPortal,
  PortalOriginRect,
} from './components/ExperienceCategoryPortal';
import {
  updateSeoMetadata,
  applySeoConfig,
  SeoRoute,
} from './utils/seo';
import {
  getPackageById,
  getPackageRouteByPath,
  getPackageByLegacyExperienceParam,
  getPackageUrl,
  buildPackageSeoConfig,
  buildPackageSchemaJsonLd,
  PackageRouteEntry,
  ResolvedPackageRoute,
} from './data/packageRoutes';
import { EXPERIENCES_DATA } from './data/experiences';
import { supabase } from './lib/supabase';
import { TermsModal } from './components/TermsModal';
import { AudioDiagnosticPanel } from './components/AudioDiagnosticPanel';
import { CheckoutCompletePage } from './components/CheckoutCompletePage';
import { BusinessSuiteLayout } from './components/business-suite/BusinessSuiteLayout';

const isAuthCallbackUrl = (): boolean => {
  if (typeof window === 'undefined') return false;
  const hash = window.location.hash || '';
  const search = window.location.search || '';
  return (
    hash.includes('type=recovery') ||
    hash.includes('type=invite') ||
    hash.includes('access_token=') ||
    hash.includes('error=') ||
    hash.includes('error_code=') ||
    search.includes('code=') ||
    search.includes('type=recovery') ||
    search.includes('type=invite') ||
    search.includes('error=') ||
    search.includes('error_code=')
  );
};

import { normalizePath, getLandingRouteInfo, LandingExperienceType } from './utils/landingRoutes';
import { getCategoryRoutePath } from './utils/publicNavigation';
export { normalizePath, getLandingRouteInfo };

const NAV_SESSION_STORAGE_KEY = 'gypt_nav_context_v1';

interface AppHistoryState {
  activeCategory?: LandingExperienceType;
  categoryPortal?: LandingExperienceType;
  categoryPortalOriginPath?: string;
  packageOverlayId?: string;
  packageOverlayOriginPath?: string;
  packageOverlayCategory?: LandingExperienceType;
  packageOverlayScrollY?: number;
  packageOverlayDepth?: number;
  plannerModalOpen?: boolean;
  plannerCategory?: ExperienceCategory;
  plannerDayTourPackageId?: 'day-tour-panama-city' | 'day-tour-port';
  plannerOvernightIslandId?: string;
}

interface CategoryPortalState {
  category: LandingExperienceType;
  originRect: PortalOriginRect | null;
  originPath: string;
  openSignal: number;
}

interface PackageOverlayState {
  pkg: PackageRouteEntry;
  originPath: string;
  originCategory?: LandingExperienceType;
  savedScrollY: number;
  depth: number;
}

function isValidLandingCategory(value: unknown): value is LandingExperienceType {
  return value === 'day-trips' || value === 'overnight-stays' || value === 'sailing';
}

function readInitialCatalogCategory(): LandingExperienceType {
  if (typeof window === 'undefined') return 'day-trips';
  const histCategory = (window.history.state as AppHistoryState | null)?.activeCategory;
  if (isValidLandingCategory(histCategory)) return histCategory;
  try {
    const raw = window.sessionStorage.getItem(NAV_SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { activeCategory?: unknown };
      if (isValidLandingCategory(parsed.activeCategory)) {
        return parsed.activeCategory;
      }
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
  return 'day-trips';
}

function persistNavCategory(category: LandingExperienceType): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      NAV_SESSION_STORAGE_KEY,
      JSON.stringify({ activeCategory: category })
    );
  } catch {
    // Ignore storage access errors
  }
}

function localizeOriginPath(originPath: string, lang: Language): string {
  const hashIdx = originPath.indexOf('#');
  const hash = hashIdx >= 0 ? originPath.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? originPath.slice(0, hashIdx) : originPath;
  const queryIdx = withoutHash.indexOf('?');
  const pathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;

  const landingInfo = getLandingRouteInfo(pathname);
  if (landingInfo.type) {
    const base = lang === 'es' ? `/es/san-blas-${landingInfo.type}` : `/san-blas-${landingInfo.type}`;
    return `${base}${hash}`;
  }

  const params = new URLSearchParams(queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : '');
  if (lang === 'es') {
    params.set('lang', 'es');
  } else {
    params.delete('lang');
  }
  const qs = params.toString();
  return `${pathname || '/'}${qs ? `?${qs}` : ''}${hash}`;
}

export default function App() {
  const [currentLang, setCurrentLang] = useState<Language>(() => {
    if (typeof window === 'undefined') return 'en';
    const pkgInfo = getPackageRouteByPath(window.location.pathname);
    if (pkgInfo) return pkgInfo.lang;
    const landingInfo = getLandingRouteInfo(window.location.pathname);
    if (landingInfo.lang) return landingInfo.lang;
    const params = new URLSearchParams(window.location.search);
    return params.get('lang') === 'es' ? 'es' : 'en';
  });

  const [activeCatalogCategory, setActiveCatalogCategory] = useState<LandingExperienceType>(
    readInitialCatalogCategory
  );
  const [categoryPortal, setCategoryPortal] = useState<CategoryPortalState | null>(null);
  const categoryPortalRef = useRef<CategoryPortalState | null>(null);
  categoryPortalRef.current = categoryPortal;
  const portalOpenSignalRef = useRef<number>(0);
  const portalOriginCardRef = useRef<HTMLElement | null>(null);
  const lastClosedPortalCategoryRef = useRef<LandingExperienceType | null>(null);
  const portalCloseInitiatedRef = useRef<boolean>(false);
  const [recentlyReturnedCategory, setRecentlyReturnedCategory] = useState<LandingExperienceType | null>(null);
  const returnHighlightTimerRef = useRef<number | null>(null);
  const skipNextHashScrollRef = useRef<boolean>(false);

  const [packageOverlay, setPackageOverlay] = useState<PackageOverlayState | null>(null);
  const packageOverlayRef = useRef<PackageOverlayState | null>(null);
  packageOverlayRef.current = packageOverlay;
  const pendingScrollRestoreRef = useRef<number | null>(null);
  const isInitialMountRef = useRef<boolean>(true);

  const [selectedExperienceForModal, setSelectedExperienceForModal] = useState<Experience | null>(null);
  const [isTermsModalOpen, setIsTermsModalOpen] = useState<boolean>(false);
  const [termsModalTab, setTermsModalTab] = useState<'overnight' | 'day-trip'>('day-trip');

  useEffect(() => {
    return () => {
      if (returnHighlightTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(returnHighlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleOpenTerms = (e: Event) => {
      const customEvent = e as CustomEvent<'overnight' | 'day-trip'>;
      if (customEvent.detail) {
        setTermsModalTab(customEvent.detail);
      }
      setIsTermsModalOpen(true);
    };
    window.addEventListener('open-terms', handleOpenTerms as EventListener);
    return () => {
      window.removeEventListener('open-terms', handleOpenTerms as EventListener);
    };
  }, []);

  // Dedicated Experience Booking Modal State
  const [isPlannerModalOpen, setIsPlannerModalOpen] = useState<boolean>(false);
  const [plannerModalCategory, setPlannerModalCategory] = useState<ExperienceCategory | undefined>(undefined);
  const [plannerModalDayTourPackageId, setPlannerModalDayTourPackageId] = useState<'day-tour-panama-city' | 'day-tour-port' | undefined>(undefined);
  const [plannerModalOvernightIslandId, setPlannerModalOvernightIslandId] = useState<string | undefined>(undefined);
  const [plannerPreSelectedCategory, setPlannerPreSelectedCategory] = useState<ExperienceCategory | ''>('');
  const [plannerPreSelectedDayTourPackageId, setPlannerPreSelectedDayTourPackageId] = useState<'day-tour-panama-city' | 'day-tour-port' | undefined>(undefined);
  const [plannerPreSelectedOvernightIslandId, setPlannerPreSelectedOvernightIslandId] = useState<string | undefined>(undefined);

  // Centralized Background Scroll Lock across html + body (eliminates double scrollbar while preserving exact scrollY)
  const isAnyOverlayOpen = Boolean(
    categoryPortal ||
      packageOverlay ||
      isPlannerModalOpen ||
      selectedExperienceForModal ||
      isTermsModalOpen
  );

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    if (isAnyOverlayOpen) {
      const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
      if (scrollbarWidth > 0) {
        document.body.style.paddingRight = `${scrollbarWidth}px`;
      }
    } else {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
      document.body.style.paddingRight = '';
    }

    return () => {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
      document.body.style.paddingRight = '';
    };
  }, [isAnyOverlayOpen]);

  // Route State
  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (window.location.pathname.startsWith('/admin')) return true;
    if (isAuthCallbackUrl()) {
      window.history.replaceState(
        {},
        '',
        '/admin' + window.location.search + window.location.hash
      );
      return true;
    }
    return false;
  });

  const [isPreviewRoute, setIsPreviewRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname.startsWith('/island-design-preview');
  });

  const [isTermsRoute, setIsTermsRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname.startsWith('/terms-and-conditions');
  });

  const [isCheckoutCompleteRoute, setIsCheckoutCompleteRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname.startsWith('/checkout/complete');
  });

  const [isBusinessSuiteRoute, setIsBusinessSuiteRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname.startsWith('/business-suite');
  });

  const [landingRoute, setLandingRoute] = useState<LandingExperienceType | null>(() => {
    if (typeof window === 'undefined') return null;
    return getLandingRouteInfo(window.location.pathname).type;
  });

  const [packageRoute, setPackageRoute] = useState<ResolvedPackageRoute | null>(() => {
    if (typeof window === 'undefined') return null;
    return getPackageRouteByPath(window.location.pathname);
  });

  const navigateToUrl = useCallback((targetUrl: string) => {
    if (typeof window === 'undefined') return;
    const prevOverlay = packageOverlayRef.current;
    if (prevOverlay) {
      setPackageOverlay(null);
    }
    if (categoryPortalRef.current) {
      setCategoryPortal(null);
    }
    window.history.pushState(
      { activeCategory: activeCatalogCategory },
      '',
      targetUrl
    );
    window.dispatchEvent(new Event('popstate'));
    if (!targetUrl.includes('#')) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [activeCatalogCategory]);

  // Opens the full-screen Experience Portal ABOVE the stationary mounted homepage (zero unmounting, zero scroll)
  const handleSelectCatalogCategory = useCallback(
    (
      nextCategory: LandingExperienceType,
      originRect?: PortalOriginRect,
      triggerElement?: HTMLElement | null
    ) => {
      setActiveCatalogCategory(nextCategory);
      persistNavCategory(nextCategory);

      if (typeof document !== 'undefined') {
        portalOriginCardRef.current =
          triggerElement ||
          (document.querySelector(`[data-category-card="${nextCategory}"]`) as HTMLElement | null);
      }

      const existingPortal = categoryPortalRef.current;
      const originPath =
        existingPortal?.originPath ||
        (typeof window !== 'undefined'
          ? window.location.pathname + window.location.search + window.location.hash
          : currentLang === 'es'
          ? '/?lang=es'
          : '/');
      const targetUrl = getCategoryRoutePath(nextCategory, currentLang);

      if (typeof window !== 'undefined') {
        const nextHistoryState: AppHistoryState = {
          activeCategory: nextCategory,
          categoryPortal: nextCategory,
          categoryPortalOriginPath: originPath,
        };
        if (existingPortal) {
          window.history.replaceState(nextHistoryState, '', targetUrl);
        } else {
          window.history.pushState(nextHistoryState, '', targetUrl);
        }
      }

      portalOpenSignalRef.current += 1;
      lastClosedPortalCategoryRef.current = nextCategory;
      setCategoryPortal({
        category: nextCategory,
        originRect: originRect ?? null,
        originPath,
        openSignal: portalOpenSignalRef.current,
      });
    },
    [currentLang]
  );

  // Switches categories smoothly inside the already-open Experience Portal
  const handleSwitchPortalCategory = useCallback(
    (nextCategory: LandingExperienceType) => {
      const currentPortal = categoryPortalRef.current;
      if (!currentPortal || currentPortal.category === nextCategory) return;

      setActiveCatalogCategory(nextCategory);
      persistNavCategory(nextCategory);
      lastClosedPortalCategoryRef.current = nextCategory;

      if (typeof document !== 'undefined') {
        const matchedCard = document.querySelector(
          `[data-category-card="${nextCategory}"]`
        ) as HTMLElement | null;
        if (matchedCard) {
          portalOriginCardRef.current = matchedCard;
        }
      }

      if (typeof window !== 'undefined') {
        const existing = (window.history.state || {}) as AppHistoryState;
        const targetUrl = getCategoryRoutePath(nextCategory, currentLang);
        window.history.replaceState(
          {
            ...existing,
            activeCategory: nextCategory,
            categoryPortal: nextCategory,
            categoryPortalOriginPath: currentPortal.originPath,
          },
          '',
          targetUrl
        );
      }

      setCategoryPortal((prev) =>
        prev
          ? {
              ...prev,
              category: nextCategory,
            }
          : null
      );
    },
    [currentLang]
  );

  // Requests closing the Experience Portal back to the stationary homepage (zero scrollIntoView / scrollTo)
  const handleRequestClosePortal = useCallback(() => {
    const activePortal = categoryPortalRef.current;
    if (!activePortal) return;

    lastClosedPortalCategoryRef.current = activePortal.category;
    setCategoryPortal(null);

    if (typeof window !== 'undefined') {
      const histState = (window.history.state || {}) as AppHistoryState;
      if (histState.categoryPortal) {
        portalCloseInitiatedRef.current = true;
        window.history.back();
        return;
      }
      window.history.replaceState(
        { activeCategory: activePortal.category },
        '',
        activePortal.originPath || (currentLang === 'es' ? '/?lang=es' : '/')
      );
    }
  }, [currentLang]);

  // Restores keyboard focus cleanly without scrolling and triggers subtle originating card highlight
  const handlePortalCloseComplete = useCallback(() => {
    const returnCard = portalOriginCardRef.current;
    if (returnCard && returnCard.isConnected) {
      try {
        returnCard.focus({ preventScroll: true });
      } catch {
        // Ignore focus errors in restricted contexts
      }
    }

    const returnedCat = lastClosedPortalCategoryRef.current;
    if (returnedCat && typeof window !== 'undefined') {
      if (returnHighlightTimerRef.current !== null) {
        window.clearTimeout(returnHighlightTimerRef.current);
      }
      setRecentlyReturnedCategory(returnedCat);
      returnHighlightTimerRef.current = window.setTimeout(() => {
        setRecentlyReturnedCategory(null);
        returnHighlightTimerRef.current = null;
      }, 750);
    }
  }, []);

  const handleOpenPackageFromView = useCallback(
    (pkg: PackageRouteEntry) => {
      if (typeof window === 'undefined') return;
      const currentOverlay = packageOverlayRef.current;
      const activePortal = categoryPortalRef.current;
      const savedScrollY = currentOverlay ? currentOverlay.savedScrollY : window.scrollY;
      const originPath = currentOverlay
        ? currentOverlay.originPath
        : window.location.pathname + window.location.search + window.location.hash;
      const originCategory = currentOverlay
        ? currentOverlay.originCategory
        : activePortal?.category || landingRoute || activeCatalogCategory;
      const nextDepth = currentOverlay ? currentOverlay.depth + 1 : 1;

      const targetUrl = getPackageUrl(pkg, currentLang);
      const nextState: AppHistoryState = {
        activeCategory: activePortal?.category || activeCatalogCategory,
        categoryPortal: activePortal?.category,
        categoryPortalOriginPath: activePortal?.originPath,
        packageOverlayId: pkg.id,
        packageOverlayOriginPath: originPath,
        packageOverlayCategory: originCategory,
        packageOverlayScrollY: savedScrollY,
        packageOverlayDepth: nextDepth,
      };

      window.history.pushState(nextState, '', targetUrl);
      setPackageOverlay({
        pkg,
        originPath,
        originCategory,
        savedScrollY,
        depth: nextDepth,
      });
    },
    [activeCatalogCategory, currentLang, landingRoute]
  );

  const handleSwitchPackage = useCallback(
    (targetPkg: PackageRouteEntry) => {
      if (packageOverlayRef.current) {
        handleOpenPackageFromView(targetPkg);
        return;
      }
      if (typeof window !== 'undefined') {
        const targetUrl = getPackageUrl(targetPkg, currentLang);
        window.history.pushState({}, '', targetUrl);
        setPackageRoute({ pkg: targetPkg, lang: currentLang });
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [currentLang, handleOpenPackageFromView]
  );

  const handleClosePackageOverlay = useCallback(() => {
    const activeOverlay = packageOverlayRef.current;
    if (!activeOverlay) return;

    if (typeof window !== 'undefined') {
      const histState = (window.history.state || {}) as AppHistoryState;
      const depth = histState.packageOverlayDepth || activeOverlay.depth || 1;
      const targetScrollY = histState.packageOverlayScrollY ?? activeOverlay.savedScrollY;
      pendingScrollRestoreRef.current = categoryPortalRef.current ? null : targetScrollY;

      if (window.history.length > depth) {
        window.history.go(-depth);
        return;
      }

      const activePortal = categoryPortalRef.current;
      window.history.replaceState(
        {
          activeCategory: activeOverlay.originCategory || activeCatalogCategory,
          categoryPortal: activePortal?.category,
          categoryPortalOriginPath: activePortal?.originPath,
        },
        '',
        activeOverlay.originPath || (currentLang === 'es' ? '/?lang=es' : '/')
      );
      setPackageOverlay(null);
      if (!activePortal) {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: targetScrollY, behavior: 'auto' });
        });
      }
      return;
    }

    setPackageOverlay(null);
  }, [activeCatalogCategory, currentLang]);

  const handleLanguageChange = (newLang: Language) => {
    setCurrentLang(newLang);
    if (typeof window !== 'undefined') {
      const activePortal = categoryPortalRef.current;
      const activeOverlay = packageOverlayRef.current;
      if (activeOverlay) {
        const localizedOrigin = localizeOriginPath(activeOverlay.originPath, newLang);
        const localizedPortalOrigin = activePortal
          ? localizeOriginPath(activePortal.originPath, newLang)
          : undefined;
        const targetPkgUrl = getPackageUrl(activeOverlay.pkg, newLang);
        const existing = (window.history.state || {}) as AppHistoryState;
        window.history.replaceState(
          {
            ...existing,
            packageOverlayOriginPath: localizedOrigin,
            categoryPortalOriginPath: localizedPortalOrigin ?? existing.categoryPortalOriginPath,
          },
          '',
          targetPkgUrl
        );
        setPackageOverlay({
          ...activeOverlay,
          originPath: localizedOrigin,
        });
        if (activePortal && localizedPortalOrigin) {
          setCategoryPortal({
            ...activePortal,
            originPath: localizedPortalOrigin,
          });
        }
        return;
      }

      if (activePortal) {
        const localizedPortalOrigin = localizeOriginPath(activePortal.originPath, newLang);
        const targetCategoryUrl = getCategoryRoutePath(activePortal.category, newLang);
        const existing = (window.history.state || {}) as AppHistoryState;
        window.history.replaceState(
          {
            ...existing,
            activeCategory: activePortal.category,
            categoryPortal: activePortal.category,
            categoryPortalOriginPath: localizedPortalOrigin,
          },
          '',
          targetCategoryUrl
        );
        setCategoryPortal({
          ...activePortal,
          originPath: localizedPortalOrigin,
        });
        return;
      }

      const path = window.location.pathname;
      const pkgInfo = getPackageRouteByPath(path);
      if (pkgInfo) {
        const targetUrl = getPackageUrl(pkgInfo.pkg, newLang);
        window.history.replaceState(window.history.state || {}, '', targetUrl);
        setPackageRoute({ pkg: pkgInfo.pkg, lang: newLang });
        return;
      }

      const landingInfo = getLandingRouteInfo(path);
      if (landingInfo.type) {
        const targetUrl = newLang === 'es' ? `/es/san-blas-${landingInfo.type}` : `/san-blas-${landingInfo.type}`;
        window.history.replaceState(window.history.state || {}, '', targetUrl);
        return;
      }

      if (path.startsWith('/terms-and-conditions')) {
        const targetUrl = newLang === 'es' ? `${path}?lang=es` : path;
        window.history.replaceState(window.history.state || {}, '', targetUrl);
        return;
      }

      const url = new URL(window.location.href);
      if (newLang === 'es') {
        url.searchParams.set('lang', 'es');
      } else {
        url.searchParams.delete('lang');
      }
      window.history.replaceState(window.history.state || {}, '', url.pathname + url.search + url.hash);
    }
  };

  // Dynamically update document SEO metadata when language, route, portal, or package overlay changes
  useEffect(() => {
    const activeSeoPkg = packageRoute?.pkg || packageOverlay?.pkg;
    if (activeSeoPkg) {
      applySeoConfig(
        buildPackageSeoConfig(activeSeoPkg, currentLang),
        buildPackageSchemaJsonLd(activeSeoPkg, currentLang)
      );
      return;
    }

    let route: SeoRoute = 'home';
    const activeCategory = categoryPortal?.category;
    if (activeCategory === 'day-trips') {
      route = 'landing-day-trips';
    } else if (activeCategory === 'overnight-stays') {
      route = 'landing-overnight-stays';
    } else if (activeCategory === 'sailing') {
      route = 'landing-sailing';
    } else if (typeof window !== 'undefined') {
      const path = window.location.pathname;
      const landingInfo = getLandingRouteInfo(path);
      if (landingInfo.type === 'day-trips') {
        route = 'landing-day-trips';
      } else if (landingInfo.type === 'overnight-stays') {
        route = 'landing-overnight-stays';
      } else if (landingInfo.type === 'sailing') {
        route = 'landing-sailing';
      } else if (path.startsWith('/terms-and-conditions/day-tour')) {
        route = 'terms-day-tour';
      } else if (path.startsWith('/terms-and-conditions/overnight')) {
        route = 'terms-overnight';
      } else if (path.startsWith('/terms-and-conditions')) {
        route = 'terms-hub';
      }
    }
    updateSeoMetadata(route, currentLang);
  }, [currentLang, isTermsRoute, landingRoute, categoryPortal, packageRoute, packageOverlay]);

  // Handle opening/closing Experience Detail Modal safely
  const handleSetExperienceModal = (exp: Experience | null) => {
    setSelectedExperienceForModal(exp);
  };

  useEffect(() => {
    const handleLocationChange = () => {
      const wasInitialMount = isInitialMountRef.current;
      isInitialMountRef.current = false;

      const prevOverlay = packageOverlayRef.current;
      const prevPortal = categoryPortalRef.current;
      const wasCloseInitiated = portalCloseInitiatedRef.current;
      portalCloseInitiatedRef.current = false;

      const pathname = window.location.pathname;
      const atAdmin = pathname.startsWith('/admin') || isAuthCallbackUrl();
      const atPreview = pathname.startsWith('/island-design-preview');
      const atTerms = pathname.startsWith('/terms-and-conditions');
      const atCheckoutComplete = pathname.startsWith('/checkout/complete');
      const atBusinessSuite = pathname.startsWith('/business-suite');

      if (atAdmin && !pathname.startsWith('/admin')) {
        window.history.replaceState(
          {},
          '',
          '/admin' + window.location.search + window.location.hash
        );
      }

      const params = new URLSearchParams(window.location.search);
      const langParam = params.get('lang');
      const expParam = params.get('experience') || params.get('exp');

      // Direct canonical upgrade for legacy ?experience=<id> deep links
      if (
        expParam &&
        !atAdmin &&
        !atPreview &&
        !atTerms &&
        !atCheckoutComplete &&
        !atBusinessSuite
      ) {
        const matchedPkg = getPackageByLegacyExperienceParam(expParam);
        if (matchedPkg) {
          const targetLang: Language = langParam === 'es' ? 'es' : 'en';
          const canonicalPkgUrl = getPackageUrl(matchedPkg, targetLang);
          window.history.replaceState({}, '', canonicalPkgUrl);
          setIsAdminRoute(false);
          setIsPreviewRoute(false);
          setIsTermsRoute(false);
          setIsCheckoutCompleteRoute(false);
          setIsBusinessSuiteRoute(false);
          setLandingRoute(null);
          setCategoryPortal(null);
          setPackageOverlay(null);
          setPackageRoute({ pkg: matchedPkg, lang: targetLang });
          setCurrentLang(targetLang);
          setSelectedExperienceForModal(null);
          return;
        }
      }

      const resolvedPackage = getPackageRouteByPath(pathname);
      const landingInfo = getLandingRouteInfo(pathname);
      const histState = (window.history.state || {}) as AppHistoryState;

      // Restore catalog category cleanly on Back/Forward
      if (isValidLandingCategory(histState.activeCategory)) {
        setActiveCatalogCategory(histState.activeCategory);
        persistNavCategory(histState.activeCategory);
      }

      const canUseSpaOverlays =
        !wasInitialMount &&
        !atAdmin &&
        !atPreview &&
        !atTerms &&
        !atCheckoutComplete &&
        !atBusinessSuite;

      // On active SPA Back/Forward transitions, restore Experience Category Portal over stationary homepage
      const portalCategoryFromHistory =
        canUseSpaOverlays && isValidLandingCategory(histState.categoryPortal)
          ? histState.categoryPortal
          : null;

      // On active SPA Back/Forward transitions, restore URL-aware PackageDetailModal overlay
      // On initial page load or hard refresh, always render the standalone PackageDetailPage
      const overlayPkg =
        canUseSpaOverlays && histState.packageOverlayId
          ? getPackageById(histState.packageOverlayId) || resolvedPackage?.pkg || null
          : null;

      setIsAdminRoute(atAdmin);
      setIsPreviewRoute(atPreview);
      setIsTermsRoute(atTerms);
      setIsCheckoutCompleteRoute(atCheckoutComplete);
      setIsBusinessSuiteRoute(atBusinessSuite);

      if (portalCategoryFromHistory) {
        const portalOriginPath =
          histState.categoryPortalOriginPath || (langParam === 'es' ? '/?lang=es' : '/');
        if (!prevPortal) {
          portalOpenSignalRef.current += 1;
        }
        lastClosedPortalCategoryRef.current = portalCategoryFromHistory;
        setCategoryPortal({
          category: portalCategoryFromHistory,
          originRect: prevPortal?.originRect ?? null,
          originPath: portalOriginPath,
          openSignal: portalOpenSignalRef.current,
        });
      } else {
        if (prevPortal) {
          lastClosedPortalCategoryRef.current = prevPortal.category;
        }
        setCategoryPortal(null);
      }

      if (overlayPkg) {
        const originPath = histState.packageOverlayOriginPath || '/';
        const originLanding = portalCategoryFromHistory
          ? null
          : getLandingRouteInfo(originPath.split(/[?#]/)[0]).type;
        setLandingRoute(originLanding);
        setPackageRoute(null);
        setPackageOverlay({
          pkg: overlayPkg,
          originPath,
          originCategory: histState.packageOverlayCategory,
          savedScrollY: histState.packageOverlayScrollY ?? prevOverlay?.savedScrollY ?? 0,
          depth: histState.packageOverlayDepth ?? 1,
        });
      } else {
        setPackageOverlay(null);
        setPackageRoute(resolvedPackage);
        // When Category Portal is active, keep landingRoute null so Homepage stays mounted underneath
        setLandingRoute(resolvedPackage || portalCategoryFromHistory ? null : landingInfo.type);

        // If returning from a non-portal package overlay, restore exact scroll position; never scroll when portal stays active or closes
        if (
          prevOverlay &&
          !portalCategoryFromHistory &&
          !prevPortal &&
          !wasCloseInitiated &&
          !resolvedPackage &&
          !atAdmin &&
          !atPreview &&
          !atTerms &&
          !atCheckoutComplete &&
          !atBusinessSuite
        ) {
          const restoreY =
            pendingScrollRestoreRef.current ?? prevOverlay.savedScrollY ?? 0;
          pendingScrollRestoreRef.current = null;
          window.requestAnimationFrame(() => {
            window.scrollTo({ top: restoreY, behavior: 'auto' });
          });
        } else {
          pendingScrollRestoreRef.current = null;
        }
      }

      // Sync booking modal state with browser history Back/Forward
      if (histState.plannerModalOpen) {
        setPlannerModalCategory(histState.plannerCategory);
        setPlannerModalDayTourPackageId(histState.plannerDayTourPackageId);
        setPlannerModalOvernightIslandId(histState.plannerOvernightIslandId);
        setIsPlannerModalOpen(true);
      } else {
        setIsPlannerModalOpen(false);
      }

      // Legacy fallback if an unrecognized ?experience= matches static EXPERIENCES_DATA only
      if (expParam && !resolvedPackage && !overlayPkg) {
        const found = EXPERIENCES_DATA.find((e) => e.id === expParam || e.category === expParam);
        setSelectedExperienceForModal(found || null);
      } else {
        setSelectedExperienceForModal(null);
      }

      // Sync language cleanly from package route -> category route -> ?lang=es -> default en
      if (resolvedPackage) {
        setCurrentLang(resolvedPackage.lang);
      } else if (landingInfo.lang) {
        setCurrentLang(landingInfo.lang);
      } else {
        setCurrentLang(langParam === 'es' ? 'es' : 'en');
      }
    };

    handleLocationChange();

    // Stamp initial catalog category onto entry 0 of browser history for clean Back stepping
    const currentPathname = window.location.pathname;
    if (
      !currentPathname.startsWith('/admin') &&
      !currentPathname.startsWith('/business-suite') &&
      !getPackageRouteByPath(currentPathname)
    ) {
      const existing = (window.history.state || {}) as AppHistoryState;
      if (!existing.activeCategory) {
        window.history.replaceState(
          { ...existing, activeCategory: readInitialCatalogCategory() },
          '',
          window.location.pathname + window.location.search + window.location.hash
        );
      }
    }

    window.addEventListener('popstate', handleLocationChange);
    return () => window.removeEventListener('popstate', handleLocationChange);
  }, []);

  // Scroll cleanly to #hash targets ONLY on initial mount or returning from standalone subpages (never on overlay/portal close)
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      isAdminRoute ||
      isPreviewRoute ||
      isTermsRoute ||
      isCheckoutCompleteRoute ||
      isBusinessSuiteRoute ||
      landingRoute ||
      packageRoute ||
      categoryPortalRef.current ||
      packageOverlayRef.current
    ) {
      return;
    }

    if (skipNextHashScrollRef.current) {
      skipNextHashScrollRef.current = false;
      return;
    }

    const hashId = window.location.hash.replace(/^#/, '');
    if (hashId) {
      const timer = window.setTimeout(() => {
        const target = document.getElementById(hashId);
        if (target) {
          target.scrollIntoView({ behavior: 'smooth' });
        }
      }, 80);
      return () => window.clearTimeout(timer);
    }
  }, [
    isAdminRoute,
    isPreviewRoute,
    isTermsRoute,
    isCheckoutCompleteRoute,
    isBusinessSuiteRoute,
    landingRoute,
    packageRoute,
  ]);

  // Listen for Supabase PASSWORD_RECOVERY events
  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/admin')) {
          window.history.replaceState(
            {},
            '',
            '/admin' + window.location.search + window.location.hash
          );
        }
        setIsAdminRoute(true);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  const handleNavigateToPublic = useCallback(() => {
    if (typeof window !== 'undefined') {
      const url = currentLang === 'es' ? '/?lang=es#experiences' : '/#experiences';
      skipNextHashScrollRef.current = true;
      window.history.pushState({ activeCategory: activeCatalogCategory }, '', url);
      setIsAdminRoute(false);
      setIsPreviewRoute(false);
      setIsTermsRoute(false);
      setIsCheckoutCompleteRoute(false);
      setIsBusinessSuiteRoute(false);
      setLandingRoute(null);
      setCategoryPortal(null);
      setPackageRoute(null);
      setPackageOverlay(null);
      setIsPlannerModalOpen(false);
      window.requestAnimationFrame(() => {
        const expEl = document.getElementById('experiences');
        if (expEl) {
          expEl.scrollIntoView({ behavior: 'smooth' });
        }
      });
    }
  }, [activeCatalogCategory, currentLang]);

  const handleOpenPlanner = useCallback((
    category?: ExperienceCategory,
    dayTourPackageId?: 'day-tour-panama-city' | 'day-tour-port',
    overnightIslandId?: string
  ) => {
    const resolvedOvernightId =
      overnightIslandId ||
      (category === 'multi-day' ? 'multi-day-exploration' : undefined);

    if (category) {
      setPlannerModalCategory(category);
      setPlannerPreSelectedCategory(category);
    } else {
      setPlannerModalCategory(undefined);
    }
    setPlannerModalDayTourPackageId(dayTourPackageId);
    if (dayTourPackageId) {
      setPlannerPreSelectedDayTourPackageId(dayTourPackageId);
    } else if (category !== 'day-trip') {
      setPlannerPreSelectedDayTourPackageId(undefined);
    }
    setPlannerModalOvernightIslandId(resolvedOvernightId);
    setPlannerPreSelectedOvernightIslandId(resolvedOvernightId);

    // Push reversible non-sensitive history entry preserving underlying catalog/overlay state
    if (typeof window !== 'undefined') {
      const currentUrl =
        window.location.pathname + window.location.search + window.location.hash;
      const existing = (window.history.state || {}) as AppHistoryState;
      const modalState: AppHistoryState = {
        ...existing,
        activeCategory: existing.activeCategory || activeCatalogCategory,
        plannerModalOpen: true,
        plannerCategory: category,
        plannerDayTourPackageId: dayTourPackageId,
        plannerOvernightIslandId: resolvedOvernightId,
      };
      if (!existing.plannerModalOpen) {
        window.history.pushState(modalState, '', currentUrl);
      } else {
        window.history.replaceState(modalState, '', currentUrl);
      }
    }

    setIsPlannerModalOpen(true);
  }, [activeCatalogCategory]);

  const handleClosePlannerModal = useCallback(() => {
    if (typeof window !== 'undefined') {
      const histState = (window.history.state || {}) as AppHistoryState;
      if (histState.plannerModalOpen) {
        // Pop only the modal state so user returns cleanly to exact active package/overlay/catalog
        window.history.back();
        return;
      }
    }
    setIsPlannerModalOpen(false);
  }, []);

  const handleExploreExperiences = () => {
    const expEl =
      document.getElementById('experiences') ||
      document.getElementById('planner');
    if (expEl) {
      expEl.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleViewExperienceDetailsById = (id: string) => {
    const matchedPkg = getPackageByLegacyExperienceParam(id);
    if (matchedPkg) {
      handleOpenPackageFromView(matchedPkg);
      return;
    }
    const found = EXPERIENCES_DATA.find((e) => e.id === id);
    if (found) {
      handleSetExperienceModal(found);
    }
  };

  // Render Customer Return Checkout Complete Route (/checkout/complete)
  if (isCheckoutCompleteRoute) {
    return (
      <CheckoutCompletePage
        onBackToHome={handleNavigateToPublic}
        lang={currentLang}
      />
    );
  }

  // Render Island Design Preview Prototype Route
  if (isPreviewRoute) {
    return (
      <IslandDesignPreview
        currentLang={currentLang}
        onLanguageChange={handleLanguageChange}
        onBackToWebsite={handleNavigateToPublic}
      />
    );
  }

  // Render Business Suite Dashboard Route (/business-suite)
  if (isBusinessSuiteRoute) {
    return (
      <AdminAuthGuard
        onBackToWebsite={handleNavigateToPublic}
        authorizedContent={
          <BusinessSuiteLayout
            lang={currentLang}
            onLanguageChange={handleLanguageChange}
            onReturnToAdmin={() => {
              if (typeof window !== 'undefined') {
                window.history.pushState({}, '', '/admin');
                setIsBusinessSuiteRoute(false);
                setIsAdminRoute(true);
              }
            }}
          />
        }
      />
    );
  }

  // Render Admin Auth Guard / Dashboard at /admin with secure authorization
  if (isAdminRoute) {
    return <AdminAuthGuard onBackToWebsite={handleNavigateToPublic} />;
  }

  // Render Official Terms & Conditions Document Route
  if (isTermsRoute) {
    let initialPolicy: 'hub' | 'overnight' | 'day-tour' = 'hub';
    if (typeof window !== 'undefined') {
      if (window.location.pathname.includes('/overnight')) initialPolicy = 'overnight';
      else if (window.location.pathname.includes('/day-tour')) initialPolicy = 'day-tour';
    }
    return (
      <>
        <TermsAndConditionsPage
          currentLang={currentLang}
          onLanguageChange={handleLanguageChange}
          onBackToWebsite={handleNavigateToPublic}
          onOpenPlanner={() => handleOpenPlanner()}
          initialPolicy={initialPolicy}
        />
        <ExperienceBookingModal
          isOpen={isPlannerModalOpen}
          onClose={handleClosePlannerModal}
          currentLang={currentLang}
          onLanguageChange={handleLanguageChange}
          initialCategory={plannerModalCategory}
          initialDayTourPackageId={plannerModalDayTourPackageId}
          initialOvernightIslandId={plannerModalOvernightIslandId}
          onOpenExperienceDetails={(exp) => {
            setIsPlannerModalOpen(false);
            handleSetExperienceModal(exp);
          }}
        />
      </>
    );
  }

  // Render Shared Modals & Full-Screen Experience Portal Across All Public Routes
  const sharedPublicModals = (
    <>
      <ExperienceCategoryPortal
        isOpen={Boolean(categoryPortal)}
        category={categoryPortal?.category || null}
        originRect={categoryPortal?.originRect || null}
        openSignal={categoryPortal?.openSignal || 0}
        currentLang={currentLang}
        onLanguageChange={handleLanguageChange}
        onSwitchCategory={handleSwitchPortalCategory}
        onRequestClose={handleRequestClosePortal}
        onCloseComplete={handlePortalCloseComplete}
        onOpenPackage={handleOpenPackageFromView}
        onOpenBooking={(cat, dayTourId, islandId) =>
          handleOpenPlanner(cat, dayTourId, islandId)
        }
        disableEscape={Boolean(
          packageOverlay ||
            isPlannerModalOpen ||
            selectedExperienceForModal ||
            isTermsModalOpen
        )}
      />

      <PackageDetailModal
        pkg={packageOverlay?.pkg || null}
        currentLang={currentLang}
        disableEscape={isPlannerModalOpen || isTermsModalOpen || Boolean(selectedExperienceForModal)}
        onClose={handleClosePackageOverlay}
        onBackToCategory={() => {
          const activePkg = packageOverlay?.pkg;
          if (!activePkg) return;
          if (
            categoryPortalRef.current?.category === activePkg.parentCategory ||
            landingRoute === activePkg.parentCategory
          ) {
            handleClosePackageOverlay();
            return;
          }
          const parentUrl =
            currentLang === 'es' ? activePkg.parentEsPath : activePkg.parentEnPath;
          navigateToUrl(parentUrl);
        }}
        onBackToHome={handleNavigateToPublic}
        onSwitchPackage={handleSwitchPackage}
        onBookPackage={(selectedPkg) =>
          handleOpenPlanner(
            selectedPkg.plannerCategory,
            selectedPkg.plannerDayTourPackageId,
            selectedPkg.plannerOvernightIslandId
          )
        }
      />

      <ExperienceBookingModal
        isOpen={isPlannerModalOpen}
        onClose={handleClosePlannerModal}
        currentLang={currentLang}
        onLanguageChange={handleLanguageChange}
        initialCategory={plannerModalCategory}
        initialDayTourPackageId={plannerModalDayTourPackageId}
        initialOvernightIslandId={plannerModalOvernightIslandId}
        onOpenExperienceDetails={(exp) => {
          setIsPlannerModalOpen(false);
          handleSetExperienceModal(exp);
        }}
      />

      <ExperienceDetailModal
        experience={selectedExperienceForModal}
        currentLang={currentLang}
        onLanguageChange={handleLanguageChange}
        onClose={() => handleSetExperienceModal(null)}
        onInquire={(cat) => handleOpenPlanner(cat)}
        onSelectExperience={(exp) => handleSetExperienceModal(exp)}
        onNavigateToPackage={navigateToUrl}
      />

      <TermsModal
        isOpen={isTermsModalOpen}
        onClose={() => setIsTermsModalOpen(false)}
        currentLang={currentLang}
        initialTab={termsModalTab}
      />
    </>
  );

  // Render Individual Shareable Package Page (/san-blas-*/<slug> and /es/san-blas-*/<slug>) on direct/external visits
  if (packageRoute) {
    const parentUrl =
      currentLang === 'es'
        ? packageRoute.pkg.parentEsPath
        : packageRoute.pkg.parentEnPath;

    return (
      <>
        <PackageDetailPage
          pkg={packageRoute.pkg}
          currentLang={currentLang}
          onLanguageChange={handleLanguageChange}
          onBackToCategory={() => navigateToUrl(parentUrl)}
          onBackToHome={handleNavigateToPublic}
          onSwitchPackage={handleSwitchPackage}
          onOpenBooking={(cat, dayTourId, islandId) =>
            handleOpenPlanner(cat, dayTourId, islandId)
          }
        />
        {sharedPublicModals}
      </>
    );
  }

  // Render Premium Bilingual SEO Landing Category Pages (direct external visits / refreshes)
  if (landingRoute && !categoryPortal) {
    return (
      <>
        <LandingExperiencePage
          experienceType={landingRoute}
          currentLang={currentLang}
          onLanguageChange={handleLanguageChange}
          onBackToHome={handleNavigateToPublic}
          onNavigateToUrl={navigateToUrl}
          onOpenPackage={handleOpenPackageFromView}
          onOpenBooking={(cat, dayTourId, islandId) =>
            handleOpenPlanner(cat, dayTourId, islandId)
          }
        />
        {sharedPublicModals}
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F2] text-[#173D36] selection:bg-[#E2D2BB] selection:text-[#173D36]">
      {/* Top Bar Navigation: Mathematically Centered GUNA YALA + Direct Category Links */}
      <Navbar
        currentLang={currentLang}
        onLanguageChange={handleLanguageChange}
        onOpenPlanner={() => handleOpenPlanner()}
      />

      {/* Main Editorial Flow */}
      <main className="flex-1">
        {/* 1. Full-Screen Cinematic Destination Video Hero (LOCKED) */}
        <Hero
          currentLang={currentLang}
          onExploreClick={handleExploreExperiences}
          onPlanClick={() => handleOpenPlanner()}
        />

        {/* 2. Unified Interactive Experience Discovery & Portal Category Entry */}
        <ExperienceCatalog
          currentLang={currentLang}
          activeCategory={activeCatalogCategory}
          highlightedCategory={recentlyReturnedCategory}
          onSelectCategory={handleSelectCatalogCategory}
          onOpenPackage={handleOpenPackageFromView}
          onOpenDetails={(exp) => handleSetExperienceModal(exp)}
          onNavigateToUrl={navigateToUrl}
          onInquireExperience={(cat, dayTourId, islandId) =>
            handleOpenPlanner(cat, dayTourId, islandId)
          }
        />

        {/* 3. Discover Guna Yala: Autonomous Sanctuary & Natural Stewardship */}
        <WhyUs currentLang={currentLang} />

        {/* 4. Find Your Experience: Refined Guided Questionnaire Flow */}
        <ExperienceMatcher
          currentLang={currentLang}
          onSelectExperience={(cat) => handleOpenPlanner(cat)}
          onViewExperienceDetails={handleViewExperienceDetailsById}
        />

        {/* 5. Interactive Island Discovery Section (Overnight Host Islands - 7 Islands) */}
        <TheIslands
          currentLang={currentLang}
          onOpenPlanner={(cat, island, pkgId) => handleOpenPlanner(cat as any, pkgId, island)}
          onNavigateToUrl={navigateToUrl}
          onOpenPackage={handleOpenPackageFromView}
        />

        {/* Interactive Editorial Archipelago Travel Map Section */}
        <InteractiveTravelMap
          currentLang={currentLang}
          onOpenPlanner={(cat, islandId) => handleOpenPlanner(cat, undefined, islandId)}
        />

        {/* Motion Lab 2 Floating Gallery: Cinematic Visual Moments Showcase */}
        <FloatingGallery
          currentLang={currentLang}
          onOpenPlanner={(cat) => handleOpenPlanner(cat as any)}
        />

        {/* 6. The Guna Experience: Authentic & Respectful Indigenous Cultural Storytelling */}
        <GunaStory currentLang={currentLang} />

        {/* 7. What Travelers Say: Real Google Social Proof (5.0 Rating · 54 Reviews) */}
        <Reviews currentLang={currentLang} />

        {/* 9. Essential Island FAQ */}
        <FaqSection currentLang={currentLang} />

        {/* 10. Easy Structured Trip Planning & Experience Selection */}
        <TripPlannerSection
          currentLang={currentLang}
          preSelectedCategory={plannerPreSelectedCategory}
          preSelectedDayTourPackageId={plannerPreSelectedDayTourPackageId}
          preSelectedOvernightIslandId={plannerPreSelectedOvernightIslandId}
          onOpenExperienceDetails={(exp) => handleSetExperienceModal(exp)}
        />

        {/* 11. Final Call to Action */}
        <FinalCta
          currentLang={currentLang}
          onPlanClick={() => handleOpenPlanner()}
        />
      </main>

      {/* Footer */}
      <Footer
        currentLang={currentLang}
        onLanguageChange={handleLanguageChange}
        onOpenPlanner={() => handleOpenPlanner()}
      />

      {sharedPublicModals}

      {/* Development-Only Audio Diagnostic Panel */}
      <AudioDiagnosticPanel />
    </div>
  );
}
