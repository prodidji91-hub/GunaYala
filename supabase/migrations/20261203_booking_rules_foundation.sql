-- ==============================================================================
-- GUNA YALA PANAMA TRAVEL — PHASE 3.2C.2 / 3.2D.2A PERSISTENT BOOKING RULES FOUNDATION
-- Migration Date: 2026-12-03
-- Version: 20261203_booking_rules_foundation.sql
-- Execution Order: 2 of 2 (Must run AFTER 20261202_seasonal_pricing_foundation.sql)
-- Purpose:
--   1. Verify all Phase 1/2 prerequisite tables and Migration 1 (`seasonal_pricing_config`)
--      read-only without altering any existing business or payment table definitions.
--   2. Create persistent booking rules metadata & optimistic version lock table
--      `public.booking_rules_metadata`.
--   3. Create persistent scope & optional package override settings table
--      `public.booking_rule_settings` with strict package allowlists and
--      cutoff / advance-notice / passenger-limit / weekday integrity CHECKs.
--   4. Create persistent blackout dates & inclusive ranges table
--      `public.booking_blackout_periods` (with internal `admin_reason` kept strictly
--      hidden from public visitors).
--   5. Create optional date-specific per-booking passenger limit overrides table
--      `public.booking_date_passenger_limits`.
--   6. Create `public.booking_rules_audit_logs` to track all administrative updates.
--   7. Enforce strict least-privilege permissions: ZERO anon raw table access,
--      SELECT-only RLS for verified `is_quotation_admin()` admins, and all writes
--      routed through SECURITY DEFINER RPC executed solely by `service_role`.
--   8. Provide customer-safe `public.get_published_booking_rules()` RPC and
--      hardened `public.save_booking_rules_atomic(...)` RPC with explicit deletion
--      identifiers, omission safety, and core-scope protection.
--   9. Provide read-only `public.find_affected_bookings_for_blackout(...)` RPC with
--      crash-safe date parsing, canonical `experience_id` precedence, overnight
--      date-range overlap detection, and total counts decoupled from display limits.
--  10. Seed safe initial rows (`ON CONFLICT DO NOTHING`) keeping ALL new
--      optional restrictions DISABLED by default to preserve current behavior.
--
-- IMPORTANT SAFETY RULE:
--   DO NOT EXECUTE AGAINST PRODUCTION DATABASE AUTOMATICALLY.
--   REVIEW AND APPLY MANUALLY DURING AUTHORIZED SUPABASE PROVISIONING.
-- ==============================================================================

BEGIN;

-- 0. Read-Only Prerequisite Dependency Checks (Fail fast if Phase 1/2 or Migration 1 missing)
DO $$
BEGIN
  IF to_regclass('public.quotation_admins') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.quotation_admins table must exist before applying 20261203_booking_rules_foundation.sql.';
  END IF;

  IF to_regprocedure('public.is_quotation_admin()') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.is_quotation_admin() function must exist before applying 20261203_booking_rules_foundation.sql.';
  END IF;

  IF to_regclass('public.booking_requests') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.booking_requests table must exist before applying 20261203_booking_rules_foundation.sql.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'booking_requests'
      AND column_name = 'experience_id'
  ) THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.booking_requests.experience_id column is required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'booking_requests'
      AND column_name = 'departure_date'
  ) THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.booking_requests.departure_date column is required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'booking_requests'
      AND column_name = 'nights'
  ) THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.booking_requests.nights column is required.';
  END IF;

  IF to_regclass('public.payment_transactions') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.payment_transactions table must exist before applying 20261203_booking_rules_foundation.sql.';
  END IF;

  IF to_regclass('public.seasonal_pricing_config') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: 20261202_seasonal_pricing_foundation.sql (public.seasonal_pricing_config) must be applied before 20261203_booking_rules_foundation.sql.';
  END IF;
END $$;

-- 1. Global Booking Rules Metadata & Optimistic Concurrency Lock Table
CREATE TABLE IF NOT EXISTS public.booking_rules_metadata (
  id TEXT PRIMARY KEY DEFAULT 'global' CHECK (id = 'global'),
  timezone TEXT NOT NULL DEFAULT 'America/Panama' CHECK (timezone = 'America/Panama'),
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  config_version TEXT NOT NULL DEFAULT '2026.12.v1' CHECK (char_length(trim(config_version)) BETWEEN 1 AND 64),
  updated_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Scope & Package Booking Rule Settings Table
-- Supports core scopes ('all', 'day-tour', 'overnight') and allowlisted package overrides.
-- Sailing and private custom charters are excluded by strict allowlist CHECK constraints.
CREATE TABLE IF NOT EXISTS public.booking_rule_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL CHECK (scope IN ('all', 'day-tour', 'overnight')),
  package_id TEXT,
  allow_same_day_booking BOOLEAN NOT NULL DEFAULT true,
  cutoff_enabled BOOLEAN NOT NULL DEFAULT false,
  daily_cutoff_time_panama TEXT CHECK (
    daily_cutoff_time_panama IS NULL
    OR daily_cutoff_time_panama ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  ),
  min_advance_notice_enabled BOOLEAN NOT NULL DEFAULT false,
  min_advance_notice_days INTEGER CHECK (
    min_advance_notice_days IS NULL
    OR (min_advance_notice_days >= 0 AND min_advance_notice_days <= 365)
  ),
  max_passengers_enabled BOOLEAN NOT NULL DEFAULT false,
  max_passengers_per_booking INTEGER CHECK (
    max_passengers_per_booking IS NULL
    OR (max_passengers_per_booking >= 1 AND max_passengers_per_booking <= 50)
  ),
  large_group_threshold INTEGER CHECK (
    large_group_threshold IS NULL
    OR (large_group_threshold >= 1 AND large_group_threshold <= 50)
  ),
  blocked_days_of_week INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_booking_rule_pkg_scope CHECK (
    package_id IS NULL
    OR (
      (scope = 'day-tour' AND package_id IN ('day-tour-panama-city', 'day-tour-port'))
      OR (
        scope = 'overnight'
        AND package_id IN (
          'chichime-grande',
          'chichime-chico',
          'guasirdub',
          'perro-chico',
          'franklin-island',
          'yansailadub',
          'nurdub-community',
          'multi-day-exploration'
        )
      )
    )
  ),
  CONSTRAINT chk_booking_rule_cutoff_invariant CHECK (
    NOT cutoff_enabled
    OR (
      daily_cutoff_time_panama IS NOT NULL
      AND daily_cutoff_time_panama ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    )
  ),
  CONSTRAINT chk_booking_rule_notice_invariant CHECK (
    NOT min_advance_notice_enabled
    OR (
      min_advance_notice_days IS NOT NULL
      AND min_advance_notice_days >= 1
      AND min_advance_notice_days <= 365
    )
  ),
  CONSTRAINT chk_booking_rule_max_pax_invariant CHECK (
    NOT max_passengers_enabled
    OR (
      max_passengers_per_booking IS NOT NULL
      AND max_passengers_per_booking >= 1
      AND max_passengers_per_booking <= 50
    )
  ),
  CONSTRAINT chk_booking_rule_weekdays_valid CHECK (
    NOT (NULL::INTEGER = ANY(blocked_days_of_week))
    AND blocked_days_of_week <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::INTEGER[]
    AND cardinality(blocked_days_of_week) <= 7
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_rule_settings_scope_default
  ON public.booking_rule_settings(scope)
  WHERE package_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_rule_settings_pkg_override
  ON public.booking_rule_settings(scope, package_id)
  WHERE package_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_booking_rule_settings_scope_active
  ON public.booking_rule_settings(scope, is_active);

-- 3. Persistent Blackout Dates & Inclusive Ranges Table
CREATE TABLE IF NOT EXISTS public.booking_blackout_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL CHECK (scope IN ('all', 'day-tour', 'overnight')),
  package_id TEXT,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  reason_en TEXT CHECK (reason_en IS NULL OR char_length(reason_en) <= 240),
  reason_es TEXT CHECK (reason_es IS NULL OR char_length(reason_es) <= 240),
  -- Internal administrative context (NEVER returned by public API or RPC)
  admin_reason TEXT CHECK (admin_reason IS NULL OR char_length(admin_reason) <= 500),
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_blackout_date_order CHECK (start_date <= end_date),
  CONSTRAINT chk_blackout_pkg_scope CHECK (
    package_id IS NULL
    OR (
      (scope = 'day-tour' AND package_id IN ('day-tour-panama-city', 'day-tour-port'))
      OR (
        scope = 'overnight'
        AND package_id IN (
          'chichime-grande',
          'chichime-chico',
          'guasirdub',
          'perro-chico',
          'franklin-island',
          'yansailadub',
          'nurdub-community',
          'multi-day-exploration'
        )
      )
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_booking_blackouts_active_dates
  ON public.booking_blackout_periods(is_active, scope, start_date, end_date);

-- 4. Date-Specific Per-Booking Passenger Limit Overrides Table
CREATE TABLE IF NOT EXISTS public.booking_date_passenger_limits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL CHECK (scope IN ('all', 'day-tour', 'overnight')),
  package_id TEXT,
  target_date DATE NOT NULL,
  max_passengers_per_booking INTEGER NOT NULL CHECK (
    max_passengers_per_booking >= 1 AND max_passengers_per_booking <= 50
  ),
  is_active BOOLEAN NOT NULL DEFAULT true,
  -- Internal administrative note (NEVER returned by public API or RPC)
  admin_note TEXT CHECK (admin_note IS NULL OR char_length(admin_note) <= 500),
  updated_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_date_pax_limit_pkg_scope CHECK (
    package_id IS NULL
    OR (
      (scope = 'day-tour' AND package_id IN ('day-tour-panama-city', 'day-tour-port'))
      OR (
        scope = 'overnight'
        AND package_id IN (
          'chichime-grande',
          'chichime-chico',
          'guasirdub',
          'perro-chico',
          'franklin-island',
          'yansailadub',
          'nurdub-community',
          'multi-day-exploration'
        )
      )
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_date_pax_scope_default
  ON public.booking_date_passenger_limits(scope, target_date)
  WHERE package_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_date_pax_pkg_override
  ON public.booking_date_passenger_limits(scope, package_id, target_date)
  WHERE package_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_booking_date_pax_active_date
  ON public.booking_date_passenger_limits(is_active, target_date, scope);

-- 5. Administrative Audit Log Table for Booking Rules Changes
CREATE TABLE IF NOT EXISTS public.booking_rules_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action TEXT NOT NULL CHECK (
    action IN (
      'seed_initial',
      'update_settings',
      'create_blackout',
      'update_blackout',
      'toggle_blackout',
      'delete_blackout',
      'upsert_date_limit',
      'delete_date_limit',
      'atomic_update'
    )
  ),
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  config_version TEXT NOT NULL,
  previous_snapshot JSONB,
  new_snapshot JSONB NOT NULL,
  admin_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  admin_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_booking_rules_audit_created
  ON public.booking_rules_audit_logs(created_at DESC);

-- 6. Automatic updated_at Triggers
CREATE OR REPLACE FUNCTION public.update_booking_rules_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_booking_rules_metadata_updated ON public.booking_rules_metadata;
CREATE TRIGGER trg_booking_rules_metadata_updated
  BEFORE UPDATE ON public.booking_rules_metadata
  FOR EACH ROW
  EXECUTE FUNCTION public.update_booking_rules_timestamp();

DROP TRIGGER IF EXISTS trg_booking_rule_settings_updated ON public.booking_rule_settings;
CREATE TRIGGER trg_booking_rule_settings_updated
  BEFORE UPDATE ON public.booking_rule_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.update_booking_rules_timestamp();

DROP TRIGGER IF EXISTS trg_booking_blackouts_updated ON public.booking_blackout_periods;
CREATE TRIGGER trg_booking_blackouts_updated
  BEFORE UPDATE ON public.booking_blackout_periods
  FOR EACH ROW
  EXECUTE FUNCTION public.update_booking_rules_timestamp();

DROP TRIGGER IF EXISTS trg_booking_date_pax_updated ON public.booking_date_passenger_limits;
CREATE TRIGGER trg_booking_date_pax_updated
  BEFORE UPDATE ON public.booking_date_passenger_limits
  FOR EACH ROW
  EXECUTE FUNCTION public.update_booking_rules_timestamp();

-- 7. Row-Level Security (RLS) & Strict Least-Privilege Write Boundary
-- Raw tables restrict direct access:
--   - Anonymous users have ZERO direct privileges on raw tables.
--   - Authenticated admins verified via public.is_quotation_admin() have SELECT-only access
--     (direct INSERT/UPDATE/DELETE/TRUNCATE are revoked to prevent bypassing API, optimistic locking, and audit logs).
--   - All writes happen exclusively through authenticated Netlify Functions invoking `service_role` RPCs.
ALTER TABLE public.booking_rules_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_rule_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_blackout_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_date_passenger_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_rules_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.booking_rules_metadata FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.booking_rule_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.booking_blackout_periods FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.booking_date_passenger_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.booking_rules_audit_logs FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.booking_rules_metadata TO authenticated;
GRANT SELECT ON public.booking_rule_settings TO authenticated;
GRANT SELECT ON public.booking_blackout_periods TO authenticated;
GRANT SELECT ON public.booking_date_passenger_limits TO authenticated;
GRANT SELECT ON public.booking_rules_audit_logs TO authenticated;

GRANT ALL ON public.booking_rules_metadata TO service_role;
GRANT ALL ON public.booking_rule_settings TO service_role;
GRANT ALL ON public.booking_blackout_periods TO service_role;
GRANT ALL ON public.booking_date_passenger_limits TO service_role;
GRANT ALL ON public.booking_rules_audit_logs TO service_role;

DROP POLICY IF EXISTS "Admins can manage booking rules metadata" ON public.booking_rules_metadata;
DROP POLICY IF EXISTS "Admins can view booking rules metadata" ON public.booking_rules_metadata;
CREATE POLICY "Admins can view booking rules metadata"
  ON public.booking_rules_metadata
  FOR SELECT
  TO authenticated
  USING (public.is_quotation_admin());

DROP POLICY IF EXISTS "Service role full access on booking rules metadata" ON public.booking_rules_metadata;
CREATE POLICY "Service role full access on booking rules metadata"
  ON public.booking_rules_metadata
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Admins can manage booking rule settings" ON public.booking_rule_settings;
DROP POLICY IF EXISTS "Admins can view booking rule settings" ON public.booking_rule_settings;
CREATE POLICY "Admins can view booking rule settings"
  ON public.booking_rule_settings
  FOR SELECT
  TO authenticated
  USING (public.is_quotation_admin());

DROP POLICY IF EXISTS "Service role full access on booking rule settings" ON public.booking_rule_settings;
CREATE POLICY "Service role full access on booking rule settings"
  ON public.booking_rule_settings
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Admins can manage booking blackout periods" ON public.booking_blackout_periods;
DROP POLICY IF EXISTS "Admins can view booking blackout periods" ON public.booking_blackout_periods;
CREATE POLICY "Admins can view booking blackout periods"
  ON public.booking_blackout_periods
  FOR SELECT
  TO authenticated
  USING (public.is_quotation_admin());

DROP POLICY IF EXISTS "Service role full access on booking blackout periods" ON public.booking_blackout_periods;
CREATE POLICY "Service role full access on booking blackout periods"
  ON public.booking_blackout_periods
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Admins can manage booking date passenger limits" ON public.booking_date_passenger_limits;
DROP POLICY IF EXISTS "Admins can view booking date passenger limits" ON public.booking_date_passenger_limits;
CREATE POLICY "Admins can view booking date passenger limits"
  ON public.booking_date_passenger_limits
  FOR SELECT
  TO authenticated
  USING (public.is_quotation_admin());

DROP POLICY IF EXISTS "Service role full access on booking date passenger limits" ON public.booking_date_passenger_limits;
CREATE POLICY "Service role full access on booking date passenger limits"
  ON public.booking_date_passenger_limits
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Admins can view booking rules audit logs" ON public.booking_rules_audit_logs;
CREATE POLICY "Admins can view booking rules audit logs"
  ON public.booking_rules_audit_logs
  FOR SELECT
  TO authenticated
  USING (public.is_quotation_admin());

DROP POLICY IF EXISTS "Service role full access on booking rules audit logs" ON public.booking_rules_audit_logs;
CREATE POLICY "Service role full access on booking rules audit logs"
  ON public.booking_rules_audit_logs
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 8. Safe Public Read Function (Excludes ALL Internal Administrative Metadata)
CREATE OR REPLACE FUNCTION public.get_published_booking_rules()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'timezone', COALESCE((SELECT m.timezone FROM public.booking_rules_metadata m WHERE m.id = 'global'), 'America/Panama'),
    'version', COALESCE((SELECT m.config_version FROM public.booking_rules_metadata m WHERE m.id = 'global'), '2026.12.v1'),
    'versionNumber', COALESCE((SELECT m.version_number FROM public.booking_rules_metadata m WHERE m.id = 'global'), 1),
    'generalRules', COALESCE(
      (
        SELECT jsonb_build_object(
          'minAdvanceNoticeHours', 0,
          'minAdvanceNoticeDays', COALESCE(s.min_advance_notice_days, 0),
          'minAdvanceNoticeEnabled', s.min_advance_notice_enabled,
          'allowSameDayBooking', s.allow_same_day_booking,
          'dailyCutoffTimePanama', s.daily_cutoff_time_panama,
          'cutoffEnabled', s.cutoff_enabled,
          'blockedDates', '[]'::jsonb,
          'blockedRanges', '[]'::jsonb,
          'blockedDaysOfWeek', to_jsonb(COALESCE(s.blocked_days_of_week, ARRAY[]::INTEGER[])),
          'maxPassengersPerBooking', s.max_passengers_per_booking,
          'maxPassengersEnabled', s.max_passengers_enabled,
          'largeGroupThreshold', s.large_group_threshold,
          'dailyCapacityLimit', NULL
        )
        FROM public.booking_rule_settings s
        WHERE s.scope = 'all' AND s.package_id IS NULL AND s.is_active = true
        LIMIT 1
      ),
      jsonb_build_object(
        'minAdvanceNoticeHours', 0,
        'minAdvanceNoticeDays', 0,
        'minAdvanceNoticeEnabled', false,
        'allowSameDayBooking', true,
        'dailyCutoffTimePanama', NULL,
        'cutoffEnabled', false,
        'blockedDates', '[]'::jsonb,
        'blockedRanges', '[]'::jsonb,
        'blockedDaysOfWeek', '[]'::jsonb,
        'maxPassengersPerBooking', NULL,
        'maxPassengersEnabled', false,
        'largeGroupThreshold', NULL,
        'dailyCapacityLimit', NULL
      )
    ),
    'dayTour', COALESCE(
      (
        SELECT jsonb_build_object(
          'minAdvanceNoticeHours', 0,
          'minAdvanceNoticeDays', COALESCE(s.min_advance_notice_days, 0),
          'minAdvanceNoticeEnabled', s.min_advance_notice_enabled,
          'allowSameDayBooking', s.allow_same_day_booking,
          'dailyCutoffTimePanama', s.daily_cutoff_time_panama,
          'cutoffEnabled', s.cutoff_enabled,
          'blockedDates', '[]'::jsonb,
          'blockedRanges', '[]'::jsonb,
          'blockedDaysOfWeek', to_jsonb(COALESCE(s.blocked_days_of_week, ARRAY[]::INTEGER[])),
          'maxPassengersPerBooking', s.max_passengers_per_booking,
          'maxPassengersEnabled', s.max_passengers_enabled,
          'largeGroupThreshold', s.large_group_threshold,
          'dailyCapacityLimit', NULL
        )
        FROM public.booking_rule_settings s
        WHERE s.scope = 'day-tour' AND s.package_id IS NULL AND s.is_active = true
        LIMIT 1
      ),
      jsonb_build_object(
        'minAdvanceNoticeHours', 0,
        'minAdvanceNoticeDays', 0,
        'minAdvanceNoticeEnabled', false,
        'allowSameDayBooking', false,
        'dailyCutoffTimePanama', NULL,
        'cutoffEnabled', false,
        'blockedDates', '[]'::jsonb,
        'blockedRanges', '[]'::jsonb,
        'blockedDaysOfWeek', '[]'::jsonb,
        'maxPassengersPerBooking', NULL,
        'maxPassengersEnabled', false,
        'largeGroupThreshold', NULL,
        'dailyCapacityLimit', NULL
      )
    ),
    'overnight', COALESCE(
      (
        SELECT jsonb_build_object(
          'minAdvanceNoticeHours', 0,
          'minAdvanceNoticeDays', COALESCE(s.min_advance_notice_days, 0),
          'minAdvanceNoticeEnabled', s.min_advance_notice_enabled,
          'allowSameDayBooking', s.allow_same_day_booking,
          'dailyCutoffTimePanama', s.daily_cutoff_time_panama,
          'cutoffEnabled', s.cutoff_enabled,
          'blockedDates', '[]'::jsonb,
          'blockedRanges', '[]'::jsonb,
          'blockedDaysOfWeek', to_jsonb(COALESCE(s.blocked_days_of_week, ARRAY[]::INTEGER[])),
          'maxPassengersPerBooking', s.max_passengers_per_booking,
          'maxPassengersEnabled', s.max_passengers_enabled,
          'largeGroupThreshold', s.large_group_threshold,
          'dailyCapacityLimit', NULL
        )
        FROM public.booking_rule_settings s
        WHERE s.scope = 'overnight' AND s.package_id IS NULL AND s.is_active = true
        LIMIT 1
      ),
      jsonb_build_object(
        'minAdvanceNoticeHours', 0,
        'minAdvanceNoticeDays', 0,
        'minAdvanceNoticeEnabled', false,
        'allowSameDayBooking', true,
        'dailyCutoffTimePanama', NULL,
        'cutoffEnabled', false,
        'blockedDates', '[]'::jsonb,
        'blockedRanges', '[]'::jsonb,
        'blockedDaysOfWeek', '[]'::jsonb,
        'maxPassengersPerBooking', NULL,
        'maxPassengersEnabled', false,
        'largeGroupThreshold', NULL,
        'dailyCapacityLimit', NULL
      )
    ),
    'packageOverrides', COALESCE(
      (
        SELECT jsonb_object_agg(
          s.package_id,
          jsonb_build_object(
            'packageId', s.package_id,
            'category', s.scope,
            'isActive', s.is_active,
            'allowSameDayBooking', s.allow_same_day_booking,
            'cutoffEnabled', s.cutoff_enabled,
            'dailyCutoffTimePanama', s.daily_cutoff_time_panama,
            'minAdvanceNoticeEnabled', s.min_advance_notice_enabled,
            'minAdvanceNoticeDays', s.min_advance_notice_days,
            'maxPassengersEnabled', s.max_passengers_enabled,
            'maxPassengersPerBooking', s.max_passengers_per_booking,
            'largeGroupThreshold', s.large_group_threshold,
            'blockedDaysOfWeek', to_jsonb(COALESCE(s.blocked_days_of_week, ARRAY[]::INTEGER[]))
          )
        )
        FROM public.booking_rule_settings s
        WHERE s.package_id IS NOT NULL AND s.is_active = true
      ),
      '{}'::jsonb
    ),
    'blackoutPeriods', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', b.id::text,
            'scope', b.scope,
            'packageId', b.package_id,
            'startDate', to_char(b.start_date, 'YYYY-MM-DD'),
            'endDate', to_char(b.end_date, 'YYYY-MM-DD'),
            'isActive', b.is_active,
            'reason', CASE
              WHEN COALESCE(NULLIF(trim(b.reason_en), ''), '') <> ''
                AND COALESCE(NULLIF(trim(b.reason_es), ''), '') <> ''
              THEN jsonb_build_object('en', b.reason_en, 'es', b.reason_es)
              ELSE NULL
            END
          )
          ORDER BY b.start_date ASC, b.created_at ASC
        )
        FROM public.booking_blackout_periods b
        WHERE b.is_active = true
      ),
      '[]'::jsonb
    ),
    'datePassengerLimits', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', d.id::text,
            'scope', d.scope,
            'packageId', d.package_id,
            'targetDate', to_char(d.target_date, 'YYYY-MM-DD'),
            'maxPassengersPerBooking', d.max_passengers_per_booking,
            'isActive', d.is_active
          )
          ORDER BY d.target_date ASC, d.created_at ASC
        )
        FROM public.booking_date_passenger_limits d
        WHERE d.is_active = true
      ),
      '[]'::jsonb
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_published_booking_rules() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_published_booking_rules() TO anon, authenticated, service_role;

-- 9. Atomic Administrative Mutation RPC with Optimistic Concurrency Lock,
--    Explicit Deletion Identifiers, Omission Safety, and Strict Rule Validation
DROP FUNCTION IF EXISTS public.save_booking_rules_atomic(INTEGER, JSONB, JSONB, JSONB, TEXT, UUID, TEXT, BOOLEAN, BOOLEAN);
DROP FUNCTION IF EXISTS public.save_booking_rules_atomic(INTEGER, JSONB, JSONB, JSONB, TEXT, UUID, TEXT, BOOLEAN, BOOLEAN, UUID[], UUID[], UUID[]);

CREATE OR REPLACE FUNCTION public.save_booking_rules_atomic(
  p_expected_version_number INTEGER,
  p_settings JSONB,
  p_blackouts JSONB,
  p_date_limits JSONB,
  p_action TEXT,
  p_admin_user_id UUID,
  p_admin_email TEXT,
  p_confirm_clear_blackouts BOOLEAN DEFAULT false,
  p_confirm_clear_date_limits BOOLEAN DEFAULT false,
  p_delete_setting_ids UUID[] DEFAULT ARRAY[]::UUID[],
  p_delete_blackout_ids UUID[] DEFAULT ARRAY[]::UUID[],
  p_delete_date_limit_ids UUID[] DEFAULT ARRAY[]::UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_meta public.booking_rules_metadata%ROWTYPE;
  v_prev_snapshot JSONB;
  v_new_snapshot JSONB;
  v_new_version_number INTEGER;
  v_new_config_version TEXT;
  v_item JSONB;
  v_raw_id TEXT;
  v_row_id UUID;
  v_del_id UUID;
  v_del_setting public.booking_rule_settings%ROWTYPE;
  v_del_setting_ids UUID[] := ARRAY[]::UUID[];
  v_del_blackout_ids UUID[] := ARRAY[]::UUID[];
  v_del_limit_ids UUID[] := ARRAY[]::UUID[];
  v_upsert_setting_ids UUID[] := ARRAY[]::UUID[];
  v_upsert_blackout_ids UUID[] := ARRAY[]::UUID[];
  v_upsert_limit_ids UUID[] := ARRAY[]::UUID[];
  v_seen_setting_keys TEXT[] := ARRAY[]::TEXT[];
  v_seen_limit_keys TEXT[] := ARRAY[]::TEXT[];
  v_setting_key TEXT;
  v_limit_key TEXT;
  v_scope TEXT;
  v_pkg_id TEXT;
  v_cutoff_enabled BOOLEAN;
  v_cutoff_time TEXT;
  v_notice_enabled BOOLEAN;
  v_notice_days INTEGER;
  v_max_pax_enabled BOOLEAN;
  v_max_pax INTEGER;
  v_large_group INTEGER;
  v_weekdays INTEGER[];
  v_wd INTEGER;
  v_seen_wd INTEGER[];
  v_wd_elem JSONB;
  v_start_str TEXT;
  v_end_str TEXT;
  v_target_str TEXT;
  v_start_date DATE;
  v_end_date DATE;
  v_target_date DATE;
  v_existing_blackout_count INTEGER := 0;
  v_existing_limit_count INTEGER := 0;
  v_has_all BOOLEAN := false;
  v_has_day_tour BOOLEAN := false;
  v_has_overnight BOOLEAN := false;
BEGIN
  SELECT * INTO v_meta
  FROM public.booking_rules_metadata
  WHERE id = 'global'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking rules metadata record ("global") not found.';
  END IF;

  IF p_expected_version_number IS NULL OR v_meta.version_number <> p_expected_version_number THEN
    RAISE EXCEPTION 'VERSION_CONFLICT: Expected version %, current version is %.',
      COALESCE(p_expected_version_number::text, 'NULL'),
      v_meta.version_number;
  END IF;

  SELECT public.get_published_booking_rules() INTO v_prev_snapshot;

  v_new_version_number := v_meta.version_number + 1;
  v_new_config_version := to_char(NOW() AT TIME ZONE 'America/Panama', 'YYYY.MM') || '.v' || v_new_version_number::text;

  UPDATE public.booking_rules_metadata
  SET
    version_number = v_new_version_number,
    config_version = v_new_config_version,
    updated_by_user_id = p_admin_user_id,
    updated_by_email = p_admin_email,
    updated_at = NOW()
  WHERE id = 'global';

  -- 9A. Explicit Setting Deletions (p_delete_setting_ids) — core scopes cannot be deleted
  IF p_delete_setting_ids IS NOT NULL AND cardinality(p_delete_setting_ids) > 0 THEN
    FOREACH v_del_id IN ARRAY p_delete_setting_ids
    LOOP
      IF v_del_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_DELETE_SETTING_ID: NULL UUID is not permitted in p_delete_setting_ids.';
      END IF;
      IF v_del_id = ANY(v_del_setting_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_DELETE_SETTING_ID: Duplicate UUID "%" in p_delete_setting_ids.', v_del_id;
      END IF;

      SELECT * INTO v_del_setting
      FROM public.booking_rule_settings
      WHERE id = v_del_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'DELETE_TARGET_NOT_FOUND: Booking rule setting "%" does not exist.', v_del_id;
      END IF;

      IF v_del_setting.package_id IS NULL AND v_del_setting.scope IN ('all', 'day-tour', 'overnight') THEN
        RAISE EXCEPTION 'CORE_SCOPES_REQUIRED: Core scope setting "%" (%) cannot be deleted.',
          v_del_setting.scope, v_del_id;
      END IF;

      v_del_setting_ids := array_append(v_del_setting_ids, v_del_id);
    END LOOP;

    DELETE FROM public.booking_rule_settings
    WHERE id = ANY(v_del_setting_ids);
  END IF;

  -- 9B. Explicit Blackout Deletions (p_delete_blackout_ids)
  IF p_delete_blackout_ids IS NOT NULL AND cardinality(p_delete_blackout_ids) > 0 THEN
    FOREACH v_del_id IN ARRAY p_delete_blackout_ids
    LOOP
      IF v_del_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_DELETE_BLACKOUT_ID: NULL UUID is not permitted in p_delete_blackout_ids.';
      END IF;
      IF v_del_id = ANY(v_del_blackout_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_DELETE_BLACKOUT_ID: Duplicate UUID "%" in p_delete_blackout_ids.', v_del_id;
      END IF;

      PERFORM 1
      FROM public.booking_blackout_periods
      WHERE id = v_del_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'DELETE_TARGET_NOT_FOUND: Blackout period "%" does not exist.', v_del_id;
      END IF;

      v_del_blackout_ids := array_append(v_del_blackout_ids, v_del_id);
    END LOOP;

    DELETE FROM public.booking_blackout_periods
    WHERE id = ANY(v_del_blackout_ids);
  END IF;

  -- 9C. Explicit Date Limit Deletions (p_delete_date_limit_ids)
  IF p_delete_date_limit_ids IS NOT NULL AND cardinality(p_delete_date_limit_ids) > 0 THEN
    FOREACH v_del_id IN ARRAY p_delete_date_limit_ids
    LOOP
      IF v_del_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_DELETE_DATE_LIMIT_ID: NULL UUID is not permitted in p_delete_date_limit_ids.';
      END IF;
      IF v_del_id = ANY(v_del_limit_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_DELETE_DATE_LIMIT_ID: Duplicate UUID "%" in p_delete_date_limit_ids.', v_del_id;
      END IF;

      PERFORM 1
      FROM public.booking_date_passenger_limits
      WHERE id = v_del_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'DELETE_TARGET_NOT_FOUND: Date passenger limit "%" does not exist.', v_del_id;
      END IF;

      v_del_limit_ids := array_append(v_del_limit_ids, v_del_id);
    END LOOP;

    DELETE FROM public.booking_date_passenger_limits
    WHERE id = ANY(v_del_limit_ids);
  END IF;

  -- 9D. Settings Upserts (NULL leaves untouched; non-empty NEVER deletes omitted rows)
  IF p_settings IS NOT NULL THEN
    IF jsonb_typeof(p_settings) <> 'array' OR jsonb_array_length(p_settings) = 0 THEN
      RAISE EXCEPTION 'CORE_SCOPES_REQUIRED: p_settings must be a non-empty JSON array when provided.';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_settings)
    LOOP
      IF jsonb_typeof(v_item) <> 'object' THEN
        RAISE EXCEPTION 'INVALID_SETTING_ITEM: Each setting entry must be a JSON object.';
      END IF;

      v_scope := trim(COALESCE(v_item->>'scope', ''));
      v_pkg_id := NULLIF(trim(COALESCE(v_item->>'packageId', '')), '');

      IF v_scope NOT IN ('all', 'day-tour', 'overnight') THEN
        RAISE EXCEPTION 'INVALID_BOOKING_RULE_SCOPE: Unsupported scope "%".', v_scope;
      END IF;

      IF v_pkg_id IS NOT NULL THEN
        IF NOT (
          (v_scope = 'day-tour' AND v_pkg_id IN ('day-tour-panama-city', 'day-tour-port'))
          OR (
            v_scope = 'overnight'
            AND v_pkg_id IN (
              'chichime-grande',
              'chichime-chico',
              'guasirdub',
              'perro-chico',
              'franklin-island',
              'yansailadub',
              'nurdub-community',
              'multi-day-exploration'
            )
          )
        ) THEN
          RAISE EXCEPTION 'INVALID_BOOKING_RULE_PACKAGE: Package "%" is not valid for scope "%".', v_pkg_id, v_scope;
        END IF;
      END IF;

      v_setting_key := v_scope || '::' || COALESCE(v_pkg_id, '__DEFAULT__');
      IF v_setting_key = ANY(v_seen_setting_keys) THEN
        RAISE EXCEPTION 'DUPLICATE_SETTING_KEY: Duplicate setting for scope "%" package "%".', v_scope, COALESCE(v_pkg_id, 'default');
      END IF;
      v_seen_setting_keys := array_append(v_seen_setting_keys, v_setting_key);

      v_raw_id := NULLIF(trim(COALESCE(v_item->>'id', '')), '');
      IF v_raw_id IS NOT NULL THEN
        IF v_raw_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          RAISE EXCEPTION 'INVALID_SETTING_UUID: Setting ID "%" is not a valid UUID.', v_raw_id;
        END IF;
        v_row_id := v_raw_id::uuid;
        IF v_row_id = ANY(v_upsert_setting_ids) THEN
          RAISE EXCEPTION 'DUPLICATE_SETTING_ID: Duplicate setting ID "%" in p_settings.', v_row_id;
        END IF;
        IF v_row_id = ANY(v_del_setting_ids) THEN
          RAISE EXCEPTION 'CONFLICTING_SETTING_MUTATION: Setting ID "%" cannot be both deleted and upserted.', v_row_id;
        END IF;
      ELSE
        v_row_id := gen_random_uuid();
      END IF;
      v_upsert_setting_ids := array_append(v_upsert_setting_ids, v_row_id);

      v_cutoff_enabled := COALESCE((v_item->>'cutoffEnabled')::boolean, false);
      v_cutoff_time := NULLIF(trim(COALESCE(v_item->>'dailyCutoffTimePanama', '')), '');
      IF v_cutoff_time IS NOT NULL AND v_cutoff_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
        RAISE EXCEPTION 'INVALID_CUTOFF_TIME: dailyCutoffTimePanama "%" must be 24h HH:MM.', v_cutoff_time;
      END IF;
      IF v_cutoff_enabled AND v_cutoff_time IS NULL THEN
        RAISE EXCEPTION 'INVALID_CUTOFF_CONFIG: cutoffEnabled=true requires a valid dailyCutoffTimePanama (HH:MM).';
      END IF;

      v_notice_enabled := COALESCE((v_item->>'minAdvanceNoticeEnabled')::boolean, false);
      v_notice_days := CASE
        WHEN NULLIF(trim(COALESCE(v_item->>'minAdvanceNoticeDays', '')), '') IS NULL THEN NULL
        ELSE (v_item->>'minAdvanceNoticeDays')::integer
      END;
      IF v_notice_days IS NOT NULL AND (v_notice_days < 0 OR v_notice_days > 365) THEN
        RAISE EXCEPTION 'INVALID_ADVANCE_NOTICE: minAdvanceNoticeDays must be between 0 and 365.';
      END IF;
      IF v_notice_enabled AND (v_notice_days IS NULL OR v_notice_days < 1 OR v_notice_days > 365) THEN
        RAISE EXCEPTION 'INVALID_ADVANCE_NOTICE_CONFIG: minAdvanceNoticeEnabled=true requires minAdvanceNoticeDays between 1 and 365.';
      END IF;

      v_max_pax_enabled := COALESCE((v_item->>'maxPassengersEnabled')::boolean, false);
      v_max_pax := CASE
        WHEN NULLIF(trim(COALESCE(v_item->>'maxPassengersPerBooking', '')), '') IS NULL THEN NULL
        ELSE (v_item->>'maxPassengersPerBooking')::integer
      END;
      IF v_max_pax IS NOT NULL AND (v_max_pax < 1 OR v_max_pax > 50) THEN
        RAISE EXCEPTION 'INVALID_MAX_PASSENGERS: maxPassengersPerBooking must be between 1 and 50.';
      END IF;
      IF v_max_pax_enabled AND (v_max_pax IS NULL OR v_max_pax < 1 OR v_max_pax > 50) THEN
        RAISE EXCEPTION 'INVALID_MAX_PASSENGERS_CONFIG: maxPassengersEnabled=true requires maxPassengersPerBooking between 1 and 50.';
      END IF;

      v_large_group := CASE
        WHEN NULLIF(trim(COALESCE(v_item->>'largeGroupThreshold', '')), '') IS NULL THEN NULL
        ELSE (v_item->>'largeGroupThreshold')::integer
      END;
      IF v_large_group IS NOT NULL AND (v_large_group < 1 OR v_large_group > 50) THEN
        RAISE EXCEPTION 'INVALID_LARGE_GROUP_THRESHOLD: largeGroupThreshold must be between 1 and 50.';
      END IF;

      v_weekdays := ARRAY[]::INTEGER[];
      v_seen_wd := ARRAY[]::INTEGER[];
      IF v_item ? 'blockedDaysOfWeek' AND v_item->'blockedDaysOfWeek' IS NOT NULL AND jsonb_typeof(v_item->'blockedDaysOfWeek') <> 'null' THEN
        IF jsonb_typeof(v_item->'blockedDaysOfWeek') <> 'array' THEN
          RAISE EXCEPTION 'INVALID_BLOCKED_WEEKDAYS: blockedDaysOfWeek must be a JSON array.';
        END IF;
        FOR v_wd_elem IN SELECT * FROM jsonb_array_elements(v_item->'blockedDaysOfWeek')
        LOOP
          IF jsonb_typeof(v_wd_elem) <> 'number' THEN
            RAISE EXCEPTION 'INVALID_BLOCKED_WEEKDAYS: Weekday entry must be an integer between 0 and 6.';
          END IF;
          v_wd := (v_wd_elem::text)::integer;
          IF v_wd < 0 OR v_wd > 6 THEN
            RAISE EXCEPTION 'INVALID_BLOCKED_WEEKDAYS: Weekday index "%" must be between 0 and 6.', v_wd;
          END IF;
          IF v_wd = ANY(v_seen_wd) THEN
            RAISE EXCEPTION 'DUPLICATE_BLOCKED_WEEKDAY: Duplicate weekday index "%" in blockedDaysOfWeek.', v_wd;
          END IF;
          v_seen_wd := array_append(v_seen_wd, v_wd);
          v_weekdays := array_append(v_weekdays, v_wd);
        END LOOP;
      END IF;

      INSERT INTO public.booking_rule_settings (
        id,
        scope,
        package_id,
        allow_same_day_booking,
        cutoff_enabled,
        daily_cutoff_time_panama,
        min_advance_notice_enabled,
        min_advance_notice_days,
        max_passengers_enabled,
        max_passengers_per_booking,
        large_group_threshold,
        blocked_days_of_week,
        is_active,
        updated_by_user_id
      ) VALUES (
        v_row_id,
        v_scope,
        v_pkg_id,
        COALESCE((v_item->>'allowSameDayBooking')::boolean, false),
        v_cutoff_enabled,
        v_cutoff_time,
        v_notice_enabled,
        COALESCE(v_notice_days, 0),
        v_max_pax_enabled,
        v_max_pax,
        v_large_group,
        v_weekdays,
        COALESCE((v_item->>'isActive')::boolean, true),
        p_admin_user_id
      )
      ON CONFLICT (id) DO UPDATE SET
        scope = EXCLUDED.scope,
        package_id = EXCLUDED.package_id,
        allow_same_day_booking = EXCLUDED.allow_same_day_booking,
        cutoff_enabled = EXCLUDED.cutoff_enabled,
        daily_cutoff_time_panama = EXCLUDED.daily_cutoff_time_panama,
        min_advance_notice_enabled = EXCLUDED.min_advance_notice_enabled,
        min_advance_notice_days = EXCLUDED.min_advance_notice_days,
        max_passengers_enabled = EXCLUDED.max_passengers_enabled,
        max_passengers_per_booking = EXCLUDED.max_passengers_per_booking,
        large_group_threshold = EXCLUDED.large_group_threshold,
        blocked_days_of_week = EXCLUDED.blocked_days_of_week,
        is_active = EXCLUDED.is_active,
        updated_by_user_id = EXCLUDED.updated_by_user_id,
        updated_at = NOW();
    END LOOP;
  END IF;

  -- Ensure all three core scopes remain present after any setting deletes/upserts
  SELECT
    EXISTS (SELECT 1 FROM public.booking_rule_settings WHERE scope = 'all' AND package_id IS NULL),
    EXISTS (SELECT 1 FROM public.booking_rule_settings WHERE scope = 'day-tour' AND package_id IS NULL),
    EXISTS (SELECT 1 FROM public.booking_rule_settings WHERE scope = 'overnight' AND package_id IS NULL)
  INTO v_has_all, v_has_day_tour, v_has_overnight;

  IF NOT (v_has_all AND v_has_day_tour AND v_has_overnight) THEN
    RAISE EXCEPTION 'CORE_SCOPES_REQUIRED: Core scopes all, day-tour, and overnight must remain present.';
  END IF;

  -- 9E. Blackout Upserts (NULL leaves untouched; non-empty NEVER deletes omitted rows)
  IF p_blackouts IS NOT NULL THEN
    IF jsonb_typeof(p_blackouts) <> 'array' THEN
      RAISE EXCEPTION 'p_blackouts must be a JSON array.';
    END IF;

    SELECT COUNT(*) INTO v_existing_blackout_count
    FROM public.booking_blackout_periods;

    IF jsonb_array_length(p_blackouts) = 0 THEN
      IF v_existing_blackout_count > 0 AND NOT COALESCE(p_confirm_clear_blackouts, false) THEN
        RAISE EXCEPTION 'CONFIRM_CLEAR_BLACKOUTS_REQUIRED: Explicit confirmation is required to clear all blackout periods.';
      END IF;
      DELETE FROM public.booking_blackout_periods
      WHERE COALESCE(p_confirm_clear_blackouts, false) = true;
    ELSE
      FOR v_item IN SELECT * FROM jsonb_array_elements(p_blackouts)
      LOOP
        IF jsonb_typeof(v_item) <> 'object' THEN
          RAISE EXCEPTION 'INVALID_BLACKOUT_ITEM: Each blackout item must be a JSON object.';
        END IF;

        v_scope := trim(COALESCE(v_item->>'scope', ''));
        v_pkg_id := NULLIF(trim(COALESCE(v_item->>'packageId', '')), '');
        IF v_scope NOT IN ('all', 'day-tour', 'overnight') THEN
          RAISE EXCEPTION 'INVALID_BLACKOUT_SCOPE: Unsupported blackout scope "%".', v_scope;
        END IF;

        IF v_pkg_id IS NOT NULL THEN
          IF NOT (
            (v_scope = 'day-tour' AND v_pkg_id IN ('day-tour-panama-city', 'day-tour-port'))
            OR (
              v_scope = 'overnight'
              AND v_pkg_id IN (
                'chichime-grande',
                'chichime-chico',
                'guasirdub',
                'perro-chico',
                'franklin-island',
                'yansailadub',
                'nurdub-community',
                'multi-day-exploration'
              )
            )
          ) THEN
            RAISE EXCEPTION 'INVALID_BLACKOUT_PACKAGE: Package "%" is not valid for scope "%".', v_pkg_id, v_scope;
          END IF;
        END IF;

        v_raw_id := NULLIF(trim(COALESCE(v_item->>'id', '')), '');
        IF v_raw_id IS NOT NULL THEN
          IF v_raw_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            RAISE EXCEPTION 'INVALID_BLACKOUT_UUID: Blackout ID "%" is not a valid UUID.', v_raw_id;
          END IF;
          v_row_id := v_raw_id::uuid;
          IF v_row_id = ANY(v_upsert_blackout_ids) THEN
            RAISE EXCEPTION 'DUPLICATE_BLACKOUT_ID: Duplicate blackout ID "%" in p_blackouts.', v_row_id;
          END IF;
          IF v_row_id = ANY(v_del_blackout_ids) THEN
            RAISE EXCEPTION 'CONFLICTING_BLACKOUT_MUTATION: Blackout ID "%" cannot be both deleted and upserted.', v_row_id;
          END IF;
        ELSE
          v_row_id := gen_random_uuid();
        END IF;
        v_upsert_blackout_ids := array_append(v_upsert_blackout_ids, v_row_id);

        v_start_str := trim(COALESCE(v_item->>'startDate', ''));
        v_end_str := trim(COALESCE(NULLIF(trim(COALESCE(v_item->>'endDate', '')), ''), v_start_str));
        IF v_start_str !~ '^\d{4}-\d{2}-\d{2}$' OR v_end_str !~ '^\d{4}-\d{2}-\d{2}$' THEN
          RAISE EXCEPTION 'INVALID_BLACKOUT_DATE: Blackout dates must use YYYY-MM-DD format.';
        END IF;
        v_start_date := to_date(v_start_str, 'YYYY-MM-DD');
        v_end_date := to_date(v_end_str, 'YYYY-MM-DD');
        IF to_char(v_start_date, 'YYYY-MM-DD') <> v_start_str OR to_char(v_end_date, 'YYYY-MM-DD') <> v_end_str THEN
          RAISE EXCEPTION 'INVALID_BLACKOUT_DATE: Non-existent calendar date in blackout (% to %).', v_start_str, v_end_str;
        END IF;
        IF v_start_date > v_end_date THEN
          RAISE EXCEPTION 'INVALID_BLACKOUT_DATE_ORDER: startDate (%) cannot be after endDate (%).', v_start_str, v_end_str;
        END IF;

        INSERT INTO public.booking_blackout_periods (
          id,
          scope,
          package_id,
          start_date,
          end_date,
          reason_en,
          reason_es,
          admin_reason,
          is_active,
          updated_by_user_id
        ) VALUES (
          v_row_id,
          v_scope,
          v_pkg_id,
          v_start_date,
          v_end_date,
          NULLIF(trim(COALESCE(v_item->'reason'->>'en', v_item->>'reasonEn', '')), ''),
          NULLIF(trim(COALESCE(v_item->'reason'->>'es', v_item->>'reasonEs', '')), ''),
          NULLIF(trim(COALESCE(v_item->>'adminReason', '')), ''),
          COALESCE((v_item->>'isActive')::boolean, true),
          p_admin_user_id
        )
        ON CONFLICT (id) DO UPDATE SET
          scope = EXCLUDED.scope,
          package_id = EXCLUDED.package_id,
          start_date = EXCLUDED.start_date,
          end_date = EXCLUDED.end_date,
          reason_en = EXCLUDED.reason_en,
          reason_es = EXCLUDED.reason_es,
          admin_reason = EXCLUDED.admin_reason,
          is_active = EXCLUDED.is_active,
          updated_by_user_id = EXCLUDED.updated_by_user_id,
          updated_at = NOW();
      END LOOP;
    END IF;
  END IF;

  -- 9F. Date-Specific Passenger Limit Upserts (NULL leaves untouched; non-empty NEVER deletes omitted rows)
  IF p_date_limits IS NOT NULL THEN
    IF jsonb_typeof(p_date_limits) <> 'array' THEN
      RAISE EXCEPTION 'p_date_limits must be a JSON array.';
    END IF;

    SELECT COUNT(*) INTO v_existing_limit_count
    FROM public.booking_date_passenger_limits;

    IF jsonb_array_length(p_date_limits) = 0 THEN
      IF v_existing_limit_count > 0 AND NOT COALESCE(p_confirm_clear_date_limits, false) THEN
        RAISE EXCEPTION 'CONFIRM_CLEAR_DATE_LIMITS_REQUIRED: Explicit confirmation is required to clear all date passenger limits.';
      END IF;
      DELETE FROM public.booking_date_passenger_limits
      WHERE COALESCE(p_confirm_clear_date_limits, false) = true;
    ELSE
      FOR v_item IN SELECT * FROM jsonb_array_elements(p_date_limits)
      LOOP
        IF jsonb_typeof(v_item) <> 'object' THEN
          RAISE EXCEPTION 'INVALID_DATE_LIMIT_ITEM: Each date passenger limit item must be a JSON object.';
        END IF;

        v_scope := trim(COALESCE(v_item->>'scope', ''));
        v_pkg_id := NULLIF(trim(COALESCE(v_item->>'packageId', '')), '');
        IF v_scope NOT IN ('all', 'day-tour', 'overnight') THEN
          RAISE EXCEPTION 'INVALID_DATE_LIMIT_SCOPE: Unsupported date limit scope "%".', v_scope;
        END IF;

        IF v_pkg_id IS NOT NULL THEN
          IF NOT (
            (v_scope = 'day-tour' AND v_pkg_id IN ('day-tour-panama-city', 'day-tour-port'))
            OR (
              v_scope = 'overnight'
              AND v_pkg_id IN (
                'chichime-grande',
                'chichime-chico',
                'guasirdub',
                'perro-chico',
                'franklin-island',
                'yansailadub',
                'nurdub-community',
                'multi-day-exploration'
              )
            )
          ) THEN
            RAISE EXCEPTION 'INVALID_DATE_LIMIT_PACKAGE: Package "%" is not valid for scope "%".', v_pkg_id, v_scope;
          END IF;
        END IF;

        v_target_str := trim(COALESCE(v_item->>'targetDate', ''));
        IF v_target_str !~ '^\d{4}-\d{2}-\d{2}$' THEN
          RAISE EXCEPTION 'INVALID_DATE_LIMIT_DATE: targetDate "%" must use YYYY-MM-DD format.', v_target_str;
        END IF;
        v_target_date := to_date(v_target_str, 'YYYY-MM-DD');
        IF to_char(v_target_date, 'YYYY-MM-DD') <> v_target_str THEN
          RAISE EXCEPTION 'INVALID_DATE_LIMIT_DATE: Non-existent calendar date "%".', v_target_str;
        END IF;

        v_limit_key := v_scope || '::' || COALESCE(v_pkg_id, '__DEFAULT__') || '::' || v_target_str;
        IF v_limit_key = ANY(v_seen_limit_keys) THEN
          RAISE EXCEPTION 'DUPLICATE_DATE_LIMIT_KEY: Duplicate date passenger limit for % (%).', v_target_str, v_scope;
        END IF;
        v_seen_limit_keys := array_append(v_seen_limit_keys, v_limit_key);

        v_raw_id := NULLIF(trim(COALESCE(v_item->>'id', '')), '');
        IF v_raw_id IS NOT NULL THEN
          IF v_raw_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            RAISE EXCEPTION 'INVALID_DATE_LIMIT_UUID: Date limit ID "%" is not a valid UUID.', v_raw_id;
          END IF;
          v_row_id := v_raw_id::uuid;
          IF v_row_id = ANY(v_upsert_limit_ids) THEN
            RAISE EXCEPTION 'DUPLICATE_DATE_LIMIT_ID: Duplicate date limit ID "%" in p_date_limits.', v_row_id;
          END IF;
          IF v_row_id = ANY(v_del_limit_ids) THEN
            RAISE EXCEPTION 'CONFLICTING_DATE_LIMIT_MUTATION: Date limit ID "%" cannot be both deleted and upserted.', v_row_id;
          END IF;
        ELSE
          v_row_id := gen_random_uuid();
        END IF;
        v_upsert_limit_ids := array_append(v_upsert_limit_ids, v_row_id);

        v_max_pax := (v_item->>'maxPassengersPerBooking')::integer;
        IF v_max_pax IS NULL OR v_max_pax < 1 OR v_max_pax > 50 THEN
          RAISE EXCEPTION 'INVALID_DATE_LIMIT_MAX_PAX: maxPassengersPerBooking must be between 1 and 50.';
        END IF;

        INSERT INTO public.booking_date_passenger_limits (
          id,
          scope,
          package_id,
          target_date,
          max_passengers_per_booking,
          is_active,
          admin_note,
          updated_by_user_id
        ) VALUES (
          v_row_id,
          v_scope,
          v_pkg_id,
          v_target_date,
          v_max_pax,
          COALESCE((v_item->>'isActive')::boolean, true),
          NULLIF(trim(COALESCE(v_item->>'adminNote', '')), ''),
          p_admin_user_id
        )
        ON CONFLICT (id) DO UPDATE SET
          scope = EXCLUDED.scope,
          package_id = EXCLUDED.package_id,
          target_date = EXCLUDED.target_date,
          max_passengers_per_booking = EXCLUDED.max_passengers_per_booking,
          is_active = EXCLUDED.is_active,
          admin_note = EXCLUDED.admin_note,
          updated_by_user_id = EXCLUDED.updated_by_user_id,
          updated_at = NOW();
      END LOOP;
    END IF;
  END IF;

  SELECT public.get_published_booking_rules() INTO v_new_snapshot;

  INSERT INTO public.booking_rules_audit_logs (
    action,
    version_number,
    config_version,
    previous_snapshot,
    new_snapshot,
    admin_user_id,
    admin_email
  ) VALUES (
    COALESCE(NULLIF(trim(p_action), ''), 'atomic_update'),
    v_new_version_number,
    v_new_config_version,
    v_prev_snapshot,
    v_new_snapshot,
    p_admin_user_id,
    p_admin_email
  );

  RETURN jsonb_build_object(
    'success', true,
    'versionNumber', v_new_version_number,
    'configVersion', v_new_config_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_booking_rules_atomic(INTEGER, JSONB, JSONB, JSONB, TEXT, UUID, TEXT, BOOLEAN, BOOLEAN, UUID[], UUID[], UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_booking_rules_atomic(INTEGER, JSONB, JSONB, JSONB, TEXT, UUID, TEXT, BOOLEAN, BOOLEAN, UUID[], UUID[], UUID[]) TO service_role;

-- 10. Crash-Safe ISO Date Helper & Read-Only Reservation Overlap Inspection RPC
CREATE OR REPLACE FUNCTION public.safe_parse_iso_date(p_raw TEXT)
RETURNS DATE
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_trimmed TEXT;
  v_parsed DATE;
BEGIN
  v_trimmed := trim(COALESCE(p_raw, ''));
  IF v_trimmed !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RETURN NULL;
  END IF;

  v_parsed := to_date(v_trimmed, 'YYYY-MM-DD');
  IF to_char(v_parsed, 'YYYY-MM-DD') <> v_trimmed THEN
    RETURN NULL;
  END IF;

  RETURN v_parsed;
EXCEPTION
  WHEN OTHERS THEN
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.safe_parse_iso_date(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.safe_parse_iso_date(TEXT) TO service_role;

-- Pure SELECT overlap inspection:
--   - Crash-safe against historical invalid date strings (e.g. '2026-02-30' or 'flexible').
--   - Respects canonical experience_id when non-null/non-blank (never overrides a mismatched canonical ID with title heuristics).
--   - Evaluates overnight arrival..departure (or nights) date ranges via daterange(..., '[]') && daterange(...).
--   - Computes total affectedCount independently of the 200-row display cap.
CREATE OR REPLACE FUNCTION public.find_affected_bookings_for_blackout(
  p_start_date DATE,
  p_end_date DATE,
  p_scope TEXT DEFAULT 'all',
  p_package_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH normalized_params AS (
    SELECT
      p_start_date AS start_date,
      p_end_date AS end_date,
      COALESCE(NULLIF(trim(p_scope), ''), 'all') AS scope,
      NULLIF(trim(COALESCE(p_package_id, '')), '') AS pkg_id
  ),
  evaluated_candidates AS (
    SELECT
      br.booking_reference,
      br.booking_type,
      br.experience_id,
      br.experience_title,
      br.target_date,
      br.departure_date,
      br.nights,
      br.status,
      br.adults,
      br.children,
      br.customer_name,
      br.created_at,
      public.safe_parse_iso_date(br.target_date) AS arrival_date,
      public.safe_parse_iso_date(br.departure_date) AS parsed_departure_date,
      CASE
        WHEN br.booking_type = 'overnight' THEN
          CASE
            WHEN public.safe_parse_iso_date(br.target_date) IS NULL THEN NULL::date
            WHEN public.safe_parse_iso_date(br.departure_date) IS NOT NULL
              AND public.safe_parse_iso_date(br.departure_date) >= public.safe_parse_iso_date(br.target_date)
              THEN public.safe_parse_iso_date(br.departure_date)
            WHEN trim(COALESCE(br.nights, '')) ~ '^\d+$'
              AND (trim(br.nights))::integer BETWEEN 1 AND 30
              THEN (public.safe_parse_iso_date(br.target_date) + (trim(br.nights))::integer)
            ELSE public.safe_parse_iso_date(br.target_date)
          END
        ELSE public.safe_parse_iso_date(br.target_date)
      END AS effective_end_date,
      CASE
        WHEN np.pkg_id IS NULL THEN 'scope_wide'
        WHEN NULLIF(trim(COALESCE(br.experience_id, '')), '') IS NOT NULL THEN 'exact_package_id'
        ELSE 'title_heuristic'
      END AS match_confidence,
      (
        np.pkg_id IS NOT NULL
        AND NULLIF(trim(COALESCE(br.experience_id, '')), '') IS NULL
      ) AS is_uncertain_match,
      (
        br.booking_type = 'overnight'
        AND public.safe_parse_iso_date(br.target_date) IS NOT NULL
        AND (
          public.safe_parse_iso_date(br.departure_date) IS NULL
          OR public.safe_parse_iso_date(br.departure_date) < public.safe_parse_iso_date(br.target_date)
        )
      ) AS missing_explicit_departure_date
    FROM public.booking_requests br
    CROSS JOIN normalized_params np
    WHERE np.start_date IS NOT NULL
      AND np.end_date IS NOT NULL
      AND np.start_date <= np.end_date
      AND np.scope IN ('all', 'day-tour', 'overnight')
      AND br.status NOT IN ('cancelled', 'unavailable')
      AND br.booking_type IN ('day-trip', 'overnight')
      AND (
        np.scope = 'all'
        OR (np.scope = 'day-tour' AND br.booking_type = 'day-trip')
        OR (np.scope = 'overnight' AND br.booking_type = 'overnight')
      )
      AND (
        np.pkg_id IS NULL
        OR (
          NULLIF(trim(COALESCE(br.experience_id, '')), '') IS NOT NULL
          AND trim(br.experience_id) = np.pkg_id
        )
        OR (
          NULLIF(trim(COALESCE(br.experience_id, '')), '') IS NULL
          AND (
            lower(COALESCE(br.experience_title, '')) LIKE '%' || lower(replace(np.pkg_id, '-', ' ')) || '%'
            OR (
              np.pkg_id = 'day-tour-panama-city'
              AND br.booking_type = 'day-trip'
              AND lower(COALESCE(br.experience_title, '')) NOT LIKE '%cart%'
              AND lower(COALESCE(br.experience_title, '')) NOT LIKE '%port%'
            )
            OR (
              np.pkg_id = 'day-tour-port'
              AND br.booking_type = 'day-trip'
              AND (
                lower(COALESCE(br.experience_title, '')) LIKE '%cart%'
                OR lower(COALESCE(br.experience_title, '')) LIKE '%port%'
              )
            )
          )
        )
      )
  ),
  matched_all AS (
    SELECT ec.*
    FROM evaluated_candidates ec
    CROSS JOIN normalized_params np
    WHERE ec.arrival_date IS NOT NULL
      AND ec.effective_end_date IS NOT NULL
      AND daterange(ec.arrival_date, ec.effective_end_date, '[]') && daterange(np.start_date, np.end_date, '[]')
  ),
  matched_display AS (
    SELECT
      booking_reference,
      booking_type,
      experience_id,
      experience_title,
      target_date,
      departure_date,
      nights,
      status,
      adults,
      children,
      customer_name,
      created_at,
      match_confidence,
      is_uncertain_match,
      missing_explicit_departure_date
    FROM matched_all
    ORDER BY arrival_date ASC, created_at ASC
    LIMIT 200
  )
  SELECT jsonb_build_object(
    'affectedCount', (SELECT COUNT(*) FROM matched_all),
    'displayedCount', (SELECT COUNT(*) FROM matched_display),
    'truncated', ((SELECT COUNT(*) FROM matched_all) > 200),
    'uncertainMatchCount', (SELECT COUNT(*) FROM matched_all WHERE is_uncertain_match),
    'overnightMissingExplicitDepartureCount', (SELECT COUNT(*) FROM matched_all WHERE missing_explicit_departure_date),
    'affectedBookings', COALESCE((SELECT jsonb_agg(to_jsonb(matched_display)) FROM matched_display), '[]'::jsonb),
    'flexibleDateOvernightCountExcluded', (
      SELECT COUNT(*)
      FROM public.booking_requests br
      WHERE br.status NOT IN ('cancelled', 'unavailable')
        AND br.booking_type = 'overnight'
        AND COALESCE(trim(br.target_date), '') = ''
    ),
    'unparseableDateCountExcluded', (
      SELECT COUNT(*)
      FROM public.booking_requests br
      WHERE br.status NOT IN ('cancelled', 'unavailable')
        AND br.booking_type IN ('day-trip', 'overnight')
        AND COALESCE(trim(br.target_date), '') <> ''
        AND public.safe_parse_iso_date(br.target_date) IS NULL
    )
  );
$$;

REVOKE ALL ON FUNCTION public.find_affected_bookings_for_blackout(DATE, DATE, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_affected_bookings_for_blackout(DATE, DATE, TEXT, TEXT) TO service_role;

-- 11. Safe Initial Seed (All Optional New Restrictions Disabled By Default)
INSERT INTO public.booking_rules_metadata (
  id,
  timezone,
  version_number,
  config_version
) VALUES (
  'global',
  'America/Panama',
  1,
  '2026.12.v1'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.booking_rule_settings (
  scope,
  package_id,
  allow_same_day_booking,
  cutoff_enabled,
  daily_cutoff_time_panama,
  min_advance_notice_enabled,
  min_advance_notice_days,
  max_passengers_enabled,
  max_passengers_per_booking,
  large_group_threshold,
  blocked_days_of_week,
  is_active
) VALUES
  ('all', NULL, true, false, NULL, false, 0, false, NULL, NULL, ARRAY[]::INTEGER[], true),
  ('day-tour', NULL, false, false, NULL, false, 0, false, NULL, NULL, ARRAY[]::INTEGER[], true),
  ('overnight', NULL, true, false, NULL, false, 0, false, NULL, NULL, ARRAY[]::INTEGER[], true)
ON CONFLICT DO NOTHING;

COMMIT;
