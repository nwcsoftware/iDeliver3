-- ============================================================================
-- fix178 — customer delivery plans (quotation CR-20261201-0004)
-- ----------------------------------------------------------------------------
-- Some customers are served on a PLAN rather than order by order:
--   fixed      the same days every week (Mon, Thu) or every month (1st, 15th)
--   chosen     dates the customer picks for the month
--   allowance  a number of trips per week or per month
-- Until now each trip was an order typed by hand, nothing counted the
-- allowance and nothing billed the plan.
--
-- THE RULES (decided by the user, 7 Dec 2026)
--   * The plan price covers DELIVERY: an order made from a plan carries no
--     delivery fee. Goods, retail invoices and packages on it are charged as
--     on any order.
--   * Periods are CALENDAR weeks (Monday-Sunday) and months, like every report.
--   * A plan bills to an account of the customer, cash or credit, and its
--     charge is posted once per period: credit -> the customer's statement on
--     Credit Accounts Settlements; cash -> paid / pending on the Plans monitor.
--   * Only an admin or the super admin sets a plan's PRICE. Everyone else may
--     create, pause and use plans, but cannot change what they cost.
--   * Over the allowance is an ordinary order at the ordinary fee.
--   * Cancelled and failed orders do not use a trip.
--
-- WHAT THIS ADDS
--   delivery_plans              the plan, on the customer, with a TEMPLATE of
--                               the order it makes (address, items, time,
--                               driver, instructions) in `template`.
--   delivery_orders.delivery_plan_id / plan_date
--                               which plan an order was made from, and which
--                               scheduled date it fulfils. One order per plan
--                               per date: making the week's orders twice can
--                               never create the same delivery twice.
--   delivery_plan_charges       one charge per plan per period. Its amount,
--                               currency and account are copied from the plan
--                               by the database at posting, never sent by the
--                               page, and never changed afterwards (a wrong
--                               charge is voided and posted again).
--   admin_set_plan_price()      the only way a plan's price changes. Admin and
--                               super admin only (_assert_admin).
--
-- WHAT IS ENFORCED WHERE
--   Server side: the price (trigger + RPC), the charge amount (trigger), no
--   delivery fee on a plan order (trigger), one order per plan date (index).
--   Client side only: who may pause a plan, post charges or mark a cash charge
--   paid. Every client reaches the database under the one anon key, so those
--   are page rules, not database rules.
--
-- Uses no new enum value. Safe to re-run.
-- ============================================================================

-- ── 1. the plan ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.delivery_plans (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID,
  customer_id      UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  sub_account_id   UUID REFERENCES public.sub_accounts(id) ON DELETE SET NULL,
  name             TEXT,
  kind             TEXT NOT NULL CHECK (kind IN ('fixed', 'chosen', 'allowance')),
  period           TEXT NOT NULL CHECK (period IN ('week', 'month')),
  weekdays         SMALLINT[] NOT NULL DEFAULT '{}',   -- fixed weekly: 1 = Monday … 7 = Sunday
  month_days       SMALLINT[] NOT NULL DEFAULT '{}',   -- fixed monthly: 1 … 31 (31 = the month's last day when shorter)
  chosen_dates     DATE[]     NOT NULL DEFAULT '{}',   -- chosen: the dates themselves
  trips_per_period INTEGER CHECK (trips_per_period IS NULL OR trips_per_period > 0),
  price            NUMERIC(14,2) CHECK (price IS NULL OR price >= 0),
  currency         TEXT CHECK (currency IS NULL OR currency IN ('USD', 'LBP', 'EUR')),
  priced_by        UUID,
  priced_by_name   TEXT,
  priced_at        TIMESTAMPTZ,
  starts_on        DATE NOT NULL DEFAULT CURRENT_DATE,
  ends_on          DATE,
  is_paused        BOOLEAN NOT NULL DEFAULT FALSE,
  paused_at        TIMESTAMPTZ,
  paused_by_name   TEXT,
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,      -- FALSE = ended / archived
  template         JSONB NOT NULL DEFAULT '{}'::JSONB,
  notes            TEXT,
  created_by       UUID,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by       UUID,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT delivery_plans_dates CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT delivery_plans_allowance CHECK (kind <> 'allowance' OR trips_per_period IS NOT NULL),
  CONSTRAINT delivery_plans_priced CHECK ((price IS NULL) = (currency IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_delivery_plans_customer ON public.delivery_plans (customer_id);

ALTER TABLE public.delivery_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "dev_anon_delivery_plans" ON public.delivery_plans;
CREATE POLICY "dev_anon_delivery_plans"
  ON public.delivery_plans FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- The price is the administrators'. A page may write every other column; the
-- price, its currency and who set it change only inside admin_set_plan_price().
CREATE OR REPLACE FUNCTION public._delivery_plans_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_price_write BOOLEAN := COALESCE(current_setting('app.plan_price_write', true), '') = 'on';
BEGIN
  IF NOT v_price_write THEN
    IF TG_OP = 'INSERT' THEN
      NEW.price := NULL; NEW.currency := NULL;
      NEW.priced_by := NULL; NEW.priced_by_name := NULL; NEW.priced_at := NULL;
    ELSIF NEW.price          IS DISTINCT FROM OLD.price
       OR NEW.currency       IS DISTINCT FROM OLD.currency
       OR NEW.priced_by      IS DISTINCT FROM OLD.priced_by
       OR NEW.priced_by_name IS DISTINCT FROM OLD.priced_by_name
       OR NEW.priced_at      IS DISTINCT FROM OLD.priced_at THEN
      RAISE EXCEPTION 'PLAN_PRICE_LOCKED: a plan''s price is set only by an administrator';
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_delivery_plans_guard ON public.delivery_plans;
CREATE TRIGGER trg_delivery_plans_guard
  BEFORE INSERT OR UPDATE ON public.delivery_plans
  FOR EACH ROW EXECUTE FUNCTION public._delivery_plans_guard();

CREATE OR REPLACE FUNCTION public.admin_set_plan_price(
  p_actor_id UUID, p_plan_id UUID, p_price NUMERIC, p_currency TEXT)
RETURNS public.delivery_plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_actor user_accounts%ROWTYPE;
  v_plan  public.delivery_plans%ROWTYPE;
BEGIN
  v_actor := public._assert_admin(p_actor_id);        -- admin or super admin; not Senior Call Center
  IF p_price IS NOT NULL AND p_price < 0 THEN RAISE EXCEPTION 'PRICE_NEGATIVE'; END IF;
  IF p_price IS NOT NULL AND COALESCE(p_currency, '') NOT IN ('USD', 'LBP', 'EUR') THEN
    RAISE EXCEPTION 'CURRENCY_REQUIRED';
  END IF;
  PERFORM set_config('app.plan_price_write', 'on', true);
  UPDATE public.delivery_plans SET
    price          = p_price,
    currency       = CASE WHEN p_price IS NULL THEN NULL ELSE p_currency END,
    priced_by      = CASE WHEN p_price IS NULL THEN NULL ELSE p_actor_id END,
    priced_by_name = CASE WHEN p_price IS NULL THEN NULL ELSE v_actor.username END,
    priced_at      = CASE WHEN p_price IS NULL THEN NULL ELSE NOW() END
  WHERE id = p_plan_id
  RETURNING * INTO v_plan;
  PERFORM set_config('app.plan_price_write', 'off', true);
  IF v_plan.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  RETURN v_plan;
END;
$$;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_price(UUID, UUID, NUMERIC, TEXT) TO anon, authenticated;

-- ── 2. orders made from a plan ──────────────────────────────────────────────
ALTER TABLE public.delivery_orders
  ADD COLUMN IF NOT EXISTS delivery_plan_id UUID REFERENCES public.delivery_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS plan_date DATE;
CREATE INDEX IF NOT EXISTS idx_delivery_orders_plan ON public.delivery_orders (delivery_plan_id)
  WHERE delivery_plan_id IS NOT NULL;
-- A scheduled plan date is delivered by ONE order. Trip-allowance orders have
-- no plan_date and are not limited here — the allowance is counted instead.
CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_orders_plan_date
  ON public.delivery_orders (delivery_plan_id, plan_date)
  WHERE delivery_plan_id IS NOT NULL AND plan_date IS NOT NULL;

-- The plan's price is the delivery charge, so the order carries none. Written
-- here as well as on the page so no other writer can charge the trip twice.
CREATE OR REPLACE FUNCTION public._delivery_orders_plan_fee()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.delivery_plan_id IS NOT NULL AND COALESCE(NEW.delivery_fee, 0) <> 0 THEN
    NEW.delivery_fee := 0;
  END IF;
  IF NEW.delivery_plan_id IS NULL THEN
    NEW.plan_date := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_delivery_orders_plan_fee ON public.delivery_orders;
CREATE TRIGGER trg_delivery_orders_plan_fee
  BEFORE INSERT OR UPDATE OF delivery_plan_id, delivery_fee, plan_date ON public.delivery_orders
  FOR EACH ROW EXECUTE FUNCTION public._delivery_orders_plan_fee();

-- ── 3. the plan's charge, once per period ───────────────────────────────────
CREATE TABLE IF NOT EXISTS public.delivery_plan_charges (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID,
  plan_id          UUID NOT NULL REFERENCES public.delivery_plans(id) ON DELETE RESTRICT,
  customer_id      UUID REFERENCES public.contacts(id) ON DELETE RESTRICT,
  sub_account_id   UUID REFERENCES public.sub_accounts(id) ON DELETE SET NULL,
  account_code     TEXT,
  account_nature   TEXT CHECK (account_nature IN ('Cash', 'Credit')),
  period           TEXT NOT NULL CHECK (period IN ('week', 'month')),
  period_start     DATE NOT NULL,
  period_end       DATE NOT NULL,
  amount           NUMERIC(14,2) NOT NULL,
  currency         TEXT NOT NULL CHECK (currency IN ('USD', 'LBP', 'EUR')),
  is_paid          BOOLEAN NOT NULL DEFAULT FALSE,
  paid_at          TIMESTAMPTZ,
  paid_method      TEXT,
  paid_reference   TEXT,
  paid_by          UUID,
  paid_by_name     TEXT,
  is_void          BOOLEAN NOT NULL DEFAULT FALSE,
  void_reason      TEXT,
  voided_at        TIMESTAMPTZ,
  voided_by_name   TEXT,
  created_by       UUID,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT delivery_plan_charges_period CHECK (period_end >= period_start)
);
-- One live charge per plan per period; a voided one may be posted again.
CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_plan_charges_period
  ON public.delivery_plan_charges (plan_id, period_start) WHERE NOT is_void;
CREATE INDEX IF NOT EXISTS idx_delivery_plan_charges_customer ON public.delivery_plan_charges (customer_id);

ALTER TABLE public.delivery_plan_charges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "dev_anon_delivery_plan_charges" ON public.delivery_plan_charges;
CREATE POLICY "dev_anon_delivery_plan_charges"
  ON public.delivery_plan_charges FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- The amount comes from the plan, the nature from the account — never from the
-- page. Once posted, what was charged and to whom does not move: only the
-- payment and void columns change.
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
    IF p.sub_account_id IS NOT NULL THEN
      SELECT * INTO a FROM public.sub_accounts WHERE id = p.sub_account_id;
    ELSE
      a := public.contact_default_sub_account(p.customer_id);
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
DROP TRIGGER IF EXISTS trg_delivery_plan_charges_guard ON public.delivery_plan_charges;
CREATE TRIGGER trg_delivery_plan_charges_guard
  BEFORE INSERT OR UPDATE ON public.delivery_plan_charges
  FOR EACH ROW EXECUTE FUNCTION public._delivery_plan_charges_guard();

-- A charge is money: it is voided, never deleted.
CREATE OR REPLACE FUNCTION public._delivery_plan_charges_no_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CHARGE_KEPT: a plan charge is voided, not deleted';
END;
$$;
DROP TRIGGER IF EXISTS trg_delivery_plan_charges_no_delete ON public.delivery_plan_charges;
CREATE TRIGGER trg_delivery_plan_charges_no_delete
  BEFORE DELETE ON public.delivery_plan_charges
  FOR EACH ROW EXECUTE FUNCTION public._delivery_plan_charges_no_delete();

NOTIFY pgrst, 'reload schema';

-- ── check ───────────────────────────────────────────────────────────────────
-- Expect: both tables (0 rows each on a first run), the two order columns, the
-- four triggers and the price function.
SELECT 'table' AS what, table_name::TEXT AS detail FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('delivery_plans', 'delivery_plan_charges')
UNION ALL
SELECT 'plans', (SELECT COUNT(*) FROM public.delivery_plans)::TEXT
UNION ALL
SELECT 'charges', (SELECT COUNT(*) FROM public.delivery_plan_charges)::TEXT
UNION ALL
SELECT 'order column', column_name::TEXT FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'delivery_orders' AND column_name IN ('delivery_plan_id', 'plan_date')
UNION ALL
SELECT 'trigger', tgname::TEXT || ' on ' || tgrelid::regclass::TEXT FROM pg_trigger
 WHERE tgname IN ('trg_delivery_plans_guard', 'trg_delivery_orders_plan_fee',
                  'trg_delivery_plan_charges_guard', 'trg_delivery_plan_charges_no_delete')
UNION ALL
SELECT 'installed', proname::TEXT FROM pg_proc WHERE proname = 'admin_set_plan_price';
