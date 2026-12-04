import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidPayerEmail, pickPayerEmail } from "../../lib/payment-payer.ts";
import { describeProviderError } from "../../lib/payment-messages.ts";

test("usa o e-mail digitado no formulário do Mercado Pago", () => {
  assert.equal(pickPayerEmail({ payer: { email: " Outra.Pessoa@Gmail.com " } }, "conta@artenos.com"), "outra.pessoa@gmail.com");
});

test("sem e-mail válido no formulário, usa o da conta", () => {
  assert.equal(pickPayerEmail({ payer: { email: "sem-arroba" } }, "conta@artenos.com"), "conta@artenos.com");
  assert.equal(pickPayerEmail({ payer: {} }, "conta@artenos.com"), "conta@artenos.com");
  assert.equal(pickPayerEmail({}, "conta@artenos.com"), "conta@artenos.com");
  assert.equal(pickPayerEmail(null, "conta@artenos.com"), "conta@artenos.com");
  assert.equal(pickPayerEmail({ payer: { email: 123 } }, "conta@artenos.com"), "conta@artenos.com");
});

test("nenhum e-mail válido: não envia nada inventado", () => {
  assert.equal(pickPayerEmail({ payer: { email: "x" } }, null), undefined);
  assert.equal(pickPayerEmail({ payer: { email: "a@b" } }, ""), undefined);
});

test("rejeita e-mails malformados ou com injeção", () => {
  for (const bad of ["a b@c.com", "a@b.c", "<a@b.com>", "a@b.com;c@d.com", "a\n@b.com", "x".repeat(250) + "@b.com", "@b.com", "a@"]) {
    assert.equal(isValidPayerEmail(bad), false, bad);
  }
  for (const ok of ["ana@gmail.com", "ana.lima+loja@empresa.com.br", "ANA@HOTMAIL.COM"]) {
    assert.equal(isValidPayerEmail(ok), true, ok);
  }
});

test("e-mail recusado por ser da conta que recebe: pede outro e-mail no formulário", () => {
  const ctx = { isPix: true, reference: "abc12345" };
  for (const message of ["Payer email forbidden", "Invalid users involved", "payer.email forbidden"]) {
    const result = describeProviderError({ status: 400, message }, ctx);
    assert.equal(result.code, "same_account", message);
    assert.match(result.message, /outro e-mail no formulário/);
  }
  const invalid = describeProviderError({ status: 400, message: "payer.email must be a valid email" }, ctx);
  assert.equal(invalid.code, "payer_data");
  assert.match(invalid.message, /nada foi cobrado/);
});
