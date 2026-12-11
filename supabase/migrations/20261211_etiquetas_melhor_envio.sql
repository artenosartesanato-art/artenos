-- Etiquetas de envio pelo Melhor Envio, geradas no painel da loja.
-- Rode DEPOIS de 20261205_corrige_preco_minimo_variacoes.sql. Pode ser repetida.
-- Não altera pedidos antigos: só cria as tabelas e funções novas.
--
-- Como funciona (docs/ETIQUETAS-MELHOR-ENVIO.md):
--   1) a loja conecta a PRÓPRIA conta do Melhor Envio (OAuth). O servidor guarda os tokens
--      cifrados em seller_shipping_accounts (o navegador nunca vê os tokens);
--   2) em Vendas, "Gerar etiqueta" compra a etiqueta com o saldo da carteira da loja no
--      Melhor Envio, gera, e grava o código de rastreio no pedido;
--   3) quem preferir pode continuar enviando por fora e digitando o rastreio (nada muda).
begin;

-- =====================================================================
-- 1) Conta Melhor Envio conectada pela loja. Só o servidor lê a tabela.
-- =====================================================================
create table if not exists public.seller_shipping_accounts (
  artisan_id uuid primary key references public.profiles(id) on delete cascade,
  provider text not null default 'melhor_envio' check (provider = 'melhor_envio'),
  me_user_id text,
  account_name text,
  account_email text,
  access_token_enc text not null,   -- criptografado pelo servidor (AES-256-GCM)
  refresh_token_enc text,
  expires_at timestamptz,
  -- Último remetente usado numa etiqueta (endereço completo, com bairro), para preencher a próxima.
  sender jsonb,
  status text not null default 'active' check (status in ('active', 'revoked', 'error')),
  last_error text,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists seller_shipping_accounts_me_user_uidx
  on public.seller_shipping_accounts (me_user_id) where status = 'active' and me_user_id is not null;
alter table public.seller_shipping_accounts enable row level security;
revoke all on public.seller_shipping_accounts from public, anon, authenticated;
grant all on public.seller_shipping_accounts to service_role;

-- A loja vê só se está conectada (nunca os tokens).
create or replace function public.my_shipping_account_status()
returns table (connected boolean, status text, account_name text, account_email text,
  connected_at timestamptz, expires_at timestamptz, last_error text)
language sql stable security definer set search_path = '' as $$
  select a.status = 'active', a.status, a.account_name, a.account_email, a.connected_at, a.expires_at, a.last_error
  from public.seller_shipping_accounts a where a.artisan_id = auth.uid();
$$;
revoke all on function public.my_shipping_account_status() from public, anon;
grant execute on function public.my_shipping_account_status() to authenticated;

create or replace function public.disconnect_my_shipping_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  update public.seller_shipping_accounts
    set status = 'revoked', access_token_enc = '', refresh_token_enc = null, updated_at = now()
    where artisan_id = auth.uid();
end $$;
revoke all on function public.disconnect_my_shipping_account() from public, anon;
grant execute on function public.disconnect_my_shipping_account() to authenticated;

-- =====================================================================
-- 2) Etiquetas. Uma etiqueta ativa por pedido (canceladas ficam no histórico).
--    draft     → ainda não foi ao Melhor Envio
--    cart      → no carrinho do Melhor Envio da loja (ainda não paga)
--    paid      → paga com o saldo da loja, falta gerar
--    generated → pronta para imprimir
--    canceled  → cancelada (o Melhor Envio devolve o valor à carteira)
-- =====================================================================
create table if not exists public.shipping_labels (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  artisan_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null default 'melhor_envio' check (provider = 'melhor_envio'),
  status text not null default 'draft' check (status in ('draft', 'cart', 'paid', 'generated', 'canceled')),
  me_order_id text,
  protocol text,
  service_id integer,
  service_name text,
  company_name text,
  price numeric(12,2) check (price is null or price >= 0),
  declaration text not null default 'content' check (declaration in ('content', 'invoice')),
  invoice_key text check (invoice_key is null or invoice_key ~ '^[0-9]{44}$'),
  sender jsonb,
  recipient jsonb,
  volume jsonb,
  tracking_code text,
  tracking_url text,
  last_error text,
  -- Trava curta contra dois cliques comprando a mesma etiqueta duas vezes.
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz,
  generated_at timestamptz,
  canceled_at timestamptz
);
create unique index if not exists shipping_labels_active_order_uidx
  on public.shipping_labels (order_id) where status <> 'canceled';
create index if not exists shipping_labels_artisan_idx
  on public.shipping_labels (artisan_id, created_at desc);
alter table public.shipping_labels enable row level security;
revoke all on public.shipping_labels from public, anon, authenticated;
grant all on public.shipping_labels to service_role;

-- Situação da etiqueta de cada venda da loja (para a tela de Vendas).
create or replace function public.my_shipping_labels()
returns table (order_id uuid, status text, company_name text, service_name text, price numeric,
  declaration text, tracking_code text, tracking_url text, last_error text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.order_id, l.status, l.company_name, l.service_name, l.price, l.declaration,
    l.tracking_code, l.tracking_url, l.last_error, l.updated_at
  from public.shipping_labels l
  where l.artisan_id = auth.uid() and l.status <> 'canceled';
$$;
revoke all on function public.my_shipping_labels() from public, anon;
grant execute on function public.my_shipping_labels() to authenticated;

-- =====================================================================
-- 3) Declaração de conteúdo (modelo dos Correios) para imprimir.
--    Serve para quem gera a etiqueta no site e para quem envia por fora.
--    Só a loja do pedido, só pedido pago e que não é retirada na loja.
--    Remetente: o que foi usado na etiqueta; sem etiqueta, dados fiscais ou do perfil.
-- =====================================================================
create or replace function public.get_content_declaration(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders; seller public.profiles; buyer public.profiles;
  fiscal public.seller_fiscal_profiles; label public.shipping_labels; origin text;
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  select * into o from public.orders where id = p_order_id and artisan_id = auth.uid();
  if not found then raise exception 'Venda não encontrada'; end if;
  if o.payment_status is distinct from 'paid' then raise exception 'A declaração fica disponível depois do pagamento'; end if;
  if coalesce(o.shipping_provider, '') = 'retirada' then raise exception 'Pedido de retirada na loja não precisa de declaração'; end if;
  select * into seller from public.profiles where id = o.artisan_id;
  select * into buyer from public.profiles where id = o.client_id;
  select * into fiscal from public.seller_fiscal_profiles where artisan_id = o.artisan_id;
  select * into label from public.shipping_labels
    where order_id = o.id and status <> 'canceled' order by created_at desc limit 1;
  select regexp_replace(coalesce(s.shipping_origin_cep, ''), '\D', '', 'g') into origin
    from public.artisan_store_settings s where s.artisan_id = o.artisan_id;

  return jsonb_build_object(
    'order_code', o.order_code,
    'created_at', o.created_at,
    'sender', coalesce(label.sender, case when fiscal.artisan_id is not null then jsonb_build_object(
        'name', fiscal.legal_name, 'document', fiscal.document, 'cep', fiscal.cep, 'street', fiscal.street,
        'number', fiscal.number, 'complement', fiscal.complement, 'district', fiscal.district,
        'city', fiscal.city, 'state', fiscal.state)
      else jsonb_build_object(
        'name', seller.full_name, 'document', regexp_replace(coalesce(seller.document, ''), '\D', '', 'g'),
        'cep', coalesce(nullif(origin, ''), regexp_replace(coalesce(seller.cep, ''), '\D', '', 'g')),
        'street', seller.address, 'number', seller.address_number, 'complement', null, 'district', null,
        'city', seller.city, 'state', upper(seller.state)) end),
    'recipient', jsonb_build_object(
      'name', coalesce(o.recipient_name, buyer.full_name),
      'document', regexp_replace(coalesce(buyer.document, ''), '\D', '', 'g'),
      'cep', o.shipping_cep, 'street', o.shipping_address, 'number', o.shipping_number,
      'complement', o.shipping_complement, 'district', label.recipient->>'district',
      'city', o.shipping_city, 'state', o.shipping_state),
    'weight_kg', label.volume->'weight',
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'name', i.product_name, 'quantity', i.quantity, 'unit_price', i.unit_price, 'subtotal', i.subtotal)
        order by i.product_name)
      from public.order_items i where i.order_id = o.id), '[]'::jsonb)
  );
end $$;
revoke all on function public.get_content_declaration(uuid) from public, anon;
grant execute on function public.get_content_declaration(uuid) to authenticated;

commit;
