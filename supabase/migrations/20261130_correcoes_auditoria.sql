-- Correções da auditoria de segurança (novembro/2026).
-- Rode DEPOIS de todas as outras (inclusive 20261119_retirada_rastreio.sql). Pode ser repetida.
-- Cada bloco deixa o banco no estado seguro, qualquer que tenha sido a ordem dos scripts antigos.
--
-- ATENÇÃO, ORDEM DO DEPLOY: publique primeiro o código do site (o cadastro deixou de chamar
-- is_registration_document_available) e só depois rode este arquivo.
begin;

-- =====================================================================
-- 1) Cadastro: o banco decide o approval_status (nunca os metadados do navegador)
--    Mesma versão de seguranca_aprovacao.sql / permitir_usuario_administrativo.sql.
-- =====================================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  selected_account_type public.account_type;
  selected_approval_status public.approval_status;
begin
  -- Contas internas criadas manualmente no painel não usam o cadastro público.
  if new.raw_user_meta_data->>'account_type' is null then
    return new;
  end if;
  if new.raw_user_meta_data->>'account_type' not in ('client', 'artisan') then
    raise exception 'Tipo de conta inválido';
  end if;

  selected_account_type := (new.raw_user_meta_data->>'account_type')::public.account_type;
  selected_approval_status := case
    when selected_account_type = 'client' then 'active'::public.approval_status
    when new.raw_user_meta_data->>'registration_mode' = 'assisted' then 'assisted_review'::public.approval_status
    else 'pending_review'::public.approval_status
  end;

  insert into public.profiles (
    id, account_type, approval_status, full_name, email, document, phone,
    cep, address, address_number, city, state, store_name, specialty, story,
    terms_accepted_at
  ) values (
    new.id, selected_account_type, selected_approval_status,
    new.raw_user_meta_data->>'full_name', new.email,
    new.raw_user_meta_data->>'document', new.raw_user_meta_data->>'phone',
    new.raw_user_meta_data->>'cep', new.raw_user_meta_data->>'address',
    new.raw_user_meta_data->>'address_number', new.raw_user_meta_data->>'city',
    new.raw_user_meta_data->>'state',
    case when selected_account_type = 'artisan' then new.raw_user_meta_data->>'store_name' end,
    case when selected_account_type = 'artisan' then new.raw_user_meta_data->>'specialty' end,
    case when selected_account_type = 'artisan' then new.raw_user_meta_data->>'story' end,
    (new.raw_user_meta_data->>'terms_accepted_at')::timestamptz
  );
  return new;
end $$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- =====================================================================
-- 2) Compras "de teste" antigas: somem de vez
--    checkout_cart() criava pedidos pagos sem pagamento; só um REVOKE o protegia.
-- =====================================================================
drop function if exists public.checkout_cart();
drop policy if exists "TESTE - cliente cria pedido" on public.orders;

-- =====================================================================
-- 3) CPF/CNPJ: a consulta anônima "este documento já existe?" deixa de ser pública
--    O cadastro já recusa documento repetido (índice único) com mensagem amigável.
-- =====================================================================
do $$
begin
  if to_regprocedure('public.is_registration_document_available(text)') is not null then
    revoke all on function public.is_registration_document_available(text) from public, anon, authenticated;
    grant execute on function public.is_registration_document_available(text) to service_role;
  end if;
end $$;

-- =====================================================================
-- 4) Mensagens: a hora da mensagem é sempre a do servidor
--    (a política antiga de INSERT direto deixava o cliente escolher created_at).
-- =====================================================================
create or replace function public.messages_server_timestamp()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.created_at := now();
  return new;
end $$;
revoke all on function public.messages_server_timestamp() from public, anon, authenticated;

drop trigger if exists messages_00_server_timestamp on public.messages;
create trigger messages_00_server_timestamp before insert on public.messages
  for each row execute function public.messages_server_timestamp();

-- =====================================================================
-- 5) Conta em exclusão: loja não volta para a vitrine nem é editada
--    (antes dependia só do banimento no Auth e da expiração do token).
-- =====================================================================
create or replace function public.is_public_artisan(candidate_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles profile
    where profile.id = candidate_id
      and profile.account_type = 'artisan'
      and profile.approval_status = 'active'
      and profile.account_status = 'active'
  ) and public.moderation_suspended_until(candidate_id) is null;
$$;
revoke all on function public.is_public_artisan(uuid) from public;
grant execute on function public.is_public_artisan(uuid) to anon, authenticated;

-- Quem pediu exclusão não cria nem altera peças, opções e dados da loja.
-- Limpezas do próprio servidor (service_role, auth.uid() nulo) e a administração seguem livres.
create or replace function public.account_lifecycle_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  if auth.uid() is null or coalesce(public.is_active_admin(), false) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select p.account_status into v_status from public.profiles p where p.id = auth.uid();
  if v_status is not null and v_status <> 'active' then
    raise exception 'Sua conta está em processo de exclusão. Para voltar a vender, cancele o pedido de exclusão.'
      using errcode = 'check_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.account_lifecycle_guard() from public, anon, authenticated;

do $$
declare v_table text;
begin
  foreach v_table in array array['products', 'product_variants', 'artisan_store_settings', 'store_pickup_settings'] loop
    if to_regclass('public.' || v_table) is not null then
      execute format('drop trigger if exists account_lifecycle_guard on public.%I', v_table);
      execute format('create trigger account_lifecycle_guard before insert or update on public.%I
        for each row execute function public.account_lifecycle_guard()', v_table);
    end if;
  end loop;
end $$;

-- =====================================================================
-- 6) Fotos da peça: só arquivos do Storage do projeto, na pasta da própria peça
--    (antes bastava a URL "conter" o caminho, em qualquer site).
-- =====================================================================
create or replace function public.product_image_url_ok(p_url text, p_artisan_id uuid, p_product_id uuid)
returns boolean language sql immutable set search_path = '' as $$
  select p_url ~ ('^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/artenos-store-assets/'
    || p_artisan_id::text || '/products/' || p_product_id::text || '/[A-Za-z0-9_-]+\.[A-Za-z0-9]{2,5}$');
$$;
revoke all on function public.product_image_url_ok(text, uuid, uuid) from public, anon, authenticated;

create or replace function public.products_gallery_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_url text;
begin
  if auth.uid() is null or coalesce(public.is_active_admin(), false) then return new; end if;
  if tg_op = 'UPDATE' and new.gallery_urls is not distinct from old.gallery_urls then return new; end if;
  foreach v_url in array coalesce(new.gallery_urls, '{}') loop
    if not public.product_image_url_ok(v_url, new.artisan_id, new.id) then
      raise exception 'Foto inválida. Envie as fotos pelo formulário da peça' using errcode = 'check_violation';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.products_gallery_guard() from public, anon, authenticated;

create or replace function public.product_variants_image_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_artisan uuid;
begin
  if auth.uid() is null or coalesce(public.is_active_admin(), false) or new.image_url is null then return new; end if;
  if tg_op = 'UPDATE' and new.image_url is not distinct from old.image_url then return new; end if;
  select p.artisan_id into v_artisan from public.products p where p.id = new.product_id;
  if v_artisan is null or not public.product_image_url_ok(new.image_url, v_artisan, new.product_id) then
    raise exception 'Foto inválida. Envie as fotos pelo formulário da peça' using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke all on function public.product_variants_image_guard() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.products') is not null then
    drop trigger if exists products_gallery_guard on public.products;
    create trigger products_gallery_guard before insert or update on public.products
      for each row execute function public.products_gallery_guard();
  end if;
  if to_regclass('public.product_variants') is not null then
    drop trigger if exists product_variants_image_guard on public.product_variants;
    create trigger product_variants_image_guard before insert or update on public.product_variants
      for each row execute function public.product_variants_image_guard();
  end if;
end $$;

-- =====================================================================
-- 7) Devoluções: o reembolso vale por PEDIDO, não por pedido de devolução
--    Pedido já reembolsado não pode ser reaberto nem reembolsado de novo.
-- =====================================================================
create or replace function public.order_already_refunded(p_order_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders o where o.id = p_order_id
      and (o.status = 'refunded' or o.payment_status = 'refunded'))
    or exists (select 1 from public.return_requests r where r.order_id = p_order_id and r.status = 'refunded');
$$;
revoke all on function public.order_already_refunded(uuid) from public, anon, authenticated;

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
    if public.order_already_refunded(r.order_id) then
      raise exception 'Este pedido já foi reembolsado';
    end if;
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
  elsif public.order_already_refunded(o.id) or c.status = 'refunded' then ok := false; why := 'Este pedido já foi reembolsado';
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

-- Igual à de 20261118, mas não devolve ao estoque duas vezes se o pedido já estava reembolsado
-- (por exemplo, quando o aviso de reembolso do Mercado Pago chegou antes).
create or replace function public.complete_return_refund(p_id uuid, p_ok boolean, p_reference text, p_amount numeric, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.return_requests; o public.orders; c public.checkouts; v_paid boolean; v_was_refunded boolean;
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
  v_was_refunded := o.status = 'refunded' or o.payment_status = 'refunded';
  update public.return_requests set status = 'refunded', refund_amount = p_amount, refund_reference = left(p_reference, 120),
    refund_error = null, refunded_at = now(), updated_at = now() where id = r.id;
  update public.orders set status = 'refunded', payment_status = 'refunded', updated_at = now() where id = o.id;
  perform public.return_request_history(o.id, 'Reembolso de R$ ' || to_char(p_amount, 'FM999G999G990D00') || ' feito pelo Mercado Pago.');
  -- Cancelamento antes do envio: peças a pronta entrega voltam ao estoque (uma vez só).
  if r.kind = 'cancel_before_shipping' and not v_was_refunded then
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

-- =====================================================================
-- 8) Reembolso ou estorno total feito no Mercado Pago chega aos pedidos
--    Antes só a compra (checkouts) mudava; os pedidos seguiam "pagos" e enviáveis.
-- =====================================================================
create or replace function public.mark_checkout_refunded(p_checkout_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_updated integer;
  v_paid integer := 0;
  v_order record;
begin
  update public.checkouts set status = 'refunded'
   where id = p_checkout_id and status = 'approved';
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return 0;
  end if;

  for v_order in
    select o.id, o.status from public.orders o
     where o.checkout_id = p_checkout_id
       and o.status is distinct from 'refunded' and o.payment_status is distinct from 'refunded'
     for update
  loop
    -- Ainda não enviado: as peças a pronta entrega voltam ao estoque.
    if v_order.status in ('payment_confirmed', 'preparing') then
      update public.product_variants v set stock = v.stock + i.quantity, updated_at = now()
        from public.order_items i where i.order_id = v_order.id and i.variant_id = v.id and not coalesce(i.made_to_order, false);
      update public.products p set stock = p.stock + i.quantity, updated_at = now()
        from public.order_items i where i.order_id = v_order.id and i.variant_id is null and i.product_id = p.id
          and p.stock is not null and not coalesce(i.made_to_order, false);
    end if;
    update public.orders set status = 'refunded', payment_status = 'refunded', updated_at = now() where id = v_order.id;
    insert into public.order_status_history(order_id, status, description)
      values (v_order.id, 'refunded', 'Pagamento reembolsado ou estornado pelo Mercado Pago.');
  end loop;

  update public.payouts set status = 'cancelled'
   where checkout_id = p_checkout_id and status in ('pending', 'failed');

  select count(*) into v_paid from public.payouts
   where checkout_id = p_checkout_id and status in ('paid', 'processing');
  return v_paid;
end $$;
revoke all on function public.mark_checkout_refunded(uuid) from public, anon, authenticated;
grant execute on function public.mark_checkout_refunded(uuid) to service_role;

commit;
