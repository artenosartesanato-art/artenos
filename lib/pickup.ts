// Retirada na loja (supabase/migrations/20261119_retirada_rastreio.sql).
// Na retirada, o status "shipped" significa "pronto para retirada" e "delivered", "retirado".

export const PICKUP_PROVIDER = "retirada";
export const PICKUP_COMPANY = "Retirada na loja";

export function isPickupOption(option: { provider?: string | null; companyName?: string | null }) {
  return option.provider === PICKUP_PROVIDER || option.companyName === PICKUP_COMPANY;
}

// Pedidos: usa shipping_provider quando vem na consulta; senão, a transportadora gravada na compra.
export function isPickupOrder(order: { shipping_provider?: string | null; carrier?: string | null }) {
  return order.shipping_provider === PICKUP_PROVIDER || (order.carrier ?? "").startsWith(PICKUP_COMPANY);
}

const PICKUP_STATUS_LABEL: Record<string, string> = {
  shipped: "Pronto para retirada",
  out_for_delivery: "Pronto para retirada",
  delivered: "Retirado",
  delivery_failed: "Retirada não feita",
};

export function pickupAwareLabel(status: string, pickup: boolean, fallback: string) {
  return pickup ? PICKUP_STATUS_LABEL[status] ?? fallback : fallback;
}

// Código de rastreio mínimo para envios (o banco exige 4+ caracteres).
export function trackingCodeError(status: string, code: string, pickup: boolean) {
  if (pickup || !["shipped", "out_for_delivery"].includes(status)) return "";
  return code.trim().length >= 4 ? "" : "Informe o código de rastreio para marcar o pedido como enviado.";
}

export function pickupReadyText(productionDays: number) {
  const days = Math.max(0, Math.trunc(Number(productionDays) || 0));
  if (days === 0) return "Sem frete · combine a retirada com a loja após o pagamento";
  return `Sem frete · pronto para retirar em até ${days} ${days === 1 ? "dia útil" : "dias úteis"}`;
}
