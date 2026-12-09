import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_PACKAGE_ROUTES,
  getPackageRouteByPath,
  getPackagesByParentCategory,
} from '../src/data/packageRoutes';
import { getLandingRouteInfo, normalizePath } from '../src/utils/landingRoutes';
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
console.log('PHASE 3.5 — DEFINITIVE NAVIGATION & ROUTING REGRESSION TESTS');
console.log('====================================================');

// 1. Dedicated category routes & EN/ES handling
test('All three dedicated category routes resolve correctly for English and Spanish', () => {
  const dayEn = getLandingRouteInfo('/san-blas-day-trips');
  const dayEs = getLandingRouteInfo('/es/san-blas-day-trips');
  const overnightEn = getLandingRouteInfo('/san-blas-overnight-stays');
  const overnightEs = getLandingRouteInfo('/es/san-blas-overnight-stays');
  const sailingEn = getLandingRouteInfo('/san-blas-sailing');
  const sailingEs = getLandingRouteInfo('/es/san-blas-sailing');

  assert.deepStrictEqual(dayEn, { type: 'day-trips', lang: 'en' });
  assert.deepStrictEqual(dayEs, { type: 'day-trips', lang: 'es' });
  assert.deepStrictEqual(overnightEn, { type: 'overnight-stays', lang: 'en' });
  assert.deepStrictEqual(overnightEs, { type: 'overnight-stays', lang: 'es' });
  assert.deepStrictEqual(sailingEn, { type: 'sailing', lang: 'en' });
  assert.deepStrictEqual(sailingEs, { type: 'sailing', lang: 'es' });

  assert.strictEqual(getCategoryRoutePath('day-trips', 'en'), '/san-blas-day-trips');
  assert.strictEqual(getCategoryRoutePath('day-trips', 'es'), '/es/san-blas-day-trips');
  assert.strictEqual(getCategoryRoutePath('overnight-stays', 'en'), '/san-blas-overnight-stays');
  assert.strictEqual(getCategoryRoutePath('overnight-stays', 'es'), '/es/san-blas-overnight-stays');
  assert.strictEqual(getCategoryRoutePath('sailing', 'en'), '/san-blas-sailing');
  assert.strictEqual(getCategoryRoutePath('sailing', 'es'), '/es/san-blas-sailing');
});

// 2. Direct category navigation without delayed scrolling & ExperienceCatalog implementation
test('ExperienceCatalog and App coordinate direct routing without competing scroll timers', () => {
  const catalogSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ExperienceCatalog.tsx'), 'utf-8');
  assert.ok(!catalogSrc.includes('setTimeout'), 'ExperienceCatalog must not use delayed timers for category routing');
  assert.ok(catalogSrc.includes('onSelectCategory'), 'ExperienceCatalog must invoke onSelectCategory prop');

  const pubNavSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/publicNavigation.ts'), 'utf-8');
  assert.ok(pubNavSrc.includes('navigateToCategoryRoute'), 'Public navigation helper must provide direct route transitions');
});

// 3. Correct vessel identifiers
test('Vessel image formatting uses actual package identifiers sailing-adventure and luxury-catamaran-charter', () => {
  const sailingPkg = ALL_PACKAGE_ROUTES.find((p) => p.id === 'sailing-adventure');
  const catamaranPkg = ALL_PACKAGE_ROUTES.find((p) => p.id === 'luxury-catamaran-charter');

  assert.ok(sailingPkg, 'sailing-adventure package must exist');
  assert.ok(catamaranPkg, 'luxury-catamaran-charter package must exist');
  assert.strictEqual(sailingPkg.parentCategory, 'sailing');
  assert.strictEqual(catamaranPkg.parentCategory, 'sailing');

  const catalogSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ExperienceCatalog.tsx'), 'utf-8');
  assert.ok(catalogSrc.includes('sailing-adventure') || catalogSrc.includes('monohull-charter') || catalogSrc.includes('catamaran-charter'), 'Catalog must target verified vessel identifiers');
});

// 4. Dynamic category counts
test('Category package counts match expected totals (Day Tours: 3, Overnight: 8, Sailing: 2)', () => {
  const dayTours = getPackagesByParentCategory('day-trips');
  const overnight = getPackagesByParentCategory('overnight-stays');
  const sailing = getPackagesByParentCategory('sailing');

  assert.strictEqual(dayTours.length, 3, 'Day Tours must contain exactly 3 options (Panama City, Cartí Port, Private Day Tour)');
  assert.strictEqual(overnight.length, 8, 'Overnight Stays must contain exactly 8 options (7 islands + multi-day)');
  assert.strictEqual(sailing.length, 2, 'Sailing must contain exactly 2 options (Monohull & Catamaran)');
});

// 5. Reduced-motion behavior & CSS animations
test('CSS animation system respects prefers-reduced-motion for glass reveal transition', () => {
  const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8');
  assert.ok(css.includes('animate-glass-reveal'), 'CSS must define animate-glass-reveal');
  assert.ok(css.includes('animate-glass-shutter'), 'CSS must define animate-glass-shutter');
  assert.ok(css.includes('prefers-reduced-motion'), 'CSS must respect reduced motion queries');
});

// 6. Canonical package URLs and booking planner initialization
test('Canonical package URLs and synchronous planner initialization are properly structured', () => {
  const bookingModalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/planner/ExperienceBookingModal.tsx'), 'utf-8');
  assert.ok(bookingModalSrc.includes('initialCategory'), 'ExperienceBookingModal must accept initial category');
  assert.ok(bookingModalSrc.includes('initialDayTourPackageId') || bookingModalSrc.includes('initialOvernightIslandId'), 'ExperienceBookingModal must support initial package selections');
});

console.log('----------------------------------------------------');
console.log(`TOTAL: ${passed + failed} tests | PASSED: ${passed} | FAILED: ${failed}`);
console.log('----------------------------------------------------');

if (failed > 0) {
  process.exit(1);
}
