-- "Conte a sua história" sai do cadastro (revisão da Artenós, 12/2026).
-- A história da loja passa a ser escrita só na área interna (Minha loja), depois do cadastro.
-- O cadastro por e-mail já não exigia a história no banco; aqui ela deixa de ser
-- obrigatória no cadastro com Google (complete_oauth_signup) e no pedido de loja de
-- quem já é cliente (request_seller_profile). Rode DEPOIS de 20261130_correcoes_auditoria.sql.
-- Pode ser repetida. Não altera nenhum dado.
begin;

create or replace function public.complete_oauth_signup(
  p_account_type text,
  p_registration_mode text,
  p_full_name text,
  p_document text,
  p_phone text,
  p_cep text,
  p_address text,
  p_address_number text,
  p_city text,
  p_state text,
  p_store_name text,
  p_specialty text,
  p_story text,
  p_terms_accepted boolean
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := auth.uid();
  account_email text;
  doc text := regexp_replace(coalesce(p_document, ''), '[^0-9]', '', 'g');
  phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  cep text := regexp_replace(coalesce(p_cep, ''), '[^0-9]', '', 'g');
  full_name text := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  state text := upper(btrim(coalesce(p_state, '')));
  store text := nullif(btrim(coalesce(p_store_name, '')), '');
  specialty text := nullif(btrim(coalesce(p_specialty, '')), '');
  story text := btrim(coalesce(p_story, ''));
  status public.approval_status;
begin
  if account is null then
    raise exception 'Faça login para concluir o cadastro';
  end if;
  if exists (select 1 from public.profiles p where p.id = account) then
    raise exception 'Este cadastro já foi concluído';
  end if;
  if p_account_type not in ('client', 'artisan') then
    raise exception 'Escolha se a conta é para comprar ou para vender';
  end if;
  select u.email into account_email from auth.users u where u.id = account;
  if account_email is null then
    raise exception 'Conta sem e-mail confirmado';
  end if;

  if coalesce(p_terms_accepted, false) is not true then
    raise exception 'Aceite os Termos de Uso e a Política de Privacidade';
  end if;
  if length(full_name) < 3 or length(full_name) > 120 then
    raise exception 'Nome completo: informe seu nome completo';
  end if;
  if not (public.valid_cpf(doc) or (p_account_type = 'artisan' and public.valid_cnpj(doc))) then
    raise exception 'Documento inválido: informe um % válido',
      case when p_account_type = 'artisan' then 'CPF ou CNPJ' else 'CPF' end;
  end if;
  if exists (select 1 from public.profiles p where p.document = doc) then
    raise exception 'Este CPF ou CNPJ já está cadastrado em outra conta';
  end if;
  if exists (select 1 from public.profiles p where lower(p.email) = lower(account_email)) then
    raise exception 'Este e-mail já tem um cadastro. Entre com a senha ou com o Google na conta original';
  end if;
  if not public.valid_brazilian_phone(phone) then
    raise exception 'Telefone inválido: informe um telefone brasileiro com DDD';
  end if;
  if length(cep) <> 8 or cep ~ '^(\d)\1{7}$' then
    raise exception 'CEP inválido';
  end if;
  if length(btrim(coalesce(p_address, ''))) < 3 or length(btrim(coalesce(p_address_number, ''))) < 1
    or length(btrim(coalesce(p_city, ''))) < 2 or state !~ '^[A-Z]{2}$' then
    raise exception 'Endereço incompleto: informe rua, número, cidade e UF';
  end if;
  -- A história da loja não faz mais parte do cadastro: é escrita depois, em Minha loja.
  if p_account_type = 'artisan' and (store is null or specialty is null) then
    raise exception 'Loja: informe o nome e a especialidade';
  end if;
  if p_account_type = 'artisan' and length(story) > 1200 then
    raise exception 'A história da loja pode ter no máximo 1.200 caracteres';
  end if;

  status := case
    when p_account_type = 'client' then 'active'::public.approval_status
    when p_registration_mode = 'assisted' then 'assisted_review'::public.approval_status
    else 'pending_review'::public.approval_status
  end;

  -- O gatilho enqueue_artisan_application cria a solicitação da loja.
  insert into public.profiles (
    id, account_type, approval_status, full_name, email, document, phone,
    cep, address, address_number, city, state, store_name, specialty, story,
    terms_accepted_at
  ) values (
    account, p_account_type::public.account_type, status, full_name, account_email, doc, phone,
    cep, btrim(p_address), btrim(p_address_number), btrim(p_city), state,
    case when p_account_type = 'artisan' then store end,
    case when p_account_type = 'artisan' then specialty end,
    case when p_account_type = 'artisan' then nullif(story, '') end,
    now()
  );

  return status::text;
end;
$$;

revoke all on function public.complete_oauth_signup(text, text, text, text, text, text, text, text, text, text, text, text, text, boolean) from public, anon;
grant execute on function public.complete_oauth_signup(text, text, text, text, text, text, text, text, text, text, text, text, text, boolean) to authenticated;

create or replace function public.request_seller_profile(p_store_name text, p_specialty text, p_story text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_profile public.profiles;
  v_application public.artisan_applications;
  v_store text := btrim(coalesce(p_store_name, ''));
  v_specialty text := btrim(coalesce(p_specialty, ''));
  v_story text := btrim(coalesce(p_story, ''));
begin
  if auth.uid() is null then raise exception 'Entre na sua conta para abrir uma loja'; end if;
  select * into v_profile from public.profiles where id = auth.uid() for update;
  if not found then raise exception 'Conta não encontrada'; end if;
  if coalesce(v_profile.account_status, 'active') <> 'active' then raise exception 'Esta conta está desativada'; end if;
  if v_profile.account_type = 'artisan' then raise exception 'Sua conta já tem uma loja'; end if;
  if v_profile.approval_status <> 'active' then raise exception 'Sua conta ainda não está ativa'; end if;

  select * into v_application from public.artisan_applications where artisan_id = auth.uid() for update;
  if found and v_application.status in ('pending_review', 'under_review') then
    raise exception 'Sua loja já está em análise. Você recebe um aviso quando a equipe responder';
  end if;
  if found and v_application.status = 'approved' then raise exception 'Sua conta já tem uma loja'; end if;
  if found and v_application.status = 'suspended' then
    raise exception 'Sua loja está suspensa. Fale com o atendimento da Artenós';
  end if;

  if char_length(v_store) not between 2 and 80 then raise exception 'Informe o nome da loja (de 2 a 80 caracteres)'; end if;
  if char_length(v_specialty) not between 2 and 80 then raise exception 'Informe a especialidade da loja (ex.: crochê, cerâmica)'; end if;
  -- História opcional no pedido de loja (escrita depois, em Minha loja). Se vier, precisa ser real.
  if v_story <> '' and not public.is_meaningful_text(v_story) then
    raise exception 'A história da loja precisa de frases reais, com pelo menos 40 caracteres e 6 palavras.';
  end if;
  if exists (select 1 from public.profiles p where lower(btrim(p.store_name)) = lower(v_store)
               and p.id <> auth.uid() and p.account_type = 'artisan') then
    raise exception 'Já existe uma loja com esse nome. Escolha outro';
  end if;

  update public.profiles set store_name = v_store, specialty = v_specialty,
    story = coalesce(nullif(v_story, ''), story), updated_at = now()
   where id = auth.uid();

  if found and v_application.id is not null then
    -- Recusada antes ou com ajustes pedidos: reenvia a mesma solicitação.
    update public.artisan_applications set status = 'pending_review', submission_type = 'upgrade',
      decision_reason = null, last_resubmitted_at = now(), submitted_at = coalesce(submitted_at, now())
     where id = v_application.id;
  else
    insert into public.artisan_applications(artisan_id, status, submission_type, submitted_at)
    values (auth.uid(), 'pending_review', 'upgrade', now());
  end if;
  return 'pending_review';
end $$;

revoke all on function public.request_seller_profile(text, text, text) from public, anon;
grant execute on function public.request_seller_profile(text, text, text) to authenticated;

commit;
