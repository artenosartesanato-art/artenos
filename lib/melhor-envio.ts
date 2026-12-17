import 'server-only';
import { getSupabaseAdmin } from './supabase-admin';
import { decryptToken, encryptToken } from './token-crypto';
import { meErrorMessage } from './shipping-label';

export { newOAuthBinding, signOAuthState, verifyOAuthState } from './token-crypto';

// Etiquetas pelo Melhor Envio: cada loja conecta a PRÓPRIA conta (OAuth) e as etiquetas são
// pagas com o saldo da carteira dela, que já recebe o frete de cada venda.
//
// Variáveis (só do servidor; docs/ETIQUETAS-MELHOR-ENVIO.md):
//   MELHOR_ENVIO_CLIENT_ID / MELHOR_ENVIO_CLIENT_SECRET   do aplicativo da Artenós no Melhor Envio
//   MELHOR_ENVIO_API_URL      https://sandbox.melhorenvio.com.br (testes) ou https://www.melhorenvio.com.br
//   MELHOR_ENVIO_USER_AGENT   "Artenos (e-mail de contato)" — o Melhor Envio exige
//   MP_TOKEN_ENCRYPTION_KEY   a mesma chave que já cifra os tokens do Mercado Pago
//   NEXT_PUBLIC_SITE_URL      para montar o endereço de retorno

export const ME_OAUTH_COOKIE = 'artenos_me_oauth';
export const ME_OAUTH_PURPOSE = 'melhorenvio';

// Permissões pedidas à loja: cotar, carrinho, comprar, gerar, imprimir, cancelar, rastrear e ver saldo.
const SCOPES = [
  'cart-read', 'cart-write', 'companies-read', 'orders-read', 'purchases-read',
  'shipping-calculate', 'shipping-cancel', 'shipping-checkout', 'shipping-companies',
  'shipping-generate', 'shipping-preview', 'shipping-print', 'shipping-share', 'shipping-tracking',
  'transactions-read', 'users-read',
];

// Lido sem espaços nem quebra de linha nas pontas: colar o valor no painel da Vercel com um "\n" no fim
// basta para o Melhor Envio não reconhecer o aplicativo ("invalid_client").
function env(name: string) {
  return (process.env[name] ?? '').trim();
}

function clientId() {
  return env('MELHOR_ENVIO_CLIENT_ID');
}

function clientSecret() {
  return env('MELHOR_ENVIO_CLIENT_SECRET');
}

export function meApiBase() {
  return (env('MELHOR_ENVIO_API_URL') || 'https://sandbox.melhorenvio.com.br').replace(/\/+$/, '');
}

export function meSandbox() {
  return meApiBase().includes('sandbox');
}

function userAgent() {
  return env('MELHOR_ENVIO_USER_AGENT') || 'Artenos (artenos.artesanato@gmail.com)';
}

function siteUrl() {
  const url = env('NEXT_PUBLIC_SITE_URL').replace(/\/+$/, '');
  return url.startsWith('https://') || url.startsWith('http://localhost') ? url : '';
}

export function meOAuthConfigured() {
  return Boolean(clientId() && clientSecret() &&
    (process.env.MP_TOKEN_ENCRYPTION_KEY ?? '').length >= 32 && siteUrl());
}

export function meRedirectUri() {
  return `${siteUrl()}/api/melhorenvio/oauth/callback`;
}

export function meAuthorizationUrl(state: string) {
  const params = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: meRedirectUri(),
    response_type: 'code',
    state,
    scope: SCOPES.join(' '),
  });
  return `${meApiBase()}/oauth/authorize?${params}`;
}

/**
 * Confere, antes de mandar a loja para o Melhor Envio, se ele reconhece o aplicativo.
 * Com Client ID de outro ambiente (sandbox × produção) ou URL de retorno diferente da cadastrada,
 * o /oauth/authorize responde 401 "invalid_client" em JSON cru, e a loja ficaria presa nessa tela.
 * Devolve a explicação para o log quando o aplicativo é recusado; null quando está tudo certo ou
 * quando não deu para conferir (aí seguimos normalmente).
 */
export async function meClientProblem(): Promise<string | null> {
  try {
    const response = await fetch(meAuthorizationUrl('preflight'), {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': userAgent() },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (response.status !== 401 && response.status !== 400) return null;
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (body.error !== 'invalid_client') return null;
    const id = clientId();
    return `O Melhor Envio (${meApiBase()}) recusou o aplicativo: invalid_client. ` +
      `Confira se o Client ID (${id.length} caracteres, termina em "${id.slice(-4)}") é de um aplicativo ` +
      `cadastrado NESTE ambiente e se a URL de redirecionamento cadastrada é exatamente ${meRedirectUri()}`;
  } catch {
    return null;
  }
}

type TokenResponse = { access_token: string; refresh_token?: string; expires_in?: number };

async function oauthToken(body: Record<string, string>) {
  const response = await fetch(`${meApiBase()}/oauth/token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': userAgent() },
    body: JSON.stringify({
      client_id: clientId(),
      client_secret: clientSecret(),
      ...body,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  const json = (await response.json().catch(() => ({}))) as Partial<TokenResponse> & { message?: string; error_description?: string };
  if (!response.ok || !json.access_token) {
    throw new Error(json.error_description || json.message || `O Melhor Envio recusou a autorização (${response.status}).`);
  }
  return json as TokenResponse;
}

export class MelhorEnvioError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'MelhorEnvioError';
    this.status = status;
  }
}

/** Chamada autenticada à API do Melhor Envio com o token da loja. */
export async function meFetch<T = unknown>(token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`${meApiBase()}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'User-Agent': userAgent(),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { message: text.slice(0, 200) }; }
  if (!response.ok) throw new MelhorEnvioError(meErrorMessage(json, response.status), response.status);
  return json as T;
}

type MeUser = { id?: number | string; firstname?: string; lastname?: string; email?: string };

async function saveTokens(artisanId: string, token: TokenResponse, extra: Record<string, unknown> = {}) {
  const { error } = await getSupabaseAdmin().from('seller_shipping_accounts').upsert({
    artisan_id: artisanId,
    access_token_enc: encryptToken(token.access_token),
    refresh_token_enc: token.refresh_token ? encryptToken(token.refresh_token) : null,
    expires_at: token.expires_in ? new Date(Date.now() + token.expires_in * 1000).toISOString() : null,
    status: 'active',
    last_error: null,
    updated_at: new Date().toISOString(),
    ...extra,
  });
  if (error) {
    if (/seller_shipping_accounts_me_user_uidx|duplicate key/i.test(error.message)) {
      throw new Error('Esta conta do Melhor Envio já está conectada a outra loja.');
    }
    throw new Error(error.message);
  }
}

export async function meConnectWithCode(artisanId: string, code: string) {
  const token = await oauthToken({ grant_type: 'authorization_code', code, redirect_uri: meRedirectUri() });
  const me = await meFetch<MeUser>(token.access_token, '/api/v2/me').catch(() => ({} as MeUser));
  await saveTokens(artisanId, token, {
    me_user_id: me.id !== undefined ? String(me.id) : null,
    account_name: [me.firstname, me.lastname].filter(Boolean).join(' ').slice(0, 120) || null,
    account_email: me.email ? String(me.email).slice(0, 160) : null,
    connected_at: new Date().toISOString(),
  });
}

export type ShippingAccountRow = {
  artisan_id: string; access_token_enc: string; refresh_token_enc: string | null;
  expires_at: string | null; status: string; sender: Record<string, unknown> | null;
  account_name: string | null; account_email: string | null; last_error: string | null;
};

async function refreshRow(row: ShippingAccountRow) {
  if (!row.refresh_token_enc) throw new Error('A conexão com o Melhor Envio venceu. Conecte de novo em Envios e etiquetas.');
  const token = await oauthToken({ grant_type: 'refresh_token', refresh_token: decryptToken(row.refresh_token_enc) });
  await saveTokens(row.artisan_id, token);
  return token.access_token;
}

/**
 * Conta conectada da loja, com o token pronto para usar (renova se vence em menos de 2 dias).
 * null quando a loja não conectou ou desconectou.
 */
export async function getShippingAccount(artisanId: string) {
  const { data, error } = await getSupabaseAdmin().from('seller_shipping_accounts')
    .select('*').eq('artisan_id', artisanId).maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as ShippingAccountRow | null;
  if (!row || row.status !== 'active' || !row.access_token_enc) return null;
  let token = decryptToken(row.access_token_enc);
  const expires = row.expires_at ? new Date(row.expires_at).getTime() : Infinity;
  if (expires - Date.now() < 2 * 24 * 3600 * 1000) {
    try {
      token = await refreshRow(row);
    } catch (refreshError) {
      if (expires < Date.now()) {
        await markAccountError(artisanId, refreshError);
        return null;
      }
    }
  }
  return { token, row };
}

async function markAccountError(artisanId: string, cause: unknown) {
  await getSupabaseAdmin().from('seller_shipping_accounts').update({
    status: 'error',
    last_error: String(cause instanceof Error ? cause.message : cause).slice(0, 300),
    updated_at: new Date().toISOString(),
  }).eq('artisan_id', artisanId);
}

export async function saveSender(artisanId: string, sender: Record<string, unknown>) {
  await getSupabaseAdmin().from('seller_shipping_accounts')
    .update({ sender, updated_at: new Date().toISOString() }).eq('artisan_id', artisanId);
}

/** Saldo da carteira (null se o Melhor Envio não informar). */
export async function meBalance(token: string) {
  try {
    const body = await meFetch<{ balance?: number | string }>(token, '/api/v2/me/balance');
    const value = Number(body?.balance);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

// Os tokens do Melhor Envio valem cerca de 30 dias e o de renovação cerca de 45:
// a manutenção diária renova os que vencem em até 7 dias.
export async function refreshExpiringShippingAccounts(limit = 50) {
  if (!meOAuthConfigured()) return { refreshed: 0, failed: 0 };
  const admin = getSupabaseAdmin();
  const soon = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  const { data, error } = await admin.from('seller_shipping_accounts')
    .select('*').eq('status', 'active').lt('expires_at', soon).limit(limit);
  if (error) throw new Error(error.message);
  let refreshed = 0;
  let failed = 0;
  for (const row of (data ?? []) as ShippingAccountRow[]) {
    try {
      await refreshRow(row);
      refreshed++;
    } catch (refreshError) {
      failed++;
      const expired = row.expires_at ? new Date(row.expires_at).getTime() < Date.now() : false;
      if (expired) await markAccountError(row.artisan_id, refreshError);
      else {
        await admin.from('seller_shipping_accounts').update({
          last_error: String(refreshError instanceof Error ? refreshError.message : refreshError).slice(0, 300),
          updated_at: new Date().toISOString(),
        }).eq('artisan_id', row.artisan_id);
      }
    }
  }
  return { refreshed, failed };
}
