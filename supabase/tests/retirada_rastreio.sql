-- Teste da retirada na loja e do rastreio obrigatório (rodar SOMENTE em banco local
-- de teste, depois de 20261119_retirada_rastreio.sql). Tudo é desfeito no final.
begin;
set local client_min_messages = warning;
set constraints public.require_tracking_on_ship immediate;

insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-0000000003a1', 'loja-retirada@teste.local'),
  ('00000000-0000-0000-0000-0000000003c1', 'cliente-retirada@teste.local'),
  ('00000000-0000-0000-0000-0000000003c2', 'curioso@teste.local');
delete from public.profiles where id in ('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000003c1','00000000-0000-0000-0000-0000000003c2');
insert into public.profiles(id, account_type, approval_status, full_name, email, document, phone, cep, address, address_number, city, state, store_name, terms_accepted_at, birth_date)
values
  ('00000000-0000-0000-0000-0000000003a1','artisan','active','Loja Retirada','loja-retirada@teste.local','11144477735','17999990061','15086426','Rua A','1','Rio Preto','SP','Loja Retirada',now(),'1990-01-01'),
  ('00000000-0000-0000-0000-0000000003c1','client','active','Cliente Retirada','cliente-retirada@teste.local','52998224725','17999990062','15086426','Rua C','3','Rio Preto','SP',null,now(),null),
  ('00000000-0000-0000-0000-0000000003c2','client','active','Curioso','curioso@teste.local','39053344705','17999990063','01001000','Rua D','4','São Paulo','SP',null,now(),null);
insert into public.artisan_store_settings(artisan_id, accepts_custom_orders) values ('00000000-0000-0000-0000-0000000003a1', true) on conflict do nothing;
insert into public.products(id, artisan_id, name, price, active, stock, description) values
  ('00000000-0000-0000-0000-0000000003f1','00000000-0000-0000-0000-0000000003a1','Vaso',50,true,5,'Vaso');

do $$
declare
  a uuid := '00000000-0000-0000-0000-0000000003a1'; cli uuid := '00000000-0000-0000-0000-0000000003c1';
  q uuid; c uuid; o uuid; failed boolean; r record; rr uuid;
begin
  -- Configuração: cliente não configura; loja precisa do endereço para ligar.
  perform set_config('request.jwt.claim.sub', cli::text, true);
  failed := false;
  begin perform public.save_my_pickup_settings(true, 'Rua A, 1', null); exception when others then failed := true; end;
  assert failed, 'cliente não configura retirada';
  perform set_config('request.jwt.claim.sub', a::text, true);
  failed := false;
  begin perform public.save_my_pickup_settings(true, '', null); exception when others then failed := true; end;
  assert failed, 'endereço obrigatório';
  perform public.save_my_pickup_settings(true, 'Rua A, 1 - Centro', 'Seg a sex, 9h às 17h');
  select * into r from public.get_my_pickup_settings();
  assert r.enabled and r.address = 'Rua A, 1 - Centro' and r.city = 'Rio Preto', 'configuração salva';

  -- Compra com retirada (cotação "retirada", frete zero).
  perform set_config('request.jwt.claim.sub', cli::text, true);
  perform public.start_buy_now('00000000-0000-0000-0000-0000000003f1', 1);
  q := gen_random_uuid();
  insert into public.shipping_quotes(id, client_id, artisan_id, provider, destination_cep, cart_signature, service_id, service_name, company_name, price,
    carrier_delivery_min_days, carrier_delivery_max_days, production_time_days, total_delivery_min_days, total_delivery_max_days)
  values (q, cli, a, 'retirada', '15086426', public.current_buy_now_signature(cli, a, '15086426'), 0, 'Retirar em Rio Preto/SP', 'Retirada na loja', 0, 0, 0, 0, 0, 0);
  c := public.create_checkout_from_item(q);
  assert (select total_amount from public.checkouts where id = c) = 50, 'sem frete';
  perform public.begin_checkout_payment(c);
  perform public.finalize_checkout(c, 'mp-retirada-1', 'pix', 0.5, 8, 0);
  select id into o from public.orders where checkout_id = c;
  assert (select shipping_provider from public.orders where id = o) = 'retirada', 'pedido de retirada';

  -- Endereço só para quem participa do pedido.
  assert (select address from public.get_order_pickup(o)) = 'Rua A, 1 - Centro', 'cliente vê o endereço';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000003c2', true);
  assert not exists (select 1 from public.get_order_pickup(o)), 'outra pessoa não vê';

  -- Retirada: "pronto para retirada" sem rastreio é permitido.
  update public.orders set status = 'shipped' where id = o;
  -- Ainda dá para cancelar enquanto não retirou.
  perform set_config('request.jwt.claim.sub', cli::text, true);
  rr := public.request_order_return(o, 'arrependimento', null);
  assert (select kind from public.return_requests where id = rr) = 'cancel_before_shipping', 'cancelar antes de retirar';
  update public.return_requests set status = 'cancelled' where id = rr;
  update public.orders set status = 'delivered' where id = o;

  -- Envio normal: sem rastreio não pode marcar como enviado.
  update public.orders set shipping_provider = 'melhor_envio', status = 'preparing', tracking_code = null where id = o;
  failed := false;
  begin update public.orders set status = 'shipped' where id = o; exception when others then failed := sqlerrm ilike '%rastreio%'; end;
  assert failed, 'rastreio obrigatório';
  failed := false;
  begin update public.orders set status = 'shipped', tracking_code = 'AB' where id = o; exception when others then failed := true; end;
  assert failed, 'código curto recusado';
  update public.orders set status = 'shipped', tracking_code = 'BR123456789BR' where id = o;
  assert (select status from public.orders where id = o) = 'shipped', 'com rastreio passa';
  -- Mudanças que não são de status não são barradas.
  update public.orders set invoice_number = '123' where id = o;
end $$;

select 'ok: retirada_rastreio' as resultado;
rollback;
