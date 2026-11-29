-- Split de pagamentos (cada loja recebe no próprio Mercado Pago), compra de uma
-- loja por vez, repasse manual com baixa pelo painel e devoluções pelo site.
-- Rode DEPOIS de 20261117_excluir_peca.sql. Pode ser repetida.
-- Não altera compras, pedidos ou repasses antigos.
begin;

-- =====================================================================
-- 1) Contas Mercado Pago conectadas pelas lojas (OAuth). Só o servidor lê.
-- =====================================================================
create table if not exists public.seller_payment_accounts (
  artisan_id uuid primary key references public.profiles(id) on delete cascade,
  mp_user_id text not null,
  public_key text not null,
  access_token_enc text not null,   -- criptografado pelo servidor (AES-256-GCM)
  refresh_token_enc text,
  expires_at timestamptz,
  live_mode boolean,
  status text not null default 'active' check (status in ('active', 'revoked', 'error')),
  last_error text,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists seller_payment_accounts_mp_user_uidx
  on public.seller_payment_accounts (mp_user_id) where status = 'active';
alter table public.seller_payment_accounts enable row level security;
revoke all on public.seller_payment_accounts from public, anon, authenticated;
grant all on public.seller_payment_accounts to service_role;

-- A loja vê só se está conectada (nunca os tokens).
create or replace function public.my_payment_account_status()
returns table (connected boolean, status text, mp_user_id text, connected_at timestamptz,
  expires_at timestamptz, last_error text)
language sql stable security definer set search_path = '' as $$
  select a.status = 'active', a.status, a.mp_user_id, a.connected_at, a.expires_at, a.last_error
  from public.seller_payment_accounts a where a.artisan_id = auth.uid();
$$;
revoke all on function public.my_payment_account_status() from public, anon;
grant execute on function public.my_payment_account_status() to authenticated;

-- A loja pode desconectar (as próximas compras voltam ao modelo de repasse manual).
create or replace function public.disconnect_my_payment_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  update public.seller_payment_accounts
    set status = 'revoked', access_token_enc = '', refresh_token_enc = null, updated_at = now()
    where artisan_id = auth.uid();
end $$;
revoke all on function public.disconnect_my_payment_account() from public, anon;
grant execute on function public.disconnect_my_payment_account() to authenticated;

-- =====================================================================
-- 2) Modo de pagamento congelado na compra
-- =====================================================================
alter table public.checkouts
  add column if not exists payment_mode text,
  add column if not exists collector_artisan_id uuid references public.profiles(id),
  add column if not exists collector_mp_user_id text,
  add column if not exists application_fee numeric(12,2);
do $$ begin
  alter table public.checkouts add constraint checkouts_payment_mode_check
    check (payment_mode is null or payment_mode in ('central', 'split'));
exception when duplicate_object then null; end $$;

-- Comissão da Artenós da compra inteira (mesma regra de finalize_checkout:
-- % sobre as peças + tarifa por item, que nunca passa do valor das peças).
create or replace function public.checkout_platform_fee(p_checkout_id uuid)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare c public.checkouts; seller record; fee numeric; total_fee numeric := 0;
begin
  select * into c from public.checkouts where id = p_checkout_id;
  if not found then raise exception 'Compra não encontrada'; end if;
  for seller in select artisan_id, sum(line_total) as subtotal, sum(quantity) as units
    from public.checkout_items where checkout_id = c.id group by artisan_id
  loop
    fee := round(seller.subtotal * coalesce(c.platform_fee_percent, 0) / 100, 2);
    fee := fee + least(round(coalesce(c.item_fee_amount, 0) * seller.units, 2), greatest(seller.subtotal - fee, 0));
    total_fee := total_fee + fee;
  end loop;
  return total_fee;
end $$;
revoke all on function public.checkout_platform_fee(uuid) from public, anon, authenticated;
grant execute on function public.checkout_platform_fee(uuid) to service_role;

-- Define (uma única vez, antes de iniciar o pagamento) se a compra será split ou central.
create or replace function public.set_checkout_payment_mode(
  p_checkout_id uuid, p_mode text, p_collector uuid, p_mp_user_id text
) returns public.checkouts language plpgsql security definer set search_path = '' as $$
declare c public.checkouts;
begin
  select * into c from public.checkouts where id = p_checkout_id for update;
  if not found then raise exception 'Compra não encontrada'; end if;
  if c.payment_started_at is not null or c.status <> 'pending' then return c; end if;
  if p_mode not in ('central', 'split') then raise exception 'Modo de pagamento inválido'; end if;
  if p_mode = 'split' and (select count(distinct artisan_id) from public.checkout_items
      where checkout_id = c.id) <> 1 then
    raise exception 'Split exige uma loja por compra';
  end if;
  update public.checkouts set payment_mode = p_mode,
    collector_artisan_id = case when p_mode = 'split' then p_collector end,
    collector_mp_user_id = case when p_mode = 'split' then p_mp_user_id end,
    application_fee = case when p_mode = 'split' then public.checkout_platform_fee(c.id) end
    where id = c.id returning * into c;
  return c;
end $$;
revoke all on function public.set_checkout_payment_mode(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.set_checkout_payment_mode(uuid, text, uuid, text) to service_role;

-- Compra split aprovada: o Mercado Pago já dividiu o dinheiro, então o repasse nasce pago.
create or replace function public.settle_split_payouts(p_checkout_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.payouts p set status = 'paid', paid_at = coalesce(p.paid_at, now()),
    mp_payout_id = 'split:' || coalesce(c.mp_payment_id, ''), last_error = null
    from public.checkouts c
    where c.id = p_checkout_id and p.checkout_id = c.id and c.payment_mode = 'split'
      and c.status = 'approved' and p.status in ('pending', 'failed');
end $$;
revoke all on function public.settle_split_payouts(uuid) from public, anon, authenticated;
grant execute on function public.settle_split_payouts(uuid) to service_role;

-- Estorno total de compra split: o Mercado Pago tira o valor da loja; o repasse vira cancelado.
create or replace function public.mark_split_payouts_reversed(p_checkout_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.payouts p set status = 'cancelled', last_error = 'Estornado pelo Mercado Pago (split)'
    from public.checkouts c
    where c.id = p_checkout_id and p.checkout_id = c.id and c.payment_mode = 'split';
end $$;
revoke all on function public.mark_split_payouts_reversed(uuid) from public, anon, authenticated;
grant execute on function public.mark_split_payouts_reversed(uuid) to service_role;

-- =====================================================================
-- 3) Uma loja por vez no carrinho: create_checkout_from_cart(p_artisan_id)
--    Sem parâmetro, mantém o comportamento antigo (todas as lojas).
-- =====================================================================
drop function if exists public.create_checkout_from_cart();
create or replace function public.create_checkout_from_cart(p_artisan_id uuid default null)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $fn$
declare
  buyer public.profiles; quote public.shipping_quotes;
  item record; seller record; checkout_id uuid; existing_id uuid;
  subtotal numeric(12,2):=0; shipping numeric(12,2):=0;
  fee numeric; snapshots jsonb:='[]'::jsonb; destination text;
begin
  if auth.uid() is null then raise exception 'Faça login para comprar'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text,0));
  perform public.release_unstarted_checkouts();
  perform public.cancel_reserved_checkout(id,false) from public.checkouts
    where client_id=auth.uid() and status in ('pending','awaiting_payment')
      and source='buy_now' and payment_started_at is null and integration_version=2;
  if p_artisan_id is not null then
    -- Uma loja por vez: compra aberta sem pagamento iniciado é substituída;
    -- com pagamento iniciado (ex.: Pix gerado), bloqueia até concluir ou cancelar.
    perform public.release_open_checkout_for_new_purchase();
  end if;
  select id into existing_id from public.checkouts
    where client_id=auth.uid() and status in ('pending','awaiting_payment')
    order by created_at desc limit 1 for update;
  if found then
    if exists(select 1 from public.checkouts where id=existing_id and integration_version=2)
      then return existing_id;
    end if;
    raise exception 'Há uma compra antiga em aberto. Concilie ou cancele antes de continuar';
  end if;
  select * into buyer from public.profiles
    where id=auth.uid() and approval_status='active';
  if not found then raise exception 'Comprador inválido ou inativo'; end if;
  destination:=regexp_replace(coalesce(buyer.cep,''),'\D','','g');
  if destination !~ '^[0-9]{8}$' or nullif(trim(buyer.address),'') is null
    or nullif(trim(buyer.address_number),'') is null
    or nullif(trim(buyer.city),'') is null or nullif(trim(buyer.state),'') is null then
    raise exception 'Complete seu endereço de entrega no perfil';
  end if;
  perform id from public.cart_items where client_id=auth.uid() order by id for update;
  if not found then raise exception 'Seu carrinho está vazio'; end if;
  if p_artisan_id is not null and not exists (select 1 from public.cart_items
      where client_id=auth.uid() and artisan_id=p_artisan_id) then
    raise exception 'Esta loja não tem peças no seu carrinho';
  end if;
  perform p.id from public.products p join public.cart_items ci on ci.product_id=p.id
    where ci.client_id=auth.uid() order by p.id for update of p;
  perform v.id from public.product_variants v join public.cart_items ci on ci.variant_id=v.id
    where ci.client_id=auth.uid() order by v.id for update of v;
  select platform_fee_percent into fee from public.platform_pricing_settings where id=1;
  if fee is null or fee<0 or fee>=100 then raise exception 'Tarifa da plataforma inválida'; end if;

  -- Uma linha por item, já com preço, estoque e disponibilidade da opção escolhida.
  create temporary table if not exists pg_temp.checkout_lines (
    product_id uuid, variant_id uuid, variant_label text, artisan_id uuid, name text,
    price numeric, quantity integer, availability text, image_url text
  ) on commit drop;
  truncate pg_temp.checkout_lines;

  for item in select ci.*, p.price, p.stock, p.active, p.name, p.availability, p.image_url as product_image,
      p.variation_names, p.artisan_id as actual_artisan,
      v.id as found_variant, v.price as v_price, v.stock as v_stock, v.option1, v.option2, v.image_url as v_image,
      exists (select 1 from public.product_variants pv where pv.product_id=p.id) as has_variants
    from public.cart_items ci join public.products p on p.id=ci.product_id
    left join public.product_variants v on v.id=ci.variant_id and v.product_id=p.id
    where ci.client_id=auth.uid() and (p_artisan_id is null or ci.artisan_id=p_artisan_id)
  loop
    if not item.active or not public.is_public_artisan(item.actual_artisan)
      or item.artisan_id<>item.actual_artisan or item.actual_artisan=auth.uid() then
      raise exception 'Produto indisponível ou pertence à sua loja: %',item.name;
    end if;
    if item.quantity<1 or item.quantity>99 then
      raise exception 'Quantidade inválida para %',item.name;
    end if;
    if item.variant_id is null and item.has_variants and cardinality(item.variation_names)>0 then
      raise exception 'Escolha uma opção de % no carrinho antes de continuar',item.name;
    end if;
    if item.variant_id is not null and item.found_variant is null then
      raise exception 'A opção escolhida de % não está mais disponível. Remova a peça e escolha de novo',item.name;
    end if;
    if item.found_variant is not null then
      item.price:=item.v_price; item.stock:=item.v_stock;
      item.availability:=public.compute_product_availability(item.v_stock,item.actual_artisan);
      item.name:=item.name||' — '||public.variant_label(item.variation_names,item.option1,item.option2);
    end if;
    if item.availability='sold_out' then
      raise exception '% está esgotada',item.name;
    end if;
    if item.availability='ready' and item.quantity>item.stock then
      raise exception 'Estoque insuficiente para %: há % unidade(s) a pronta entrega',item.name,item.stock;
    end if;
    if item.unit_price<>item.price then
      raise exception 'O preço de % mudou. Atualize o carrinho e recalcule o frete',item.name;
    end if;
    subtotal:=subtotal+round(item.price*item.quantity,2);
    insert into pg_temp.checkout_lines values (item.product_id, item.found_variant,
      case when item.found_variant is not null then public.variant_label(item.variation_names,item.option1,item.option2) end,
      item.actual_artisan, item.name, item.price, item.quantity, item.availability,
      coalesce(item.v_image, item.product_image));
  end loop;
  for seller in select distinct artisan_id from public.cart_items where client_id=auth.uid()
      and (p_artisan_id is null or artisan_id=p_artisan_id)
  loop
    select q.* into quote from public.cart_shipping_selections s
      join public.shipping_quotes q on q.id=s.quote_id
      where s.client_id=auth.uid() and s.artisan_id=seller.artisan_id
      and q.client_id=auth.uid() and q.artisan_id=seller.artisan_id
      and q.destination_cep=destination and q.expires_at>now()
      and q.cart_signature=public.current_cart_shipping_signature(auth.uid(),seller.artisan_id,destination);
    if not found then raise exception 'Selecione um frete válido para cada loja'; end if;
    shipping:=shipping+quote.price;
    snapshots:=snapshots||jsonb_build_array(to_jsonb(quote));
  end loop;
  insert into public.checkouts(client_id,total_amount,platform_fee_percent,
    integration_version,shipping_snapshot,buyer_snapshot,reservation_expires_at)
    values(auth.uid(),subtotal+shipping,fee,2,snapshots,
      jsonb_build_object('full_name',buyer.full_name,'cep',destination,
        'address',buyer.address,'address_number',buyer.address_number,
        'city',buyer.city,'state',upper(buyer.state)),now()+interval '30 minutes')
    returning id into checkout_id;
  insert into public.checkout_items(checkout_id,product_id,variant_id,variant_label,artisan_id,product_name,
    unit_price,quantity,line_total,image_url,stock_reserved,made_to_order)
    select checkout_id,line.product_id,line.variant_id,line.variant_label,line.artisan_id,line.name,
      line.price,line.quantity,round(line.price*line.quantity,2),line.image_url,
      line.availability='ready',line.availability<>'ready'
    from pg_temp.checkout_lines line;
  -- Baixa atômica (linhas já bloqueadas acima). Opções: o gatilho recalcula a peça.
  update public.product_variants v set stock=v.stock-line.quantity,updated_at=now()
    from pg_temp.checkout_lines line where line.variant_id=v.id and line.availability='ready';
  update public.products p set stock=p.stock-line.quantity,updated_at=now()
    from pg_temp.checkout_lines line where line.variant_id is null and line.product_id=p.id
    and line.availability='ready';
  return checkout_id;
end $fn$;
revoke all on function public.create_checkout_from_cart(uuid) from public, anon;
grant execute on function public.create_checkout_from_cart(uuid) to authenticated;

-- =====================================================================
-- 4) Repasses manuais (lojas sem Mercado Pago conectado): painel do admin
-- =====================================================================
create or replace function public.admin_list_payouts(p_status text default 'pending')
returns table (id uuid, checkout_id uuid, artisan_id uuid, store_name text, artisan_email text,
  gross_amount numeric, platform_fee numeric, gateway_fee numeric, net_amount numeric,
  status text, release_after timestamptz, paid_at timestamptz, reference text, last_error text,
  pix_key_type text, pix_key text, order_codes text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_active_admin() then raise exception 'Acesso restrito à administração'; end if;
  return query
    select p.id, p.checkout_id, p.artisan_id, coalesce(pr.store_name, pr.full_name), pr.email,
      p.gross_amount, p.platform_fee, p.gateway_fee, p.net_amount, p.status, p.release_after,
      p.paid_at, p.mp_payout_id, p.last_error, pa.pix_key_type, pa.pix_key,
      (select string_agg(o.order_code, ', ') from public.orders o
        where o.checkout_id = p.checkout_id and o.artisan_id = p.artisan_id),
      p.created_at
    from public.payouts p
    join public.profiles pr on pr.id = p.artisan_id
    left join public.payout_accounts pa on pa.artisan_id = p.artisan_id
    where p_status = 'all' or p.status = p_status
       or (p_status = 'pending' and p.status in ('pending', 'failed', 'processing'))
    order by p.release_after, p.created_at
    limit 300;
end $$;
revoke all on function public.admin_list_payouts(text) from public, anon;
grant execute on function public.admin_list_payouts(text) to authenticated;

create or replace function public.admin_mark_payout_paid(p_id uuid, p_reference text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active_admin() then raise exception 'Acesso restrito à administração'; end if;
  if nullif(trim(coalesce(p_reference, '')), '') is null then
    raise exception 'Informe a referência do Pix (ex.: ID da transação)';
  end if;
  update public.payouts set status = 'paid', paid_at = now(),
    mp_payout_id = left(trim(p_reference), 120), last_error = null
    where id = p_id and status in ('pending', 'processing', 'failed');
  if not found then raise exception 'Repasse não encontrado ou já finalizado'; end if;
end $$;
revoke all on function public.admin_mark_payout_paid(uuid, text) from public, anon;
grant execute on function public.admin_mark_payout_paid(uuid, text) to authenticated;

-- =====================================================================
-- 5) Devoluções e desistências
--    cancel_before_shipping: cliente desiste antes do envio (loja aceita -> reembolso).
--    return: até 7 dias após a entrega (loja aceita -> cliente envia de volta
--            com rastreio -> loja confirma o recebimento -> reembolso).
--    Se a loja recusar, o cliente pode pedir ajuda à Artenós (escalated).
-- =====================================================================
create table if not exists public.return_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  client_id uuid not null references public.profiles(id) on delete cascade,
  artisan_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('cancel_before_shipping', 'return')),
  reason text not null check (reason in ('arrependimento', 'defeito', 'diferente_do_anunciado', 'avariado', 'outro')),
  details text check (details is null or char_length(details) <= 1000),
  status text not null default 'requested'
    check (status in ('requested', 'approved', 'rejected', 'in_transit', 'received', 'refunded', 'cancelled', 'escalated', 'closed')),
  seller_note text check (seller_note is null or char_length(seller_note) <= 1000),
  admin_note text check (admin_note is null or char_length(admin_note) <= 1000),
  return_carrier text check (return_carrier is null or char_length(return_carrier) <= 80),
  return_tracking_code text check (return_tracking_code is null or char_length(return_tracking_code) <= 60),
  refund_amount numeric(12,2),
  refund_reference text,
  refund_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  decided_at timestamptz,
  shipped_back_at timestamptz,
  received_at timestamptz,
  refunded_at timestamptz
);
create unique index if not exists return_requests_one_open_per_order
  on public.return_requests (order_id) where status not in ('rejected', 'cancelled', 'closed', 'refunded');
create index if not exists return_requests_artisan_idx on public.return_requests (artisan_id, created_at desc);
create index if not exists return_requests_client_idx on public.return_requests (client_id, created_at desc);
alter table public.return_requests enable row level security;
drop policy if exists "Participantes leem a devolução" on public.return_requests;
create policy "Participantes leem a devolução" on public.return_requests for select to authenticated
  using (auth.uid() = client_id or auth.uid() = artisan_id or public.is_active_admin());
revoke all on public.return_requests from public, anon, authenticated;
grant select on public.return_requests to authenticated;
grant all on public.return_requests to service_role;

create or replace function public.return_request_history(p_order_id uuid, p_text text)
returns void language sql security definer set search_path = '' as $$
  insert into public.order_status_history(order_id, status, description)
  select o.id, o.status, left(p_text, 500) from public.orders o where o.id = p_order_id;
$$;
revoke all on function public.return_request_history(uuid, text) from public, anon, authenticated;

-- Cliente abre o pedido.
create or replace function public.request_order_return(p_order_id uuid, p_reason text, p_details text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.orders; v_kind text; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found or o.client_id <> auth.uid() then raise exception 'Pedido não encontrado'; end if;
  if o.status in ('payment_confirmed', 'preparing') then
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

-- Loja aceita ou recusa.
create or replace function public.respond_return_request(p_id uuid, p_accept boolean, p_note text default null)
returns public.return_requests language plpgsql security definer set search_path = '' as $$
declare r public.return_requests;
begin
  select * into r from public.return_requests where id = p_id for update;
  if not found or r.artisan_id is distinct from auth.uid() then raise exception 'Pedido de devolução não encontrado'; end if;
  if r.status <> 'requested' then raise exception 'Este pedido de devolução já foi respondido'; end if;
  if not p_accept and char_length(trim(coalesce(p_note, ''))) < 10 then
    raise exception 'Explique ao cliente o motivo da recusa';
  end if;
  update public.return_requests set status = case when p_accept then 'approved' else 'rejected' end,
    seller_note = nullif(trim(coalesce(p_note, '')), ''), decided_at = now(), updated_at = now()
    where id = r.id returning * into r;
  perform public.return_request_history(r.order_id, case when p_accept
    then case r.kind when 'return' then 'Loja aceitou a devolução. Aguardando o envio de volta.'
      else 'Loja aceitou o cancelamento. Reembolso em processamento.' end
    else 'Loja recusou o pedido de devolução.' end);
  return r;
end $$;
revoke all on function public.respond_return_request(uuid, boolean, text) from public, anon;
grant execute on function public.respond_return_request(uuid, boolean, text) to authenticated;

-- Cliente informa o envio de volta.
create or replace function public.set_return_tracking(p_id uuid, p_carrier text, p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.return_requests;
begin
  select * into r from public.return_requests where id = p_id for update;
  if not found or r.client_id is distinct from auth.uid() then raise exception 'Pedido de devolução não encontrado'; end if;
  if r.kind <> 'return' or r.status not in ('approved', 'in_transit') then
    raise exception 'A devolução ainda não foi aceita pela loja';
  end if;
  if char_length(trim(coalesce(p_code, ''))) < 4 then raise exception 'Informe o código de rastreio'; end if;
  update public.return_requests set status = 'in_transit', return_carrier = nullif(left(trim(coalesce(p_carrier, '')), 80), ''),
    return_tracking_code = left(trim(p_code), 60), shipped_back_at = coalesce(shipped_back_at, now()), updated_at = now()
    where id = r.id;
  perform public.return_request_history(r.order_id, 'Cliente enviou a peça de volta. Rastreio: ' || left(trim(p_code), 60));
end $$;
revoke all on function public.set_return_tracking(uuid, text, text) from public, anon;
grant execute on function public.set_return_tracking(uuid, text, text) to authenticated;

-- Cliente desiste do pedido de devolução (antes do reembolso) ou pede ajuda após recusa.
create or replace function public.client_update_return(p_id uuid, p_action text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.return_requests;
begin
  select * into r from public.return_requests where id = p_id for update;
  if not found or r.client_id is distinct from auth.uid() then raise exception 'Pedido de devolução não encontrado'; end if;
  if p_action = 'cancel' then
    if r.status not in ('requested', 'approved') then raise exception 'Não é possível desistir nesta etapa'; end if;
    update public.return_requests set status = 'cancelled', updated_at = now() where id = r.id;
    perform public.return_request_history(r.order_id, 'Cliente desistiu do pedido de devolução.');
  elsif p_action = 'escalate' then
    if r.status <> 'rejected' then raise exception 'Só é possível pedir ajuda após a recusa da loja'; end if;
    if exists (select 1 from public.return_requests x where x.order_id = r.order_id and x.id <> r.id
        and x.status not in ('rejected', 'cancelled', 'closed', 'refunded')) then
      raise exception 'Já existe outro pedido em andamento';
    end if;
    update public.return_requests set status = 'escalated', admin_note = null,
      details = left(coalesce(details, '') || case when nullif(trim(coalesce(p_note, '')), '') is null then ''
        else E'\n\nPedido de ajuda: ' || trim(p_note) end, 1000), updated_at = now()
      where id = r.id;
    perform public.return_request_history(r.order_id, 'Cliente pediu ajuda à Artenós com a devolução.');
  else
    raise exception 'Ação inválida';
  end if;
end $$;
revoke all on function public.client_update_return(uuid, text, text) from public, anon;
grant execute on function public.client_update_return(uuid, text, text) to authenticated;

-- Admin encerra um caso sem reembolso (o reembolso é feito pelo servidor).
create or replace function public.admin_close_return(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.return_requests;
begin
  if not public.is_active_admin() then raise exception 'Acesso restrito à administração'; end if;
  select * into r from public.return_requests where id = p_id for update;
  if not found then raise exception 'Pedido de devolução não encontrado'; end if;
  if r.status in ('refunded', 'closed', 'cancelled') then raise exception 'Este caso já foi encerrado'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 10 then raise exception 'Explique a decisão ao cliente'; end if;
  update public.return_requests set status = 'closed', admin_note = left(trim(p_note), 1000), updated_at = now()
    where id = r.id;
  perform public.return_request_history(r.order_id, 'Artenós encerrou o pedido de devolução sem reembolso.');
end $$;
revoke all on function public.admin_close_return(uuid, text) from public, anon;
grant execute on function public.admin_close_return(uuid, text) to authenticated;

-- Lista para cliente, loja ou admin (com dados do pedido).
create or replace function public.list_return_requests(p_scope text default 'mine')
returns table (id uuid, order_id uuid, order_code text, client_id uuid, artisan_id uuid,
  client_name text, store_name text, kind text, reason text, details text, status text,
  seller_note text, admin_note text, return_carrier text, return_tracking_code text,
  refund_amount numeric, refund_error text, order_total numeric, order_status text,
  my_role text, created_at timestamptz, updated_at timestamptz, refunded_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_admin boolean := p_scope = 'admin' and public.is_active_admin();
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  if p_scope = 'admin' and not v_admin then raise exception 'Acesso restrito à administração'; end if;
  return query
    select r.id, r.order_id, o.order_code, r.client_id, r.artisan_id,
      cp.full_name, coalesce(ap.store_name, ap.full_name), r.kind, r.reason, r.details, r.status,
      r.seller_note, r.admin_note, r.return_carrier, r.return_tracking_code,
      r.refund_amount, case when v_admin or r.artisan_id = auth.uid() then r.refund_error end,
      o.total_amount, o.status,
      case when v_admin then 'admin' when r.artisan_id = auth.uid() then 'artisan' else 'client' end,
      r.created_at, r.updated_at, r.refunded_at
    from public.return_requests r
    join public.orders o on o.id = r.order_id
    join public.profiles cp on cp.id = r.client_id
    join public.profiles ap on ap.id = r.artisan_id
    where v_admin or r.client_id = auth.uid() or r.artisan_id = auth.uid()
    order by (r.status in ('requested', 'approved', 'in_transit', 'escalated', 'received')) desc, r.updated_at desc
    limit 200;
end $$;
revoke all on function public.list_return_requests(text) from public, anon;
grant execute on function public.list_return_requests(text) to authenticated;

-- Servidor: quem pode disparar o reembolso agora (antes de chamar o Mercado Pago).
create or replace function public.return_refund_context(p_id uuid, p_actor uuid)
returns table (return_id uuid, order_id uuid, checkout_id uuid, mp_payment_id text, payment_mode text,
  collector_artisan_id uuid, amount numeric, allowed boolean, reason text)
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests; o public.orders; c public.checkouts; is_admin boolean; ok boolean; why text;
begin
  select * into r from public.return_requests where id = p_id for update;
  if not found then raise exception 'Pedido de devolução não encontrado'; end if;
  select * into o from public.orders where id = r.order_id;
  select * into c from public.checkouts where id = o.checkout_id;
  is_admin := exists (select 1 from public.admin_users a where a.user_id = p_actor and a.active);
  if r.status in ('refunded', 'cancelled', 'closed') then ok := false; why := 'Este caso já foi encerrado';
  elsif c.id is null or c.mp_payment_id is null then ok := false; why := 'Pagamento do pedido não encontrado';
  elsif is_admin and r.status in ('requested', 'approved', 'in_transit', 'received', 'escalated', 'rejected') then ok := true;
  elsif r.artisan_id = p_actor and r.kind = 'cancel_before_shipping' and r.status = 'approved' then ok := true;
  elsif r.artisan_id = p_actor and r.kind = 'return' and r.status in ('in_transit', 'approved', 'received') then ok := true;
  else ok := false; why := 'Sem permissão para reembolsar nesta etapa';
  end if;
  if ok and r.artisan_id = p_actor and r.kind = 'return' then
    update public.return_requests set status = 'received', received_at = coalesce(received_at, now()), updated_at = now()
      where id = r.id;
  end if;
  return query select r.id, o.id, c.id, c.mp_payment_id, c.payment_mode, c.collector_artisan_id,
    o.total_amount, ok, why;
end $$;
revoke all on function public.return_refund_context(uuid, uuid) from public, anon, authenticated;
grant execute on function public.return_refund_context(uuid, uuid) to service_role;

-- Servidor: registra o resultado do reembolso no Mercado Pago.
create or replace function public.complete_return_refund(p_id uuid, p_ok boolean, p_reference text, p_amount numeric, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.return_requests; o public.orders; c public.checkouts; v_paid boolean;
begin
  select * into r from public.return_requests where id = p_id for update;
  if not found then raise exception 'Pedido de devolução não encontrado'; end if;
  if not p_ok then
    update public.return_requests set refund_error = left(coalesce(p_error, 'Erro no reembolso'), 500), updated_at = now()
      where id = r.id;
    return;
  end if;
  if r.status = 'refunded' then return; end if;
  select * into o from public.orders where id = r.order_id for update;
  select * into c from public.checkouts where id = o.checkout_id;
  update public.return_requests set status = 'refunded', refund_amount = p_amount, refund_reference = left(p_reference, 120),
    refund_error = null, refunded_at = now(), updated_at = now() where id = r.id;
  update public.orders set status = 'refunded', payment_status = 'refunded', updated_at = now() where id = o.id;
  perform public.return_request_history(o.id, 'Reembolso de R$ ' || to_char(p_amount, 'FM999G999G990D00') || ' feito pelo Mercado Pago.');
  -- Cancelamento antes do envio: peças a pronta entrega voltam ao estoque.
  if r.kind = 'cancel_before_shipping' then
    update public.product_variants v set stock = v.stock + i.quantity, updated_at = now()
      from public.order_items i where i.order_id = o.id and i.variant_id = v.id and not coalesce(i.made_to_order, false);
    update public.products p set stock = p.stock + i.quantity, updated_at = now()
      from public.order_items i where i.order_id = o.id and i.variant_id is null and i.product_id = p.id
        and p.stock is not null and not coalesce(i.made_to_order, false);
  end if;
  -- Repasse da loja: pendente -> cancelado. Já pago no modelo manual -> sinaliza para acerto.
  select exists (select 1 from public.payouts p where p.checkout_id = o.checkout_id and p.artisan_id = o.artisan_id
    and p.status in ('paid', 'processing') and coalesce(c.payment_mode, 'central') = 'central') into v_paid;
  update public.payouts p set status = 'cancelled',
    last_error = case when c.payment_mode = 'split' then 'Devolução estornada pelo Mercado Pago (split)' else 'Devolução reembolsada' end
    where p.checkout_id = o.checkout_id and p.artisan_id = o.artisan_id
      and (p.status in ('pending', 'failed') or c.payment_mode = 'split');
  if v_paid then
    update public.payouts p set last_error = 'Devolução reembolsada depois do repasse: descontar da loja'
      where p.checkout_id = o.checkout_id and p.artisan_id = o.artisan_id;
  end if;
end $$;
revoke all on function public.complete_return_refund(uuid, boolean, text, numeric, text) from public, anon, authenticated;
grant execute on function public.complete_return_refund(uuid, boolean, text, numeric, text) to service_role;

commit;
