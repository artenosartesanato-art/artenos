-- Teste das correções da auditoria (rodar SOMENTE em banco local de teste,
-- depois de 20261130_correcoes_auditoria.sql). Tudo é desfeito no final.
begin;
set local client_min_messages = warning;

-- 1) Cadastro: approval_status enviado pelo navegador é ignorado.
insert into auth.users(id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000004a9', 'loja-autoaprovada@teste.local',
   '{"account_type":"artisan","approval_status":"active","full_name":"Loja Auto","document":"11144477735",
     "phone":"17999990071","cep":"15086426","address":"Rua A","address_number":"1","city":"Rio Preto","state":"SP",
     "store_name":"Loja Auto","specialty":"Cerâmica","story":"História","terms_accepted_at":"2026-01-01T00:00:00Z",
     "birth_date":"1990-01-01"}');

insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-0000000004a1', 'loja-auditoria@teste.local'),
  ('00000000-0000-0000-0000-0000000004c1', 'cliente-auditoria@teste.local'),
  ('00000000-0000-0000-0000-0000000004d1', 'admin-auditoria@teste.local');
delete from public.profiles where id in ('00000000-0000-0000-0000-0000000004a1','00000000-0000-0000-0000-0000000004c1');
insert into public.profiles(id, account_type, approval_status, full_name, email, document, phone, cep, address, address_number, city, state, store_name, terms_accepted_at, birth_date)
values
  ('00000000-0000-0000-0000-0000000004a1','artisan','active','Loja Auditoria','loja-auditoria@teste.local','52998224725','17999990072','15086426','Rua A','1','Rio Preto','SP','Loja Auditoria',now(),'1990-01-01'),
  ('00000000-0000-0000-0000-0000000004c1','client','active','Cliente Auditoria','cliente-auditoria@teste.local','39053344705','17999990073','15086426','Rua C','3','Rio Preto','SP',null,now(),null);
insert into public.admin_users(user_id, role, active) values ('00000000-0000-0000-0000-0000000004d1', 'owner', true)
  on conflict (user_id) do update set active = true;
insert into public.products(id, artisan_id, name, price, active, stock) values
  ('00000000-0000-0000-0000-0000000004f1','00000000-0000-0000-0000-0000000004a1','Vaso',10,true,1);
insert into public.conversations(id, client_id, artisan_id, product_name_snapshot) values
  ('00000000-0000-0000-0000-0000000004e1','00000000-0000-0000-0000-0000000004c1','00000000-0000-0000-0000-0000000004a1','Vaso');

do $$
declare
  a uuid := '00000000-0000-0000-0000-0000000004a1'; cli uuid := '00000000-0000-0000-0000-0000000004c1';
  adm uuid := '00000000-0000-0000-0000-0000000004d1'; p uuid := '00000000-0000-0000-0000-0000000004f1';
  failed boolean; r record; v_status text;
begin
  select approval_status::text into v_status from public.profiles where id = '00000000-0000-0000-0000-0000000004a9';
  assert v_status = 'pending_review', 'loja nasce em análise mesmo enviando approval_status=active';

  -- 2) Compra de teste sem pagamento e política de teste não existem mais.
  assert to_regprocedure('public.checkout_cart()') is null, 'checkout_cart removida';
  assert not exists (select 1 from pg_policy where polname = 'TESTE - cliente cria pedido'), 'política de teste removida';

  -- 3) CPF/CNPJ: visitante não consulta.
  assert to_regprocedure('public.is_registration_document_available(text)') is null
      or not has_function_privilege('anon', 'public.is_registration_document_available(text)', 'execute'),
    'consulta de documento fechada para anon';

  -- 4) Mensagem: created_at é sempre o do servidor.
  insert into public.messages(conversation_id, sender_id, body, created_at)
    values ('00000000-0000-0000-0000-0000000004e1', cli, 'mensagem de teste', now() + interval '10 years');
  assert (select max(created_at) from public.messages where conversation_id = '00000000-0000-0000-0000-0000000004e1')
    <= now() + interval '1 minute', 'created_at do cliente ignorado';

  -- 5) Galeria: só o Storage do projeto, na pasta da peça.
  perform set_config('request.jwt.claim.sub', a::text, true);
  failed := false;
  begin
    perform public.save_my_product_options(p, array['https://example.invalid/storage/v1/object/public/artenos-store-assets/'
      || a || '/products/' || p || '/a.jpg'], '{}', '[]'::jsonb);
  exception when others then failed := true; end;
  assert failed, 'foto em outro site recusada';
  failed := false;
  begin
    perform public.save_my_product_options(p, array['https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/artenos-store-assets/'
      || a || '/products/' || p || '/../x/a.jpg'], '{}', '[]'::jsonb);
  exception when others then failed := true; end;
  assert failed, 'caminho com ../ recusado';
  perform public.save_my_product_options(p, array['https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/artenos-store-assets/'
    || a || '/products/' || p || '/image-1.jpg'], '{}', '[]'::jsonb);

  -- 6) Conta em exclusão: fora da vitrine e sem editar peças.
  perform set_config('request.jwt.claim.sub', '', true);
  update public.profiles set account_status = 'pending_deletion' where id = a;
  assert not public.is_public_artisan(a), 'loja em exclusão fora da vitrine';
  perform set_config('request.jwt.claim.sub', a::text, true);
  failed := false;
  begin update public.products set active = true where id = p; exception when others then failed := true; end;
  assert failed, 'loja em exclusão não altera peças';
  perform set_config('request.jwt.claim.sub', '', true);
  update public.profiles set account_status = 'active' where id = a;

  -- 7) Devolução recusada não reabre pedido já reembolsado.
  insert into public.checkouts(id, client_id, total_amount, status, mp_payment_id)
    values ('00000000-0000-0000-0000-0000000004b1', cli, 10, 'approved', 'mp-aud-1');
  insert into public.orders(id, client_id, artisan_id, product_name, checkout_id, status, payment_status, total_amount)
    values ('00000000-0000-0000-0000-000000000401', cli, a, 'Vaso', '00000000-0000-0000-0000-0000000004b1', 'delivered', 'paid', 10);
  insert into public.return_requests(id, order_id, client_id, artisan_id, kind, reason, status) values
    ('00000000-0000-0000-0000-000000000411','00000000-0000-0000-0000-000000000401',cli,a,'return','defeito','rejected'),
    ('00000000-0000-0000-0000-000000000412','00000000-0000-0000-0000-000000000401',cli,a,'return','defeito','received');
  perform public.complete_return_refund('00000000-0000-0000-0000-000000000412', true, 'ref-aud', 10, null);
  perform set_config('request.jwt.claim.sub', cli::text, true);
  failed := false;
  begin perform public.client_update_return('00000000-0000-0000-0000-000000000411', 'escalate', 'ajuda');
  exception when others then failed := true; end;
  assert failed, 'não reabre devolução de pedido reembolsado';
  update public.return_requests set status = 'escalated' where id = '00000000-0000-0000-0000-000000000411';
  select * into r from public.return_refund_context('00000000-0000-0000-0000-000000000411', adm);
  assert not r.allowed, 'admin não reembolsa o mesmo pedido duas vezes';

  -- 8) Estorno total no Mercado Pago chega ao pedido e devolve o estoque.
  insert into public.checkouts(id, client_id, total_amount, status, mp_payment_id)
    values ('00000000-0000-0000-0000-0000000004b2', cli, 10, 'approved', 'mp-aud-2');
  insert into public.orders(id, client_id, artisan_id, product_name, checkout_id, status, payment_status, total_amount)
    values ('00000000-0000-0000-0000-000000000402', cli, a, 'Vaso', '00000000-0000-0000-0000-0000000004b2', 'preparing', 'paid', 10);
  insert into public.order_items(order_id, product_id, product_name, quantity, unit_price, subtotal)
    values ('00000000-0000-0000-0000-000000000402', p, 'Vaso', 2, 5, 10);
  perform public.mark_checkout_refunded('00000000-0000-0000-0000-0000000004b2');
  select status, payment_status into r from public.orders where id = '00000000-0000-0000-0000-000000000402';
  assert r.status = 'refunded' and r.payment_status = 'refunded', 'pedido estornado';
  assert (select stock from public.products where id = p) = 3, 'estoque devolvido uma vez';
end $$;

rollback;
