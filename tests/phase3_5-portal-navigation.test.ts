import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_PACKAGE_ROUTES,
  getPackageRouteByPath,
  getPackagesByParentCategory,
} from '../src/data/packageRoutes';
import { getLandingRouteInfo } from '../src/utils/landingRoutes';
import { getCategoryRoutePath } from '../src/utils/publicNavigation';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`[FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

console.log('====================================================');
console.log('PHASE 3.5 — EXPERIENCE PORTAL ARCHITECTURE REGRESSION TESTS');
console.log('====================================================');

const rootDir = process.cwd();
const portalSrc = fs.readFileSync(
  path.resolve(rootDir, 'src/components/ExperienceCategoryPortal.tsx'),
  'utf-8'
);
const appSrc = fs.readFileSync(path.resolve(rootDir, 'src/App.tsx'), 'utf-8');
const catalogSrc = fs.readFileSync(
  path.resolve(rootDir, 'src/components/ExperienceCatalog.tsx'),
  'utf-8'
);
const landingSrc = fs.readFileSync(
  path.resolve(rootDir, 'src/components/landing/LandingExperiencePage.tsx'),
  'utf-8'
);
const bookingModalSrc = fs.readFileSync(
  path.resolve(rootDir, 'src/components/planner/ExperienceBookingModal.tsx'),
  'utf-8'
);
const sailingCardSrc = fs.readFileSync(
  path.resolve(rootDir, 'src/components/SailingPackageCard.tsx'),
  'utf-8'
);
const cssSrc = fs.readFileSync(path.resolve(rootDir, 'src/index.css'), 'utf-8');

test('Obsolete ExperiencePageTransition component has been removed and disconnected', () => {
  const obsoletePath = path.resolve(rootDir, 'src/components/planner/ExperiencePageTransition.tsx');
  assert.strictEqual(fs.existsSync(obsoletePath), false, 'ExperiencePageTransition.tsx must not exist');
  assert.ok(!appSrc.includes('ExperiencePageTransition'), 'App.tsx must not import or render ExperiencePageTransition');
  assert.ok(!catalogSrc.includes('start-experience-transition'), 'ExperienceCatalog must not dispatch obsolete custom transition events');
  assert.ok(!landingSrc.includes('start-experience-transition'), 'LandingExperiencePage must not dispatch obsolete custom transition events');
  assert.ok(!landingSrc.includes('start-return-transition'), 'LandingExperiencePage must not dispatch obsolete return transition events');
});

test('ExperienceCategoryPortal implements full 4-stage opening and reverse closing lifecycle', () => {
  const requiredPhases = [
    "'response'",
    "'expand'",
    "'glass-cover'",
    "'glass-part'",
    "'reveal'",
    "'open'",
    "'switch-cover'",
    "'switch-part'",
    "'closing-enter'",
    "'closing-curtain'",
    "'closing-reveal'",
  ];
  for (const phase of requiredPhases) {
    assert.ok(portalSrc.includes(phase), `Portal must implement lifecycle phase ${phase}`);
  }
  assert.ok(portalSrc.includes('GLASS_FACETS'), 'Portal must define multi-panel irregular glass facets');
  assert.ok(portalSrc.includes('prefers-reduced-motion'), 'Portal must respect prefers-reduced-motion');
  assert.ok(portalSrc.includes('pointer-events-none'), 'Portal animation overlays must not trap pointer events');
  assert.ok(portalSrc.includes('clearAllTimers'), 'Portal must cancel timers cleanly on rapid clicks or unmount');
  assert.ok(portalSrc.includes("e.key === 'Escape'"), 'Portal must support Escape key closing');
  assert.ok(portalSrc.includes("e.key === 'Tab'"), 'Portal must trap focus within the dialog');
});

test('App.tsx keeps homepage mounted and stationary while ExperienceCategoryPortal opens and closes', () => {
  assert.ok(appSrc.includes('ExperienceCategoryPortal'), 'App.tsx must mount ExperienceCategoryPortal');
  assert.ok(appSrc.includes('categoryPortal'), 'App.tsx must track categoryPortal state');
  assert.ok(appSrc.includes('categoryPortalOriginPath'), 'App.tsx must preserve portal origin path in history state');
  assert.ok(appSrc.includes('preventScroll: true'), 'App.tsx must restore focus without scrolling the homepage');
  assert.ok(appSrc.includes('scrollbarWidth'), 'App.tsx must compensate scrollbar width during body scroll lock');
  assert.ok(appSrc.includes('if (landingRoute && !categoryPortal)'), 'Homepage must remain mounted when categoryPortal is active');

  // Verify handleSelectCatalogCategory and handleRequestClosePortal do not invoke scrollIntoView or scrollTo
  const selectMatch = appSrc.match(/const handleSelectCatalogCategory = useCallback\([\s\S]*?\n  \);/);
  assert.ok(selectMatch, 'handleSelectCatalogCategory must exist in App.tsx');
  assert.ok(!selectMatch[0].includes('scrollTo'), 'handleSelectCatalogCategory must not scroll the homepage');
  assert.ok(!selectMatch[0].includes('scrollIntoView'), 'handleSelectCatalogCategory must not call scrollIntoView');

  const closeMatch = appSrc.match(/const handleRequestClosePortal = useCallback\([\s\S]*?\n  \);/);
  assert.ok(closeMatch, 'handleRequestClosePortal must exist in App.tsx');
  assert.ok(!closeMatch[0].includes('scrollTo'), 'handleRequestClosePortal must not scroll the homepage');
  assert.ok(!closeMatch[0].includes('scrollIntoView'), 'handleRequestClosePortal must not call scrollIntoView');
});

test('Portal and LandingExperiencePage preserve single-arrow Back to Experiences and full vessel framing', () => {
  assert.ok(portalSrc.includes('Back to Experiences'), 'Portal must include Back to Experiences label');
  assert.ok(portalSrc.includes('Volver a las experiencias'), 'Portal must include Spanish Back to Experiences label');
  assert.ok(!portalSrc.includes('← Back to Experiences'), 'Portal must not duplicate left arrow next to icon');
  assert.ok(landingSrc.includes('isSailingVesselPackage'), 'LandingExperiencePage must use isSailingVesselPackage helper');
  assert.ok(landingSrc.includes('object-contain'), 'LandingExperiencePage must frame full sailing vessels without hull cropping');
  assert.ok(portalSrc.includes('isSailingVesselPackage'), 'ExperienceCategoryPortal must export/use isSailingVesselPackage');
  assert.ok(portalSrc.includes('object-contain'), 'ExperienceCategoryPortal must frame full sailing vessels without hull cropping');
});

test('Booking planner enforces origin-aware Back navigation and synchronous initialization', () => {
  assert.ok(bookingModalSrc.includes('useLayoutEffect'), 'ExperienceBookingModal must align path synchronously before paint');
  assert.ok(bookingModalSrc.includes('isDirectEntry'), 'ExperienceBookingModal must track direct vs general planner entry');
  assert.ok(bookingModalSrc.includes('handleBackFromFlow'), 'ExperienceBookingModal must route back based on entry origin');
});

test('Category package counts and Sailing copy meet approved editorial standards', () => {
  assert.strictEqual(getPackagesByParentCategory('day-trips').length, 3, 'Day Tours must have 3 options');
  assert.strictEqual(getPackagesByParentCategory('overnight-stays').length, 8, 'Overnight Stays must have 8 options');
  assert.strictEqual(getPackagesByParentCategory('sailing').length, 2, 'Sailing must have 2 options');

  const combinedText = `${portalSrc}\n${catalogSrc}\n${landingSrc}`.toLowerCase();
  assert.ok(!combinedText.includes('luxury catamarans'), 'Must not use "luxury catamarans" wording');
});

test('All 6 EN/ES category URLs and 26 package URLs remain intact for direct visits and SEO', () => {
  assert.strictEqual(ALL_PACKAGE_ROUTES.length, 13, 'Must preserve 13 canonical packages (26 EN/ES URLs)');
  const categories: Array<'day-trips' | 'overnight-stays' | 'sailing'> = [
    'day-trips',
    'overnight-stays',
    'sailing',
  ];
  for (const cat of categories) {
    const enPath = getCategoryRoutePath(cat, 'en');
    const esPath = getCategoryRoutePath(cat, 'es');
    assert.deepStrictEqual(getLandingRouteInfo(enPath), { type: cat, lang: 'en' });
    assert.deepStrictEqual(getLandingRouteInfo(esPath), { type: cat, lang: 'es' });
  }
  for (const pkg of ALL_PACKAGE_ROUTES) {
    const resolvedEn = getPackageRouteByPath(pkg.enPath);
    const resolvedEs = getPackageRouteByPath(pkg.esPath);
    assert.strictEqual(resolvedEn?.pkg.id, pkg.id, `EN package route must resolve: ${pkg.enPath}`);
    assert.strictEqual(resolvedEs?.pkg.id, pkg.id, `ES package route must resolve: ${pkg.esPath}`);
  }
});

test('CSS portal reveal and return highlight animations respect prefers-reduced-motion', () => {
  assert.ok(cssSrc.includes('animate-portal-hero'), 'CSS must define animate-portal-hero');
  assert.ok(cssSrc.includes('animate-portal-card'), 'CSS must define animate-portal-card');
  assert.ok(cssSrc.includes('animate-portal-return-highlight'), 'CSS must define animate-portal-return-highlight');
  assert.ok(cssSrc.includes('prefers-reduced-motion: reduce'), 'CSS must respect prefers-reduced-motion');
});

test('ExperienceCategoryPortal enforces single-scrollbar layout, unclipped 45%/55% hero, and framed photography', () => {
  // Single-scrollbar flex-column architecture
  assert.ok(portalSrc.includes('fixed inset-0 h-[100dvh]'), 'Portal root must use fixed inset-0 h-[100dvh]');
  assert.ok(portalSrc.includes('flex flex-col overflow-hidden'), 'Portal root must be flex-col with overflow-hidden');
  assert.ok(portalSrc.includes('flex-1 min-h-0 overflow-x-hidden'), 'Portal scroll body must be flex-1 min-h-0 with overflow-x-hidden');
  assert.ok(appSrc.includes("document.documentElement.style.overflow = 'hidden'"), 'App.tsx must lock html overflow to eliminate outer document scrollbar');
  assert.ok(appSrc.includes("document.body.style.overflow = 'hidden'"), 'App.tsx must lock body overflow alongside html');

  // Unclipped 45%/55% split hero with absolute-fitted photo (never inflates CSS grid row height)
  assert.ok(portalSrc.includes('lg:grid-cols-[45%_55%]'), 'Portal hero must use normal 45%/55% desktop CSS grid');
  assert.ok(!portalSrc.includes('lg:max-h-[410px]'), 'Portal hero must not impose fixed max-height that clips heading text');
  assert.ok(portalSrc.includes('absolute inset-0 w-full h-full object-cover'), 'Hero photo must be absolute-fitted so intrinsic image height never expands the grid row');
  assert.ok(portalSrc.includes("'/pictures/perrochico.jpg'"), 'Day Tours hero must use authentic landscape destination photograph');
  assert.ok(portalSrc.includes("'/pictures/multidaytravel.jpg'"), 'Overnight Stays hero must use authentic landscape cabana photograph');
  assert.ok(portalSrc.includes('object-[52%_48%]'), 'Day Tours hero must use tailored object-position');
  assert.ok(portalSrc.includes('object-[62%_66%]'), 'Overnight Stays hero must use tailored object-position');
  assert.ok(portalSrc.includes('object-[52%_68%]'), 'Sailing hero must use tailored object-position');
});

test('Shared SailingPackageCard renders full-width 16:10 cover vessel photography, editorial serif quotations, and aligned layout', () => {
  assert.ok(portalSrc.includes('SailingPackageCard'), 'ExperienceCategoryPortal must render shared SailingPackageCard');
  assert.ok(landingSrc.includes('SailingPackageCard'), 'LandingExperiencePage must render shared SailingPackageCard');
  assert.ok(sailingCardSrc.includes('aspect-[16/10]'), 'SailingPackageCard must use consistent 16:10 landscape photo ratio');
  assert.ok(sailingCardSrc.includes('w-full h-full object-cover'), 'SailingPackageCard must fill 100% edge-to-edge with object-cover');
  assert.ok(sailingCardSrc.includes('object-[50%_58%]') && sailingCardSrc.includes('object-[50%_60%]'), 'SailingPackageCard must apply individual object-position per vessel');
  assert.ok(!sailingCardSrc.includes('blur-xl'), 'SailingPackageCard must not render blurred background image layers');
  assert.ok(!sailingCardSrc.includes('maskImage'), 'SailingPackageCard must not use gradient masks or feathered edges');
  assert.ok(!sailingCardSrc.includes('object-contain'), 'SailingPackageCard must not restrict vessel image width with object-contain');
  assert.ok(sailingCardSrc.includes('Pricing upon request'), 'Monohull card must display approved EN quotation label');
  assert.ok(sailingCardSrc.includes('Private charter or shared cabin. Rates confirmed for your selected dates.'), 'Monohull card must display approved EN supporting text');
  assert.ok(sailingCardSrc.includes('Custom quotation'), 'Catamaran card must display approved EN quotation label');
  assert.ok(sailingCardSrc.includes('Based on charter type, travel dates and group size.'), 'Catamaran card must display approved EN supporting text');
  assert.ok(sailingCardSrc.includes('Precio bajo solicitud'), 'Monohull card must display Spanish quotation label');
  assert.ok(sailingCardSrc.includes('Cotización personalizada'), 'Catamaran card must display Spanish quotation label');
  assert.ok(!sailingCardSrc.includes('font-mono'), 'SailingPackageCard quotation section must not use monospace/typewriter font styling');
  assert.ok(sailingCardSrc.includes('motion-reduce:'), 'SailingPackageCard hover interactions must respect reduced-motion preferences');
});

console.log('----------------------------------------------------');
console.log(`TOTAL: ${passed + failed} tests | PASSED: ${passed} | FAILED: ${failed}`);
console.log('----------------------------------------------------');

if (failed > 0) {
  process.exit(1);
}
