import React, { useEffect, useLayoutEffect, useState } from 'react';
import { Language, Experience, ExperienceCategory } from '../../types';
import { ExperienceSelector } from './ExperienceSelector';
import { DayTripBookingFlow } from './DayTripBookingFlow';
import { OvernightFlow } from './OvernightFlow';
import { PrivateCustomFlow } from './PrivateCustomFlow';
import { HelpMeChooseFlow } from './HelpMeChooseFlow';
import { FlagUS, FlagPanama } from '../FlagIcons';
import { X, ArrowLeft } from 'lucide-react';

export type PlannerFlowPath =
  | 'selector'
  | 'day-trip'
  | 'overnight'
  | 'multi-day'
  | 'private-custom'
  | 'sailing'
  | 'catamaran'
  | 'help-me-choose';

interface ExperienceBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: Language;
  onLanguageChange: (lang: Language) => void;
  initialPath?: PlannerFlowPath;
  initialCategory?: ExperienceCategory;
  initialDayTourPackageId?: 'day-tour-panama-city' | 'day-tour-port';
  initialOvernightIslandId?: string;
  onOpenExperienceDetails?: (exp: Experience) => void;
}

function resolveFlowPath(
  initialCategory: ExperienceCategory | undefined,
  initialPath: PlannerFlowPath
): PlannerFlowPath {
  if (initialCategory === 'day-trip') return 'day-trip';
  if (initialCategory === 'overnight') return 'overnight';
  if (initialCategory === 'multi-day') return 'multi-day';
  if (initialCategory === 'sailing') return 'sailing';
  if (initialCategory === 'catamaran') return 'catamaran';
  if (initialCategory === 'private-custom') return 'private-custom';
  return initialPath || 'selector';
}

export const ExperienceBookingModal: React.FC<ExperienceBookingModalProps> = ({
  isOpen,
  onClose,
  currentLang,
  onLanguageChange,
  initialPath = 'selector',
  initialCategory,
  initialDayTourPackageId,
  initialOvernightIslandId,
  onOpenExperienceDetails,
}) => {
  const isEs = currentLang === 'es';
  const isDirectEntry = Boolean(initialCategory) || initialPath !== 'selector';
  const resolvedInitialPath = resolveFlowPath(initialCategory, initialPath);

  const [activePath, setActivePath] = useState<PlannerFlowPath>(resolvedInitialPath);

  // Synchronously align activePath before paint when opening so ExperienceSelector never flashes
  useLayoutEffect(() => {
    if (isOpen) {
      setActivePath(resolveFlowPath(initialCategory, initialPath));
    }
  }, [isOpen, initialPath, initialCategory, initialDayTourPackageId, initialOvernightIslandId]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // Origin-aware Back: direct package/portal entries return to originating view; general planner returns to selector
  const handleBackFromFlow = () => {
    if (isDirectEntry) {
      onClose();
      return;
    }
    setActivePath('selector');
  };

  const backAriaLabel = isDirectEntry
    ? isEs
      ? 'Volver'
      : 'Back'
    : isEs
    ? 'Volver a Selección'
    : 'Back to Selection';

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[80] overflow-y-auto overscroll-contain bg-[#06121e]/85 backdrop-blur-md flex flex-col justify-start animate-fadeIn"
    >
      {/* Top Floating App Bar */}
      <header className="sticky top-0 z-20 w-full bg-[#faf7f2]/95 backdrop-blur-md border-b border-[#e5dccb] px-4 sm:px-6 lg:px-8 py-3.5 shadow-xs">
        <div className="max-w-[1160px] mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            {activePath !== 'selector' && (
              <button
                type="button"
                onClick={handleBackFromFlow}
                className="min-h-[44px] min-w-[44px] p-2 -ml-1 text-[#475569] hover:text-[#06121e] rounded-xl hover:bg-[#ede5d6] transition-colors flex items-center justify-center cursor-pointer"
                title={backAriaLabel}
                aria-label={backAriaLabel}
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}

            <div>
              <span className="text-[10px] font-mono tracking-[0.25em] uppercase text-[#0e7490] block font-semibold">
                GUNA YALA PANAMA TRAVEL
              </span>
              <span className="text-sm font-display font-medium text-[#06121e]">
                {isEs ? 'Planificador de Viaje' : 'Trip Planning & Booking'}
              </span>
            </div>
          </div>

          {/* Right Actions: Lang Switcher & Close */}
          <div className="flex items-center gap-3 sm:gap-4">
            <div className="hidden sm:flex items-center gap-1 bg-[#ede5d6]/70 border border-[#dcd2be] rounded-full p-0.5 text-xs font-mono tracking-wider">
              <button
                type="button"
                onClick={() => onLanguageChange('en')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full transition-all cursor-pointer ${
                  currentLang === 'en'
                    ? 'font-bold text-[#06121e] bg-white border border-[#dcd2be] shadow-xs'
                    : 'text-[#64748b] hover:text-[#06121e]'
                }`}
                title="English (US)"
              >
                <FlagUS className="w-3.5 h-2.5" />
                <span>EN</span>
              </button>
              <span className="text-[#cbd5e1] text-[10px]">|</span>
              <button
                type="button"
                onClick={() => onLanguageChange('es')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full transition-all cursor-pointer ${
                  currentLang === 'es'
                    ? 'font-bold text-[#06121e] bg-white border border-[#dcd2be] shadow-xs'
                    : 'text-[#64748b] hover:text-[#06121e]'
                }`}
                title="Español (Panamá)"
              >
                <FlagPanama className="w-3.5 h-2.5" />
                <span>ES</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] min-w-[44px] p-2.5 rounded-full text-[#475569] hover:text-[#06121e] hover:bg-[#ede5d6] transition-colors flex items-center justify-center cursor-pointer"
              aria-label="Close booking planner"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Flow Body */}
      <main className="flex-1 w-full bg-[#faf7f2] py-4 sm:py-8">
        {activePath === 'selector' && (
          <ExperienceSelector
            currentLang={currentLang}
            onSelectPath={(path) => setActivePath(path)}
          />
        )}

        {activePath === 'day-trip' && (
          <DayTripBookingFlow
            currentLang={currentLang}
            onBackToSelector={handleBackFromFlow}
            initialPackageId={initialDayTourPackageId}
          />
        )}

        {(activePath === 'overnight' || activePath === 'multi-day') && (
          <OvernightFlow
            currentLang={currentLang}
            onBackToSelector={handleBackFromFlow}
            onOpenDetailsModal={onOpenExperienceDetails}
            initialExperienceId={initialOvernightIslandId}
          />
        )}

        {(activePath === 'private-custom' || activePath === 'sailing' || activePath === 'catamaran') && (
          <PrivateCustomFlow
            currentLang={currentLang}
            onBackToSelector={handleBackFromFlow}
            initialCharterType={activePath === 'sailing' ? 'sailboat' : activePath === 'catamaran' ? 'catamaran' : 'private-day'}
          />
        )}

        {activePath === 'help-me-choose' && (
          <HelpMeChooseFlow
            currentLang={currentLang}
            onBackToSelector={() => setActivePath('selector')}
            onNavigateToPath={(path) => setActivePath(path)}
          />
        )}
      </main>
    </div>
  );
};
