-- ============================================================================
-- fix177 — a seat charge outlives the login or driver it was charged for
-- ----------------------------------------------------------------------------
-- A seat beyond the free ones is charged for ONE YEAR when the account or the
-- driver is added (fix174): an unpaid subscriptions row on the login (office
-- seats) or on the driver contact (driver seats). Deactivating the account
-- leaves that row where it is, so it stays on the bill. DELETING it did not:
-- subscriptions.user_account_id and .contact_id both cascade, and Delete
-- Driver (fix138) and Retired Contacts (fix151) remove the contact's
-- subscriptions on purpose — so a seat added and deleted a week later simply
-- vanished from what the office owes. The rule (decided 26 Nov 2026): a seat
-- is a year's charge whatever happens to the account afterwards.
--
-- WHAT THIS ADDS
--   seat_charges_cancelled   a copy of every seat charge at the moment it is
--                            deleted, by whatever route — the subscription
--                            itself, its login, or its contact. The whole row
--                            is kept (sub), with who it was for (holder_name,
--                            holder_role) and whether it was a hidden test
--                            account then (is_hidden).
--   three BEFORE DELETE triggers, on subscriptions, user_accounts and contacts.
--                            The login and contact ones run first, while the
--                            name is still there to copy; the subscriptions one
--                            catches a direct delete. One row per charge
--                            whichever fires (ON CONFLICT on the charge's id).
--   super_admin_update_cancelled_seat()   the super admin records that a
--                            cancelled seat was paid, or hides a test one. The
--                            only write anybody can make to the table.
--
-- A SEAT CHARGE is a subscription with no partner/supplier role
-- (subscription_role IS NULL) that is either on a login with no contact (an
-- office seat) or on a driver contact. Partner and supplier subscriptions are
-- not copied: they are not seats, and are not part of this rule.
--
-- Nothing already deleted can be brought back — this keeps charges from now on.
-- Safe to re-run.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.seat_charges_cancelled (
  id               UUID PRIMARY KEY,              -- the subscription row's own id
  company_id       UUID,
  kind             TEXT NOT NULL CHECK (kind IN ('office', 'driver')),
  holder_name      TEXT,
  holder_role      TEXT,
  sub              JSONB NOT NULL,                -- the whole row as it was
  is_hidden        BOOLEAN NOT NULL DEFAULT FALSE,
  cancelled_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- a payment recorded after the cancellation; the copy in sub stays as it was
  is_paid          BOOLEAN NOT NULL DEFAULT FALSE,
  paid_at          TIMESTAMPTZ,
  payment_reference TEXT,
  paid_recorded_by UUID
);

ALTER TABLE public.seat_charges_cancelled ENABLE ROW LEVEL SECURITY;
-- Read by the app; written only by the triggers and the function below.
DROP POLICY IF EXISTS "anon_read_seat_charges_cancelled" ON public.seat_charges_cancelled;
CREATE POLICY "anon_read_seat_charges_cancelled"
  ON public.seat_charges_cancelled FOR SELECT TO anon, authenticated USING (true);

-- ── the copy ────────────────────────────────────────────────────────────────
-- Given the row and what is known about its holder; does nothing for a row
-- that is not a seat charge. SECURITY DEFINER: the delete runs as the app's
-- anon key, which has no write policy on the table.
CREATE OR REPLACE FUNCTION public._keep_seat_charge(
  s public.subscriptions, p_kind TEXT, p_name TEXT, p_role TEXT, p_hidden BOOLEAN)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF p_kind IS NULL OR s.subscription_role IS NOT NULL THEN RETURN; END IF;
  INSERT INTO seat_charges_cancelled (id, company_id, kind, holder_name, holder_role, sub, is_hidden, is_paid, paid_at, payment_reference)
  VALUES (s.id, s.company_id, p_kind, p_name, p_role, to_jsonb(s),
          COALESCE(s.is_hidden, FALSE) OR COALESCE(p_hidden, FALSE),
          COALESCE(s.is_paid, FALSE), s.paid_at, s.payment_reference)
  ON CONFLICT (id) DO NOTHING;
END;
$$;

-- What a subscription row is, read from whatever still exists.
CREATE OR REPLACE FUNCTION public._seat_charge_of_sub()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_login  public.user_accounts%ROWTYPE;
  v_c      public.contacts%ROWTYPE;
  v_types  TEXT[];
BEGIN
  IF OLD.subscription_role IS NOT NULL THEN RETURN OLD; END IF;
  IF OLD.contact_id IS NULL AND OLD.user_account_id IS NOT NULL THEN
    SELECT * INTO v_login FROM user_accounts WHERE id = OLD.user_account_id;
    -- Gone already (a cascade the login trigger did not see): still a seat.
    IF NOT FOUND OR v_login.role::TEXT IN ('admin', 'senior_call_center', 'call_center') THEN
      PERFORM _keep_seat_charge(OLD, 'office', v_login.username, v_login.role::TEXT, v_login.is_hidden);
    END IF;
  ELSIF OLD.contact_id IS NOT NULL THEN
    SELECT * INTO v_c FROM contacts WHERE id = OLD.contact_id;
    v_types := COALESCE(NULLIF(v_c.contact_types, '{}'), ARRAY[v_c.contact_type::TEXT]);
    IF 'driver' = ANY (v_types) OR OLD.description ILIKE 'Driver seat%' THEN
      PERFORM _keep_seat_charge(OLD, 'driver', trim(concat_ws(' ', v_c.first_name, v_c.last_name)), 'driver', v_c.is_hidden);
    END IF;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_keep_seat_charge ON public.subscriptions;
CREATE TRIGGER trg_keep_seat_charge
  BEFORE DELETE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public._seat_charge_of_sub();

-- A login about to go: its office seats, with its name.
CREATE OR REPLACE FUNCTION public._seat_charges_of_login()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  s public.subscriptions%ROWTYPE;
BEGIN
  IF OLD.role::TEXT NOT IN ('admin', 'senior_call_center', 'call_center') THEN RETURN OLD; END IF;
  FOR s IN SELECT * FROM subscriptions WHERE user_account_id = OLD.id AND contact_id IS NULL LOOP
    PERFORM _keep_seat_charge(s, 'office', OLD.username, OLD.role::TEXT, OLD.is_hidden);
  END LOOP;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_keep_seat_charges ON public.user_accounts;
CREATE TRIGGER trg_keep_seat_charges
  BEFORE DELETE ON public.user_accounts
  FOR EACH ROW EXECUTE FUNCTION public._seat_charges_of_login();

-- A driver about to go: their driver seats, with their name.
CREATE OR REPLACE FUNCTION public._seat_charges_of_contact()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  s public.subscriptions%ROWTYPE;
  v_types TEXT[];
BEGIN
  v_types := COALESCE(NULLIF(OLD.contact_types, '{}'), ARRAY[OLD.contact_type::TEXT]);
  FOR s IN SELECT * FROM subscriptions WHERE contact_id = OLD.id LOOP
    IF 'driver' = ANY (v_types) OR s.description ILIKE 'Driver seat%' THEN
      PERFORM _keep_seat_charge(s, 'driver', trim(concat_ws(' ', OLD.first_name, OLD.last_name)), 'driver', OLD.is_hidden);
    END IF;
  END LOOP;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_keep_seat_charges ON public.contacts;
CREATE TRIGGER trg_keep_seat_charges
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public._seat_charges_of_contact();

-- ── the super admin's corrections ───────────────────────────────────────────
-- Paid or not (with a reference), and hidden or not. NULL leaves that part as
-- it is.
CREATE OR REPLACE FUNCTION public.super_admin_update_cancelled_seat(
  p_actor_id UUID, p_id UUID, p_paid BOOLEAN DEFAULT NULL, p_reference TEXT DEFAULT NULL, p_hidden BOOLEAN DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  PERFORM public._assert_super_admin(p_actor_id);
  UPDATE seat_charges_cancelled SET
    is_paid           = COALESCE(p_paid, is_paid),
    paid_at           = CASE WHEN p_paid IS TRUE AND NOT is_paid THEN NOW() WHEN p_paid IS FALSE THEN NULL ELSE paid_at END,
    payment_reference = CASE WHEN p_paid IS FALSE THEN NULL ELSE COALESCE(NULLIF(trim(p_reference), ''), payment_reference) END,
    paid_recorded_by  = CASE WHEN p_paid IS NOT NULL THEN p_actor_id ELSE paid_recorded_by END,
    is_hidden         = COALESCE(p_hidden, is_hidden)
  WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
END;
$$;
GRANT EXECUTE ON FUNCTION public.super_admin_update_cancelled_seat(UUID, UUID, BOOLEAN, TEXT, BOOLEAN) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ── check ───────────────────────────────────────────────────────────────────
-- Expect: the table, 0 cancelled seats (nothing earlier can be recovered), the
-- three triggers and the function installed.
SELECT 'table' AS what, table_name::TEXT AS detail FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name = 'seat_charges_cancelled'
UNION ALL
SELECT 'cancelled seats kept', (SELECT COUNT(*) FROM seat_charges_cancelled)::TEXT
UNION ALL
SELECT 'trigger', tgname::TEXT || ' on ' || tgrelid::regclass::TEXT FROM pg_trigger
 WHERE tgname IN ('trg_keep_seat_charge', 'trg_keep_seat_charges')
UNION ALL
SELECT 'installed', proname::TEXT FROM pg_proc WHERE proname = 'super_admin_update_cancelled_seat';
