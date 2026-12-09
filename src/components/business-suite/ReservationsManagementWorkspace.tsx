import React, { useState } from 'react';
import {
  CalendarDays,
  Users,
  Search,
  Filter,
  Plus,
  Eye,
  Edit3,
  X,
  CheckCircle2,
  Clock,
  AlertCircle,
  ChevronRight,
  Globe,
  DollarSign,
  MapPin,
  Phone,
  Mail,
  FileText,
  Sparkles,
  ArrowUpDown,
  Download,
  Calendar,
  ShieldCheck,
  Trash2,
  Check,
} from 'lucide-react';

export interface ReservationItem {
  id: string;
  reference: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  experienceType: 'Day Tour' | 'Overnight Stay' | 'Sailing' | 'Private Charter';
  experienceName: string;
  travelDate: string;
  departureDate: string;
  adults: number;
  children: number;
  childrenAges?: string;
  pickupAddress: string;
  transportPreferences: string;
  specialRequests?: string;
  totalAmount: number;
  amountPaid: number;
  paymentStatus: 'Paid in Full' | '50% Deposit Paid' | 'Pending Deposit' | 'Pending Balance';
  reservationStatus: 'Confirmed' | 'Tentative' | 'Completed' | 'Cancelled';
  operationalStatus: 'Assigned' | 'Pending Logistics' | 'Ready' | 'In Transit';
  coordinator: string;
  internalNotes?: string;
  paymentHistory: { date: string; amount: number; method: string; reference: string }[];
}

const INITIAL_RESERVATIONS: ReservationItem[] = [
  {
    id: 'RES-01',
    reference: 'GNY-784201',
    customerName: 'Alexander Wright',
    customerEmail: 'alex.wright@example.com',
    customerPhone: '+1 415 555 2671',
    experienceType: 'Overnight Stay',
    experienceName: 'Franklin Island 2-Night Stay (Overwater Cabin)',
    travelDate: '2026-12-10',
    departureDate: '2026-12-12',
    adults: 2,
    children: 0,
    pickupAddress: 'JW Marriott Panama, Punta Pacífica',
    transportPreferences: 'Shared 4x4 SUV (Front seat preferred if possible)',
    specialRequests: 'Celebrating 5th anniversary. Vegetarian meal options requested.',
    totalAmount: 426.00,
    amountPaid: 213.00,
    paymentStatus: '50% Deposit Paid',
    reservationStatus: 'Confirmed',
    operationalStatus: 'Ready',
    coordinator: 'Petra & Billy',
    internalNotes: '50% deposit verified via PagueloFacil sandbox. Cabin #4 assigned.',
    paymentHistory: [
      { date: '2026-12-01', amount: 213.00, method: 'PagueloFacil (Visa)', reference: 'TX-994201' },
    ],
  },
  {
    id: 'RES-02',
    reference: 'GNY-882104',
    customerName: 'Camila Gomez',
    customerEmail: 'camila.gomez@example.com',
    customerPhone: '+507 6999 4412',
    experienceType: 'Day Tour',
    experienceName: 'Panama City Day Tour (Full Day 4x4 & Islands)',
    travelDate: '2026-12-08',
    departureDate: '2026-12-08',
    adults: 2,
    children: 2,
    childrenAges: '7, 9',
    pickupAddress: 'Hotel Central Panamá, Casco Antiguo',
    transportPreferences: 'Shared 4x4 SUV pickup at 5:00 AM',
    specialRequests: 'Bring snorkel gear in children sizes.',
    totalAmount: 465.45,
    amountPaid: 465.45,
    paymentStatus: 'Paid in Full',
    reservationStatus: 'Confirmed',
    operationalStatus: 'Assigned',
    coordinator: 'Billy (Transport & Boat Operations)',
    internalNotes: 'Full payment received. Billy assigned to coordinate 4x4 transfer.',
    paymentHistory: [
      { date: '2026-12-02', amount: 465.45, method: 'Bank Transfer (Global Bank)', reference: 'GB-8821' },
    ],
  },
  {
    id: 'RES-03',
    reference: 'GNY-771490',
    customerName: 'Liam O’Connor',
    customerEmail: 'liam.oconnor@example.com',
    customerPhone: '+353 87 555 0192',
    experienceType: 'Overnight Stay',
    experienceName: 'Perro Chico Island Overnight (Beach Cabaña)',
    travelDate: '2026-12-15',
    departureDate: '2026-12-17',
    adults: 2,
    children: 0,
    pickupAddress: 'Airbnb Apartahotel, El Cangrejo',
    transportPreferences: 'Shared 4x4 SUV',
    totalAmount: 320.00,
    amountPaid: 0.00,
    paymentStatus: 'Pending Deposit',
    reservationStatus: 'Tentative',
    operationalStatus: 'Pending Logistics',
    coordinator: 'Petra',
    internalNotes: 'Inquiry converted from WhatsApp chat. Awaiting deposit payment link confirmation.',
    paymentHistory: [],
  },
  {
    id: 'RES-04',
    reference: 'GNY-554201',
    customerName: 'Valeria Morales',
    customerEmail: 'valeria.morales@example.com',
    customerPhone: '+507 6111 8890',
    experienceType: 'Day Tour',
    experienceName: 'Cartí Port Day Tour (Maritime Excursion)',
    travelDate: '2026-12-03',
    departureDate: '2026-12-03',
    adults: 2,
    children: 0,
    pickupAddress: 'Direct meeting at Cartí Port (8:30 AM)',
    transportPreferences: 'No ground transport (Self-driving 4x4)',
    totalAmount: 138.00,
    amountPaid: 138.00,
    paymentStatus: 'Paid in Full',
    reservationStatus: 'Completed',
    operationalStatus: 'In Transit',
    coordinator: 'Billy',
    internalNotes: 'Guest arrived at port on time. Excursion completed successfully.',
    paymentHistory: [
      { date: '2026-11-28', amount: 138.00, method: 'Cash / Direct', reference: 'CASH-554' },
    ],
  },
  {
    id: 'RES-05',
    reference: 'GNY-119384',
    customerName: 'Thomas Becker',
    customerEmail: 'thomas.becker@example.com',
    customerPhone: '+49 151 5550291',
    experienceType: 'Sailing',
    experienceName: 'Monohull Sailing Charter Adventure (3 Nights)',
    travelDate: '2026-12-20',
    departureDate: '2026-12-23',
    adults: 4,
    children: 0,
    pickupAddress: 'Cartí Port Marina Dock',
    transportPreferences: 'Private Transfer + Sailing Skipper',
    specialRequests: 'Dietary: Gluten-free for one guest.',
    totalAmount: 2450.00,
    amountPaid: 1225.00,
    paymentStatus: '50% Deposit Paid',
    reservationStatus: 'Confirmed',
    operationalStatus: 'Ready',
    coordinator: 'Petra & Captain',
    internalNotes: 'Skipper assigned. Provisioning list submitted.',
    paymentHistory: [
      { date: '2026-11-30', amount: 1225.00, method: 'Wire Transfer (Yappy/Bank)', reference: 'YP-1193' },
    ],
  },
  {
    id: 'RES-06',
    reference: 'GNY-332910',
    customerName: 'Sarah Jenkins',
    customerEmail: 'sarah.j@example.com',
    customerPhone: '+1 212 555 0198',
    experienceType: 'Private Charter',
    experienceName: 'Private Catamaran Charter Experience (Cayos Holandeses)',
    travelDate: '2026-12-28',
    departureDate: '2027-01-02',
    adults: 6,
    children: 2,
    childrenAges: '11, 14',
    pickupAddress: 'Albrook Domestic Airport (Private Flight Transfer)',
    transportPreferences: 'Air Charter + Catamaran Tender',
    totalAmount: 6800.00,
    amountPaid: 3400.00,
    paymentStatus: '50% Deposit Paid',
    reservationStatus: 'Confirmed',
    operationalStatus: 'Pending Logistics',
    coordinator: 'Petra',
    internalNotes: 'Flight charter coordination pending with local pilot.',
    paymentHistory: [
      { date: '2026-12-01', amount: 3400.00, method: 'PagueloFacil', reference: 'PF-3329' },
    ],
  },
  {
    id: 'RES-07',
    reference: 'GNY-448192',
    customerName: 'Hiroshi Tanaka',
    customerEmail: 'hiroshi.tanaka@example.com',
    customerPhone: '+81 90 5555 1234',
    experienceType: 'Overnight Stay',
    experienceName: 'Chichime Grande Deluxe Beach Cabaña',
    travelDate: '2026-11-15',
    departureDate: '2026-11-17',
    adults: 2,
    children: 0,
    pickupAddress: 'Hotel Waldorf Astoria Panama',
    transportPreferences: 'Standard 4x4 SUV transfer',
    totalAmount: 518.00,
    amountPaid: 518.00,
    paymentStatus: 'Paid in Full',
    reservationStatus: 'Cancelled',
    operationalStatus: 'Ready',
    coordinator: 'Petra',
    internalNotes: 'Cancelled due to flight delay. Refund processed per policy.',
    paymentHistory: [
      { date: '2026-11-01', amount: 518.00, method: 'PagueloFacil', reference: 'PF-4481' },
    ],
  },
];

interface ReservationsManagementWorkspaceProps {
  lang?: 'en' | 'es';
}

export const ReservationsManagementWorkspace: React.FC<ReservationsManagementWorkspaceProps> = ({
  lang = 'en',
}) => {
  const [reservations, setReservations] = useState<ReservationItem[]>(INITIAL_RESERVATIONS);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [resStatusFilter, setResStatusFilter] = useState<string>('All');
  const [payStatusFilter, setPayStatusFilter] = useState<string>('All');
  const [selectedReservation, setSelectedReservation] = useState<ReservationItem | null>(null);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'details' | 'financial' | 'operational'>('details');

  // New Reservation Form State
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerEmail, setNewCustomerEmail] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [newExperienceType, setNewExperienceType] = useState<ReservationItem['experienceType']>('Overnight Stay');
  const [newExperienceName, setNewExperienceName] = useState('Franklin Island Overnight');
  const [newTravelDate, setNewTravelDate] = useState('2026-12-18');
  const [newDepartureDate, setNewDepartureDate] = useState('2026-12-20');
  const [newAdults, setNewAdults] = useState(2);
  const [newChildren, setNewChildren] = useState(0);
  const [newPickup, setNewPickup] = useState('Panama City Hotel');
  const [newAmount, setNewAmount] = useState(450.00);

  const isEs = lang === 'es';
  const tr = (en: string, es: string) => (isEs ? es : en);

  // Filter Logic
  const filteredReservations = reservations.filter((r) => {
    const matchesSearch =
      r.reference.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.experienceName.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = categoryFilter === 'All' || r.experienceType === categoryFilter;
    const matchesResStatus = resStatusFilter === 'All' || r.reservationStatus === resStatusFilter;
    const matchesPayStatus = payStatusFilter === 'All' || r.paymentStatus === payStatusFilter;
    return matchesSearch && matchesCategory && matchesResStatus && matchesPayStatus;
  });

  // KPI Calculations
  const totalCount = reservations.length;
  const confirmedCount = reservations.filter((r) => r.reservationStatus === 'Confirmed').length;
  const pendingCount = reservations.filter((r) => r.reservationStatus === 'Tentative').length;
  const cancelledCount = reservations.filter((r) => r.reservationStatus === 'Cancelled').length;

  const handleCreateReservation = (e: React.FormEvent) => {
    e.preventDefault();
    const newRef = `GNY-${Math.floor(100000 + Math.random() * 900000)}`;
    const newRes: ReservationItem = {
      id: `RES-${Date.now()}`,
      reference: newRef,
      customerName: newCustomerName || 'New Guest',
      customerEmail: newCustomerEmail || 'guest@example.com',
      customerPhone: newCustomerPhone || '+507 6000 0000',
      experienceType: newExperienceType,
      experienceName: newExperienceName,
      travelDate: newTravelDate,
      departureDate: newDepartureDate,
      adults: Number(newAdults),
      children: Number(newChildren),
      pickupAddress: newPickup,
      transportPreferences: 'Standard 4x4 SUV transfer',
      totalAmount: Number(newAmount),
      amountPaid: 0,
      paymentStatus: 'Pending Deposit',
      reservationStatus: 'Tentative',
      operationalStatus: 'Pending Logistics',
      coordinator: newExperienceType === 'Day Tour' ? 'Billy' : 'Petra',
      internalNotes: 'Created manually via Business Suite reservation workspace.',
      paymentHistory: [],
    };
    setReservations([newRes, ...reservations]);
    setIsNewModalOpen(false);
    // Reset form
    setNewCustomerName('');
    setNewCustomerEmail('');
    setNewCustomerPhone('');
  };

  const handleUpdateStatus = (id: string, newResStatus: ReservationItem['reservationStatus']) => {
    setReservations(
      reservations.map((r) => (r.id === id ? { ...r, reservationStatus: newResStatus } : r))
    );
    if (selectedReservation && selectedReservation.id === id) {
      setSelectedReservation({ ...selectedReservation, reservationStatus: newResStatus });
    }
  };

  const handleDeleteReservation = (id: string) => {
    setReservations(reservations.filter((r) => r.id !== id));
    if (selectedReservation && selectedReservation.id === id) {
      setSelectedReservation(null);
    }
  };

  const getReservationBadge = (status: ReservationItem['reservationStatus']) => {
    switch (status) {
      case 'Confirmed':
        return 'bg-emerald-50 text-emerald-700 border border-emerald-200/80';
      case 'Tentative':
        return 'bg-amber-50 text-amber-700 border border-amber-200/80';
      case 'Completed':
        return 'bg-sky-50 text-sky-700 border border-sky-200/80';
      case 'Cancelled':
        return 'bg-rose-50 text-rose-700 border border-rose-200/80';
    }
  };

  const getPaymentBadge = (status: ReservationItem['paymentStatus']) => {
    switch (status) {
      case 'Paid in Full':
        return 'bg-emerald-50 text-emerald-800 border border-emerald-200';
      case '50% Deposit Paid':
        return 'bg-cyan-50 text-cyan-800 border border-cyan-200';
      case 'Pending Deposit':
      case 'Pending Balance':
        return 'bg-amber-50 text-amber-800 border border-amber-200';
    }
  };

  const getOperationalBadge = (status: ReservationItem['operationalStatus']) => {
    switch (status) {
      case 'Ready':
        return 'bg-teal-50 text-teal-800 border border-teal-200';
      case 'Assigned':
        return 'bg-blue-50 text-blue-800 border border-blue-200';
      case 'In Transit':
        return 'bg-purple-50 text-purple-800 border border-purple-200';
      case 'Pending Logistics':
        return 'bg-slate-100 text-slate-700 border border-slate-200';
    }
  };

  return (
    <div className="space-y-8 pb-16 font-sans w-full max-w-none">
      {/* 1. HEADER BANNER */}
      <div className="bg-gradient-to-r from-[#0C3B43] via-[#0E4A54] to-[#006D77] text-white rounded-2xl p-6 sm:p-7 shadow-lg border border-[#1B5E6B]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono uppercase px-2.5 py-0.5 rounded bg-[#00C4D4]/25 text-[#00C4D4] font-semibold">
              {tr('Business Suite • Phase 2.1', 'Suite de Negocios • Fase 2.1')}
            </span>
            <span className="text-xs text-slate-300 font-medium">
              {tr('Reservation Management', 'Gestión de Reservas')}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-sans font-bold text-white tracking-tight">
            {tr('Reservation Management Workspace', 'Área de Trabajo de Gestión de Reservas')}
          </h1>
          <p className="text-sm text-slate-200 max-w-2xl font-sans">
            {tr(
              'Centralize bookings from WhatsApp, email, telephone, and online checkouts. Coordinate passengers, payment deposits, and ground/water logistics in real time.',
              'Centraliza reservas de WhatsApp, correo, teléfono y pasarelas online. Coordina pasajeros, depósitos y logística terrestre y marítima en tiempo real.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => setIsNewModalOpen(true)}
            className="inline-flex items-center gap-2 px-5 py-3 bg-[#FF6655] hover:bg-[#e05544] text-white font-semibold text-sm rounded-xl transition-all shadow-lg shadow-[#FF6655]/30 cursor-pointer active:scale-95"
          >
            <Plus className="w-4 h-4" />
            <span>{tr('New Reservation', 'Nueva Reserva')}</span>
          </button>
        </div>
      </div>

      {/* 2. SUMMARY KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200/85 relative overflow-hidden space-y-2">
          <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-[#009DAA] to-[#006D77]" />
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider font-sans">
              {tr('Total Reservations', 'Total de Reservas')}
            </span>
            <div className="w-8 h-8 rounded-xl bg-[#009DAA]/10 text-[#006D77] flex items-center justify-center font-bold">
              <CalendarDays className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl font-bold font-mono text-[#102B3D] tabular-nums">
            {totalCount}
          </div>
          <p className="text-xs text-slate-400 font-sans">
            {tr('Active archipelago bookings', 'Reservas activas en el archipiélago')}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200/85 relative overflow-hidden space-y-2">
          <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-emerald-500 to-teal-600" />
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider font-sans">
              {tr('Confirmed', 'Confirmadas')}
            </span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl font-bold font-mono text-emerald-800 tabular-nums">
            {confirmedCount}
          </div>
          <p className="text-xs text-slate-400 font-sans">
            {tr('Deposits secured & ready', 'Depósitos asegurados y listos')}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200/85 relative overflow-hidden space-y-2">
          <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-amber-500 to-orange-500" />
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider font-sans">
              {tr('Pending / Tentative', 'Pendientes / Tentativas')}
            </span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center font-bold">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl font-bold font-mono text-amber-800 tabular-nums">
            {pendingCount}
          </div>
          <p className="text-xs text-slate-400 font-sans">
            {tr('Awaiting deposit confirmation', 'Esperando confirmación de depósito')}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200/85 relative overflow-hidden space-y-2">
          <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-rose-500 to-red-600" />
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider font-sans">
              {tr('Cancelled', 'Canceladas')}
            </span>
            <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center font-bold">
              <AlertCircle className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl font-bold font-mono text-rose-800 tabular-nums">
            {cancelledCount}
          </div>
          <p className="text-xs text-slate-400 font-sans">
            {tr('Archived or refunded', 'Archivadas o reembolsadas')}
          </p>
        </div>
      </div>

      {/* 3. SEARCH & FILTERS BAR */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200/85 shadow-sm space-y-4 font-sans">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Search Input */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tr('Search by reference, guest name, experience...', 'Buscar por referencia, huésped, experiencia...')}
              className="w-full pl-10 pr-4 py-2 text-xs border border-slate-200 rounded-xl bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#009DAA] text-[#102B3D]"
            />
          </div>

          {/* Filter Dropdowns */}
          <div className="flex flex-wrap items-center gap-3">
            {/* Category Filter */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs">
              <span className="text-slate-400 font-medium">Type:</span>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label={tr('Filter by experience type', 'Filtrar por tipo de experiencia')}
                className="bg-transparent font-semibold text-[#102B3D] focus:outline-none cursor-pointer"
              >
                <option value="All">All Categories</option>
                <option value="Day Tour">Day Tour</option>
                <option value="Overnight Stay">Overnight Stay</option>
                <option value="Sailing">Sailing</option>
                <option value="Private Charter">Private Charter</option>
              </select>
            </div>

            {/* Reservation Status Filter */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs">
              <span className="text-slate-400 font-medium">Status:</span>
              <select
                value={resStatusFilter}
                onChange={(e) => setResStatusFilter(e.target.value)}
                aria-label={tr('Filter by reservation status', 'Filtrar por estado de reserva')}
                className="bg-transparent font-semibold text-[#102B3D] focus:outline-none cursor-pointer"
              >
                <option value="All">All Statuses</option>
                <option value="Confirmed">Confirmed</option>
                <option value="Tentative">Tentative</option>
                <option value="Completed">Completed</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>

            {/* Payment Status Filter */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs">
              <span className="text-slate-400 font-medium">Payment:</span>
              <select
                value={payStatusFilter}
                onChange={(e) => setPayStatusFilter(e.target.value)}
                aria-label={tr('Filter by payment status', 'Filtrar por estado de pago')}
                className="bg-transparent font-semibold text-[#102B3D] focus:outline-none cursor-pointer"
              >
                <option value="All">All Payments</option>
                <option value="Paid in Full">Paid in Full</option>
                <option value="50% Deposit Paid">50% Deposit Paid</option>
                <option value="Pending Deposit">Pending Deposit</option>
              </select>
            </div>

            {/* Clear Filters */}
            {(searchQuery || categoryFilter !== 'All' || resStatusFilter !== 'All' || payStatusFilter !== 'All') && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  setCategoryFilter('All');
                  setResStatusFilter('All');
                  setPayStatusFilter('All');
                }}
                className="text-xs text-[#FF6655] font-semibold hover:underline px-2 py-1"
              >
                {tr('Reset Filters', 'Limpiar Filtros')}
              </button>
            )}
          </div>
        </div>

        {/* Results Count */}
        <div className="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100 font-sans">
          <span>
            {tr(`Showing ${filteredReservations.length} of ${reservations.length} reservations`, `Mostrando ${filteredReservations.length} de ${reservations.length} reservas`)}
          </span>
          <span className="font-mono text-[11px] text-[#009DAA]">
            {tr('Live State Sync • Isolated Mock Demonstration', 'Sincronización Activa • Demostración Aislada')}
          </span>
        </div>
      </div>

      {/* 4. COMPREHENSIVE RESERVATIONS TABLE */}
      <div className="bg-white rounded-2xl border border-slate-200/85 shadow-sm overflow-hidden font-sans">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-mono text-[10px] uppercase tracking-wider">
                <th className="py-3.5 px-4 font-semibold">{tr('Booking Ref', 'Ref')}</th>
                <th className="py-3.5 px-4 font-semibold">{tr('Customer Name', 'Huésped')}</th>
                <th className="py-3.5 px-4 font-semibold">{tr('Experience / Package', 'Experiencia / Paquete')}</th>
                <th className="py-3.5 px-4 font-semibold">{tr('Travel Dates', 'Fechas')}</th>
                <th className="py-3.5 px-4 font-semibold text-center">{tr('Pax', 'Pax')}</th>
                <th className="py-3.5 px-4 font-semibold text-right">{tr('Total', 'Total')}</th>
                <th className="py-3.5 px-4 font-semibold text-right">{tr('Paid / Balance', 'Pagado / Saldo')}</th>
                <th className="py-3.5 px-4 font-semibold text-center">{tr('Payment', 'Pago')}</th>
                <th className="py-3.5 px-4 font-semibold text-center">{tr('Reservation', 'Reserva')}</th>
                <th className="py-3.5 px-4 font-semibold text-center">{tr('Operations', 'Operación')}</th>
                <th className="py-3.5 px-4 font-semibold text-right">{tr('Actions', 'Acciones')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredReservations.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400 text-sm">
                    {tr('No reservations match your search or filter criteria.', 'No hay reservas que coincidan con tu búsqueda o filtros.')}
                  </td>
                </tr>
              ) : (
                filteredReservations.map((res) => {
                  const balance = res.totalAmount - res.amountPaid;
                  return (
                    <tr key={res.id} className="hover:bg-slate-50/80 transition-colors group">
                      {/* Reference */}
                      <td className="py-3.5 px-4 font-mono font-bold text-[#006D77] whitespace-nowrap">
                        {res.reference}
                      </td>

                      {/* Customer */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#102B3D]">{res.customerName}</div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[150px]">{res.customerPhone}</div>
                      </td>

                      {/* Experience */}
                      <td className="py-3.5 px-4 text-slate-700 font-medium max-w-[220px]">
                        <div className="truncate">{res.experienceName}</div>
                        <span className="text-[10px] font-mono text-[#009DAA]">{res.experienceType}</span>
                      </td>

                      {/* Dates */}
                      <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        <div>{res.travelDate}</div>
                        {res.travelDate !== res.departureDate && (
                          <div className="text-[10px] text-slate-400">to {res.departureDate}</div>
                        )}
                      </td>

                      {/* Pax */}
                      <td className="py-3.5 px-4 text-center font-mono font-semibold text-slate-700 whitespace-nowrap">
                        {res.adults + res.children}
                        {res.children > 0 && (
                          <span className="text-[10px] text-slate-400 block">({res.adults}A, {res.children}C)</span>
                        )}
                      </td>

                      {/* Total */}
                      <td className="py-3.5 px-4 font-mono font-bold text-right text-[#102B3D] whitespace-nowrap">
                        ${res.totalAmount.toFixed(2)}
                      </td>

                      {/* Paid / Balance */}
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-emerald-700">${res.amountPaid.toFixed(2)}</div>
                        <div className={`font-mono text-[10px] ${balance > 0 ? 'text-amber-600 font-semibold' : 'text-slate-400'}`}>
                          Bal: ${balance.toFixed(2)}
                        </div>
                      </td>

                      {/* Payment Status */}
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${getPaymentBadge(res.paymentStatus)}`}>
                          {res.paymentStatus}
                        </span>
                      </td>

                      {/* Reservation Status */}
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${getReservationBadge(res.reservationStatus)}`}>
                          {res.reservationStatus}
                        </span>
                      </td>

                      {/* Operational Status */}
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${getOperationalBadge(res.operationalStatus)}`}>
                          {res.operationalStatus}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setSelectedReservation(res)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-[#009DAA] hover:text-white text-slate-600 transition-colors cursor-pointer"
                            title="View Reservation Details"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDeleteReservation(res.id)}
                            className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-600 transition-colors cursor-pointer"
                            title="Delete Reservation"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. DETAILED RESERVATION MODAL / DRAWER */}
      {selectedReservation && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 flex flex-col font-sans">
            {/* Drawer Header */}
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-[#0C3B43] to-[#006D77] text-white rounded-t-2xl">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono px-2 py-0.5 rounded bg-white/20 text-[#00C4D4] font-bold">
                    {selectedReservation.reference}
                  </span>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded ${getReservationBadge(selectedReservation.reservationStatus)}`}>
                    {selectedReservation.reservationStatus}
                  </span>
                </div>
                <h2 className="text-xl font-sans font-bold text-white mt-1">
                  {selectedReservation.customerName}
                </h2>
              </div>

              <button
                onClick={() => setSelectedReservation(null)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/25 text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Navigation Tabs */}
            <div className="flex items-center gap-2 px-6 pt-4 border-b border-slate-100 bg-slate-50/50">
              <button
                onClick={() => setActiveTab('details')}
                className={`px-4 py-2 text-xs font-semibold rounded-t-xl transition-colors cursor-pointer ${
                  activeTab === 'details'
                    ? 'bg-white text-[#102B3D] border-t-2 border-[#009DAA] shadow-xs'
                    : 'text-slate-500 hover:text-[#102B3D]'
                }`}
              >
                {tr('Guest & Travel Details', 'Detalles de Viaje')}
              </button>
              <button
                onClick={() => setActiveTab('financial')}
                className={`px-4 py-2 text-xs font-semibold rounded-t-xl transition-colors cursor-pointer ${
                  activeTab === 'financial'
                    ? 'bg-white text-[#102B3D] border-t-2 border-[#009DAA] shadow-xs'
                    : 'text-slate-500 hover:text-[#102B3D]'
                }`}
              >
                {tr('Financial & Payments', 'Financiación y Pagos')}
              </button>
              <button
                onClick={() => setActiveTab('operational')}
                className={`px-4 py-2 text-xs font-semibold rounded-t-xl transition-colors cursor-pointer ${
                  activeTab === 'operational'
                    ? 'bg-white text-[#102B3D] border-t-2 border-[#009DAA] shadow-xs'
                    : 'text-slate-500 hover:text-[#102B3D]'
                }`}
              >
                {tr('Operations & Logistics', 'Operaciones y Logística')}
              </button>
            </div>

            {/* Drawer Body Content */}
            <div className="p-6 space-y-6 flex-1 overflow-y-auto">
              {activeTab === 'details' && (
                <div className="space-y-6">
                  {/* Customer Information */}
                  <div className="space-y-3 bg-slate-50/70 p-4 rounded-xl border border-slate-200/80">
                    <h3 className="text-xs font-mono font-semibold uppercase text-[#006D77] tracking-wider">
                      {tr('Customer Information', 'Información del Cliente')}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <span className="text-slate-400 block">Full Name</span>
                        <span className="font-semibold text-[#102B3D] text-sm">{selectedReservation.customerName}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">WhatsApp / Phone</span>
                        <span className="font-semibold text-[#102B3D] flex items-center gap-1.5">
                          <Phone className="w-3.5 h-3.5 text-emerald-600" />
                          {selectedReservation.customerPhone}
                        </span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-400 block">Email Address</span>
                        <span className="font-semibold text-[#102B3D] flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5 text-[#009DAA]" />
                          {selectedReservation.customerEmail}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Travel Information */}
                  <div className="space-y-3 bg-slate-50/70 p-4 rounded-xl border border-slate-200/80">
                    <h3 className="text-xs font-mono font-semibold uppercase text-[#006D77] tracking-wider">
                      {tr('Travel Information', 'Información de Viaje')}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="sm:col-span-2">
                        <span className="text-slate-400 block">Experience / Package</span>
                        <span className="font-bold text-[#102B3D] text-sm">{selectedReservation.experienceName}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Travel Dates</span>
                        <span className="font-semibold text-[#102B3D]">{selectedReservation.travelDate} to {selectedReservation.departureDate}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Passenger Breakdown</span>
                        <span className="font-semibold text-[#102B3D]">
                          {selectedReservation.adults} Adults{selectedReservation.children > 0 ? `, ${selectedReservation.children} Children` : ''}
                        </span>
                        {selectedReservation.childrenAges && (
                          <span className="text-[11px] text-slate-500 block">Ages: {selectedReservation.childrenAges}</span>
                        )}
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-400 block">Pickup Address</span>
                        <span className="font-semibold text-[#102B3D] flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#FF6655]" />
                          {selectedReservation.pickupAddress}
                        </span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-400 block">Transport Preferences</span>
                        <span className="font-semibold text-[#102B3D]">{selectedReservation.transportPreferences}</span>
                      </div>
                      {selectedReservation.specialRequests && (
                        <div className="sm:col-span-2 bg-amber-50/80 p-3 rounded-lg border border-amber-200">
                          <span className="text-amber-800 font-semibold block mb-0.5">Special Requests</span>
                          <span className="text-slate-700 italic">{selectedReservation.specialRequests}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'financial' && (
                <div className="space-y-6">
                  {/* Financial Summary */}
                  <div className="grid grid-cols-3 gap-4">
                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-center">
                      <span className="text-[11px] font-mono text-slate-400 uppercase">Total Amount</span>
                      <div className="text-xl font-bold font-mono text-[#102B3D] mt-1">${selectedReservation.totalAmount.toFixed(2)}</div>
                    </div>
                    <div className="bg-emerald-50 p-4 rounded-xl border border-emerald-200 text-center">
                      <span className="text-[11px] font-mono text-emerald-700 uppercase">Amount Paid</span>
                      <div className="text-xl font-bold font-mono text-emerald-800 mt-1">${selectedReservation.amountPaid.toFixed(2)}</div>
                    </div>
                    <div className="bg-amber-50 p-4 rounded-xl border border-amber-200 text-center">
                      <span className="text-[11px] font-mono text-amber-700 uppercase">Balance Due</span>
                      <div className="text-xl font-bold font-mono text-amber-900 mt-1">${(selectedReservation.totalAmount - selectedReservation.amountPaid).toFixed(2)}</div>
                    </div>
                  </div>

                  {/* Payment Status & Deposit */}
                  <div className="space-y-3 bg-slate-50/70 p-4 rounded-xl border border-slate-200/80 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-600">Payment Status:</span>
                      <span className={`px-2.5 py-1 rounded-full font-semibold ${getPaymentBadge(selectedReservation.paymentStatus)}`}>
                        {selectedReservation.paymentStatus}
                      </span>
                    </div>
                  </div>

                  {/* Payment History Preview */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-mono font-semibold uppercase text-[#006D77] tracking-wider">
                      {tr('Verified Payment Transactions', 'Transacciones Verificadas')}
                    </h3>
                    {selectedReservation.paymentHistory.length === 0 ? (
                      <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                        {tr('No payment transactions recorded yet.', 'No hay transacciones de pago registradas todavía.')}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {selectedReservation.paymentHistory.map((tx, idx) => (
                          <div key={idx} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                            <div className="space-y-0.5">
                              <div className="font-semibold text-[#102B3D]">{tx.method}</div>
                              <div className="text-[10px] font-mono text-slate-400">Ref: {tx.reference} • {tx.date}</div>
                            </div>
                            <div className="font-mono font-bold text-emerald-700">${tx.amount.toFixed(2)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'operational' && (
                <div className="space-y-6">
                  {/* Operational Status Box */}
                  <div className="space-y-3 bg-slate-50/70 p-4 rounded-xl border border-slate-200/80 text-xs">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <span className="text-slate-400 block">Reservation Status</span>
                        <span className={`inline-block mt-1 px-2.5 py-0.5 rounded-full font-semibold ${getReservationBadge(selectedReservation.reservationStatus)}`}>
                          {selectedReservation.reservationStatus}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Operational Status</span>
                        <span className={`inline-block mt-1 px-2.5 py-0.5 rounded-full font-semibold ${getOperationalBadge(selectedReservation.operationalStatus)}`}>
                          {selectedReservation.operationalStatus}
                        </span>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-slate-200/60">
                      <span className="text-slate-400 block">Assigned Coordinator</span>
                      <span className="font-semibold text-[#102B3D]">{selectedReservation.coordinator}</span>
                    </div>
                  </div>

                  {/* Day Tour Note */}
                  {selectedReservation.experienceType === 'Day Tour' && (
                    <div className="bg-sky-50 border border-sky-200 p-4 rounded-xl text-xs text-sky-900 space-y-1">
                      <div className="font-bold flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-sky-600" />
                        <span>Day Tour Operational Note</span>
                      </div>
                      <p className="leading-relaxed">
                        For Day Tours, Billy manages the entire transportation operation, including 4x4 SUV transfers and boat navigation. No separate boat assignment is required for this reservation.
                      </p>
                    </div>
                  )}

                  {/* Internal Notes */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-mono font-semibold uppercase text-[#006D77] tracking-wider">
                      {tr('Internal Operational Notes', 'Notas Operativas Internas')}
                    </h3>
                    <div className="p-4 rounded-xl bg-amber-50/60 border border-amber-200 text-xs text-slate-700 leading-relaxed font-sans">
                      {selectedReservation.internalNotes || tr('No internal notes recorded.', 'Sin notas internas registradas.')}
                    </div>
                  </div>

                  {/* Status Actions */}
                  <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500">Quick Status Update:</span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleUpdateStatus(selectedReservation.id, 'Confirmed')}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        onClick={() => handleUpdateStatus(selectedReservation.id, 'Completed')}
                        className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                      >
                        Complete
                      </button>
                      <button
                        onClick={() => handleUpdateStatus(selectedReservation.id, 'Cancelled')}
                        className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Drawer Footer */}
            <div className="p-6 border-t border-slate-100 bg-slate-50 flex items-center justify-between rounded-b-2xl">
              <span className="text-xs font-mono text-slate-400">
                Supabase ID: {selectedReservation.id} • Relational Schema Protected
              </span>
              <button
                onClick={() => setSelectedReservation(null)}
                className="px-5 py-2.5 bg-[#009DAA] hover:bg-[#008693] text-white font-semibold text-xs rounded-xl transition-colors cursor-pointer"
              >
                {tr('Close Details', 'Cerrar Detalles')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. NEW RESERVATION FORM MODAL */}
      {isNewModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-5 font-sans">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 text-[#102B3D] font-bold text-lg">
                <Plus className="w-5 h-5 text-[#FF6655]" />
                <span>{tr('Manual Reservation Entry', 'Entrada Manual de Reserva')}</span>
              </div>
              <button
                onClick={() => setIsNewModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateReservation} className="space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-700 block">Customer Full Name *</label>
                <input
                  type="text"
                  required
                  value={newCustomerName}
                  onChange={(e) => setNewCustomerName(e.target.value)}
                  placeholder="e.g. David Miller"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Email Address</label>
                  <input
                    type="email"
                    value={newCustomerEmail}
                    onChange={(e) => setNewCustomerEmail(e.target.value)}
                    placeholder="guest@example.com"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">WhatsApp / Phone *</label>
                  <input
                    type="text"
                    required
                    value={newCustomerPhone}
                    onChange={(e) => setNewCustomerPhone(e.target.value)}
                    placeholder="+507 6000 0000"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Experience Category</label>
                  <select
                    value={newExperienceType}
                    onChange={(e) => setNewExperienceType(e.target.value as any)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none bg-white font-medium"
                  >
                    <option value="Day Tour">Day Tour</option>
                    <option value="Overnight Stay">Overnight Stay</option>
                    <option value="Sailing">Sailing</option>
                    <option value="Private Charter">Private Charter</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Total Amount (USD)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={newAmount}
                    onChange={(e) => setNewAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 block">Specific Experience / Package</label>
                <input
                  type="text"
                  value={newExperienceName}
                  onChange={(e) => setNewExperienceName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Travel / Arrival Date</label>
                  <input
                    type="date"
                    required
                    value={newTravelDate}
                    onChange={(e) => setNewTravelDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Departure Date</label>
                  <input
                    type="date"
                    required
                    value={newDepartureDate}
                    onChange={(e) => setNewDepartureDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Adult Passengers</label>
                  <input
                    type="number"
                    min="1"
                    value={newAdults}
                    onChange={(e) => setNewAdults(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Children Passengers</label>
                  <input
                    type="number"
                    min="0"
                    value={newChildren}
                    onChange={(e) => setNewChildren(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 block">Pickup Hotel / Address</label>
                <input
                  type="text"
                  value={newPickup}
                  onChange={(e) => setNewPickup(e.target.value)}
                  placeholder="Panama City Hotel or Airbnb"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-[#009DAA] focus:outline-none"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsNewModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl transition-colors cursor-pointer"
                >
                  {tr('Cancel', 'Cancelar')}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-[#FF6655] hover:bg-[#e05544] text-white font-semibold rounded-xl transition-colors shadow-sm cursor-pointer"
                >
                  {tr('Save Reservation', 'Guardar Reserva')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
