import React from 'react';
import { Language, ExperienceCategory } from '../../types';
import { PackageRouteEntry } from '../../data/packageRoutes';
import { Navbar } from '../Navbar';
import { Footer } from '../Footer';
import { PackageDetailContent } from './PackageDetailContent';

interface PackageDetailPageProps {
  pkg: PackageRouteEntry;
  currentLang: Language;
  onLanguageChange: (lang: Language) => void;
  onBackToCategory: () => void;
  onBackToHome: () => void;
  onSwitchPackage: (targetPkg: PackageRouteEntry) => void;
  onOpenBooking: (
    category: ExperienceCategory,
    dayTourPackageId?: 'day-tour-panama-city' | 'day-tour-port',
    overnightIslandId?: string
  ) => void;
}

export const PackageDetailPage: React.FC<PackageDetailPageProps> = ({
  pkg,
  currentLang,
  onLanguageChange,
  onBackToCategory,
  onBackToHome,
  onSwitchPackage,
  onOpenBooking,
}) => {
  const handleBookPackage = () => {
    onOpenBooking(
      pkg.plannerCategory,
      pkg.plannerDayTourPackageId,
      pkg.plannerOvernightIslandId
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F2] text-[#173D36] selection:bg-[#E2D2BB] selection:text-[#173D36]">
      <Navbar
        currentLang={currentLang}
        onLanguageChange={onLanguageChange}
        onOpenPlanner={handleBookPackage}
      />

      <main className="flex-1">
        <PackageDetailContent
          pkg={pkg}
          currentLang={currentLang}
          mode="standalone"
          onBackToCategory={onBackToCategory}
          onBackToHome={onBackToHome}
          onSwitchPackage={onSwitchPackage}
          onBookPackage={handleBookPackage}
        />
      </main>

      <Footer
        currentLang={currentLang}
        onLanguageChange={onLanguageChange}
        onOpenPlanner={handleBookPackage}
      />
    </div>
  );
};
