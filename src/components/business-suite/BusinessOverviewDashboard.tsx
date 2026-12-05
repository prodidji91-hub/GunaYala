import React, { useState } from 'react';
import {
  SYNTHETIC_KPI_DATA,
  SYNTHETIC_CHART_DATA,
  SYNTHETIC_UPCOMING_TRIPS,
  SYNTHETIC_RECENT_RESERVATIONS,
  SYNTHETIC_NOTIFICATIONS,
  RecentReservation,
} from './BusinessSuiteData';
import {
  DollarSign,
  CreditCard,
  TrendingUp,
  Calendar,
  Users,
  FileText,
  Plus,
  ArrowUpRight,
  ArrowDownRight,
  Search,
  Filter,
  Bell,
  Clock,
  MapPin,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  ExternalLink,
  ShieldAlert,
  X,
  Sparkles,
} from 'lucide-react';

interface BusinessOverviewDashboardProps {
  onNavigateModule: (moduleName: string, category: string) => void;
  lang?: 'en' | 'es';
}

export const BusinessOverviewDashboard: React.FC<BusinessOverviewDashboardProps> = ({
  onNavigateModule,
  lang = 'en',
}) => {
  const [chartPeriod, setChartPeriod] = useState<'this-week' | 'this-month' | 'last-month' | 'this-year'>('this-month');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [activeModalNotice, setActiveModalNotice] = useState<string | null>(null);

  const isEs = lang === 'es';
  const tr = (en: string, es: string) => (isEs ? es : en);

  const currentKpis = SYNTHETIC_KPI_DATA[chartPeriod] || SYNTHETIC_KPI_DATA['this-month'];
  const currentChartRows = SYNTHETIC_CHART_DATA[chartPeriod] || SYNTHETIC_CHART_DATA['this-month'];

  const filteredReservations = SYNTHETIC_RECENT_RESERVATIONS.filter((res) => {
    const matchesSearch =
      res.reference.toLowerCase().includes(searchQuery.toLowerCase()) ||
      res.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      res.experience.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === 'All' || res.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const getStatusBadgeStyle = (status: string) => {
    switch (status) {
      case 'Confirmed':
      case 'Deposit Received':
      case 'Completed':
        return 'bg-emerald-50 text-emerald-700 border border-emerald-200/80';
      case 'Pending Balance':
      case 'Pending Payment':
        return 'bg-amber-50 text-amber-700 border border-amber-200/80';
      case 'Awaiting Arrival':
        return 'bg-sky-50 text-sky-700 border border-sky-200/80';
      default:
        return 'bg-slate-50 text-slate-700 border border-slate-200/80';
    }
  };

  const getKpiCardStyle = (idx: number) => {
    switch (idx) {
      case 0: // Revenue
        return {
          bg: 'bg-gradient-to-br from-cyan-50/90 via-white to-teal-50/60 border-cyan-200/70',
          accent: 'from-[#009DAA] to-[#006D77]',
          iconBg: 'bg-[#009DAA] text-white',
        };
      case 1: // Expenses
        return {
          bg: 'bg-gradient-to-br from-orange-50/90 via-white to-amber-50/60 border-orange-200/70',
          accent: 'from-[#FF6655] to-amber-600',
          iconBg: 'bg-[#FF6655] text-white',
        };
      case 2: // Gross Profit
        return {
          bg: 'bg-gradient-to-br from-emerald-50/90 via-white to-teal-50/60 border-emerald-200/70',
          accent: 'from-emerald-600 to-teal-700',
          iconBg: 'bg-emerald-600 text-white',
        };
      case 3: // Reservations
        return {
          bg: 'bg-gradient-to-br from-sky-50/90 via-white to-blue-50/60 border-sky-200/70',
          accent: 'from-sky-600 to-blue-700',
          iconBg: 'bg-sky-600 text-white',
        };
      default:
        return {
          bg: 'bg-white border-slate-200',
          accent: 'from-slate-600 to-slate-800',
          iconBg: 'bg-slate-700 text-white',
        };
    }
  };

  return (
    <div className="space-y-8 pb-16 font-sans w-full max-w-none">
      {/* 1. WELCOME BANNER - Genuine San Blas Photo (/pictures/04 Catamaran San Blas Island .jpg) with localized dark teal gradient on left */}
      <div className="relative rounded-2xl overflow-hidden shadow-xl border border-slate-200/80 min-h-[190px] max-h-[210px] flex flex-col justify-between p-6 sm:p-7">
        <div
          className="absolute inset-0 bg-cover bg-center filter brightness-100"
          style={{ backgroundImage: `url('/pictures/04 Catamaran San Blas Island .jpg')` }}
        />
        {/* Localized dark teal gradient behind text on left, right side bright and photographic */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#0C3B43]/92 via-[#0C3B43]/60 to-transparent pointer-events-none" />

        {/* Content */}
        <div className="relative z-10 flex items-center justify-between gap-6 my-auto">
          <div className="space-y-1.5 max-w-xl">
            <h1 className="text-2xl sm:text-3xl font-sans font-bold tracking-tight text-white drop-shadow-md">
              {tr('Welcome back, Petra & Team', 'Bienvenida, Petra y Equipo')}
            </h1>
            <p className="text-sm text-slate-100 font-sans drop-shadow-xs">
              {tr("Here's what's happening with your business today.", "Esto es lo que está pasando con tu negocio hoy.")}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={() => setActiveModalNotice(tr('New Reservation Modal (Prototype Action)', 'Modal de Nueva Reserva (Acción de Prototipo)'))}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#FF6655] hover:bg-[#e05544] text-white font-medium text-xs sm:text-sm rounded-xl transition-all shadow-lg shadow-[#FF6655]/30 cursor-pointer active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>{tr('New Reservation', 'Nueva Reserva')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 4. FINANCIAL CARDS - Compact Height, Realistic Demo Amounts ($12,450 / $8,350 / $4,100 / 42) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {currentKpis.map((kpi, idx) => {
          const style = getKpiCardStyle(idx);
          return (
            <div
              key={idx}
              className={`${style.bg} rounded-2xl p-5 shadow-sm hover:shadow-md transition-all space-y-3 relative group overflow-hidden border`}
            >
              <div className={`absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r ${style.accent} opacity-90`} />
              
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider font-sans">
                  {kpi.title}
                </span>
                <div className={`w-9 h-9 rounded-xl ${style.iconBg} flex items-center justify-center font-bold shadow-xs`}>
                  {kpi.iconName === 'DollarSign' && <DollarSign className="w-4 h-4" />}
                  {kpi.iconName === 'CreditCard' && <CreditCard className="w-4 h-4" />}
                  {kpi.iconName === 'TrendingUp' && <TrendingUp className="w-4 h-4" />}
                  {kpi.iconName === 'Calendar' && <Calendar className="w-4 h-4" />}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-2xl sm:text-[28px] font-bold font-mono text-[#102B3D] tracking-tight">
                  {kpi.value}
                </div>
                <div className="flex items-center gap-2 text-xs font-sans">
                  <span
                    className={`inline-flex items-center gap-0.5 font-semibold px-2 py-0.5 rounded-full ${
                      kpi.isPositive ? 'bg-emerald-100 text-emerald-800' : 'bg-orange-100 text-orange-800'
                    }`}
                  >
                    {kpi.isPositive ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                    {kpi.change}
                  </span>
                  <span className="text-slate-500">{kpi.period}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* C. REVENUE PERFORMANCE & NOTIFICATIONS PREVIEW */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Revenue Performance Chart (8 Cols) - Optimized Height & Readable Axis */}
        <div className="lg:col-span-8 bg-white rounded-2xl p-6 sm:p-7 border border-slate-200/85 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-[18px] font-sans font-bold text-[#102B3D]">
                {tr('Revenue & Profit Performance', 'Rendimiento de Ingresos y Beneficios')}
              </h2>
              <p className="text-xs text-slate-500 font-sans">
                {tr('Comparing total demonstration revenue, expenses, and gross profit.', 'Comparativa de ingresos, gastos y beneficio bruto de demostración.')}
              </p>
            </div>

            {/* Date Range Selector */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs shrink-0">
              {(
                [
                  { id: 'this-week', labelEn: 'This Week', labelEs: 'Esta Semana' },
                  { id: 'this-month', labelEn: 'This Month', labelEs: 'Este Mes' },
                  { id: 'last-month', labelEn: 'Last Month', labelEs: 'Mes Pasado' },
                  { id: 'this-year', labelEn: 'This Year', labelEs: 'Este Año' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  onClick={() => setChartPeriod(p.id)}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer font-sans ${
                    chartPeriod === p.id
                      ? 'bg-white text-[#102B3D] shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-[#102B3D]'
                  }`}
                >
                  {tr(p.labelEn, p.labelEs)}
                </button>
              ))}
            </div>
          </div>

          {/* Interactive Bar Chart with Subtle Gridlines & Reduced Empty Space */}
          <div className="space-y-3 pt-1">
            <div className="relative h-40 flex items-end justify-between gap-3 sm:gap-6 px-4 pt-4 pb-2 border-b border-slate-200 bg-gradient-to-b from-slate-50/60 to-transparent rounded-xl">
              {/* Subtle Gridlines */}
              <div className="absolute inset-x-0 top-1/4 border-t border-slate-100 pointer-events-none" />
              <div className="absolute inset-x-0 top-2/4 border-t border-slate-100 pointer-events-none" />
              <div className="absolute inset-x-0 top-3/4 border-t border-slate-100 pointer-events-none" />

              {currentChartRows.map((row, idx) => {
                const maxVal = Math.max(...currentChartRows.map((r) => r.revenue));
                const revHeight = `${Math.max(12, Math.round((row.revenue / maxVal) * 100))}%`;
                const profHeight = `${Math.max(8, Math.round((row.profit / maxVal) * 100))}%`;

                return (
                  <div key={idx} className="flex-1 flex flex-col items-center gap-2 h-full justify-end group relative z-10">
                    {/* Tooltip */}
                    <div className="absolute -top-12 bg-[#102B3D] text-white text-[11px] font-sans rounded-lg px-2.5 py-1 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-30 shadow-xl whitespace-nowrap">
                      <div className="font-semibold">{row.label}</div>
                      <div>Rev: ${row.revenue.toLocaleString()} | Profit: ${row.profit.toLocaleString()}</div>
                    </div>

                    <div className="w-full flex items-end justify-center gap-1.5 h-full">
                      {/* Revenue Bar */}
                      <div
                        style={{ height: revHeight }}
                        className="w-1/2 bg-gradient-to-t from-[#006D77] to-[#009DAA] rounded-t-lg transition-all duration-300 group-hover:brightness-110 shadow-sm"
                      />
                      {/* Profit Bar */}
                      <div
                        style={{ height: profHeight }}
                        className="w-1/2 bg-gradient-to-t from-[#FF6655] to-amber-400 rounded-t-lg transition-all duration-300 group-hover:brightness-110 shadow-sm"
                      />
                    </div>
                    <span className="text-[11px] font-medium text-slate-600 truncate font-sans">{row.label}</span>
                  </div>
                );
              })}
            </div>

            {/* Chart Legend & Axis Note */}
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 pt-1 font-sans">
              <span className="text-[11px] font-mono">Axis: USD ($) Demo Scale</span>
              <div className="flex items-center gap-6">
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-[#009DAA]" />
                  <span>{tr('Revenue', 'Ingresos')}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-[#FF6655]" />
                  <span>{tr('Gross Profit', 'Beneficio Bruto')}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Notifications & Activity Feed (4 Cols) */}
        <div className="lg:col-span-4 bg-white rounded-2xl p-6 sm:p-7 border border-slate-200/85 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#009DAA]" />
              <h2 className="text-[18px] font-sans font-bold text-[#102B3D]">
                {tr('System Notifications', 'Notificaciones del Sistema')}
              </h2>
            </div>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
              {SYNTHETIC_NOTIFICATIONS.length} {tr('New', 'Nuevas')}
            </span>
          </div>

          <div className="space-y-2.5">
            {SYNTHETIC_NOTIFICATIONS.map((notif) => (
              <div
                key={notif.id}
                onClick={() => setActiveModalNotice(notif.title)}
                className="p-3 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-white hover:border-[#009DAA]/40 transition-all cursor-pointer space-y-1 group"
              >
                <div className="flex items-center justify-between text-xs font-sans">
                  <span className="font-semibold text-[#102B3D] group-hover:text-[#009DAA] transition-colors">
                    {notif.title}
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">{notif.time}</span>
                </div>
                <p className="text-[13px] text-slate-600 leading-relaxed font-sans">
                  {notif.message}
                </p>
              </div>
            ))}
          </div>

          <button
            onClick={() => onNavigateModule('Notifications', 'SYSTEM')}
            className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-[#102B3D] font-semibold text-[13px] rounded-xl transition-colors cursor-pointer font-sans"
          >
            {tr('View All Activity Logs', 'Ver Todos los Registros')}
          </button>
        </div>
      </div>

      {/* D. UPCOMING TRIPS & DEPARTURES */}
      <div className="bg-white rounded-2xl p-6 sm:p-7 border border-slate-200/85 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-[18px] font-sans font-bold text-[#102B3D]">
              {tr('Upcoming Island Departures (Next 7 Days)', 'Próximas Salidas a Islas (Próximos 7 Días)')}
            </h2>
            <p className="text-xs text-slate-500 font-sans">
              {tr('Real-time logistical assignment for boat captains, port taxes, and island stays.', 'Asignación logística en tiempo real para capitanes, tasas portuarias y estancias.')}
            </p>
          </div>

          <button
            onClick={() => onNavigateModule('Calendar', 'BUSINESS')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#009DAA] hover:text-[#006D77] transition-colors font-sans"
          >
            <span>{tr('Open Full Calendar', 'Abrir Calendario Completo')}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {SYNTHETIC_UPCOMING_TRIPS.map((trip) => (
            <div
              key={trip.id}
              className="rounded-xl p-4 border border-slate-200/80 bg-gradient-to-br from-white to-slate-50/50 space-y-3 hover:shadow-sm transition-all font-sans"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-[#009DAA]/10 text-[#006D77]">
                  {trip.date}
                </span>
                <span className="text-xs font-semibold text-[#FF6655] bg-orange-50 px-2 py-0.5 rounded-full">
                  {trip.passengers} {tr('Guests', 'Huéspedes')}
                </span>
              </div>

              <div className="space-y-1">
                <h3 className="font-sans font-bold text-[14px] text-[#102B3D] truncate">
                  {trip.experience}
                </h3>
                <div className="flex items-center gap-1 text-xs text-slate-500">
                  <MapPin className="w-3 h-3 text-[#009DAA]" />
                  <span className="truncate">{trip.island}</span>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[13px]">
                <span className="text-slate-500 font-medium truncate max-w-[120px]">
                  {trip.customerName}
                </span>
                <span className={`px-2 py-0.5 rounded font-semibold text-[10px] ${
                  trip.status === 'Confirmed' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                }`}>
                  {trip.status}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* E. RECENT RESERVATIONS TABLE */}
      <div className="bg-white rounded-2xl p-6 sm:p-7 border border-slate-200/85 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-[18px] font-sans font-bold text-[#102B3D]">
              {tr('Recent Reservations & Bookings', 'Reservas y Pedidos Recientes')}
            </h2>
            <p className="text-xs text-slate-500 font-sans">
              {tr('Simulated booking transactions and demonstration payment logs.', 'Transacciones de reserva simuladas y registros de pago de demostración.')}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tr('Filter bookings...', 'Filtrar reservas...')}
                className="pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#009DAA] font-sans"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label={tr('Filter by status', 'Filtrar por estado')}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-xl bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#009DAA] text-slate-700 font-medium cursor-pointer font-sans"
            >
              <option value="All">{tr('All Statuses', 'Todos los Estados')}</option>
              <option value="Confirmed">Confirmed</option>
              <option value="Deposit Received">Deposit Received</option>
              <option value="Pending Balance">Pending Balance</option>
              <option value="Awaiting Arrival">Awaiting Arrival</option>
            </select>
          </div>
        </div>

        {/* Compact Table (13-14px font size) */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px] font-sans">
            <thead>
              <tr className="border-b border-slate-200/80 text-slate-400 font-mono text-[10px] uppercase tracking-wider">
                <th className="py-2.5 font-semibold">{tr('Reference', 'Referencia')}</th>
                <th className="py-2.5 font-semibold">{tr('Guest Name', 'Huésped')}</th>
                <th className="py-2.5 font-semibold">{tr('Experience / Island', 'Experiencia / Isla')}</th>
                <th className="py-2.5 font-semibold">{tr('Travel Date', 'Fecha')}</th>
                <th className="py-2.5 font-semibold text-right">{tr('Amount', 'Monto')}</th>
                <th className="py-2.5 font-semibold text-center">{tr('Status', 'Estado')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredReservations.map((res) => (
                <tr key={res.reference} className="hover:bg-slate-50/80 transition-colors group">
                  <td className="py-3 font-mono font-semibold text-[#006D77] group-hover:underline">
                    {res.reference}
                  </td>
                  <td className="py-3 font-medium text-[#102B3D]">
                    {res.customerName}
                  </td>
                  <td className="py-3 text-slate-600 truncate max-w-[200px]">
                    {res.experience}
                  </td>
                  <td className="py-3 text-slate-500 whitespace-nowrap">
                    {res.travelDate}
                  </td>
                  <td className="py-3 font-mono font-semibold text-right text-[#102B3D]">
                    ${res.amount.toFixed(2)}
                  </td>
                  <td className="py-3 text-center">
                    <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${getStatusBadgeStyle(res.status)}`}>
                      {res.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* F. QUICK ACTIONS & G. PROTOTYPE NOTICE */}
      <div className="bg-gradient-to-r from-[#0C3B43] via-[#0E4A54] to-[#006D77] text-white rounded-2xl p-6 sm:p-7 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6 border border-[#1B5E6B]/60 font-sans">
        <div className="space-y-1.5">
          <span className="text-[10px] font-mono uppercase px-2.5 py-0.5 rounded bg-[#00C4D4]/25 text-[#00C4D4] font-semibold">
            {tr('Professional Business Suite • Refinement 04', 'Suite de Negocios Profesional • Refinamiento 04')}
          </span>
          <h3 className="text-[18px] font-sans font-bold text-white">
            {tr('Quick Operations Hub', 'Centro de Operaciones Rápidas')}
          </h3>
          <p className="text-[13px] text-slate-200 max-w-xl leading-relaxed font-sans">
            {tr(
              'All core navigation modules are fully scaffolded. Click any quick action below to preview the isolated module architecture.',
              'Todos los módulos principales están estructurados. Haz clic en cualquier acción rápida para previsualizar la arquitectura aislada.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => onNavigateModule('Quotations', 'BUSINESS')}
            className="px-4 py-2 bg-white/10 hover:bg-white/25 text-white font-medium text-[13px] rounded-xl transition-colors border border-white/25 cursor-pointer font-sans"
          >
            {tr('New Quotation', 'Nueva Cotización')}
          </button>
          <button
            onClick={() => onNavigateModule('Customers & CRM', 'BUSINESS')}
            className="px-4 py-2 bg-white/10 hover:bg-white/25 text-white font-medium text-[13px] rounded-xl transition-colors border border-white/25 cursor-pointer font-sans"
          >
            {tr('New Customer', 'Nuevo Cliente')}
          </button>
          <button
            onClick={() => onNavigateModule('Finances', 'BUSINESS INTELLIGENCE')}
            className="px-4 py-2 bg-[#FF6655] hover:bg-[#e05544] text-white font-medium text-[13px] rounded-xl transition-colors shadow-md shadow-[#FF6655]/30 cursor-pointer font-sans"
          >
            {tr('View Financial Reports', 'Ver Informes Financieros')}
          </button>
        </div>
      </div>

      {/* Modal Notice for Demonstration Actions */}
      {activeModalNotice && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4 animate-in fade-in zoom-in-95 duration-150 font-sans">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5 text-[#102B3D] font-sans font-bold text-lg">
                <Sparkles className="w-5 h-5 text-[#009DAA]" />
                <span>{tr('Professional Business Suite', 'Suite Profesional')}</span>
              </div>
              <button
                onClick={() => setActiveModalNotice(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-[13px] text-slate-600 leading-relaxed font-sans">
              <p className="font-semibold text-[#102B3D]">
                {activeModalNotice}
              </p>
              <p>
                {tr(
                  'This action is part of the approved Phase 2–6 roadmap. In this isolated Phase 1.2 visual prototype, production database records and payment transactions remain fully protected.',
                  'Esta acción forma parte de la hoja de ruta de las Fases 2 a 6. En este prototipo visual aislado, los registros de producción y pagos están completamente protegidos.'
                )}
              </p>
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setActiveModalNotice(null)}
                className="px-5 py-2.5 bg-[#009DAA] hover:bg-[#008693] text-white font-semibold text-[13px] rounded-xl transition-colors shadow-sm cursor-pointer font-sans"
              >
                {tr('Understood', 'Entendido')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
