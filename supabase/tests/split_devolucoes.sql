-- Teste do split, compra de uma loja por vez, repasse manual e devoluções
-- (rodar SOMENTE em banco local de teste, depois de 20261118_split_devolucoes.sql).
-- Tudo é desfeito no final.
begin;
set local client_min_messages = warning;

insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-0000000002a1', 'loja-a@teste.local'),
  ('00000000-0000-0000-0000-0000000002a2', 'loja-b@teste.local'),
  ('00000000-0000-0000-0000-0000000002c1', 'cliente-split@teste.local'),
  ('00000000-0000-0000-0000-0000000002d1', 'admin-split@teste.local');
delete from public.profiles where id in ('00000000-0000-0000-0000-0000000002a1','00000000-0000-0000-0000-0000000002a2','00000000-0000-0000-0000-0000000002c1');
insert into public.profiles(id, account_type, approval_status, full_name, email, document, phone, cep, address, address_number, city, state, store_name, terms_accepted_at, birth_date)
values
  ('00000000-0000-0000-0000-0000000002a1','artisan','active','Loja A','loja-a@teste.local','11144477735','17999990051','15086426','Rua A','1','Rio Preto','SP','Loja A',now(),'1990-01-01'),
  ('00000000-0000-0000-0000-0000000002a2','artisan','active','Loja B','loja-b@teste.local','39053344705','17999990052','15086426','Rua B','2','Rio Preto','SP','Loja B',now(),'1990-01-01'),
  ('00000000-0000-0000-0000-0000000002c1','client','active','Cliente Split','cliente-split@teste.local','52998224725','17999990053','01001000','Rua C','3','São Paulo','SP',null,now(),null);
insert into public.admin_users(user_id, role) values ('00000000-0000-0000-0000-0000000002d1', 'owner');
insert into public.artisan_store_settings(artisan_id, accepts_custom_orders) values
  ('00000000-0000-0000-0000-0000000002a1', true), ('00000000-0000-0000-0000-0000000002a2', true) on conflict do nothing;
insert into public.products(id, artisan_id, name, price, active, stock, description) values
  ('00000000-0000-0000-0000-0000000002f1','00000000-0000-0000-0000-0000000002a1','Vaso A',50,true,5,'Vaso'),
  ('00000000-0000-0000-0000-0000000002f2','00000000-0000-0000-0000-0000000002a2','Cesta B',30,true,5,'Cesta');
update public.platform_pricing_settings set platform_fee_percent = 8, item_fee_amount = 4 where id = 1;
insert into public.payout_accounts(artisan_id, pix_key_type, pix_key) values ('00000000-0000-0000-0000-0000000002a2', 'EMAIL', 'loja-b@teste.local');

do $$
declare
  a uuid := '00000000-0000-0000-0000-0000000002a1'; b uuid := '00000000-0000-0000-0000-0000000002a2';
  cli uuid := '00000000-0000-0000-0000-0000000002c1'; adm uuid := '00000000-0000-0000-0000-0000000002d1';
  qa uuid := gen_random_uuid(); qb uuid := gen_random_uuid();
  ca uuid; cb uuid; c2 uuid; ord_a uuid; ord_b uuid; rr uuid; r record; failed boolean; ck public.checkouts;
begin
  perform set_config('request.jwt.claim.sub', cli::text, true);
  perform public.add_to_cart('00000000-0000-0000-0000-0000000002f1', 2, null);
  perform public.add_to_cart('00000000-0000-0000-0000-0000000002f2', 1, null);
  insert into public.shipping_quotes(id, client_id, artisan_id, destination_cep, cart_signature, service_id, service_name, company_name, price,
    carrier_delivery_min_days, carrier_delivery_max_days, production_time_days, total_delivery_min_days, total_delivery_max_days)
  values (qa, cli, a, '01001000', public.current_cart_shipping_signature(cli, a, '01001000'), 1, 'PAC', 'Correios', 15, 1, 3, 0, 1, 3),
         (qb, cli, b, '01001000', public.current_cart_shipping_signature(cli, b, '01001000'), 1, 'PAC', 'Correios', 12, 1, 3, 0, 1, 3);
  insert into public.cart_shipping_selections(client_id, artisan_id, quote_id) values (cli, a, qa), (cli, b, qb);

  -- Uma loja por vez: a compra da loja A só tem as peças da loja A.
  ca := public.create_checkout_from_cart(a);
  assert (select count(distinct artisan_id) from public.checkout_items where checkout_id = ca) = 1, 'só uma loja';
  assert (select total_amount from public.checkouts where id = ca) = 115, 'total loja A (100 + 15)';
  -- Trocar de loja antes de pagar substitui a compra (libera a reserva).
  cb := public.create_checkout_from_cart(b);
  assert (select status from public.checkouts where id = ca) = 'cancelled', 'compra anterior liberada';
  assert (select stock from public.products where id = '00000000-0000-0000-0000-0000000002f1') = 5, 'estoque devolvido';
  assert (select total_amount from public.checkouts where id = cb) = 42, 'total loja B (30 + 12)';
  -- Loja sem peças no carrinho.
  failed := false;
  begin perform public.create_checkout_from_cart(cli); exception when others then failed := true; end;
  assert failed, 'loja sem peças recusada';
  -- Pagamento iniciado bloqueia abrir outra.
  perform public.begin_checkout_payment(cb);
  failed := false;
  begin perform public.create_checkout_from_cart(a); exception when others then failed := sqlerrm ilike '%pagamento em andamento%'; end;
  assert failed, 'pagamento em andamento bloqueia';

  -- Loja B sem Mercado Pago conectado: modelo central, repasse manual.
  perform set_config('request.jwt.claim.sub', '', true);
  perform public.set_checkout_payment_mode(cb, 'central', null, null);
  perform public.finalize_checkout(cb, 'mp-split-b', 'pix', 0.42, 8, 0);
  select id into ord_b from public.orders where checkout_id = cb;
  assert (select status from public.payouts where checkout_id = cb) = 'pending', 'repasse manual pendente';

  -- Compra da loja A em split: comissão = 8% de 100 + 2 × 4 = 16.
  perform set_config('request.jwt.claim.sub', cli::text, true);
  insert into public.shipping_quotes(id, client_id, artisan_id, destination_cep, cart_signature, service_id, service_name, company_name, price,
    carrier_delivery_min_days, carrier_delivery_max_days, production_time_days, total_delivery_min_days, total_delivery_max_days)
  values (gen_random_uuid(), cli, a, '01001000', public.current_cart_shipping_signature(cli, a, '01001000'), 1, 'PAC', 'Correios', 15, 1, 3, 0, 1, 3)
  returning id into qa;
  update public.cart_shipping_selections set quote_id = qa where client_id = cli and artisan_id = a;
  -- (a compra B já foi paga, então a loja A pode ser aberta)
  ca := public.create_checkout_from_cart(a);
  perform set_config('request.jwt.claim.sub', '', true);
  ck := public.set_checkout_payment_mode(ca, 'split', a, '123456');
  assert ck.payment_mode = 'split' and ck.application_fee = 16, 'comissão split: ' || ck.application_fee;
  perform public.begin_checkout_payment(ca);
  -- Depois de iniciar o pagamento o modo não muda.
  ck := public.set_checkout_payment_mode(ca, 'central', null, null);
  assert ck.payment_mode = 'split', 'modo congelado';
  perform public.finalize_checkout(ca, 'mp-split-a', 'pix', 1.14, 8, 0);
  perform public.settle_split_payouts(ca);
  select * into r from public.payouts where checkout_id = ca;
  assert r.status = 'paid' and r.mp_payout_id = 'split:mp-split-a', 'repasse split nasce pago';
  select id into ord_a from public.orders where checkout_id = ca;

  -- Admin: lista e baixa do repasse manual.
  perform set_config('request.jwt.claim.sub', b::text, true);
  failed := false;
  begin perform public.admin_list_payouts('pending'); exception when others then failed := true; end;
  assert failed, 'loja não vê o painel de repasses';
  perform set_config('request.jwt.claim.sub', adm::text, true);
  assert (select count(*) from public.admin_list_payouts('pending') where checkout_id = cb) = 1, 'admin vê repasse pendente';
  assert (select pix_key from public.admin_list_payouts('pending') where checkout_id = cb) = 'loja-b@teste.local', 'chave pix visível';
  perform public.admin_mark_payout_paid((select id from public.payouts where checkout_id = cb), 'E1234567890');
  assert (select status from public.payouts where checkout_id = cb) = 'paid', 'repasse marcado como pago';

  -- Devolução antes do envio (pedido A, split): loja aceita -> servidor reembolsa.
  perform set_config('request.jwt.claim.sub', cli::text, true);
  rr := public.request_order_return(ord_a, 'arrependimento', null);
  assert (select kind from public.return_requests where id = rr) = 'cancel_before_shipping', 'desistência antes do envio';
  failed := false;
  begin perform public.request_order_return(ord_a, 'arrependimento', null); exception when others then failed := true; end;
  assert failed, 'um pedido de devolução aberto por vez';
  perform set_config('request.jwt.claim.sub', b::text, true);
  failed := false;
  begin perform public.respond_return_request(rr, true, null); exception when others then failed := true; end;
  assert failed, 'outra loja não responde';
  perform set_config('request.jwt.claim.sub', a::text, true);
  perform public.respond_return_request(rr, true, null);
  perform set_config('request.jwt.claim.sub', '', true);
  select * into r from public.return_refund_context(rr, a);
  assert r.allowed and r.amount = 115 and r.payment_mode = 'split' and r.mp_payment_id = 'mp-split-a', 'contexto do reembolso';
  select * into r from public.return_refund_context(rr, cli);
  assert not r.allowed, 'cliente não dispara reembolso';
  perform public.complete_return_refund(rr, true, 'refund-1', 115, null);
  assert (select status from public.return_requests where id = rr) = 'refunded', 'devolução reembolsada';
  assert (select status from public.orders where id = ord_a) = 'refunded', 'pedido reembolsado';
  assert (select stock from public.products where id = '00000000-0000-0000-0000-0000000002f1') = 5, 'estoque volta no cancelamento';
  assert (select status from public.payouts where checkout_id = ca) = 'cancelled', 'repasse split cancelado';

  -- Devolução após a entrega (pedido B, central, repasse já pago).
  update public.orders set status = 'delivered', delivered_at = now() - interval '2 days' where id = ord_b;
  perform set_config('request.jwt.claim.sub', cli::text, true);
  rr := public.request_order_return(ord_b, 'defeito', 'Alça soltou');
  perform set_config('request.jwt.claim.sub', b::text, true);
  failed := false;
  begin perform public.respond_return_request(rr, false, 'curto'); exception when others then failed := true; end;
  assert failed, 'recusa exige explicação';
  perform public.respond_return_request(rr, false, 'A peça foi usada e está sem defeito de fabricação.');
  perform set_config('request.jwt.claim.sub', cli::text, true);
  perform public.client_update_return(rr, 'escalate', 'Tenho fotos do defeito');
  assert (select status from public.return_requests where id = rr) = 'escalated', 'caso com a Artenós';
  assert (select count(*) from public.list_return_requests('mine') where id = rr) = 1, 'cliente vê o caso';
  perform set_config('request.jwt.claim.sub', b::text, true);
  assert (select my_role from public.list_return_requests('mine') where id = rr) = 'artisan', 'loja vê o caso';
  perform set_config('request.jwt.claim.sub', adm::text, true);
  assert (select count(*) from public.list_return_requests('admin') where id = rr) = 1, 'admin vê o caso';
  perform set_config('request.jwt.claim.sub', '', true);
  select * into r from public.return_refund_context(rr, adm);
  assert r.allowed and r.amount = 42, 'admin pode reembolsar caso escalado';
  perform public.complete_return_refund(rr, true, 'refund-2', 42, null);
  assert (select last_error from public.payouts where checkout_id = cb) like '%descontar da loja%', 'repasse já pago sinalizado';

  -- Fluxo completo com envio de volta (nova compra loja B entregue há 3 dias).
  perform set_config('request.jwt.claim.sub', cli::text, true);
  perform public.add_to_cart('00000000-0000-0000-0000-0000000002f2', 1, null);
  delete from public.cart_shipping_selections where client_id = cli;
  insert into public.shipping_quotes(id, client_id, artisan_id, destination_cep, cart_signature, service_id, service_name, company_name, price,
    carrier_delivery_min_days, carrier_delivery_max_days, production_time_days, total_delivery_min_days, total_delivery_max_days)
  values (gen_random_uuid(), cli, b, '01001000', public.current_cart_shipping_signature(cli, b, '01001000'), 1, 'PAC', 'Correios', 12, 1, 3, 0, 1, 3)
  returning id into qb;
  insert into public.cart_shipping_selections(client_id, artisan_id, quote_id) values (cli, b, qb);
  c2 := public.create_checkout_from_cart(b);
  perform set_config('request.jwt.claim.sub', '', true);
  perform public.begin_checkout_payment(c2);
  perform public.finalize_checkout(c2, 'mp-split-c', 'pix', 0.42, 8, 0);
  select id into ord_b from public.orders where checkout_id = c2;
  update public.orders set status = 'delivered', delivered_at = now() - interval '3 days' where id = ord_b;
  perform set_config('request.jwt.claim.sub', cli::text, true);
  rr := public.request_order_return(ord_b, 'arrependimento', null);
  failed := false;
  begin perform public.set_return_tracking(rr, 'Correios', 'BR123456789BR'); exception when others then failed := true; end;
  assert failed, 'rastreio só depois do aceite';
  perform set_config('request.jwt.claim.sub', b::text, true);
  perform public.respond_return_request(rr, true, 'Pode enviar pelos Correios.');
  perform set_config('request.jwt.claim.sub', cli::text, true);
  perform public.set_return_tracking(rr, 'Correios', 'BR123456789BR');
  assert (select status from public.return_requests where id = rr) = 'in_transit', 'em trânsito';
  perform set_config('request.jwt.claim.sub', '', true);
  select * into r from public.return_refund_context(rr, b);
  assert r.allowed, 'loja confirma o recebimento';
  assert (select status from public.return_requests where id = rr) = 'received', 'recebido';
  perform public.complete_return_refund(rr, true, 'refund-3', 42, null);
  assert (select status from public.payouts where checkout_id = c2) = 'cancelled', 'repasse pendente cancelado';

  -- Arrependimento fora do prazo de 7 dias.
  update public.orders set status = 'delivered', delivered_at = now() - interval '10 days' where id = ord_a;
  update public.return_requests set status = 'closed' where order_id = ord_a;
  perform set_config('request.jwt.claim.sub', cli::text, true);
  failed := false;
  begin perform public.request_order_return(ord_a, 'arrependimento', null); exception when others then failed := true; end;
  assert failed, 'arrependimento só em 7 dias';
end $$;

select 'ok: split_devolucoes' as resultado;
rollback;
