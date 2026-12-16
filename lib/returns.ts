// Devoluções e cancelamentos (supabase/migrations/20261118_split_devolucoes.sql).

export type ReturnReason = "arrependimento" | "defeito" | "diferente_do_anunciado" | "avariado" | "outro";
export type ReturnStatus =
  | "requested" | "approved" | "rejected" | "in_transit" | "received"
  | "refunded" | "cancelled" | "escalated" | "closed";

export type ReturnRequest = {
  id: string;
  order_id: string;
  order_code: string | null;
  client_id: string;
  artisan_id: string;
  client_name: string | null;
  store_name: string | null;
  kind: "cancel_before_shipping" | "return";
  reason: ReturnReason;
  details: string | null;
  status: ReturnStatus;
  seller_note: string | null;
  admin_note: string | null;
  return_carrier: string | null;
  return_tracking_code: string | null;
  refund_amount: number | null;
  refund_error: string | null;
  order_total: number;
  order_status: string;
  my_role: "client" | "artisan" | "admin";
  created_at: string;
  updated_at: string;
  refunded_at: string | null;
};

export const RETURN_REASON_LABEL: Record<ReturnReason, string> = {
  arrependimento: "Desisti da compra",
  defeito: "Peça com defeito",
  diferente_do_anunciado: "Diferente do anúncio",
  avariado: "Chegou danificada",
  outro: "Outro motivo",
};

export const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
  requested: "Aguardando a loja",
  approved: "Aceito pela loja",
  rejected: "Recusado pela loja",
  in_transit: "Peça a caminho da loja",
  received: "Peça recebida pela loja",
  refunded: "Reembolsado",
  cancelled: "Desistência do cliente",
  escalated: "Em análise pela Artenós",
  closed: "Encerrado pela Artenós",
};

export const OPEN_RETURN_STATUSES: ReturnStatus[] = ["requested", "approved", "in_transit", "received", "escalated"];

const DAY = 24 * 3600 * 1000;

// O que o cliente pode pedir neste pedido (a regra final é do banco).
export function returnEligibility(
  order: { status: string; delivered_at?: string | null; updated_at?: string | null },
  now = Date.now(),
): { allowed: false } | { allowed: true; kind: "cancel_before_shipping" | "return"; withinRegret: boolean } {
  if (order.status === "payment_confirmed" || order.status === "preparing") {
    return { allowed: true, kind: "cancel_before_shipping", withinRegret: true };
  }
  if (order.status !== "delivered") return { allowed: false };
  const delivered = Date.parse(order.delivered_at ?? order.updated_at ?? "");
  if (!Number.isFinite(delivered)) return { allowed: true, kind: "return", withinRegret: true };
  const age = now - delivered;
  if (age > 90 * DAY) return { allowed: false };
  return { allowed: true, kind: "return", withinRegret: age <= 7 * DAY };
}

// Texto gravado em "details" quando a própria loja cancela a venda (seller_cancel_order,
// migração 20261214). A cliente não tem o que "desistir" nesse caso.
export const SELLER_CANCEL_DETAILS = "Pedido cancelado pela loja.";

// O reembolso deste pedido já foi feito direto no painel do Mercado Pago?
// - pagamento "refunded" (ou estorno "charged_back"): todo o dinheiro já voltou;
// - reembolso parcial: o que o Mercado Pago devolveu e o Artenós ainda não registrou cobre este pedido.
// Sem isso, o botão pediria um segundo reembolso, o Mercado Pago recusaria e o pedido ficaria parado.
export function refundAlreadyInMp(input: {
  paymentStatus: string;
  refundedInMp: number | null | undefined; // transaction_amount_refunded do pagamento
  recordedRefunds: number; // reembolsos desta compra já registrados no Artenós
  amount: number; // valor deste pedido
}): boolean {
  if (input.paymentStatus === "refunded" || input.paymentStatus === "charged_back") return true;
  const cents = (value: number) => Math.round(value * 100);
  const unrecorded = cents(Number(input.refundedInMp ?? 0)) - cents(input.recordedRefunds);
  return cents(input.amount) > 0 && unrecorded >= cents(input.amount);
}
