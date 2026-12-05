import React, { useEffect, useId, useRef } from 'react';
import { Language } from '../../types';
import { PackageRouteEntry } from '../../data/packageRoutes';
import { PackageDetailContent } from './PackageDetailContent';

interface PackageDetailModalProps {
  pkg: PackageRouteEntry | null;
  currentLang: Language;
  disableEscape?: boolean;
  onClose: () => void;
  onBackToCategory: () => void;
  onBackToHome: () => void;
  onSwitchPackage: (targetPkg: PackageRouteEntry) => void;
  onBookPackage: (pkg: PackageRouteEntry) => void;
}

export const PackageDetailModal: React.FC<PackageDetailModalProps> = ({
  pkg,
  currentLang,
  disableEscape = false,
  onClose,
  onBackToCategory,
  onBackToHome,
  onSwitchPackage,
  onBookPackage,
}) => {
  const titleId = useId();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Restore previous focus on unmount/close and focus modal container on open
  useEffect(() => {
    if (!pkg || typeof document === 'undefined') return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    scrollContainerRef.current?.focus({ preventScroll: true });

    return () => {
      if (
        previousFocusRef.current &&
        typeof previousFocusRef.current.focus === 'function' &&
        document.body.contains(previousFocusRef.current)
      ) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
    };
  }, [Boolean(pkg)]);

  // Scroll only the modal viewport cleanly when switching packages
  useEffect(() => {
    if (pkg && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [pkg?.id]);

  // Escape key dismissal when no higher-layer modal (like Booking Modal) is open
  useEffect(() => {
    if (!pkg || disableEscape || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pkg, disableEscape, onClose]);

  if (!pkg) return null;

  return (
    <div
      ref={scrollContainerRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onClick={onClose}
      className="fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-[#06121e]/80 backdrop-blur-sm p-2 sm:p-4 lg:p-6 focus:outline-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-[1220px] mx-auto my-2 sm:my-4 rounded-2xl sm:rounded-3xl overflow-hidden shadow-2xl border border-[#C5A46B]/45 bg-[#FAF8F2]"
      >
        <PackageDetailContent
          pkg={pkg}
          currentLang={currentLang}
          mode="modal"
          titleId={titleId}
          onBackToCategory={onBackToCategory}
          onBackToHome={onBackToHome}
          onSwitchPackage={onSwitchPackage}
          onBookPackage={() => onBookPackage(pkg)}
          onCloseModal={onClose}
        />
      </div>
    </div>
  );
};
