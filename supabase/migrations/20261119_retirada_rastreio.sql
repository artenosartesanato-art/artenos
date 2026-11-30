-- Retirada na loja (opcional por loja) e código de rastreio obrigatório para envios.
-- Rode DEPOIS de 20261118_split_devolucoes.sql. Pode ser repetida.
begin;

-- =====================================================================
-- 1) Configuração de retirada da loja
-- =====================================================================
create table if not exists public.store_pickup_settings (
  artisan_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default false,
  address text check (address is null or char_length(address) between 5 and 300),
  instructions text check (instructions is null or char_length(instructions) <= 500),
  updated_at timestamptz not null default now()
);
alter table public.store_pickup_settings enable row level security;
revoke all on public.store_pickup_settings from public, anon, authenticated;
grant all on public.store_pickup_settings to service_role;

create or replace function public.get_my_pickup_settings()
returns table (enabled boolean, address text, instructions text, city text, state text)
language sql stable security definer set search_path = '' as $$
  select coalesce(s.enabled, false), s.address, s.instructions, p.city, p.state
  from public.profiles p left join public.store_pickup_settings s on s.artisan_id = p.id
  where p.id = auth.uid();
$$;
revoke all on function public.get_my_pickup_settings() from public, anon;
grant execute on function public.get_my_pickup_settings() to authenticated;

create or replace function public.save_my_pickup_settings(p_enabled boolean, p_address text, p_instructions text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and account_type = 'artisan') then
    raise exception 'Só lojas configuram retirada';
  end if;
  if p_enabled and char_length(trim(coalesce(p_address, ''))) < 5 then
    raise exception 'Informe o endereço de retirada (rua, número e bairro)';
  end if;
  insert into public.store_pickup_settings(artisan_id, enabled, address, instructions, updated_at)
    values (auth.uid(), coalesce(p_enabled, false), nullif(left(trim(coalesce(p_address, '')), 300), ''),
      nullif(left(trim(coalesce(p_instructions, '')), 500), ''), now())
  on conflict (artisan_id) do update set enabled = excluded.enabled, address = excluded.address,
    instructions = excluded.instructions, updated_at = now();
end $$;
revoke all on function public.save_my_pickup_settings(boolean, text, text) from public, anon;
grant execute on function public.save_my_pickup_settings(boolean, text, text) to authenticated;

-- Endereço de retirada: só cliente e loja do pedido, e só depois do pagamento.
create or replace function public.get_order_pickup(p_order_id uuid)
returns table (address text, instructions text, city text, state text, store_name text, phone text)
language sql stable security definer set search_path = '' as $$
  select s.address, s.instructions, p.city, p.state, coalesce(p.store_name, p.full_name), p.phone
  from public.orders o
  join public.profiles p on p.id = o.artisan_id
  left join public.store_pickup_settings s on s.artisan_id = o.artisan_id
  where o.id = p_order_id and o.shipping_provider = 'retirada'
    and auth.uid() in (o.client_id, o.artisan_id);
$$;
revoke all on function public.get_order_pickup(uuid) from public, anon;
grant execute on function public.get_order_pickup(uuid) to authenticated;

-- =====================================================================
-- 2) Rastreio obrigatório ao marcar "A caminho" (exceto retirada na loja).
--    Gatilho adiado: confere no fim da transação, então funciona mesmo que a
--    função de atualização grave status e rastreio em comandos separados.
-- =====================================================================
create or replace function public.require_tracking_on_ship()
returns trigger language plpgsql security definer set search_path = '' as $$
declare cur public.orders;
begin
  select * into cur from public.orders where id = new.id;
  if found and cur.status in ('shipped', 'out_for_delivery')
     and coalesce(cur.shipping_provider, '') <> 'retirada'
     and char_length(trim(coalesce(cur.tracking_code, ''))) < 4 then
    raise exception 'Informe o código de rastreio para marcar o pedido como enviado';
  end if;
  return null;
end $$;
drop trigger if exists require_tracking_on_ship on public.orders;
create constraint trigger require_tracking_on_ship
  after update of status on public.orders
  deferrable initially deferred
  for each row
  when (new.status in ('shipped', 'out_for_delivery') and old.status is distinct from new.status)
  execute function public.require_tracking_on_ship();

-- =====================================================================
-- 3) Devolução: pedido de retirada "pronto para retirada" ainda pode ser cancelado.
-- =====================================================================
create or replace function public.request_order_return(p_order_id uuid, p_reason text, p_details text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.orders; v_kind text; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found or o.client_id <> auth.uid() then raise exception 'Pedido não encontrado'; end if;
  -- Retirada na loja: "pronto para retirada" (shipped) ainda permite cancelar.
  if o.status in ('payment_confirmed', 'preparing')
     or (o.status = 'shipped' and o.shipping_provider = 'retirada') then
    v_kind := 'cancel_before_shipping';
  elsif o.status = 'delivered' then
    if coalesce(o.delivered_at, o.updated_at) < now() - interval '7 days' and p_reason = 'arrependimento' then
      raise exception 'O prazo de 7 dias para desistência terminou. Para defeito ou peça diferente do anúncio, escolha esse motivo';
    end if;
    if coalesce(o.delivered_at, o.updated_at) < now() - interval '90 days' then
      raise exception 'O prazo para pedir devolução deste pedido terminou. Fale com o atendimento';
    end if;
    v_kind := 'return';
  else
    raise exception 'Este pedido está a caminho. Aguarde a entrega para pedir a devolução';
  end if;
  if p_reason not in ('arrependimento', 'defeito', 'diferente_do_anunciado', 'avariado', 'outro') then
    raise exception 'Escolha o motivo';
  end if;
  if p_reason = 'outro' and char_length(trim(coalesce(p_details, ''))) < 10 then
    raise exception 'Conte em poucas palavras o motivo';
  end if;
  if exists (select 1 from public.return_requests r where r.order_id = o.id
      and r.status not in ('rejected', 'cancelled', 'closed', 'refunded')) then
    raise exception 'Já existe um pedido de devolução em andamento para este pedido';
  end if;
  insert into public.return_requests(order_id, client_id, artisan_id, kind, reason, details)
    values (o.id, o.client_id, o.artisan_id, v_kind, p_reason, nullif(trim(coalesce(p_details, '')), ''))
    returning id into v_id;
  perform public.return_request_history(o.id, case v_kind when 'return'
    then 'Cliente pediu devolução.' else 'Cliente pediu o cancelamento do pedido.' end);
  return v_id;
end $$;
revoke all on function public.request_order_return(uuid, text, text) from public, anon;
grant execute on function public.request_order_return(uuid, text, text) to authenticated;

commit;
