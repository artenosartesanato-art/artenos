import 'server-only';
import { getSupabaseAdmin } from './supabase-admin';
import { decryptToken, encryptToken } from './token-crypto';
import { feeRefusalKind, providerErrorDetail, SPLIT_BLOCKED_PREFIX } from './payment-messages';
import { cancelPayment, createPayment, MpError } from './mercadopago';
import { recordProviderError } from './payment-errors';

export { newOAuthBinding, signOAuthState, verifyOAuthState } from './token-crypto';

// Cookie que prende o fluxo OAuth ao navegador que o iniciou.
export const OAUTH_BINDING_COOKIE = 'artenos_mp_oauth';

// Split de pagamentos: cada loja conecta a própria conta do Mercado Pago (OAuth) e a
// cobrança é feita em nome dela, com a comissão da Artenós em `application_fee`.
//
// Variáveis (só do servidor):
//   PAYMENTS_MODE=split          liga o split (sem ela, tudo continua no modelo central)
//   MP_CLIENT_ID / MP_CLIENT_SECRET   da aplicação da Artenós no Mercado Pago
//   MP_TOKEN_ENCRYPTION_KEY      segredo longo e aleatório que cifra os tokens das lojas
// Lojas que não conectaram continuam no modelo central (repasse manual).

const API = 'https://api.mercadopago.com';

export type SellerAccount = {
  artisanId: string; mpUserId: string; publicKey: string; accessToken: string;
  // true quando o Mercado Pago já recusou a comissão (application_fee) nesta conta.
  splitBlocked: boolean;
};

// Conta central da Artenós no Mercado Pago. Vem de MP_CENTRAL_USER_ID ou, sem ela, do
// próprio MP_ACCESS_TOKEN (o número no fim do token é o user_id da conta).
export function platformMpUserId() {
  const explicit = process.env.MP_CENTRAL_USER_ID?.trim();
  if (explicit) return explicit;
  const match = /-(\d{5,})$/.exec(process.env.MP_ACCESS_TOKEN?.trim() ?? '');
  return match ? match[1] : null;
}

export function isPlatformAccount(mpUserId: string | number | null | undefined) {
  const platform = platformMpUserId();
  return Boolean(platform && mpUserId !== null && mpUserId !== undefined && String(mpUserId) === platform);
}

// O Mercado Pago só separa a comissão (application_fee) quando quem recebe é OUTRA conta,
// autorizada pela aplicação da Artenós. Se a loja conectar a própria conta da Artenós, ou se o
// Mercado Pago recusar a comissão, a loja passa a receber pelo modelo central (repasse por Pix).
export const SPLIT_BLOCKED_TEXT = `${SPLIT_BLOCKED_PREFIX} nesta conta, então as vendas voltaram a cair ` +
  'na conta da Artenós e o repasse é feito por Pix. Desconecte e conecte de novo usando a conta do Mercado Pago da loja.';

export class PlatformAccountError extends Error {
  constructor() {
    super('Esta é a conta do Mercado Pago da própria Artenós.');
    this.name = 'PlatformAccountError';
  }
}

// Colunas da migração 20261211. Antes dela rodar, o site grava só o que já existia.
const missingNewColumns = (message: string) =>
  /split_verified_at|split_blocked_mp_user_id|split_blocked_reason|schema cache/i.test(message);

// reason: texto original do Mercado Pago, para o admin ver depois (os logs da Vercel somem).
export async function markSplitBlocked(artisanId: string, mpUserId: string | null, reason: string) {
  const admin = getSupabaseAdmin();
  const base = { last_error: SPLIT_BLOCKED_TEXT, updated_at: new Date().toISOString() };
  let { error } = await admin.from('seller_payment_accounts')
    .update({ ...base, split_blocked_mp_user_id: mpUserId, split_blocked_reason: reason.slice(0, 1000), split_verified_at: null })
    .eq('artisan_id', artisanId);
  if (error && missingNewColumns(error.message)) {
    ({ error } = await admin.from('seller_payment_accounts').update(base).eq('artisan_id', artisanId));
  }
  if (error) console.error('[mercadopago] não foi possível marcar a conta sem split:', error.message);
}

export function splitUsable(account: SellerAccount | null): account is SellerAccount {
  return Boolean(account && !account.splitBlocked && !isPlatformAccount(account.mpUserId));
}

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  public_key: string;
  user_id: number | string;
  expires_in?: number;
  live_mode?: boolean;
};

export function oauthConfigured() {
  return Boolean(process.env.MP_CLIENT_ID && process.env.MP_CLIENT_SECRET &&
    (process.env.MP_TOKEN_ENCRYPTION_KEY ?? '').length >= 32 && siteUrl());
}

// Novas compras de lojas conectadas usam split só com PAYMENTS_MODE=split.
export function splitEnabled() {
  return process.env.PAYMENTS_MODE === 'split' && oauthConfigured();
}

function siteUrl() {
  const url = (process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/$/, '');
  return url.startsWith('https://') || url.startsWith('http://localhost') ? url : '';
}

export function oauthRedirectUri() {
  return `${siteUrl()}/api/mercadopago/oauth/callback`;
}

export function authorizationUrl(state: string) {
  const params = new URLSearchParams({
    client_id: process.env.MP_CLIENT_ID ?? '',
    response_type: 'code',
    platform_id: 'mp',
    state,
    redirect_uri: oauthRedirectUri(),
  });
  return `https://auth.mercadopago.com.br/authorization?${params}`;
}

async function oauthToken(body: Record<string, string>) {
  const response = await fetch(`${API}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: process.env.MP_CLIENT_ID,
      client_secret: process.env.MP_CLIENT_SECRET,
      ...body,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  const json = (await response.json().catch(() => ({}))) as Partial<TokenResponse> & { message?: string };
  if (!response.ok || !json.access_token || !json.public_key || json.user_id === undefined) {
    throw new Error(json.message || `Mercado Pago recusou a autorização (${response.status}).`);
  }
  return json as TokenResponse;
}

type SplitFields = {
  split_verified_at?: string | null;
  split_blocked_mp_user_id?: string | null;
  split_blocked_reason?: string | null;
};

// keepError: na renovação automática, mantém o aviso de "comissão recusada" (só some quando a
// loja conecta de novo e o teste da conta passa, ou conecta outra conta).
// split: campos do teste da conta (ausentes na renovação, que não mexe neles).
async function saveTokens(artisanId: string, token: TokenResponse, keepError: string | null = null, split: SplitFields = {}) {
  const base = {
    artisan_id: artisanId,
    mp_user_id: String(token.user_id),
    public_key: token.public_key,
    access_token_enc: encryptToken(token.access_token),
    refresh_token_enc: token.refresh_token ? encryptToken(token.refresh_token) : null,
    expires_at: token.expires_in ? new Date(Date.now() + token.expires_in * 1000).toISOString() : null,
    live_mode: token.live_mode ?? null,
    status: 'active',
    last_error: keepError,
    connected_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const table = () => getSupabaseAdmin().from('seller_payment_accounts');
  let { error } = await table().upsert({ ...base, ...split });
  if (error && Object.keys(split).length > 0 && missingNewColumns(error.message)) {
    ({ error } = await table().upsert(base));
  }
  if (error) {
    if (/seller_payment_accounts_mp_user_uidx|duplicate key/i.test(error.message)) {
      throw new Error('Esta conta do Mercado Pago já está conectada a outra loja.');
    }
    throw new Error(error.message);
  }
}

// Teste da conta ao conectar: cria um Pix de R$ 1,00 com R$ 0,01 de comissão na conta da loja e
// cancela na hora (ninguém paga). Assim a recusa da comissão aparece na conexão, e não na compra
// de uma cliente. Desligue com MP_CONNECT_TEST=off.
export type SplitProbe =
  | { result: 'ok' }
  | { result: 'refused'; detail: string }       // a conta não aceita comissão
  | { result: 'inconclusive'; detail: string }; // não deu para testar (ex.: conta sem chave Pix)

const PROBE_PAYER_EMAIL = () => process.env.MP_PROBE_PAYER_EMAIL?.trim() || 'teste-conexao@artenos.com.br';

export async function probeSplit(accessToken: string, ctx: { artisanId: string; mpUserId: string }): Promise<SplitProbe> {
  if ((process.env.MP_CONNECT_TEST ?? '').toLowerCase() === 'off') return { result: 'inconclusive', detail: 'teste desligado (MP_CONNECT_TEST=off)' };
  try {
    const payment = await createPayment({
      transaction_amount: 1,
      description: 'Teste de conexão Artenós (cancelado automaticamente)',
      payment_method_id: 'pix',
      external_reference: 'artenos-teste-conexao',
      application_fee: 0.01,
      payer: { email: PROBE_PAYER_EMAIL() },
      metadata: { artenos_connection_test: true },
    }, `artenos-teste-${ctx.artisanId}-${Date.now()}`, undefined, accessToken);
    try {
      await cancelPayment(payment.id, accessToken);
    } catch (cancelError) {
      console.error('[mercadopago] teste de conexão: não foi possível cancelar o Pix de teste', payment.id, cancelError);
    }
    return { result: 'ok' };
  } catch (error) {
    if (!(error instanceof MpError)) {
      return { result: 'inconclusive', detail: error instanceof Error ? error.message : String(error) };
    }
    const detail = providerErrorDetail(error);
    const text = `${detail.message} ${detail.cause}`.trim();
    const refused = feeRefusalKind(text) === 'not_allowed';
    await recordProviderError({
      source: 'connection_test', artisan_id: ctx.artisanId, mp_user_id: ctx.mpUserId, payment_mode: 'split',
      payment_method: 'pix', http_status: error.status, code: refused ? 'split_not_allowed' : 'connection_test_failed',
      action: refused ? 'account_blocked' : 'none', mp_message: detail.message, mp_cause: detail.cause,
      transaction_amount: 1, application_fee: 0.01,
    });
    return refused ? { result: 'refused', detail: text } : { result: 'inconclusive', detail: text };
  }
}

// conectado: teste passou · conectado-sem-teste: não deu para testar · comissao-recusada: o
// Mercado Pago recusou a comissão nesta conta · mesma-conta: a loja reconectou a conta que já
// tinha sido recusada e o teste não confirmou que mudou algo.
export type ConnectResult = 'conectado' | 'conectado-sem-teste' | 'comissao-recusada' | 'mesma-conta';

export async function connectWithCode(artisanId: string, code: string): Promise<ConnectResult> {
  const token = await oauthToken({ grant_type: 'authorization_code', code, redirect_uri: oauthRedirectUri() });
  // A conta da Artenós não pode receber a própria comissão: o Mercado Pago recusaria todas as vendas.
  if (isPlatformAccount(token.user_id)) throw new PlatformAccountError();
  const mpUserId = String(token.user_id);
  const { data: previous } = await getSupabaseAdmin().from('seller_payment_accounts')
    .select('*').eq('artisan_id', artisanId).maybeSingle();
  const before = previous as (AccountRow & { split_blocked_mp_user_id?: string | null; split_blocked_reason?: string | null }) | null;

  const probe = await probeSplit(token.access_token, { artisanId, mpUserId });
  if (probe.result === 'refused') {
    await saveTokens(artisanId, token, SPLIT_BLOCKED_TEXT, {
      split_verified_at: null, split_blocked_mp_user_id: mpUserId, split_blocked_reason: probe.detail.slice(0, 1000),
    });
    return 'comissao-recusada';
  }
  if (probe.result === 'ok') {
    await saveTokens(artisanId, token, null, {
      split_verified_at: new Date().toISOString(), split_blocked_mp_user_id: null, split_blocked_reason: null,
    });
    return 'conectado';
  }
  // Sem teste: se é a mesma conta que o Mercado Pago já recusou, o aviso continua.
  if (before?.split_blocked_mp_user_id && before.split_blocked_mp_user_id === mpUserId) {
    await saveTokens(artisanId, token, SPLIT_BLOCKED_TEXT, {
      split_verified_at: null, split_blocked_mp_user_id: mpUserId, split_blocked_reason: before.split_blocked_reason ?? null,
    });
    return 'mesma-conta';
  }
  await saveTokens(artisanId, token, null, {
    split_verified_at: null, split_blocked_mp_user_id: null, split_blocked_reason: null,
  });
  return 'conectado-sem-teste';
}

type AccountRow = {
  artisan_id: string; mp_user_id: string; public_key: string; access_token_enc: string;
  refresh_token_enc: string | null; expires_at: string | null; status: string; last_error?: string | null;
};

const splitBlockOf = (row: AccountRow) =>
  (row.last_error ?? '').startsWith(SPLIT_BLOCKED_PREFIX) ? row.last_error ?? null : null;

function toAccount(row: AccountRow | null): SellerAccount | null {
  if (!row || row.status !== 'active' || !row.access_token_enc) return null;
  return {
    artisanId: row.artisan_id,
    mpUserId: row.mp_user_id,
    publicKey: row.public_key,
    accessToken: decryptToken(row.access_token_enc),
    splitBlocked: splitBlockOf(row) !== null,
  };
}

export async function getActiveAccount(artisanId: string) {
  const { data, error } = await getSupabaseAdmin().from('seller_payment_accounts')
    .select('*').eq('artisan_id', artisanId).maybeSingle();
  if (error) throw new Error(error.message);
  return toAccount(data as AccountRow | null);
}

export async function getAccountByMpUser(mpUserId: string) {
  const { data, error } = await getSupabaseAdmin().from('seller_payment_accounts')
    .select('*').eq('mp_user_id', mpUserId).eq('status', 'active').maybeSingle();
  if (error) throw new Error(error.message);
  return toAccount(data as AccountRow | null);
}

// Token para consultar/cancelar/reembolsar o pagamento de uma compra.
// undefined = conta central da Artenós.
export async function accessTokenForCheckout(checkout: { payment_mode?: string | null; collector_artisan_id?: string | null }) {
  if (checkout.payment_mode !== 'split' || !checkout.collector_artisan_id) return undefined;
  const account = await getActiveAccount(checkout.collector_artisan_id);
  if (!account) throw new Error('A loja desconectou o Mercado Pago. Resolva este pagamento pelo painel do Mercado Pago da loja.');
  return account.accessToken;
}

// Renova os tokens que vencem em até 30 dias (eles duram cerca de 180 dias).
export async function refreshExpiringAccounts(limit = 50) {
  if (!oauthConfigured()) return { refreshed: 0, failed: 0 };
  const admin = getSupabaseAdmin();
  const soon = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  const { data, error } = await admin.from('seller_payment_accounts')
    .select('*').eq('status', 'active').lt('expires_at', soon).limit(limit);
  if (error) throw new Error(error.message);
  let refreshed = 0;
  let failed = 0;
  for (const row of (data ?? []) as AccountRow[]) {
    try {
      if (!row.refresh_token_enc) throw new Error('Sem refresh token: a loja precisa conectar de novo.');
      const token = await oauthToken({ grant_type: 'refresh_token', refresh_token: decryptToken(row.refresh_token_enc) });
      await saveTokens(row.artisan_id, token, splitBlockOf(row));
      refreshed++;
    } catch (refreshError) {
      failed++;
      const expired = row.expires_at ? new Date(row.expires_at).getTime() < Date.now() : false;
      await admin.from('seller_payment_accounts').update({
        last_error: splitBlockOf(row) ?? String(refreshError instanceof Error ? refreshError.message : refreshError).slice(0, 300),
        status: expired ? 'error' : 'active',
        updated_at: new Date().toISOString(),
      }).eq('artisan_id', row.artisan_id);
    }
  }
  return { refreshed, failed };
}
