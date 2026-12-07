-- ============================================================================
-- supabase-fix179.sql — a delivery plan always bills to one of ITS OWN
--                       customer's account numbers (7 Dec 2026)
-- ----------------------------------------------------------------------------
-- fix178 let a plan be saved with no account, and when such a plan was charged
-- it fell back to the customer's main account — or, with none, posted a charge
-- with no account number that account_nature_of(NULL) counted as CASH. Cash vs
-- credit follows the account the plan bills to, and an unknown account is not
-- a cash one. Nor did anything check that the account picked belongs to the
-- plan's customer; only the plan form did, by listing that customer's accounts.
--
-- This file:
--   1. fills an empty account on existing plans with the customer's main
--      account (the same default the form and the order trigger use);
--   2. trigger trg_delivery_plans_account — a plan must name an account, the
--      account must belong to the plan's customer, and a NEW plan (or a plan
--      moved to another account) may not use a deactivated account. An empty
--      account on insert is filled with the customer's main account first;
--   3. delivery_plans.sub_account_id becomes NOT NULL, and its foreign key
--      stops emptying itself when the account is deleted (an account a plan
--      bills to cannot be deleted from under it; deleting the CONTACT still
--      works, because the contact's plans go before its accounts — fix151);
--   4. the charge trigger no longer falls back: a plan with no account is
--      refused (PLAN_NO_ACCOUNT) instead of being charged as cash.
--
-- Safe to re-run. The SELECT at the end must show plans_without_account = 0
-- and plans_on_another_customers_account = 0, account_not_null = true,
-- fk_delete_rule = NO ACTION, and both triggers present.
-- ============================================================================

-- ── 1. existing plans: fill an empty account with the customer's main one ──
UPDATE public.delivery_plans p
   SET sub_account_id = (public.contact_default_sub_account(p.customer_id)).id
 WHERE p.sub_account_id IS NULL
   AND (public.contact_default_sub_account(p.customer_id)).id IS NOT NULL;

-- ── 2. the plan's account: present, the customer's own, active when chosen ─
CREATE OR REPLACE FUNCTION public._delivery_plans_account_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  a public.sub_accounts%ROWTYPE;
BEGIN
  IF NEW.sub_account_id IS NULL THEN
    NEW.sub_account_id := (public.contact_default_sub_account(NEW.customer_id)).id;
  END IF;
  IF NEW.sub_account_id IS NULL THEN
    RAISE EXCEPTION 'PLAN_NO_ACCOUNT: this customer has no account number — give them one on their profile first';
  END IF;

  SELECT * INTO a FROM public.sub_accounts WHERE id = NEW.sub_account_id;
  IF a.id IS NULL THEN
    RAISE EXCEPTION 'PLAN_NO_ACCOUNT: the account chosen for this plan does not exist';
  END IF;
  -- Another customer's account would put this customer's plan on somebody
  -- else's statement.
  IF a.contact_id IS DISTINCT FROM NEW.customer_id THEN
    RAISE EXCEPTION 'PLAN_ACCOUNT_NOT_CUSTOMER: a plan bills to one of its own customer''s accounts';
  END IF;
  -- A deactivated account is refused only when it is being CHOSEN. A plan
  -- already on an account that is later switched off keeps working, so
  -- pausing or editing it does not fail on something nobody touched.
  IF a.is_active = FALSE
     AND (TG_OP = 'INSERT' OR NEW.sub_account_id IS DISTINCT FROM OLD.sub_account_id) THEN
    RAISE EXCEPTION 'PLAN_ACCOUNT_INACTIVE: this account is deactivated — choose an active one';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_delivery_plans_account ON public.delivery_plans;
CREATE TRIGGER trg_delivery_plans_account
  BEFORE INSERT OR UPDATE OF sub_account_id, customer_id ON public.delivery_plans
  FOR EACH ROW EXECUTE FUNCTION public._delivery_plans_account_guard();

-- ── 3. NOT NULL, and no silent emptying when an account is deleted ────────
-- Only when every plan has an account by now; otherwise the check below shows
-- which plans still have none (their customer has no account at all) and the
-- column is left nullable rather than the whole file failing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.delivery_plans WHERE sub_account_id IS NULL) THEN
    ALTER TABLE public.delivery_plans ALTER COLUMN sub_account_id SET NOT NULL;
  ELSE
    RAISE NOTICE 'Some plans still have no account — their customers have no account number. Column left nullable.';
  END IF;
END $$;

ALTER TABLE public.delivery_plans DROP CONSTRAINT IF EXISTS delivery_plans_sub_account_id_fkey;
-- NO ACTION, not RESTRICT: it is checked at the end of the statement, so a
-- contact deleted together with its plans and accounts still goes through.
ALTER TABLE public.delivery_plans
  ADD CONSTRAINT delivery_plans_sub_account_id_fkey
  FOREIGN KEY (sub_account_id) REFERENCES public.sub_accounts(id) ON DELETE NO ACTION;

-- ── 4. the charge: from the plan's own account, never a fallback ──────────
-- Same as fix178 except the account lookup.
CREATE OR REPLACE FUNCTION public._delivery_plan_charges_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  p public.delivery_plans%ROWTYPE;
  a public.sub_accounts%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO p FROM public.delivery_plans WHERE id = NEW.plan_id;
    IF p.id IS NULL THEN RAISE EXCEPTION 'PLAN_NOT_FOUND'; END IF;
    -- NULL is not zero: a plan nobody priced is not a free plan.
    IF p.price IS NULL THEN RAISE EXCEPTION 'PLAN_NOT_PRICED: an administrator must set the plan''s price first'; END IF;
    NEW.amount      := p.price;
    NEW.currency    := p.currency;
    NEW.period      := p.period;
    NEW.customer_id := p.customer_id;
    NEW.company_id  := COALESCE(NEW.company_id, p.company_id);
    -- The plan's own account and nothing else. fix178 fell back to the
    -- customer's main account and, with none, charged with no account at all —
    -- which account_nature_of(NULL) reads as Cash. Unknown is not cash.
    SELECT * INTO a FROM public.sub_accounts WHERE id = p.sub_account_id;
    IF a.id IS NULL THEN
      RAISE EXCEPTION 'PLAN_NO_ACCOUNT: this plan has no account number — an administrator must choose one before it is charged';
    END IF;
    NEW.sub_account_id := a.id;
    NEW.account_code   := a.code;
    NEW.account_nature := public.account_nature_of(a.account_type::TEXT);
    NEW.is_void := FALSE; NEW.void_reason := NULL; NEW.voided_at := NULL; NEW.voided_by_name := NULL;
    -- Credit charges are settled on the customer's statement, not one by one.
    IF NEW.account_nature = 'Credit' THEN
      NEW.is_paid := FALSE; NEW.paid_at := NULL;
    END IF;
  ELSE
    IF NEW.plan_id        IS DISTINCT FROM OLD.plan_id
       OR NEW.customer_id    IS DISTINCT FROM OLD.customer_id
       OR NEW.sub_account_id IS DISTINCT FROM OLD.sub_account_id
       OR NEW.account_code   IS DISTINCT FROM OLD.account_code
       OR NEW.account_nature IS DISTINCT FROM OLD.account_nature
       OR NEW.period         IS DISTINCT FROM OLD.period
       OR NEW.period_start   IS DISTINCT FROM OLD.period_start
       OR NEW.period_end     IS DISTINCT FROM OLD.period_end
       OR NEW.amount         IS DISTINCT FROM OLD.amount
       OR NEW.currency       IS DISTINCT FROM OLD.currency THEN
      RAISE EXCEPTION 'CHARGE_LOCKED: a posted charge is not changed — void it and post it again';
    END IF;
    IF OLD.is_void AND NOT NEW.is_void THEN
      RAISE EXCEPTION 'CHARGE_VOID: a voided charge stays void';
    END IF;
    IF NEW.account_nature = 'Credit' AND NEW.is_paid THEN
      RAISE EXCEPTION 'CHARGE_ON_ACCOUNT: a credit charge is collected on Credit Accounts Settlements';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';

-- ── check ─────────────────────────────────────────────────────────────────
SELECT
  (SELECT count(*) FROM public.delivery_plans)                                   AS plans,
  (SELECT count(*) FROM public.delivery_plans WHERE sub_account_id IS NULL)      AS plans_without_account,
  (SELECT count(*) FROM public.delivery_plans p
     JOIN public.sub_accounts a ON a.id = p.sub_account_id
    WHERE a.contact_id IS DISTINCT FROM p.customer_id)                           AS plans_on_another_customers_account,
  (SELECT is_nullable = 'NO' FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'delivery_plans'
      AND column_name = 'sub_account_id')                                        AS account_not_null,
  (SELECT CASE confdeltype WHEN 'a' THEN 'NO ACTION' WHEN 'r' THEN 'RESTRICT'
                           WHEN 'n' THEN 'SET NULL' WHEN 'c' THEN 'CASCADE' ELSE confdeltype::TEXT END
     FROM pg_constraint WHERE conname = 'delivery_plans_sub_account_id_fkey')    AS fk_delete_rule,
  (SELECT count(*) FROM pg_trigger
    WHERE tgname IN ('trg_delivery_plans_account', 'trg_delivery_plan_charges_guard')
      AND NOT tgisinternal)                                                      AS triggers_present_of_2;
