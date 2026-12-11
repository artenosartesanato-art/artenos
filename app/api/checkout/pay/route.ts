import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromRequest } from '../../../../lib/supabase-admin';
import { createPayment, MpError } from '../../../../lib/mercadopago';
import { reconcilePayment } from '../../../../lib/payments';
import { clientIp, sameOrigin } from '../../../../lib/request-guard';
import { paymentAttemptAllowed } from '../../../../lib/payment-rate-limit';
import { resolvePaymentRoute, type PaymentRoute } from '../../../../lib/checkout-mode';
import { markSplitBlocked } from '../../../../lib/seller-accounts';
import { describeProviderError, providerErrorDetail } from '../../../../lib/payment-messages';
import { recordProviderError } from '../../../../lib/payment-errors';
import { pickPayerEmail } from '../../../../lib/payment-payer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_INSTALLMENTS = 12;

type PayBody = { checkoutId?: unknown; formData?: unknown; deviceId?: unknown; publicKey?: unknown };

// Recebe os dados do Payment Brick (token do cartão ou Pix) e cria o pagamento no Mercado Pago.
// O VALOR vem do banco (checkouts.total_amount), nunca do navegador.
export async function POST(request: Request) {
  // Só aceita chamadas da própria página (proteção contra CSRF).
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Origem não permitida.' }, { status: 403 });
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Sua sessão terminou. Entre de novo na sua conta para concluir o pagamento.' }, { status: 401 });

  let body: PayBody;
  let attemptId: string | null = null;
  try {
    body = (await request.json()) as PayBody;
  } catch {
    return NextResponse.json({ error: 'Os dados do pagamento chegaram incompletos. Atualize a página e tente de novo.' }, { status: 400 });
  }

  const checkoutId = typeof body.checkoutId === 'string' ? body.checkoutId : '';
  const formData =
    body.formData && typeof body.formData === 'object' ? (body.formData as Record<string, unknown>) : null;
  if (!UUID_RE.test(checkoutId) || !formData) {
    return NextResponse.json({ error: 'Os dados do pagamento chegaram incompletos. Atualize a página e tente de novo.' }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { data: checkout } = await admin.from('checkouts').select('*').eq('id', checkoutId).maybeSingle();
  if (!checkout || checkout.client_id !== user.id) {
    return NextResponse.json({ error: 'Esta compra não foi encontrada na sua conta. Confira se entrou com o mesmo e-mail usado no carrinho.' }, { status: 404 });
  }
  if (checkout.status === 'approved') {
    return NextResponse.json({ status: 'approved', checkoutStatus: 'approved' });
  }
  if (checkout.status === 'cancelled' || checkout.status === 'refunded') {
    return NextResponse.json({ error: 'Esta compra foi cancelada e não pode mais ser paga. Volte ao carrinho para fazer uma nova.' }, { status: 409 });
  }
  if (checkout.status === 'awaiting_payment') {
    // Já existe um pagamento em andamento (ex.: Pix gerado). Não cria outro.
    return NextResponse.json({ status: 'pending', checkoutStatus: 'awaiting_payment' });
  }
  if (checkout.integration_version !== 2) {
    return NextResponse.json({ error: 'Esta compra é de uma versão antiga do site e não pode ser paga. Cancele e faça a compra de novo pelo carrinho.' }, { status: 409 });
  }

  // Split (conta da loja) ou central (conta da Artenós): decidido uma vez e gravado na compra.
  let route: PaymentRoute;
  try {
    route = await resolvePaymentRoute(checkout);
  } catch (routeError) {
    console.error('[pagamentos] não foi possível definir quem recebe:', routeError);
    const known = routeError instanceof Error && /^A loja /.test(routeError.message);
    return NextResponse.json({
      error: known ? (routeError as Error).message
        : 'Não conseguimos preparar o pagamento desta loja agora, e nada foi cobrado. Tente de novo em instantes.',
    }, { status: 409 });
  }

  // Só Pix e cartão. O Brick já é configurado assim, e aqui o servidor garante.
  const paymentMethodId = typeof formData.payment_method_id === 'string' ? formData.payment_method_id : '';
  const cardToken = typeof formData.token === 'string' ? formData.token : '';
  const isPix = paymentMethodId === 'pix';
  const isCard = cardToken.length > 0 && paymentMethodId.length > 0 && !isPix;
  if (!isPix && !isCard) {
    return NextResponse.json({ error: 'Esta forma de pagamento não é aceita na Artenós. Escolha Pix ou cartão de crédito.' }, { status: 400 });
  }

  // O cartão é criptografado com a chave de quem recebe. Se o recebimento mudou depois que o
  // formulário abriu, o cartão precisa ser preenchido de novo com a chave certa.
  const clientKey = typeof body.publicKey === 'string' ? body.publicKey : '';
  if (isCard && clientKey && clientKey !== route.publicKey) {
    return NextResponse.json({
      code: 'route_changed',
      error: 'A forma de recebimento desta loja foi atualizada e nada foi cobrado. Preencha o cartão de novo e toque em Pagar.',
    }, { status: 409 });
  }

  // Parcelas escolhidas no Brick (cartão). O Mercado Pago ainda valida se a opção existe para o cartão/valor.
  const installments = Number(formData.installments ?? 1);
  if (isCard && (!Number.isInteger(installments) || installments < 1 || installments > MAX_INSTALLMENTS)) {
    return NextResponse.json({ error: `Escolha de 1 a ${MAX_INSTALLMENTS} parcelas para pagar no cartão.` }, { status: 400 });
  }

  const [{ data: profile }, { data: items }] = await Promise.all([
    admin.from('profiles').select('full_name, document').eq('id', user.id).maybeSingle(),
    admin.from('checkout_items').select('product_id, product_name, unit_price, quantity, artisan_id').eq('checkout_id', checkoutId),
  ]);

  const document = String(profile?.document ?? '').replace(/\D/g, '');
  const [firstName, ...lastNames] = String(profile?.full_name ?? '').trim().split(/\s+/);

  // E-mail digitado no formulário do Mercado Pago (ou, sem ele, o da conta).
  const payerEmail = pickPayerEmail(formData, user.email);
  if (!payerEmail) {
    return NextResponse.json({ code: 'payer_data', error: 'Informe um e-mail válido no formulário de pagamento e toque em Pagar de novo. Nada foi cobrado.' }, { status: 400 });
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? '';
  const payload: Record<string, unknown> = {
    transaction_amount: Number(checkout.total_amount),
    description: `Pedido Artenós ${checkoutId.slice(0, 8)}`,
    payment_method_id: paymentMethodId,
    external_reference: checkoutId,
    statement_descriptor: 'ARTENOS',
    payer: {
      email: payerEmail,
      first_name: firstName || undefined,
      last_name: lastNames.join(' ') || undefined,
      identification: document ? { type: document.length === 14 ? 'CNPJ' : 'CPF', number: document } : undefined,
    },
    additional_info: {
      items: (items ?? []).map((item) => ({
        id: String(item.product_id ?? ''),
        title: item.product_name,
        quantity: item.quantity,
        unit_price: Number(item.unit_price),
      })),
    },
  };
  if (route.mode === 'split' && route.applicationFee > 0) {
    // Comissão da Artenós: o Mercado Pago separa na hora e entrega o resto à loja.
    payload.application_fee = route.applicationFee;
  }
  if (isCard) {
    payload.token = cardToken;
    payload.installments = installments;
    if (formData.issuer_id !== undefined && formData.issuer_id !== null && formData.issuer_id !== '') {
      payload.issuer_id = formData.issuer_id;
    }
  }
  // O Mercado Pago só avisa URLs públicas em HTTPS. Em localhost a tela consulta o status sozinha (/api/checkout/sync).
  if (siteUrl.startsWith('https://')) {
    payload.notification_url = `${siteUrl.replace(/\/$/, '')}/api/webhooks/mercadopago`;
  }

  // Limite de tentativas de cobrança por conta e por IP (ver lib/payment-rate-limit.ts).
  if (!(await paymentAttemptAllowed((fn, args) => admin.rpc(fn, args), user.id, clientIp(request)))) {
    return NextResponse.json(
      { error: 'Foram muitas tentativas de pagamento em pouco tempo, então pausamos por segurança. Aguarde 10 minutos e tente de novo.' },
      { status: 429 },
    );
  }

  try {
    const { data: claimedAttempt, error: attemptError } = await admin.rpc('begin_checkout_payment', { p_checkout_id: checkoutId });
    if (attemptError || !claimedAttempt) {
      console.error('[pagamentos] não foi possível iniciar a tentativa:', attemptError?.message);
      const expired = /reserva|expir/i.test(attemptError?.message ?? '');
      return NextResponse.json({
        error: expired
          ? 'A reserva das peças expirou (ela vale 30 minutos) e nada foi cobrado. Toque em Cancelar esta compra e abra o pagamento de novo pelo carrinho.'
          : 'Não conseguimos iniciar o pagamento agora, e nada foi cobrado. Toque em Atualizar status e tente de novo.',
      }, { status: 409 });
    }
    attemptId = String(claimedAttempt);
    payload.metadata = { artenos_attempt_id: attemptId };
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId : undefined;
    const payment = await createPayment(payload, String(attemptId), deviceId, route.accessToken);
    const result = await reconcilePayment(payment);

    return NextResponse.json({
      status: payment.status,
      statusDetail: payment.status_detail ?? null,
      checkoutStatus: result.checkoutStatus ?? checkout.status,
    });
  } catch (error) {
    if (error instanceof MpError) {
      const described = describeProviderError(error, { isPix, reference: checkoutId.slice(0, 8) });
      const creationDefinitelyRejected = [400, 401, 403, 404, 422].includes(error.status);
      // 400/401/403/404/422 são recusas explícitas, sem cobrança criada. Timeout, 429 e 5xx
      // têm resultado incerto: nesses casos mantemos a tentativa para conciliação.
      if (attemptId && creationDefinitelyRejected) {
        const { error: resetError } = await admin.rpc('record_checkout_payment', {
          p_checkout_id: checkoutId, p_attempt_id: attemptId, p_payment_id: null,
          p_status: 'rejected', p_detail: described.code === 'pix_key_missing' ? 'pix_key_not_enabled' : 'invalid_request', p_method: null,
          p_qr: null, p_qr_base64: null, p_expires: null,
        });
        if (resetError) {
          console.error('[pagamentos] não foi possível restaurar a tentativa recusada:', resetError);
          return NextResponse.json({ error: 'O pagamento foi recusado e nada foi cobrado, mas a compra ficou travada. Toque em Atualizar status antes de tentar de novo.' }, { status: 503 });
        }
      }
      console.error('[pagamentos] Mercado Pago recusou a criação do pagamento:', error.status, described.code, JSON.stringify(error.body));
      const detail = providerErrorDetail(error);
      const collector = route.mode === 'split' ? route.checkout.collector_artisan_id : null;
      let action: 'account_blocked' | 'checkout_central' | 'none' = 'none';
      if (described.code === 'split_not_allowed' && collector) {
        // A conta da loja não aceita a comissão: as próximas tentativas vão para a conta da Artenós
        // (repasse por Pix) e a loja vê o aviso para reconectar em Meus repasses.
        await markSplitBlocked(collector, route.checkout.collector_mp_user_id ?? null, `${detail.message} ${detail.cause}`.trim());
        action = 'account_blocked';
      } else if (described.code === 'split_fee_invalid' && collector) {
        // Só o valor da comissão desta compra não foi aceito: ela passa para a conta da Artenós e a
        // conta da loja continua recebendo direto nas próximas vendas.
        const { error: refuseError } = await admin.from('checkouts')
          .update({ split_refused_at: new Date().toISOString() }).eq('id', checkoutId);
        if (refuseError) console.error('[pagamentos] não foi possível tirar a compra do split:', refuseError.message);
        action = 'checkout_central';
      }
      // O motivo original fica no banco (Administração → Repasses), porque os logs da Vercel somem.
      await recordProviderError({
        source: 'payment', checkout_id: checkoutId, artisan_id: route.checkout.collector_artisan_id ?? (items?.[0]?.artisan_id as string | undefined) ?? null,
        payment_mode: route.mode, mp_user_id: route.mode === 'split' ? route.checkout.collector_mp_user_id ?? null : null,
        payment_method: isPix ? 'pix' : paymentMethodId, http_status: error.status, code: described.code, action,
        mp_message: detail.message, mp_cause: detail.cause,
        transaction_amount: Number(checkout.total_amount), application_fee: route.mode === 'split' ? route.applicationFee : null,
      });
      const routeChanged = described.code === 'split_not_allowed' || described.code === 'split_fee_invalid';
      return NextResponse.json({
        code: routeChanged ? 'route_changed' : described.code,
        error: !creationDefinitelyRejected && described.code === 'pix_key_missing'
          ? 'O Pix ficou indisponível e não sabemos se a cobrança foi criada. Toque em Atualizar status antes de tentar outra forma de pagamento.'
          : described.message,
      // Recusa explícita (dado não aceito) é 422; só o resultado incerto (Mercado Pago fora do
      // ar ou demorando) é 502.
      }, { status: creationDefinitelyRejected ? 422 : 502 });
    }
    console.error('[pagamentos] erro inesperado:', error);
    return NextResponse.json({ error: 'Algo deu errado do nosso lado ao enviar o pagamento. Toque em Atualizar status antes de tentar de novo, para não pagar duas vezes.' }, { status: 500 });
  }
}
