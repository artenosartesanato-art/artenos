"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle, ArrowRight, Clock3, LoaderCircle, LockKeyhole, MapPin, Minus, PackageOpen, Plus, Sparkles, Store, Trash2, Truck,
} from "@/components/icons";
import { useMarketplace } from "@/components/marketplace-state";
import { OptimizedImage } from "@/components/optimized-image";
import { accessHref } from "@/lib/navigation";
import { guestCartTotals, guestLineKey } from "@/lib/guest-cart";
import { availabilityFor, maxQuantityFor } from "@/lib/availability";
import { requestGuestShippingEstimate } from "@/lib/shipping-quote";
import { isPickupOption, pickupReadyText } from "@/lib/pickup";
import type { ShippingGroup } from "@/lib/cart-groups";

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const formatCep = (cep: string) => cep.replace(/(\d{5})(\d{3})/, "$1-$2");
const days = (min: number, max: number) => (min === max ? `${max} ${max === 1 ? "dia útil" : "dias úteis"}` : `${min} a ${max} dias úteis`);

/**
 * Carrinho de quem não entrou: só nesta aba. O frete já pode ser estimado pelo CEP;
 * o pagamento pede login e, ao entrar, os itens vão para a conta automaticamente.
 */
export function GuestCartView() {
  const { guestCart, setGuestQuantity, cep, setGuestCep } = useMarketplace();
  const totals = guestCartTotals(guestCart);
  const [cepInput, setCepInput] = useState("");
  const [cepInputError, setCepInputError] = useState("");
  const [estimate, setEstimate] = useState<ShippingGroup[]>([]);
  const [estimating, setEstimating] = useState(false);
  const [estimateError, setEstimateError] = useState("");

  const validCep = /^\d{8}$/.test(cep) ? cep : "";
  const linesKey = guestCart
    .map((line) => `${line.product.id}:${line.product.variant_id ?? ""}:${line.quantity}`).sort().join("|");
  const estimateLines = useMemo(() => guestCart.map((line) => ({
    productId: line.product.id, variantId: line.product.variant_id ?? null, quantity: line.quantity,
  })), // eslint-disable-next-line react-hooks/exhaustive-deps
  [linesKey]);

  // Recalcula a estimativa quando o CEP ou o carrinho mudam.
  useEffect(() => {
    let active = true;
    if (!validCep || estimateLines.length === 0) {
      queueMicrotask(() => { if (active) { setEstimate([]); setEstimateError(""); } });
      return () => { active = false; };
    }
    const timer = window.setTimeout(async () => {
      setEstimating(true);
      setEstimateError("");
      try {
        const groups = await requestGuestShippingEstimate(validCep, estimateLines);
        if (active) setEstimate(groups);
      } catch (error) {
        if (active) {
          setEstimate([]);
          setEstimateError(error instanceof Error ? error.message : "Não conseguimos calcular o frete agora.");
        }
      } finally {
        if (active) setEstimating(false);
      }
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [validCep, estimateLines]);

  function applyCep(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const digits = cepInput.replace(/\D/g, "");
    if (digits.length !== 8) {
      setCepInputError("Digite os 8 números do CEP.");
      return;
    }
    setCepInputError("");
    setGuestCep(digits);
    setCepInput("");
  }

  if (guestCart.length === 0) {
    return (
      <section className="an-state">
        <PackageOpen size={36} />
        <h2>Seu carrinho está vazio</h2>
        <p>Adicione peças sem precisar entrar. O frete pode ser estimado aqui pelo CEP; para pagar, é só entrar na sua conta.</p>
        <div className="an-state-actions">
          <Link className="an-btn" href="/categorias">Explorar peças <ArrowRight size={16} /></Link>
          <Link className="an-btn an-btn--secondary" href={accessHref("/carrinho")}>Entrar</Link>
        </div>
      </section>
    );
  }

  const groups = new Map<string, typeof guestCart[number][]>();
  for (const line of guestCart) {
    const key = line.product.shop_name || "Loja Artenós";
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  const shippingFor = (storeName: string, shopId?: string | null) =>
    estimate.find((group) => (shopId && group.artisanId === shopId) || group.storeName === storeName) ?? null;
  // Frete mais barato de cada loja: "a partir de" no resumo.
  const cheapestCents = estimate.reduce((sum, group) => sum + (group.options.length
    ? Math.min(...group.options.map((option) => Math.round(Number(option.price) * 100))) : 0), 0);
  const estimateReady = !estimating && estimate.length > 0 && estimate.every((group) => group.options.length > 0);

  return (
    <div className="cart-layout">
      <div className="cart-groups">
        <div className="an-alert an-alert--info cart-guest-alert" role="note">
          <AlertTriangle size={18} />
          <span>
            <strong>Você está sem login.</strong> Este carrinho fica só nesta aba e some se a página for recarregada.
            Ao entrar, os itens vão para a sua conta.
          </span>
        </div>
        <form className="cart-destination cart-guest-cep" onSubmit={applyCep} noValidate>
          <MapPin size={18} />
          {validCep ? (
            <span>Frete estimado para o CEP <strong>{formatCep(validCep)}</strong>.</span>
          ) : (
            <label htmlFor="cep-carrinho-visitante">Informe seu CEP para ver o frete antes de entrar.</label>
          )}
          <div className="cart-guest-cep-field">
            <input id="cep-carrinho-visitante" className="an-input" value={cepInput} inputMode="numeric"
              autoComplete="postal-code" placeholder={validCep ? "Outro CEP" : "00000-000"} maxLength={9}
              aria-label={validCep ? "Calcular para outro CEP" : undefined}
              aria-invalid={cepInputError ? true : undefined} aria-describedby={cepInputError ? "cep-carrinho-erro" : undefined}
              onChange={(event) => {
                setCepInput(event.target.value.replace(/\D/g, "").slice(0, 8).replace(/(\d{5})(\d)/, "$1-$2"));
                setCepInputError("");
              }} />
            <button type="submit" className="an-btn an-btn--secondary an-btn--sm">Calcular frete</button>
          </div>
          {cepInputError && <small id="cep-carrinho-erro" className="cart-guest-cep-error" role="alert">{cepInputError}</small>}
        </form>
        {estimateError && (
          <div className="an-alert an-alert--error" role="alert">
            <AlertTriangle size={18} />
            <span>{estimateError}</span>
          </div>
        )}
        {[...groups.entries()].map(([storeName, lines], index) => (
          <section className="cart-store" key={storeName} aria-labelledby={`loja-visitante-${index}`}>
            <header className="cart-store-header">
              <Store size={18} />
              <h2 id={`loja-visitante-${index}`}>{storeName}</h2>
              <span>{lines.length} {lines.length === 1 ? "peça" : "peças"}</span>
            </header>
            <ul className="cart-items">
              {lines.map(({ product, quantity }) => {
                const cents = Math.round(Number(product.price) * 100);
                const atLimit = quantity >= maxQuantityFor(product);
                const madeToOrder = availabilityFor(product) === "made_to_order";
                return (
                  <li className="cart-item" key={guestLineKey(product)}>
                    <div className="cart-item-thumb">
                      {product.image_url
                        ? <OptimizedImage src={product.image_url} alt="" width={96} height={96} sizes="96px" />
                        : <Sparkles size={22} />}
                    </div>
                    <div className="cart-item-copy">
                      <h3>{product.name}</h3>
                      {product.variant_label && <p className="cart-item-variant">{product.variant_label}</p>}
                      <p>{brl(cents)} cada</p>
                      {madeToOrder ? (
                        <p className="cart-item-stock">Sob encomenda — produzida depois do pedido</p>
                      ) : product.stock != null && product.stock <= 3 && (
                        <p className="cart-item-stock">{product.stock === 1 ? "Última unidade" : `${product.stock} unidades em estoque`}</p>
                      )}
                    </div>
                    <div className="cart-item-controls">
                      <div className="an-stepper an-stepper--sm" role="group" aria-label={`Quantidade de ${product.name}`}>
                        <button type="button" onClick={() => setGuestQuantity(guestLineKey(product), quantity - 1)}
                          aria-label={quantity === 1 ? `Remover ${product.name}` : "Diminuir quantidade"}>
                          {quantity === 1 ? <Trash2 size={13} /> : <Minus size={13} />}
                        </button>
                        <output aria-live="polite">{quantity}</output>
                        <button type="button" aria-label="Aumentar quantidade" disabled={atLimit}
                          onClick={() => setGuestQuantity(guestLineKey(product), quantity + 1)}>
                          <Plus size={13} />
                        </button>
                      </div>
                      <strong>{brl(cents * quantity)}</strong>
                      <button className="cart-remove" type="button" onClick={() => setGuestQuantity(guestLineKey(product), 0)}>
                        Remover
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <fieldset className="cart-store-shipping">
              <legend><Truck size={16} /> Entrega desta loja <small className="cart-estimate-tag">estimativa</small></legend>
              {(() => {
                const shipping = shippingFor(storeName, lines[0]?.product.shop_id);
                if (!validCep) return <p className="cart-shipping-state">Informe o CEP acima para ver as opções e os prazos.</p>;
                if (estimating) return <p className="cart-shipping-state" role="status"><LoaderCircle size={15} className="spin" /> Consultando transportadoras…</p>;
                if (!shipping) return <p className="cart-shipping-state">As opções de entrega aparecem aqui assim que o frete for calculado.</p>;
                if (shipping.error || shipping.options.length === 0) {
                  return <p className="cart-shipping-error" role="alert"><AlertTriangle size={14} /> {shipping.error ?? "Nenhuma transportadora atende este CEP."}</p>;
                }
                return (
                  <ul className="cart-shipping-options cart-shipping-estimate">
                    {shipping.options.map((option) => (
                      <li key={option.id}>
                        <span>
                          <b>{option.companyName} · {option.serviceName}</b>
                          <small><Clock3 size={12} /> {isPickupOption(option)
                            ? pickupReadyText(option.productionDays)
                            : days(option.totalMinDays, option.totalMaxDays)}
                            {!isPickupOption(option) && option.productionDays > 0 ? `, incluindo ${option.productionDays} de produção` : ""}</small>
                        </span>
                        <em>{isPickupOption(option) ? "Grátis" : brl(Math.round(Number(option.price) * 100))}</em>
                      </li>
                    ))}
                  </ul>
                );
              })()}
            </fieldset>
          </section>
        ))}
      </div>

      <aside className="cart-summary" aria-labelledby="resumo-visitante">
        <h2 id="resumo-visitante">Resumo</h2>
        <dl>
          <div><dt>Produtos ({totals.count})</dt><dd>{brl(totals.subtotalCents)}</dd></div>
          <div>
            <dt>Frete {estimate.length > 1 ? `(${estimate.length} lojas)` : ""}</dt>
            <dd>{estimating ? "Calculando…" : estimateReady ? `a partir de ${brl(cheapestCents)}` : validCep ? "—" : "Informe o CEP"}</dd>
          </div>
          <div className="cart-summary-total">
            <dt>{estimateReady ? "Total estimado" : "Subtotal"}</dt>
            <dd>{brl(totals.subtotalCents + (estimateReady ? cheapestCents : 0))}</dd>
          </div>
        </dl>
        <Link className="an-btn an-btn--lg an-btn--block cart-checkout" href={accessHref("/carrinho")}>
          <LockKeyhole size={17} /> Entrar para escolher o frete e pagar
        </Link>
        <ul className="cart-summary-notes">
          <li>Ao entrar ou criar a conta nesta aba, o carrinho vai junto.</li>
          <li>O frete mostrado é uma estimativa. Depois de entrar, ele é confirmado com o CEP do seu cadastro.</li>
        </ul>
      </aside>
    </div>
  );
}
