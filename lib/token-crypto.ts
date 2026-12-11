import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Criptografia dos tokens das lojas (Mercado Pago e Melhor Envio) e assinatura do "state" do OAuth.
// A chave vem de MP_TOKEN_ENCRYPTION_KEY (só do servidor). Sem dependências do Next,
// para poder ser testado (tests/unit/token-crypto.test.ts).

function encryptionKey() {
  const secret = process.env.MP_TOKEN_ENCRYPTION_KEY ?? '';
  if (secret.length < 32) throw new Error('Configure MP_TOKEN_ENCRYPTION_KEY (32+ caracteres aleatórios).');
  return createHash('sha256').update(secret).digest();
}

export function encryptToken(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function decryptToken(sealed: string) {
  const [version, iv, tag, data] = sealed.split(':');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Token da loja em formato inválido.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

// Chave própria para assinar o state (derivada, separada da chave que cifra os tokens).
function stateKey() {
  encryptionKey(); // mesma validação de tamanho
  return createHash('sha256').update(`oauth-state:${process.env.MP_TOKEN_ENCRYPTION_KEY}`).digest();
}

const bindingHash = (binding: string) => createHash('sha256').update(binding).digest('base64url');

/** Valor aleatório guardado num cookie HttpOnly do navegador que iniciou a conexão. */
export function newOAuthBinding() {
  return randomBytes(24).toString('base64url');
}

// O "state" do OAuth leva a loja, a validade e o hash do cookie do navegador que pediu a conexão,
// tudo assinado: o retorno do Mercado Pago chega por redirecionamento do navegador, sem o token de
// login. Sem o cookie, um link de autorização repassado a outra pessoa não liga a conta dela à loja.
// `purpose` separa os fluxos (Mercado Pago = 'oauth', Melhor Envio = 'melhorenvio'): o state de um
// não serve no retorno do outro.
export function signOAuthState(artisanId: string, binding: string, ttlMs = 15 * 60 * 1000, purpose = 'oauth') {
  const payload = `${artisanId}.${Date.now() + ttlMs}.${randomBytes(8).toString('hex')}.${bindingHash(binding)}`;
  const mac = createHmac('sha256', stateKey()).update(`${purpose}:${payload}`).digest('base64url');
  return `${Buffer.from(payload).toString('base64url')}.${mac}`;
}

export function verifyOAuthState(state: string, binding: string | null | undefined, purpose = 'oauth'): string | null {
  if (!binding) return null;
  const [encoded, mac] = state.split('.');
  if (!encoded || !mac) return null;
  const payload = Buffer.from(encoded, 'base64url').toString('utf8');
  const expected = createHmac('sha256', stateKey()).update(`${purpose}:${payload}`).digest('base64url');
  const a = Buffer.from(expected);
  const b = Buffer.from(mac);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const [artisanId, expires, , boundTo] = payload.split('.');
  if (!artisanId || !(Number(expires) > Date.now())) return null;
  const x = Buffer.from(boundTo ?? '');
  const y = Buffer.from(bindingHash(binding));
  if (x.length !== y.length || !timingSafeEqual(x, y)) return null;
  return artisanId;
}
