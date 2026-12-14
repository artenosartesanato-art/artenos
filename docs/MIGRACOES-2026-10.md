# Migrações de outubro/2026 — ordem de execução

Rode no SQL Editor do Supabase, **nesta ordem**, uma de cada vez (cada arquivo é uma transação;
se der erro, nada daquele arquivo é aplicado). Todas podem ser executadas de novo; se reexecutar
uma, reexecute também as seguintes.

| # | Arquivo | Item |
|---|---|---|
| 1 | `supabase/migrations/20261029_validacao_textos_loja.sql` | 8 – história da loja com texto real |
| 2 | `supabase/migrations/20261029_disponibilidade_estoque.sql` | 2 – pronta entrega × sob encomenda |
| 3 | `supabase/migrations/20261029_moderacao_chat.sql` | 5 – filtro de termos e denúncias |
| 4 | `supabase/moderacao_termos.sql` | 5 – lista de termos (gerada de `config/termos-bloqueados.json`) |
| 5 | `supabase/migrations/20261029_descricao_observacoes.sql` | 11 – descrição e observações |
| 6 | `supabase/migrations/20261029_comprar_agora.sql` | 9 – comprar agora |
| 7 | `supabase/migrations/20261029_avaliacoes.sql` | 6 – avaliações |
| 8 | `supabase/migrations/20261029_status_encomenda.sql` | 10 – status de produção |
| 9 | `supabase/migrations/20261029_central_ajuda.sql` | 7 – chamados e limite de envios |
| 10 | `supabase/migrations/20261029_seguranca_privacidade.sql` | 3 – acesso, anonimização, limites |
| 11 | `supabase/migrations/20261029_notas_fiscais.sql` | 12 – fila de nota fiscal |

Depois:

1. Publique de novo a Edge Function: `supabase functions deploy calculate-shipping` (aceita o modo "comprar agora").
2. Rode `supabase/validar_migracoes.sql` (só leitura): todas as linhas devem vir "OK"; as que faltarem aparecem no topo com o script a rodar de novo.
3. Rode `supabase/auditoria_rls.sql` (só leitura) e confira o resultado.
4. Configure os agendamentos diários/periódicos (`/api/cron/manutencao`, `/api/cron/avaliacoes`, `/api/cron/notas-fiscais`).

A migração 2 confere se existe `public.artisan_store_settings(accepts_custom_orders)`; se não existir, ela
para com uma mensagem e nada é alterado.

## Testes SQL

Os arquivos em `supabase/tests/` rodam **somente em banco local de teste** (o sandbox de
`docs/redesign/sandbox/`), cada um dentro de uma transação desfeita no final:

```bash
for t in disponibilidade_estoque moderacao_chat comprar_agora avaliacoes status_encomenda seguranca_privacidade notas_fiscais; do psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/$t.sql; done
```

## Novembro/2026 — fotos, variações e senha forte

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261113_fotos_variacoes_produto.sql` | Até 3 fotos por peça (capa + 2) e variações (cor, tamanho, estilo...) com preço e estoque por opção; carrinho, "Comprar agora", checkout, cancelamento e pedido passam a usar a opção escolhida |

- Rode **depois** de `20261112_notificacoes_lidas_por_conversa.sql`. Pode ser repetida. Exige Postgres 15+ (todo projeto Supabase atual).
- Ela troca `add_to_cart(uuid, integer)` e `start_buy_now(uuid, integer)` pelas versões com `p_variant_id` (opcional): publique o site junto com a migração.
- `products.stock` passa a ser a soma do estoque das opções e `products.price` o menor preço ("a partir de") quando a peça tem variações; peças sem variação continuam iguais.
- Teste local: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/fotos_variacoes_produto.sql`.

**Senha forte:** o site passa a exigir letra minúscula, maiúscula, número, símbolo e 8+ caracteres
(cadastro, redefinição e troca no perfil), com medidor de 4 barras. Para a regra valer também
fora do site, no Supabase marque **Authentication → Providers → Email → Password requirements:
"Lowercase, uppercase letters, digits and symbols"** e **Minimum password length: 8**.
Contas antigas continuam entrando com a senha atual; a regra vale ao criar ou trocar a senha.

## Novembro/2026 — idade mínima (18 anos) e tarifa por item

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261114_data_nascimento.sql` | Idade mínima de 18 anos **só para vendedores**: data de nascimento no cadastro de loja e no pedido de abrir loja, bloqueio de lojas de menores e pedido da data, no próximo acesso, para lojas que já existiam (clientes não informam a data) |
| `supabase/migrations/20261115_tarifa_por_item.sql` | Tarifa fixa por item vendido (R$ 4,00, ajustável na tela Tarifa): entra na calculadora de precificação e é retida automaticamente no repasse, junto com a % |
| `supabase/migrations/20261116_variacoes_padronizadas.sql` | Variações só com tipos da lista (Cor, Tamanho, Comprimento, Quantidade, Material, Estampa, Modelo, Aroma); opções da paleta/lista ou montadas com números; Estampa, Modelo e Aroma com texto curto revisado em **Administração → Variações** |
| `supabase/migrations/20261117_excluir_peca.sql` | Botão **Excluir** no catálogo: a peça sai do catálogo e da vitrine; pedidos antigos mantêm nome, foto e preço; cada exclusão fica registrada em `product_deletion_log` |

- Rode as quatro **depois** de `20261113_fotos_variacoes_produto.sql`, nessa ordem (14, 15, 16, 17). Podem ser repetidas.
- Pode rodar antes de publicar o site: a versão antiga do site continua funcionando (cadastros sem a
  data nascem normalmente e a pessoa informa a data no primeiro acesso depois da publicação).
- Não rode `20261111_taxa_pagamento_calculadora.sql` nem `20261113_fotos_variacoes_produto.sql` de novo depois da
  `20261115`/`20261116`: elas recriariam a calculadora, o fechamento da compra e o salvar das variações sem as regras
  novas (a correção é rodar a `20261115` e a `20261116` de novo; `validar_migracoes.sql` confere).
- Testes locais: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/data_nascimento.sql` e
  `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/tarifa_por_item.sql`.
- Detalhes, limites e como corrigir uma data digitada errada: [`docs/IDADE-MINIMA.md`](IDADE-MINIMA.md).
- A tarifa por item nasce em **R$ 4,00** e funciona como a %: a loja vê na calculadora de precificação e, a
  cada venda paga, a Artenós retém % + R$ 4,00 × peças do repasse (`orders.platform_fee_amount` e
  `payouts.platform_fee` passam a ser o total retido; a parte por item fica em `item_fee_amount`/`item_fee`).
  Vale para compras criadas depois da migração (o valor fica congelado no checkout). A tarifa nunca passa do
  valor das peças e o frete continua todo da loja. Para não cobrar, defina R$ 0,00 em **Administração → Tarifa**.
- Se a versão anterior da `20261115` ("custo por item" somado ao preço da vitrine) chegou a rodar, a nova
  remove a tabela `product_item_costs` e devolve o preço das peças ao valor sem o custo somado.
- **Variações padronizadas (20261116):** peças antigas continuam na vitrine como estão. Ao editar, o formulário
  converte tipos conhecidos ("Kit" → Quantidade, "Estilo" → Modelo, "Natural" → Cru) e pede para trocar o que não
  estiver na lista. Opções de Estampa, Modelo e Aroma entram na fila de **Administração → Variações**: recusar tira a
  peça da vitrine, avisa a loja e impede publicar de novo enquanto a opção continuar na peça.

## Novembro/2026 — split, uma loja por vez, repasses e devoluções

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261118_split_devolucoes.sql` | Contas Mercado Pago das lojas (split), compra de uma loja por vez (`create_checkout_from_cart(p_artisan_id)`), baixa de repasse no painel e devoluções/cancelamentos pelo site |

- Rode **depois** de `20261117_excluir_peca.sql`. Pode ser repetida.
- Se rodar de novo `20261113_fotos_variacoes_produto.sql`, rode a `20261118` em seguida (a 13 recria o
  `create_checkout_from_cart()` sem parâmetro).
- O site funciona antes da migração (carrinho com uma loja paga normalmente; as telas novas avisam que falta a migração).
- Teste local: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/split_devolucoes.sql`.
- Configuração do Mercado Pago e variáveis: [`docs/SPLIT-PAGAMENTOS.md`](SPLIT-PAGAMENTOS.md).

## Novembro/2026 — retirada na loja e rastreio obrigatório

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261119_retirada_rastreio.sql` | Opção "Retirada no local" por loja (Minha loja), endereço visível só para quem comprou, e código de rastreio obrigatório ao marcar um envio como "A caminho" |

- Rode **depois** de `20261118_split_devolucoes.sql`. Pode ser repetida.
- Publique de novo a função `calculate-shipping` (ela passa a oferecer "Retirada na loja — Grátis" para as lojas que ativarem).
- Retirada: o status "A caminho" aparece como **Pronto para retirada** e "Entregue" como **Retirado**; não pede rastreio.
- Envio: o banco recusa marcar "A caminho"/"Saiu para entrega" sem código de rastreio (4+ caracteres). A checagem é no fim
  da transação, então funciona com a função `update_order_fulfillment` atual.
- Teste local: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/retirada_rastreio.sql`.

## Novembro/2026 — correções da auditoria de segurança

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261130_correcoes_auditoria.sql` | Cadastro ignora `approval_status` vindo do navegador; remove `checkout_cart()` e a política "TESTE - cliente cria pedido"; fecha a consulta anônima de CPF/CNPJ; hora das mensagens sempre do servidor; loja em exclusão sai da vitrine e não edita peças; fotos da peça só do Storage do projeto; devolução não reembolsa duas vezes o mesmo pedido; estorno total no Mercado Pago passa a cancelar/reembolsar os pedidos e devolver o estoque |

- **Publique o site antes** de rodar esta migração (o cadastro deixou de chamar `is_registration_document_available`).
- Rode **por último**, depois de `20261119_retirada_rastreio.sql`. Pode ser repetida. Se algum script antigo for rodado de novo, rode esta em seguida (o `validar_migracoes.sql` acusa).
- Se o Supabase usar domínio próprio (não `*.supabase.co`), ajuste `product_image_url_ok` antes de rodar.
- Teste local: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/correcoes_auditoria.sql`.

## Dezembro/2026 — história da loja fora do cadastro

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261203_historia_fora_do_cadastro.sql` | A história da loja deixa de ser exigida no cadastro com Google (`complete_oauth_signup`) e no pedido de loja de quem já é cliente (`request_seller_profile`). A loja escreve depois, em Minha loja; quando escrita, a regra de texto real continua. Não altera dados. |

- Rode **depois** de `20261130_correcoes_auditoria.sql`. Pode ser repetida.
- Publique a função de frete de novo (frete para visitante): `supabase functions deploy calculate-shipping --no-verify-jwt`.
- Teste local: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/historia_fora_do_cadastro.sql`.

## Dezembro/2026 — preço mínimo da peça (cobre as taxas)

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261204_preco_minimo_taxas.sql` | Nenhuma peça ou variação pode custar menos que as taxas da venda (tarifa da Artenós em % + valor por item + Mercado Pago na forma mais cara). Vale ao criar, ao mudar o preço e ao reativar. Peças já à venda abaixo do mínimo são **pausadas** (não apagadas). O mínimo acompanha a tela Tarifa. |

- Rode **depois** de `20261203_historia_fora_do_cadastro.sql`. Pode ser repetida.
- Prévia (antes de rodar, só leitura): quais peças serão pausadas.

```sql
with taxa as (
  select ceil((item_fee_amount + 0.01)
              / (1 - (platform_fee_percent + greatest(payment_fee_pix_percent, payment_fee_card_percent)) / 100) * 100) / 100 as minimo
  from public.platform_pricing_settings where id = 1)
select p.name as peca, coalesce(pr.store_name, pr.full_name) as loja,
       least(p.price, (select min(v.price) from public.product_variants v where v.product_id = p.id)) as menor_preco,
       taxa.minimo
from public.products p join public.profiles pr on pr.id = p.artisan_id, taxa
where p.active
  and least(p.price, coalesce((select min(v.price) from public.product_variants v where v.product_id = p.id), p.price)) < taxa.minimo
order by menor_preco;
```
- Teste local: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/preco_minimo_taxas.sql`.

## Dezembro/2026 — correção do preço mínimo em peças com variações

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261205_corrige_preco_minimo_variacoes.sql` | Corrige a trava de `20261204` nas peças com variações: mudar o preço de uma opção dava erro (`record "new" has no field "active"`), a loja não conseguia salvar nem pausar pelo formulário e a compra falhava com "Não conseguimos abrir o pagamento". Agora a variação tem trava própria; a peça com variações só fica abaixo do mínimo se for o preço das próprias opções (venda de opção antiga não trava) e só volta para a vitrine com todas as opções no mínimo. Realinha o preço da peça com o menor preço das opções e pausa o que estiver à venda abaixo do mínimo. |

- Rode **depois** de `20261204_preco_minimo_taxas.sql`. Pode ser repetida.
- Depois de rodar, `supabase/validar_migracoes.sql` deve mostrar `OK` em `20261205`.
- Peça pausada por preço: a loja abre em Catálogo, coloca **todas** as opções em R$ 4,61 ou mais e publica.
- Teste local: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/preco_minimo_taxas.sql`.

## Dezembro/2026 — recusas do Mercado Pago no banco e teste da conta ao conectar

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261211_recusas_mercado_pago.sql` | Cria `payment_provider_errors` (motivo original de cada recusa do Mercado Pago, que antes só ia para o log da Vercel), a função `admin_list_payment_errors` (lista em *Administração → Repasses*), as colunas `split_blocked_mp_user_id`, `split_blocked_reason` e `split_verified_at` em `seller_payment_accounts` e `split_refused_at` em `checkouts` (compra cujo valor de comissão foi recusado vai para a conta central sem bloquear a loja). Atualiza `my_payment_account_status` para mostrar à loja quando a divisão foi testada. |

- Rode **depois** de `20261118_split_devolucoes.sql`, **antes** de publicar o site. Pode ser repetida.
- Depois de rodar, `supabase/validar_migracoes.sql` deve mostrar `OK` em `20261211`.
- Detalhes em `docs/SPLIT-PAGAMENTOS.md`.

## Dezembro/2026 — etiquetas de envio pelo Melhor Envio

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261211_etiquetas_melhor_envio.sql` | Cria `seller_shipping_accounts` (conta Melhor Envio de cada loja, tokens cifrados, só o servidor lê), `shipping_labels` (uma etiqueta ativa por pedido) e as funções `my_shipping_account_status`, `disconnect_my_shipping_account`, `my_shipping_labels` e `get_content_declaration` (declaração de conteúdo para imprimir). Não altera pedidos antigos. |

- Rode **depois** de `20261205_corrige_preco_minimo_variacoes.sql`. Não depende de `20261211_recusas_mercado_pago.sql` (pode rodar antes ou depois). Pode ser repetida.
- Depois de rodar, `supabase/validar_migracoes.sql` deve mostrar `OK` em `20261211 etiquetas_melhor_envio`.
- Configuração do aplicativo no Melhor Envio e variáveis: [`docs/ETIQUETAS-MELHOR-ENVIO.md`](ETIQUETAS-MELHOR-ENVIO.md).

## Dezembro/2026 — cancelar e reembolsar pela loja

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261214_cancelar_reembolsar.sql` | Cria `seller_cancel_order` (a loja cancela a venda paga e o pedido de cancelamento já nasce aceito; o site reembolsa pelo Mercado Pago, cancela o repasse e devolve o estoque) e a trava `orders_paid_cancel_guard`: pedido pago não vira "Cancelado" sem reembolso. Antes a loja podia marcar "Cancelado" e o dinheiro ficava com a Artenós, com o repasse "A pagar". |

- Rode **depois** de `20261130_correcoes_auditoria.sql`. Pode ser repetida.
- Depois de rodar, `supabase/validar_migracoes.sql` deve mostrar `OK` em `20261214`.
- Pedidos já marcados "Cancelado" sem reembolso aparecem em *Vendas → Canceladas* com o botão **Reembolsar cliente**.

