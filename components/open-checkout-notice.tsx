"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, LoaderCircle } from "@/components/icons";
import { getSupabase } from "@/lib/supabase";
import { notifyCartChanged } from "@/components/marketplace-state";
import { brl, toCents } from "@/lib/cart-groups";

type OpenCheckout = {
  id: string;
  status: "pending" | "awaiting_payment";
  total_amount: number;
  pix_qr_code: string | null;
  payment_started_at: string | null;
  integration_version: number | null;
};

// Compra com pagamento já iniciado (ex.: Pix gerado e não pago) bloqueia abrir outra.
// Este aviso mostra essa compra e deixa continuar o pagamento ou cancelar dali mesmo.
// `refreshKey`: mude o valor para consultar de novo (ex.: depois de um erro ao abrir pagamento).
export function OpenCheckoutNotice({
  userId,
  refreshKey = 0,
  onCancelled,
}: {
  userId: string | null;
  refreshKey?: number;
  onCancelled?: () => void;
}) {
  const [open, setOpen] = useState<OpenCheckout | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!userId) return setOpen(null);
    const { data } = await getSupabase()
      .from("checkouts")
      .select("id, status, total_amount, pix_qr_code, payment_started_at, integration_version")
      .eq("client_id", userId)
      .in("status", ["pending", "awaiting_payment"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const row = data as OpenCheckout | null;
    // Compra aberta sem pagamento iniciado é liberada sozinha ao abrir outra: não precisa de aviso.
    setOpen(row && (row.payment_started_at || row.integration_version !== 2) ? row : null);
  }, [userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, refreshKey]);

  async function cancel() {
    if (!open || !window.confirm("Cancelar a compra em aberto? O Pix gerado deixa de valer e os produtos voltam ao estoque.")) return;
    setCancelling(true);
    setError("");
    try {
      const { data } = await getSupabase().auth.getSession();
      if (!data.session) throw new Error("Faça login novamente.");
      const response = await fetch("/api/checkout/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ checkoutId: open.id }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Não foi possível cancelar.");
      setOpen(null);
      notifyCartChanged();
      onCancelled?.();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "Não foi possível cancelar.");
      void load();
    } finally {
      setCancelling(false);
    }
  }

  if (!open) return null;

  return (
    <div className="an-alert an-alert--info open-checkout-notice" role="status">
      <AlertTriangle size={17} />
      <div>
        <strong>Você tem um pagamento em aberto de {brl(toCents(open.total_amount))}</strong>
        <span>
          {open.pix_qr_code ? "O Pix foi gerado e ainda não foi pago. " : "O pagamento foi iniciado e ainda não foi concluído. "}
          Conclua ou cancele essa compra para abrir outra.
        </span>
        {error && <span role="alert"> {error}</span>}
        <div className="open-checkout-actions">
          <Link className="an-btn an-btn--sm" href={`/pagamento/${open.id}`}>Continuar pagamento</Link>
          <button type="button" className="an-btn an-btn--sm an-btn--ghost" disabled={cancelling}
            aria-busy={cancelling} onClick={() => void cancel()}>
            {cancelling ? <LoaderCircle className="spin" size={15} /> : null}
            {cancelling ? "Cancelando…" : "Cancelar compra"}
          </button>
        </div>
      </div>
    </div>
  );
}
