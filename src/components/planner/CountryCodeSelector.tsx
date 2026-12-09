import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Search, Check } from 'lucide-react';
import { Language } from '../../types';

export interface CountryItem {
  code: string;
  nameEn: string;
  nameEs: string;
  flag: string;
}

export const INTERNATIONAL_COUNTRIES: CountryItem[] = [
  { code: '+507', nameEn: 'Panama', nameEs: 'Panamá', flag: '🇵🇦' },
  { code: '+1', nameEn: 'United States / Canada', nameEs: 'Estados Unidos / Canadá', flag: '🇺🇸' },
  { code: '+506', nameEn: 'Costa Rica', nameEs: 'Costa Rica', flag: '🇨🇷' },
  { code: '+57', nameEn: 'Colombia', nameEs: 'Colombia', flag: '🇨🇴' },
  { code: '+52', nameEn: 'Mexico', nameEs: 'México', flag: '🇲🇽' },
  { code: '+34', nameEn: 'Spain', nameEs: 'España', flag: '🇪🇸' },
  { code: '+44', nameEn: 'United Kingdom', nameEs: 'Reino Unido', flag: '🇬🇧' },
  { code: '+33', nameEn: 'France', nameEs: 'Francia', flag: '🇫🇷' },
  { code: '+49', nameEn: 'Germany', nameEs: 'Alemania', flag: '🇩🇪' },
  { code: '+39', nameEn: 'Italy', nameEs: 'Italia', flag: '🇮🇹' },
  { code: '+55', nameEn: 'Brazil', nameEs: 'Brasil', flag: '🇧🇷' },
  { code: '+54', nameEn: 'Argentina', nameEs: 'Argentina', flag: '🇦🇷' },
  { code: '+56', nameEn: 'Chile', nameEs: 'Chile', flag: '🇨🇱' },
  { code: '+51', nameEn: 'Peru', nameEs: 'Perú', flag: '🇵🇪' },
  { code: '+58', nameEn: 'Venezuela', nameEs: 'Venezuela', flag: '🇻🇪' },
  { code: '+61', nameEn: 'Australia', nameEs: 'Australia', flag: '🇦🇺' },
  { code: '+81', nameEn: 'Japan', nameEs: 'Japón', flag: '🇯🇵' },
  { code: '+41', nameEn: 'Switzerland', nameEs: 'Suiza', flag: '🇨🇭' },
  { code: '+31', nameEn: 'Netherlands', nameEs: 'Países Bajos', flag: '🇳🇱' },
  { code: '+46', nameEn: 'Sweden', nameEs: 'Suecia', flag: '🇸🇪' },
  { code: '+47', nameEn: 'Norway', nameEs: 'Noruega', flag: '🇳🇴' },
  { code: '+45', nameEn: 'Denmark', nameEs: 'Dinamarca', flag: '🇩🇰' },
  { code: '+351', nameEn: 'Portugal', nameEs: 'Portugal', flag: '🇵🇹' },
  { code: '+353', nameEn: 'Ireland', nameEs: 'Irlanda', flag: '🇮🇪' },
  { code: '+32', nameEn: 'Belgium', nameEs: 'Bélgica', flag: '🇧🇪' },
  { code: '+43', nameEn: 'Austria', nameEs: 'Austria', flag: '🇦🇹' },
  { code: '+64', nameEn: 'New Zealand', nameEs: 'Nueva Zelanda', flag: '🇳🇿' },
  { code: '+972', nameEn: 'Israel', nameEs: 'Israel', flag: '🇮🇱' },
  { code: '+971', nameEn: 'United Arab Emirates', nameEs: 'Emiratos Árabes Unidos', flag: '🇦🇪' },
  { code: '+65', nameEn: 'Singapore', nameEs: 'Singapur', flag: '🇸🇬' },
  { code: '+852', nameEn: 'Hong Kong', nameEs: 'Hong Kong', flag: '🇭🇰' },
  { code: '+593', nameEn: 'Ecuador', nameEs: 'Ecuador', flag: '🇪🇨' },
  { code: '+591', nameEn: 'Bolivia', nameEs: 'Bolivia', flag: '🇧🇴' },
  { code: '+598', nameEn: 'Uruguay', nameEs: 'Uruguay', flag: '🇺🇾' },
  { code: '+595', nameEn: 'Paraguay', nameEs: 'Paraguay', flag: '🇵🇾' },
  { code: '+503', nameEn: 'El Salvador', nameEs: 'El Salvador', flag: '🇸🇻' },
  { code: '+502', nameEn: 'Guatemala', nameEs: 'Guatemala', flag: '🇬🇹' },
  { code: '+504', nameEn: 'Honduras', nameEs: 'Honduras', flag: '🇭🇳' },
  { code: '+505', nameEn: 'Nicaragua', nameEs: 'Nicaragua', flag: '🇳🇮' },
  { code: '+53', nameEn: 'Cuba', nameEs: 'Cuba', flag: '🇨🇺' },
  { code: '+1-809', nameEn: 'Dominican Republic', nameEs: 'República Dominicana', flag: '🇩🇴' },
  { code: '+48', nameEn: 'Poland', nameEs: 'Polonia', flag: '🇵🇱' },
  { code: '+420', nameEn: 'Czech Republic', nameEs: 'República Checa', flag: '🇨🇿' },
  { code: '+30', nameEn: 'Greece', nameEs: 'Grecia', flag: '🇬🇷' },
  { code: '+358', nameEn: 'Finland', nameEs: 'Finlandia', flag: '🇫🇮' },
  { code: '+380', nameEn: 'Ukraine', nameEs: 'Ucrania', flag: '🇺🇦' },
  { code: '+7', nameEn: 'Russia / Kazakhstan', nameEs: 'Rusia / Kazajistán', flag: '🇷🇺' },
  { code: '+91', nameEn: 'India', nameEs: 'India', flag: '🇮🇳' },
  { code: '+86', nameEn: 'China', nameEs: 'China', flag: '🇨🇳' },
  { code: '+82', nameEn: 'South Korea', nameEs: 'Corea del Sur', flag: '🇰🇷' },
  { code: '+27', nameEn: 'South Africa', nameEs: 'Sudáfrica', flag: '🇿🇦' },
];

interface CountryCodeSelectorProps {
  value: string;
  onChange: (code: string) => void;
  currentLang: Language;
}

export const CountryCodeSelector: React.FC<CountryCodeSelectorProps> = ({
  value,
  onChange,
  currentLang,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isEs = currentLang === 'es';

  const selectedCountry =
    INTERNATIONAL_COUNTRIES.find((c) => c.code === value) || INTERNATIONAL_COUNTRIES[0];

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isOpen]);

  const filteredCountries = INTERNATIONAL_COUNTRIES.filter((c) => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      c.nameEn.toLowerCase().includes(q) ||
      c.nameEs.toLowerCase().includes(q) ||
      c.code.includes(q)
    );
  });

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full h-[42px] px-3 py-2 rounded-xl border border-[#cbd5e1] bg-white text-xs font-medium text-[#1e293b] flex items-center justify-between gap-2 shadow-xs hover:border-[#0f766e] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/20 cursor-pointer"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
      >
        <span className="flex items-center gap-1.5 truncate">
          <span className="text-base leading-none">{selectedCountry.flag}</span>
          <span className="font-mono font-semibold">{selectedCountry.code}</span>
          <span className="text-slate-600 truncate hidden sm:inline">
            ({isEs ? selectedCountry.nameEs : selectedCountry.nameEn})
          </span>
        </span>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div className="absolute left-0 z-50 mt-1.5 w-72 sm:w-80 rounded-2xl bg-white shadow-xl border border-slate-200 py-2 animate-in fade-in zoom-in-95 duration-150">
          <div className="px-3 pb-2 border-b border-slate-100">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                placeholder={isEs ? 'Buscar país o código (+507)...' : 'Search country or code (+507)...'}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-slate-50 border border-slate-200 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#0f766e] focus:bg-white"
              />
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto px-1 py-1 space-y-0.5 focus:outline-none" role="listbox">
            {filteredCountries.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-400">
                {isEs ? 'No se encontraron países' : 'No countries found'}
              </div>
            ) : (
              filteredCountries.map((c) => {
                const isSelected = c.code === value;
                return (
                  <button
                    key={`${c.code}-${c.nameEn}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(c.code);
                      setIsOpen(false);
                      setSearchQuery('');
                    }}
                    className={`w-full px-3 py-2 rounded-xl text-left text-xs flex items-center justify-between transition-colors cursor-pointer ${
                      isSelected ? 'bg-teal-50 text-[#0f766e] font-semibold' : 'hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span className="text-base leading-none">{c.flag}</span>
                      <span className="truncate">{isEs ? c.nameEs : c.nameEn}</span>
                    </span>
                    <span className="font-mono text-slate-500 shrink-0 ml-2">{c.code}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
