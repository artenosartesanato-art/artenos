-- Preço mínimo da peça: nenhuma peça (ou variação) pode custar menos que as taxas.
--   * Em cada venda saem do preço: a tarifa da Artenós (% + valor fixo por item) e
--     a taxa do Mercado Pago. Com preço menor que a soma delas, a loja sai no
--     prejuízo (ex.: chaveiro a R$ 4,50 com tarifa de R$ 4,00 por item + 8% + 4,98%).
--   * Preço mínimo = menor preço em que, já descontadas todas as taxas (na forma de
--     pagamento mais cara), ainda sobra pelo menos R$ 0,01 para a loja. Acompanha a
--     tela Tarifa: se a administração mudar as taxas, o mínimo muda junto.
--   * A trava vale ao criar a peça, ao mudar o preço (da peça ou de uma variação) e
--     ao reativar uma peça pausada. Pausar, mudar estoque ou vender não são barrados.
--   * Peças já cadastradas abaixo do mínimo são PAUSADAS (saem da vitrine, não são
--     apagadas). A loja corrige o preço em Catálogo e ativa de novo.
-- Mesma conta de lib/pricing.ts (minimumPrice). Rode depois de
-- 20261203_historia_fora_do_cadastro.sql (precisa de 20261113 e 20261115). Pode ser repetida.
begin;

create or replace function public.product_minimum_price()
returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare
  v_platform numeric; v_payment numeric; v_fixed numeric; v_total numeric; v_price numeric;
begin
  select coalesce(s.platform_fee_percent, 0),
         greatest(coalesce(s.payment_fee_pix_percent, 0), coalesce(s.payment_fee_card_percent, 0), 0),
         greatest(coalesce(s.item_fee_amount, 0), 0)
    into v_platform, v_payment, v_fixed
    from public.platform_pricing_settings s where s.id = 1;
  if not found then return 0.01; end if;
  v_total := v_platform + v_payment;
  if v_total >= 100 then return 0.01; end if;
  -- Ponto de partida pela conta exata; os arredondamentos de cada taxa mudam no máximo alguns centavos.
  v_price := greatest(0.01, ceil(((v_fixed + 0.01) / (1 - v_total / 100)) * 100) / 100);
  while round(v_price - round(v_price * v_platform / 100, 2) - v_fixed - round(v_price * v_payment / 100, 2), 2) < 0.01 loop
    v_price := v_price + 0.01;
  end loop;
  while v_price > 0.01 and round((v_price - 0.01) - round((v_price - 0.01) * v_platform / 100, 2) - v_fixed
                                 - round((v_price - 0.01) * v_payment / 100, 2), 2) >= 0.01 loop
    v_price := v_price - 0.01;
  end loop;
  return round(v_price, 2);
end $$;
revoke all on function public.product_minimum_price() from public, anon;
grant execute on function public.product_minimum_price() to authenticated;

-- Mensagem curta e igual para peça e variação.
create or replace function public.product_minimum_price_message(p_minimum numeric)
returns text language sql immutable set search_path = '' as $$
  select 'Preço abaixo do mínimo de R$ ' || replace(to_char(p_minimum, 'FM999999990.00'), '.', ',')
      || '. Abaixo disso, as taxas da Artenós e do Mercado Pago ficam maiores que o valor da venda e a loja sai no prejuízo.';
$$;
revoke all on function public.product_minimum_price_message(numeric) from public, anon, authenticated;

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

-- Peças já à venda abaixo do mínimo: pausa (não apaga). Peça com variações conta o
-- menor preço entre elas (products.price já guarda esse valor).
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
