import { test } from "node:test";
import assert from "node:assert/strict";
import { isPickupOption, isPickupOrder, pickupAwareLabel, trackingCodeError } from "../../lib/pickup.ts";

test("identifica retirada pela cotação e pelo pedido", () => {
  assert.equal(isPickupOption({ provider: "retirada" }), true);
  assert.equal(isPickupOption({ companyName: "Retirada na loja" }), true);
  assert.equal(isPickupOption({ provider: "melhor_envio", companyName: "Correios" }), false);
  assert.equal(isPickupOrder({ shipping_provider: "retirada" }), true);
  assert.equal(isPickupOrder({ carrier: "Retirada na loja - Retirar em Rio Preto/SP" }), true);
  assert.equal(isPickupOrder({ carrier: "Correios - PAC" }), false);
});

test("rótulos da retirada", () => {
  assert.equal(pickupAwareLabel("shipped", true, "A caminho"), "Pronto para retirada");
  assert.equal(pickupAwareLabel("delivered", true, "Entregue"), "Retirado");
  assert.equal(pickupAwareLabel("shipped", false, "A caminho"), "A caminho");
  assert.equal(pickupAwareLabel("preparing", true, "Em preparação"), "Em preparação");
});

test("rastreio obrigatório só para envio", () => {
  assert.match(trackingCodeError("shipped", "", false), /rastreio/);
  assert.match(trackingCodeError("out_for_delivery", "AB", false), /rastreio/);
  assert.equal(trackingCodeError("shipped", "BR123456789BR", false), "");
  assert.equal(trackingCodeError("shipped", "", true), "");
  assert.equal(trackingCodeError("delivered", "", false), "");
});
