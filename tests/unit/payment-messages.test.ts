import { test } from "node:test";
import assert from "node:assert/strict";
import { describeProviderError, feeRefusalKind, pendingMessage, providerErrorDetail, rejectionMessage } from "../../lib/payment-messages.ts";

const ctx = { isPix: true, reference: "abcd1234" };
const twoSentencesMax = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/).length <= 2;

test("comissão recusada pelo Mercado Pago vira troca de recebimento, em português", () => {
  const result = describeProviderError({ status: 400, message: "You cannot use application_fee with this payment." }, ctx);
  assert.equal(result.code, "split_not_allowed");
  assert.match(result.message, /nada foi cobrado/);
  assert.doesNotMatch(result.message, /application_fee|cannot/i);
});

test("valor da comissão recusado não bloqueia a conta da loja, só tira a compra do split", () => {
  for (const message of [
    "application_fee must be less than transaction_amount",
    "Invalid application_fee: cannot be greater than the transaction amount",
    "application_fee must be positive",
  ]) {
    assert.equal(feeRefusalKind(message), "invalid_amount", message);
    const result = describeProviderError({ status: 400, message }, ctx);
    assert.equal(result.code, "split_fee_invalid", message);
    assert.match(result.message, /nada foi cobrado/);
    assert.doesNotMatch(result.message, /application_fee/i);
  }
});

test("conta que não aceita comissão é reconhecida também pela lista cause", () => {
  assert.equal(feeRefusalKind("You cannot use application_fee with this payment."), "not_allowed");
  assert.equal(feeRefusalKind("Unauthorized use of marketplace_fee"), "not_allowed");
  assert.equal(feeRefusalKind("Invalid card_token_id"), null);
  const result = describeProviderError({
    status: 400, message: "bad_request",
    body: { cause: [{ code: 4033, description: "You cannot use application_fee with this payment." }] },
  }, ctx);
  assert.equal(result.code, "split_not_allowed");
});

test("texto original da recusa é guardado com as causas", () => {
  const detail = providerErrorDetail({
    status: 400, message: "bad_request",
    body: { cause: [{ code: 4033, description: "You cannot use application_fee with this payment." }] },
  });
  assert.equal(detail.message, "bad_request");
  assert.match(detail.cause, /4033 You cannot use application_fee/);
});

test("Pix sem chave na conta que recebe", () => {
  const result = describeProviderError({ status: 400, message: "Collector user without key enabled for QR render" }, ctx);
  assert.equal(result.code, "pix_key_missing");
});

test("motivo vem da lista cause quando a mensagem é genérica", () => {
  const result = describeProviderError({
    status: 400, message: "bad_request",
    body: { cause: [{ code: 2067, description: "Invalid user identification number" }] },
  }, ctx);
  assert.equal(result.code, "payer_data");
  assert.match(result.message, /CPF ou CNPJ/);
});

test("token do cartão expirado só no cartão", () => {
  assert.equal(describeProviderError({ status: 400, message: "Invalid card_token_id" }, { ...ctx, isPix: false }).code, "card_token");
});

test("token de acesso inválido da conta que recebe não é confundido com cartão", () => {
  const result = describeProviderError({ status: 401, message: "invalid access token" }, { ...ctx, isPix: false });
  assert.equal(result.code, "receiver_access");
  assert.match(result.message, /ref\. abcd1234/);
});

test("Mercado Pago fora do ar pede para atualizar o status antes de pagar de novo", () => {
  const result = describeProviderError({ status: 503, message: "Service unavailable" }, ctx);
  assert.equal(result.code, "provider_unavailable");
  assert.match(result.message, /Atualizar status/);
});

test("erro desconhecido nunca mostra o texto em inglês", () => {
  const result = describeProviderError({ status: 400, message: "Some unexpected english error" }, ctx);
  assert.equal(result.code, "unknown");
  assert.doesNotMatch(result.message, /english/i);
});

test("todas as mensagens têm no máximo duas frases", () => {
  const samples = [
    "You cannot use application_fee with this payment.", "Collector user without key enabled for QR render",
    "Invalid users involved", "Invalid card_token_id", "payer.email must be a valid email", "Invalid transaction_amount", "x",
  ];
  for (const message of samples) {
    for (const status of [400, 401, 503]) {
      const text = describeProviderError({ status, message }, { isPix: false, reference: "ref12345" }).message;
      assert.ok(twoSentencesMax(text), text);
    }
  }
  assert.ok(twoSentencesMax(rejectionMessage("cc_rejected_insufficient_amount")));
  assert.ok(twoSentencesMax(rejectionMessage("qualquer_coisa")));
});

test("recusas do cartão em português e com o que fazer", () => {
  assert.match(rejectionMessage("cc_rejected_bad_filled_security_code"), /CVV/);
  assert.match(rejectionMessage(null), /Pix/);
  assert.match(pendingMessage("pending_review_manual"), /analisando/);
  assert.equal(pendingMessage("pending_waiting_transfer"), "");
});
