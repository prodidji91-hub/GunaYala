-- ==============================================================================
-- GUNA YALA PANAMA TRAVEL — PHASE 3.2A / 3.2D.2A PERSISTENT SEASONAL PRICING FOUNDATION
-- Migration Date: 2026-12-02
-- Version: 20261202_seasonal_pricing_foundation.sql
-- Execution Order: 1 of 2 (Must run BEFORE 20261203_booking_rules_foundation.sql)
-- Purpose:
--   1. Verify required Phase 1/2 tables (`quotation_admins`, `booking_requests`,
--      `payment_transactions` schema) and `btree_gist` availability read-only
--      without altering any existing business or payment table definitions.
--   2. Create persistent configuration table `public.seasonal_pricing_config`
--      with integer-cent pricing, fixed 7.00% ITBMS protection for
--      `day-tour-panama-city`, locked $69.00 / 0% protection for `day-tour-port`,
--      and optimistic concurrency versioning.
--   3. Create persistent period table `public.seasonal_pricing_periods` with
--      bilingual labels, inclusive DATE bounds, active/inactive flag, and
--      DEFERRABLE GiST exclusion constraint preventing overlapping active ranges.
--   4. Create `public.seasonal_pricing_audit_logs` for administrative audit trails.
--   5. Enforce strict least-privilege permissions: ZERO anon raw table access,
--      SELECT-only RLS for verified `is_quotation_admin()` admins, and all writes
--      routed through SECURITY DEFINER RPC executed solely by `service_role`.
--   6. Provide customer-safe `public.get_published_seasonal_pricing()` RPC and
--      hardened `public.save_seasonal_pricing_atomic(...)` with explicit period
--      deletion identifiers, ownership verification, and active past/current guard.
--   7. Seed confirmed initial rates & high-season windows idempotently without
--      ever overwriting administrator-modified configuration.
--
-- IMPORTANT SAFETY RULE:
--   DO NOT EXECUTE AGAINST PRODUCTION DATABASE AUTOMATICALLY.
--   REVIEW AND APPLY MANUALLY DURING AUTHORIZED SUPABASE PROVISIONING.
-- ==============================================================================

BEGIN;

-- 0. Read-Only Prerequisite Dependency & Payment Schema Verification
DO $$
BEGIN
  IF to_regclass('public.quotation_admins') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.quotation_admins table must exist before applying 20261202_seasonal_pricing_foundation.sql.';
  END IF;

  IF to_regprocedure('public.is_quotation_admin()') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.is_quotation_admin() function must exist before applying 20261202_seasonal_pricing_foundation.sql.';
  END IF;

  IF to_regclass('public.booking_requests') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.booking_requests table must exist before applying 20261202_seasonal_pricing_foundation.sql.';
  END IF;

  IF to_regclass('public.payment_transactions') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.payment_transactions table must exist before applying 20261202_seasonal_pricing_foundation.sql.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payment_transactions'
      AND column_name = 'audit_metadata'
      AND udt_name = 'jsonb'
  ) THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.payment_transactions.audit_metadata (jsonb) column is required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payment_transactions'
      AND column_name = 'amount_in_cents'
      AND data_type = 'integer'
  ) THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: public.payment_transactions.amount_in_cents (integer) column is required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_available_extensions
    WHERE name = 'btree_gist'
  ) THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: PostgreSQL extension btree_gist must be available before applying 20261202_seasonal_pricing_foundation.sql.';
  END IF;
END $$;

-- 1. Required Extension for Non-Overlapping Active Date Ranges
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 2. Package Seasonal Pricing Configuration Table
CREATE TABLE IF NOT EXISTS public.seasonal_pricing_config (
  package_id TEXT PRIMARY KEY CHECK (package_id IN ('day-tour-panama-city', 'day-tour-port')),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  normal_rate_cents INTEGER NOT NULL CHECK (normal_rate_cents >= 100 AND normal_rate_cents <= 10000000),
  high_rate_cents INTEGER NOT NULL CHECK (high_rate_cents >= 100 AND high_rate_cents <= 10000000),
  tax_percent NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (tax_percent >= 0 AND tax_percent <= 100),
  supports_seasonal_pricing BOOLEAN NOT NULL DEFAULT false,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  config_version TEXT NOT NULL DEFAULT '2026.12.v1' CHECK (char_length(trim(config_version)) BETWEEN 1 AND 64),
  updated_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_seasonal_pricing_pkg_domain CHECK (
    (package_id = 'day-tour-panama-city' AND tax_percent = 7.00 AND supports_seasonal_pricing = true)
    OR (package_id = 'day-tour-port' AND normal_rate_cents = 6900 AND high_rate_cents = 6900 AND tax_percent = 0.00 AND supports_seasonal_pricing = false)
  )
);

-- Ensure domain constraint exists idempotently if table pre-existed
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_seasonal_pricing_pkg_domain'
      AND conrelid = 'public.seasonal_pricing_config'::regclass
  ) THEN
    ALTER TABLE public.seasonal_pricing_config
      ADD CONSTRAINT chk_seasonal_pricing_pkg_domain CHECK (
        (package_id = 'day-tour-panama-city' AND tax_percent = 7.00 AND supports_seasonal_pricing = true)
        OR (package_id = 'day-tour-port' AND normal_rate_cents = 6900 AND high_rate_cents = 6900 AND tax_percent = 0.00 AND supports_seasonal_pricing = false)
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_seasonal_pricing_config_updated_at
  ON public.seasonal_pricing_config(updated_at DESC);

-- 3. Seasonal High-Season Periods Table
CREATE TABLE IF NOT EXISTS public.seasonal_pricing_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id TEXT NOT NULL REFERENCES public.seasonal_pricing_config(package_id) ON DELETE CASCADE,
  period_key TEXT,
  name_en TEXT NOT NULL CHECK (char_length(trim(name_en)) BETWEEN 1 AND 120),
  name_es TEXT NOT NULL CHECK (char_length(trim(name_es)) BETWEEN 1 AND 120),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_seasonal_period_date_order CHECK (start_date <= end_date),
  CONSTRAINT uq_seasonal_period_package_key UNIQUE (package_id, period_key)
);

-- Prevent overlapping active seasonal periods for the same package (inclusive bounds []),
-- configured DEFERRABLE INITIALLY DEFERRED so multi-period swaps inside save_seasonal_pricing_atomic
-- do not raise mid-loop false conflicts before final immediate constraint verification.
DO $$
DECLARE
  v_condeferrable BOOLEAN;
BEGIN
  SELECT condeferrable INTO v_condeferrable
  FROM pg_constraint
  WHERE conname = 'excl_no_overlapping_active_seasonal_periods'
    AND conrelid = 'public.seasonal_pricing_periods'::regclass;

  IF FOUND AND NOT COALESCE(v_condeferrable, false) THEN
    ALTER TABLE public.seasonal_pricing_periods
      DROP CONSTRAINT excl_no_overlapping_active_seasonal_periods;
    v_condeferrable := NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'excl_no_overlapping_active_seasonal_periods'
      AND conrelid = 'public.seasonal_pricing_periods'::regclass
  ) THEN
    ALTER TABLE public.seasonal_pricing_periods
      ADD CONSTRAINT excl_no_overlapping_active_seasonal_periods
      EXCLUDE USING gist (
        package_id WITH =,
        daterange(start_date, end_date, '[]') WITH &&
      )
      WHERE (is_active = true)
      DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_seasonal_periods_pkg_active_dates
  ON public.seasonal_pricing_periods(package_id, is_active, start_date, end_date);

-- 4. Administrative Audit Log Table for Seasonal Pricing Changes
CREATE TABLE IF NOT EXISTS public.seasonal_pricing_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id TEXT NOT NULL REFERENCES public.seasonal_pricing_config(package_id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (
    action IN (
      'seed_initial',
      'update_rates',
      'create_period',
      'update_period',
      'toggle_period',
      'delete_period',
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

CREATE INDEX IF NOT EXISTS idx_seasonal_audit_pkg_created
  ON public.seasonal_pricing_audit_logs(package_id, created_at DESC);

-- 5. Automatic updated_at Triggers
CREATE OR REPLACE FUNCTION public.update_seasonal_pricing_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seasonal_pricing_config_updated ON public.seasonal_pricing_config;
CREATE TRIGGER trg_seasonal_pricing_config_updated
  BEFORE UPDATE ON public.seasonal_pricing_config
  FOR EACH ROW
  EXECUTE FUNCTION public.update_seasonal_pricing_timestamp();

DROP TRIGGER IF EXISTS trg_seasonal_pricing_periods_updated ON public.seasonal_pricing_periods;
CREATE TRIGGER trg_seasonal_pricing_periods_updated
  BEFORE UPDATE ON public.seasonal_pricing_periods
  FOR EACH ROW
  EXECUTE FUNCTION public.update_seasonal_pricing_timestamp();

-- 6. Row-Level Security (RLS) & Strict Least-Privilege Write Boundary
-- Raw tables restrict direct access:
--   - Anonymous users have ZERO direct privileges on raw tables.
--   - Authenticated admins verified via public.is_quotation_admin() have SELECT-only access
--     (direct INSERT/UPDATE/DELETE/TRUNCATE are revoked to prevent bypassing API, optimistic locking, and audit logs).
--   - All writes happen exclusively through authenticated Netlify Functions invoking `service_role` RPCs.
ALTER TABLE public.seasonal_pricing_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasonal_pricing_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasonal_pricing_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.seasonal_pricing_config FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.seasonal_pricing_periods FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.seasonal_pricing_audit_logs FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.seasonal_pricing_config TO authenticated;
GRANT SELECT ON public.seasonal_pricing_periods TO authenticated;
GRANT SELECT ON public.seasonal_pricing_audit_logs TO authenticated;

GRANT ALL ON public.seasonal_pricing_config TO service_role;
GRANT ALL ON public.seasonal_pricing_periods TO service_role;
GRANT ALL ON public.seasonal_pricing_audit_logs TO service_role;

-- Admin SELECT-only Policies & Service Role Policies (idempotent via DROP POLICY IF EXISTS)
DROP POLICY IF EXISTS "Admins can manage seasonal pricing config" ON public.seasonal_pricing_config;
DROP POLICY IF EXISTS "Admins can view seasonal pricing config" ON public.seasonal_pricing_config;
CREATE POLICY "Admins can view seasonal pricing config"
  ON public.seasonal_pricing_config
  FOR SELECT
  TO authenticated
  USING (public.is_quotation_admin());

DROP POLICY IF EXISTS "Service role full access on seasonal pricing config" ON public.seasonal_pricing_config;
CREATE POLICY "Service role full access on seasonal pricing config"
  ON public.seasonal_pricing_config
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Admins can manage seasonal pricing periods" ON public.seasonal_pricing_periods;
DROP POLICY IF EXISTS "Admins can view seasonal pricing periods" ON public.seasonal_pricing_periods;
CREATE POLICY "Admins can view seasonal pricing periods"
  ON public.seasonal_pricing_periods
  FOR SELECT
  TO authenticated
  USING (public.is_quotation_admin());

DROP POLICY IF EXISTS "Service role full access on seasonal pricing periods" ON public.seasonal_pricing_periods;
CREATE POLICY "Service role full access on seasonal pricing periods"
  ON public.seasonal_pricing_periods
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Admins can view seasonal pricing audit logs" ON public.seasonal_pricing_audit_logs;
CREATE POLICY "Admins can view seasonal pricing audit logs"
  ON public.seasonal_pricing_audit_logs
  FOR SELECT
  TO authenticated
  USING (public.is_quotation_admin());

DROP POLICY IF EXISTS "Service role full access on seasonal pricing audit logs" ON public.seasonal_pricing_audit_logs;
CREATE POLICY "Service role full access on seasonal pricing audit logs"
  ON public.seasonal_pricing_audit_logs
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 7. Safe Public Read Function (Excludes ALL Internal Administrative Metadata)
CREATE OR REPLACE FUNCTION public.get_published_seasonal_pricing()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'timezone', 'America/Panama',
    'version', COALESCE(
      (
        SELECT c.config_version
        FROM public.seasonal_pricing_config c
        ORDER BY c.updated_at DESC
        LIMIT 1
      ),
      '2026.12.v1'
    ),
    'packages', COALESCE(
      (
        SELECT jsonb_object_agg(
          c.package_id,
          jsonb_build_object(
            'packageId', c.package_id,
            'currency', c.currency,
            'normalRateDollars', ROUND(c.normal_rate_cents / 100.0, 2),
            'normalRateCents', c.normal_rate_cents,
            'highRateDollars', ROUND(c.high_rate_cents / 100.0, 2),
            'highRateCents', c.high_rate_cents,
            'taxPercent', c.tax_percent,
            'taxRate', ROUND(c.tax_percent / 100.0, 4),
            'supportsSeasonalPricing', c.supports_seasonal_pricing,
            'versionNumber', c.version_number,
            'configVersion', c.config_version,
            'periods', COALESCE(
              (
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'id', p.id::text,
                    'name', jsonb_build_object('en', p.name_en, 'es', p.name_es),
                    'startDate', to_char(p.start_date, 'YYYY-MM-DD'),
                    'endDate', to_char(p.end_date, 'YYYY-MM-DD'),
                    'isActive', p.is_active
                  )
                  ORDER BY p.start_date ASC, p.created_at ASC
                )
                FROM public.seasonal_pricing_periods p
                WHERE p.package_id = c.package_id
              ),
              '[]'::jsonb
            )
          )
        )
        FROM public.seasonal_pricing_config c
      ),
      '{}'::jsonb
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_published_seasonal_pricing() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_published_seasonal_pricing() TO anon, authenticated, service_role;

-- 8. Atomic Administrative Mutation RPC with Optimistic Version Check,
--    Explicit Period Deletions, Ownership Enforcement, and Fixed Tax Protection
DROP FUNCTION IF EXISTS public.save_seasonal_pricing_atomic(TEXT, INTEGER, INTEGER, INTEGER, NUMERIC, BOOLEAN, JSONB, TEXT, UUID, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.save_seasonal_pricing_atomic(TEXT, INTEGER, INTEGER, INTEGER, NUMERIC, BOOLEAN, JSONB, TEXT, UUID, TEXT, BOOLEAN, UUID[]);

CREATE OR REPLACE FUNCTION public.save_seasonal_pricing_atomic(
  p_package_id TEXT,
  p_expected_version_number INTEGER,
  p_normal_rate_cents INTEGER,
  p_high_rate_cents INTEGER,
  p_tax_percent NUMERIC,
  p_supports_seasonal_pricing BOOLEAN,
  p_periods JSONB,
  p_action TEXT,
  p_admin_user_id UUID,
  p_admin_email TEXT,
  p_confirm_clear_periods BOOLEAN DEFAULT false,
  p_delete_period_ids UUID[] DEFAULT ARRAY[]::UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pkg_id TEXT;
  v_existing public.seasonal_pricing_config%ROWTYPE;
  v_prev_periods JSONB;
  v_new_periods JSONB;
  v_new_version_number INTEGER;
  v_new_config_version TEXT;
  v_item JSONB;
  v_raw_id TEXT;
  v_period_id UUID;
  v_owner_pkg_id TEXT;
  v_upsert_ids UUID[] := ARRAY[]::UUID[];
  v_delete_ids UUID[] := ARRAY[]::UUID[];
  v_del_id UUID;
  v_del_row public.seasonal_pricing_periods%ROWTYPE;
  v_existing_period_count INTEGER := 0;
  v_panama_today DATE := (NOW() AT TIME ZONE 'America/Panama')::date;
  v_name_en TEXT;
  v_name_es TEXT;
  v_start_str TEXT;
  v_end_str TEXT;
  v_start_date DATE;
  v_end_date DATE;
BEGIN
  v_pkg_id := NULLIF(trim(COALESCE(p_package_id, '')), '');
  IF v_pkg_id IS NULL THEN
    RAISE EXCEPTION 'Package ID is required.';
  END IF;

  -- Strictly restrict editable seasonal pricing to Panama City Day Tour; protect Port ($69/0%), Overnight & Sailing
  IF v_pkg_id <> 'day-tour-panama-city' THEN
    RAISE EXCEPTION 'PROTECTED_PACKAGE: Package "%" cannot be modified through seasonal pricing.', v_pkg_id;
  END IF;

  IF p_normal_rate_cents IS NULL OR p_normal_rate_cents < 100 OR p_normal_rate_cents > 10000000 THEN
    RAISE EXCEPTION 'Normal rate must be between 100 integer cents ($1.00) and 10,000,000 cents ($100,000.00 USD).';
  END IF;

  IF p_high_rate_cents IS NULL OR p_high_rate_cents < 100 OR p_high_rate_cents > 10000000 THEN
    RAISE EXCEPTION 'High-season rate must be between 100 integer cents ($1.00) and 10,000,000 cents ($100,000.00 USD).';
  END IF;

  -- Fixed 7.00% ITBMS protection for day-tour-panama-city
  IF p_tax_percent IS NULL OR p_tax_percent <> 7.00 THEN
    RAISE EXCEPTION 'PROTECTED_TAX_CONFIG: Tax percentage for day-tour-panama-city is protected at 7.00%% ITBMS.';
  END IF;

  IF p_supports_seasonal_pricing IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'PROTECTED_SEASONAL_FLAG: day-tour-panama-city must keep supports_seasonal_pricing = true.';
  END IF;

  -- Lock package row for atomic update
  SELECT * INTO v_existing
  FROM public.seasonal_pricing_config
  WHERE package_id = v_pkg_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Seasonal pricing configuration for package "%" not found.', v_pkg_id;
  END IF;

  IF p_expected_version_number IS NULL OR v_existing.version_number <> p_expected_version_number THEN
    RAISE EXCEPTION 'VERSION_CONFLICT: Expected version %, current version is %.',
      COALESCE(p_expected_version_number::text, 'NULL'),
      v_existing.version_number;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', id::text,
        'name_en', name_en,
        'name_es', name_es,
        'start_date', to_char(start_date, 'YYYY-MM-DD'),
        'end_date', to_char(end_date, 'YYYY-MM-DD'),
        'is_active', is_active
      )
      ORDER BY start_date ASC, created_at ASC
    ),
    '[]'::jsonb
  ) INTO v_prev_periods
  FROM public.seasonal_pricing_periods
  WHERE package_id = v_existing.package_id;

  v_new_version_number := v_existing.version_number + 1;
  v_new_config_version := to_char(NOW() AT TIME ZONE 'America/Panama', 'YYYY.MM') || '.v' || v_new_version_number::text;

  UPDATE public.seasonal_pricing_config
  SET
    normal_rate_cents = p_normal_rate_cents,
    high_rate_cents = p_high_rate_cents,
    tax_percent = 7.00,
    supports_seasonal_pricing = true,
    version_number = v_new_version_number,
    config_version = v_new_config_version,
    updated_by_user_id = p_admin_user_id,
    updated_by_email = p_admin_email,
    updated_at = NOW()
  WHERE package_id = v_existing.package_id;

  -- 8A. Validate & process explicit period deletions (p_delete_period_ids)
  IF p_delete_period_ids IS NOT NULL AND cardinality(p_delete_period_ids) > 0 THEN
    FOREACH v_del_id IN ARRAY p_delete_period_ids
    LOOP
      IF v_del_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_DELETE_PERIOD_ID: NULL UUID is not permitted in p_delete_period_ids.';
      END IF;
      IF v_del_id = ANY(v_delete_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_DELETE_PERIOD_ID: Duplicate UUID "%" in p_delete_period_ids.', v_del_id;
      END IF;

      SELECT * INTO v_del_row
      FROM public.seasonal_pricing_periods
      WHERE id = v_del_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'DELETE_TARGET_NOT_FOUND: Seasonal period "%" does not exist.', v_del_id;
      END IF;

      IF v_del_row.package_id <> v_existing.package_id THEN
        RAISE EXCEPTION 'PERIOD_OWNERSHIP_VIOLATION: Seasonal period "%" does not belong to package "%".',
          v_del_id, v_existing.package_id;
      END IF;

      IF v_del_row.is_active AND v_del_row.start_date <= v_panama_today THEN
        RAISE EXCEPTION 'ACTIVE_PAST_OR_CURRENT_PERIOD_DELETE_FORBIDDEN: Active past or current period "%" (% to %) cannot be deleted; deactivate it first.',
          v_del_id, v_del_row.start_date, v_del_row.end_date;
      END IF;

      v_delete_ids := array_append(v_delete_ids, v_del_id);
    END LOOP;

    DELETE FROM public.seasonal_pricing_periods
    WHERE package_id = v_existing.package_id
      AND id = ANY(v_delete_ids);
  END IF;

  -- 8B. Targeted upserts (omitted rows in non-empty p_periods are NEVER deleted silently)
  IF p_periods IS NOT NULL THEN
    IF jsonb_typeof(p_periods) <> 'array' THEN
      RAISE EXCEPTION 'p_periods must be a JSON array.';
    END IF;

    SELECT COUNT(*) INTO v_existing_period_count
    FROM public.seasonal_pricing_periods
    WHERE package_id = v_existing.package_id;

    IF jsonb_array_length(p_periods) = 0 THEN
      IF v_existing_period_count > 0 THEN
        IF NOT COALESCE(p_confirm_clear_periods, false) THEN
          RAISE EXCEPTION 'CONFIRM_CLEAR_PERIODS_REQUIRED: Explicit confirmation is required to clear all seasonal periods.';
        END IF;

        IF EXISTS (
          SELECT 1
          FROM public.seasonal_pricing_periods
          WHERE package_id = v_existing.package_id
            AND is_active = true
            AND start_date <= v_panama_today
        ) THEN
          RAISE EXCEPTION 'ACTIVE_PAST_OR_CURRENT_PERIOD_DELETE_FORBIDDEN: Cannot clear active past or current periods; deactivate them first.';
        END IF;

        DELETE FROM public.seasonal_pricing_periods
        WHERE package_id = v_existing.package_id
          AND COALESCE(p_confirm_clear_periods, false) = true;
      END IF;
    ELSE
      FOR v_item IN SELECT * FROM jsonb_array_elements(p_periods)
      LOOP
        IF jsonb_typeof(v_item) <> 'object' THEN
          RAISE EXCEPTION 'INVALID_PERIOD_ITEM: Each period item must be a JSON object.';
        END IF;

        v_raw_id := NULLIF(trim(COALESCE(v_item->>'id', '')), '');
        IF v_raw_id IS NOT NULL THEN
          IF v_raw_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            RAISE EXCEPTION 'INVALID_PERIOD_UUID: Period ID "%" is not a valid UUID.', v_raw_id;
          END IF;
          v_period_id := v_raw_id::uuid;

          IF v_period_id = ANY(v_upsert_ids) THEN
            RAISE EXCEPTION 'DUPLICATE_PERIOD_ID: Duplicate period ID "%" in p_periods.', v_period_id;
          END IF;

          IF v_period_id = ANY(v_delete_ids) THEN
            RAISE EXCEPTION 'CONFLICTING_PERIOD_MUTATION: Period ID "%" cannot be both deleted and upserted.', v_period_id;
          END IF;

          SELECT package_id INTO v_owner_pkg_id
          FROM public.seasonal_pricing_periods
          WHERE id = v_period_id;

          IF FOUND AND v_owner_pkg_id <> v_existing.package_id THEN
            RAISE EXCEPTION 'PERIOD_OWNERSHIP_VIOLATION: Period "%" belongs to package "%", not "%".',
              v_period_id, v_owner_pkg_id, v_existing.package_id;
          END IF;
        ELSE
          v_period_id := gen_random_uuid();
        END IF;

        v_upsert_ids := array_append(v_upsert_ids, v_period_id);

        v_name_en := trim(COALESCE(v_item->'name'->>'en', v_item->>'nameEn', ''));
        v_name_es := trim(COALESCE(v_item->'name'->>'es', v_item->>'nameEs', ''));
        IF char_length(v_name_en) NOT BETWEEN 1 AND 120 OR char_length(v_name_es) NOT BETWEEN 1 AND 120 THEN
          RAISE EXCEPTION 'INVALID_PERIOD_NAMES: Period must provide non-empty EN and ES names (max 120 chars).';
        END IF;

        v_start_str := trim(COALESCE(v_item->>'startDate', ''));
        v_end_str := trim(COALESCE(v_item->>'endDate', ''));
        IF v_start_str !~ '^\d{4}-\d{2}-\d{2}$' OR v_end_str !~ '^\d{4}-\d{2}-\d{2}$' THEN
          RAISE EXCEPTION 'INVALID_PERIOD_DATE: Period startDate/endDate must use YYYY-MM-DD format.';
        END IF;

        v_start_date := to_date(v_start_str, 'YYYY-MM-DD');
        v_end_date := to_date(v_end_str, 'YYYY-MM-DD');
        IF to_char(v_start_date, 'YYYY-MM-DD') <> v_start_str OR to_char(v_end_date, 'YYYY-MM-DD') <> v_end_str THEN
          RAISE EXCEPTION 'INVALID_PERIOD_DATE: Non-existent calendar date in seasonal period (% to %).', v_start_str, v_end_str;
        END IF;
        IF v_start_date > v_end_date THEN
          RAISE EXCEPTION 'INVALID_PERIOD_DATE_ORDER: startDate (%) cannot be after endDate (%).', v_start_str, v_end_str;
        END IF;

        INSERT INTO public.seasonal_pricing_periods (
          id,
          package_id,
          period_key,
          name_en,
          name_es,
          start_date,
          end_date,
          is_active,
          updated_by_user_id
        ) VALUES (
          v_period_id,
          v_existing.package_id,
          NULLIF(trim(COALESCE(v_item->>'periodKey', '')), ''),
          v_name_en,
          v_name_es,
          v_start_date,
          v_end_date,
          COALESCE((v_item->>'isActive')::boolean, true),
          p_admin_user_id
        )
        ON CONFLICT (id) DO UPDATE SET
          period_key = EXCLUDED.period_key,
          name_en = EXCLUDED.name_en,
          name_es = EXCLUDED.name_es,
          start_date = EXCLUDED.start_date,
          end_date = EXCLUDED.end_date,
          is_active = EXCLUDED.is_active,
          updated_by_user_id = EXCLUDED.updated_by_user_id,
          updated_at = NOW()
        WHERE public.seasonal_pricing_periods.package_id = EXCLUDED.package_id;
      END LOOP;
    END IF;
  END IF;

  -- Enforce overlap exclusion check immediately inside the RPC after all swaps/upserts/deletes
  SET CONSTRAINTS excl_no_overlapping_active_seasonal_periods IMMEDIATE;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', id::text,
        'name_en', name_en,
        'name_es', name_es,
        'start_date', to_char(start_date, 'YYYY-MM-DD'),
        'end_date', to_char(end_date, 'YYYY-MM-DD'),
        'is_active', is_active
      )
      ORDER BY start_date ASC, created_at ASC
    ),
    '[]'::jsonb
  ) INTO v_new_periods
  FROM public.seasonal_pricing_periods
  WHERE package_id = v_existing.package_id;

  INSERT INTO public.seasonal_pricing_audit_logs (
    package_id,
    action,
    version_number,
    config_version,
    previous_snapshot,
    new_snapshot,
    admin_user_id,
    admin_email
  ) VALUES (
    v_existing.package_id,
    COALESCE(NULLIF(trim(p_action), ''), 'atomic_update'),
    v_new_version_number,
    v_new_config_version,
    jsonb_build_object(
      'normalRateCents', v_existing.normal_rate_cents,
      'highRateCents', v_existing.high_rate_cents,
      'taxPercent', v_existing.tax_percent,
      'supportsSeasonalPricing', v_existing.supports_seasonal_pricing,
      'versionNumber', v_existing.version_number,
      'periods', v_prev_periods
    ),
    jsonb_build_object(
      'normalRateCents', p_normal_rate_cents,
      'highRateCents', p_high_rate_cents,
      'taxPercent', 7.00,
      'supportsSeasonalPricing', true,
      'versionNumber', v_new_version_number,
      'periods', v_new_periods
    ),
    p_admin_user_id,
    p_admin_email
  );

  RETURN jsonb_build_object(
    'success', true,
    'packageId', v_existing.package_id,
    'versionNumber', v_new_version_number,
    'configVersion', v_new_config_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_seasonal_pricing_atomic(TEXT, INTEGER, INTEGER, INTEGER, NUMERIC, BOOLEAN, JSONB, TEXT, UUID, TEXT, BOOLEAN, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_seasonal_pricing_atomic(TEXT, INTEGER, INTEGER, INTEGER, NUMERIC, BOOLEAN, JSONB, TEXT, UUID, TEXT, BOOLEAN, UUID[]) TO service_role;

-- 9. Idempotent Initial Seed (Confirmed by Petra — NEVER overwrites modified admin settings)
INSERT INTO public.seasonal_pricing_config (
  package_id,
  currency,
  normal_rate_cents,
  high_rate_cents,
  tax_percent,
  supports_seasonal_pricing,
  version_number,
  config_version
) VALUES
  ('day-tour-panama-city', 'USD', 14500, 14900, 7.00, true, 1, '2026.12.v1'),
  ('day-tour-port', 'USD', 6900, 6900, 0.00, false, 1, '2026.12.v1')
ON CONFLICT (package_id) DO NOTHING;

-- Seed the 4 confirmed high-season periods ONLY if day-tour-panama-city is still unmodified at version 1 and has 0 rows
DO $$
DECLARE
  v_pkg_version INTEGER;
  v_pkg_mod_by UUID;
  v_existing_count INTEGER;
BEGIN
  SELECT version_number, updated_by_user_id
  INTO v_pkg_version, v_pkg_mod_by
  FROM public.seasonal_pricing_config
  WHERE package_id = 'day-tour-panama-city';

  SELECT COUNT(*) INTO v_existing_count
  FROM public.seasonal_pricing_periods
  WHERE package_id = 'day-tour-panama-city';

  IF v_pkg_version = 1 AND v_pkg_mod_by IS NULL AND v_existing_count = 0 THEN
    INSERT INTO public.seasonal_pricing_periods (
      package_id, period_key, name_en, name_es, start_date, end_date, is_active
    ) VALUES
      ('day-tour-panama-city', 'christmas-new-year-2026-2027', 'Christmas and New Year', 'Navidad y Año Nuevo', '2026-12-20', '2027-01-05', true),
      ('day-tour-panama-city', 'carnival-2027', 'Carnival', 'Carnavales', '2027-02-06', '2027-02-09', true),
      ('day-tour-panama-city', 'semana-santa-2027', 'Semana Santa', 'Semana Santa', '2027-03-21', '2027-03-28', true),
      ('day-tour-panama-city', 'christmas-new-year-2027-2028', 'Christmas and New Year', 'Navidad y Año Nuevo', '2027-12-20', '2028-01-05', true)
    ON CONFLICT (package_id, period_key) DO NOTHING;
  END IF;
END $$;

COMMIT;
