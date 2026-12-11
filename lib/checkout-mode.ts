import 'server-only';
import { getSupabaseAdmin } from './supabase-admin';
import { getActiveAccount, isPlatformAccount, splitEnabled, splitUsable } from './seller-accounts';
import { splitFeeFits } from './payment-split';

type CheckoutRow = {
  id: string;
  status: string;
  payment_started_at: string | null;
  payment_mode: string | null;
  collector_artisan_id: string | null;
  collector_mp_user_id?: string | null;
  application_fee: number | string | null;
  total_amount?: number | string | null;
  // O Mercado Pago não aceitou o valor da comissão nesta compra: ela fica na conta central.
  split_refused_at?: string | null;
};

export type PaymentRoute =
  | { mode: 'central'; publicKey: string; accessToken: undefined; applicationFee: null; checkout: CheckoutRow }
  | { mode: 'split'; publicKey: string; accessToken: string; applicationFee: number; checkout: CheckoutRow };

const centralKey = () => process.env.NEXT_PUBLIC_MP_PUBLIC_KEY ?? '';

// Decide, antes de cada cobrança começar, se a compra é cobrada na conta da loja (split) ou
// na conta central da Artenós. A decisão fica gravada na compra, para o formulário de cartão
// (que usa a chave pública de quem recebe) e a cobrança combinarem. Depois que a cobrança
// começa, ela não muda mais.
// Comissão que não cabe no valor pago (peça barata, frete zero): o Mercado Pago recusaria a
// cobrança. Essa compra vai para a conta central e a loja recebe por Pix; a conta dela continua
// no split para as outras vendas.
async function feeFitsSplit(row: CheckoutRow) {
  if (row.total_amount === undefined || row.total_amount === null) return true;
  const { data, error } = await getSupabaseAdmin().rpc('checkout_platform_fee', { p_checkout_id: row.id });
  if (error) throw new Error(error.message);
  return splitFeeFits(Number(row.total_amount), Number(data ?? 0));
}

export async function resolvePaymentRoute(checkout: CheckoutRow): Promise<PaymentRoute> {
  let row = checkout;
  // Split desligado: modo central sem gravar nada (funciona mesmo antes da migração 20261118).
  if (!row.payment_mode && !splitEnabled()) {
    return { mode: 'central', publicKey: centralKey(), accessToken: undefined, applicationFee: null, checkout: row };
  }

  // Enquanto nenhuma cobrança começou, a decisão é (re)feita: assim uma compra que ficou
  // presa no split (loja desconectou, conectou a conta da Artenós ou o Mercado Pago recusou
  // a comissão) passa para o modelo central sem o cliente precisar refazer o pedido.
  if (row.status === 'pending' && !row.payment_started_at) {
    let mode: 'central' | 'split' = 'central';
    let collector: string | null = null;
    let mpUserId: string | null = null;
    if (splitEnabled() && !row.split_refused_at) {
      const { data: items } = await getSupabaseAdmin().from('checkout_items')
        .select('artisan_id').eq('checkout_id', row.id);
      const sellers = [...new Set((items ?? []).map((item) => item.artisan_id as string))];
      if (sellers.length === 1) {
        const account = await getActiveAccount(sellers[0]);
        if (splitUsable(account) && (await feeFitsSplit(row))) {
          mode = 'split';
          collector = account.artisanId;
          mpUserId = account.mpUserId;
        }
      }
    }
    const unchanged = row.payment_mode === mode &&
      (mode === 'central' || (row.collector_artisan_id === collector && row.collector_mp_user_id === mpUserId));
    if (!unchanged) {
      const { data, error } = await getSupabaseAdmin().rpc('set_checkout_payment_mode', {
        p_checkout_id: row.id, p_mode: mode, p_collector: collector, p_mp_user_id: mpUserId,
      });
      if (error) throw new Error(error.message);
      row = data as CheckoutRow;
    }
  }

  if (row.payment_mode === 'split' && row.collector_artisan_id) {
    const account = await getActiveAccount(row.collector_artisan_id);
    if (!account) {
      throw new Error('A loja desconectou o Mercado Pago durante esta compra. Toque em Atualizar status e, se continuar, cancele e faça a compra de novo.');
    }
    // Conta da própria Artenós: o dinheiro já cai na Artenós, então não há comissão a separar.
    const fee = isPlatformAccount(account.mpUserId) ? 0 : Number(row.application_fee ?? 0);
    return {
      mode: 'split', publicKey: account.publicKey, accessToken: account.accessToken,
      applicationFee: fee, checkout: row,
    };
  }
  return { mode: 'central', publicKey: centralKey(), accessToken: undefined, applicationFee: null, checkout: row };
}
