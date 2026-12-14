-- Validação das migrações de outubro/2026 (somente leitura: não altera nada).
-- Rode no SQL Editor DEPOIS dos 11 scripts de docs/MIGRACOES-2026-10.md.
-- Resultado: uma linha por verificação. Tudo certo = todas as linhas com "OK".
-- As linhas com "FALTA" ou "ATENÇÃO" aparecem primeiro e dizem qual script rodar de novo.

with
-- 1) Tabelas que precisam existir (e com RLS ligado).
tabelas(script, nome) as (values
  ('01 validacao_textos_loja', 'profiles'),
  ('03 moderacao_chat', 'moderation_blocked_terms'),
  ('03 moderacao_chat', 'moderation_attempts'),
  ('03 moderacao_chat', 'moderation_suspensions'),
  ('03 moderacao_chat', 'conversation_reports'),
  ('06 comprar_agora', 'buy_now_intents'),
  ('07 avaliacoes', 'product_reviews'),
  ('07 avaliacoes', 'store_reviews'),
  ('09 central_ajuda', 'rate_limit_events'),
  ('09 central_ajuda', 'support_tickets'),
  ('10 seguranca_privacidade', 'access_logs'),
  ('11 notas_fiscais', 'invoice_settings'),
  ('11 notas_fiscais', 'seller_fiscal_profiles'),
  ('11 notas_fiscais', 'invoice_jobs')
),
-- 2) Colunas novas em tabelas que já existiam.
colunas(script, tabela, coluna) as (values
  ('02 disponibilidade_estoque', 'products', 'availability'),
  ('02 disponibilidade_estoque', 'checkout_items', 'made_to_order'),
  ('02 disponibilidade_estoque', 'order_items', 'made_to_order'),
  ('05 descricao_observacoes', 'cart_items', 'customer_notes'),
  ('05 descricao_observacoes', 'checkout_items', 'customer_notes'),
  ('05 descricao_observacoes', 'checkout_items', 'product_summary'),
  ('05 descricao_observacoes', 'order_items', 'customer_notes'),
  ('05 descricao_observacoes', 'order_items', 'product_summary'),
  ('06 comprar_agora', 'checkouts', 'source'),
  ('07 avaliacoes', 'orders', 'delivered_at'),
  ('07 avaliacoes', 'orders', 'review_reminder_sent_at'),
  ('07 avaliacoes', 'products', 'rating_avg'),
  ('07 avaliacoes', 'products', 'rating_count'),
  ('07 avaliacoes', 'artisan_store_settings', 'rating_avg'),
  ('07 avaliacoes', 'artisan_store_settings', 'rating_count'),
  ('08 status_encomenda', 'order_items', 'production_status'),
  ('08 status_encomenda', 'order_items', 'production_updated_at'),
  ('11 notas_fiscais', 'orders', 'nf_status'),
  ('11 notas_fiscais', 'orders', 'nf_numero'),
  ('11 notas_fiscais', 'orders', 'nf_url_pdf'),
  ('11 notas_fiscais', 'orders', 'nf_xml'),
  ('11 notas_fiscais', 'orders', 'nf_erro'),
  ('11 notas_fiscais', 'orders', 'invoice_number'),
  ('11 notas_fiscais', 'orders', 'invoice_url'),
  ('11 notas_fiscais', 'products', 'ncm'),
  ('11 notas_fiscais', 'products', 'cfop')
),
-- 3) Funções (assinatura exata).
funcoes(script, assinatura) as (values
  ('01 validacao_textos_loja', 'public.is_meaningful_text(text,integer)'),
  ('02 disponibilidade_estoque', 'public.compute_product_availability(integer,uuid)'),
  ('02 disponibilidade_estoque', 'public.product_max_quantity(public.products)'),
  ('02 disponibilidade_estoque', 'public.add_to_cart(uuid,integer)'),
  ('02 disponibilidade_estoque', 'public.set_cart_quantity(uuid,integer)'),
  ('03 moderacao_chat', 'public.moderation_find_term(text)'),
  ('03 moderacao_chat', 'public.moderation_assert_clean(text)'),
  ('03 moderacao_chat', 'public.send_chat_message(uuid,text,text,uuid)'),
  ('03 moderacao_chat', 'public.report_conversation(uuid,text,text)'),
  ('03 moderacao_chat', 'public.admin_list_conversation_reports(text)'),
  ('05 descricao_observacoes', 'public.text_summary(text,integer)'),
  ('05 descricao_observacoes', 'public.set_cart_item_notes(uuid,text)'),
  ('05 descricao_observacoes', 'public.list_cart()'),
  ('06 comprar_agora', 'public.start_buy_now(uuid,integer)'),
  ('06 comprar_agora', 'public.set_buy_now_notes(text)'),
  ('06 comprar_agora', 'public.get_buy_now()'),
  ('06 comprar_agora', 'public.get_cart_shipping_packages(text,text)'),
  ('06 comprar_agora', 'public.create_checkout_from_item(uuid)'),
  ('06 comprar_agora', 'public.create_checkout_from_cart(uuid)'), -- 20261118 trocou a versão sem parâmetro por (p_artisan_id)
  ('06 comprar_agora', 'public.finalize_checkout(uuid,text,text,numeric,numeric,integer)'),
  ('07 avaliacoes', 'public.submit_product_review(uuid,integer,text)'),
  ('07 avaliacoes', 'public.submit_store_review(uuid,integer,text)'),
  ('07 avaliacoes', 'public.reply_to_review(text,uuid,text)'),
  ('07 avaliacoes', 'public.list_product_reviews(uuid,integer,integer)'),
  ('07 avaliacoes', 'public.list_store_reviews(uuid,integer,integer)'),
  ('07 avaliacoes', 'public.list_my_reviewables()'),
  ('07 avaliacoes', 'public.list_my_received_reviews()'),
  ('07 avaliacoes', 'public.claim_review_reminders(integer)'),
  ('07 avaliacoes', 'public.get_products_availability(uuid[])'),
  ('07 avaliacoes', 'public.search_storefront_products(text,uuid,uuid,text,integer)'),
  ('08 status_encomenda', 'public.update_order_item_production(uuid,text)'),
  ('08 status_encomenda', 'public.list_order_item_details(uuid[])'),
  ('08 status_encomenda', 'public.list_my_open_custom_orders()'),
  ('08 status_encomenda', 'public.list_store_custom_order_services(uuid)'),
  ('08 status_encomenda', 'public.browse_storefront_products(text,uuid,numeric,numeric,boolean,text,integer,integer,text)'),
  ('09 central_ajuda', 'public.rate_limit_hit(text,text,integer,integer)'),
  ('09 central_ajuda', 'public.admin_list_support_tickets(text)'),
  ('10 seguranca_privacidade', 'public.account_deletion_blockers(uuid)'),
  ('10 seguranca_privacidade', 'public.anonymize_account(uuid)'),
  ('10 seguranca_privacidade', 'public.purge_expired_records()'),
  ('11 notas_fiscais', 'public.claim_invoice_jobs(integer)'),
  ('11 notas_fiscais', 'public.invoice_context(uuid)'),
  ('11 notas_fiscais', 'public.finish_invoice_job(uuid,text,text,text,text,text,text,integer)'),
  ('11 notas_fiscais', 'public.save_my_fiscal_profile(jsonb)'),
  ('11 notas_fiscais', 'public.set_my_product_fiscal(uuid,text,text,integer)')
),
-- 4) Gatilhos (triggers).
gatilhos(script, tabela, nome) as (values
  ('01 validacao_textos_loja', 'profiles', 'validate_store_story'),
  ('02 disponibilidade_estoque', 'products', 'derive_product_availability'),
  ('02 disponibilidade_estoque', 'artisan_store_settings', 'refresh_store_products_availability'),
  ('03 moderacao_chat', 'messages', 'moderate_message'),
  ('03 moderacao_chat', 'profiles', 'moderate_profile_texts'),
  ('03 moderacao_chat', 'products', 'moderate_product_texts'),
  ('05 descricao_observacoes', 'checkout_items', 'fill_checkout_item_context'),
  ('05 descricao_observacoes', 'order_items', 'fill_order_item_context'),
  ('07 avaliacoes', 'product_reviews', 'refresh_product_rating'),
  ('07 avaliacoes', 'store_reviews', 'refresh_store_rating'),
  ('07 avaliacoes', 'orders', 'stamp_order_delivered'),
  ('08 status_encomenda', 'order_items', 'start_item_production_status'),
  ('10 seguranca_privacidade', 'messages', 'rate_limit_messages'),
  ('10 seguranca_privacidade', 'product_reviews', 'rate_limit_product_reviews'),
  ('11 notas_fiscais', 'orders', 'enqueue_invoice_job'),
  ('11 notas_fiscais', 'products', 'require_fiscal_data_to_publish')
),
-- Tabelas com dados sensíveis que o navegador NÃO pode ler direto.
privadas(nome) as (values
  ('access_logs'), ('support_tickets'), ('moderation_attempts'), ('moderation_suspensions'),
  ('conversation_reports'), ('rate_limit_events'), ('invoice_jobs'), ('seller_fiscal_profiles'),
  ('buy_now_intents'), ('product_reviews'), ('store_reviews'), ('moderation_blocked_terms'), ('invoice_settings')
),
checagens as (
  select t.script, 'tabela' as tipo, t.nome as item,
    case when to_regclass('public.' || t.nome) is null then 'FALTA'
         when not (select relrowsecurity from pg_class where oid = to_regclass('public.' || t.nome)) then 'ATENÇÃO: RLS desligado'
         else 'OK' end as status
  from tabelas t
  union all
  select c.script, 'coluna', c.tabela || '.' || c.coluna,
    case when exists (select 1 from information_schema.columns i
                      where i.table_schema = 'public' and i.table_name = c.tabela and i.column_name = c.coluna)
         then 'OK' else 'FALTA' end
  from colunas c
  union all
  select f.script, 'função', f.assinatura,
    -- add_to_cart/start_buy_now ganharam p_variant_id em 20261113 (a versão de 2 argumentos sai).
    case when to_regprocedure(f.assinatura) is null
           and to_regprocedure(replace(f.assinatura, '(uuid,integer)', '(uuid,integer,uuid)')) is null
         then 'FALTA' else 'OK' end
  from funcoes f
  union all
  select g.script, 'gatilho', g.tabela || ' → ' || g.nome,
    case when exists (select 1 from pg_trigger tg where not tg.tgisinternal and tg.tgname = g.nome
                      and tg.tgrelid = to_regclass('public.' || g.tabela))
         then 'OK' else 'FALTA' end
  from gatilhos g
  union all
  -- Privilégios: nenhuma permissão direta de anon/authenticated nas tabelas privadas.
  select '03..11 (permissões)', 'acesso direto', p.nome,
    coalesce((select 'ATENÇÃO: ' || string_agg(distinct grantee || ' ' || privilege_type, ', ')
              from information_schema.role_table_grants r
              where r.table_schema = 'public' and r.table_name = p.nome and r.grantee in ('anon', 'authenticated')), 'OK')
  from privadas p
  union all
  -- Conteúdo mínimo esperado.
  select '04 moderacao_termos', 'dados', 'termos bloqueados cadastrados',
    case when to_regclass('public.moderation_blocked_terms') is null then 'FALTA'
         when (select count(*) from public.moderation_blocked_terms) = 0 then 'FALTA: rode moderacao_termos.sql'
         else 'OK' end
  union all
  select '11 notas_fiscais', 'dados', 'linha de invoice_settings',
    case when to_regclass('public.invoice_settings') is null then 'FALTA'
         when not exists (select 1 from public.invoice_settings where id = 1) then 'FALTA'
         else 'OK' end
  union all
  select '02 disponibilidade_estoque', 'dados', 'peças com availability calculada',
    case when not exists (select 1 from information_schema.columns
                          where table_schema = 'public' and table_name = 'products' and column_name = 'availability') then 'FALTA'
         when exists (select 1 from public.products where coalesce(stock, 0) > 0 and not ready_to_ship) then 'ATENÇÃO: há peça com estoque e sem pronta entrega'
         else 'OK' end
  union all
  -- Avisos em tempo real (contador e som de mensagens novas): supabase/notificacoes.sql.
  select 'notificacoes.sql', 'tabela', 'notifications',
    case when to_regclass('public.notifications') is null then 'FALTA: rode supabase/notificacoes.sql' else 'OK' end
  union all
  select 'notificacoes.sql', 'permissão', 'leitura de notifications por quem está conectado',
    case when to_regclass('public.notifications') is null then 'FALTA: rode supabase/notificacoes.sql'
         when has_table_privilege('authenticated', 'public.notifications', 'SELECT') then 'OK'
         else 'FALTA: rode migrations/20261104_notificacoes_permissao.sql' end
  union all
  select 'notificacoes.sql', 'gatilho', 'aviso de mensagem nova (notify_new_message)',
    case when exists (select 1 from pg_trigger where tgname = 'notify_new_message' and not tgisinternal) then 'OK'
         else 'FALTA: rode supabase/notificacoes.sql' end
  union all
  select 'notificacoes.sql', 'tempo real', 'notifications na publicação supabase_realtime',
    case when exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                        and schemaname = 'public' and tablename = 'notifications') then 'OK'
         else 'FALTA: rode supabase/notificacoes.sql' end
  union all
  select '20261031 exclusao_30_dias', 'coluna', 'profiles.account_status',
    case when exists (select 1 from information_schema.columns where table_schema = 'public'
                        and table_name = 'profiles' and column_name = 'account_status') then 'OK'
         else 'FALTA: rode migrations/20261031_exclusao_30_dias.sql' end
  union all
  select '20261102/20261103 sob encomenda', 'função', 'opções na vitrine e contador das categorias',
    case when to_regprocedure('public.list_public_custom_order_services(integer)') is null then 'FALTA: rode migrations/20261102_opcoes_sob_encomenda_categoria.sql'
         when to_regprocedure('public.list_storefront_categories_with_counts()') is null then 'FALTA: rode migrations/20261103_contagem_categorias.sql'
         else 'OK' end
  union all
  select '20261105 frete_assinatura', 'função', 'frete não expira ao pagar de novo (assinatura sem updated_at)',
    case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname in ('current_buy_now_signature', 'current_cart_shipping_signature')
                         and p.prosrc ilike '%updated_at%') then 'FALTA: rode migrations/20261105_frete_assinatura.sql'
         else 'OK' end
  union all
  select '20261106 cliente_vira_vendedor', 'função', 'cliente abre loja na mesma conta',
    case when to_regprocedure('public.request_seller_profile(text,text,text)') is null
           or not exists (select 1 from pg_constraint where conname = 'artisan_applications_submission_type_check'
                            and pg_get_constraintdef(oid) ilike '%upgrade%')
         then 'FALTA: rode migrations/20261106_cliente_vira_vendedor.sql' else 'OK' end
  union all
  select '20261107 moderacao_especialidade', 'gatilho', 'filtro de termos na especialidade e no cadastro',
    case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = 'moderate_profile_texts' and p.prosrc ilike '%specialty%')
          and exists (select 1 from pg_trigger t where t.tgname = 'moderate_profile_texts' and not t.tgisinternal
                       and t.tgtype & 4 = 4)
         then 'OK' else 'FALTA: rode migrations/20261107_moderacao_especialidade.sql' end
  union all
  select '20261108 foto_perfil_loja', 'função', 'foto de perfil da loja',
    case when to_regprocedure('public.set_my_store_logo(text)') is null or to_regprocedure('public.list_store_logos(uuid[])') is null
         then 'FALTA: rode migrations/20261108_foto_perfil_loja.sql' else 'OK' end
  union all
  select '20261109 suspensao_conta', 'gatilho', 'suspensão bloqueia a conta (não só o chat)',
    case when to_regprocedure('public.get_my_suspension()') is null
           or not exists (select 1 from pg_trigger where tgname = 'account_suspension_guard' and tgrelid = 'public.cart_items'::regclass)
         then 'FALTA: rode migrations/20261109_suspensao_conta.sql' else 'OK' end
  union all
  select '20261110 suspensao_textos', 'função', 'aviso de suspensão diferente para cliente e loja',
    case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = 'account_suspension_guard' and p.prosrc ilike '%Sua loja está suspensa%')
         then 'OK' else 'FALTA: rode migrations/20261110_suspensao_textos.sql' end
  union all
  select '20261111 taxa_pagamento_calculadora', 'função', 'taxa do Mercado Pago na calculadora',
    case when to_regprocedure('public.get_payment_fee_settings()') is null
           or to_regprocedure('public.save_pricing_calculation(text,numeric,numeric,numeric,numeric,numeric,numeric,uuid,text)') is null
         then 'FALTA: rode migrations/20261111_taxa_pagamento_calculadora.sql' else 'OK' end
  union all
  select '20261112 notificacoes_lidas_por_conversa', 'função', 'contador de mensagens zera ao abrir a conversa',
    case when to_regprocedure('public.mark_notifications_read_by_ref(uuid)') is null
         then 'FALTA: rode migrations/20261112_notificacoes_lidas_por_conversa.sql' else 'OK' end
  union all
  select '20261113 fotos_variacoes_produto', 'função', 'até 3 fotos e variações (cor, tamanho) por peça',
    case when to_regclass('public.product_variants') is null
           or to_regprocedure('public.save_my_product_options(uuid,text[],text[],jsonb)') is null
           or to_regprocedure('public.add_to_cart(uuid,integer,uuid)') is null
           or to_regprocedure('public.start_buy_now(uuid,integer,uuid)') is null
         then 'FALTA: rode migrations/20261113_fotos_variacoes_produto.sql' else 'OK' end
  union all
  select '20261114 data_nascimento', 'função', 'idade mínima de 18 anos (só vendedores)',
    case when to_regprocedure('public.get_my_age_gate()') is null
           or to_regprocedure('public.set_my_birth_date(date)') is null
           or to_regprocedure('public.my_birth_date_missing()') is null
           or not exists (select 1 from pg_trigger where tgname = 'seller_upgrade_age_guard' and tgrelid = 'public.artisan_applications'::regclass)
           or not exists (select 1 from pg_trigger where tgname = 'profile_birth_date_on_insert' and tgrelid = 'public.profiles'::regclass)
         then 'FALTA: rode migrations/20261114_data_nascimento.sql' else 'OK' end
  union all
  select '20261115 tarifa_por_item', 'função', 'tarifa fixa por item retida no repasse (como a %)',
    case when to_regprocedure('public.get_item_fee_settings()') is null
           or to_regprocedure('public.admin_update_item_fee(numeric)') is null
           or not exists (select 1 from pg_trigger where tgname = 'checkout_item_fee_snapshot' and tgrelid = 'public.checkouts'::regclass)
           or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                          where n.nspname = 'public' and p.proname = 'finalize_checkout' and p.prosrc ilike '%item_fee%')
         then 'FALTA: rode migrations/20261115_tarifa_por_item.sql' else 'OK' end
  union all
  select '20261116 variacoes_padronizadas', 'função', 'variações só com tipos e opções da lista (texto livre revisado)',
    case when to_regprocedure('public.variation_option_check(text,text)') is null
           or to_regclass('public.variation_text_reviews') is null
           or to_regprocedure('public.admin_review_variation_text(uuid,text)') is null
           or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                          where n.nspname = 'public' and p.proname = 'save_my_product_options' and p.prosrc ilike '%variation_option_check%')
         then 'FALTA: rode migrations/20261116_variacoes_padronizadas.sql' else 'OK' end
  union all
  select '20261117 excluir_peca', 'função', 'loja exclui peça (histórico de pedidos mantido)',
    case when to_regprocedure('public.delete_my_product(uuid)') is null or to_regclass('public.product_deletion_log') is null
         then 'FALTA: rode migrations/20261117_excluir_peca.sql' else 'OK' end
  union all
  -- Correções da auditoria (20261130). Se algum script antigo foi rodado de novo, estas linhas acusam.
  select '20261130 correcoes_auditoria', 'função', 'cadastro ignora approval_status enviado pelo navegador',
    case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = 'handle_new_user'
                         and p.prosrc ilike '%raw_user_meta_data->>''approval_status''%')
         then 'ATENÇÃO: rode migrations/20261130_correcoes_auditoria.sql' else 'OK' end
  union all
  select '20261130 correcoes_auditoria', 'função', 'checkout_cart (compra sem pagamento) removida',
    case when to_regprocedure('public.checkout_cart()') is not null
         then 'ATENÇÃO: rode migrations/20261130_correcoes_auditoria.sql' else 'OK' end
  union all
  select '20261130 correcoes_auditoria', 'política', 'política de teste "cliente cria pedido" removida',
    case when exists (select 1 from pg_policy where polrelid = 'public.orders'::regclass and polname = 'TESTE - cliente cria pedido')
         then 'ATENÇÃO: rode migrations/20261130_correcoes_auditoria.sql' else 'OK' end
  union all
  select '20261130 correcoes_auditoria', 'permissão', 'consulta de CPF/CNPJ fechada para visitantes',
    case when to_regprocedure('public.is_registration_document_available(text)') is not null
          and (has_function_privilege('anon', 'public.is_registration_document_available(text)', 'execute')
            or has_function_privilege('authenticated', 'public.is_registration_document_available(text)', 'execute'))
         then 'ATENÇÃO: rode migrations/20261130_correcoes_auditoria.sql' else 'OK' end
  union all
  select '20261130 correcoes_auditoria', 'gatilho', 'hora das mensagens, fotos da peça, conta em exclusão',
    case when not exists (select 1 from pg_trigger where tgname = 'messages_00_server_timestamp')
           or not exists (select 1 from pg_trigger where tgname = 'products_gallery_guard')
           or not exists (select 1 from pg_trigger where tgname = 'account_lifecycle_guard')
           or to_regprocedure('public.order_already_refunded(uuid)') is null
           or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                          where n.nspname = 'public' and p.proname = 'mark_checkout_refunded' and p.prosrc ilike '%public.orders%')
         then 'FALTA: rode migrations/20261130_correcoes_auditoria.sql' else 'OK' end
  union all
  select '20261203 historia_fora_do_cadastro', 'função', 'história da loja opcional no cadastro (Google e cliente que abre loja)',
    case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = 'complete_oauth_signup'
                         and position('length(story) < 40' in p.prosrc) > 0)
           or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = 'request_seller_profile'
                         and position('v_story <>' in p.prosrc) = 0)
         then 'FALTA: rode migrations/20261203_historia_fora_do_cadastro.sql' else 'OK' end
  union all
  select '20261204 preco_minimo_taxas', 'trigger', 'peça e variação não ficam abaixo do valor das taxas',
    case when (select count(*) from pg_trigger t where t.tgname = 'product_minimum_price_guard' and not t.tgisinternal
                 and t.tgrelid in ('public.products'::regclass, 'public.product_variants'::regclass)) < 2
         then 'FALTA: rode migrations/20261204_preco_minimo_taxas.sql' else 'OK' end
  union all
  select '20261205 corrige_preco_minimo_variacoes', 'trigger', 'trava das variações separada da trava da peça',
    case when not exists (select 1 from pg_trigger t where t.tgname = 'product_minimum_price_guard' and not t.tgisinternal
                            and t.tgrelid = 'public.product_variants'::regclass
                            and t.tgfoid = 'public.product_variant_minimum_price_guard()'::regprocedure)
         then 'FALTA: rode migrations/20261205_corrige_preco_minimo_variacoes.sql' else 'OK' end
  union all
  select '20261211 recusas_mercado_pago', 'tabela', 'recusas do Mercado Pago gravadas e teste da conta ao conectar',
    case when to_regclass('public.payment_provider_errors') is null
           or to_regprocedure('public.admin_list_payment_errors(integer)') is null
           or not exists (select 1 from information_schema.columns where table_schema = 'public'
                            and table_name = 'checkouts' and column_name = 'split_refused_at')
           or not exists (select 1 from information_schema.columns where table_schema = 'public'
                            and table_name = 'seller_payment_accounts' and column_name = 'split_verified_at')
         then 'FALTA: rode migrations/20261211_recusas_mercado_pago.sql' else 'OK' end
  union all
  select '20261211 etiquetas_melhor_envio', 'tabela', 'contas Melhor Envio das lojas e etiquetas',
    case when to_regclass('public.seller_shipping_accounts') is null or to_regclass('public.shipping_labels') is null
           or to_regprocedure('public.get_content_declaration(uuid)') is null
         then 'FALTA: rode migrations/20261211_etiquetas_melhor_envio.sql' else 'OK' end
  union all
  select '20261214 cancelar_reembolsar', 'função', 'loja cancela venda paga só com reembolso',
    case when to_regprocedure('public.seller_cancel_order(uuid,text)') is null
           or not exists (select 1 from pg_trigger where tgname = 'orders_paid_cancel_guard' and not tgisinternal)
         then 'FALTA: rode migrations/20261214_cancelar_reembolsar.sql' else 'OK' end
  union all
  -- Sobrecargas duplicadas deixam chamadas ambíguas (acontece ao rodar um script antigo depois de um novo).
  select 'ordem dos scripts', 'sobrecarga', p.proname,
    case when count(*) > 1 then 'ATENÇÃO: ' || count(*) || ' versões; rode de novo os scripts a partir do 06' else 'OK' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('browse_storefront_products', 'get_cart_shipping_packages', 'list_cart', 'list_order_item_details', 'add_to_cart', 'start_buy_now', 'save_pricing_calculation', 'update_my_pricing_calculation', 'pricing_compute')
  group by p.proname
)
select status, script, tipo, item
from checagens
order by (status = 'OK'), script, tipo, item;
