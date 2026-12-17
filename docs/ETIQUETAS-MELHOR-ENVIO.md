# Etiquetas de envio pelo Melhor Envio

> Situação: **implementado** (migração `supabase/migrations/20261211_etiquetas_melhor_envio.sql`).
> Sem as variáveis `MELHOR_ENVIO_CLIENT_ID` e `MELHOR_ENVIO_CLIENT_SECRET`, nada muda: as lojas
> continuam enviando por fora e digitando o rastreio.

## Por que assim

- **O frete já é da loja.** No pagamento, o cliente paga o frete calculado pelo Melhor Envio e esse
  valor vai para a loja (o split não cobra comissão sobre o frete). Por isso a etiqueta é paga com o
  **saldo da carteira do Melhor Envio da própria loja**, e não com uma conta da Artenós: a conta fecha
  sem a Artenós precisar manter saldo nem repassar valores.
- **Cada loja conecta a própria conta** (OAuth, como o "Conectar Mercado Pago"). O token fica cifrado
  no servidor; o navegador nunca vê.
- **O cálculo do frete no carrinho não muda**: continua com o token da Artenós
  (`MELHOR_ENVIO_TOKEN`, na função `calculate-shipping`).
- **Enviar por fora continua valendo.** A loja escolhe, venda a venda.

## Fluxo

1. A loja abre **Painel › Envios e etiquetas** e toca em **Conectar meu Melhor Envio**.
2. Vai para o Melhor Envio, entra (ou cria a conta, grátis) e autoriza o aplicativo da Artenós.
3. Volta para `/vendedor/envios?me=conectado`. A conexão fica em `seller_shipping_accounts`.
4. Coloca saldo na Carteira do Melhor Envio (Pix, boleto ou cartão).
5. Em **Vendas**, no pedido pago, toca em **Gerar etiqueta**:
   - remetente pré-preenchido (última etiqueta → dados fiscais → perfil; bairro pelo ViaCEP);
   - destinatário do pedido; **CPF, telefone e e-mail do cliente vêm do cadastro no servidor**;
   - caixa sugerida a partir dos dados de envio das peças (a loja mede e corrige);
   - **declaração de conteúdo** (sem nota, `non_commercial: true`) ou **nota fiscal** (chave de 44
     números; vem preenchida quando o pedido tem o XML da NF-e);
   - **Ver valores** cota a caixa com o token da loja; a transportadora escolhida pelo cliente vem marcada.
     Transportadoras que pedem agência (ex.: Jadlog) mostram a lista de agências da cidade da loja;
   - **Comprar e gerar etiqueta**: carrinho → pagamento com o saldo → gerar → rastreio.
6. O código de rastreio é gravado no pedido (`orders.tracking_code`, `tracking_url`, `carrier`) e o
   cliente recebe o aviso de sempre (`notify_order_change`).
7. **Imprimir etiqueta (PDF)**: A4 ou térmica 10×15 cm. **Declaração de conteúdo**: página A4 em
   `/vendedor/vendas/declaracao/<pedido>`, modelo dos Correios, para assinar e colar por fora da caixa.
8. A loja posta e marca **A caminho** (o rastreio já está preenchido).

Cancelar antes de postar: **Cancelar etiqueta** na janela da venda (o Melhor Envio devolve o valor à
carteira da loja depois de analisar). Uma etiqueta que ficou no carrinho sem pagamento pode ser
descartada sem custo.

## Configuração (uma vez, pela Artenós)

1. Rode `supabase/migrations/20261211_etiquetas_melhor_envio.sql` no SQL Editor
   (depois de `20261205_corrige_preco_minimo_variacoes.sql`). `supabase/validar_migracoes.sql` deve
   mostrar `OK` em `20261211`.
2. No Melhor Envio (comece pelo **sandbox**: <https://sandbox.melhorenvio.com.br>), entre com a conta
   da Artenós, abra **Integrações › Área Dev** e toque em **Cadastrar aplicativo**:
   - nome: Artenós; e-mail de contato e site;
   - **URL de redirecionamento**: `https://SEU-DOMINIO/api/melhorenvio/oauth/callback`, exatamente igual
     (qualquer diferença faz o Melhor Envio responder "Client invalid").
   - Sandbox e produção são separados: é preciso um aplicativo em cada um.
3. Copie o **Client ID** e o **Client Secret** para as variáveis do servidor (Vercel), sem
   `NEXT_PUBLIC_`:

   | Variável | Valor |
   |---|---|
   | `MELHOR_ENVIO_CLIENT_ID` | Client ID do aplicativo |
   | `MELHOR_ENVIO_CLIENT_SECRET` | Client Secret do aplicativo |
   | `MELHOR_ENVIO_API_URL` | `https://sandbox.melhorenvio.com.br` nos testes; `https://www.melhorenvio.com.br` em produção |
   | `MELHOR_ENVIO_USER_AGENT` | `Artenos (artenos.artesanato@gmail.com)` (o Melhor Envio exige nome e e-mail) |
   | `MP_TOKEN_ENCRYPTION_KEY` | a mesma que já cifra os tokens do Mercado Pago (32+ caracteres; **não troque** depois que lojas conectarem) |
   | `NEXT_PUBLIC_SITE_URL` | o domínio HTTPS do site (monta a URL de retorno) |

4. Publique. A manutenção diária (`/api/cron/manutencao`) renova as conexões que vencem em até 7 dias
   (o token do Melhor Envio vale cerca de 30 dias).
5. Teste no sandbox com uma loja de teste: conectar, colocar saldo fictício, gerar, imprimir, cancelar.
6. Para produção: crie o aplicativo também em <https://www.melhorenvio.com.br>, troque as três
   variáveis (`CLIENT_ID`, `CLIENT_SECRET`, `API_URL`) e peça às lojas que conectem de novo (contas do
   sandbox não valem em produção).

## Erro `invalid_client` ("Falha na autenticação do cliente")

Se a loja toca em **Conectar meu Melhor Envio** e cai numa página do Melhor Envio só com
`{"error":"invalid_client", ...}`, o Melhor Envio não reconheceu o aplicativo da Artenós. Não é
problema da loja nem da conta dela; é configuração. Desde esta versão o botão confere isso antes e
mostra uma mensagem amigável, e o log da Vercel (`[melhorenvio-oauth] configuração recusada`) diz o
ambiente, o final do Client ID e a URL de retorno usados. Confira, nesta ordem:

1. **Ambiente trocado.** A página de erro diz em qual ambiente a loja estava: `melhorenvio.com.br`
   (produção) ou `sandbox.melhorenvio.com.br`. O `MELHOR_ENVIO_CLIENT_ID` tem de ser de um aplicativo
   cadastrado **nesse mesmo** ambiente. Aplicativo criado no sandbox não existe em produção (e
   vice-versa). Sem `MELHOR_ENVIO_API_URL`, o site usa o sandbox.
2. **URL de redirecionamento diferente.** No aplicativo do Melhor Envio ela tem de ser idêntica a
   `NEXT_PUBLIC_SITE_URL` + `/api/melhorenvio/oauth/callback`: mesmo `https`, mesmo `www` (ou sem),
   sem barra no fim. Domínio `*.vercel.app` e domínio próprio contam como diferentes.
3. **Client ID errado**: copiado com espaço, de outro aplicativo, ou trocado com o Client Secret.
   (Espaços e quebras de linha nas pontas agora são ignorados.)
4. Depois de corrigir as variáveis na Vercel, **publique de novo** (Redeploy): variável nova só vale
   numa publicação nova.

## Onde está no código

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261211_etiquetas_melhor_envio.sql` | Tabelas `seller_shipping_accounts` e `shipping_labels`, funções de status, etiquetas da loja e declaração de conteúdo |
| `lib/melhor-envio.ts` | OAuth, renovação dos tokens, chamadas à API com o token da loja |
| `lib/shipping-label.ts` | Regras puras: validação do formulário, caixa sugerida, corpo do carrinho, leitura de cotação, rastreio e erros (testes em `tests/unit/shipping-label.test.ts`) |
| `app/api/melhorenvio/oauth/{start,callback}` | Conexão da conta |
| `app/api/envios/etiqueta/route.ts` | Pré-preenchimento, cotação, agências, compra, impressão, rastreio e cancelamento |
| `components/melhor-envio-connect.tsx` | Cartão "Conectar meu Melhor Envio" |
| `components/shipping-label-dialog.tsx` | Janela "Gerar etiqueta" em Vendas |
| `app/vendedor/envios/page.tsx` | Página da loja com conexão, passo a passo e dúvidas |
| `app/vendedor/vendas/declaracao/[orderId]/page.tsx` | Declaração de conteúdo para imprimir |

## Cuidados

- **Dois cliques não compram duas etiquetas**: a etiqueta tem uma trava curta (`locked_until`) e o
  banco só aceita uma etiqueta ativa por pedido.
- **Se uma etapa falhar** (ex.: saldo insuficiente), a etiqueta fica no estado em que parou
  (`cart` ou `paid`) e **Comprar/Continuar** retoma dali, sem pagar de novo.
- **Rastreio**: alguns serviços só liberam o código da transportadora alguns minutos depois. Até lá o
  pedido recebe o código do Melhor Envio; **Atualizar rastreio** troca pelo da transportadora.
- **Privacidade**: CPF, telefone e e-mail do cliente só saem do servidor para o Melhor Envio. A loja vê o
  CPF do cliente apenas na declaração de conteúdo (exigência dos Correios). A Política de Privacidade
  foi atualizada.
