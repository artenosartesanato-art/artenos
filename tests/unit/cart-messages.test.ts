import { test } from "node:test";
import assert from "node:assert/strict";
import { getCheckoutErrorMessage } from "../../lib/cart-messages.ts";

const db = (message: string, code = "P0001") => ({ message, code });
const generic = "Não conseguimos abrir o pagamento agora e nada foi cobrado. Atualize a página e tente de novo.";

test("preço abaixo do mínimo (caso do chaveiro) não vira aviso genérico", () => {
  const text = getCheckoutErrorMessage(db("Preço abaixo do mínimo de R$ 4,61. Abaixo disso, as taxas da Artenós e do Mercado Pago ficam maiores que o valor da venda e a loja sai no prejuízo."));
  assert.notEqual(text, generic);
  assert.match(text, /preço abaixo do mínimo/i);
  assert.match(text, /Nada foi cobrado/);
});

test("compra anterior em cancelamento e compra antiga têm o motivo e o que fazer", () => {
  assert.match(getCheckoutErrorMessage(db("Aguarde a confirmação do cancelamento pelo provedor")), /ainda está sendo cancelada/);
  assert.match(getCheckoutErrorMessage(db("Compra antiga: concilie antes de cancelar")), /compra antiga em aberto/);
});

test("mensagem nova do banco, em português, aparece em vez do aviso genérico", () => {
  const text = getCheckoutErrorMessage(db("Conta bloqueada: a Artenós é só para maiores de 18 anos.", "23514"));
  assert.equal(text, "Conta bloqueada: a Artenós é só para maiores de 18 anos. Nada foi cobrado.");
});

test("erro técnico do banco nunca aparece para o cliente", () => {
  assert.equal(getCheckoutErrorMessage(db('record "new" has no field "active"', "42703")), generic);
  assert.equal(getCheckoutErrorMessage(db('duplicate key value violates unique constraint "x"', "23505")), generic);
  assert.equal(getCheckoutErrorMessage(db('null value in column "price" violates not-null constraint', "P0001")), generic);
  assert.equal(getCheckoutErrorMessage(new Error("Failed to fetch")), generic);
});

test("mensagens conhecidas continuam iguais", () => {
  assert.match(getCheckoutErrorMessage(db("Selecione um frete válido para cada loja")), /frete escolhido expirou/);
  assert.match(getCheckoutErrorMessage(db("Produto indisponível ou pertence à sua loja: Chaveiro")), /saiu de venda ou é da sua própria loja/);
});
