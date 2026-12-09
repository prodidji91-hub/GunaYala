import React, { useState } from 'react';
import { BusinessOverviewDashboard } from './BusinessOverviewDashboard';
import { BusinessSuitePlaceholder } from './BusinessSuitePlaceholder';
import { LiveReservationsWorkspace } from './LiveReservationsWorkspace';
import {
  LayoutDashboard,
  Users,
  FileText,
  CalendarDays,
  Calendar,
  Truck,
  Compass,
  DollarSign,
  BarChart3,
  FileSpreadsheet,
  Bell,
  Activity,
  Settings,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  Search,
  Globe,
  ArrowLeft,
  Palmtree,
} from 'lucide-react';

interface BusinessSuiteLayoutProps {
  onReturnToAdmin: () => void;
  lang?: 'en' | 'es';
  onLanguageChange?: (lang: 'en' | 'es') => void;
}

export const BusinessSuiteLayout: React.FC<BusinessSuiteLayoutProps> = ({
  onReturnToAdmin,
  lang = 'en',
  onLanguageChange,
}) => {
  const [currentLang, setCurrentLang] = useState<'en' | 'es'>(lang);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState<boolean>(false);
  const [activeModule, setActiveModule] = useState<string>('Overview');
  const [activeCategory, setActiveCategory] = useState<string>('BUSINESS');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const isEs = currentLang === 'es';
  const tr = (en: string, es: string) => (isEs ? es : en);

  const handleLangToggle = () => {
    const next = currentLang === 'en' ? 'es' : 'en';
    setCurrentLang(next);
    if (onLanguageChange) onLanguageChange(next);
  };

  const navGroups = [
    {
      category: 'BUSINESS',
      categoryEs: 'NEGOCIO',
      items: [
        { name: 'Overview', nameEs: 'Panel General', icon: LayoutDashboard },
        { name: 'Customers & CRM', nameEs: 'Clientes y CRM', icon: Users },
        { name: 'Quotations', nameEs: 'Cotizaciones', icon: FileText },
        { name: 'Reservations', nameEs: 'Reservas', icon: CalendarDays },
        { name: 'Calendar', nameEs: 'Calendario', icon: Calendar },
      ],
    },
    {
      category: 'OPERATIONS',
      categoryEs: 'OPERACIONES',
      items: [
        { name: 'Suppliers', nameEs: 'Proveedores', icon: Truck },
        { name: 'Transportation', nameEs: 'Transporte', icon: Compass },
      ],
    },
    {
      category: 'BUSINESS INTELLIGENCE',
      categoryEs: 'INTELIGENCIA DE NEGOCIO',
      items: [
        { name: 'Finances', nameEs: 'Finanzas', icon: DollarSign },
        { name: 'Analytics', nameEs: 'Analítica', icon: BarChart3 },
        { name: 'Reports', nameEs: 'Informes', icon: FileSpreadsheet },
      ],
    },
    {
      category: 'SYSTEM',
      categoryEs: 'SISTEMA',
      items: [
        { name: 'Notifications', nameEs: 'Notificaciones', icon: Bell },
        { name: 'Activity Logs', nameEs: 'Registros de Actividad', icon: Activity },
        { name: 'Settings', nameEs: 'Configuración', icon: Settings },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-[#F4F7F9] text-[#102B3D] flex font-sans selection:bg-[#009DAA]/25 selection:text-[#102B3D]">
      {/* MOBILE DRAWER OVERLAY */}
      {isMobileDrawerOpen && (
        <div
          onClick={() => setIsMobileDrawerOpen(false)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* SIDEBAR - Compact navigation with subtle narrow scrollbar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 bg-gradient-to-b from-[#0C3B43] via-[#0E4A54] to-[#072228] text-slate-100 border-r border-[#1B5E6B]/60 shadow-2xl transition-all duration-300 flex flex-col ${
          isSidebarCollapsed ? 'w-20' : 'w-72'
        } ${isMobileDrawerOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Sidebar Header with Official Branding */}
        <div className="h-20 px-6 border-b border-[#1B5E6B]/50 flex items-center justify-between relative overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-[#00C4D4]/25 via-transparent to-transparent pointer-events-none" />

          {!isSidebarCollapsed && (
            <div className="flex items-center gap-3.5 z-10">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#00C4D4] via-[#009DAA] to-[#005F6B] text-white flex items-center justify-center shadow-lg shadow-[#009DAA]/40 ring-1 ring-white/25 overflow-hidden p-1">
                <img src="/pictures/logo1-transparent.png" alt="Guna Yala" className="w-full h-full object-contain filter brightness-200" />
              </div>
              <div>
                <h2 className="font-sans font-bold text-white text-[15px] leading-tight tracking-wide flex items-center gap-1.5">
                  GUNA YALA
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#FF6655]" />
                </h2>
                <span className="text-[11px] font-mono font-medium uppercase tracking-wider text-[#00C4D4]">
                  Professional Suite
                </span>
              </div>
            </div>
          )}

          {isSidebarCollapsed && (
            <div className="mx-auto w-10 h-10 rounded-xl bg-gradient-to-br from-[#00C4D4] via-[#009DAA] to-[#005F6B] text-white flex items-center justify-center shadow-lg ring-1 ring-white/25 z-10 p-1">
              <img src="/pictures/logo1-transparent.png" alt="Guna Yala" className="w-full h-full object-contain filter brightness-200" />
            </div>
          )}

          <button
            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
            className="hidden lg:flex p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors z-10"
            title={isSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          >
            {isSidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {/* Sidebar Navigation Items - custom thin scrollbar */}
        <div className="flex-1 overflow-y-auto py-4 px-3 space-y-4 custom-scrollbar">
          {navGroups.map((group, idx) => (
            <div key={idx} className="space-y-1">
              {!isSidebarCollapsed && (
                <div className="px-3 pt-2 pb-1 text-[10px] font-mono font-semibold uppercase tracking-widest text-[#85B3BD]">
                  {tr(group.category, group.categoryEs)}
                </div>
              )}

              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const IconComponent = item.icon;
                  const isActive = activeModule === item.name;

                  return (
                    <button
                      key={item.name}
                      onClick={() => {
                        setActiveModule(item.name);
                        setActiveCategory(group.category);
                        setIsMobileDrawerOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-[14px] font-medium transition-all group relative cursor-pointer ${
                        isActive
                          ? 'bg-gradient-to-r from-[#009DAA] to-[#006D77] text-white font-semibold shadow-md shadow-[#009DAA]/30 border-l-4 border-[#FF6655]'
                          : 'text-slate-200 hover:bg-white/10 hover:text-white'
                      }`}
                      title={isSidebarCollapsed ? tr(item.name, item.nameEs) : undefined}
                    >
                      <IconComponent
                        className={`w-4 h-4 shrink-0 transition-transform group-hover:scale-110 ${
                          isActive ? 'text-white' : 'text-[#00C4D4]'
                        }`}
                      />
                      {!isSidebarCollapsed && <span className="truncate">{tr(item.name, item.nameEs)}</span>}

                      {/* Tooltip for collapsed state */}
                      {isSidebarCollapsed && (
                        <div className="absolute left-full ml-3 px-3 py-1.5 bg-[#0C3B43] text-white text-xs rounded-lg shadow-2xl border border-[#1B5E6B] opacity-0 pointer-events-none group-hover:opacity-100 transition-opacity z-50 whitespace-nowrap">
                          {tr(item.name, item.nameEs)}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Botanical Footer & Return Link */}
        <div className="p-3 border-t border-[#1B5E6B]/50 bg-[#061E23]/80 space-y-2">
          {!isSidebarCollapsed && (
            <div className="flex items-center gap-2 px-2 text-[10px] text-[#7DA9B3] font-mono">
              <Palmtree className="w-3.5 h-3.5 text-[#00C4D4] shrink-0" />
              <span className="truncate">San Blas Archipelago Ops</span>
            </div>
          )}
          <button
            onClick={onReturnToAdmin}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-[14px] font-medium text-slate-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${
              isSidebarCollapsed ? 'justify-center' : ''
            }`}
            title="Return to Admin Portal"
          >
            <ArrowLeft className="w-4 h-4 text-[#00C4D4] shrink-0" />
            {!isSidebarCollapsed && <span>{tr('Exit to Admin Portal', 'Salir al Portal Admin')}</span>}
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT WRAPPER */}
      <div className={`flex-1 min-w-0 flex flex-col transition-all duration-300 ${isSidebarCollapsed ? 'lg:pl-20' : 'lg:pl-72'}`}>
        {/* TOP HEADER */}
        <header className="bg-white/95 backdrop-blur-md border-b border-slate-200/80 h-20 px-6 sm:px-8 lg:px-8 sticky top-0 z-40 flex items-center justify-between gap-4 shadow-2xs">
          <div className="flex items-center gap-4 flex-1">
            <button
              onClick={() => setIsMobileDrawerOpen(true)}
              className="lg:hidden p-2 rounded-xl text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Demo Mode Badge */}
            <div className="hidden md:inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-xs font-mono font-semibold shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              <span>{activeModule === 'Reservations' && (import.meta.env.DEV || import.meta.env.VITE_ENABLE_BUSINESS_SUITE_RESERVATIONS === 'true') ? tr('Live data · Read only', 'Datos reales · Solo lectura') : tr('Demo Mode — Sample Data', 'Modo demo — Datos de ejemplo')}</span>
            </div>

            {/* Global Search Bar */}
            <div className="relative hidden xl:block w-64 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tr('Search guests, bookings...', 'Buscar huéspedes, reservas...')}
                className="w-full pl-10 pr-4 py-1.5 text-xs border border-slate-200/90 rounded-xl bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#009DAA] transition-all text-[#102B3D]"
              />
            </div>
          </div>

          {/* Header Right Controls */}
          <div className="flex items-center gap-3 sm:gap-4">
            <div className="md:hidden inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-mono font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              <span>{activeModule === 'Reservations' && (import.meta.env.DEV || import.meta.env.VITE_ENABLE_BUSINESS_SUITE_RESERVATIONS === 'true') ? tr('Read only', 'Solo lectura') : 'Demo'}</span>
            </div>

            {/* Language Toggle */}
            <button
              onClick={handleLangToggle}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100/90 hover:bg-slate-200 text-[#102B3D] font-medium text-xs rounded-xl transition-colors cursor-pointer border border-slate-200/80"
              title="Switch Language / Cambiar Idioma"
            >
              <Globe className="w-3.5 h-3.5 text-[#006D77]" />
              <span className="font-semibold">{currentLang === 'es' ? '🇪🇸 ES' : '🇬🇧 EN'}</span>
            </button>

            <div className="h-6 w-[1px] bg-slate-200 hidden sm:block" />

            {/* Redesigned Administrator Profile (Petra / Administrator / Circular Deep Teal Avatar) */}
            <div className="flex items-center gap-3">
              <div className="relative">
                <div className="w-11 h-11 rounded-full bg-[#006D77] text-white font-sans font-bold flex items-center justify-center shadow-md ring-2 ring-[#00C4D4]/60 text-base">
                  P
                </div>
                <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white" title="Active Administrator" />
              </div>
              <div className="hidden md:block text-left">
                <div className="text-xs font-semibold text-[#102B3D]">
                  Petra
                </div>
                <div className="text-[10px] font-mono text-[#009DAA]">Administrator</div>
              </div>
            </div>
          </div>
        </header>

        {/* WORKSPACE VIEW CONTAINER */}
        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-8 w-full max-w-none">
          {activeModule === 'Overview' ? (
            <BusinessOverviewDashboard
              onNavigateModule={(mod, cat) => {
                setActiveModule(mod);
                setActiveCategory(cat);
              }}
              lang={currentLang}
            />
          ) : activeModule === 'Reservations' && (import.meta.env.DEV || import.meta.env.VITE_ENABLE_BUSINESS_SUITE_RESERVATIONS === 'true') ? (
            <LiveReservationsWorkspace lang={currentLang} />
          ) : (
            <BusinessSuitePlaceholder
              moduleName={activeModule}
              category={activeCategory}
              onReturnToOverview={() => {
                setActiveModule('Overview');
                setActiveCategory('BUSINESS');
              }}
              lang={currentLang}
            />
          )}
        </main>
      </div>
    </div>
  );
};
