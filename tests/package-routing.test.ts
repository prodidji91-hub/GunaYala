import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_PACKAGE_ROUTES,
  SITE_ORIGIN,
  getPackageRouteByPath,
  getPackageByLegacyExperienceParam,
  getPackageById,
  getPackageUrl,
  getPackagesByParentCategory,
  buildPackageSeoConfig,
  buildPackageSchemaJsonLd,
} from '../src/data/packageRoutes';
import { DAY_TOUR_PACKAGES_CLIENT } from '../src/data/dayTourPackages';
import { findOvernightPackageBySelection } from '../src/utils/overnightBooking';
import { applySeoConfig } from '../src/utils/seo';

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
console.log('PHASE 1: PACKAGE ROUTING, CATEGORY & SEO VERIFICATION');
console.log('====================================================');

// 1. All 13 packages x 2 languages = 26 canonical package URLs resolve cleanly
test('All 26 EN/ES package paths resolve cleanly with trailing slash, .html, index.html, and uppercase normalization', () => {
  assert.strictEqual(ALL_PACKAGE_ROUTES.length, 13, 'Must define exactly 13 package entries');

  const seenPaths = new Set<string>();
  for (const pkg of ALL_PACKAGE_ROUTES) {
    for (const lang of ['en', 'es'] as const) {
      const canonicalPath = lang === 'es' ? pkg.esPath : pkg.enPath;
      assert.ok(!seenPaths.has(canonicalPath), `Duplicate path detected: ${canonicalPath}`);
      seenPaths.add(canonicalPath);

      const variants = [
        canonicalPath,
        `${canonicalPath}/`,
        `${canonicalPath}.html`,
        `${canonicalPath}/index.html`,
        canonicalPath.toUpperCase(),
        `https://gunayalapanama.com${canonicalPath}?utm_source=whatsapp`,
      ];

      for (const variant of variants) {
        const resolved = getPackageRouteByPath(variant);
        assert.ok(resolved, `Must resolve package path variant: ${variant}`);
        assert.strictEqual(resolved.pkg.id, pkg.id);
        assert.strictEqual(resolved.lang, lang);
      }

      // Language switch symmetry
      const switchedLang = lang === 'en' ? 'es' : 'en';
      const switchedPath = getPackageUrl(pkg, switchedLang, false);
      const switchedResolved = getPackageRouteByPath(switchedPath);
      assert.ok(switchedResolved, `Switched URL must resolve: ${switchedPath}`);
      assert.strictEqual(switchedResolved.pkg.id, pkg.id);
      assert.strictEqual(switchedResolved.lang, switchedLang);
    }

    // Verified image file exists in public/
    const relImg = pkg.image.replace(/^\/+/, '');
    const publicImgPath = path.resolve(process.cwd(), 'public', relImg);
    assert.ok(fs.existsSync(publicImgPath), `Package image must exist: ${publicImgPath}`);
  }
  assert.strictEqual(seenPaths.size, 26, 'Must produce 26 unique EN/ES package paths');
});

// 2. Category separation: Day Tours has Panama City, Cartí Port, and Private Day Tour
test('Day Tours category contains Panama City, Cartí Port, and Private Day Tour', () => {
  const dayTours = getPackagesByParentCategory('day-trips');
  assert.strictEqual(dayTours.length, 3);

  const pc = dayTours.find((p) => p.id === 'day-tour-panama-city');
  const port = dayTours.find((p) => p.id === 'day-tour-port');
  const priv = dayTours.find((p) => p.id === 'private-custom-experience');
  assert.ok(pc && port && priv);

  assert.strictEqual(pc.enPath, '/san-blas-day-trips/panama-city');
  assert.strictEqual(pc.esPath, '/es/san-blas-day-trips/panama-city');
  assert.strictEqual(pc.plannerCategory, 'day-trip');
  assert.strictEqual(pc.plannerDayTourPackageId, 'day-tour-panama-city');
  assert.strictEqual(DAY_TOUR_PACKAGES_CLIENT['day-tour-panama-city'].pricePerPerson, 145);
  assert.strictEqual(DAY_TOUR_PACKAGES_CLIENT['day-tour-panama-city'].taxPercent, 7);

  assert.strictEqual(port.enPath, '/san-blas-day-trips/carti-port');
  assert.strictEqual(port.esPath, '/es/san-blas-day-trips/carti-port');
  assert.strictEqual(port.plannerCategory, 'day-trip');
  assert.strictEqual(port.plannerDayTourPackageId, 'day-tour-port');
  assert.strictEqual(DAY_TOUR_PACKAGES_CLIENT['day-tour-port'].pricePerPerson, 69);
  assert.strictEqual(DAY_TOUR_PACKAGES_CLIENT['day-tour-port'].taxPercent, 0);

  assert.strictEqual(priv.enPath, '/san-blas-day-trips/private-custom');
  assert.strictEqual(priv.esPath, '/es/san-blas-day-trips/private-custom');
  assert.strictEqual(priv.plannerCategory, 'private-custom');
});

// 3. All 7 islands + Multi-Day + Sailing + Catamaran map accurately to booking planner preselection IDs
test('All Overnight and Sailing packages map accurately to booking planner preselection IDs', () => {
  const overnight = getPackagesByParentCategory('overnight-stays');
  assert.strictEqual(overnight.length, 8);
  for (const pkg of overnight) {
    assert.ok(pkg.plannerOvernightIslandId, `${pkg.id} must define plannerOvernightIslandId`);
    const matchedInPlanner = findOvernightPackageBySelection(pkg.plannerOvernightIslandId);
    assert.ok(matchedInPlanner, `${pkg.id} must resolve inside OvernightFlow`);
  }

  const sailing = getPackagesByParentCategory('sailing');
  assert.strictEqual(sailing.length, 2);
  assert.strictEqual(getPackageById('sailing-adventure')?.plannerCategory, 'sailing');
  assert.strictEqual(getPackageById('luxury-catamaran-charter')?.plannerCategory, 'catamaran');
});

// 4. Legacy ?experience= aliases resolve cleanly to canonical package entries
test('Legacy ?experience= query aliases map to canonical package URLs', () => {
  assert.strictEqual(getPackageByLegacyExperienceParam('day-trip-classic')?.id, 'day-tour-panama-city');
  assert.strictEqual(getPackageByLegacyExperienceParam('day-trip')?.id, 'day-tour-panama-city');
  assert.strictEqual(getPackageByLegacyExperienceParam('day-tour-port')?.id, 'day-tour-port');
  assert.strictEqual(getPackageByLegacyExperienceParam('overnight-island-stay')?.id, 'chichime-grande');
  assert.strictEqual(getPackageByLegacyExperienceParam('multi-day-exploration')?.id, 'multi-day-exploration');
  assert.strictEqual(getPackageByLegacyExperienceParam('sailing-adventure')?.id, 'sailing-adventure');
  assert.strictEqual(getPackageByLegacyExperienceParam('luxury-catamaran-charter')?.id, 'luxury-catamaran-charter');
  assert.strictEqual(getPackageByLegacyExperienceParam('private-custom-experience')?.id, 'private-custom-experience');
  assert.strictEqual(getPackageByLegacyExperienceParam('unknown-x'), undefined);
});

// 5. All 26 prerendered static HTML files exist in public/ and dist/ with package-specific metadata & JSON-LD
test('All 26 EN/ES package pages have prerendered HTML, canonical, OG tags, hreflang, and JSON-LD in public/ and dist/', () => {
  for (const pkg of ALL_PACKAGE_ROUTES) {
    for (const lang of ['en', 'es'] as const) {
      const rel = (lang === 'es' ? pkg.esPath : pkg.enPath).replace(/^\/+/, '');
      const expectedSeo = buildPackageSeoConfig(pkg, lang);

      const publicIndex = path.resolve(process.cwd(), 'public', rel, 'index.html');
      const publicFlat = path.resolve(process.cwd(), 'public', `${rel}.html`);
      assert.ok(fs.existsSync(publicIndex), `Missing public/${rel}/index.html`);
      assert.ok(fs.existsSync(publicFlat), `Missing public/${rel}.html`);

      const html = fs.readFileSync(publicIndex, 'utf-8');
      assert.ok(html.includes(`<html lang="${lang}"`), `${rel} missing lang="${lang}"`);
      assert.ok(html.includes(`<link rel="canonical" href="${expectedSeo.canonical}" />`), `${rel} canonical mismatch`);
      assert.ok(html.includes(`<meta property="og:image" content="${expectedSeo.ogImage}" />`), `${rel} og:image mismatch`);
      assert.ok(html.includes(`<meta property="og:url" content="${expectedSeo.canonical}" />`), `${rel} og:url mismatch`);
      assert.ok(html.includes(`<link rel="alternate" hreflang="en" href="${expectedSeo.hreflangEn}" />`), `${rel} missing hreflang en`);
      assert.ok(html.includes(`<link rel="alternate" hreflang="es" href="${expectedSeo.hreflangEs}" />`), `${rel} missing hreflang es`);

      const jsonLdMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      assert.ok(jsonLdMatch, `${rel} missing JSON-LD`);
      const schema = JSON.parse(jsonLdMatch[1]);
      const breadcrumbs = schema['@graph'].find((g: any) => g['@type'] === 'BreadcrumbList');
      assert.ok(breadcrumbs, `${rel} missing BreadcrumbList`);
      assert.strictEqual(breadcrumbs.itemListElement.length, 3, `${rel} BreadcrumbList must have 3 levels`);

      const distIndex = path.resolve(process.cwd(), 'dist', rel, 'index.html');
      const distFlat = path.resolve(process.cwd(), 'dist', `${rel}.html`);
      assert.ok(fs.existsSync(distIndex), `Missing dist/${rel}/index.html`);
      assert.ok(fs.existsSync(distFlat), `Missing dist/${rel}.html`);

      const distHtml = fs.readFileSync(distIndex, 'utf-8');
      assert.ok(/\/assets\/index-[A-Za-z0-9_-]+\.js/.test(distHtml), `dist/${rel} missing hashed JS bundle`);
      assert.ok(!distHtml.includes('/src/main.tsx'), `dist/${rel} must not contain raw /src/main.tsx`);
    }
  }
});

// 6. Netlify redirects (_redirects & netlify.toml) and sitemap.xml contain all 26 package URLs before SPA fallback
test('All 26 EN/ES package routes are present in public/_redirects, netlify.toml (before /*), and public/sitemap.xml', () => {
  const redirects = fs.readFileSync(path.resolve(process.cwd(), 'public/_redirects'), 'utf-8');
  const toml = fs.readFileSync(path.resolve(process.cwd(), 'netlify.toml'), 'utf-8');
  const sitemap = fs.readFileSync(path.resolve(process.cwd(), 'public/sitemap.xml'), 'utf-8');

  const spaIdx = redirects.indexOf('/*                           /index.html                             200');
  const catchAllIdx = toml.lastIndexOf('from = "/*"');
  assert.ok(spaIdx > -1 && catchAllIdx > -1, 'SPA fallbacks must exist');

  for (const pkg of ALL_PACKAGE_ROUTES) {
    for (const p of [pkg.enPath, pkg.esPath]) {
      const rIdx = redirects.indexOf(p);
      assert.ok(rIdx > -1 && rIdx < spaIdx, `public/_redirects missing or misordered: ${p}`);

      const tIdx = toml.indexOf(`from = "${p}"`);
      assert.ok(tIdx > -1 && tIdx < catchAllIdx, `netlify.toml missing or misordered: ${p}`);

      assert.ok(sitemap.includes(`<loc>${SITE_ORIGIN}${p}</loc>`), `sitemap.xml missing <loc> for ${p}`);
    }
  }
});

// 7. applySeoConfig and buildPackageSchemaJsonLd execute cleanly with price-neutral Panama City SEO metadata
test('applySeoConfig handles SSR safety and buildPackageSchemaJsonLd builds TouristTrip', () => {
  const pkg = getPackageById('day-tour-panama-city')!;
  const cfgEn = buildPackageSeoConfig(pkg, 'en');
  const schemaEn = buildPackageSchemaJsonLd(pkg, 'en') as any;
  assert.strictEqual(typeof applySeoConfig, 'function');
  assert.doesNotThrow(() => applySeoConfig(cfgEn, schemaEn));
  assert.strictEqual(schemaEn['@graph'][1]['@type'], 'TouristTrip');
  assert.ok(cfgEn.title.includes('Panama City') && cfgEn.title.includes('San Blas'));
  assert.ok(!cfgEn.title.includes('145') && !cfgEn.description.includes('145'));
});

// 8. Phase 1.2: Unified ExperienceCatalog removes scrollIntoView jumps and duplicate filter bar
test('Phase 1.2: ExperienceCatalog uses controlled in-place 3-category filtering without scrollIntoView resets or duplicate filter bar', () => {
  const catalogSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ExperienceCatalog.tsx'),
    'utf-8'
  );
  assert.ok(!catalogSrc.includes('scrollIntoView'), 'ExperienceCatalog must not trigger scrollIntoView jumps');
  assert.ok(!catalogSrc.includes('All Packages'), 'ExperienceCatalog must not render duplicate All Packages filter tab bar');
  assert.ok(catalogSrc.includes('activeCategory'), 'ExperienceCatalog must accept controlled activeCategory');
  assert.ok(catalogSrc.includes('onSelectCategory'), 'ExperienceCatalog must call onSelectCategory in place');
  assert.ok(catalogSrc.includes('onOpenPackage'), 'ExperienceCatalog must open packages via overlay handler');
  assert.ok(catalogSrc.includes("'day-trips'") && catalogSrc.includes("'overnight-stays'") && catalogSrc.includes("'sailing'"));
});

// 9. Phase 1.2: Shared PackageDetailContent powers both PackageDetailModal and PackageDetailPage with immediate top switcher & tabs
test('Phase 1.2: PackageDetailModal and PackageDetailPage share PackageDetailContent with top switcher and accessible tabs', () => {
  const contentSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/landing/PackageDetailContent.tsx'),
    'utf-8'
  );
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/landing/PackageDetailModal.tsx'),
    'utf-8'
  );
  const pageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/landing/PackageDetailPage.tsx'),
    'utf-8'
  );

  assert.ok(modalSrc.includes('PackageDetailContent') && modalSrc.includes('mode="modal"'));
  assert.ok(modalSrc.includes('role="dialog"') && modalSrc.includes('aria-modal="true"'));
  assert.ok(pageSrc.includes('PackageDetailContent') && pageSrc.includes('mode="standalone"'));
  assert.ok(contentSrc.includes('getPackagesByParentCategory(pkg.parentCategory)'));
  assert.ok(contentSrc.includes('role="tablist"') && contentSrc.includes('role="tabpanel"'));
  assert.ok(contentSrc.indexOf('Switch Package:') < contentSrc.indexOf('role="tablist"'));
});

// 10. Phase 1.2: Scroll restoration, centralized body lock, and consolidated sections
test('Phase 1.2: App restores scroll position & history cleanly; redundant Day Tours grid removed from TheIslands', () => {
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
  const islandsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TheIslands.tsx'), 'utf-8');
  const bookingModalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/planner/ExperienceBookingModal.tsx'),
    'utf-8'
  );

  assert.ok(appSrc.includes('packageOverlayScrollY'), 'App must store exact scrollY for overlay return');
  assert.ok(appSrc.includes('packageOverlayDepth'), 'App must track overlay switch depth for clean Close/Back');
  assert.ok(appSrc.includes('PackageDetailModal'), 'App must render PackageDetailModal');
  assert.ok(appSrc.includes('document.body.style.overflow'), 'App must centralize body scroll locking');
  assert.ok(!bookingModalSrc.includes("document.body.style.overflow = 'unset'"), 'Nested modals must not prematurely unlock body scroll');
  assert.ok(!islandsSrc.includes('Official Day Tour Packages'), 'TheIslands must not duplicate Day Tours card grid');
  assert.ok(islandsSrc.includes('onOpenPackage'), 'TheIslands must open island packages via seamless overlay handler');
});

console.log('----------------------------------------------------');
console.log(`TOTAL: ${passed + failed} tests | PASSED: ${passed} | FAILED: ${failed}`);
console.log('----------------------------------------------------');

if (failed > 0) {
  process.exit(1);
}
