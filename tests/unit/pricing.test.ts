import { test } from "node:test";
import assert from "node:assert/strict";
import { feeBreakdown, minimumPrice, suggestedPrice } from "../../lib/pricing.ts";

test("preço sugerido cobre as duas taxas (mesma conta do banco)", () => {
  // Custo 60 + lucro 24 = 84; Artenós 8% + cartão 4,98%.
  assert.equal(suggestedPrice(84, 8, 4.98), 96.53);
  assert.equal(suggestedPrice(84, 8, 0.99), 92.3);
  assert.equal(suggestedPrice(0, 8, 4.98), 0);
  assert.equal(suggestedPrice(84, 60, 40), 0);
});

test("detalhe das taxas e valor que fica com a loja", () => {
  assert.deepEqual(feeBreakdown(96.53, 8, 4.98), { platform: 7.72, item: 0, payment: 4.81, net: 84 });
  assert.deepEqual(feeBreakdown(96.53, 8, 0.99), { platform: 7.72, item: 0, payment: 0.96, net: 87.85 });
});

test("computePricing: mesma conta da página e do painel do produto", async () => {
  const { computePricing, parsePricingNumber } = await import("../../lib/pricing.ts");
  const result = computePricing({ materialCost: 30, hoursSpent: 2, hourlyRate: 20, extraCost: 5, operationalCost: 5, marginPercent: 30 },
    8, { pix: 0.99, card: 4.98 }, "card");
  assert.equal(result.laborCost, 40);
  assert.equal(result.productionCost, 80);
  assert.equal(result.desiredProfit, 24);
  assert.equal(result.suggestedPrice, 119.51); // 104 / (1 - 12,98%)
  assert.equal(result.byMethod.length, 2);
  assert.equal(computePricing({ materialCost: 10, hoursSpent: 0, hourlyRate: 0, extraCost: 0, operationalCost: 0, marginPercent: 0 }, null, null, "pix").suggestedPrice, 0);
  assert.equal(parsePricingNumber("12,5"), 12.5);
  assert.equal(parsePricingNumber("-3"), 0);
});

test("tarifa por item: sai do repasse como a %, e o preço sugerido já a cobre", async () => {
  const { computePricing, feeBreakdown, itemFeeFrom } = await import("../../lib/pricing.ts");
  const inputs = { materialCost: 30, hoursSpent: 2, hourlyRate: 15, extraCost: 0, operationalCost: 0, marginPercent: 40 };
  // Custo 60 + lucro 24 + tarifa por item 4 = 88; cartão: 88 / (1 - 12,98%) = 101,13.
  const result = computePricing(inputs, 8, { pix: 0.99, card: 4.98 }, "card", 4);
  assert.equal(result.itemFeeAmount, 4);
  assert.equal(result.desiredProfit, 24); // a margem não incide sobre a tarifa
  assert.equal(result.suggestedPrice, 101.13);
  // Nesse preço a loja recebe custo + lucro (84), com diferença de centavos do arredondamento.
  const parts = feeBreakdown(101.13, 8, 4.98, 4);
  assert.deepEqual(parts, { platform: 8.09, item: 4, payment: 5.04, net: 84 });
  assert.equal(computePricing(inputs, 8, { pix: 0.99, card: 4.98 }, "card").suggestedPrice, 96.53);
  // Sem custo de produção, a tarifa não cria um preço sozinha.
  const empty = computePricing({ ...inputs, materialCost: 0, hoursSpent: 0 }, 8, null, "card", 4);
  assert.equal(empty.itemFeeAmount, 0);
  assert.equal(empty.suggestedPrice, 0);
  // Peça mais barata que a tarifa: a tarifa para no que sobra do preço (trava do banco).
  assert.deepEqual(feeBreakdown(3, 8, 0, 4), { platform: 0.24, item: 2.76, payment: 0, net: 0 });

  assert.equal(itemFeeFrom({ data: [{ amount: "4.00" }], error: null }), 4);
  assert.equal(itemFeeFrom({ data: { amount: 0 }, error: null }), 0);
  assert.equal(itemFeeFrom({ data: null, error: { code: "PGRST202" } }), null);
});

test("preço mínimo: abaixo dele as taxas passam do valor da venda", () => {
  const fees = { pix: 0.99, card: 4.98 };
  // Caso real: chaveiro a R$ 4,50 com 8% + R$ 4,00 por item + 4,98% no cartão.
  assert.equal(feeBreakdown(4.5, 8, 4.98, 4).net, -0.08);
  const min = minimumPrice(8, fees, 4);
  assert.equal(min, 4.61);
  // No mínimo sobra R$ 0,01 na forma mais cara; um centavo abaixo, não.
  const net = (price: number) => Math.round((price - Math.round(price * 8) / 100 - 4 - Math.round(price * 4.98) / 100) * 100) / 100;
  assert.ok(net(4.61) >= 0.01);
  assert.ok(net(4.6) < 0.01);
  // Acompanha a tela Tarifa (mesmos valores da trava do banco).
  assert.equal(minimumPrice(8, fees, 10), 11.5);
  assert.equal(minimumPrice(8, fees, 0), 0.01);
  assert.equal(minimumPrice(10, null, 4), 4.46);
  assert.equal(minimumPrice(null, fees, 4), null);
});
