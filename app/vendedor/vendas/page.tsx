"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BadgePercent,
  Box,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  FileText,
  HandCoins,
  Printer,
  MessageCircle,
  Search,
  Sparkles,
  Truck,
  X,
} from "@/components/icons";
import Link from "next/link";
import { toast } from "sonner";
import { useSellerProfile } from "@/components/seller-shell";
import { getSupabase } from "@/lib/supabase";
import { withOrderItemDetails, type OrderItemDetails } from "@/lib/order-items";
import { customOrderStage, nextProductionStep, STAGE_LABEL } from "@/lib/production-status";
import { callRefund, ReturnCard, useReturnRequests } from "@/components/returns";
import { isPickupOrder, pickupAwareLabel, trackingCodeError } from "@/lib/pickup";
import { OPEN_RETURN_STATUSES } from "@/lib/returns";
import { ShippingLabelDialog } from "@/components/shipping-label-dialog";
import "./seller-sales.css";

type OrderStatus =
  | "payment_confirmed"
  | "preparing"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "delivery_failed"
  | "cancelled"
  | "refunded";
type Filter = "all" | "active" | "shipping" | "delivered" | "cancelled";
type OrderItem = {
  id: string;
  product_id: string | null;
  product_name: string;
  image_url: string | null;
  quantity: number;
  unit_price: number;
  subtotal: number;
} & OrderItemDetails;
type HistoryItem = {
  id: string;
  status: OrderStatus;
  description: string | null;
  created_at: string;
};
type Order = {
  id: string;
  order_code: string;
  client_id: string;
  artisan_id: string;
  my_role: "client" | "artisan";
  status: OrderStatus;
  payment_status: string;
  product_name: string;
  subtotal: number;
  shipping_amount: number;
  total_amount: number;
  platform_fee_percent?: number;
  platform_fee_amount?: number;
  /** Parte da tarifa que é por item vendido (já incluída em platform_fee_amount). */
  item_fee_amount?: number;
  artisan_net_amount?: number;
  recipient_name: string | null;
  shipping_cep: string | null;
  shipping_address: string | null;
  shipping_number: string | null;
  shipping_complement: string | null;
  shipping_city: string | null;
  shipping_state: string | null;
  carrier: string | null;
  shipping_provider?: string | null;
  tracking_code: string | null;
  tracking_url: string | null;
  estimated_delivery_date: string | null;
  invoice_number: string | null;
  invoice_url: string | null;
  created_at: string;
  updated_at: string;
  shipped_at: string | null;
  delivered_at: string | null;
  client_name: string;
  artisan_name: string;
  items: OrderItem[];
  history: HistoryItem[];
};

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const date = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});
const dateTime = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const statusLabel: Record<OrderStatus, string> = {
  payment_confirmed: "Pagamento confirmado",
  preparing: "Em preparação",
  shipped: "A caminho",
  out_for_delivery: "Saiu para entrega",
  delivered: "Entregue",
  delivery_failed: "Problema na entrega",
  cancelled: "Cancelado",
  refunded: "Reembolsado",
};
// Resumo da etiqueta do Melhor Envio de cada venda (my_shipping_labels).
type SaleLabel = {
  order_id: string;
  status: "draft" | "cart" | "paid" | "generated";
  company_name: string | null;
  service_name: string | null;
  tracking_code: string | null;
  last_error: string | null;
};
// Etiqueta nova só antes do envio (ou para reenviar depois de problema na entrega).
const LABEL_STATUSES: OrderStatus[] = ["payment_confirmed", "preparing", "delivery_failed"];

// "Cancelado" não é mais um status escolhido à mão: pedido pago só cancela com reembolso
// (botão "Cancelar e reembolsar", migração 20261214_cancelar_reembolsar.sql).
const nextStatus: Partial<Record<OrderStatus, OrderStatus[]>> = {
  payment_confirmed: ["preparing"],
  preparing: ["shipped"],
  shipped: ["out_for_delivery", "delivered", "delivery_failed"],
  out_for_delivery: ["delivered", "delivery_failed"],
  delivery_failed: ["shipped", "out_for_delivery"],
};

// A loja pode cancelar e reembolsar antes do envio, quando a entrega deu problema, na retirada
// ainda não feita e nos pedidos marcados "Cancelado" do jeito antigo (sem reembolso).
const CANCELABLE: OrderStatus[] = ["payment_confirmed", "preparing", "delivery_failed", "cancelled"];
function canCancelAndRefund(order: Order) {
  return order.payment_status === "paid" &&
    (CANCELABLE.includes(order.status) || (order.status === "shipped" && isPickupOrder(order)));
}

function formatDate(value: string | null, withTime = false) {
  if (!value) return "Não informada";
  const parsed = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  return Number.isNaN(parsed.getTime())
    ? "Não informada"
    : (withTime ? dateTime : date).format(parsed);
}

function formatCep(value: string | null) {
  const digits = value?.replace(/\D/g, "") || "";
  return digits.length === 8
    ? `${digits.slice(0, 5)}-${digits.slice(5)}`
    : value || "";
}

export default function SellerSalesPage() {
  const profile = useSellerProfile();
  const returns = useReturnRequests("mine");
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selected, setSelected] = useState<Order | null>(null);
  const [newStatus, setNewStatus] = useState<OrderStatus | "">("");
  const [note, setNote] = useState("");
  const [trackingCode, setTrackingCode] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");
  const [carrier, setCarrier] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceUrl, setInvoiceUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [labels, setLabels] = useState<Map<string, SaleLabel>>(new Map());
  const [labelOrder, setLabelOrder] = useState<Order | null>(null);
  const [cancelOrder, setCancelOrder] = useState<Order | null>(null);
  const [cancelNote, setCancelNote] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const loadOrders = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const supabase = getSupabase();
      const [ordersResponse, financialResponse, labelsResponse] = await Promise.all([
        supabase.rpc("list_my_orders"),
        supabase.rpc("list_my_sales_financials"),
        // Sem a migração 20261211 a função não existe: as vendas aparecem sem etiqueta.
        supabase.rpc("my_shipping_labels"),
      ]);
      setLabels(new Map(((labelsResponse.data ?? []) as SaleLabel[]).map((label) => [label.order_id, label])));
      const { data, error: ordersError } = ordersResponse;
      if (ordersError) throw ordersError;
      const financialByOrder = new Map(
        ((financialResponse.data ?? []) as Array<{
          order_id: string;
          platform_fee_percent: number;
          platform_fee_amount: number;
          item_fee_amount?: number;
          artisan_net_amount: number;
        }>).map((financial) => [financial.order_id, financial]),
      );
      const mine = ((data || []) as Order[])
        .filter(
          (order) =>
            order.my_role === "artisan" && order.artisan_id === profile.id,
        )
        .map((order) => ({
          ...order,
          ...financialByOrder.get(order.id),
        }));
      setOrders(await withOrderItemDetails(supabase, mine));
      setError("");
    } catch {
      setError(
        "Não foi possível carregar suas vendas agora. Confira sua conexão e tente novamente.",
      );
    } finally {
      setLoading(false);
    }
  }, [profile]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadOrders(), 0);
    return () => window.clearTimeout(timer);
  }, [loadOrders]);

  const filteredOrders = useMemo(
    () =>
      orders.filter((order) => {
        const matchesStatus =
          filter === "all" ||
          (filter === "active" &&
            ["payment_confirmed", "preparing"].includes(order.status)) ||
          (filter === "shipping" &&
            ["shipped", "out_for_delivery", "delivery_failed"].includes(
              order.status,
            )) ||
          (filter === "delivered" && order.status === "delivered") ||
          (filter === "cancelled" &&
            ["cancelled", "refunded"].includes(order.status));
        const term = search.trim().toLocaleLowerCase("pt-BR");
        const matchesSearch =
          !term ||
          [order.order_code, order.product_name, order.client_name].some(
            (value) => value?.toLocaleLowerCase("pt-BR").includes(term),
          );
        return matchesStatus && matchesSearch;
      }),
    [filter, orders, search],
  );

  const toPrepare = orders.filter((order) =>
    ["payment_confirmed", "preparing"].includes(order.status),
  ).length;
  const shipping = orders.filter((order) =>
    ["shipped", "out_for_delivery", "delivery_failed"].includes(order.status),
  ).length;
  const delivered = orders.filter(
    (order) => order.status === "delivered",
  ).length;
  const total = orders
    .filter((order) => !["cancelled", "refunded"].includes(order.status))
    .reduce((sum, order) => sum + Number(order.total_amount || 0), 0);
  const platformFees = orders
    .filter((order) => !["cancelled", "refunded"].includes(order.status))
    .reduce(
      (sum, order) => sum + Number(order.platform_fee_amount || 0),
      0,
    );
  const netReceivable = orders
    .filter((order) => !["cancelled", "refunded"].includes(order.status))
    .reduce(
      (sum, order) =>
        sum +
        Number(
          order.artisan_net_amount ??
            Number(order.total_amount || 0) -
              Number(order.platform_fee_amount || 0),
        ),
      0,
    );

  function openUpdate(order: Order) {
    const options = nextStatus[order.status] || [];
    setSelected(order);
    setNewStatus(options[0] || "");
    setNote("");
    setTrackingCode(order.tracking_code || "");
    setTrackingUrl(order.tracking_url || "");
    setCarrier(order.carrier || "");
    setDeliveryDate(order.estimated_delivery_date || "");
    setInvoiceNumber(order.invoice_number || "");
    setInvoiceUrl(order.invoice_url || "");
  }

  async function updateOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !newStatus || submitting) return;
    // Envio: código de rastreio obrigatório (o banco também confere). Retirada: não precisa.
    const trackingProblem = trackingCodeError(newStatus, trackingCode, isPickupOrder(selected));
    if (trackingProblem) {
      toast.error(trackingProblem);
      return;
    }
    setSubmitting(true);
    try {
      const { error: updateError } = await getSupabase().rpc(
        "update_order_fulfillment",
        {
          p_order_id: selected.id,
          p_status: newStatus,
          p_note: note.trim() || null,
          p_tracking_code: trackingCode.trim() || null,
          p_tracking_url: trackingUrl.trim() || null,
          p_carrier: carrier.trim() || null,
          p_estimated_delivery_date: deliveryDate || null,
          p_invoice_number: invoiceNumber.trim() || null,
          p_invoice_url: invoiceUrl.trim() || null,
        },
      );
      if (updateError) throw updateError;
      setSelected(null);
      toast.success("Venda atualizada. O cliente já pode ver o novo status.");
      await loadOrders();
    } catch (caught) {
      toast.error(
        caught instanceof Error
          ? caught.message
          : "Não foi possível atualizar a venda.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelAndRefund(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cancelOrder || cancelling) return;
    setCancelling(true);
    try {
      const { data: returnId, error: cancelError } = await getSupabase().rpc("seller_cancel_order", {
        p_order_id: cancelOrder.id,
        p_note: cancelNote.trim(),
      });
      if (cancelError) {
        throw new Error(/PGRST202|Could not find the function/i.test(cancelError.message)
          ? "O banco ainda não tem o cancelamento com reembolso. Avise a Artenós (migração 20261214_cancelar_reembolsar.sql)."
          : cancelError.message);
      }
      const amount = await callRefund(String(returnId));
      toast.success(`Pedido cancelado. ${money.format(amount)} voltam para a cliente pelo mesmo meio de pagamento.`);
      setCancelOrder(null);
    } catch (caught) {
      // O cancelamento fica registrado; se o reembolso falhou, aparece em "Devoluções e cancelamentos"
      // com o botão "Tentar o reembolso de novo".
      toast.error(caught instanceof Error ? caught.message : "Não foi possível cancelar agora.");
    } finally {
      setCancelling(false);
      returns.reload();
      void loadOrders();
    }
  }

  const sellerReturns = returns.requests.filter((request) => request.my_role === "artisan");
  const openReturns = sellerReturns.filter((request) => OPEN_RETURN_STATUSES.includes(request.status));

  return (
    <div className="seller-sales">
      <header className="sales-heading">
        <div>
          <p className="seller-eyebrow">Gestão da loja</p>
          <h1>Vendas</h1>
          <p>
            Acompanhe os pedidos pagos e mantenha o cliente informado até a
            entrega.
          </p>
        </div>
      </header>
      {openReturns.length > 0 && (
        <section className="sales-returns" aria-labelledby="sales-returns-title">
          <h2 id="sales-returns-title">Devoluções e cancelamentos ({openReturns.length})</h2>
          <p>
            Responda em até 2 dias úteis. Cancelamento antes do envio: ao aceitar, o cliente é reembolsado na hora.
            Devolução: aceite, aguarde a peça e confirme o recebimento para reembolsar.
          </p>
          <div className="return-list">
            {openReturns.map((request) => (
              <ReturnCard key={request.id} request={request} showOrder
                onChanged={() => { returns.reload(); void loadOrders(); }} />
            ))}
          </div>
        </section>
      )}
      <section className="sales-summary" aria-label="Resumo das vendas">
        <article>
          <Clock3 size={21} />
          <div>
            <strong>{toPrepare}</strong>
            <span>para preparar</span>
          </div>
        </article>
        <article>
          <Truck size={21} />
          <div>
            <strong>{shipping}</strong>
            <span>em transporte</span>
          </div>
        </article>
        <article>
          <CheckCircle2 size={21} />
          <div>
            <strong>{delivered}</strong>
            <span>entregues</span>
          </div>
        </article>
        <article>
          <CircleDollarSign size={21} />
          <div>
            <strong>{money.format(total)}</strong>
            <span>em vendas válidas</span>
          </div>
        </article>
        <article>
          <BadgePercent size={21} />
          <div>
            <strong>{money.format(platformFees)}</strong>
            <span>tarifa da plataforma</span>
          </div>
        </article>
        <article>
          <HandCoins size={21} />
          <div>
            <strong>{money.format(netReceivable)}</strong>
            <span>líquido previsto</span>
          </div>
        </article>
      </section>

      <section className="sales-panel">
        <div className="sales-toolbar">
          <div className="sales-tabs">
            {(
              [
                ["all", "Todas"],
                ["active", "Para preparar"],
                ["shipping", "Em transporte"],
                ["delivered", "Entregues"],
                ["cancelled", "Canceladas"],
              ] as [Filter, string][]
            ).map(([value, label]) => (
              <button
                type="button"
                className={filter === value ? "active" : ""}
                onClick={() => setFilter(value)}
                key={value}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="sales-search">
            <Search size={17} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Pedido, produto ou cliente"
            />
          </label>
        </div>
        {error && (
          <div className="sales-error" role="alert">
            {error}
          </div>
        )}
        {loading ? (
          <div className="sales-empty">
            <Clock3 className="seller-spin" size={31} />
            <p>Carregando vendas...</p>
          </div>
        ) : (
          !error &&
          (filteredOrders.length ? (
            <div className="sales-list">
              {filteredOrders.map((order) => (
                <SaleCard
                  key={order.id}
                  onReload={() => void loadOrders()}
                  order={order}
                  expanded={expanded === order.id}
                  onToggle={() =>
                    setExpanded(expanded === order.id ? null : order.id)
                  }
                  onUpdate={() => openUpdate(order)}
                  onCancel={() => {
                    setCancelOrder(order);
                    setCancelNote("");
                  }}
                  label={labels.get(order.id) ?? null}
                  onLabel={() => setLabelOrder(order)}
                />
              ))}
            </div>
          ) : (
            <div className="sales-empty">
              <Box size={35} />
              <h2>Nenhuma venda nesta seleção</h2>
              <p>
                {search
                  ? "Tente pesquisar outro pedido, produto ou cliente."
                  : "Os pedidos pagos dos clientes aparecerão aqui automaticamente."}
              </p>
            </div>
          ))
        )}
      </section>

      {labelOrder && (
        <ShippingLabelDialog
          orderId={labelOrder.id}
          onClose={() => setLabelOrder(null)}
          onChanged={() => void loadOrders()}
          onShipOutside={() => {
            const order = orders.find((item) => item.id === labelOrder.id) ?? labelOrder;
            setLabelOrder(null);
            if (nextStatus[order.status]?.length) openUpdate(order);
          }}
        />
      )}

      {cancelOrder && (
        <div className="sales-modal-backdrop" onMouseDown={() => !cancelling && setCancelOrder(null)}>
          <form className="sales-modal" onSubmit={cancelAndRefund} onMouseDown={(event) => event.stopPropagation()}>
            <button type="button" className="sales-modal-close" onClick={() => setCancelOrder(null)}
              aria-label="Fechar" disabled={cancelling}>
              <X size={19} />
            </button>
            <p className="seller-eyebrow">
              {cancelOrder.status === "cancelled" ? "Reembolsar pedido" : "Cancelar pedido"} {cancelOrder.order_code}
            </p>
            <h2>{cancelOrder.product_name}</h2>
            <div className="sales-cancel-info">
              <p>
                <b>{money.format(Number(cancelOrder.total_amount || 0))}</b> (peças + frete) voltam para{" "}
                {cancelOrder.client_name} pelo Mercado Pago, pelo mesmo meio que ela pagou: no <b>Pix</b>, na hora; no{" "}
                <b>cartão</b>, como estorno na fatura (o prazo depende do banco).
              </p>
              <p>
                A venda sai do seu repasse e as peças de pronta entrega voltam ao estoque. Não dá para desfazer.
              </p>
            </div>
            <label>
              Mensagem para a cliente
              <textarea
                value={cancelNote}
                onChange={(event) => setCancelNote(event.target.value)}
                maxLength={1000}
                minLength={cancelOrder.status === "cancelled" ? undefined : 10}
                required={cancelOrder.status !== "cancelled"}
                placeholder="Ex.: Não vou conseguir produzir a peça no prazo. Desculpe o transtorno."
              />
            </label>
            <button className="sales-submit sales-submit--danger" type="submit" disabled={cancelling} aria-busy={cancelling}>
              {cancelling ? "Cancelando e reembolsando…" : `Cancelar e reembolsar ${money.format(Number(cancelOrder.total_amount || 0))}`}
            </button>
          </form>
        </div>
      )}

      {selected && (
        <div
          className="sales-modal-backdrop"
          onMouseDown={() => setSelected(null)}
        >
          <form
            className="sales-modal"
            onSubmit={updateOrder}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="sales-modal-close"
              onClick={() => setSelected(null)}
              aria-label="Fechar"
            >
              <X size={19} />
            </button>
            <p className="seller-eyebrow">
              Atualizar pedido {selected.order_code}
            </p>
            <h2>{selected.product_name}</h2>
            <label>
              Novo status
              <select
                value={newStatus}
                onChange={(event) =>
                  setNewStatus(event.target.value as OrderStatus)
                }
                required
              >
                {(nextStatus[selected.status] || [])
                  .filter((status) => !(isPickupOrder(selected) && status === "out_for_delivery"))
                  .map((status) => (
                  <option value={status} key={status}>
                    {pickupAwareLabel(status, isPickupOrder(selected), statusLabel[status])}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Atualização para o cliente
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={1000}
                required={newStatus === "delivery_failed"}
                placeholder="Explique o andamento do pedido."
              />
            </label>
            {isPickupOrder(selected) ? (
              <p className="sales-pickup-note">
                <b>Retirada na loja.</b> Marque &quot;Pronto para retirada&quot; quando a peça estiver separada: o cliente
                é avisado e vê o seu endereço de retirada. Depois que ele buscar, marque &quot;Retirado&quot;. Não precisa de
                código de rastreio.
              </p>
            ) : (
              <>
                <div className="sales-form-row">
                  <label>
                    Transportadora
                    <input
                      value={carrier}
                      onChange={(event) => setCarrier(event.target.value)}
                      maxLength={100}
                    />
                  </label>
                  <label>
                    Código de rastreamento
                    {["shipped", "out_for_delivery"].includes(newStatus) && <em className="sales-required"> obrigatório</em>}
                    <input
                      value={trackingCode}
                      onChange={(event) => setTrackingCode(event.target.value)}
                      maxLength={120}
                      required={["shipped", "out_for_delivery"].includes(newStatus)}
                      minLength={["shipped", "out_for_delivery"].includes(newStatus) ? 4 : undefined}
                      placeholder="Ex.: BR123456789BR"
                    />
                  </label>
                </div>
                <label>
                  Link de rastreamento
                  <input
                    type="url"
                    value={trackingUrl}
                    onChange={(event) => setTrackingUrl(event.target.value)}
                    placeholder="https://..."
                  />
                </label>
              </>
            )}
            <div className="sales-form-row">
              <label>
                Previsão de entrega
                <input
                  type="date"
                  value={deliveryDate}
                  onChange={(event) => setDeliveryDate(event.target.value)}
                />
              </label>
              <label>
                Número da nota fiscal
                <input
                  value={invoiceNumber}
                  onChange={(event) => setInvoiceNumber(event.target.value)}
                  maxLength={100}
                />
              </label>
            </div>
            <label>
              Link da nota fiscal
              <input
                type="url"
                value={invoiceUrl}
                onChange={(event) => setInvoiceUrl(event.target.value)}
                placeholder="https://..."
              />
            </label>
            <button
              className="sales-submit"
              type="submit"
              disabled={submitting}
            >
              {submitting ? "Atualizando..." : "Salvar atualização"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

function SaleCard({
  order,
  expanded,
  onToggle,
  onUpdate,
  onCancel,
  onReload,
  label,
  onLabel,
}: {
  order: Order;
  expanded: boolean;
  onToggle: () => void;
  onUpdate: () => void;
  onCancel: () => void;
  onReload: () => void;
  label: SaleLabel | null;
  onLabel: () => void;
}) {
  const firstItem = order.items[0];
  const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const canUpdate = Boolean(nextStatus[order.status]?.length);
  const generated = label?.status === "generated";
  const canLabel = !isPickupOrder(order) && order.payment_status === "paid" &&
    (LABEL_STATUSES.includes(order.status) || generated);
  return (
    <article className="sale-card">
      <div className="sale-card-top">
        <div>
          <span>Pedido {order.order_code}</span>
          <time dateTime={order.created_at}>
            Realizado em {formatDate(order.created_at)}
          </time>
        </div>
        <strong className={`is-${order.status}`}>
          {pickupAwareLabel(order.status, isPickupOrder(order), statusLabel[order.status])}
        </strong>
      </div>
      <div className="sale-card-main">
        <div className="sale-image">
          {firstItem?.image_url ? (
            <img src={firstItem.image_url} alt={firstItem.product_name} />
          ) : (
            <Sparkles size={25} />
          )}
        </div>
        <div className="sale-copy">
          <small>Cliente: {order.client_name}</small>
          <h2>{order.product_name}</h2>
          <p>
            {itemCount} {itemCount === 1 ? "item" : "itens"} ·{" "}
            {money.format(Number(order.total_amount || 0))}
          </p>
          {order.estimated_delivery_date && (
            <span>
              <Truck size={14} /> Previsão:{" "}
              {formatDate(order.estimated_delivery_date)}
            </span>
          )}
          {label && (
            <span className={`sale-label-badge${generated ? "" : " is-pending"}`}>
              <Printer size={12} />{" "}
              {generated
                ? `Etiqueta pronta${label.tracking_code ? ` · ${label.tracking_code}` : ""}`
                : label.status === "paid"
                  ? "Etiqueta paga, falta gerar"
                  : "Etiqueta não terminada"}
            </span>
          )}
        </div>
        <div className="sale-actions">
          {canLabel && (
            <button type="button" onClick={onLabel}>
              <Printer size={14} /> {generated ? "Etiqueta" : "Gerar etiqueta"}
            </button>
          )}
          {canUpdate && (
            <button type="button" className="sale-update" onClick={onUpdate}>
              Atualizar pedido
            </button>
          )}
          {canCancelAndRefund(order) && (
            <button type="button" className="sale-cancel" onClick={onCancel}>
              {order.status === "cancelled" ? "Reembolsar cliente" : "Cancelar e reembolsar"}
            </button>
          )}
          <button type="button" onClick={onToggle} aria-expanded={expanded}>
            Ver detalhes <ChevronDown size={15} />
          </button>
        </div>
      </div>
      {expanded && (
        <div className="sale-details">
          <div className="sale-detail-grid">
            <section>
              <h3>Andamento</h3>
              <ol>
                {order.history.map((event) => (
                  <li
                    key={event.id}
                    className={event.status === order.status ? "current" : ""}
                  >
                    <span />
                    <div>
                      <strong>{pickupAwareLabel(event.status, isPickupOrder(order), statusLabel[event.status])}</strong>
                      {event.description && <p>{event.description}</p>}
                      <time dateTime={event.created_at}>
                        {formatDate(event.created_at, true)}
                      </time>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
            <section className="sale-info">
              <h3>Entrega e documentos</h3>
              <dl>
                <div>
                  <dt>Destinatário</dt>
                  <dd>{order.recipient_name || order.client_name}</dd>
                </div>
                <div>
                  <dt>Endereço</dt>
                  <dd>
                    {order.shipping_address
                      ? `${order.shipping_address}, ${order.shipping_number}${order.shipping_complement ? ` · ${order.shipping_complement}` : ""} · ${order.shipping_city}/${order.shipping_state} · CEP ${formatCep(order.shipping_cep)}`
                      : "Não informado no pedido antigo"}
                  </dd>
                </div>
                <div>
                  <dt>Frete</dt>
                  <dd>{money.format(Number(order.shipping_amount || 0))}</dd>
                </div>
                {order.platform_fee_percent !== undefined && (
                  <>
                    <div>
                      <dt>Tarifa Artenós</dt>
                      <dd>
                        {money.format(Number(order.platform_fee_amount || 0))}{" "}
                        ({Number(order.platform_fee_percent).toLocaleString(
                          "pt-BR",
                        )}
                        %
                        {Number(order.item_fee_amount || 0) > 0
                          ? ` + ${money.format(Number(order.item_fee_amount))} por item`
                          : ""}
                        )
                      </dd>
                    </div>
                    <div>
                      <dt>Líquido previsto</dt>
                      <dd>
                        {money.format(Number(order.artisan_net_amount || 0))}
                      </dd>
                    </div>
                  </>
                )}
                <div>
                  <dt>Rastreamento</dt>
                  <dd>
                    {order.tracking_code || "Ainda não informado"}
                    {order.tracking_url && (
                      <a
                        href={order.tracking_url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Acompanhar entrega
                      </a>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Nota fiscal</dt>
                  <dd>
                    {order.invoice_number || "Ainda não emitida"}
                    {order.invoice_url && (
                      <a
                        href={order.invoice_url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <FileText size={13} /> Abrir nota
                      </a>
                    )}
                  </dd>
                </div>
              </dl>
              <Link href="/vendedor/mensagens">
                <MessageCircle size={15} /> Abrir mensagens
              </Link>
            </section>
          </div>
          <section className="sale-items">
            <h3>Itens do pedido</h3>
            {order.items.map((item) => (
              <div key={item.id}>
                <span>
                  {item.quantity}× {item.product_name}
                  {item.made_to_order && (
                    <ProductionControl itemId={item.id} production={item.production_status} orderStatus={order.status} onChanged={onReload} />
                  )}
                  {item.product_summary && <small className="order-item-summary">{item.product_summary}</small>}
                  {item.customer_notes && <small className="order-item-notes">Observações para a loja: {item.customer_notes}</small>}
                </span>
                <strong>{money.format(Number(item.subtotal))}</strong>
              </div>
            ))}
            <div className="sale-total">
              <span>Total</span>
              <strong>{money.format(Number(order.total_amount || 0))}</strong>
            </div>
          </section>
        </div>
      )}
    </article>
  );
}

/** Status de produção de um item sob encomenda; a loja avança uma etapa por vez. */
function ProductionControl({ itemId, production, orderStatus, onChanged }: {
  itemId: string;
  production: string | null | undefined;
  orderStatus: string;
  onChanged: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const stage = customOrderStage(production, orderStatus);
  const next = ["shipped", "delivered", "cancelled"].includes(stage) ? null : nextProductionStep(production);
  async function advance() {
    if (!next) return;
    setSaving(true);
    const { error: updateError } = await getSupabase().rpc("update_order_item_production", { p_item_id: itemId, p_status: next });
    setSaving(false);
    if (updateError) return toast.error("Não foi possível atualizar a produção. Tente novamente.");
    toast.success(`Status atualizado: ${STAGE_LABEL[next]}. Quem comprou foi avisado.`);
    onChanged();
  }
  return (
    <small className="order-item-tag sale-production">
      Sob encomenda · {STAGE_LABEL[stage]}
      {next && (
        <button type="button" onClick={() => void advance()} disabled={saving} aria-busy={saving}>
          {saving ? "Salvando…" : `Marcar como “${STAGE_LABEL[next]}”`}
        </button>
      )}
    </small>
  );
}
