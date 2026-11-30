import { test } from "node:test";
import assert from "node:assert/strict";

process.env.MP_TOKEN_ENCRYPTION_KEY = "chave-de-teste-com-mais-de-32-caracteres!!";
const { decryptToken, encryptToken, signOAuthState, verifyOAuthState } = await import("../../lib/token-crypto.ts");

test("token da loja: cifra e decifra, e cada cifragem é diferente", () => {
  const sealed = encryptToken("APP_USR-123-token");
  assert.notEqual(sealed, encryptToken("APP_USR-123-token"));
  assert.ok(!sealed.includes("APP_USR"));
  assert.equal(decryptToken(sealed), "APP_USR-123-token");
});

test("token adulterado é recusado", () => {
  const [v, iv, tag, data] = encryptToken("segredo").split(":");
  const tampered = Buffer.from(data, "base64");
  tampered[0] ^= 1;
  assert.throws(() => decryptToken([v, iv, tag, tampered.toString("base64")].join(":")));
});

test("state do OAuth: assinado, ligado à loja, ao navegador e com validade", () => {
  const state = signOAuthState("loja-1", "cookie-a");
  assert.equal(verifyOAuthState(state, "cookie-a"), "loja-1");
  assert.equal(verifyOAuthState(state, "cookie-b"), null);
  assert.equal(verifyOAuthState(state, null), null);
  assert.equal(verifyOAuthState(state.slice(0, -2) + "xx", "cookie-a"), null);
  assert.equal(verifyOAuthState(signOAuthState("loja-1", "cookie-a", -1000), "cookie-a"), null);
  const [payload, mac] = state.split(".");
  const other = Buffer.from(Buffer.from(payload, "base64url").toString().replace("loja-1", "loja-2")).toString("base64url");
  assert.equal(verifyOAuthState(`${other}.${mac}`, "cookie-a"), null);
});

test("sem chave configurada, falha com mensagem clara", () => {
  const saved = process.env.MP_TOKEN_ENCRYPTION_KEY;
  process.env.MP_TOKEN_ENCRYPTION_KEY = "curta";
  assert.throws(() => encryptToken("x"), /MP_TOKEN_ENCRYPTION_KEY/);
  process.env.MP_TOKEN_ENCRYPTION_KEY = saved;
});
