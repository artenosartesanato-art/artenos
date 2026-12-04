import { NextResponse } from "next/server";
import { getSupabaseAdmin, getUserFromRequest } from "@/lib/supabase-admin";
import { cancelPayment, findPaymentByReference, getPayment, MpError, type MpPayment } from "@/lib/mercadopago";
import { accessTokenForCheckout } from "@/lib/seller-accounts";
import { reconcilePayment } from "@/lib/payments";
import { sameOrigin } from "@/lib/request-guard";

export const runtime = "nodejs";

type Admin = ReturnType<typeof getSupabaseAdmin>;

// "Cancelar e tirar do carrinho": remove do carrinho só as peças desta compra
// (mesma peça e mesma opção). Falhar aqui não desfaz o cancelamento.
async function removeCheckoutItemsFromCart(admin: Admin, clientId: string, checkoutId: string) {
  const { data: items, error } = await admin.from("checkout_items").select("product_id, variant_id").eq("checkout_id", checkoutId);
  if (error) throw error;
  for (const item of items ?? []) {
    let query = admin.from("cart_items").delete().eq("client_id", clientId).eq("product_id", item.product_id);
    query = item.variant_id ? query.eq("variant_id", item.variant_id) : query.is("variant_id", null);
    const { error: deleteError } = await query;
    if (deleteError) throw deleteError;
  }
}

async function cancelled(admin: Admin, clientId: string, checkoutId: string, keepInCart: boolean, source: string | null) {
  // "Comprar agora" não passa pelo carrinho: cancelar nunca mexe nele (a mesma peça
  // pode estar no carrinho por escolha da pessoa).
  if (source === "buy_now") return NextResponse.json({ cancelled: true, source: "buy_now" });
  if (keepInCart) return NextResponse.json({ cancelled: true, keptInCart: true });
  try {
    await removeCheckoutItemsFromCart(admin, clientId, checkoutId);
    return NextResponse.json({ cancelled: true, keptInCart: false });
  } catch (cartError) {
    console.error("[cancelar] compra cancelada, mas as peças não saíram do carrinho:", cartError);
    return NextResponse.json({ cancelled: true, keptInCart: true, cartError: true });
  }
}

export async function POST(request: Request) {
  // Só aceita chamadas da própria página (proteção contra CSRF).
  if (!sameOrigin(request)) return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const user = await getUserFromRequest(request);
    if (!user) return NextResponse.json({ error: "Sua sessão terminou. Entre de novo na sua conta para cancelar a compra." }, { status: 401 });
    const { checkoutId, keepInCart: keepRaw } = await request.json();
    // Padrão: as peças continuam no carrinho (como antes); a tela pergunta antes de cancelar.
    const keepInCart = keepRaw !== false;
    if (typeof checkoutId !== "string" || !/^[0-9a-f-]{36}$/i.test(checkoutId))
      return NextResponse.json({ error: "Compra inválida." }, { status: 400 });
    const admin = getSupabaseAdmin();
    const { data: checkout } = await admin.from("checkouts").select("*").eq("id", checkoutId).single();
    if (!checkout || checkout.client_id !== user.id)
      return NextResponse.json({ error: "Esta compra não foi encontrada na sua conta. Confira se entrou com o mesmo e-mail usado no carrinho." }, { status: 404 });
    if (checkout.status === "cancelled") return cancelled(admin, user.id, checkoutId, keepInCart, checkout.source ?? null);
    if (!["pending", "awaiting_payment"].includes(checkout.status))
      return NextResponse.json({ error: "Esta compra já foi paga, então não dá para cancelar por aqui. Peça o cancelamento em Pedidos." }, { status: 409 });

    let missingInAccount = false;
    if (checkout.payment_started_at) {
      let payment: MpPayment | null;
      const token = await accessTokenForCheckout(checkout);
      try {
        payment = checkout.mp_payment_id
          ? await getPayment(checkout.mp_payment_id, token)
          : await findPaymentByReference(checkout.id, token);
      } catch (lookupError) {
        // 404 com id conhecido: o pagamento não existe na conta das credenciais atuais
        // (ex.: Pix gerado com as chaves de teste e depois trocadas pelas de produção).
        // Nada pode ser cobrado nesta conta, então a compra pode ser liberada.
        if (!(lookupError instanceof MpError && lookupError.status === 404 && checkout.mp_payment_id)) throw lookupError;
        console.error("[cancelar] pagamento não encontrado na conta atual; liberando a compra", checkout.id, checkout.mp_payment_id);
        payment = null;
        missingInAccount = true;
      }
      if (!payment && !missingInAccount) {
        return NextResponse.json({ error: "O Mercado Pago ainda não confirmou se a cobrança foi feita. Toque em Atualizar status em instantes; só cancelamos depois dessa confirmação." }, { status: 409 });
      }
      if (payment && payment.status === "approved") {
        await reconcilePayment(payment);
        return NextResponse.json({ error: "O pagamento acabou de ser aprovado, então a compra não foi cancelada. Acompanhe em Pedidos." }, { status: 409 });
      }
      if (payment) {
        const cancelled = payment.status === "cancelled" || payment.status === "rejected"
          ? payment
          : await cancelPayment(payment.id, token);
        await reconcilePayment(cancelled);
        if (!["cancelled", "rejected"].includes(cancelled.status))
          return NextResponse.json({ error: "O Mercado Pago ainda não confirmou o cancelamento. Toque em Atualizar status em instantes." }, { status: 409 });
      }
    }
    // RPC revalida sob lock: não cancela se outra aba acabou de iniciar pagamento.
    const { error } = await admin.rpc("cancel_reserved_checkout", missingInAccount
      ? { p_checkout_id: checkoutId, p_provider_confirmed: true }
      : { p_checkout_id: checkoutId });
    if (error) throw error;
    return cancelled(admin, user.id, checkoutId, keepInCart, checkout.source ?? null);
  } catch (error) {
    console.error("[cancelar] falha ao cancelar compra:", error);
    return NextResponse.json({ error: "Não conseguimos confirmar o cancelamento com o Mercado Pago agora. Toque em Atualizar status e tente de novo." }, { status: 409 });
  }
}
