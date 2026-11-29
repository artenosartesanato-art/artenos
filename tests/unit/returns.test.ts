import { test } from "node:test";
import assert from "node:assert/strict";
import { returnEligibility } from "../../lib/returns.ts";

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
