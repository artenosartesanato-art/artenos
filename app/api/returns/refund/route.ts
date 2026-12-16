import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromRequest } from '@/lib/supabase-admin';
import { sameOrigin } from '@/lib/request-guard';
import { getPayment, MpError, refundPayment, type MpPayment } from '@/lib/mercadopago';
import { getActiveAccount } from '@/lib/seller-accounts';
import { reconcilePayment } from '@/lib/payments';
import { refundAlreadyInMp } from '@/lib/returns';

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
// Antes de pedir o reembolso, confere no Mercado Pago se ele já não foi feito pelo painel:
// nesse caso só registra (pedido reembolsado, repasse cancelado), sem pedir de novo.

type Admin = ReturnType<typeof getSupabaseAdmin>;

// Reembolsos desta compra que o Artenós já registrou (compra com várias lojas tem um por pedido).
async function recordedRefunds(admin: Admin, checkoutId: string) {
  const { data: orders, error } = await admin.from('orders').select('id').eq('checkout_id', checkoutId);
  if (error) throw new Error(error.message);
  const ids = (orders ?? []).map((order: { id: string }) => order.id);
  if (ids.length === 0) return 0;
  const { data: returns, error: returnsError } = await admin.from('return_requests')
    .select('refund_amount').in('order_id', ids).eq('status', 'refunded');
  if (returnsError) throw new Error(returnsError.message);
  return (returns ?? []).reduce((sum: number, row: { refund_amount: number | string | null }) =>
    sum + Number(row.refund_amount ?? 0), 0);
}

// Pagamento como está agora no Mercado Pago, se o reembolso deste pedido já foi feito por lá.
async function refundedOutside(admin: Admin, context: RefundContext, amount: number, token?: string) {
  try {
    const payment = await getPayment(context.mp_payment_id as string, token);
    const done = refundAlreadyInMp({
      paymentStatus: payment.status,
      refundedInMp: payment.transaction_amount_refunded,
      recordedRefunds: await recordedRefunds(admin, context.checkout_id),
      amount,
    });
    return done ? payment : null;
  } catch (error) {
    // Sem conseguir conferir, segue para o reembolso normal (o Mercado Pago recusa se já foi feito).
    console.error('[devolucao] não foi possível conferir o pagamento:', context.return_id, String(error));
    return null;
  }
}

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
    let sellerMpUserId: string | null = null;
    if (context.payment_mode === 'split' && context.collector_artisan_id) {
      const account = await getActiveAccount(context.collector_artisan_id);
      if (!account) throw new Error('A loja desconectou o Mercado Pago: o reembolso precisa ser feito pelo painel do Mercado Pago da loja.');
      token = account.accessToken;
      sellerMpUserId = account.mpUserId;
    }

    const already: MpPayment | null = await refundedOutside(admin, context, amount, token);
    if (already) {
      // Reembolso total: a compra inteira vira reembolsada, como faria o aviso (webhook) do Mercado Pago.
      if (already.status === 'refunded' || already.status === 'charged_back') {
        await reconcilePayment(already, { fetchedWithSellerMpUserId: sellerMpUserId })
          .catch((e) => console.error('[devolucao] compra não marcada como reembolsada:', context.checkout_id, String(e)));
      }
      const last = already.refunds?.at(-1);
      const { error: saveError } = await admin.rpc('complete_return_refund', {
        p_id: context.return_id, p_ok: true,
        p_reference: `painel-mp-${last?.id ?? already.id}`, p_amount: amount, p_error: null,
      });
      if (saveError) {
        console.error('[devolucao] reembolso do painel não registrado:', context.return_id, saveError.message);
        return NextResponse.json({ error: 'O reembolso já foi feito no Mercado Pago, mas não foi registrado. Avise o suporte.' }, { status: 500 });
      }
      return NextResponse.json({ refunded: true, amount, alreadyInMp: true });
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
