import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromRequest } from '@/lib/supabase-admin';
import { sameOrigin } from '@/lib/request-guard';
import {
  getShippingAccount, MelhorEnvioError, meBalance, meFetch, meOAuthConfigured, meSandbox, saveSender,
} from '@/lib/melhor-envio';
import {
  buildCartPayload, buildQuotePayload, CORREIOS_COMPANY_ID, invoiceKeyFromXml, maskDocument, normalizeAddress,
  onlyDigits, parseAgencies, parseLabelForm, parseQuoteOptions, parseTracking, suggestVolume, trackingUrlFor,
  type LabelAddress,
} from '@/lib/shipping-label';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Etiqueta de envio pelo Melhor Envio da loja (docs/ETIQUETAS-MELHOR-ENVIO.md).
//   GET  ?orderId=…  dados para preencher o formulário (remetente, destinatário, caixa sugerida)
//   POST { orderId, action }:
//     quote    → preços da caixa informada (com o token da loja)
//     agencies → agências da transportadora (algumas pedem onde a loja vai postar)
//     buy      → carrinho → pagamento com o saldo da loja → gerar → rastreio no pedido
//     print    → link do PDF da etiqueta
//     refresh  → busca de novo o código de rastreio
//     cancel   → cancela (o Melhor Envio devolve o valor à carteira da loja)
// O navegador nunca envia CPF, telefone ou e-mail do cliente: o servidor lê do cadastro.

type OrderRow = {
  id: string; order_code: string; artisan_id: string; client_id: string; status: string;
  payment_status: string | null; shipping_provider: string | null; shipping_service_id: number | null;
  shipping_service_name: string | null; shipping_company: string | null; shipping_amount: number | string | null;
  subtotal: number | string | null; recipient_name: string | null; shipping_cep: string | null;
  shipping_address: string | null; shipping_number: string | null; shipping_complement: string | null;
  shipping_city: string | null; shipping_state: string | null; tracking_code: string | null;
  tracking_url: string | null; carrier: string | null; nf_xml?: string | null;
};

type LabelRow = {
  id: string; order_id: string; artisan_id: string; status: 'draft' | 'cart' | 'paid' | 'generated' | 'canceled';
  me_order_id: string | null; protocol: string | null; service_id: number | null; service_name: string | null;
  company_name: string | null; price: number | string | null; declaration: 'content' | 'invoice';
  invoice_key: string | null; sender: Record<string, unknown> | null; recipient: Record<string, unknown> | null;
  volume: Record<string, unknown> | null; tracking_code: string | null; tracking_url: string | null;
  last_error: string | null; locked_until: string | null;
};

const ORDER_COLUMNS = 'id,order_code,artisan_id,client_id,status,payment_status,shipping_provider,shipping_service_id,' +
  'shipping_service_name,shipping_company,shipping_amount,subtotal,recipient_name,shipping_cep,shipping_address,' +
  'shipping_number,shipping_complement,shipping_city,shipping_state,tracking_code,tracking_url,carrier';

// Etiqueta nova só antes do envio (pago, em preparação, ou reenvio depois de problema na entrega).
const BUYABLE_STATUSES = ['payment_confirmed', 'preparing', 'delivery_failed'];

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function publicLabel(label: LabelRow | null) {
  if (!label) return null;
  return {
    status: label.status,
    companyName: label.company_name,
    serviceName: label.service_name,
    price: label.price === null ? null : Number(label.price),
    declaration: label.declaration,
    trackingCode: label.tracking_code,
    trackingUrl: label.tracking_url,
    lastError: label.last_error,
  };
}

async function loadOrder(userId: string, orderId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return null;
  const admin = getSupabaseAdmin();
  const { data } = await admin.from('orders').select(ORDER_COLUMNS).eq('id', orderId).maybeSingle();
  const order = data as OrderRow | null;
  if (!order || order.artisan_id !== userId) return null;
  return order;
}

async function activeLabel(orderId: string) {
  const { data } = await getSupabaseAdmin().from('shipping_labels').select('*')
    .eq('order_id', orderId).neq('status', 'canceled').order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data as LabelRow | null;
}

function orderProblem(order: OrderRow) {
  if (order.shipping_provider === 'retirada') return 'Este pedido é de retirada na loja: não precisa de etiqueta.';
  if (order.payment_status !== 'paid') return 'A etiqueta fica disponível depois que o pagamento é confirmado.';
  if (!BUYABLE_STATUSES.includes(order.status)) return 'Este pedido já foi enviado, entregue ou cancelado.';
  return null;
}

async function viaCep(cep: string) {
  if (!/^\d{8}$/.test(cep)) return null;
  try {
    const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(5000), cache: 'no-store' });
    const body = (await response.json()) as { bairro?: string; logradouro?: string; localidade?: string; uf?: string; erro?: boolean };
    return body.erro ? null : body;
  } catch {
    return null;
  }
}

async function senderPrefill(artisanId: string, saved: Record<string, unknown> | null): Promise<LabelAddress> {
  const admin = getSupabaseAdmin();
  const [{ data: profile }, { data: fiscal }, { data: settings }] = await Promise.all([
    admin.from('profiles').select('full_name,store_name,document,phone,email,cep,address,address_number,city,state').eq('id', artisanId).maybeSingle(),
    admin.from('seller_fiscal_profiles').select('*').eq('artisan_id', artisanId).maybeSingle(),
    admin.from('artisan_store_settings').select('shipping_origin_cep').eq('artisan_id', artisanId).maybeSingle(),
  ]);
  const base = {
    phone: profile?.phone, email: profile?.email,
  };
  let sender: LabelAddress;
  if (saved) {
    sender = normalizeAddress({ ...base, ...saved });
  } else if (fiscal) {
    sender = normalizeAddress({
      ...base, name: fiscal.legal_name, document: fiscal.document, cep: fiscal.cep, street: fiscal.street,
      number: fiscal.number, complement: fiscal.complement, district: fiscal.district, city: fiscal.city,
      state: fiscal.state, stateRegister: fiscal.state_registration === 'ISENTO' ? '' : fiscal.state_registration,
    });
  } else {
    sender = normalizeAddress({
      ...base, name: profile?.full_name, document: profile?.document,
      cep: onlyDigits(settings?.shipping_origin_cep) || profile?.cep, street: profile?.address,
      number: profile?.address_number, city: profile?.city, state: profile?.state,
    });
  }
  if (!sender.district) {
    const found = await viaCep(sender.cep);
    if (found?.bairro) sender.district = found.bairro.slice(0, 80);
  }
  return sender;
}

async function clientContact(clientId: string) {
  const { data } = await getSupabaseAdmin().from('profiles').select('document,phone,email').eq('id', clientId).maybeSingle();
  return { document: onlyDigits(data?.document), phone: onlyDigits(data?.phone), email: String(data?.email ?? '') };
}

async function orderItems(orderId: string) {
  const admin = getSupabaseAdmin();
  const { data: items } = await admin.from('order_items').select('product_id,product_name,quantity,unit_price').eq('order_id', orderId);
  const rows = (items ?? []) as { product_id: string | null; product_name: string; quantity: number; unit_price: number | string }[];
  const ids = [...new Set(rows.map((row) => row.product_id).filter(Boolean))] as string[];
  const { data: products } = ids.length
    ? await admin.from('products').select('id,shipping_weight_grams,shipping_height_cm,shipping_width_cm,shipping_length_cm,shipping_package_count').in('id', ids)
    : { data: [] };
  const byId = new Map(((products ?? []) as { id: string }[]).map((product) => [product.id, product as unknown as Record<string, number | null>]));
  const volume = suggestVolume(rows.map((row) => {
    const product = row.product_id ? byId.get(row.product_id) : undefined;
    return {
      quantity: row.quantity,
      weight_grams: product?.shipping_weight_grams ?? null,
      height_cm: product?.shipping_height_cm ?? null,
      width_cm: product?.shipping_width_cm ?? null,
      length_cm: product?.shipping_length_cm ?? null,
      package_count: product?.shipping_package_count ?? null,
    };
  }));
  return {
    items: rows.map((row) => ({ name: row.product_name, quantity: row.quantity, unitPrice: Number(row.unit_price) })),
    volume,
  };
}

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) return json({ error: 'Sua sessão terminou. Entre de novo.' }, 401);
  const orderId = new URL(request.url).searchParams.get('orderId') ?? '';
  const order = await loadOrder(user.id, orderId);
  if (!order) return json({ error: 'Venda não encontrada.' }, 404);

  const account = meOAuthConfigured() ? await getShippingAccount(user.id).catch(() => null) : null;
  const [label, sender, contact, { items, volume }, nf] = await Promise.all([
    activeLabel(order.id),
    senderPrefill(user.id, account?.row.sender ?? null),
    clientContact(order.client_id),
    orderItems(order.id),
    getSupabaseAdmin().from('orders').select('nf_xml').eq('id', order.id).maybeSingle().then(({ data }) => data?.nf_xml as string | null, () => null),
  ]);
  const recipientCep = onlyDigits(order.shipping_cep);
  const savedRecipient = (label?.recipient ?? {}) as Record<string, unknown>;
  const district = String(savedRecipient.district ?? '') || (await viaCep(recipientCep))?.bairro || '';
  const recipient = normalizeAddress({
    name: order.recipient_name, cep: recipientCep, street: order.shipping_address, number: order.shipping_number,
    complement: order.shipping_complement, district, city: order.shipping_city, state: order.shipping_state,
  });

  return json({
    configured: meOAuthConfigured(),
    connected: Boolean(account),
    accountName: account?.row.account_name ?? null,
    balance: account ? await meBalance(account.token) : null,
    sandbox: meSandbox(),
    problem: orderProblem(order),
    order: {
      code: order.order_code,
      status: order.status,
      shippingAmount: Number(order.shipping_amount ?? 0),
      subtotal: Number(order.subtotal ?? 0),
      serviceId: order.shipping_provider === 'melhor_envio' ? order.shipping_service_id : null,
      serviceName: order.shipping_service_name,
      companyName: order.shipping_company,
    },
    label: publicLabel(label),
    sender,
    recipient: { ...recipient, document: '', phone: '', email: '' },
    recipientDocument: maskDocument(contact.document),
    recipientHasPhone: contact.phone.length >= 10,
    volume: (label?.volume as Record<string, number> | null) ?? volume,
    invoiceKey: label?.invoice_key || invoiceKeyFromXml(nf),
    items,
  });
}

async function claim(labelId: string) {
  const now = new Date();
  const { data } = await getSupabaseAdmin().from('shipping_labels')
    .update({ locked_until: new Date(now.getTime() + 90_000).toISOString() })
    .eq('id', labelId)
    .or(`locked_until.is.null,locked_until.lt."${now.toISOString()}"`)
    .select('*').maybeSingle();
  return data as LabelRow | null;
}

async function updateLabel(id: string, patch: Record<string, unknown>) {
  const { data, error } = await getSupabaseAdmin().from('shipping_labels')
    .update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select('*').single();
  if (error) throw new Error(error.message);
  return data as LabelRow;
}

async function labelForBuy(order: OrderRow) {
  const existing = await activeLabel(order.id);
  if (existing) return existing;
  const { data, error } = await getSupabaseAdmin().from('shipping_labels')
    .insert({ order_id: order.id, artisan_id: order.artisan_id, status: 'draft' }).select('*').single();
  if (error) {
    // Outro clique criou ao mesmo tempo (índice único por pedido): usa a dele.
    const again = await activeLabel(order.id);
    if (again) return again;
    throw new Error(error.message);
  }
  return data as LabelRow;
}

// Grava o rastreio na etiqueta e no pedido (sem apagar um código que a loja digitou para outro envio).
async function syncTracking(token: string, label: LabelRow, order: OrderRow) {
  if (!label.me_order_id) return label;
  const body = await meFetch(token, '/api/v2/me/shipment/tracking', { method: 'POST', body: { orders: [label.me_order_id] } })
    .catch(() => null);
  const tracking = parseTracking(body, label.me_order_id);
  if (!tracking.code || tracking.code === label.tracking_code) return label;
  const url = trackingUrlFor(tracking.code);
  const updated = await updateLabel(label.id, { tracking_code: tracking.code, tracking_url: url });
  if (!order.tracking_code || order.tracking_code === label.tracking_code) {
    const carrier = [label.company_name, label.service_name].filter(Boolean).join(' - ') || order.carrier;
    const { error } = await getSupabaseAdmin().from('orders')
      .update({ tracking_code: tracking.code, tracking_url: url, carrier, updated_at: new Date().toISOString() })
      .eq('id', order.id);
    if (error) console.error('[etiqueta] não foi possível gravar o rastreio no pedido', order.id, error.message);
  }
  return updated;
}

async function printUrl(token: string, label: LabelRow) {
  const body = await meFetch<{ url?: string }>(token, '/api/v2/me/shipment/print', {
    method: 'POST', body: { mode: 'public', orders: [label.me_order_id] },
  });
  if (!body?.url) throw new MelhorEnvioError('O Melhor Envio não devolveu o link da etiqueta. Tente imprimir de novo.', 502);
  return body.url;
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: 'Origem não permitida.' }, 403);
  const user = await getUserFromRequest(request);
  if (!user) return json({ error: 'Sua sessão terminou. Entre de novo.' }, 401);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const order = await loadOrder(user.id, String(body.orderId ?? ''));
  if (!order) return json({ error: 'Venda não encontrada.' }, 404);
  if (!meOAuthConfigured()) return json({ error: 'A geração de etiquetas ainda não foi ativada pela Artenós. Envie por fora e informe o rastreio na venda.' }, 503);
  const account = await getShippingAccount(user.id).catch(() => null);
  if (!account) return json({ error: 'Conecte o seu Melhor Envio em Envios e etiquetas para gerar etiquetas pelo site.' }, 409);
  const { token } = account;
  const action = String(body.action ?? '');

  try {
    if (action === 'quote') {
      const sender = normalizeAddress(body.sender as Record<string, unknown>);
      const recipient = normalizeAddress(body.recipient as Record<string, unknown>);
      const volume = body.volume as Record<string, number>;
      if (!/^\d{8}$/.test(sender.cep) || !/^\d{8}$/.test(recipient.cep)) return json({ error: 'Confira os CEPs do remetente e do destinatário.' }, 400);
      const quote = await meFetch(token, '/api/v2/me/shipment/calculate', {
        method: 'POST',
        body: buildQuotePayload({
          sender, recipient,
          volume: { height: Number(volume?.height), width: Number(volume?.width), length: Number(volume?.length), weight: Number(volume?.weight) },
        }, Number(order.subtotal ?? 0)),
      });
      const options = parseQuoteOptions(quote);
      if (options.length === 0) return json({ error: 'Nenhuma transportadora atende esta caixa nesta rota. Confira medidas e peso.' }, 422);
      return json({ options });
    }

    if (action === 'agencies') {
      const companyId = Math.trunc(Number(body.companyId));
      if (!(companyId > 0) || companyId === CORREIOS_COMPANY_ID) return json({ agencies: [] });
      const sender = normalizeAddress(body.sender as Record<string, unknown>);
      const params = new URLSearchParams({ company: String(companyId), country: 'BR', state: sender.state, city: sender.city });
      const agencies = await meFetch(token, `/api/v2/me/shipment/agencies?${params}`).catch(() => []);
      return json({ agencies: parseAgencies(agencies) });
    }

    let label = await activeLabel(order.id);

    if (action === 'print' || action === 'refresh') {
      if (!label || label.status !== 'generated') return json({ error: 'Esta venda ainda não tem etiqueta gerada.' }, 409);
      label = await syncTracking(token, label, order);
      if (action === 'refresh') return json({ label: publicLabel(label) });
      return json({ label: publicLabel(label), printUrl: await printUrl(token, label) });
    }

    if (action === 'cancel') {
      if (!label) return json({ error: 'Não há etiqueta ativa nesta venda.' }, 409);
      const claimed = await claim(label.id);
      if (!claimed) return json({ error: 'A etiqueta está sendo processada. Aguarde um minuto.' }, 409);
      try {
        if (claimed.me_order_id && claimed.status === 'cart') {
          await meFetch(token, `/api/v2/me/cart/${encodeURIComponent(claimed.me_order_id)}`, { method: 'DELETE' }).catch(() => null);
        } else if (claimed.me_order_id && (claimed.status === 'paid' || claimed.status === 'generated')) {
          await meFetch(token, '/api/v2/me/shipment/cancel', {
            method: 'POST',
            body: { order: { id: claimed.me_order_id, reason_id: '2', description: 'Cancelada pela loja na Artenós' } },
          });
        }
      } catch (cancelError) {
        await updateLabel(claimed.id, { locked_until: null, last_error: (cancelError as Error).message });
        throw cancelError;
      }
      await updateLabel(claimed.id, { status: 'canceled', canceled_at: new Date().toISOString(), locked_until: null, last_error: null });
      if (claimed.tracking_code && order.tracking_code === claimed.tracking_code && BUYABLE_STATUSES.includes(order.status)) {
        await getSupabaseAdmin().from('orders')
          .update({ tracking_code: null, tracking_url: null, updated_at: new Date().toISOString() }).eq('id', order.id);
      }
      return json({ label: null, message: claimed.status === 'cart' || claimed.status === 'draft'
        ? 'Etiqueta descartada. Nada foi cobrado.'
        : 'Etiqueta cancelada. O Melhor Envio devolve o valor à sua carteira depois de analisar o cancelamento.' });
    }

    if (action !== 'buy') return json({ error: 'Ação desconhecida.' }, 400);

    if (!label || label.status !== 'generated') {
      const problem = orderProblem(order);
      if (problem) return json({ error: problem }, 409);
    }
    label = await labelForBuy(order);
    const claimed = await claim(label.id);
    if (!claimed) return json({ error: 'Já estamos gerando esta etiqueta. Aguarde um minuto e atualize a página.' }, 409);
    label = claimed;

    try {
      // 1) Carrinho do Melhor Envio (refeito enquanto não foi pago, para valer o que a loja preencheu).
      if (label.status === 'draft' || label.status === 'cart') {
        const parsed = parseLabelForm(body);
        if (!parsed.form) {
          await updateLabel(label.id, { locked_until: null });
          return json({ error: parsed.error }, 400);
        }
        const form = parsed.form;
        const contact = await clientContact(order.client_id);
        form.recipient.document = contact.document;
        form.recipient.phone = contact.phone;
        form.recipient.email = contact.email;
        const { items } = await orderItems(order.id);
        if (label.status === 'cart' && label.me_order_id) {
          await meFetch(token, `/api/v2/me/cart/${encodeURIComponent(label.me_order_id)}`, { method: 'DELETE' }).catch(() => null);
        }
        const cart = await meFetch<{ id?: string; protocol?: string; price?: number | string; service_id?: number }>(token, '/api/v2/me/cart', {
          method: 'POST',
          body: buildCartPayload({ form, items, insuranceValue: Number(order.subtotal ?? 0), orderCode: order.order_code }),
        });
        if (!cart?.id) throw new MelhorEnvioError('O Melhor Envio não confirmou a etiqueta no carrinho. Tente de novo.', 502);
        const { document: senderDocument, ...senderToSave } = form.sender;
        label = await updateLabel(label.id, {
          status: 'cart',
          me_order_id: String(cart.id),
          protocol: cart.protocol ?? null,
          price: Number.isFinite(Number(cart.price)) ? Number(cart.price) : null,
          service_id: form.serviceId,
          service_name: String(body.serviceName ?? '').slice(0, 80) || null,
          company_name: String(body.companyName ?? '').slice(0, 80) || null,
          declaration: form.declaration,
          invoice_key: form.invoiceKey || null,
          sender: { ...senderToSave, document: senderDocument },
          recipient: { ...form.recipient, document: null, phone: null, email: null },
          volume: form.volume,
          last_error: null,
        });
        await saveSender(user.id, { ...senderToSave, document: senderDocument }).catch(() => null);
      }

      // 2) Pagamento com o saldo da carteira da loja.
      if (label.status === 'cart') {
        await meFetch(token, '/api/v2/me/shipment/checkout', { method: 'POST', body: { orders: [label.me_order_id] } });
        label = await updateLabel(label.id, { status: 'paid', paid_at: new Date().toISOString(), last_error: null });
      }

      // 3) Gerar a etiqueta.
      if (label.status === 'paid') {
        const generated = await meFetch<Record<string, { status?: boolean; message?: string }>>(token, '/api/v2/me/shipment/generate', {
          method: 'POST', body: { orders: [label.me_order_id] },
        });
        const result = generated?.[label.me_order_id ?? ''];
        if (result && result.status === false) {
          throw new MelhorEnvioError(`O Melhor Envio não gerou a etiqueta: ${result.message ?? 'tente de novo em alguns minutos'}.`, 422);
        }
        label = await updateLabel(label.id, { status: 'generated', generated_at: new Date().toISOString(), last_error: null });
      }

      // 4) Rastreio no pedido e link para imprimir.
      label = await syncTracking(token, label, order);
      const url = await printUrl(token, label).catch(() => null);
      label = await updateLabel(label.id, { locked_until: null });
      return json({ label: publicLabel(label), printUrl: url });
    } catch (stepError) {
      const message = stepError instanceof Error ? stepError.message : 'Não foi possível gerar a etiqueta.';
      label = await updateLabel(label.id, { locked_until: null, last_error: message.slice(0, 400) }).catch(() => label);
      return json({ error: message, label: publicLabel(label) }, stepError instanceof MelhorEnvioError ? 422 : 500);
    }
  } catch (error) {
    if (error instanceof MelhorEnvioError) return json({ error: error.message }, 422);
    console.error('[etiqueta]', order.id, error);
    return json({ error: 'Não foi possível falar com o Melhor Envio agora. Tente de novo em alguns minutos.' }, 500);
  }
}
