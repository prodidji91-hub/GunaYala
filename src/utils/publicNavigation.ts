import { Language } from '../types';
import { LandingExperienceType } from './landingRoutes';

export function getCategoryRoutePath(category: LandingExperienceType, lang: Language): string {
  const isEs = lang === 'es';
  switch (category) {
    case 'day-trips':
      return isEs ? '/es/san-blas-day-trips' : '/san-blas-day-trips';
    case 'overnight-stays':
      return isEs ? '/es/san-blas-overnight-stays' : '/san-blas-overnight-stays';
    case 'sailing':
      return isEs ? '/es/san-blas-sailing' : '/san-blas-sailing';
    default:
      return isEs ? '/?lang=es' : '/';
  }
}

export function navigateToCategoryRoute(category: LandingExperienceType, lang: Language): void {
  if (typeof window === 'undefined') return;
  const path = getCategoryRoutePath(category, lang);
  window.history.pushState({ activeCategory: category }, '', path);
  window.dispatchEvent(new Event('popstate'));
  if (!path.includes('#')) {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
}
