# Split de pagamentos, uma loja por vez, repasses e devoluções

> Situação: **implementado** (migração `supabase/migrations/20261118_split_devolucoes.sql`).
> O split só liga com `PAYMENTS_MODE=split`. Sem isso, tudo continua como antes:
> o dinheiro cai na conta da Artenós e o repasse é manual.

## Como funciona

**Uma loja por vez.** No carrinho, cada loja tem o seu botão "Pagar". Cada compra
(um Pix ou uma cobrança no cartão) é de uma loja só. Se o cliente abrir a compra de
outra loja antes de pagar, a anterior é liberada; se já gerou o Pix, precisa
concluir ou cancelar antes (aviso "pagamento em aberto").

**Loja com Mercado Pago conectado (split).** A loja conecta a própria conta em
*Meus repasses → Conectar Mercado Pago*. Nas compras dela, a cobrança é feita na
conta da loja com a comissão da Artenós em `application_fee`:

```
Cliente paga R$ 100,00 em peças + R$ 20,00 de frete = R$ 120,00
 ├─ Mercado Pago retira a taxa dele da loja (ex.: Pix 0,99% de R$ 120 = R$ 1,19)
 ├─ Artenós recebe a comissão: 8% de R$ 100 + tarifa por item (ex.: 1 × R$ 4) = R$ 12,00
 └─ Loja recebe o resto: R$ 120,00 − R$ 1,19 − R$ 12,00 = R$ 106,81
```

O repasse aparece como "Recebido direto no Mercado Pago". Reembolsos saem da conta
da loja e o Mercado Pago devolve a comissão proporcional.

**Loja sem conexão (transição).** O pagamento cai na conta central da Artenós e o
repasse fica "A pagar" em *Administração → Repasses*. Pague por Pix na chave da loja
e clique em **Marcar como pago** informando o ID da transação.

**Quando o Mercado Pago recusa a comissão** ("You cannot use application_fee with this
payment"). Acontece quando a conta conectada pela loja não pode receber a comissão da
Artenós: por exemplo, a loja conectou a **própria conta da Artenós** (o dinheiro e a
comissão iriam para a mesma conta) ou uma conta sem vínculo com a aplicação. Nada é
cobrado. A partir de dezembro/2026 o site trata sozinho:

- a conta da Artenós não pode mais ser conectada como loja (aviso `?mp=conta-artenos`);
- na primeira recusa, a conta da loja fica marcada e as compras dela passam para a conta
  central (repasse por Pix). O cliente vê "nada foi cobrado" e o formulário reabre com a
  chave da Artenós, sem refazer o pedido;
- em *Meus repasses* a loja vê o aviso e o botão **Desconectar para conectar de novo**.
  Ao conectar de novo com a conta da loja, o split volta.

`MP_CENTRAL_USER_ID` (opcional) identifica a conta da Artenós; sem ela, o número vem do
final do `MP_ACCESS_TOKEN`.

**Desde 11/12/2026** (migração `20261211_recusas_mercado_pago.sql`):

- **Motivo guardado no banco.** Cada recusa do Mercado Pago (cobrança ou teste de conexão)
  fica em `payment_provider_errors`, com a mensagem original. Veja em *Administração →
  Repasses → Recusas do Mercado Pago*. Antes o motivo só ia para o log da Vercel, que no
  plano gratuito some em pouco tempo.
- **Dois tipos de recusa da comissão:**
  - *a conta não aceita comissão* ("You cannot use application_fee with this payment"):
    a loja fica marcada e todas as vendas dela vão para a conta central até reconectar;
  - *o valor da comissão não foi aceito*: só aquela compra vai para a conta central
    (`checkouts.split_refused_at`); a loja continua no split.
- **Comissão que não cabe no valor pago.** Antes de cobrar, o site reserva 10% do total
  (mínimo R$ 1,00) para a taxa do Mercado Pago. Se a comissão não cabe (ex.: peça de R$ 4,61
  sem frete, comissão de R$ 4,37), a compra vai para a conta central, sem tentar o split.
- **Teste ao conectar.** Ao conectar, o site cria na conta da loja um Pix de R$ 1,00 com
  R$ 0,01 de comissão e cancela na hora (ninguém paga). Resultados em *Meus repasses*:
  `?mp=conectado` (testada), `?mp=conectado-sem-teste` (não deu para testar, ex.: conta sem
  chave Pix), `?mp=comissao-recusada` (o Mercado Pago recusou: vendas continuam na Artenós).
  Desligue com `MP_CONNECT_TEST=off`.
- **Mesma conta de novo.** Se a loja reconectar a conta que já tinha sido recusada e o teste
  não confirmar que mudou algo, o aviso continua (`?mp=mesma-conta`).

### O que fazer quando aparece "O Mercado Pago não aceitou dividir a comissão"

1. Abra *Administração → Repasses → Recusas do Mercado Pago* e leia a mensagem original.
2. Confira de quem é o ID da conta (aparece na recusa e em *Meus repasses*). Se for a conta da
   Artenós ou a conta onde a aplicação foi criada em *Suas integrações*: a loja precisa **sair**
   do app ou site do Mercado Pago, entrar com a conta da loja e conectar de novo.
3. Se o teste recusar **qualquer** conta de loja, o problema é a aplicação da Artenós: confira
   no painel do Mercado Pago se ela está habilitada para marketplace/split. Se não estiver,
   crie uma aplicação nesse modelo, troque `MP_CLIENT_ID`/`MP_CLIENT_SECRET` e peça às lojas
   para conectarem de novo.
4. Enquanto isso nada se perde: as vendas caem na conta central e o repasse sai por Pix.

## Configuração (uma vez)

1. **Mercado Pago → Suas integrações → Criar aplicação**, com o **modelo de integração
   Marketplace** (Pagamentos online → Checkout API → Marketplace). O modelo é escolhido na
   criação e não aparece na edição: uma aplicação comum conecta as lojas normalmente, mas o
   Mercado Pago recusa toda comissão com o erro 2059 ("You cannot use application_fee with
   this payment"). Na aplicação nova:
   - *Tipo de API*: **Payments** (o site usa `/v1/payments`);
   - em *URLs de redirecionamento*, adicione `https://SEU-DOMINIO/api/mercadopago/oauth/callback`;
   - em *Webhooks*, a mesma URL da aplicação principal (`https://SEU-DOMINIO/api/webhooks/mercadopago`),
     evento *Pagamentos*; copie a chave secreta para `MP_WEBHOOK_SECRET_MARKETPLACE`;
   - copie **Client ID** e **Client Secret** das credenciais de produção.
   `MP_ACCESS_TOKEN`, `NEXT_PUBLIC_MP_PUBLIC_KEY` e `MP_WEBHOOK_SECRET` continuam sendo da
   aplicação principal (vendas na conta da Artenós). Ao trocar a aplicação, todas as lojas
   precisam conectar de novo.
2. **Vercel → Environment Variables** (Production):

   | Nome | Valor | Tipo |
   | --- | --- | --- |
   | `MP_CLIENT_ID` | Client ID da aplicação | pública (mas deixe só no servidor) |
   | `MP_CLIENT_SECRET` | Client Secret | 🔒 secreta |
   | `MP_TOKEN_ENCRYPTION_KEY` | 32+ caracteres aleatórios (ex.: `openssl rand -base64 48`) | 🔒 secreta |
   | `PAYMENTS_MODE` | `split` (ou `central` para desligar) | configuração |
   | `MP_WEBHOOK_SECRET_MARKETPLACE` | chave do webhook da aplicação de marketplace | 🔒 secreta |

   **Não troque `MP_TOKEN_ENCRYPTION_KEY` depois que lojas conectarem**: os tokens
   salvos deixariam de abrir e todas precisariam conectar de novo.
3. Rode a migração `20261118_split_devolucoes.sql` no SQL Editor (depois da `20261117`) e,
   depois, `20261211_recusas_mercado_pago.sql`.
4. Redeploy. Os tokens das lojas são renovados pelo agendamento diário
   `/api/cron/manutencao` (já está no `vercel.json`).

## Testar

1. Com uma conta de vendedor, *Meus repasses → Conectar Mercado Pago* (use uma conta
   Mercado Pago **diferente** da conta da Artenós).
2. Com outra conta (cliente), compre uma peça dessa loja. O formulário de cartão usa
   a chave pública da loja automaticamente.
3. Confira no Mercado Pago da loja o valor líquido e, na conta da Artenós, a comissão.
4. Faça uma devolução de teste (abaixo) para conferir o estorno.

Para uma compra real barata, use o **frete de teste de R$ 0,50**: no Supabase →
Edge Functions → Secrets, crie `SHIPPING_TEST_EMAILS` com o seu e-mail de cliente
(separe vários por vírgula) e publique de novo a função
(`supabase functions deploy calculate-shipping`). Só esses e-mails veem a opção
"Frete de teste". Apague o segredo depois dos testes.

## Devoluções e cancelamentos

| Situação do pedido | Cliente pode | Fluxo |
| --- | --- | --- |
| Pago / em preparação | **Cancelar pedido** | Loja aceita → reembolso imediato (peças + frete) e estoque volta. Se já postou, a loja recusa informando o rastreio. |
| Entregue há até 7 dias | **Solicitar devolução** (qualquer motivo) | Loja aceita → cliente envia de volta e informa o rastreio → loja clica *Recebi a peça · reembolsar*. |
| Entregue há 8 a 90 dias | Devolução por defeito, avaria ou peça diferente do anúncio | Igual ao anterior. |
| Loja não consegue atender (antes do envio, problema na entrega ou retirada não feita) | — | Loja usa **Cancelar e reembolsar** em *Vendas*: reembolso imediato pelo Mercado Pago (peças + frete), repasse cancelado e estoque de volta. Pedido pago não pode mais ser só marcado "Cancelado" (migração `20261214_cancelar_reembolsar.sql`). Pedido cancelado do jeito antigo mostra **Reembolsar cliente**. |
| Loja recusou | **Pedir ajuda à Artenós** | Caso aparece em *Administração → Devoluções*; você reembolsa ou encerra com explicação. |

- O reembolso é sempre do total do pedido daquela loja (peças + frete), feito pelo
  Mercado Pago na conta de quem recebeu (loja no split, Artenós no central).
- Repasse ainda não pago é cancelado. Se já foi pago (modelo central), o repasse fica
  marcado "descontar da loja" para acerto.
- Fotos e endereço de devolução são combinados na conversa do pedido.
- Tudo fica no histórico do pedido e gera notificação.

## Arquivos

- `supabase/migrations/20261118_split_devolucoes.sql` e `supabase/tests/split_devolucoes.sql`
- `supabase/migrations/20261211_recusas_mercado_pago.sql`, `lib/payment-errors.ts` (recusas gravadas)
- `lib/seller-accounts.ts`, `lib/token-crypto.ts` (OAuth e tokens cifrados), `lib/checkout-mode.ts` (split × central)
- Rotas: `api/mercadopago/oauth/*`, `api/checkout/prepare`, `api/returns/refund`
- Telas: carrinho, pagamento, `vendedor/repasses`, `vendedor/vendas`, `pedidos`,
  `administracao/repasses`, `administracao/devolucoes`
