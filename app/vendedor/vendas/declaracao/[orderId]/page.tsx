"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { getSupabase } from "@/lib/supabase";
import { ArrowLeft, Printer } from "@/components/icons";
import "./declaration.css";

type Party = {
  name: string | null; document: string | null; cep: string | null; street: string | null; number: string | null;
  complement: string | null; district: string | null; city: string | null; state: string | null;
};
type Declaration = {
  order_code: string;
  created_at: string;
  sender: Party;
  recipient: Party;
  weight_kg: number | string | null;
  items: { name: string; quantity: number; unit_price: number; subtotal: number }[];
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

function formatDocument(value: string | null) {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return value ?? "";
}

function formatCep(value: string | null) {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 8 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : value ?? "";
}

function PartyBlock({ title, party }: { title: string; party: Party }) {
  const street = [party.street, party.number].filter(Boolean).join(", ");
  return (
    <section className="declaration-party">
      <h2>{title}</h2>
      <dl>
        <div><dt>Nome</dt><dd>{party.name}</dd></div>
        <div><dt>Endereço</dt><dd>{street}{party.complement ? ` · ${party.complement}` : ""}</dd></div>
        <div><dt>Bairro</dt><dd>{party.district || <span className="declaration-blank" />}</dd></div>
        <div className="declaration-row">
          <div><dt>Cidade</dt><dd>{party.city}</dd></div>
          <div><dt>UF</dt><dd>{party.state}</dd></div>
          <div><dt>CEP</dt><dd>{formatCep(party.cep)}</dd></div>
        </div>
        <div><dt>CPF/CNPJ</dt><dd>{formatDocument(party.document) || <span className="declaration-blank" />}</dd></div>
      </dl>
    </section>
  );
}

// Declaração de conteúdo (modelo dos Correios) para quem envia sem nota fiscal.
// Vai por fora da caixa, num envelope plástico, assinada pela loja.
export default function ContentDeclarationPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const [data, setData] = useState<Declaration | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void getSupabase().rpc("get_content_declaration", { p_order_id: orderId }).then(({ data: result, error: rpcError }) => {
      if (!active) return;
      if (rpcError) setError(rpcError.message || "Não foi possível montar a declaração.");
      else setData(result as Declaration);
    });
    return () => { active = false; };
  }, [orderId]);

  if (error) {
    return (
      <div className="declaration-page">
        <p className="an-alert an-alert--error" role="alert">{error}</p>
        <Link href="/vendedor/vendas"><ArrowLeft size={14} /> Voltar para Vendas</Link>
      </div>
    );
  }
  if (!data) return <div className="declaration-page"><p>Montando a declaração…</p></div>;

  const totalQuantity = data.items.reduce((sum, item) => sum + Number(item.quantity), 0);
  const totalValue = data.items.reduce((sum, item) => sum + Number(item.subtotal), 0);
  const weight = data.weight_kg !== null && data.weight_kg !== undefined ? Number(data.weight_kg) : null;

  return (
    <div className="declaration-page">
      <div className="declaration-toolbar">
        <Link href="/vendedor/vendas"><ArrowLeft size={14} /> Voltar para Vendas</Link>
        <button type="button" className="an-btn an-btn--moss" onClick={() => window.print()}>
          <Printer size={15} /> Imprimir
        </button>
      </div>
      <p className="declaration-help">
        Confira os dados, imprima, preencha o que estiver em branco à mão e <b>assine</b>. Cole por fora da caixa,
        dentro de um envelope plástico (ou entregue junto na postagem). Use só se você <b>não</b> emitir nota fiscal
        para esta venda.
      </p>

      <article className="declaration-sheet">
        <header>
          <h1>Declaração de conteúdo</h1>
          <p>Pedido {data.order_code} · Artenós</p>
        </header>
        <div className="declaration-parties">
          <PartyBlock title="Remetente" party={data.sender} />
          <PartyBlock title="Destinatário" party={data.recipient} />
        </div>

        <section>
          <h2>Identificação dos bens</h2>
          <table>
            <thead>
              <tr><th>Item</th><th>Conteúdo</th><th>Quant.</th><th>Valor</th></tr>
            </thead>
            <tbody>
              {data.items.map((item, index) => (
                <tr key={`${item.name}-${index}`}>
                  <td>{index + 1}</td>
                  <td>{item.name}</td>
                  <td>{item.quantity}</td>
                  <td>{money.format(Number(item.subtotal))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={2} className="declaration-label">Totais</td><td className="declaration-qty">{totalQuantity}</td><td>{money.format(totalValue)}</td></tr>
              <tr>
                <td colSpan={2} className="declaration-label">Peso total (kg)</td>
                <td colSpan={2}>{weight !== null && Number.isFinite(weight) ? weight.toLocaleString("pt-BR", { maximumFractionDigits: 3 }) : <span className="declaration-blank" />}</td>
              </tr>
            </tfoot>
          </table>
        </section>

        <section className="declaration-text">
          <h2>Declaração</h2>
          <p>
            Declaro que não me enquadro no conceito de contribuinte previsto no art. 4º da Lei Complementar nº 87/1996,
            uma vez que não realizo, com habitualidade ou em volume que caracterize intuito comercial, operações de
            circulação de mercadoria, ainda que se iniciem no exterior, ou estou dispensado da emissão da nota fiscal por
            força da legislação tributária vigente, responsabilizando-me, nos termos da lei e a quem de direito, por
            informações inverídicas.
          </p>
          <p>
            Declaro ainda que não estou postando conteúdo inflamável, explosivo, causador de combustão espontânea, tóxico,
            corrosivo, gás ou qualquer outro conteúdo que constitua perigo, conforme o art. 13 da Lei Postal nº 6.538/78.
          </p>
          <div className="declaration-sign">
            <div><span className="declaration-blank declaration-blank--wide" /><small>Local e data</small></div>
            <div><span className="declaration-blank declaration-blank--wide" /><small>Assinatura do declarante/remetente</small></div>
          </div>
        </section>

        <footer>
          <p><b>Atenção:</b> o declarante/remetente é responsável exclusivamente pelas informações declaradas.</p>
          <p>
            <b>Observações:</b> I. É contribuinte de ICMS qualquer pessoa física ou jurídica que realize, com habitualidade
            ou em volume que caracterize intuito comercial, operações de circulação de mercadoria ou prestações de
            serviços de transporte interestadual e intermunicipal e de comunicação, ainda que as operações e prestações
            se iniciem no exterior (Lei Complementar nº 87/96, art. 4º). II. Constitui crime contra a ordem tributária
            suprimir ou reduzir tributo, ou contribuição social e qualquer acessório, quando negar ou deixar de fornecer,
            quando obrigatório, nota fiscal ou documento equivalente, relativa a venda de mercadoria ou prestação de
            serviço, efetivamente realizada, ou fornecê-la em desacordo com a legislação, sob pena de reclusão de 2
            (dois) a 5 (cinco) anos, e multa (Lei 8.137/90, art. 1º, V).
          </p>
        </footer>
      </article>
    </div>
  );
}
