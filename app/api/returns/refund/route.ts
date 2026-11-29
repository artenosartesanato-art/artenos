import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromRequest } from '@/lib/supabase-admin';
import { sameOrigin } from '@/lib/request-guard';
import { MpError, refundPayment } from '@/lib/mercadopago';
import { getActiveAccount } from '@/lib/seller-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RefundContext = {
  return_id: string; order_id: string; checkout_id: string; mp_payment_id: string | null;
  payment_mode: string | null; collector_artisan_id: string | null; amount: number | string;
  allowed: boolean; reason: string | null;
};

// Reembolso de uma devolução/cancelamento pelo Mercado Pago.
// Pode chamar: a loja (cancelamento aceito ou peça devolvida recebida) ou a administração.
// O valor é o total do pedido da loja (peças + frete), conferido no banco.
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Origem não permitida.' }, { status: 403 });
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Faça login.' }, { status: 401 });

  let returnId = '';
  try {
    const body = (await request.json()) as { returnId?: unknown };
    returnId = typeof body.returnId === 'string' ? body.returnId : '';
  } catch {
    // corpo inválido
  }
  if (!/^[0-9a-f-]{36}$/i.test(returnId)) return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data, error } = await admin.rpc('return_refund_context', { p_id: returnId, p_actor: user.id });
  if (error) return NextResponse.json({ error: error.message }, { status: 404 });
  const context = (Array.isArray(data) ? data[0] : data) as RefundContext | null;
  if (!context?.allowed || !context.mp_payment_id) {
    return NextResponse.json({ error: context?.reason ?? 'Não é possível reembolsar agora.' }, { status: 403 });
  }

  const amount = Number(context.amount);
  try {
    let token: string | undefined;
    if (context.payment_mode === 'split' && context.collector_artisan_id) {
      const account = await getActiveAccount(context.collector_artisan_id);
      if (!account) throw new Error('A loja desconectou o Mercado Pago: o reembolso precisa ser feito pelo painel do Mercado Pago da loja.');
      token = account.accessToken;
    }
    const refund = await refundPayment(context.mp_payment_id, amount, `return-${context.return_id}`, token);
    const { error: saveError } = await admin.rpc('complete_return_refund', {
      p_id: context.return_id, p_ok: true, p_reference: String(refund.id), p_amount: amount, p_error: null,
    });
    if (saveError) {
      console.error('[devolucao] reembolso feito, mas não registrado:', context.return_id, saveError.message);
      return NextResponse.json({ error: 'Reembolso feito no Mercado Pago, mas não foi registrado. Avise o suporte.' }, { status: 500 });
    }
    return NextResponse.json({ refunded: true, amount });
  } catch (refundError) {
    const message = refundError instanceof Error ? refundError.message : 'Erro no reembolso.';
    console.error('[devolucao] reembolso recusado:', context.return_id,
      refundError instanceof MpError ? JSON.stringify(refundError.body) : message);
    await admin.rpc('complete_return_refund', {
      p_id: context.return_id, p_ok: false, p_reference: null, p_amount: amount, p_error: message,
    });
    return NextResponse.json({ error: `O Mercado Pago não concluiu o reembolso: ${message}` }, { status: 502 });
  }
}
