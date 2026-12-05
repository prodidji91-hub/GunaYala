import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DEFAULT_BOOKING_RULES_CONFIG,
  BookingRulesConfiguration,
  evaluateDateSelectability,
  evaluatePartySize,
  isBookingRulesApplicable,
  resolveEffectiveBookingRules,
  getPanamaMinSelectableDateISO,
} from '../src/utils/bookingRules';
import {
  isPersistentBookingRulesEnabled,
  validateAuthoritativeBookingRulesConfig,
  loadAuthoritativeBookingRulesConfig,
  validateNewBookingAgainstRules,
} from '../src/services/bookingRulesService';
import { sanitizeBookingRulesForPublicResponse } from '../netlify/functions/booking-rules';
import { executeAdminBookingRulesRequest } from '../netlify/functions/admin-booking-rules';
import { executeBookingRequest } from '../netlify/functions/booking-request';
import { handler as paymentCheckoutHandler } from '../netlify/functions/payment-checkout';

describe('Phase 3.2C.2 — Persistent Booking Rules Foundation & Server Validation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Feature flags default to false and preserve static default behavior', () => {
    expect(isPersistentBookingRulesEnabled({})).toBe(false);
    expect(isPersistentBookingRulesEnabled({ ENABLE_PERSISTENT_BOOKING_RULES: 'false' })).toBe(false);
    expect(isPersistentBookingRulesEnabled({ ENABLE_PERSISTENT_BOOKING_RULES: 'true' })).toBe(true);
    expect(isPersistentBookingRulesEnabled({ VITE_ENABLE_PERSISTENT_BOOKING_RULES: 'true' })).toBe(true);

    const config = DEFAULT_BOOKING_RULES_CONFIG;
    expect(config.timezone).toBe('America/Panama');
    expect(config.dayTour.allowSameDayBooking).toBe(false);
    expect(config.overnight.allowSameDayBooking).toBe(true);
  });

  it('2. Excluded packages (sailing & private charters) are never restricted', () => {
    expect(isBookingRulesApplicable('private-charter', 'private-charter')).toBe(false);
    expect(isBookingRulesApplicable('day-trip', 'sailing-adventure')).toBe(false);
    expect(isBookingRulesApplicable('overnight', 'luxury-catamaran-charter')).toBe(false);
    expect(isBookingRulesApplicable('overnight', 'chichime-grande')).toBe(true);

    const mockNow = new Date('2026-12-02T12:00:00-05:00'); // Tuesday
    const evalResult = evaluateDateSelectability(
      '2026-12-02', // Today in Panama
      'day-tour',
      DEFAULT_BOOKING_RULES_CONFIG,
      mockNow,
      'sailing-adventure'
    );
    expect(evalResult.isSelectable).toBe(true);
  });

  it('3. Single blocked date and inclusive date range selection evaluation', () => {
    const mockNow = new Date('2026-12-02T10:00:00-05:00');
    const customConfig: BookingRulesConfiguration = {
      ...DEFAULT_BOOKING_RULES_CONFIG,
      blackoutPeriods: [
        {
          id: 'blk-1',
          scope: 'day-tour',
          startDate: '2026-12-10',
          endDate: '2026-12-10',
          isActive: true,
          reason: { en: 'Port Maintenance Day', es: 'Día de mantenimiento portuario' },
        },
        {
          id: 'blk-2',
          scope: 'all',
          startDate: '2026-12-24',
          endDate: '2026-12-26',
          isActive: true,
          reason: { en: 'Christmas Holidays', es: 'Fiestas navideñas' },
        },
      ],
    };

    // Single blocked date
    const res1 = evaluateDateSelectability('2026-12-10', 'day-tour', customConfig, mockNow);
    expect(res1.isSelectable).toBe(false);
    expect(res1.reasonCode).toBe('blocked_date');
    expect(res1.reasonText?.en).toContain('Port Maintenance Day');

    // Range start, middle, end
    expect(evaluateDateSelectability('2026-12-24', 'overnight', customConfig, mockNow).isSelectable).toBe(false);
    expect(evaluateDateSelectability('2026-12-25', 'overnight', customConfig, mockNow).isSelectable).toBe(false);
    expect(evaluateDateSelectability('2026-12-26', 'overnight', customConfig, mockNow).isSelectable).toBe(false);
    expect(evaluateDateSelectability('2026-12-27', 'overnight', customConfig, mockNow).isSelectable).toBe(true);
  });

  it('4. Category-specific and package-specific restrictions with deterministic precedence', () => {
    const mockNow = new Date('2026-12-02T10:00:00-05:00');
    const customConfig: BookingRulesConfiguration = {
      ...DEFAULT_BOOKING_RULES_CONFIG,
      dayTour: {
        ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
        maxPassengersPerBooking: 8,
        maxPassengersEnabled: true,
      },
      packageOverrides: {
        'day-tour-panama-city': {
          packageId: 'day-tour-panama-city',
          category: 'day-tour',
          isActive: true,
          maxPassengersEnabled: true,
          maxPassengersPerBooking: 4, // Strictest restriction wins
          allowSameDayBooking: false,
          cutoffEnabled: false,
          minAdvanceNoticeEnabled: false,
          blockedDaysOfWeek: [],
        },
      },
    };

    const partyEval = evaluatePartySize(5, 0, 'day-tour', customConfig, '2026-12-03', 'day-tour-panama-city');
    expect(partyEval.valid).toBe(false);
    expect(partyEval.appliedMaxPassengers).toBe(4);
    expect(partyEval.message?.en).toContain('4 guests');
  });

  it('5. Next-day cutoff time boundaries (16:59 vs 17:00 Panama time)', () => {
    const configWithCutoff: BookingRulesConfiguration = {
      ...DEFAULT_BOOKING_RULES_CONFIG,
      dayTour: {
        ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
        cutoffEnabled: true,
        dailyCutoffTimePanama: '17:00',
        allowSameDayBooking: false,
      },
    };

    // Before cutoff: 16:59 on Tuesday Dec 2 for tomorrow Dec 3 -> allowed
    const beforeCutoff = new Date('2026-12-02T16:59:00-05:00');
    const evalBefore = evaluateDateSelectability('2026-12-03', 'day-tour', configWithCutoff, beforeCutoff);
    expect(evalBefore.isSelectable).toBe(true);

    // At/after cutoff: 17:00 on Tuesday Dec 2 for tomorrow Dec 3 -> blocked
    const atCutoff = new Date('2026-12-02T17:00:00-05:00');
    const evalAt = evaluateDateSelectability('2026-12-03', 'day-tour', configWithCutoff, atCutoff);
    expect(evalAt.isSelectable).toBe(false);
    expect(evalAt.reasonCode).toBe('cutoff_passed');
    expect(evalAt.reasonText?.en).toContain('17:00');
  });

  it('6. Minimum overnight advance notice & calendar-day calculations', () => {
    const mockNow = new Date('2026-12-02T10:00:00-05:00'); // Tuesday Dec 2
    const configWithNotice: BookingRulesConfiguration = {
      ...DEFAULT_BOOKING_RULES_CONFIG,
      overnight: {
        ...DEFAULT_BOOKING_RULES_CONFIG.overnight,
        minAdvanceNoticeEnabled: true,
        minAdvanceNoticeDays: 2, // Requires 2 full calendar days notice
      },
    };

    // Today (Dec 2) -> blocked
    expect(evaluateDateSelectability('2026-12-02', 'overnight', configWithNotice, mockNow).isSelectable).toBe(false);
    // Tomorrow (Dec 3, 1 day ahead) -> blocked
    expect(evaluateDateSelectability('2026-12-03', 'overnight', configWithNotice, mockNow).isSelectable).toBe(false);
    // Day after tomorrow (Dec 4, 2 days ahead) -> allowed
    expect(evaluateDateSelectability('2026-12-04', 'overnight', configWithNotice, mockNow).isSelectable).toBe(true);

    const minDate = getPanamaMinSelectableDateISO('overnight', configWithNotice, 'chichime-grande', mockNow);
    expect(minDate).toBe('2026-12-04');
  });

  it('7. Validation rejects invalid configurations', () => {
    const invalidPayload = {
      version: '2026.12',
      timezone: 'UTC', // Invalid timezone
      dayTour: {
        minAdvanceNoticeDays: 500, // Invalid range (> 365)
      },
      overnight: {
        dailyCutoffTimePanama: '25:60', // Invalid 24h time
      },
    };

    const res = validateAuthoritativeBookingRulesConfig(invalidPayload);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('8. Public endpoint sanitizes internal admin reasons and metadata', () => {
    const rawConfig: BookingRulesConfiguration = {
      version: '2026.12.v2',
      versionNumber: 2,
      timezone: 'America/Panama',
      dayTour: {
        minAdvanceNoticeHours: 0,
        minAdvanceNoticeDays: 0,
        minAdvanceNoticeEnabled: false,
        allowSameDayBooking: false,
        dailyCutoffTimePanama: '17:00',
        cutoffEnabled: true,
        blockedDates: [],
        blockedRanges: [],
        blockedDaysOfWeek: [],
        maxPassengersPerBooking: null,
        maxPassengersEnabled: false,
        largeGroupThreshold: 8,
        dailyCapacityLimit: null,
      },
      overnight: DEFAULT_BOOKING_RULES_CONFIG.overnight,
      blackoutPeriods: [
        {
          id: 'blk-secret',
          scope: 'day-tour',
          startDate: '2026-12-25',
          endDate: '2026-12-25',
          isActive: true,
          reason: { en: 'Public Holiday', es: 'Feriado nacional' },
          adminReason: 'Petra is traveling to Colombia for family emergency', // SECRET
        },
      ],
      datePassengerLimits: [],
    };

    const sanitized = sanitizeBookingRulesForPublicResponse(rawConfig);
    expect(sanitized.blackoutPeriods?.[0]).toEqual({
      id: 'blk-secret',
      scope: 'day-tour',
      packageId: null,
      startDate: '2026-12-25',
      endDate: '2026-12-25',
      isActive: true,
      reason: { en: 'Public Holiday', es: 'Feriado nacional' },
    });
    // @ts-ignore
    expect(sanitized.blackoutPeriods?.[0].adminReason).toBeUndefined();
  });

  it('9. Authoritative server enforcement on booking-request rejects blocked dates / cutoffs', async () => {
    const mockDb = {
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin-1', email: 'admin@gunayalapanama.com' } }, error: null }),
      },
      from: vi.fn((table: string) => {
        if (table === 'quotation_admins') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: { user_id: 'admin-1' }, error: null }),
          };
        }
        return {
          insert: vi.fn().mockResolvedValue({ error: null }),
          select: vi.fn().mockReturnThis(),
        };
      }),
      rpc: vi.fn().mockImplementation((rpcName: string) => {
        if (rpcName === 'get_published_booking_rules') {
          return {
            data: {
              version: '2026.12.v1',
              versionNumber: 1,
              timezone: 'America/Panama',
              generalRules: DEFAULT_BOOKING_RULES_CONFIG.generalRules,
              dayTour: {
                ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
                allowSameDayBooking: false,
                blockedDates: [{ date: '2026-12-10', reason: { en: 'Blocked', es: 'Bloqueado' } }],
              },
              overnight: DEFAULT_BOOKING_RULES_CONFIG.overnight,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      }),
    };

    const reqEvent = {
      httpMethod: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        bookingType: 'day-trip',
        packageId: 'day-tour-panama-city',
        targetDate: '2026-12-10', // Blocked date
        adults: 2,
        customerName: 'Test Traveler',
        customerEmail: 'traveler@example.com',
        customerPhone: '+50760000000',
        customerLanguage: 'en',
      }),
    };

    const res = await executeBookingRequest(reqEvent, {
      supabaseClient: mockDb,
      envOverride: { ENABLE_PERSISTENT_BOOKING_RULES: 'true' },
      now: new Date('2026-12-02T10:00:00-05:00'),
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(false);
    expect(body.bookingRuleViolation).toBe(true);
  });

  it('10. Isolated payment-checkout pre-checkout guard validates day-trip bookings before PagueloFacil gateway', async () => {
    const mockDb = {
      rpc: vi.fn().mockImplementation((rpcName: string) => {
        if (rpcName === 'get_published_booking_rules') {
          return {
            data: {
              version: '2026.12.v1',
              versionNumber: 1,
              timezone: 'America/Panama',
              generalRules: DEFAULT_BOOKING_RULES_CONFIG.generalRules,
              dayTour: {
                ...DEFAULT_BOOKING_RULES_CONFIG.dayTour,
                maxPassengersPerBooking: 3,
                maxPassengersEnabled: true,
              },
              overnight: DEFAULT_BOOKING_RULES_CONFIG.overnight,
            },
            error: null,
          };
        }
        if (rpcName === 'get_published_pricing') {
          return {
            data: {
              version: '2026.12.v1',
              versionNumber: 1,
              timezone: 'America/Panama',
              normalSeasonRate: 145,
              highSeasonRate: 149,
              taxRate: 0.07,
              highSeasonDates: [],
            },
            error: null,
          };
        }
        return { data: null, error: null };
      }),
    };

    const checkoutEvent = {
      httpMethod: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        bookingType: 'day-trip',
        packageId: 'day-tour-panama-city',
        travelDate: '2026-12-15',
        adults: 5, // Exceeds maxPassengersPerBooking = 3
        children: 0,
        customerName: 'Large Group',
        customerEmail: 'large@example.com',
        customerPhone: '+50760000000',
        customerLanguage: 'en',
      }),
    };

    const res = await paymentCheckoutHandler(checkoutEvent, {
      seasonalSupabaseClient: mockDb,
      envOverride: {
        ENABLE_PERSISTENT_BOOKING_RULES: 'true',
        ENABLE_PERSISTENT_SEASONAL_PRICING: 'true',
      },
      now: new Date('2026-12-02T10:00:00-05:00'),
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(false);
    expect(body.bookingRuleViolation).toBe(true);
    expect(body.appliedMaxPassengers).toBe(3);
  });
});
