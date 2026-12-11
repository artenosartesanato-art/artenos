import 'server-only';
import { getSupabaseAdmin } from './supabase-admin';

// Grava cada recusa do Mercado Pago no banco (tabela payment_provider_errors, migração 20261211).
// Na Vercel gratuita os logs somem em pouco tempo; aqui o motivo original fica para o admin ver em
// Administração → Repasses → Recusas do Mercado Pago. Nunca derruba o pagamento: se a gravação
// falhar (ex.: migração ainda não rodou), só registra no log.
export type ProviderErrorRow = {
  source: 'payment' | 'connection_test';
  checkout_id?: string | null;
  artisan_id?: string | null;
  payment_mode?: string | null;
  mp_user_id?: string | null;
  payment_method?: string | null;
  http_status?: number | null;
  code: string;
  action?: 'account_blocked' | 'checkout_central' | 'none';
  mp_message?: string | null;
  mp_cause?: string | null;
  transaction_amount?: number | null;
  application_fee?: number | null;
};

export async function recordProviderError(row: ProviderErrorRow) {
  try {
    const { error } = await getSupabaseAdmin().from('payment_provider_errors').insert({
      ...row,
      action: row.action ?? 'none',
      mp_message: row.mp_message?.slice(0, 500) ?? null,
      mp_cause: row.mp_cause?.slice(0, 1000) || null,
    });
    if (error) console.error('[pagamentos] não foi possível gravar a recusa do Mercado Pago:', error.message);
  } catch (error) {
    console.error('[pagamentos] não foi possível gravar a recusa do Mercado Pago:', error);
  }
}
