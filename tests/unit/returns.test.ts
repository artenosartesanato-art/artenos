import { test } from "node:test";
import assert from "node:assert/strict";
import { refundAlreadyInMp, returnEligibility } from "../../lib/returns.ts";

const DAY = 24 * 3600 * 1000;
const now = Date.parse("2026-11-29T12:00:00Z");
const ago = (days: number) => new Date(now - days * DAY).toISOString();

test("antes do envio: cliente pode cancelar", () => {
  assert.deepEqual(returnEligibility({ status: "payment_confirmed" }, now), { allowed: true, kind: "cancel_before_shipping", withinRegret: true });
  assert.equal(returnEligibility({ status: "preparing" }, now).allowed, true);
});

test("a caminho: aguarda a entrega", () => {
  for (const status of ["shipped", "out_for_delivery", "delivery_failed", "refunded", "cancelled"]) {
    assert.equal(returnEligibility({ status }, now).allowed, false, status);
  }
});

test("entregue: 7 dias de arrependimento, depois só defeito até 90 dias", () => {
  assert.deepEqual(returnEligibility({ status: "delivered", delivered_at: ago(3) }, now), { allowed: true, kind: "return", withinRegret: true });
  assert.deepEqual(returnEligibility({ status: "delivered", delivered_at: ago(10) }, now), { allowed: true, kind: "return", withinRegret: false });
  assert.equal(returnEligibility({ status: "delivered", delivered_at: ago(91) }, now).allowed, false);
  assert.equal(returnEligibility({ status: "delivered", delivered_at: null, updated_at: ago(2) }, now).allowed, true);
});

test("reembolso já feito no Mercado Pago: total, parcial que cobre o pedido ou nada", () => {
  assert.equal(refundAlreadyInMp({ paymentStatus: "refunded", refundedInMp: 26.63, recordedRefunds: 0, amount: 26.63 }), true);
  assert.equal(refundAlreadyInMp({ paymentStatus: "charged_back", refundedInMp: 0, recordedRefunds: 0, amount: 10 }), true);
  assert.equal(refundAlreadyInMp({ paymentStatus: "approved", refundedInMp: 0, recordedRefunds: 0, amount: 26.63 }), false);
  assert.equal(refundAlreadyInMp({ paymentStatus: "approved", refundedInMp: undefined, recordedRefunds: 0, amount: 5 }), false);
  // compra com duas lojas: o reembolso parcial de 10 já foi registrado para a outra loja
  assert.equal(refundAlreadyInMp({ paymentStatus: "approved", refundedInMp: 10, recordedRefunds: 10, amount: 15 }), false);
  assert.equal(refundAlreadyInMp({ paymentStatus: "approved", refundedInMp: 25, recordedRefunds: 10, amount: 15 }), true);
  assert.equal(refundAlreadyInMp({ paymentStatus: "approved", refundedInMp: 24.99, recordedRefunds: 10, amount: 15 }), false);
});
