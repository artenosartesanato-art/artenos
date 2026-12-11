import { NextResponse } from 'next/server';
import { cronAuthorized } from '../../../../lib/cron-auth';
import { getSupabaseAdmin } from '../../../../lib/supabase-admin';
import { sendReviewReminders } from '../../../../lib/review-reminders';
import { refreshExpiringAccounts } from '../../../../lib/seller-accounts';
import { refreshExpiringShippingAccounts } from '../../../../lib/melhor-envio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Apaga registros vencidos: acessos com mais de 12 meses, tentativas
// bloqueadas no chat com mais de 6 meses e contadores de limite antigos.
// Também envia os pedidos de avaliação (pedidos entregues há 3+ dias), que não
// tinham agendamento próprio. Rode uma vez por dia (vercel.json).
// Authorization: Bearer <CRON_SECRET>.
async function handle(request: Request) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }
  // Lembretes primeiro e independentes: uma falha na limpeza não impede os avisos.
  const reviews = await sendReviewReminders().catch((reviewError) => {
    console.error('[manutencao] lembretes de avaliação:', reviewError);
    return null;
  });
  // Renova os tokens do Mercado Pago das lojas conectadas (split) antes de vencerem.
  const sellerTokens = await refreshExpiringAccounts().catch((tokenError) => {
    console.error('[manutencao] tokens do Mercado Pago:', tokenError);
    return null;
  });
  // Renova a conexão das lojas com o Melhor Envio (etiquetas) antes de vencer (~30 dias).
  const shippingTokens = await refreshExpiringShippingAccounts().catch((tokenError) => {
    console.error('[manutencao] tokens do Melhor Envio:', tokenError);
    return null;
  });
  const { data, error } = await getSupabaseAdmin().rpc('purge_expired_records');
  if (error) {
    console.error('[manutencao]', error.message);
    return NextResponse.json({ error: 'Falha na limpeza.', reviews, sellerTokens, shippingTokens }, { status: 500 });
  }
  return NextResponse.json({ removed: data, reviews, sellerTokens, shippingTokens });
}

export const GET = handle;
export const POST = handle;
