-- "Cancelar e reembolsar" na tela de Vendas da loja.
-- Rode DEPOIS de 20261130_correcoes_auditoria.sql. Pode ser repetida.
--
-- Por quê: a loja podia marcar um pedido pago como "Cancelado" pelo "Atualizar pedido". Isso só
-- trocava o status: a cliente não recebia o dinheiro de volta e o repasse seguia "A pagar".
-- Agora a loja cancela pelo mesmo fluxo do cancelamento pedido pela cliente: o pedido de
-- cancelamento nasce aceito e o site reembolsa pelo Mercado Pago (/api/returns/refund), o que
-- marca o pedido como reembolsado, cancela o repasse e devolve as peças de pronta entrega ao estoque.
begin;

-- Loja cancela a venda. Devolve o id do pedido de cancelamento (aceito) para o reembolso.
-- Também serve para pedidos já marcados "Cancelado" sem reembolso (o jeito antigo) e para
-- tentar de novo um reembolso que o Mercado Pago recusou.
create or replace function public.seller_cancel_order(p_order_id uuid, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  r public.return_requests;
  v_id uuid;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found or o.artisan_id is distinct from auth.uid() then raise exception 'Venda não encontrada'; end if;
  if public.order_already_refunded(o.id) then raise exception 'Este pedido já foi reembolsado'; end if;
  if coalesce(o.payment_status, '') <> 'paid' then raise exception 'Este pedido não tem pagamento confirmado para reembolsar'; end if;
  if not (o.status in ('payment_confirmed', 'preparing', 'delivery_failed', 'cancelled')
          or (o.status = 'shipped' and o.shipping_provider = 'retirada')) then
    raise exception 'Este pedido já foi enviado. Aguarde a entrega; a cliente pode pedir a devolução pelo site';
  end if;

  -- Cancelamento ou devolução já em aberto para o pedido.
  select * into r from public.return_requests x where x.order_id = o.id
    and x.status not in ('rejected', 'cancelled', 'closed', 'refunded')
    order by x.created_at desc limit 1 for update;
  if found then
    if r.kind <> 'cancel_before_shipping' then
      raise exception 'Já existe uma devolução em andamento para este pedido. Resolva por ela, em Devoluções e cancelamentos';
    end if;
    if r.status = 'requested' then
      -- A cliente já tinha pedido o cancelamento: a loja aceita esse mesmo pedido.
      update public.return_requests set status = 'approved', seller_note = left(v_note, 1000),
        decided_at = now(), updated_at = now() where id = r.id;
      perform public.return_request_history(o.id, 'Loja aceitou o cancelamento. Reembolso em processamento.');
    elsif r.status <> 'approved' then
      raise exception 'O cancelamento deste pedido está com a Artenós. Aguarde a resposta';
    end if;
    return r.id; -- approved: tentativa de novo do reembolso
  end if;

  -- Pedido já marcado "Cancelado" do jeito antigo: a cliente já recebeu a explicação.
  if o.status = 'cancelled' and v_note is null then
    v_note := 'Reembolso do pedido cancelado.';
  end if;
  if char_length(coalesce(v_note, '')) < 10 then
    raise exception 'Explique à cliente, em poucas palavras, por que o pedido foi cancelado';
  end if;
  insert into public.return_requests(order_id, client_id, artisan_id, kind, reason, details, status, seller_note, decided_at)
    values (o.id, o.client_id, o.artisan_id, 'cancel_before_shipping', 'outro', 'Pedido cancelado pela loja.',
      'approved', left(v_note, 1000), now())
    returning id into v_id;
  perform public.return_request_history(o.id, case when o.status = 'cancelled'
    then 'Loja iniciou o reembolso do pedido cancelado.'
    else left('Loja cancelou o pedido: ' || v_note, 480) || ' Reembolso em processamento.' end);
  return v_id;
end $$;
revoke all on function public.seller_cancel_order(uuid, text) from public, anon;
grant execute on function public.seller_cancel_order(uuid, text) to authenticated;

-- Trava: pedido pago não vira "Cancelado" sem reembolso. O cancelamento passa a ser só pelo
-- reembolso (o pedido vira "Reembolsado"). Pedidos já cancelados do jeito antigo não mudam.
create or replace function public.orders_paid_cancel_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled'
     and coalesce(old.payment_status, '') = 'paid' and coalesce(new.payment_status, '') = 'paid' then
    raise exception 'Pedido pago não pode ser só marcado como cancelado. Use "Cancelar e reembolsar" em Vendas: a cliente recebe o dinheiro de volta';
  end if;
  return new;
end $$;
drop trigger if exists orders_paid_cancel_guard on public.orders;
create trigger orders_paid_cancel_guard before update of status on public.orders
  for each row execute function public.orders_paid_cancel_guard();

commit;
