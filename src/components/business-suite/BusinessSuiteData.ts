export interface KpiMetric {
  title: string;
  value: string;
  change: string;
  isPositive: boolean;
  period: string;
  iconName: string;
}

export interface UpcomingTrip {
  id: string;
  date: string;
  experience: string;
  island: string;
  passengers: number;
  customerName: string;
  status: 'Confirmed' | 'Pending Balance' | 'Awaiting Arrival';
  statusColor: 'emerald' | 'amber' | 'blue';
}

export interface RecentReservation {
  reference: string;
  customerName: string;
  experience: string;
  travelDate: string;
  passengers: number;
  amount: number;
  status: 'Confirmed' | 'Deposit Received' | 'Pending Payment' | 'Completed';
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  time: string;
  type: 'reservation' | 'quotation' | 'trip' | 'payment' | 'supplier';
  read: boolean;
}

export const SYNTHETIC_KPI_DATA: Record<string, KpiMetric[]> = {
  'this-month': [
    { title: 'Total Revenue', value: '$12,450.00', change: '+8.4%', isPositive: true, period: 'vs last month', iconName: 'DollarSign' },
    { title: 'Total Expenses', value: '$8,350.00', change: '+3.2%', isPositive: false, period: 'vs last month', iconName: 'CreditCard' },
    { title: 'Estimated Gross Profit', value: '$4,100.00', change: '+12.5%', isPositive: true, period: 'vs last month', iconName: 'TrendingUp' },
    { title: 'Total Reservations', value: '42', change: '+6.0%', isPositive: true, period: 'vs last month', iconName: 'Calendar' },
  ],
  'this-week': [
    { title: 'Total Revenue', value: '$3,420.00', change: '+5.1%', isPositive: true, period: 'vs last week', iconName: 'DollarSign' },
    { title: 'Total Expenses', value: '$2,150.00', change: '-1.0%', isPositive: true, period: 'vs last week', iconName: 'CreditCard' },
    { title: 'Estimated Gross Profit', value: '$1,270.00', change: '+9.4%', isPositive: true, period: 'vs last week', iconName: 'TrendingUp' },
    { title: 'Total Reservations', value: '12', change: '+10.0%', isPositive: true, period: 'vs last week', iconName: 'Calendar' },
  ],
  'last-month': [
    { title: 'Total Revenue', value: '$11,800.00', change: '+7.0%', isPositive: true, period: 'vs prior month', iconName: 'DollarSign' },
    { title: 'Total Expenses', value: '$8,100.00', change: '+2.5%', isPositive: false, period: 'vs prior month', iconName: 'CreditCard' },
    { title: 'Estimated Gross Profit', value: '$3,700.00', change: '+11.0%', isPositive: true, period: 'vs prior month', iconName: 'TrendingUp' },
    { title: 'Total Reservations', value: '38', change: '+4.5%', isPositive: true, period: 'vs prior month', iconName: 'Calendar' },
  ],
  'this-year': [
    { title: 'Total Revenue', value: '$148,900.00', change: '+18.4%', isPositive: true, period: 'vs last year', iconName: 'DollarSign' },
    { title: 'Total Expenses', value: '$98,200.00', change: '+7.1%', isPositive: false, period: 'vs last year', iconName: 'CreditCard' },
    { title: 'Estimated Gross Profit', value: '$50,700.00', change: '+24.2%', isPositive: true, period: 'vs last year', iconName: 'TrendingUp' },
    { title: 'Total Reservations', value: '480', change: '+15.5%', isPositive: true, period: 'vs last year', iconName: 'Calendar' },
  ],
};

export const SYNTHETIC_CHART_DATA = {
  'this-month': [
    { label: 'Week 1', revenue: 3200, expenses: 2100, profit: 1100 },
    { label: 'Week 2', revenue: 3100, expenses: 2100, profit: 1000 },
    { label: 'Week 3', revenue: 3050, expenses: 2050, profit: 1000 },
    { label: 'Week 4', revenue: 3100, expenses: 2100, profit: 1000 },
  ],
  'this-week': [
    { label: 'Mon', revenue: 500, expenses: 320, profit: 180 },
    { label: 'Tue', revenue: 600, expenses: 380, profit: 220 },
    { label: 'Wed', revenue: 450, expenses: 290, profit: 160 },
    { label: 'Thu', revenue: 650, expenses: 400, profit: 250 },
    { label: 'Fri', revenue: 750, expenses: 450, profit: 300 },
    { label: 'Sat', revenue: 470, expenses: 310, profit: 160 },
  ],
  'last-month': [
    { label: 'Week 1', revenue: 2950, expenses: 2000, profit: 950 },
    { label: 'Week 2', revenue: 3000, expenses: 2050, profit: 950 },
    { label: 'Week 3', revenue: 2900, expenses: 1980, profit: 920 },
    { label: 'Week 4', revenue: 2950, expenses: 2070, profit: 880 },
  ],
  'this-year': [
    { label: 'Jan', revenue: 11200, expenses: 7400, profit: 3800 },
    { label: 'Feb', revenue: 12100, expenses: 7900, profit: 4200 },
    { label: 'Mar', revenue: 13500, expenses: 8800, profit: 4700 },
    { label: 'Apr', revenue: 11800, expenses: 7700, profit: 4100 },
    { label: 'May', revenue: 12400, expenses: 8200, profit: 4200 },
    { label: 'Jun', revenue: 14200, expenses: 9300, profit: 4900 },
    { label: 'Jul', revenue: 15600, expenses: 10200, profit: 5400 },
    { label: 'Aug', revenue: 14900, expenses: 9800, profit: 5100 },
    { label: 'Sep', revenue: 11500, expenses: 7600, profit: 3900 },
    { label: 'Oct', revenue: 12800, expenses: 8400, profit: 4400 },
    { label: 'Nov', revenue: 13200, expenses: 8600, profit: 4600 },
    { label: 'Dec', revenue: 11800, expenses: 7300, profit: 4500 },
  ],
};

export const SYNTHETIC_UPCOMING_TRIPS: UpcomingTrip[] = [
  {
    id: 'TRIP-901',
    date: 'Dec 03, 2026',
    experience: 'Franklin Island Overnight (Overwater Cabin)',
    island: 'Franklin Island',
    passengers: 2,
    customerName: 'Marcus Vance',
    status: 'Confirmed',
    statusColor: 'emerald',
  },
  {
    id: 'TRIP-902',
    date: 'Dec 04, 2026',
    experience: 'Day Tour from Panama City (Full Day 4x4)',
    island: 'Cartí & Natural Pool',
    passengers: 4,
    customerName: 'Elena Rostova',
    status: 'Confirmed',
    statusColor: 'emerald',
  },
  {
    id: 'TRIP-903',
    date: 'Dec 05, 2026',
    experience: 'Chichime Grande Deluxe Beach Cabaña',
    island: 'Chichime Grande',
    passengers: 2,
    customerName: 'Sophie Laurent',
    status: 'Pending Balance',
    statusColor: 'amber',
  },
  {
    id: 'TRIP-904',
    date: 'Dec 06, 2026',
    experience: 'Guasirdub Overwater Private Retreat',
    island: 'Guasirdub',
    passengers: 2,
    customerName: 'David Chen',
    status: 'Awaiting Arrival',
    statusColor: 'blue',
  },
];

export const SYNTHETIC_RECENT_RESERVATIONS: RecentReservation[] = [
  {
    reference: 'GNY-784201',
    customerName: 'Alexander Wright',
    experience: 'Franklin Island 2-Night Stay',
    travelDate: 'Dec 10, 2026',
    passengers: 2,
    amount: 426.00,
    status: 'Deposit Received',
  },
  {
    reference: 'GNY-882104',
    customerName: 'Camila Gomez',
    experience: 'Panama City Day Tour ($145/pax + tax)',
    travelDate: 'Dec 08, 2026',
    passengers: 3,
    amount: 465.45,
    status: 'Confirmed',
  },
  {
    reference: 'GNY-771490',
    customerName: 'Liam O’Connor',
    experience: 'Perro Chico Island Overnight',
    travelDate: 'Dec 12, 2026',
    passengers: 2,
    amount: 320.00,
    status: 'Pending Payment',
  },
  {
    reference: 'GNY-554201',
    customerName: 'Valeria Morales',
    experience: 'Cartí Port Day Tour ($69/pax)',
    travelDate: 'Dec 03, 2026',
    passengers: 2,
    amount: 138.00,
    status: 'Completed',
  },
  {
    reference: 'GNY-119384',
    customerName: 'Thomas Becker',
    experience: 'Yansailadub Traditional Cabin',
    travelDate: 'Dec 15, 2026',
    passengers: 4,
    amount: 580.00,
    status: 'Confirmed',
  },
];

export const SYNTHETIC_NOTIFICATIONS: NotificationItem[] = [
  {
    id: 'NOTIF-1',
    title: 'New Reservation GNY-882104',
    message: 'Camila Gomez booked Panama City Day Tour for 3 pax ($465.45).',
    time: '12 mins ago',
    type: 'reservation',
    read: false,
  },
  {
    id: 'NOTIF-2',
    title: 'New Quotation Request',
    message: 'Inquiry received from Julian Thorne for Chichime Grande (4 nights).',
    time: '45 mins ago',
    type: 'quotation',
    read: false,
  },
  {
    id: 'NOTIF-3',
    title: 'Upcoming VIP Trip',
    message: 'Marcus Vance arriving at Franklin Island tomorrow morning.',
    time: '2 hours ago',
    type: 'trip',
    read: true,
  },
  {
    id: 'NOTIF-4',
    title: '50% Deposit Received',
    message: 'Simulated payment gateway verified $213.00 deposit for booking GNY-784201.',
    time: '5 hours ago',
    type: 'payment',
    read: true,
  },
  {
    id: 'NOTIF-5',
    title: 'Supplier Transport Confirmed',
    message: 'Driver Carlos assigned to 4x4 SUV pickup for Dec 04.',
    time: '1 day ago',
    type: 'supplier',
    read: true,
  },
];
