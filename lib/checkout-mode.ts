import 'server-only';
import { getSupabaseAdmin } from './supabase-admin';
import { getActiveAccount, splitEnabled } from './seller-accounts';

type CheckoutRow = {
  id: string;
  status: string;
  payment_started_at: string | null;
  payment_mode: string | null;
  collector_artisan_id: string | null;
  application_fee: number | string | null;
};

export type PaymentRoute =
  | { mode: 'central'; publicKey: string; accessToken: undefined; applicationFee: null; checkout: CheckoutRow }
  | { mode: 'split'; publicKey: string; accessToken: string; applicationFee: number; checkout: CheckoutRow };

const centralKey = () => process.env.NEXT_PUBLIC_MP_PUBLIC_KEY ?? '';

// Decide (uma vez, antes do pagamento começar) se a compra é cobrada na conta da loja
// (split) ou na conta central da Artenós. A decisão fica gravada na compra, para o
// formulário de cartão (que usa a chave pública de quem recebe) e a cobrança combinarem.
export async function resolvePaymentRoute(checkout: CheckoutRow): Promise<PaymentRoute> {
  let row = checkout;
  // Split desligado: modo central sem gravar nada (funciona mesmo antes da migração 20261118).
  if (!row.payment_mode && !splitEnabled()) {
    return { mode: 'central', publicKey: centralKey(), accessToken: undefined, applicationFee: null, checkout: row };
  }
  if (!row.payment_mode && row.status === 'pending' && !row.payment_started_at) {
    let mode: 'central' | 'split' = 'central';
    let collector: string | null = null;
    let mpUserId: string | null = null;
    {
      const { data: items } = await getSupabaseAdmin().from('checkout_items')
        .select('artisan_id').eq('checkout_id', row.id);
      const sellers = [...new Set((items ?? []).map((item) => item.artisan_id as string))];
      if (sellers.length === 1) {
        const account = await getActiveAccount(sellers[0]);
        if (account) {
          mode = 'split';
          collector = account.artisanId;
          mpUserId = account.mpUserId;
        }
      }
    }
    const { data, error } = await getSupabaseAdmin().rpc('set_checkout_payment_mode', {
      p_checkout_id: row.id, p_mode: mode, p_collector: collector, p_mp_user_id: mpUserId,
    });
    if (error) throw new Error(error.message);
    row = data as CheckoutRow;
  }

  if (row.payment_mode === 'split' && row.collector_artisan_id) {
    const account = await getActiveAccount(row.collector_artisan_id);
    if (!account) {
      throw new Error('A loja desconectou a conta do Mercado Pago. Cancele esta compra e faça uma nova.');
    }
    return {
      mode: 'split', publicKey: account.publicKey, accessToken: account.accessToken,
      applicationFee: Number(row.application_fee ?? 0), checkout: row,
    };
  }
  return { mode: 'central', publicKey: centralKey(), accessToken: undefined, applicationFee: null, checkout: row };
}
