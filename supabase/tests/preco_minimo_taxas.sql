-- Preço mínimo das peças (rodar SOMENTE em banco local de teste, depois de
-- 20261204_preco_minimo_taxas.sql). Tudo é desfeito no final.
begin;
set local client_min_messages = warning;

-- Taxas fixas para o teste: 8% + R$ 4,00 por item, Mercado Pago 0,99% (Pix) e 4,98% (cartão).
update public.platform_pricing_settings
   set platform_fee_percent = 8, item_fee_amount = 4, payment_fee_pix_percent = 0.99, payment_fee_card_percent = 4.98
 where id = 1;

do $$
declare v_product uuid; v_variant uuid; failed text;
begin
  assert public.product_minimum_price() = 4.61, 'mínimo com as taxas padrão: R$ 4,61';

  select id into v_product from public.products where active order by created_at limit 1;
  assert v_product is not null, 'precisa de uma peça ativa no banco de teste';

  -- 1) Preço abaixo do mínimo é recusado, com mensagem clara.
  begin
    update public.products set price = 4.50 where id = v_product;
  exception when others then failed := sqlerrm; end;
  assert failed like 'Preço abaixo do mínimo de R$ 4,61.%', 'peça a R$ 4,50 recusada: ' || coalesce(failed, '(passou)');

  -- 2) No mínimo exato, passa (e sobra R$ 0,01 para a loja no cartão).
  update public.products set price = 4.61 where id = v_product;
  assert (select price from public.products where id = v_product) = 4.61, 'R$ 4,61 aceito';

  -- 3) Mudar só o estoque de uma peça antiga barata não trava (venda em andamento continua).
  alter table public.products disable trigger product_minimum_price_guard;
  update public.products set price = 3.00, active = false where id = v_product;
  alter table public.products enable trigger product_minimum_price_guard;
  update public.products set stock = stock where id = v_product;

  -- 4) Reativar peça pausada abaixo do mínimo é recusado.
  failed := null;
  begin
    update public.products set active = true where id = v_product;
  exception when others then failed := sqlerrm; end;
  assert failed like 'Preço abaixo do mínimo%', 'não reativa peça barata';

  -- 5) Peça COM variações (caso do chaveiro): a peça recebe o menor preço das opções.
  alter table public.products disable trigger product_minimum_price_guard;
  update public.products set price = 4.61, active = false, variation_names = array['Cor'] where id = v_product;
  alter table public.products enable trigger product_minimum_price_guard;
  alter table public.product_variants disable trigger product_minimum_price_guard;
  delete from public.product_variants where product_id = v_product;
  insert into public.product_variants (product_id, option1, price, stock, sort_order)
    values (v_product, 'Azul', 4.50, 3, 0), (v_product, 'Verde', 4.50, 3, 1);
  alter table public.product_variants enable trigger product_minimum_price_guard;

  -- 5a) Variação abaixo do mínimo é recusada, com a mesma mensagem.
  select id into v_variant from public.product_variants where product_id = v_product and option1 = 'Azul';
  failed := null;
  begin
    update public.product_variants set price = 2 where id = v_variant;
  exception when others then failed := sqlerrm; end;
  assert failed like 'Preço abaixo do mínimo de R$ 4,61.%', 'variação barata recusada: ' || coalesce(failed, '(passou)');

  -- 5b) Pausada com opções baratas: não volta para a vitrine.
  failed := null;
  begin
    update public.products set active = true where id = v_product;
  exception when others then failed := sqlerrm; end;
  assert failed like 'Preço abaixo do mínimo%', 'não publica com opção barata';

  -- 5c) Corrigir as opções uma a uma (a peça passa por preços intermediários) não trava.
  update public.product_variants set price = 4.61 where id = v_variant;
  update public.product_variants set price = 4.70 where product_id = v_product and option1 = 'Verde';
  assert (select price from public.products where id = v_product) = 4.61, 'peça acompanha a opção mais barata';

  -- 5d) Com as opções corrigidas, publica; vender (baixa de estoque) e pausar funcionam.
  update public.products set active = true where id = v_product;
  update public.product_variants set stock = stock - 1 where id = v_variant;
  update public.products set active = false where id = v_product;
  assert (select stock from public.product_variants where id = v_variant) = 2, 'baixa de estoque da opção';

  -- 5e) Peça com opções: preço abaixo do mínimo gravado direto na peça é recusado
  -- (antes passava e a vitrine mostrava um preço que não existe).
  failed := null;
  begin
    update public.products set price = 1 where id = v_product;
  exception when others then failed := sqlerrm; end;
  assert failed like 'Preço abaixo do mínimo%', 'peça com opções não aceita preço de R$ 1';
  assert (select price from public.products where id = v_product) = 4.61, 'preço da peça intacto';

  -- 5f) Opção antiga abaixo do mínimo (de antes da trava), peça à venda: a venda não
  -- trava (a baixa de estoque grava na peça o menor preço das opções).
  alter table public.product_variants disable trigger product_minimum_price_guard;
  update public.product_variants set price = 4.50 where id = v_variant;
  alter table public.product_variants enable trigger product_minimum_price_guard;
  alter table public.products disable trigger product_minimum_price_guard;
  update public.products set active = true where id = v_product;
  alter table public.products enable trigger product_minimum_price_guard;
  update public.product_variants set stock = stock - 1 where id = v_variant;
  assert (select price from public.products where id = v_product) = 4.50, 'peça acompanha a opção antiga';
  update public.products set active = false where id = v_product;
  failed := null;
  begin
    update public.products set active = true where id = v_product;
  exception when others then failed := sqlerrm; end;
  assert failed like 'Preço abaixo do mínimo%', 'pausada com opção antiga não volta sem corrigir';

  -- 6) Sem tarifa por item, o mínimo cai para R$ 0,01 (as % sozinhas nunca dão prejuízo).
  update public.platform_pricing_settings set item_fee_amount = 0 where id = 1;
  assert public.product_minimum_price() = 0.01, 'sem tarifa fixa, sem mínimo extra';
  -- Tarifa por item maior, mínimo acompanha.
  update public.platform_pricing_settings set item_fee_amount = 10 where id = 1;
  assert public.product_minimum_price() = 11.50, 'R$ 10 por item: mínimo ' || public.product_minimum_price();
end $$;

select 'preco_minimo_taxas: ok' as resultado;
rollback;
