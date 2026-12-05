import React, { useState, useRef, useEffect } from 'react';
import { Share2, Copy, CheckCheck, MessageCircle, ExternalLink } from 'lucide-react';
import { Language } from '../types';

interface SharePackageButtonProps {
  shareUrl: string;
  packageTitle: string;
  currentLang: Language;
  variant?: 'pill' | 'outline' | 'subtle';
  className?: string;
}

export const SharePackageButton: React.FC<SharePackageButtonProps> = ({
  shareUrl,
  packageTitle,
  currentLang,
  variant = 'outline',
  className = '',
}) => {
  const isEs = currentLang === 'es';
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  const copyLinkToClipboard = async () => {
    let didCopy = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        didCopy = true;
      }
    } catch {
      didCopy = false;
    }

    if (!didCopy && typeof document !== 'undefined') {
      try {
        const textArea = document.createElement('textarea');
        textArea.value = shareUrl;
        textArea.setAttribute('readonly', '');
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.select();
        didCopy = document.execCommand('copy');
        document.body.removeChild(textArea);
      } catch {
        didCopy = false;
      }
    }

    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
    setMenuOpen(false);
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: packageTitle,
          text: isEs
            ? `Mira este paquete de Guna Yala Panama Travel: ${packageTitle}`
            : `Check out this Guna Yala Panama Travel package: ${packageTitle}`,
          url: shareUrl,
        });
        setMenuOpen(false);
        return;
      } catch {
        // User cancelled or share unavailable — keep menu accessible or copy silently on failure
      }
    }
    setMenuOpen(false);
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(
    isEs
      ? `${packageTitle} — Guna Yala Panama Travel: ${shareUrl}`
      : `${packageTitle} — Guna Yala Panama Travel: ${shareUrl}`
  )}`;

  const supportsNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const buttonClasses =
    variant === 'pill'
      ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-mono tracking-wider bg-[#ede5d6]/80 border border-[#dcd2be] text-[#06121e] hover:bg-white transition-all shadow-xs cursor-pointer'
      : variant === 'subtle'
      ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-mono uppercase tracking-wider bg-[#FAF8F2] hover:bg-white border border-[#E2D2BB] text-[#173D36] transition-all cursor-pointer'
      : 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-mono uppercase tracking-wider bg-white hover:bg-[#FAF8F2] border border-[#E2D2BB] hover:border-[#C5A46B] text-[#173D36] transition-all shadow-2xs cursor-pointer';

  return (
    <div
      ref={containerRef}
      className={`relative inline-block ${className}`}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((prev) => !prev);
        }}
        className={buttonClasses}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        title={isEs ? 'Compartir enlace de este paquete' : 'Share package link'}
      >
        {copied ? (
          <>
            <CheckCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span className="text-emerald-700 font-semibold">
              {isEs ? '¡Copiado!' : 'Copied!'}
            </span>
          </>
        ) : (
          <>
            <Share2 className="w-3.5 h-3.5 text-[#55B8B3] shrink-0" />
            <span>{isEs ? 'Compartir' : 'Share Package'}</span>
          </>
        )}
      </button>

      {menuOpen && (
        <div
          role="menu"
          className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-56 max-w-[calc(100vw-2rem)] rounded-2xl bg-white border border-[#E2D2BB] shadow-xl py-2 z-50 text-left animate-in fade-in duration-150"
        >
          <div className="px-3.5 py-1.5 border-b border-[#F0E7D8] text-[10px] font-mono uppercase tracking-widest text-[#C5A46B]">
            {isEs ? 'Compartir Paquete' : 'Share Package'}
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={(e) => {
              e.stopPropagation();
              copyLinkToClipboard();
            }}
            className="w-full px-3.5 py-2.5 text-xs text-[#173D36] hover:bg-[#FAF8F2] flex items-center gap-2.5 transition-colors cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-[#55B8B3] shrink-0" />
            <span>{isEs ? 'Copiar enlace directo' : 'Copy direct link'}</span>
          </button>

          <a
            role="menuitem"
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(false);
            }}
            className="w-full px-3.5 py-2.5 text-xs text-[#173D36] hover:bg-[#FAF8F2] flex items-center gap-2.5 transition-colors"
          >
            <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>{isEs ? 'Compartir por WhatsApp' : 'Share via WhatsApp'}</span>
          </a>

          {supportsNativeShare && (
            <button
              type="button"
              role="menuitem"
              onClick={(e) => {
                e.stopPropagation();
                handleNativeShare();
              }}
              className="w-full px-3.5 py-2.5 text-xs text-[#173D36] hover:bg-[#FAF8F2] flex items-center gap-2.5 transition-colors border-t border-[#F0E7D8] cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#C5A46B] shrink-0" />
              <span>{isEs ? 'Compartir en dispositivo…' : 'More sharing options…'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
