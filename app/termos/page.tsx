import type { Metadata } from "next";
import Link from "next/link";
import { PENDING, formatPhone, siteConfig, whatsappLink } from "@/lib/site-config";
import "../storefront.css";
import "../privacidade/privacy.css";

export const metadata: Metadata = {
  title: "Termos de Uso | Artenós",
  description: "Termos e Condições de Uso da Artenós: quem pode participar, cadastro, compras, pagamentos, tarifas, repasses, moderação, suspensão e exclusão.",
};

// Texto dos Termos e Condições de Uso enviado pela Artenós.
// Ao publicar uma nova versão, atualize aqui e a data em NEXT_PUBLIC_TERMS_UPDATED_AT.
const ARTENOS_EMAIL = "artenos.artesanato@gmail.com";

export default function TermsPage() {
  const c = siteConfig;
  const cnpj = c.companyCnpj || PENDING;
  const phone = c.supportPhone ? formatPhone(c.supportPhone) : "";
  const phoneHref = `tel:+55${c.supportPhone.replace(/\D/g, "").replace(/^55/, "")}`;
  const wa = whatsappLink("Olá! Tenho uma dúvida sobre a Artenós:");
  return (
    <main id="conteudo" tabIndex={-1} className="store-container legal privacy">
      <p className="store-eyebrow">Regras da Artenós</p>
      <h1>Termos e Condições de Uso</h1>
      <p className="privacy-updated">Última atualização: {c.termsUpdatedAt}</p>

      <nav className="privacy-toc" aria-label="Seções">
        <ol>
          <li><a href="#quem-somos">Quem somos e definições</a></li>
          <li><a href="#limites">Limites de responsabilidades da Artenós</a></li>
          <li><a href="#participantes">Quem pode participar</a></li>
          <li><a href="#como-participar">Como participar</a></li>
          <li><a href="#usuarios">Condições, regras e responsabilidades dos Usuários</a></li>
          <li><a href="#anuncios">Peças anunciadas e conteúdo proibido</a></li>
          <li><a href="#compras">Compras, pagamento e entrega</a></li>
          <li><a href="#tarifas">Tarifas e repasses às lojas</a></li>
          <li><a href="#mensagens">Mensagens, avaliações e moderação</a></li>
          <li><a href="#suspensao">Suspensão e bloqueio</a></li>
          <li><a href="#exclusao">Exclusão da conta</a></li>
          <li><a href="#propriedade">Propriedade intelectual</a></li>
          <li><a href="#funcionamento">Funcionamento da plataforma</a></li>
          <li><a href="#alteracoes">Alterações, lei aplicável e contato</a></li>
        </ol>
      </nav>

      <section id="quem-somos">
        <h2>1. Quem somos</h2>
        <p>
          A Artenós é uma plataforma de marketplace para a disponibilização de artesanatos em geral, de fabricação e
          propriedade de Artesãos. Nesta plataforma, lojistas e artesãos autorizados, mediante estes Termos, publicam
          peças e pessoas interessadas compram, favoritam, avaliam e conversam diretamente com o ofertante dos produtos.
        </p>
        <p>
          A Artenós é uma plataforma digital que conecta arte, artesãos, lojistas e cliente final, devidamente
          constituída e opera sob o CNPJ n. {cnpj}, com sede na cidade de Itaquaquecetuba, no Estado de São Paulo.
        </p>
        <p>
          A Artenós constitui-se em uma vitrine de vendas, disponibilizando canal para comunicação entre artesão, lojista
          e cliente final, bem como espaço para venda e recursos tecnológicos para a aquisição e processamento de
          pagamentos. Por meio da Artenós, Artesãos e lojistas poderão disponibilizar seus produtos para os clientes
          finais. O cliente terá uma vitrine de produtos, dentre os quais poderá adquiri-los no ambiente da Plataforma
          Artenós.
        </p>
        <h3>Definições</h3>
        <ul>
          <li><strong>Usuários:</strong> Artesãos autônomos, cooperativas devidamente constituídas e lojistas cujo produto principal seja o artesanato.</li>
          <li><strong>Cliente final:</strong> Todo e qualquer consumidor, pessoa física e ou jurídica, que realize compras e aquisição de produtos na plataforma ARTENÓS.</li>
        </ul>
        <p>
          Todos, cliente e usuários, ao criar uma conta, declaram ter lido e aceito estes Termos Gerais e Condições de
          Uso — os quais tratam das questões comerciais e operacionais —, bem como tornam-se cientes da{" "}
          <Link href="/privacidade">Política de Privacidade</Link>, a qual dispõe sobre o tratamento dos dados pessoais
          tratados neste ambiente virtual. Caso não esteja de acordo com os Termos e com nossa Política de Privacidade,
          não será possível a criação da conta e utilização dos serviços disponibilizados nesta plataforma.
        </p>
      </section>

      <section id="limites">
        <h2>2. Limites de responsabilidades da ARTENÓS</h2>
        <p>
          A Artenós não é fabricante, artesã, produtora e ou lojista. Não dispõe de estoque de produtos e de logística
          própria de entrega, bem como não será responsável pelos trâmites de troca.
        </p>
        <p>
          <strong>Quem vende a peça é a loja</strong>, que a produz, embala, envia, emite a nota fiscal quando for
          obrigada e responde pela qualidade e pela descrição do que anuncia. Portanto, a ARTENÓS <strong>não</strong> se
          responsabiliza perante o cliente final sobre:
        </p>
        <ol type="a">
          <li>Especificidade do produto, quanto à sua quantidade, qualidade e material;</li>
          <li>Entrega e logística utilizada pelos Usuários;</li>
          <li>Pelo prazo de entrega;</li>
          <li>Pela satisfação do cliente final, devendo os Usuários observar os prazos legais para o cumprimento de devoluções, trocas e ou estornos de pagamento;</li>
          <li>Pelos pagamentos indevidos e chargeback.</li>
        </ol>
      </section>

      <section id="participantes">
        <h2>3. Quem pode participar</h2>
        <p>
          Lojistas (cuja principal atividade seja o artesanato) e Artesãos. Para todos os fins, estes serão denominados
          nestes Termos como <strong>Usuários</strong>.
        </p>
        <h3>3.1. Abertura de conta e cadastro dos Usuários</h3>
        <ul>
          <li>Condições gerais: idade mínima de 18 anos e portfólio de produto atualizado de origem artesanal;</li>
          <li>O Usuário poderá criar a conta com e-mail e senha ou entrar através da sua conta cadastrada no Google; em ambos os casos, será necessário informar os seguintes dados cadastrais: nome (pessoa física ou pessoa jurídica), CPF ou CNPJ, telefone e endereço atualizado.</li>
          <li>Os dados informados precisam ser verdadeiros e estar atualizados. Cada CPF ou CNPJ e cada e-mail só pode ter uma conta.</li>
          <li>A conta é pessoal: guarde sua senha, não a compartilhe e encerre a sessão em aparelhos de outras pessoas. Por segurança, a sessão pode ser encerrada após um período sem uso.</li>
        </ul>
      </section>

      <section id="como-participar">
        <h2>4. Como participar</h2>
        <ol type="a">
          <li>
            <strong>Lojista:</strong> O representante legal deverá enviar pelos canais informados: Formulário preenchido,
            Documento de constituição da empresa, cópia do documento de identidade do sócio responsável e catálogo de
            produtos atualizado. É necessário possuir conta pessoa jurídica aberta no Mercado Pago Instituição de
            Pagamento Ltda — instituição de pagamento habilitada para recebimento de valores.
          </li>
          <li>
            <strong>Artesão pessoa física:</strong> O Artesão deverá preencher o formulário, enviar documentação válida
            de identidade, portfólio e catálogo de produtos atualizado. É necessário possuir conta em nome próprio aberta
            no Mercado Pago Instituição de Pagamento Ltda — instituição de pagamento habilitada para recebimento de
            valores —, ficando responsável pela emissão de recibo de pagamento junto ao cliente final.
          </li>
          <li>
            <strong>Cliente Final:</strong> Qualquer pessoa física com idade igual ou superior a 18 anos e pessoa
            jurídica devidamente constituída.
          </li>
        </ol>
        <p>
          Os documentos exigidos são essenciais para a efetivação do cadastro na Plataforma. O Formulário preenchido
          desacompanhado dos documentos de constituição e de identidade não será processado e, consequentemente, o
          cadastro não será realizado.
        </p>
      </section>

      <section id="usuarios">
        <h2>5. Condições, regras e responsabilidades gerais dos Usuários</h2>
        <p>5.1. Os Usuários estão autorizados a ofertar produtos lícitos, de origem artesanal, de criação própria ou sobre os quais possuem direitos de criação, de oferta e venda.</p>
        <p>5.2. Os Usuários são integralmente responsáveis pelo anúncio, oferta e quantidade disponibilizada, devendo monitorar a oferta e demanda de seus produtos, responsabilizando-se exclusivamente pelo estoque, entrega, bem como pela qualidade, quantidade, especificidade e material dos produtos ofertados.</p>
        <p>5.3. Os Usuários respondem exclusivamente pelas expectativas de seus consumidores com relação aos produtos ofertados, podendo dispor do Canal de Comunicação disponibilizado por esta plataforma para esclarecimentos sobre os produtos com o cliente final.</p>
        <p>5.4. Os Usuários deverão se atentar à legislação Civil e do Consumidor em vigor, garantindo as obrigações de entrega, bem como as relacionadas às trocas, substituições e devoluções, quando for devido nos termos da Lei.</p>
        <p>5.5. É proibida a comercialização de produtos artesanais sem a autorização do autor, devendo os Usuários se responsabilizar por toda e qualquer reclamação realizada no ambiente da plataforma e fora desta, relacionada a Direitos Autorais, sejam estes morais e ou patrimoniais.</p>
        <p>5.6. Os Usuários respondem pelas obrigações fiscais e tributárias relacionadas à venda dos produtos ofertados na Plataforma Artenós, devendo cumprir as obrigações junto aos consumidores no tocante ao envio da Nota Fiscal correspondente.</p>
        <p>5.7. Os Usuários respondem civil e criminalmente pelas fotos de produtos de terceiros disponibilizadas sem as devidas autorizações.</p>
      </section>

      <section id="anuncios">
        <h2>6. Peças anunciadas e conteúdo proibido</h2>
        <p>É proibido anunciar ou publicar na Artenós (em peças, fotos, nomes de loja, histórias, mensagens ou avaliações):</p>
        <ul>
          <li>produtos ilegais, falsificados, roubados ou que dependam de autorização que a loja não tenha;</li>
          <li>conteúdo que viole direitos autorais, marcas ou imagem de terceiros;</li>
          <li>ofensas, discriminação, assédio, ameaças ou conteúdo sexual;</li>
          <li>golpes, spam ou tentativas de levar o pagamento para fora da plataforma;</li>
          <li>dados pessoais de outras pessoas sem autorização;</li>
          <li>fotos de produtos que não lhe pertencem, extraídas sem autorização do titular.</li>
        </ul>
        <p>6.1. A Artenós pode recusar, ocultar ou remover conteúdos que descumpram estas regras, a qualquer tempo, sem notificação prévia.</p>
      </section>

      <section id="compras">
        <h2>7. Compras, pagamento e entrega</h2>
        <ul>
          <li><strong>Preço e frete:</strong> o preço é definido pela loja. O frete é calculado pelas transportadoras disponíveis entre o CEP da loja e o seu, e aparece antes de você pagar.</li>
          <li><strong>Pagamento:</strong> é processado pela instituição e plataforma Mercado Pago, podendo o cliente final optar pelas formas de pagamento via Pix ou cartão de crédito. A Artenós não recepciona nem armazena os dados de pagamento. O pedido só é confirmado depois que o Mercado Pago aprova o pagamento.</li>
          <li><strong>Sob encomenda:</strong> Os pedidos de encomenda poderão ser realizados pela plataforma; no entanto, o Usuário deverá informar o prazo para confecção, forma e prazo de entrega ao Cliente Final, ficando integralmente responsável pelas informações e condições previamente acordadas com o cliente. É de responsabilidade dos Usuários a coleta de informações específicas, tais como quantidade, cor, material, forma etc., devendo estas estar claras e expressas no ambiente da plataforma para resguardo de direitos e deveres.</li>
          <li><strong>Orçamentos:</strong> pedidos de orçamento são combinados entre os Usuários e o Cliente Final.</li>
          <li><strong>Pagamentos:</strong> Todo e qualquer pagamento deve obrigatoriamente ser operado no ambiente da plataforma, sob pena de exclusão do cadastro e interrupção imediata da intermediação.</li>
        </ul>
        <p>
          7.1. <strong>Acompanhamento:</strong> O acompanhamento da solicitação, encomenda, comunicação e entrega é de
          total responsabilidade dos Usuários junto ao Cliente Final. A comunicação deve ser operada exclusivamente no{" "}
          <strong>Canal de Comunicação</strong> disponibilizado na Plataforma Artenós.
        </p>
        <h3 id="desistencia">7.2. Desistência, trocas e defeitos</h3>
        <ul>
          <li>Em compras pela internet, você pode desistir em até <strong>7 dias</strong> do recebimento (art. 49 do Código de Defesa do Consumidor), com devolução dos valores pagos.</li>
          <li>Peças feitas sob medida ou personalizadas a seu pedido podem ter condições próprias, que devem ser combinadas entre os Usuários e o Cliente Final, sempre respeitados os direitos previstos em lei, ressaltando que, na devolução de pedidos feitos sob encomenda, metade dos valores cobrados poderá ser retida.</li>
          <li>Produtos com defeito e ou diferentes do produto ofertado: é necessário que o Cliente Final fotografe a peça e a embalagem, devendo utilizar o <strong>Canal de Comunicação</strong> disponibilizado na Plataforma Artenós para a comunicação hábil com o Lojista e ou com o Artesão.</li>
          <li>Não havendo resposta em até 48 horas, o Cliente Final poderá dispor da <Link href="/ajuda">Central de Ajuda</Link> para abertura de chamado e formalizar sua reclamação, mediante o número do pedido.</li>
        </ul>
      </section>

      <section id="tarifas">
        <h2>8. Tarifas e repasses às lojas</h2>
        <ul>
          <li>Comprar na Artenós não tem custo além do preço da peça e do frete.</li>
          <li>A cada venda, os Usuários pagam à Artenós uma <strong>porcentagem sobre o valor das peças</strong> e uma <strong>tarifa fixa por item</strong>, nos valores mostrados no painel da loja (calculadora de precificação). O frete não entra na tarifa. Os valores vigentes no momento da compra ficam congelados para aquele pedido.</li>
          <li>As taxas cobradas pelos meios de processamento do pagamento também são descontadas do valor da venda.</li>
          <li>O valor líquido é repassado para a chave Pix cadastrada pelos Usuários na data de liberação mostrada em Repasses. Os Usuários são responsáveis por manter a chave Pix correta.</li>
          <li>Mudanças nas tarifas são avisadas com antecedência e valem só para vendas futuras.</li>
        </ul>
      </section>

      <section id="mensagens">
        <h2>9. Mensagens, avaliações e moderação</h2>
        <ul>
          <li><strong>Mensagens:</strong> Usuários e Cliente Final devem se comunicar no ambiente da Plataforma Artenós. Mensagens com termos ofensivos e inapropriados serão bloqueadas antes do envio, independentemente de notificação prévia. Qualquer Usuário e ou Cliente Final pode denunciar comunicação inapropriada e ou ofensiva. A equipe da Plataforma Artenós ficará responsável pela análise da denúncia e da comunicação denunciada.</li>
          <li><strong>Avaliações:</strong> As avaliações serão autorizadas e possíveis somente após realizadas as transações comerciais entre Usuário e Cliente Final. A avaliação do Cliente Final pode ser editada durante o período de 30 dias corridos, podendo o lojista e o Artesão responder publicamente uma vez após a publicação e o prazo de edição. O primeiro nome de quem avaliou aparece publicamente.</li>
          <li>Avaliações devem ser honestas e sobre a experiência real; é proibido avaliar a própria loja ou oferecer vantagem em troca de avaliação.</li>
          <li>Há limites de envio (mensagens, avaliações, denúncias, orçamentos e chamados) para evitar abuso.</li>
        </ul>
      </section>

      <section id="suspensao">
        <h2>10. Suspensão e bloqueio</h2>
        <p>10.1. Usuários e Cliente Final estão sujeitos às penalidades de suspensão de cadastro e uso da Plataforma Artenós em razão do descumprimento das normas estabelecidas nestes Termos, independentemente de aviso prévio. As suspensões poderão ocorrer de forma imediata, após o conhecimento do ato irregular.</p>
        <p>10.2. As suspensões poderão ser temporárias e ou definitivas, dependendo da infração e dos prejuízos decorrentes.</p>
        <p>10.3. Durante o período de suspensão, o Cliente Final poderá navegar na plataforma, estando impedido dos atos de “favoritar”, comentar, avaliar e adquirir os produtos disponibilizados.</p>
        <p>10.4. O Usuário suspenso estará impedido de comercializar e de se comunicar com seus clientes, bem como a oferta de seus produtos é suspensa até a regularização da pendência. Na hipótese de suspensão definitiva, o cadastro é excluído, juntamente com o histórico de comunicação e vendas.</p>
        <p>10.5. Para cumprimento de dever legal e ou regulatório, as comunicações havidas na Central de Ajuda, registradas no ambiente da Plataforma Artenós, poderão ser armazenadas.</p>
        <p>10.6. O Usuário que deixar de responder o cliente final pelo prazo superior a 48 horas da data da dúvida, reclamação ou solicitação feita no Canal de Comunicação da Plataforma Artenós poderá ter sua conta excluída.</p>
      </section>

      <section id="exclusao">
        <h2>11. Exclusão da conta</h2>
        <p>11.1. O Cliente Final está autorizado a excluir a conta a qualquer momento, desde que as obrigações de pagamento, devolução e entrega dos produtos tenham sido cumpridas.</p>
        <p>11.2. Os Usuários poderão desativar e ou excluir suas contas comerciais desde que cumpridas as obrigações de entrega, restituição e observados os direitos do consumidor perante o Cliente Final, inclusive os deveres de informação, oferta, garantia e transparência.</p>
        <p>11.3. Observado o disposto na cláusula anterior, os Usuários poderão exercer a opção de retirada da oferta de seus produtos e, na sequência, proceder com a exclusão formal de seu cadastro e conta.</p>
        <p>11.4. Enquanto houver obrigações pendentes perante o Cliente Final, a conta do Usuário não poderá ser excluída.</p>
        <p>11.5. A conta desativada poderá ser ativada no prazo de 30 dias corridos da data de sua desativação. Após este prazo, a conta é automaticamente excluída.</p>
      </section>

      <section id="propriedade">
        <h2>12. Propriedade intelectual</h2>
        <p>12.1. Os recursos tecnológicos, o conjunto imagem, o ambiente virtual, assim como as funcionalidades disponibilizadas, constituem propriedade intelectual da ARTENÓS; qualquer violação infringe Direitos da Propriedade Intelectual.</p>
        <p>12.2. As fotografias dos produtos disponibilizados pertencem aos Usuários que as disponibilizaram por meio de sua conta. A cópia e ou a reprodução das imagens sem autorização constitui infração a Direito Autoral.</p>
        <p>12.3. Os produtos de origem artesanal são protegidos pelo Direito Autoral, podendo seu titular, a qualquer momento, reivindicar a autoria e denunciar a oferta indevida e a comercialização não autorizada via <Link href="/ajuda">Central de Ajuda</Link>. Recebida e processada a denúncia, a Plataforma estará autorizada a suspender o anúncio e notificar o anunciante para os esclarecimentos devidos junto ao denunciante. Enquanto não for regularizada a situação do anúncio junto ao denunciante, as ofertas e as vendas ficam suspensas.</p>
        <p>12.3.1. Suspensa a venda e não regularizada a situação junto ao denunciante no prazo de até 7 dias úteis da data da venda, o Cliente Final prejudicado deve ser diretamente reparado, cabendo ao Usuário denunciado restituir os valores cobrados e eventuais prejuízos decorrentes da suspensão da venda.</p>
      </section>

      <section id="funcionamento">
        <h2>13. Limites de responsabilidade quanto ao funcionamento da Plataforma</h2>
        <p>13.1. Todos os esforços técnicos e tecnológicos serão empenhados para o desenvolvimento regular do funcionamento e disponibilização dos produtos ofertados em alcance, precisão e em expansão.</p>
        <p>13.2. Havendo falhas de operação, os Usuários podem registrar as dificuldades técnicas por meio da <Link href="/ajuda">Central de Ajuda</Link> e ou através do e-mail <a href={`mailto:${ARTENOS_EMAIL}`}>{ARTENOS_EMAIL}</a>, devendo os administradores da Plataforma responder em até 2 dias úteis.</p>
        <p>13.3. A Plataforma Artenós, em conjunto com as instituições de pagamento, estará vigilante para detectar fraudes e para a adoção das medidas de segurança da informação.</p>
        <p>13.4. A Plataforma Artenós não será responsabilizada por atos de terceiros e compartilhamento de dados fora da plataforma.</p>
        <p>
          13.5. Nas hipóteses de falha no processamento dos pagamentos e, consequentemente, perda da venda, a Plataforma
          Artenós não será responsabilizada, exceto se a falha for exclusiva de suas operações tecnológicas não reparadas
          no prazo de 72 horas do momento de identificação e reporte da falha nos canais de comunicação:{" "}
          <a href={`mailto:${ARTENOS_EMAIL}`}>{ARTENOS_EMAIL}</a>
          {phone ? <> e contato <a href={phoneHref}>{phone}</a></> : null}.
        </p>
      </section>

      <section id="alteracoes">
        <h2>14. Alterações, lei aplicável e contato</h2>
        <p>14.1. Estes Termos estão em consonância com a legislação vigente e buscam proteger os direitos dos consumidores, obrigacionais, os direitos autorais, os direitos relacionados à propriedade intelectual, à proteção de dados e demais legislação aplicável.</p>
        <p>14.2. Os administradores da Plataforma Artenós, em razão de atualização legislativa e alterações nas condições comerciais, estarão autorizados a ajustar os presentes Termos, noticiando no ambiente virtual a data da atualização.</p>
        <p>14.3. Estes Termos se aplicam em todo o território nacional, sendo o foro competente o foro da aquisição do produto.</p>
        <p>
          Dúvidas:{" "}
          {phone ? <>telefone <a href={phoneHref}>{phone}</a>{wa ? <> (também <a href={wa} target="_blank" rel="noopener noreferrer">WhatsApp</a>)</> : null}, </> : null}
          <Link href="/ajuda">Central de Ajuda</Link> ({c.supportHours}).
        </p>
      </section>
    </main>
  );
}
