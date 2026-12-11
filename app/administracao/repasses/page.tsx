"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { HandCoins } from "@/components/icons";
import { AdminPageHead, LoadState, friendlyError } from "@/components/admin-ui";
import { getSupabase } from "@/lib/supabase";

type Payout = {
  id: string; checkout_id: string; artisan_id: string; store_name: string; artisan_email: string | null;
  gross_amount: number; platform_fee: number; gateway_fee: number; net_amount: number;
  status: "pending" | "processing" | "paid" | "failed" | "cancelled";
  release_after: string; paid_at: string | null; reference: string | null; last_error: string | null;
  pix_key_type: string | null; pix_key: string | null; order_codes: string | null; created_at: string;
};

type ProviderError = {
  id: string; created_at: string; source: "payment" | "connection_test"; checkout_id: string | null;
  order_codes: string | null; store_name: string | null; payment_mode: string | null; mp_user_id: string | null;
  payment_method: string | null; http_status: number | null; code: string; action: string;
  mp_message: string | null; mp_cause: string | null; transaction_amount: number | null; application_fee: number | null;
};

const ERROR_CODE: Record<string, string> = {
  split_not_allowed: "Conta da loja não aceita comissão",
  split_fee_invalid: "Valor da comissão não aceito",
  connection_test_failed: "Teste da conta não concluído",
  pix_key_missing: "Conta sem chave Pix",
  card_token: "Dados do cartão expiraram",
  same_account: "Quem paga é quem recebe",
  payer_data: "Dados do comprador",
  amount: "Valor não aceito",
  receiver_access: "Autorização da conta expirou",
  provider_unavailable: "Mercado Pago fora do ar",
  unknown: "Outro motivo",
};
const ERROR_ACTION: Record<string, string> = {
  account_blocked: "vendas da loja passaram para a conta da Artenós",
  checkout_central: "só esta compra passou para a conta da Artenós",
  none: "",
};

const money = (value: number | string) => Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const STATUS: Record<Payout["status"], string> = {
  pending: "A pagar", processing: "Em processamento", paid: "Pago", failed: "Falhou", cancelled: "Cancelado",
};

// Repasses do modelo central (lojas sem Mercado Pago conectado): você paga por Pix e dá baixa aqui.
export default function AdminPayoutsPage() {
  const [filter, setFilter] = useState<"pending" | "paid" | "all">("pending");
  const [rows, setRows] = useState<Payout[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [references, setReferences] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const { data, error: loadError } = await getSupabase().rpc("admin_list_payouts", { p_status: filter });
    if (loadError) {
      setError(/PGRST202|Could not find the function/i.test(loadError.message)
        ? "O banco ainda não tem esta tela. Execute supabase/migrations/20261118_split_devolucoes.sql."
        : friendlyError(loadError, "Não foi possível carregar os repasses."));
    } else setRows((data ?? []) as Payout[]);
    setLoading(false);
  }, [filter]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function markPaid(row: Payout) {
    const reference = (references[row.id] ?? "").trim();
    if (!reference) return toast.error("Informe o ID da transação do Pix (comprovante).");
    if (!window.confirm(`Confirmar que pagou ${money(row.net_amount)} para ${row.store_name}?`)) return;
    setSaving(row.id);
    const { error: saveError } = await getSupabase().rpc("admin_mark_payout_paid", { p_id: row.id, p_reference: reference });
    setSaving(null);
    if (saveError) return toast.error(saveError.message);
    toast.success("Repasse marcado como pago. A loja já vê em Meus repasses.");
    void load();
  }

  const [errors, setErrors] = useState<ProviderError[] | null>(null);
  const [errorsNote, setErrorsNote] = useState("");

  useEffect(() => {
    let active = true;
    void getSupabase().rpc("admin_list_payment_errors", { p_limit: 30 }).then(({ data, error: listError }) => {
      if (!active) return;
      if (listError) {
        setErrorsNote(/PGRST202|Could not find the function/i.test(listError.message)
          ? "Para ver as recusas, execute supabase/migrations/20261211_recusas_mercado_pago.sql."
          : friendlyError(listError, "Não foi possível carregar as recusas."));
        setErrors([]);
      } else setErrors((data ?? []) as ProviderError[]);
    });
    return () => { active = false; };
  }, []);

  const due = rows.filter((row) => row.status !== "paid" && row.status !== "cancelled");
  const dueTotal = due.reduce((sum, row) => sum + Math.round(Number(row.net_amount) * 100), 0) / 100;

  return (
    <div className="adm-page">
      <AdminPageHead eyebrow="Financeiro" title="Repasses às lojas"
        description="Vendas de lojas sem Mercado Pago conectado caem na conta da Artenós. Pague o valor líquido por Pix na chave da loja e dê baixa com o ID da transação. Lojas conectadas recebem direto (aparecem como pagas)." />
      <div className="adm-filters" role="group" aria-label="Filtrar repasses">
        {(["pending", "paid", "all"] as const).map((value) => (
          <button key={value} type="button" className={`adm-btn ${filter === value ? "" : "adm-btn--ghost"}`}
            aria-pressed={filter === value} onClick={() => setFilter(value)}>
            {value === "pending" ? "A pagar" : value === "paid" ? "Pagos" : "Todos"}
          </button>
        ))}
      </div>
      <LoadState loading={loading} error={error} onRetry={() => void load()}>
        {filter === "pending" && (
          <p className="adm-head-text"><HandCoins size={16} /> {due.length} repasse(s) · total {money(dueTotal)}</p>
        )}
        <div className="adm-section">
          {rows.length === 0 && <div className="adm-card">Nenhum repasse aqui.</div>}
          {rows.map((row) => (
            <article className="adm-card" key={row.id}>
              <div className="adm-section-head">
                <h2>{row.store_name} · {money(row.net_amount)}</h2>
                <small>{STATUS[row.status]}{row.reference ? ` · ${row.reference.startsWith("split:") ? "recebido direto no Mercado Pago" : `ref. ${row.reference}`}` : ""}</small>
              </div>
              <p>
                Pedido(s) {row.order_codes ?? "—"} · venda {money(row.gross_amount)} − comissão {money(row.platform_fee)} − taxa
                Mercado Pago {money(row.gateway_fee)} = <b>{money(row.net_amount)}</b>
                <br />
                Liberado em {new Date(row.release_after).toLocaleDateString("pt-BR")}
                {row.paid_at && ` · pago em ${new Date(row.paid_at).toLocaleDateString("pt-BR")}`}
                <br />
                Chave Pix: {row.pix_key ? <b>{row.pix_key_type} {row.pix_key}</b> : <b>a loja ainda não cadastrou</b>}
                {row.artisan_email && ` · ${row.artisan_email}`}
              </p>
              {row.last_error && <p className="an-alert an-alert--error">{row.last_error}</p>}
              {["pending", "failed", "processing"].includes(row.status) && (
                <div className="adm-inline-form">
                  <input aria-label="ID da transação do Pix" placeholder="ID da transação do Pix (E...)"
                    value={references[row.id] ?? ""} maxLength={120}
                    onChange={(event) => setReferences((current) => ({ ...current, [row.id]: event.target.value }))} />
                  <button type="button" className="adm-btn" disabled={saving === row.id} onClick={() => void markPaid(row)}>
                    {saving === row.id ? "Salvando…" : "Marcar como pago"}
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      </LoadState>
      <details className="adm-card adm-provider-errors">
        <summary>
          <b>Recusas do Mercado Pago</b> · {errors === null ? "carregando…" : `${errors.length} recente(s)`}
        </summary>
        <p className="adm-head-text">
          Motivo original de cada cobrança recusada e de cada teste de conta ao conectar. Fica guardado aqui porque os
          logs da Vercel somem em pouco tempo.
        </p>
        {errorsNote && <p className="an-alert an-alert--info">{errorsNote}</p>}
        {errors && errors.length === 0 && !errorsNote && <p>Nenhuma recusa registrada.</p>}
        {errors?.map((item) => (
          <article key={item.id} className="adm-provider-error">
            <h3>
              {ERROR_CODE[item.code] ?? item.code} · {item.store_name ?? "loja não identificada"}
            </h3>
            <small>
              {new Date(item.created_at).toLocaleString("pt-BR")} ·{" "}
              {item.source === "connection_test" ? "teste ao conectar" : `compra ${item.order_codes ?? item.checkout_id?.slice(0, 8) ?? "—"}`}
              {item.payment_mode && ` · ${item.payment_mode === "split" ? `split (conta ${item.mp_user_id ?? "?"})` : "conta central"}`}
              {item.payment_method && ` · ${item.payment_method}`}
              {item.transaction_amount !== null && ` · ${money(item.transaction_amount)}`}
              {item.application_fee !== null && ` · comissão ${money(item.application_fee)}`}
              {ERROR_ACTION[item.action] && ` · ${ERROR_ACTION[item.action]}`}
            </small>
            <code>
              {item.http_status ? `HTTP ${item.http_status} · ` : ""}{item.mp_message ?? "sem mensagem"}
              {item.mp_cause ? ` · ${item.mp_cause}` : ""}
            </code>
          </article>
        ))}
      </details>
    </div>
  );
}
