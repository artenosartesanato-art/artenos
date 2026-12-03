-- História da loja fora do cadastro (rodar SOMENTE em banco local de teste,
-- depois de 20261203_historia_fora_do_cadastro.sql). Tudo é desfeito no final.
begin;
set local client_min_messages = warning;

insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-000000000d01', 'loja-google@teste.local'),
  ('00000000-0000-0000-0000-000000000d02', 'cliente-abre-loja@teste.local'),
  ('00000000-0000-0000-0000-000000000d09', 'admin-historia@teste.local');
insert into public.admin_users(user_id, role) values ('00000000-0000-0000-0000-000000000d09', 'owner');

-- 1) Cadastro pelo Google como loja: sem história, entra em análise normalmente.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000d01', true);
do $$
declare failed text;
begin
  begin
    perform public.complete_oauth_signup('artisan', 'individual', 'Maria da Silva', '52998224725', '11987654321',
      '01310100', 'Av. Paulista', '1000', 'São Paulo', 'SP', '', '', null, true);
  exception when others then failed := sqlerrm; end;
  assert failed like 'Loja: informe o nome e a especialidade%', 'nome e especialidade da loja continuam obrigatórios';

  failed := null;
  begin
    perform public.complete_oauth_signup('artisan', 'individual', 'Maria da Silva', '52998224725', '11987654321',
      '01310100', 'Av. Paulista', '1000', 'São Paulo', 'SP', 'Ateliê Maria', 'Crochê', repeat('a', 1201), true);
  exception when others then failed := sqlerrm; end;
  assert failed like '%no máximo 1.200 caracteres%', 'limite de tamanho mantido';

  assert public.complete_oauth_signup('artisan', 'individual', 'Maria da Silva', '52998224725', '11987654321',
    '01310100', 'Av. Paulista', '1000', 'São Paulo', 'SP', 'Ateliê Maria', 'Crochê', null, true) = 'pending_review',
    'loja cadastrada sem história';
  assert (select account_type = 'artisan' and store_name = 'Ateliê Maria' and story is null
            from public.profiles where id = auth.uid()), 'perfil criado com a história vazia';
  assert exists (select 1 from public.artisan_applications where artisan_id = auth.uid()), 'pedido de loja na fila do admin';
end $$;

-- 2) Cliente que abre loja: sem história também funciona; história curta continua recusada.
insert into public.profiles(id, account_type, approval_status, full_name, email, document, phone, cep, address, address_number, city, state, terms_accepted_at)
values ('00000000-0000-0000-0000-000000000d02', 'client', 'active', 'Bruna Costa', 'cliente-abre-loja@teste.local', '11144477735',
        '17999990071', '01001000', 'Rua C', '3', 'São Paulo', 'SP', now());
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'birth_date') then
    update public.profiles set birth_date = date '1990-01-01' where id = '00000000-0000-0000-0000-000000000d02';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000d02', true);
do $$
declare failed text;
begin
  begin perform public.request_seller_profile('Ateliê da Bruna', 'Cerâmica', 'curto');
  exception when others then failed := sqlerrm; end;
  assert failed like 'A história da loja%', 'história escrita continua validada';

  assert public.request_seller_profile('Ateliê da Bruna', 'Cerâmica', null) = 'pending_review', 'pedido de loja sem história';
  assert (select account_type = 'client' and store_name = 'Ateliê da Bruna' and story is null
            from public.profiles where id = auth.uid()), 'segue cliente durante a análise, sem história';
end $$;

-- 3) Aprovação sem história: a loja entra no ar e escreve a história depois (Minha loja).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000d09', true);
do $$
declare app uuid; failed text;
begin
  select id into app from public.artisan_applications where artisan_id = '00000000-0000-0000-0000-000000000d02';
  perform public.admin_manage_artisan_application(app, 'approve');
  assert (select account_type = 'artisan' and approval_status = 'active' and story is null
            from public.profiles where id = '00000000-0000-0000-0000-000000000d02'), 'aprovada sem história';

  begin
    update public.profiles set story = 'curta' where id = '00000000-0000-0000-0000-000000000d02';
  exception when others then failed := sqlerrm; end;
  assert failed like 'A história da loja precisa%', 'ao escrever a história, a regra de texto real continua';

  update public.profiles set story = 'Aprendi cerâmica com minha mãe e hoje modelo cada peça no torno, com argila da região.'
   where id = '00000000-0000-0000-0000-000000000d02';
  assert (select story is not null from public.profiles where id = '00000000-0000-0000-0000-000000000d02'), 'história salva depois';
end $$;

select 'historia_fora_do_cadastro: ok' as resultado;
rollback;
