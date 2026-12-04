-- Correção da trava de preço mínimo (20261204) para peças COM variações.
--   * Erro: a trava das variações lia um campo que só existe na peça ("active"), então
--     qualquer mudança de preço numa variação falhava ('record "new" has no field
--     "active"'). A loja não conseguia salvar a peça nem pausá-la pelo formulário.
--   * Erro 2: ao vender uma variação, o banco grava na peça o menor preço entre as
--     opções. Se a peça e as opções estavam desencontradas, a trava barrava a compra e
--     o cliente via "Não conseguimos abrir o pagamento".
--   * Erro 3: numa peça com variações dava para gravar na peça um preço abaixo do
--     mínimo (ex.: R$ 1) diferente das opções, e a vitrine mostrava esse valor.
--   * Agora: trava própria para as variações; na peça com variações, o preço só pode
--     ficar abaixo do mínimo se for o das próprias opções (venda de opção antiga não
--     trava), e a publicação confere o menor preço entre as opções. O preço da peça é
--     realinhado com as opções, e o que estiver à venda abaixo do mínimo é pausado.
-- Rode depois de 20261204_preco_minimo_taxas.sql. Pode ser repetida.
begin;

-- Peça: confere ao criar, ao mudar o preço e ao voltar para a vitrine. Peça com
-- variações tem o preço derivado das opções (o gatilho de sincronização grava o menor
-- preço nela): esse valor passa mesmo se for de uma opção antiga abaixo do mínimo (a
-- venda não trava), mas qualquer outro preço abaixo do mínimo é recusado, e a
-- publicação confere o menor preço entre as opções.
create or replace function public.product_minimum_price_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_minimum numeric; v_variant_min numeric; v_publishing boolean; v_price_changed boolean;
begin
  if new.price is null then return new; end if;
  v_publishing := new.active is true and (tg_op = 'INSERT' or old.active is not true);
  v_price_changed := tg_op = 'INSERT' or new.price is distinct from old.price;
  if not v_price_changed and not v_publishing then return new; end if;
  select min(v.price) into v_variant_min from public.product_variants v where v.product_id = new.id;
  v_minimum := public.product_minimum_price();
  -- Preço gravado na peça: abaixo do mínimo só se for o menor preço das opções já
  -- salvas (é a sincronização das variações; as opções têm a trava própria).
  if v_price_changed and new.price < v_minimum
     and (v_variant_min is null or new.price is distinct from v_variant_min) then
    raise exception '%', public.product_minimum_price_message(v_minimum) using errcode = 'P0001';
  end if;
  -- Volta para a vitrine: confere o menor preço que a cliente pode pagar.
  if v_publishing and coalesce(v_variant_min, new.price) < v_minimum then
    raise exception '%', public.product_minimum_price_message(v_minimum) using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.product_minimum_price_guard() from public, anon, authenticated;

-- Variação: confere ao criar e ao mudar o preço (estoque e vendas não são barrados).
create or replace function public.product_variant_minimum_price_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_minimum numeric;
begin
  if new.price is null then return new; end if;
  if tg_op = 'UPDATE' and new.price is not distinct from old.price then return new; end if;
  v_minimum := public.product_minimum_price();
  if new.price < v_minimum then
    raise exception '%', public.product_minimum_price_message(v_minimum) using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.product_variant_minimum_price_guard() from public, anon, authenticated;

drop trigger if exists product_minimum_price_guard on public.products;
create trigger product_minimum_price_guard before insert or update of price, active on public.products
  for each row execute function public.product_minimum_price_guard();

drop trigger if exists product_minimum_price_guard on public.product_variants;
create trigger product_minimum_price_guard before insert or update of price on public.product_variants
  for each row execute function public.product_variant_minimum_price_guard();

-- Realinha o preço da peça com o menor preço das opções (o que o site e a compra usam).
update public.products p
   set price = v.min_price, updated_at = now()
  from (select product_id, min(price) as min_price from public.product_variants group by product_id) v
 where v.product_id = p.id and p.price is distinct from v.min_price;

-- À venda abaixo do mínimo (peça ou alguma opção): pausa.
do $$
declare v_minimum numeric := public.product_minimum_price(); item record;
begin
  for item in
    select p.id, p.name, p.price from public.products p
     where p.active is true
       and (p.price < v_minimum
            or exists (select 1 from public.product_variants v where v.product_id = p.id and v.price < v_minimum))
  loop
    begin
      update public.products set active = false, updated_at = now() where id = item.id;
      raise notice 'Pausada (preço abaixo de R$ %): % — R$ %', v_minimum, item.name, item.price;
    exception when others then
      raise notice 'Não foi possível pausar "%": %', item.name, sqlerrm;
    end;
  end loop;
end $$;

commit;
