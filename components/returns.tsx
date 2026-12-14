"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { getSupabase } from "@/lib/supabase";
import {
  RETURN_REASON_LABEL,
  RETURN_STATUS_LABEL,
  returnEligibility,
  SELLER_CANCEL_DETAILS,
  type ReturnReason,
  type ReturnRequest,
} from "@/lib/returns";
import "./returns.css";

const money = (value: number | string | null) =>
  Number(value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function messageOf(error: unknown, fallback: string) {
  const text = error instanceof Error ? error.message
    : typeof error === "object" && error && "message" in error ? String((error as { message: unknown }).message) : "";
  if (/PGRST202|Could not find the function/i.test(text)) return "Devoluções ainda não foram ativadas no banco (migração 20261118).";
  return text || fallback;
}

// Lista de devoluções de quem está logado: cliente, loja ou ("admin") toda a plataforma.
export function useReturnRequests(scope: "mine" | "admin" = "mine", enabled = true) {
  const [requests, setRequests] = useState<ReturnRequest[]>([]);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(enabled);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void Promise.resolve(getSupabase().rpc("list_return_requests", { p_scope: scope })).then(({ data, error }) => {
      if (!active) return;
      if (error) setAvailable(!/PGRST202|Could not find the function/i.test(error.message));
      else setRequests((data ?? []) as ReturnRequest[]);
      setLoading(false);
    });
    return () => { active = false; };
  }, [scope, enabled, tick]);

  return { requests, available, loading, reload };
}

export async function callRefund(returnId: string) {
  const { data } = await getSupabase().auth.getSession();
  if (!data.session) throw new Error("Faça login novamente.");
  const response = await fetch("/api/returns/refund", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify({ returnId }),
  });
  const result = (await response.json().catch(() => ({}))) as { error?: string; amount?: number };
  if (!response.ok) throw new Error(result.error ?? "Não foi possível reembolsar.");
  return result.amount ?? 0;
}

export function ReturnStatusBadge({ status }: { status: ReturnRequest["status"] }) {
  const tone = status === "refunded" ? "ok" : ["rejected", "closed", "cancelled"].includes(status) ? "muted" : "warn";
  return <span className={`return-badge return-badge--${tone}`}>{RETURN_STATUS_LABEL[status]}</span>;
}

// Formulário do cliente: desistência antes do envio ou devolução após a entrega.
export function RequestReturnForm({ order, onDone }: {
  order: { id: string; status: string; delivered_at?: string | null; updated_at?: string | null };
  onDone: () => void;
}) {
  const eligibility = returnEligibility(order);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReturnReason>("arrependimento");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  if (!eligibility.allowed) return null;
  const kind = eligibility.kind;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const { error } = await getSupabase().rpc("request_order_return", {
      p_order_id: order.id, p_reason: reason, p_details: details.trim() || null,
    });
    setBusy(false);
    if (error) return toast.error(messageOf(error, "Não foi possível enviar o pedido."));
    toast.success(kind === "cancel_before_shipping"
      ? "Pedido de cancelamento enviado à loja."
      : "Pedido de devolução enviado à loja.");
    setOpen(false);
    onDone();
  }

  if (!open) {
    return (
      <button type="button" className="an-btn an-btn--ghost an-btn--sm return-open" onClick={() => setOpen(true)}>
        {eligibility.kind === "cancel_before_shipping" ? "Cancelar pedido" : "Solicitar devolução"}
      </button>
    );
  }

  const reasons: ReturnReason[] = eligibility.kind === "cancel_before_shipping"
    ? ["arrependimento", "outro"]
    : eligibility.withinRegret
      ? ["arrependimento", "defeito", "diferente_do_anunciado", "avariado", "outro"]
      : ["defeito", "diferente_do_anunciado", "avariado", "outro"];

  return (
    <form className="return-form" onSubmit={submit}>
      <p className="return-form-intro">
        {eligibility.kind === "cancel_before_shipping"
          ? "A loja ainda não enviou o pedido. Se ela aceitar, o valor total (peças + frete) volta pelo Mercado Pago."
          : "Depois que a loja aceitar, você envia a peça de volta e informa o código de rastreio. Quando a loja receber, o valor total volta pelo Mercado Pago."}
      </p>
      <label className="an-field">
        <span>Motivo</span>
        <select value={reason} onChange={(event) => setReason(event.target.value as ReturnReason)}>
          {reasons.map((value) => <option key={value} value={value}>{RETURN_REASON_LABEL[value]}</option>)}
        </select>
      </label>
      <label className="an-field">
        <span>Conte o que aconteceu {reason === "outro" ? "" : "(opcional)"}</span>
        <textarea rows={3} maxLength={1000} value={details} onChange={(event) => setDetails(event.target.value)}
          required={reason === "outro"} minLength={reason === "outro" ? 10 : undefined} />
      </label>
      {eligibility.kind === "return" && (
        <p className="return-hint">Tem fotos? Envie pela conversa do pedido para a loja avaliar.</p>
      )}
      <div className="return-actions">
        <button type="submit" className="an-btn an-btn--sm" disabled={busy} aria-busy={busy}>
          {busy ? "Enviando…" : "Enviar pedido"}
        </button>
        <button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={() => setOpen(false)}>Voltar</button>
      </div>
    </form>
  );
}

// Um caso de devolução, com as ações de quem está vendo (cliente, loja ou admin).
export function ReturnCard({ request, onChanged, showOrder = false }: {
  request: ReturnRequest; onChanged: () => void; showOrder?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [carrier, setCarrier] = useState(request.return_carrier ?? "Correios");
  const [code, setCode] = useState(request.return_tracking_code ?? "");
  const role = request.my_role;
  const s = request.status;

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      setNote("");
      onChanged();
    } catch (error) {
      toast.error(messageOf(error, "Não foi possível concluir."));
      onChanged();
    } finally {
      setBusy(false);
    }
  }
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { error } = await getSupabase().rpc(fn, args);
    if (error) throw error;
  };

  const respond = (accept: boolean) => run(async () => {
    await rpc("respond_return_request", { p_id: request.id, p_accept: accept, p_note: note.trim() || null });
    // Cancelamento antes do envio: aceitar já reembolsa.
    if (accept && request.kind === "cancel_before_shipping") await callRefund(request.id);
  }, accept ? (request.kind === "cancel_before_shipping" ? "Cancelamento aceito e reembolso feito." : "Devolução aceita.") : "Recusa enviada ao cliente.");

  return (
    <article className="return-card">
      <header>
        <strong>
          {request.kind === "cancel_before_shipping" ? "Cancelamento" : "Devolução"}
          {showOrder && ` · pedido ${request.order_code ?? ""}`}
        </strong>
        <ReturnStatusBadge status={s} />
      </header>
      <p className="return-meta">
        {role !== "client" && <>Cliente: {request.client_name} · </>}
        {role !== "artisan" && <>Loja: {request.store_name} · </>}
        Motivo: {RETURN_REASON_LABEL[request.reason]} · Valor do pedido: {money(request.order_total)}
      </p>
      {request.details && <p className="return-text">“{request.details}”</p>}
      {request.seller_note && <p className="return-text"><b>Loja:</b> {request.seller_note}</p>}
      {request.admin_note && <p className="return-text"><b>Artenós:</b> {request.admin_note}</p>}
      {request.return_tracking_code && (
        <p className="return-text"><b>Envio de volta:</b> {request.return_carrier ?? ""} {request.return_tracking_code}</p>
      )}
      {s === "refunded" && <p className="return-text"><b>Reembolsado:</b> {money(request.refund_amount)}</p>}
      {request.refund_error && s !== "refunded" && (
        <p className="an-alert an-alert--error">Reembolso pendente: {request.refund_error}</p>
      )}

      {/* ---------- Loja ---------- */}
      {role === "artisan" && s === "requested" && (
        <div className="return-respond">
          <label className="an-field">
            <span>Mensagem ao cliente (obrigatória para recusar)</span>
            <textarea rows={2} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)}
              placeholder={request.kind === "return" ? "Ex.: Pode enviar pelos Correios para o endereço da loja." : "Ex.: O pedido já foi postado, código BR..."} />
          </label>
          <div className="return-actions">
            <button type="button" className="an-btn an-btn--sm" disabled={busy} onClick={() => void respond(true)}>
              {request.kind === "cancel_before_shipping" ? "Aceitar e reembolsar" : "Aceitar devolução"}
            </button>
            <button type="button" className="an-btn an-btn--ghost an-btn--sm" disabled={busy} onClick={() => void respond(false)}>Recusar</button>
          </div>
        </div>
      )}
      {role === "artisan" && request.kind === "cancel_before_shipping" && s === "approved" && (
        <div className="return-actions">
          <button type="button" className="an-btn an-btn--sm" disabled={busy}
            onClick={() => void run(() => callRefund(request.id), "Reembolso feito.")}>Tentar o reembolso de novo</button>
        </div>
      )}
      {role === "artisan" && request.kind === "return" && ["approved", "in_transit", "received"].includes(s) && (
        <div className="return-actions">
          <p className="return-hint">
            {s === "approved" ? "Aguardando o cliente enviar a peça." : "Confira a peça ao receber."} Ao confirmar o
            recebimento, o valor total do pedido volta ao cliente pelo Mercado Pago.
          </p>
          <button type="button" className="an-btn an-btn--sm" disabled={busy}
            onClick={() => window.confirm("Confirmar que recebeu a peça e reembolsar o cliente?") &&
              void run(() => callRefund(request.id), "Recebimento confirmado e reembolso feito.")}>
            Recebi a peça · reembolsar
          </button>
        </div>
      )}

      {/* ---------- Cliente ---------- */}
      {role === "client" && request.kind === "return" && ["approved", "in_transit"].includes(s) && (
        <form className="return-respond" onSubmit={(event) => {
          event.preventDefault();
          void run(() => rpc("set_return_tracking", { p_id: request.id, p_carrier: carrier, p_code: code }), "Código de rastreio enviado à loja.");
        }}>
          <p className="return-hint">Envie a peça para a loja (o endereço vem na conversa do pedido) e informe o rastreio:</p>
          <div className="return-inline">
            <label className="an-field"><span>Transportadora</span>
              <input value={carrier} maxLength={80} onChange={(event) => setCarrier(event.target.value)} /></label>
            <label className="an-field"><span>Código de rastreio</span>
              <input value={code} required minLength={4} maxLength={60} onChange={(event) => setCode(event.target.value)} /></label>
          </div>
          <button type="submit" className="an-btn an-btn--sm" disabled={busy}>{s === "in_transit" ? "Atualizar rastreio" : "Informar envio"}</button>
        </form>
      )}
      {role === "client" && ["requested", "approved"].includes(s) && request.details !== SELLER_CANCEL_DETAILS && (
        <div className="return-actions">
          <button type="button" className="an-btn an-btn--ghost an-btn--sm" disabled={busy}
            onClick={() => window.confirm("Desistir deste pedido de devolução?") &&
              void run(() => rpc("client_update_return", { p_id: request.id, p_action: "cancel" }), "Pedido de devolução cancelado.")}>
            Desistir da devolução
          </button>
        </div>
      )}
      {role === "client" && s === "rejected" && (
        <div className="return-respond">
          <label className="an-field"><span>Não concorda? Peça ajuda à Artenós</span>
            <textarea rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)}
              placeholder="Explique por que a recusa não está certa." /></label>
          <button type="button" className="an-btn an-btn--sm" disabled={busy}
            onClick={() => void run(() => rpc("client_update_return", { p_id: request.id, p_action: "escalate", p_note: note.trim() || null }), "A Artenós vai analisar o caso.")}>
            Pedir ajuda à Artenós
          </button>
        </div>
      )}

      {/* ---------- Administração ---------- */}
      {role === "admin" && !["refunded", "closed", "cancelled"].includes(s) && (
        <div className="return-respond">
          <label className="an-field"><span>Decisão (aparece para cliente e loja)</span>
            <textarea rows={2} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
          <div className="return-actions">
            <button type="button" className="an-btn an-btn--sm" disabled={busy}
              onClick={() => window.confirm(`Reembolsar ${money(request.order_total)} ao cliente pelo Mercado Pago?`) &&
                void run(() => callRefund(request.id), "Reembolso feito.")}>Reembolsar o cliente</button>
            <button type="button" className="an-btn an-btn--ghost an-btn--sm" disabled={busy}
              onClick={() => void run(() => rpc("admin_close_return", { p_id: request.id, p_note: note }), "Caso encerrado sem reembolso.")}>
              Encerrar sem reembolso
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
