"use client";

import Link from "next/link";
import { MelhorEnvioConnect } from "@/components/melhor-envio-connect";
import "./envios.css";

// Envios e etiquetas: conexão com o Melhor Envio + passo a passo para as lojas.
// Mantenha este texto alinhado com docs/ETIQUETAS-MELHOR-ENVIO.md e o FAQ (app/ajuda/faq.ts).
export default function SellerShippingPage() {
  return (
    <div className="seller-shipping">
      <header>
        <p className="seller-eyebrow">Gestão da loja</p>
        <h1>Envios e etiquetas</h1>
        <p>
          Você tem dois jeitos de enviar as vendas: <b>gerar a etiqueta aqui no site</b>, pelo Melhor Envio, ou{" "}
          <b>enviar por fora</b> e digitar o código de rastreio. Os dois continuam valendo; escolha venda a venda.
        </p>
      </header>

      <MelhorEnvioConnect />

      <section aria-labelledby="why-title">
        <h2 id="why-title">Por que gerar a etiqueta pelo site?</h2>
        <ul className="shipping-why">
          <li><b>Fecha a conta do frete.</b> O cliente paga o frete calculado pelo Melhor Envio e esse valor é seu. A etiqueta sai do seu saldo no Melhor Envio pelo mesmo tipo de preço, com desconto, em geral bem abaixo do balcão.</li>
          <li><b>Nada de digitar endereço.</b> Nome, endereço, CPF e telefone do cliente, as peças e os valores vão sozinhos para a etiqueta. Menos erro, menos pacote devolvido.</li>
          <li><b>Rastreio automático.</b> O código entra no pedido assim que a etiqueta é gerada e o cliente é avisado na hora. Menos mensagens de “cadê meu pedido?”.</li>
          <li><b>Postagem mais rápida.</b> Na agência você só entrega a caixa já etiquetada, sem preencher nada no balcão.</li>
          <li><b>Declaração de conteúdo pronta.</b> O site monta o documento com os dados do pedido; é só imprimir e assinar.</li>
          <li><b>Dá para voltar atrás.</b> Errou alguma coisa? Antes de postar, cancele a etiqueta e o valor volta para a sua carteira do Melhor Envio.</li>
        </ul>
      </section>

      <section aria-labelledby="connect-title">
        <h2 id="connect-title">Passo a passo 1: conectar (uma vez só)</h2>
        <ol className="shipping-steps">
          <li>Toque em <b>Conectar meu Melhor Envio</b>, aqui em cima.</li>
          <li>Você vai para o site do Melhor Envio. Entre com a sua conta ou crie uma na hora: é grátis e pede CPF ou CNPJ, telefone e endereço.</li>
          <li>Confira o pedido de permissão da Artenós (cotar, comprar, imprimir e rastrear etiquetas) e toque em <b>Autorizar</b>.</li>
          <li>Você volta para esta página com a mensagem <b>Conectada</b>.</li>
          <li>No site do Melhor Envio, abra a <b>Carteira</b> e adicione saldo. Pelo Pix o saldo entra em minutos. Dica: deixe saldo para algumas etiquetas.</li>
        </ol>
      </section>

      <section aria-labelledby="sale-title">
        <h2 id="sale-title">Passo a passo 2: a cada venda</h2>
        <ol className="shipping-steps">
          <li>Em <Link href="/vendedor/vendas">Vendas</Link>, encontre o pedido pago e toque em <b>Gerar etiqueta</b>.</li>
          <li>Na primeira vez, confira o <b>remetente</b> (seu endereço completo, com bairro). Ele fica salvo para as próximas.</li>
          <li>Confira o <b>bairro do cliente</b> (o site preenche pelo CEP; corrija se precisar).</li>
          <li>Embale a peça, feche a caixa, <b>meça</b> altura, largura e comprimento e <b>pese</b>. Corrija os números sugeridos.</li>
          <li>Escolha o documento: <b>declaração de conteúdo</b> (se você não emite nota) ou <b>nota fiscal</b> (chave de acesso de 44 números).</li>
          <li>Toque em <b>Ver valores</b>. A transportadora que o cliente escolheu vem marcada; você pode trocar.</li>
          <li>Toque em <b>Comprar e gerar etiqueta</b>. O valor sai da sua carteira do Melhor Envio e o rastreio entra no pedido.</li>
          <li>Toque em <b>Imprimir etiqueta (PDF)</b> e cole na maior face da caixa, com fita transparente, sem cobrir o código de barras.</li>
          <li>Se escolheu declaração de conteúdo, imprima, <b>assine</b> e cole por fora da caixa, num envelope plástico.</li>
          <li>Leve a caixa a uma agência dos Correios ou ao ponto da transportadora escolhida (algumas, como a Jadlog, pedem que você escolha a agência na hora de gerar).</li>
          <li>De volta em Vendas, toque em <b>Atualizar pedido</b> e marque <b>A caminho</b>. O código de rastreio já está preenchido.</li>
        </ol>
      </section>

      <section aria-labelledby="outside-title">
        <h2 id="outside-title">Prefere enviar por fora?</h2>
        <p>Pode, como sempre foi:</p>
        <ol className="shipping-steps">
          <li>Compre a etiqueta onde preferir (balcão dos Correios, aplicativo da transportadora…).</li>
          <li>Em <Link href="/vendedor/vendas">Vendas</Link>, toque em <b>Atualizar pedido</b>, escolha <b>A caminho</b> e digite a transportadora e o <b>código de rastreio</b> (obrigatório para enviar). O cliente é avisado.</li>
          <li>Sem nota fiscal? Na janela <b>Gerar etiqueta</b> da venda tem o link <b>Declaração de conteúdo</b>, que também serve para o envio por fora.</li>
        </ol>
        <p className="shipping-note">
          Atenção: o frete que o cliente pagou foi calculado com os preços do Melhor Envio. No balcão a etiqueta costuma
          sair mais cara, e a diferença fica por sua conta.
        </p>
      </section>

      <section aria-labelledby="formats-title">
        <h2 id="formats-title">O que vai na caixa e em que formato</h2>
        <div className="shipping-formats">
          <article>
            <h3>Etiqueta de envio</h3>
            <p>PDF no tamanho de cerca de <b>10 × 15 cm</b>, com remetente, destinatário, código de barras e rastreio.</p>
            <p><b>Impressora comum:</b> folha A4; recorte e cole com fita larga transparente, ou use papel adesivo A4.</p>
            <p><b>Impressora térmica:</b> rolo ou resma 10 × 15 cm, sem tinta. Vale a pena para quem envia muito.</p>
          </article>
          <article>
            <h3>Declaração de conteúdo</h3>
            <p>Folha <b>A4</b>, modelo dos Correios, já preenchida com o pedido. Assine e cole por fora da caixa num envelope plástico.</p>
            <p>Para quem não emite nota fiscal nesta venda.</p>
          </article>
          <article>
            <h3>Nota fiscal</h3>
            <p>Se você emite nota, informe a chave de acesso na etiqueta e cole o <b>DANFE</b> impresso por fora da caixa, num envelope plástico.</p>
          </article>
        </div>
      </section>

      <section aria-labelledby="faq-title">
        <h2 id="faq-title">Dúvidas comuns</h2>
        <dl className="shipping-faq">
          <div>
            <dt>Quanto custa?</dt>
            <dd>Conectar é grátis e o Melhor Envio não cobra mensalidade. Você paga só cada etiqueta, com o saldo da carteira, que vem do frete pago pelo cliente.</dd>
          </div>
          <div>
            <dt>Declaração de conteúdo ou nota fiscal?</dt>
            <dd>A declaração é para quem não é obrigado a emitir nota nesta venda (por exemplo, quem vende artesanato como pessoa física sem habitualidade comercial, ou o MEI que vende para pessoa física). Na dúvida, confirme com o seu contador.</dd>
          </div>
          <div>
            <dt>E se a caixa for maior ou mais pesada do que eu informei?</dt>
            <dd>A transportadora mede de novo e pode cobrar a diferença da sua carteira do Melhor Envio. Meça e pese a caixa fechada.</dd>
          </div>
          <div>
            <dt>Errei os dados. Dá para cancelar?</dt>
            <dd>Sim, antes de postar: abra a etiqueta da venda e toque em Cancelar etiqueta. O Melhor Envio analisa e devolve o valor à sua carteira.</dd>
          </div>
          <div>
            <dt>Pedido com retirada na loja precisa de etiqueta?</dt>
            <dd>Não. Marque “Pronto para retirada” e depois “Retirado” em Vendas.</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
