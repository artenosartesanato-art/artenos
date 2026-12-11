import type { Metadata } from "next";
import Link from "next/link";
import { PENDING, formatPhone, siteConfig, whatsappLink } from "@/lib/site-config";
import "../storefront.css";
import "./privacy.css";

export const metadata: Metadata = {
  title: "Política de Privacidade | Artenós",
  description: "Como a Artenós coleta, usa, compartilha e protege dados pessoais, e como exercer seus direitos pela LGPD.",
};

// Texto da Política de Privacidade enviado pela Artenós (versão 08.12.2026).
// Ao publicar uma nova versão, atualize aqui e a data em NEXT_PUBLIC_PRIVACY_UPDATED_AT.
export default function PrivacyPage() {
  const c = siteConfig;
  const legalName = c.companyLegalName || PENDING;
  const cnpj = c.companyCnpj || PENDING;
  const phone = c.supportPhone ? formatPhone(c.supportPhone) : "";
  const phoneHref = `tel:+55${c.supportPhone.replace(/\D/g, "").replace(/^55/, "")}`;
  const wa = whatsappLink("Olá! Tenho uma dúvida sobre a Artenós:");
  return (
    <main id="conteudo" tabIndex={-1} className="store-container legal privacy">
      <p className="store-eyebrow">Seus dados na Artenós</p>
      <h1>Política de Privacidade</h1>
      <p className="privacy-updated">Última atualização: {c.privacyUpdatedAt}</p>

      <nav className="privacy-toc" aria-label="Seções">
        <ol>
          <li><a href="#controlador">Quem somos</a></li>
          <li><a href="#papeis">Papéis da Artenós e das lojas</a></li>
          <li><a href="#dados">Dados que coletamos</a></li>
          <li><a href="#nao-guardamos">O que não guardamos</a></li>
          <li><a href="#finalidades">Para que usamos e bases legais</a></li>
          <li><a href="#compartilhamento">Com quem compartilhamos</a></li>
          <li><a href="#internacional">Transferência internacional</a></li>
          <li><a href="#cookies">Cookies e armazenamento no navegador</a></li>
          <li><a href="#retencao">Por quanto tempo guardamos</a></li>
          <li><a href="#direitos">Seus direitos</a></li>
          <li><a href="#seguranca">Segurança</a></li>
          <li><a href="#menores">Menores de 18 anos</a></li>
          <li><a href="#alteracoes">Alterações desta política</a></li>
          <li><a href="#encarregado">Encarregado (DPO)</a></li>
        </ol>
      </nav>

      <section id="controlador">
        <h2>1. Quem somos</h2>
        <p>
          A Artenós é um marketplace de artesanato, cujo objetivo é promover a aproximação entre lojistas, artesãos
          autônomos e consumidor final, disponibilizando em sua plataforma digital produtos de terceiros.
        </p>
        <p>
          A Artenós figura exclusivamente na intermediação. Não fabrica, não importa produtos, não recebe valores e não
          tem loja física.
        </p>
        <p>No seu ambiente virtual operam as seguintes atividades:</p>
        <p>
          <strong>Cadastro de Usuários:</strong> Consumidor, Artesãos e ou Lojistas interessados nos serviços
          disponibilizados na plataforma deverão fornecer os seguintes dados:
        </p>
        <ul>
          <li><strong>Dados de identificação:</strong> nome completo, RG, CPF, CNPJ;</li>
          <li><strong>Dados de localização:</strong> permitir a geolocalização, endereço comercial e ou domicílio residencial;</li>
        </ul>
        <p>
          <strong>Oferta de produtos:</strong> Dados do ofertante, especificação dos produtos e, quando existente,
          indicação do autor da obra disponibilizada;
        </p>
        <p>
          <strong>Intermediação dos pagamentos:</strong> Para a aquisição dos produtos no ambiente da Artenós e,
          consequente repasse dos valores aos ofertantes, a Plataforma Artenós conta com a Instituição Financeira Mercado
          Pago para recepcionar os pagamentos e distribuir os valores aos ofertantes dos produtos na Artenós. O
          consumidor, ao optar pela compra dos produtos, deverá inserir os dados de seu cartão de crédito ou viabilizar o
          pagamento via PIX. Os dados são direcionados à Plataforma Mercado Pago, não são armazenados na Plataforma
          Artenós.
        </p>
      </section>

      <section id="papeis">
        <h2>2. Papéis da Artenós e das lojas</h2>
        <p>
          A Artenós, na qualidade de intermediadora do processo de venda, poderá assumir o papel de controladora dos
          dados pessoais disponibilizados na Plataforma Artenós, estando autorizada ao seu respectivo tratamento, nos
          termos do artigo 37 da Lei Geral de Proteção de Dados, principalmente nas transações envolvendo:
        </p>
        <ul>
          <li>Identificação de Usuários;</li>
          <li>Identificação do consumidor — adquirente dos produtos ofertados na Plataforma.</li>
        </ul>
        <p>
          Tratando-se de dados indispensáveis para cadastro e operabilidade dos serviços oferecidos pela Plataforma
          Artenós, caberá à Plataforma Artenós a recepção, o tratamento e o armazenamento dos dados inseridos por seus
          titulares para o cumprimento de obrigações regulatórias e legais.
        </p>
        <p>
          Os titulares, ao aceitarem os <Link href="/termos">Termos Gerais para Condição e Uso</Link> e os Termos que
          compõem esta Política de Privacidade, realizam a adesão e autorizam os atos de recepção, tratamento e
          armazenamento dos dados pessoais inseridos, informados por seus titulares.
        </p>
        <p>
          <strong>Cada loja é controladora</strong> dos dados que recebe para atender o seu pedido e trata nos próprios
          canais e obrigações, como produzir e enviar a peça, emitir nota fiscal e cumprir a garantia. A loja devidamente
          cadastrada apenas visualiza e acessa os dados dos próprios pedidos e conversas.
        </p>
      </section>

      <section id="dados">
        <h2>3. Dados que coletamos</h2>
        <h3>Ao criar uma conta de comprador</h3>
        <p>Nome completo, e-mail, CPF ou CNPJ, telefone, CEP e endereço (rua, número, cidade e estado), foto de perfil (opcional) e a data de aceite dos Termos.</p>
        <h3>Ao entrar com o Google</h3>
        <p>
          Recebemos do Google o nome, o e-mail (já confirmado) e a foto da sua conta Google. Não recebemos sua senha do
          Google. Para concluir o cadastro, pedimos os mesmos dados obrigatórios do cadastro por e-mail e senha.
        </p>
        <h3>Ao cadastrar uma loja</h3>
        <p>Os dados acima e também data de nascimento (declarada, para confirmar que quem vende tem 18 anos ou mais), nome da loja, especialidade, história da loja, capa e foto, CEP de origem dos envios, prazos de produção e a chave Pix (tipo e chave) para receber os repasses. Quem já é comprador pode pedir para abrir uma loja na mesma conta: os dados pessoais são reaproveitados e só os da loja são pedidos.</p>
        <p>Quando a emissão de nota fiscal estiver ativada, a loja informa também os dados fiscais: pessoa física ou jurídica, CPF ou CNPJ, razão social, regime tributário, inscrições estadual e municipal (se houver) e endereço fiscal.</p>
        <h3>Ao comprar</h3>
        <p>
          Itens, quantidades e valores; endereço de entrega e frete escolhido; observações que você deixar para a loja
          em peças sob encomenda; situação do pedido, da produção e do envio (com código de rastreio); identificador,
          forma, situação e taxas do pagamento informados pelo Mercado Pago.
        </p>
        <h3>Ao usar a plataforma</h3>
        <ul>
          <li><strong>Mensagens</strong> trocadas com lojas ou compradores, denúncias de conversas e tentativas de envio bloqueadas pelo filtro de termos ofensivos;</li>
          <li><strong>Avaliações</strong> de peças e lojas (nota, comentário e data; o primeiro nome aparece publicamente);</li>
          <li><strong>Favoritos, carrinho</strong> e pedidos de orçamento sob encomenda;</li>
          <li><strong>Chamados</strong> da Central de Ajuda (nome, e-mail, assunto, mensagem e número do pedido, se informado);</li>
          <li><strong>Avisos</strong> da plataforma (sininho e e-mails de pedido e avaliação);</li>
          <li><strong>Moderação:</strong> denúncias recebidas e feitas, motivo e prazo de suspensões de conta e o histórico de análise do cadastro da loja.</li>
        </ul>
        <h3>Dados técnicos</h3>
        <p>
          Endereço IP, navegador (user agent), data e hora de entrada, saída e troca de senha, e registros técnicos dos
          servidores. Contadores de tentativas são usados para limitar abusos (ex.: muitos envios seguidos).
        </p>
      </section>

      <section id="nao-guardamos">
        <h2>4. O que não guardamos</h2>
        <p>
          <strong>Não recebemos nem guardamos o número completo do cartão utilizado para pagamento, a validade ou o código de segurança.</strong>
        </p>
        <p>
          No ambiente da Artenós, fica armazenado o status do pagamento e códigos sobre sua operação para fins de
          controle de estoque e operação técnica da intermediação e venda. Também não guardamos sua senha: ela é
          armazenada pelo serviço de autenticação na forma de hash (bcrypt), que não permite recuperar a senha original.
        </p>
      </section>

      <section id="finalidades">
        <h2>5. Para que usamos os dados e bases legais (art. 7º da LGPD)</h2>
        <div className="privacy-table" role="region" aria-label="Finalidades e bases legais" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Finalidade</th><th scope="col">Base legal</th></tr></thead>
            <tbody>
              <tr><td>Criar e manter sua conta, entrar com segurança</td><td>Execução de contrato (inciso V)</td></tr>
              <tr><td>Processar compras, pagamentos, frete, entregas e repasses às lojas</td><td>Execução de contrato (V)</td></tr>
              <tr><td>Analisar e aprovar lojas; prevenir fraude e uso indevido</td><td>Execução de contrato (V)</td></tr>
              <tr><td>Mensagens entre compradores e lojas; moderação de termos ofensivos e denúncias</td><td>Execução de contrato (V)</td></tr>
              <tr><td>Publicar avaliações e médias de peças e lojas</td><td>Execução de contrato (V)</td></tr>
              <tr><td>Atendimento pela Central de Ajuda</td><td>Execução de contrato (V)</td></tr>
              <tr><td>Guardar registros de acesso (Marco Civil, art. 15) e dados fiscais e de pedidos</td><td>Cumprimento de obrigação legal (II)</td></tr>
              <tr><td>Defender direitos em processos judiciais ou administrativos</td><td>Exercício regular de direitos (VI)</td></tr>
              <tr><td>Avisos de pedido, de avaliação e de peças salvas</td><td>Execução de contrato (V)</td></tr>
              <tr><td>Cookies opcionais de análise, se um dia forem usados</td><td>Consentimento (I)</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="compartilhamento">
        <h2>6. Com quem compartilhamos</h2>
        <p><strong>Não vendemos dados pessoais.</strong> Compartilhamos somente o necessário com:</p>
        <ul>
          <li><strong>A loja vendedora:</strong> nome, endereço de entrega, itens, observações e mensagens do pedido, para produzir, enviar e atender; quando houver emissão de nota fiscal, também o CPF ou CNPJ e o e-mail de quem comprou, exigidos na nota; na declaração de conteúdo dos envios sem nota, o CPF ou CNPJ de quem recebe, exigido pelos Correios;</li>
          <li><strong>Mercado Pago:</strong> dados da compra e do comprador para processar o pagamento (Pix ou cartão) e os repasses;</li>
          <li><strong>Melhor Envio e transportadoras:</strong> CEPs de origem e destino, peso e medidas para calcular o frete e, quando a loja gera a etiqueta pelo site, nome, endereço, CPF, telefone e e-mail do destinatário, além das peças e valores do pedido, para emitir a etiqueta e a declaração de conteúdo;</li>
          <li><strong>ViaCEP:</strong> o CEP digitado, para preencher o endereço automaticamente;</li>
          <li><strong>Supabase:</strong> banco de dados, autenticação e armazenamento de imagens da plataforma;</li>
          <li><strong>Provedor de hospedagem</strong> da aplicação, que processa as páginas e os registros técnicos;</li>
          <li><strong>Serviço de e-mail</strong> (Gmail/Google Workspace ou Resend, conforme a configuração), para enviar confirmações, comprovantes, avisos e respostas da Central de Ajuda;</li>
          <li><strong>Google,</strong> quando você escolhe entrar com a conta Google (o Google sabe que você usou o login na Artenós);</li>
          <li><strong>Cloudflare Turnstile,</strong> quando a verificação anti-robô estiver ativada nos formulários;</li>
          <li><strong>Autoridades públicas,</strong> quando houver obrigação legal ou ordem judicial.</li>
        </ul>
      </section>

      <section id="internacional">
        <h2>7. Transferência internacional</h2>
        <p>
          Alguns fornecedores acima (como o provedor de hospedagem, o Supabase e o serviço de e-mail) podem armazenar ou
          processar dados em servidores fora do Brasil, conforme a região contratada. Nesses casos, a transferência
          ocorre para a execução do contrato com você (art. 33, IX, da LGPD) e com fornecedores que adotam garantias de
          segurança e confidencialidade compatíveis com a LGPD.
        </p>
      </section>

      <section id="cookies">
        <h2>8. Cookies e armazenamento no navegador</h2>
        <p>
          Hoje a Artenós usa <strong>somente cookies e armazenamento essenciais</strong>. Não usamos cookies de
          publicidade nem de análise. Se cookies opcionais forem adicionados, eles só serão carregados depois que você
          tocar em “Aceitar todos” no aviso de cookies; você pode mudar a escolha em “Preferências de cookies”, no rodapé.
        </p>
        <div className="privacy-table" role="region" aria-label="Itens guardados no navegador" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Item</th><th scope="col">Para que serve</th><th scope="col">Tipo</th></tr></thead>
            <tbody>
              <tr><td>Sessão de login (cookies e armazenamento local)</td><td>Manter você conectado com segurança</td><td>Essencial</td></tr>
              <tr><td>artenos:lembrar, artenos:ultima-atividade</td><td>Lembrar este aparelho e encerrar a sessão após inatividade</td><td>Essencial</td></tr>
              <tr><td>artenos:tentativas-login</td><td>Limitar tentativas de login (guarda só um resumo do e-mail, nunca o endereço)</td><td>Essencial</td></tr>
              <tr><td>artenos_guest_cep</td><td>CEP informado por visitante para estimar frete</td><td>Funcional</td></tr>
              <tr><td>artenos:sons-*</td><td>Preferência de sons da interface</td><td>Funcional</td></tr>
              <tr><td>artenos:cookies</td><td>Guardar a sua escolha neste aviso</td><td>Essencial</td></tr>
            </tbody>
          </table>
        </div>
        <p>As intenções de compra do consumidor visitante não são armazenadas.</p>
        <p>Páginas do Mercado Pago e do Cloudflare (quando ativo) podem usar os próprios cookies para segurança do pagamento e anti-robô.</p>
      </section>

      <section id="retencao">
        <h2>9. Por quanto tempo guardamos</h2>
        <ul>
          <li><strong>Registros de acesso</strong> (IP, data e hora): no mínimo 6 meses, como exige o art. 15 do Marco Civil; guardamos por 12 meses e depois apagamos automaticamente.</li>
          <li><strong>Pedidos, pagamentos, repasses e dados fiscais:</strong> pelos prazos legais (em regra, 5 anos), mesmo após a exclusão da conta.</li>
          <li><strong>Tentativas bloqueadas pelo filtro de termos:</strong> 6 meses.</li>
          <li><strong>Denúncias e suspensões:</strong> enquanto forem necessárias para a segurança da plataforma e a defesa de direitos.</li>
          <li><strong>Dados da conta:</strong> enquanto a conta estiver ativa e nas situações em que obrigações legais e ou regulatórias ainda estão pendentes. Ao pedir a exclusão, o pedido é processado e cada caso é analisado. Esta análise pode ser realizada dentro do período de 30 dias. Após este prazo, a exclusão poderá ser processada, estando definitivamente excluídos os dados pessoais para cadastro e transações comerciais.</li>
        </ul>
      </section>

      <section id="direitos">
        <h2>10. Seus direitos (art. 18 da LGPD)</h2>
        <p>Você pode pedir a confirmação do tratamento, acesso, correção, anonimização, bloqueio ou eliminação de dados desnecessários, portabilidade, informação sobre compartilhamento, revogação do consentimento e revisão de decisões automatizadas.</p>
        <ul>
          <li><strong>Baixar seus dados</strong> e <strong>excluir sua conta</strong>: em Meu perfil › Privacidade e dados;</li>
          <li><strong>Corrigir dados</strong>: em Meu perfil (alguns campos, como CPF/CNPJ, são corrigidos pelo atendimento);</li>
          <li><strong>Outros pedidos</strong>: pela <Link href="/ajuda">Central de Ajuda</Link> (assunto “Privacidade e dados pessoais”).</li>
        </ul>
        <p>Respondemos em até 15 dias. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>
      </section>

      <section id="seguranca">
        <h2>11. Segurança</h2>
        <ul>
          <li>Conexão sempre criptografada (HTTPS, com HSTS) e cabeçalhos de proteção contra uso da página dentro de outros sites;</li>
          <li>Senhas guardadas com hash forte pelo serviço de autenticação; limite de tentativas de login e, quando ativada, verificação anti-robô;</li>
          <li>Regras de acesso no banco de dados: cada pessoa vê os próprios pedidos e conversas, e cada loja só os dados dos próprios pedidos;</li>
          <li>Chaves secretas (pagamento, banco, e-mail) somente no servidor, nunca no navegador;</li>
          <li>Proteção contra requisições de outros sites (CSRF) e limite de envios em formulários, chat e avaliações;</li>
          <li>Registros de acesso para investigar incidentes. Em caso de incidente relevante, avisaremos você e a ANPD.</li>
        </ul>
        <p>Nenhum sistema é totalmente imune a falhas; por isso, use uma senha exclusiva e encerre a sessão em aparelhos compartilhados.</p>
      </section>

      <section id="menores">
        <h2>12. Menores de 18 anos</h2>
        <p>
          A Artenós é destinada a maiores de 18 anos. Para a realização de atos do comércio (vender e comprar) é
          obrigatório possuir a idade mínima de 18 anos ou mais: a data de nascimento é solicitada no momento do
          cadastro da loja.
        </p>
      </section>

      <section id="alteracoes">
        <h2>13. Alterações desta política</h2>
        <p>
          Os Termos desta Política poderão ser atualizados para atender exigências legais e ou regulatórias, sem
          necessidade de notificação prévia aos Usuários. Atualizados estes Termos, a data da última versão ficará
          disponível no início (topo) desta página.
        </p>
      </section>

      <section id="encarregado">
        <h2>14. Encarregado pelo tratamento de dados (DPO)</h2>
        <p>
          Encarregado: {c.dpoName || PENDING}
          {c.dpoEmail ? <> — <a href={`mailto:${c.dpoEmail}`}>{c.dpoEmail}</a></> : <> — e-mail: {PENDING}</>}.
        </p>
        <p>Controlador em situações específicas pela Artenós: {legalName}, CNPJ {cnpj}.</p>
        <p>
          Contato:{" "}
          {phone ? <>telefone <a href={phoneHref}>{phone}</a>{wa ? <> (também <a href={wa} target="_blank" rel="noopener noreferrer">WhatsApp</a>)</> : null} e </> : null}
          <Link href="/ajuda">Central de Ajuda</Link> ({c.supportHours}).
        </p>
      </section>
    </main>
  );
}
