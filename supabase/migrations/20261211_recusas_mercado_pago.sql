-- Recusas do Mercado Pago gravadas no banco, teste da conta ao conectar e
-- compra que volta para a conta central sem bloquear a loja.
-- Rode DEPOIS de 20261118_split_devolucoes.sql. Pode ser repetida.
--
-- Por quê: na Vercel gratuita os logs somem em pouco tempo, então o motivo real de uma
-- recusa ("You cannot use application_fee…", valor da comissão etc.) se perdia.
begin;

-- =====================================================================
-- 1) Registro de cada recusa do Mercado Pago (só o servidor grava; admin lê pela função)
-- =====================================================================
create table if not exists public.payment_provider_errors (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  -- payment = cobrança de uma compra; connection_test = teste feito ao conectar a conta da loja
  source text not null default 'payment' check (source in ('payment', 'connection_test')),
  checkout_id uuid references public.checkouts(id) on delete set null,
  artisan_id uuid references public.profiles(id) on delete set null,
  payment_mode text,
  mp_user_id text,
  payment_method text,
  http_status integer,
  code text not null,
  -- o que o site fez: account_blocked | checkout_central | none
  action text not null default 'none',
  mp_message text,
  mp_cause text,
  transaction_amount numeric(12,2),
  application_fee numeric(12,2)
);
create index if not exists payment_provider_errors_created_idx on public.payment_provider_errors (created_at desc);
create index if not exists payment_provider_errors_artisan_idx on public.payment_provider_errors (artisan_id, created_at desc);
alter table public.payment_provider_errors enable row level security;
revoke all on public.payment_provider_errors from public, anon, authenticated;
grant all on public.payment_provider_errors to service_role;

-- =====================================================================
-- 2) Conta da loja: qual conta foi recusada, o motivo e quando a divisão foi testada
-- =====================================================================
alter table public.seller_payment_accounts
  add column if not exists split_blocked_mp_user_id text,
  add column if not exists split_blocked_reason text,
  add column if not exists split_verified_at timestamptz;

-- A loja vê se está conectada e se a divisão da comissão foi testada (nunca os tokens).
drop function if exists public.my_payment_account_status();
create function public.my_payment_account_status()
returns table (connected boolean, status text, mp_user_id text, connected_at timestamptz,
  expires_at timestamptz, last_error text, split_verified_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.status = 'active', a.status, a.mp_user_id, a.connected_at, a.expires_at, a.last_error,
    a.split_verified_at
  from public.seller_payment_accounts a where a.artisan_id = auth.uid();
$$;
revoke all on function public.my_payment_account_status() from public, anon;
grant execute on function public.my_payment_account_status() to authenticated;

-- =====================================================================
-- 3) Compra em que o Mercado Pago não aceitou o VALOR da comissão: só esta compra
--    passa para a conta central; a conta da loja continua no split.
-- =====================================================================
alter table public.checkouts add column if not exists split_refused_at timestamptz;

-- =====================================================================
-- 4) Administração: últimas recusas, com o motivo original do Mercado Pago
-- =====================================================================
create or replace function public.admin_list_payment_errors(p_limit integer default 50)
returns table (id uuid, created_at timestamptz, source text, checkout_id uuid, order_codes text,
  artisan_id uuid, store_name text, payment_mode text, mp_user_id text, payment_method text,
  http_status integer, code text, action text, mp_message text, mp_cause text,
  transaction_amount numeric, application_fee numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_active_admin() then raise exception 'Acesso restrito à administração'; end if;
  return query
    select e.id, e.created_at, e.source, e.checkout_id,
      (select string_agg(o.order_code, ', ') from public.orders o where o.checkout_id = e.checkout_id),
      e.artisan_id, coalesce(pr.store_name, pr.full_name), e.payment_mode, e.mp_user_id, e.payment_method,
      e.http_status, e.code, e.action, e.mp_message, e.mp_cause, e.transaction_amount, e.application_fee
    from public.payment_provider_errors e
    left join public.profiles pr on pr.id = e.artisan_id
    order by e.created_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200);
end $$;
revoke all on function public.admin_list_payment_errors(integer) from public, anon;
grant execute on function public.admin_list_payment_errors(integer) to authenticated;

commit;
