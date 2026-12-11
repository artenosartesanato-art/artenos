"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getSupabase } from "@/lib/supabase";
import { ExternalLink, FileText, Printer, RefreshCw, Truck, X } from "@/components/icons";
import "./shipping-label.css";

type Address = {
  name: string; document: string; phone: string; email: string; cep: string; street: string; number: string;
  complement: string; district: string; city: string; state: string; stateRegister?: string;
};
type Volume = { height: number; width: number; length: number; weight: number };
export type PublicLabel = {
  status: "draft" | "cart" | "paid" | "generated";
  companyName: string | null; serviceName: string | null; price: number | null;
  declaration: "content" | "invoice"; trackingCode: string | null; trackingUrl: string | null; lastError: string | null;
};
type Prefill = {
  configured: boolean; connected: boolean; accountName: string | null; balance: number | null; sandbox: boolean;
  problem: string | null;
  order: { code: string; status: string; shippingAmount: number; subtotal: number; serviceId: number | null; serviceName: string | null; companyName: string | null };
  label: PublicLabel | null;
  sender: Address; recipient: Address; recipientDocument: string; recipientHasPhone: boolean;
  volume: Volume | null; invoiceKey: string;
};
type QuoteOption = {
  serviceId: number; serviceName: string; companyId: number | null; companyName: string;
  price: number; minDays: number | null; maxDays: number | null;
};
type Agency = { id: number; label: string };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

async function authHeaders() {
  const { data } = await getSupabase().auth.getSession();
  if (!data.session) throw new Error("Sua sessão terminou. Entre de novo.");
  return { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` };
}

async function callLabel(body: Record<string, unknown>) {
  const response = await fetch("/api/envios/etiqueta", { method: "POST", headers: await authHeaders(), body: JSON.stringify(body) });
  const result = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const error = new Error(String(result.error ?? "Não foi possível falar com o Melhor Envio agora.")) as Error & { label?: PublicLabel | null };
    error.label = (result.label as PublicLabel | undefined) ?? undefined;
    throw error;
  }
  return result;
}

function AddressFields({ value, onChange, lockedContact }: {
  value: Address; onChange: (next: Address) => void; lockedContact?: boolean;
}) {
  const set = (field: keyof Address) => (event: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...value, [field]: event.target.value });
  return (
    <div className="label-grid">
      <label className="label-span-2">Nome<input value={value.name} onChange={set("name")} maxLength={100} required /></label>
      {!lockedContact && (
        <>
          <label>CPF ou CNPJ<input value={value.document} onChange={set("document")} inputMode="numeric" maxLength={18} required /></label>
          <label>Telefone com DDD<input value={value.phone} onChange={set("phone")} inputMode="tel" maxLength={16} required /></label>
        </>
      )}
      <label>CEP<input value={value.cep} onChange={set("cep")} inputMode="numeric" maxLength={9} required /></label>
      <label className="label-span-2">Rua<input value={value.street} onChange={set("street")} maxLength={120} required /></label>
      <label>Número<input value={value.number} onChange={set("number")} maxLength={20} required /></label>
      <label>Complemento<input value={value.complement} onChange={set("complement")} maxLength={60} /></label>
      <label>Bairro<input value={value.district} onChange={set("district")} maxLength={80} required aria-invalid={!value.district} /></label>
      <label>Cidade<input value={value.city} onChange={set("city")} maxLength={80} required /></label>
      <label>UF<input value={value.state} onChange={set("state")} maxLength={2} required /></label>
    </div>
  );
}

export function ShippingLabelDialog({ orderId, onClose, onChanged, onShipOutside }: {
  orderId: string;
  onClose: () => void;
  onChanged: () => void;
  onShipOutside: () => void;
}) {
  const [data, setData] = useState<Prefill | null>(null);
  const [loadError, setLoadError] = useState("");
  const [sender, setSender] = useState<Address | null>(null);
  const [recipient, setRecipient] = useState<Address | null>(null);
  const [volume, setVolume] = useState<Volume>({ height: 0, width: 0, length: 0, weight: 0 });
  const [declaration, setDeclaration] = useState<"content" | "invoice">("content");
  const [invoiceKey, setInvoiceKey] = useState("");
  const [options, setOptions] = useState<QuoteOption[] | null>(null);
  const [serviceId, setServiceId] = useState<number | null>(null);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [agencyId, setAgencyId] = useState<number | null>(null);
  const [busy, setBusy] = useState<"" | "quote" | "buy" | "print" | "refresh" | "cancel">("");
  const [error, setError] = useState("");
  const [label, setLabel] = useState<PublicLabel | null>(null);
  const [printUrl, setPrintUrl] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/envios/etiqueta?orderId=${encodeURIComponent(orderId)}`, { headers: await authHeaders(), cache: "no-store" });
      const result = (await response.json().catch(() => ({}))) as Prefill & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Não foi possível abrir a etiqueta.");
      setData(result);
      setSender(result.sender);
      setRecipient(result.recipient);
      if (result.volume) setVolume(result.volume);
      setInvoiceKey(result.invoiceKey ?? "");
      setDeclaration(result.label?.declaration ?? "content");
      setLabel(result.label);
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : "Não foi possível abrir a etiqueta.");
    }
  }, [orderId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const chosen = options?.find((option) => option.serviceId === serviceId) ?? null;

  async function quote() {
    if (!sender || !recipient) return;
    setBusy("quote");
    setError("");
    setAgencies([]);
    setAgencyId(null);
    try {
      const result = await callLabel({ orderId, action: "quote", sender, recipient, volume });
      const list = (result.options as QuoteOption[]) ?? [];
      setOptions(list);
      const preferred = list.find((option) => option.serviceId === data?.order.serviceId) ?? list[0] ?? null;
      setServiceId(preferred?.serviceId ?? null);
      if (preferred) void loadAgencies(preferred);
    } catch (caught) {
      setOptions(null);
      setError(caught instanceof Error ? caught.message : "Não foi possível calcular.");
    } finally {
      setBusy("");
    }
  }

  async function loadAgencies(option: QuoteOption) {
    setAgencies([]);
    setAgencyId(null);
    if (!option.companyId || option.companyId === 1 || !sender) return;
    try {
      const result = await callLabel({ orderId, action: "agencies", companyId: option.companyId, sender });
      setAgencies((result.agencies as Agency[]) ?? []);
    } catch {
      setAgencies([]);
    }
  }

  function pick(option: QuoteOption) {
    setServiceId(option.serviceId);
    void loadAgencies(option);
  }

  async function buy() {
    if (!sender || !recipient) return;
    const paid = label?.status === "paid";
    if (!paid && !chosen) {
      setError("Toque em Ver valores e escolha a transportadora antes de comprar.");
      return;
    }
    const priceText = chosen ? money.format(chosen.price) : "o valor já pago";
    if (!paid && !window.confirm(`Comprar a etiqueta ${chosen!.companyName} ${chosen!.serviceName} por ${priceText}? O valor sai da sua carteira do Melhor Envio.`)) return;
    setBusy("buy");
    setError("");
    try {
      const result = await callLabel({
        orderId, action: "buy", sender, recipient, volume, declaration, invoiceKey,
        serviceId: chosen?.serviceId ?? serviceId, agencyId,
        serviceName: chosen?.serviceName, companyName: chosen?.companyName,
      });
      setLabel(result.label as PublicLabel);
      setPrintUrl((result.printUrl as string | null) ?? null);
      toast.success("Etiqueta gerada. O código de rastreio já foi colocado no pedido.");
      onChanged();
    } catch (caught) {
      const failure = caught as Error & { label?: PublicLabel | null };
      if (failure.label !== undefined) setLabel(failure.label);
      setError(failure.message);
    } finally {
      setBusy("");
    }
  }

  async function print() {
    setBusy("print");
    setError("");
    // Abre a aba já no clique (o navegador bloqueia abas abertas depois de esperar a rede).
    const tab = window.open("about:blank", "_blank");
    try {
      const result = await callLabel({ orderId, action: "print" });
      const url = String(result.printUrl ?? "");
      setPrintUrl(url);
      setLabel(result.label as PublicLabel);
      if (tab && url) tab.location.href = url;
      else tab?.close();
    } catch (caught) {
      tab?.close();
      setError(caught instanceof Error ? caught.message : "Não foi possível abrir a etiqueta.");
    } finally {
      setBusy("");
    }
  }

  async function refresh() {
    setBusy("refresh");
    setError("");
    try {
      const result = await callLabel({ orderId, action: "refresh" });
      setLabel(result.label as PublicLabel);
      onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível atualizar.");
    } finally {
      setBusy("");
    }
  }

  async function cancel() {
    const generated = label?.status === "paid" || label?.status === "generated";
    if (!window.confirm(generated
      ? "Cancelar esta etiqueta? Só cancele se a caixa ainda NÃO foi postada. O Melhor Envio devolve o valor à sua carteira depois de analisar."
      : "Descartar esta etiqueta? Nada foi cobrado ainda.")) return;
    setBusy("cancel");
    setError("");
    try {
      const result = await callLabel({ orderId, action: "cancel" });
      setLabel(null);
      setPrintUrl(null);
      setOptions(null);
      toast.success(String(result.message ?? "Etiqueta cancelada."));
      onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível cancelar.");
    } finally {
      setBusy("");
    }
  }

  const declarationLink = `/vendedor/vendas/declaracao/${orderId}`;
  const volumeField = (field: keyof Volume, text: string, step: string) => (
    <label>
      {text}
      <input type="number" min={field === "weight" ? 0.01 : 1} max={field === "weight" ? 50 : 200} step={step}
        value={volume[field] || ""} required
        onChange={(event) => { setVolume({ ...volume, [field]: Number(event.target.value) }); setOptions(null); }} />
    </label>
  );

  return (
    <div className="sales-modal-backdrop" onMouseDown={onClose}>
      <div className="sales-modal label-modal" role="dialog" aria-modal="true" aria-labelledby="label-title"
        onMouseDown={(event) => event.stopPropagation()}>
        <button type="button" className="sales-modal-close" onClick={onClose} aria-label="Fechar"><X size={19} /></button>
        <p className="seller-eyebrow">Etiqueta de envio{data ? ` · pedido ${data.order.code}` : ""}</p>
        <h2 id="label-title">Gerar etiqueta</h2>

        {!data && !loadError && <p>Carregando os dados do pedido…</p>}
        {loadError && <p className="an-alert an-alert--error" role="alert">{loadError}</p>}

        {data && (!data.configured || !data.connected) && (
          <div className="label-section">
            <p>
              {data.configured
                ? "Para gerar a etiqueta aqui, conecte primeiro a sua conta do Melhor Envio (é grátis e leva um minuto)."
                : "A geração de etiquetas pelo site ainda está sendo ativada pela Artenós."}
            </p>
            <div className="label-actions">
              {data.configured && <Link className="an-btn an-btn--moss" href="/vendedor/envios">Conectar meu Melhor Envio</Link>}
              <button type="button" className="an-btn an-btn--ghost" onClick={onShipOutside}>Vou enviar por fora</button>
              <Link className="label-link" href={declarationLink} target="_blank"><FileText size={14} /> Declaração de conteúdo</Link>
            </div>
          </div>
        )}

        {data?.connected && label?.status === "generated" && (
          <div className="label-section label-done">
            <p className="an-alert an-alert--info" role="status">
              <Truck size={15} /> Etiqueta pronta: <b>{[label.companyName, label.serviceName].filter(Boolean).join(" · ") || "Melhor Envio"}</b>
              {label.price !== null && ` · ${money.format(label.price)}`}
            </p>
            <p>
              Rastreio: <b>{label.trackingCode || "a transportadora ainda vai liberar o código"}</b>
              {label.trackingCode ? " (já está no pedido e o cliente foi avisado)." : ". Toque em Atualizar rastreio daqui a alguns minutos."}
            </p>
            <ol className="label-next">
              <li>Imprima a etiqueta (folha A4 ou impressora térmica 10×15 cm) e cole na maior face da caixa, sem dobrar o código de barras.</li>
              {label.declaration === "content"
                ? <li>Imprima a declaração de conteúdo, assine e cole por fora da caixa num envelope plástico (ou entregue junto na postagem).</li>
                : <li>Coloque a nota fiscal (DANFE) por fora da caixa, num envelope plástico.</li>}
              <li>Leve a caixa a uma agência ou ponto de postagem da transportadora. Depois marque a venda como “A caminho”.</li>
            </ol>
            <div className="label-actions">
              {printUrl
                ? <a className="an-btn an-btn--moss" href={printUrl} target="_blank" rel="noreferrer"><Printer size={15} /> Imprimir etiqueta (PDF)</a>
                : <button type="button" className="an-btn an-btn--moss" onClick={() => void print()} disabled={Boolean(busy)} aria-busy={busy === "print"}>
                    <Printer size={15} /> {busy === "print" ? "Abrindo…" : "Imprimir etiqueta (PDF)"}
                  </button>}
              {label.declaration === "content" && (
                <Link className="an-btn an-btn--ghost" href={declarationLink} target="_blank"><FileText size={15} /> Declaração de conteúdo</Link>
              )}
              <button type="button" className="an-btn an-btn--ghost" onClick={() => void refresh()} disabled={Boolean(busy)} aria-busy={busy === "refresh"}>
                <RefreshCw size={15} /> Atualizar rastreio
              </button>
              {label.trackingUrl && <a className="label-link" href={label.trackingUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Acompanhar</a>}
            </div>
            <button type="button" className="label-cancel" onClick={() => void cancel()} disabled={Boolean(busy)}>
              {busy === "cancel" ? "Cancelando…" : "Cancelar etiqueta (antes de postar)"}
            </button>
          </div>
        )}

        {data?.connected && label?.status !== "generated" && (
          data.problem && !label ? (
            <p className="an-alert an-alert--error" role="alert">{data.problem}</p>
          ) : label?.status === "paid" ? (
            <div className="label-section">
              <p className="an-alert an-alert--info">A etiqueta já foi paga, mas ainda não foi gerada. Toque em Continuar para terminar.</p>
              {label.lastError && <p className="an-alert an-alert--error">{label.lastError}</p>}
              <div className="label-actions">
                <button type="button" className="an-btn an-btn--moss" onClick={() => void buy()} disabled={Boolean(busy)} aria-busy={busy === "buy"}>
                  {busy === "buy" ? "Gerando…" : "Continuar"}
                </button>
                <button type="button" className="label-cancel" onClick={() => void cancel()} disabled={Boolean(busy)}>Cancelar etiqueta</button>
              </div>
            </div>
          ) : sender && recipient && (
            <form className="label-form" onSubmit={(event) => { event.preventDefault(); void buy(); }}>
              {data.sandbox && <p className="an-alert an-alert--info">Ambiente de testes do Melhor Envio: nada é cobrado e a etiqueta não vale para postar.</p>}
              {label?.lastError && <p className="an-alert an-alert--error">{label.lastError}</p>}

              <details className="label-section" open={!sender.district || !sender.document || !sender.phone}>
                <summary>Remetente (sua loja): {sender.name || "preencha"} · {sender.city}/{sender.state}</summary>
                <AddressFields value={sender} onChange={(next) => { setSender(next); setOptions(null); }} />
                <small>Este endereço fica salvo para as próximas etiquetas.</small>
              </details>

              <details className="label-section" open={!recipient.district}>
                <summary>Destinatário: {recipient.name} · {recipient.city}/{recipient.state}</summary>
                <AddressFields value={recipient} onChange={(next) => { setRecipient(next); setOptions(null); }} lockedContact />
                <small>
                  O CPF{data.recipientDocument ? ` (${data.recipientDocument})` : ""}, o telefone e o e-mail do cliente vão
                  sozinhos do cadastro dele para a etiqueta.
                </small>
              </details>

              <fieldset className="label-section">
                <legend>Caixa já embalada</legend>
                <div className="label-grid label-grid--4">
                  {volumeField("height", "Altura (cm)", "0.1")}
                  {volumeField("width", "Largura (cm)", "0.1")}
                  {volumeField("length", "Comprimento (cm)", "0.1")}
                  {volumeField("weight", "Peso (kg)", "0.001")}
                </div>
                <small>Sugestão feita com os dados de envio das peças. Meça e pese a caixa fechada: medidas menores que as reais geram cobrança extra da transportadora.</small>
              </fieldset>

              <fieldset className="label-section">
                <legend>Documento que vai com a caixa</legend>
                <label className="label-radio">
                  <input type="radio" name="declaration" checked={declaration === "content"} onChange={() => setDeclaration("content")} />
                  <span><b>Declaração de conteúdo</b> — para quem não emite nota fiscal (a maioria das artesãs). O site gera o documento para imprimir.</span>
                </label>
                <label className="label-radio">
                  <input type="radio" name="declaration" checked={declaration === "invoice"} onChange={() => setDeclaration("invoice")} />
                  <span><b>Nota fiscal</b> — informe a chave de acesso (44 números) da NF-e desta venda.</span>
                </label>
                {declaration === "invoice" && (
                  <label>Chave de acesso da NF-e
                    <input value={invoiceKey} onChange={(event) => setInvoiceKey(event.target.value)} inputMode="numeric" maxLength={54} required />
                  </label>
                )}
              </fieldset>

              <fieldset className="label-section">
                <legend>Transportadora</legend>
                <p className="label-paid">
                  O cliente pagou {money.format(data.order.shippingAmount)} de frete
                  {data.order.companyName ? ` (${[data.order.companyName, data.order.serviceName].filter(Boolean).join(" · ")})` : ""}.
                  {data.balance !== null && <> Saldo no Melhor Envio: <b>{money.format(data.balance)}</b>.</>}
                </p>
                <button type="button" className="an-btn an-btn--secondary" onClick={() => void quote()} disabled={Boolean(busy)} aria-busy={busy === "quote"}>
                  {busy === "quote" ? "Calculando…" : options ? "Recalcular valores" : "Ver valores"}
                </button>
                {options && (
                  <div className="label-options" role="radiogroup" aria-label="Opções de envio">
                    {options.map((option) => (
                      <label key={option.serviceId} className={`label-option${option.serviceId === serviceId ? " is-selected" : ""}`}>
                        <input type="radio" name="service" checked={option.serviceId === serviceId} onChange={() => pick(option)} />
                        <span>
                          <b>{option.companyName} · {option.serviceName}</b>
                          {option.maxDays !== null && <small>{option.minDays === option.maxDays ? option.maxDays : `${option.minDays} a ${option.maxDays}`} dias úteis</small>}
                          {option.serviceId === data.order.serviceId && <small>escolhido pelo cliente</small>}
                        </span>
                        <strong>{money.format(option.price)}</strong>
                      </label>
                    ))}
                  </div>
                )}
                {agencies.length > 0 && (
                  <label>Onde você vai postar (agência)
                    <select value={agencyId ?? ""} onChange={(event) => setAgencyId(Number(event.target.value) || null)}>
                      <option value="">Escolha a agência</option>
                      {agencies.map((agency) => <option key={agency.id} value={agency.id}>{agency.label}</option>)}
                    </select>
                  </label>
                )}
              </fieldset>

              {error && <p className="an-alert an-alert--error" role="alert">{error}</p>}
              <button className="sales-submit" type="submit" disabled={Boolean(busy) || !chosen} aria-busy={busy === "buy"}>
                {busy === "buy" ? "Comprando e gerando…" : chosen ? `Comprar e gerar etiqueta · ${money.format(chosen.price)}` : "Escolha a transportadora para continuar"}
              </button>
              <div className="label-actions label-actions--center">
                <button type="button" className="label-link" onClick={onShipOutside}>Prefiro enviar por fora e digitar o rastreio</button>
                <Link className="label-link" href={declarationLink} target="_blank"><FileText size={14} /> Declaração de conteúdo</Link>
                {label?.status === "cart" && <button type="button" className="label-link" onClick={() => void cancel()}>Descartar etiqueta</button>}
              </div>
            </form>
          )
        )}
        {error && label?.status === "generated" && <p className="an-alert an-alert--error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
