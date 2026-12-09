import React from 'react';
import { Language, ExperienceCategory } from '../types';
import { PackageRouteEntry, getPackageUrl } from '../data/packageRoutes';
import { SharePackageButton } from './SharePackageButton';
import {
  Anchor,
  ArrowRight,
  Calendar,
  Check,
  Clock,
  MapPin,
} from 'lucide-react';

export interface SailingPackageCardProps {
  pkg: PackageRouteEntry;
  currentLang: Language;
  index?: number;
  animateEntrance?: boolean;
  onOpenPackage: (pkg: PackageRouteEntry) => void;
  onOpenBooking: (
    category: ExperienceCategory,
    dayTourPackageId?: 'day-tour-panama-city' | 'day-tour-port',
    overnightIslandId?: string
  ) => void;
}

export const SailingPackageCard: React.FC<SailingPackageCardProps> = ({
  pkg,
  currentLang,
  index = 0,
  animateEntrance = false,
  onOpenPackage,
  onOpenBooking,
}) => {
  const isEs = currentLang === 'es';
  const isMonohull = pkg.id === 'sailing-adventure' || pkg.slug === 'monohull-charter';

  const pkgUrl = getPackageUrl(pkg, currentLang);
  const pkgShareUrl = getPackageUrl(pkg, currentLang, true);

  const locationLabel = isEs
    ? 'Comarca Guna Yala · Puerto Cartí'
    : 'Guna Yala · Cartí Port';

  const charterConditionLabel = isMonohull
    ? isEs
      ? 'Privado o cabina compartida'
      : 'Private or shared cabin'
    : isEs
    ? 'Chárter privado con tripulación'
    : 'Private crewed charter';

  const quotationCopy = isMonohull
    ? {
        mainLabel: isEs ? 'Precio bajo solicitud' : 'Pricing upon request',
        supportingText: isEs
          ? 'Chárter privado o cabina compartida. Tarifas confirmadas para sus fechas seleccionadas.'
          : 'Private charter or shared cabin. Rates confirmed for your selected dates.',
      }
    : {
        mainLabel: isEs ? 'Cotización personalizada' : 'Custom quotation',
        supportingText: isEs
          ? 'Según el tipo de chárter, las fechas de viaje y el tamaño del grupo.'
          : 'Based on charter type, travel dates and group size.',
      };

  const handleOpenPkg = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    onOpenPackage(pkg);
  };

  return (
    <article
      data-sailing-card={pkg.id}
      style={animateEntrance ? { animationDelay: `${Math.min(index, 4) * 55}ms` } : undefined}
      className={`${
        animateEntrance ? 'animate-portal-card ' : ''
      }group bg-white rounded-3xl border border-[#E6DBC8] hover:border-[#C5A46B] shadow-[0_6px_24px_rgba(7,23,34,0.05)] hover:shadow-[0_18px_40px_rgba(7,23,34,0.12)] hover:-translate-y-0.5 transition-all duration-300 ease-out motion-reduce:transition-none motion-reduce:hover:translate-y-0 overflow-hidden flex flex-col h-full`}
    >
      {/* 1. Full-Width Uninterrupted 16:10 Edge-to-Edge Vessel Photograph */}
      <a
        href={pkgUrl}
        onClick={handleOpenPkg}
        className="block relative w-full aspect-[16/10] shrink-0 overflow-hidden bg-[#082221]"
      >
        <img
          src={pkg.image}
          alt={pkg.title[currentLang]}
          className={`w-full h-full object-cover ${
            isMonohull ? 'object-[50%_58%]' : 'object-[50%_60%]'
          } transition-transform duration-300 ease-out group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100`}
          loading="eager"
        />
      </a>

      {/* 2. Premium Editorial Yacht Charter Content Body (Aligned Bands Across Desktop Cards) */}
      <div className="flex-1 flex flex-col px-6 sm:px-7 pt-5 sm:pt-6 pb-6 sm:pb-7">
        {/* Compact Metadata Row: Location · Duration · Charter Condition */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[12px] text-[#566A64] pb-4 border-b border-[#EFE7D8] md:min-h-[48px]">
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#C5A46B] shrink-0" />
            <span>{locationLabel}</span>
          </span>
          <span aria-hidden="true" className="text-[#C5A46B]/80">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#4EA9A4] shrink-0" />
            <span>{pkg.duration[currentLang]}</span>
          </span>
          <span aria-hidden="true" className="text-[#C5A46B]/80">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Anchor className="w-3.5 h-3.5 text-[#C5A46B] shrink-0" />
            <span>{charterConditionLabel}</span>
          </span>
        </div>

        {/* Aligned Editorial Title & Description */}
        <div className="pt-4 space-y-2.5 md:min-h-[124px]">
          <h3 className="text-[1.4rem] sm:text-[1.6rem] font-serif font-normal text-[#173D36] leading-[1.22] tracking-tight group-hover:text-[#0C2B25] transition-colors duration-200">
            <a href={pkgUrl} onClick={handleOpenPkg} className="hover:underline decoration-[#C5A46B]/70 underline-offset-4">
              {pkg.title[currentLang]}
            </a>
          </h3>

          <p className="text-sm text-[#4A5E58] font-light leading-relaxed">
            {pkg.subtitle[currentLang]}
          </p>
        </div>

        {/* Aligned Verified Amenities Section */}
        <div className="mt-4 pt-4 border-t border-[#F1EAE0] flex-1">
          <div className="text-[11px] uppercase tracking-[0.14em] text-[#9A7A45] font-medium mb-3">
            {isEs ? 'Incluido a bordo' : 'Included aboard'}
          </div>
          <ul className="space-y-2 text-[13px] text-[#354944] font-light leading-snug">
            {pkg.included[currentLang].slice(0, 4).map((inc, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <Check className="w-3.5 h-3.5 text-[#46A39E] shrink-0 mt-0.5" />
                <span>{inc}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Refined Editorial Quotation Section (Serif Main Label + Sans-Serif Supporting Copy — Zero Monospace Boxes) */}
        <div className="mt-5 pt-4 border-t border-[#E8DEC9] md:min-h-[78px] flex flex-col justify-center">
          <div className="font-serif text-[1.18rem] sm:text-[1.26rem] font-normal text-[#173D36] tracking-tight leading-snug">
            {quotationCopy.mainLabel}
          </div>
          <p className="text-xs text-[#596D67] font-normal leading-relaxed mt-1">
            {quotationCopy.supportingText}
          </p>
        </div>

        {/* Aligned Action Buttons & Share Strip */}
        <div className="mt-5 space-y-2.5">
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
              className="flex-1 min-w-[148px] min-h-[44px] py-2.5 px-4 rounded-xl bg-[#173D36] hover:bg-[#0D2C26] text-white text-xs font-medium tracking-wide transition-colors duration-200 flex items-center justify-center gap-2 shadow-xs cursor-pointer whitespace-nowrap"
            >
              <Calendar className="w-3.5 h-3.5 text-[#C5A46B]" />
              <span>{isEs ? 'Solicitar cotización' : 'Request Quote'}</span>
            </button>

            <a
              href={pkgUrl}
              onClick={handleOpenPkg}
              className="min-h-[44px] py-2.5 px-4 rounded-xl bg-[#FAF8F2] hover:bg-[#F1E8D8] border border-[#E2D4BE] hover:border-[#C5A46B] text-[#173D36] text-xs font-medium tracking-wide transition-colors duration-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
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
      </div>
    </article>
  );
};
