import { NextResponse } from "next/server";
import { getSupabaseAdmin, getUserFromRequest } from "@/lib/supabase-admin";
import { cancelPayment, findPaymentByReference, getPayment, MpError, type MpPayment } from "@/lib/mercadopago";
import { accessTokenForCheckout } from "@/lib/seller-accounts";
import { reconcilePayment } from "@/lib/payments";
import { sameOrigin } from "@/lib/request-guard";

export const runtime = "nodejs";
export async function POST(request: Request) {
  // Só aceita chamadas da própria página (proteção contra CSRF).
  if (!sameOrigin(request)) return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  try {
    const user = await getUserFromRequest(request);
    if (!user) return NextResponse.json({ error: "Faça login." }, { status: 401 });
    const { checkoutId } = await request.json();
    if (typeof checkoutId !== "string" || !/^[0-9a-f-]{36}$/i.test(checkoutId))
      return NextResponse.json({ error: "Compra inválida." }, { status: 400 });
    const admin = getSupabaseAdmin();
    const { data: checkout } = await admin.from("checkouts").select("*").eq("id", checkoutId).single();
    if (!checkout || checkout.client_id !== user.id)
      return NextResponse.json({ error: "Compra não encontrada." }, { status: 404 });
    if (checkout.status === "cancelled") return NextResponse.json({ cancelled: true });
    if (!["pending", "awaiting_payment"].includes(checkout.status))
      return NextResponse.json({ error: "Compra já paga. Cancelamento exige atendimento." }, { status: 409 });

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
        return NextResponse.json({ error: "O resultado da cobrança ainda é incerto. Atualize o status ou tente novamente o mesmo pagamento; não liberaremos o estoque antes da confirmação." }, { status: 409 });
      }
      if (payment && payment.status === "approved") {
        await reconcilePayment(payment);
        return NextResponse.json({ error: "Pagamento já aprovado. Acesse seus pedidos." }, { status: 409 });
      }
      if (payment) {
        const cancelled = payment.status === "cancelled" || payment.status === "rejected"
          ? payment
          : await cancelPayment(payment.id, token);
        await reconcilePayment(cancelled);
        if (!["cancelled", "rejected"].includes(cancelled.status))
          return NextResponse.json({ error: "Cancelamento ainda não confirmado." }, { status: 409 });
      }
    }
    // RPC revalida sob lock: não cancela se outra aba acabou de iniciar pagamento.
    const { error } = await admin.rpc("cancel_reserved_checkout", missingInAccount
      ? { p_checkout_id: checkoutId, p_provider_confirmed: true }
      : { p_checkout_id: checkoutId });
    if (error) throw error;
    return NextResponse.json({ cancelled: true });
  } catch (error) {
    console.error("[cancelar] falha ao cancelar compra:", error);
    return NextResponse.json({ error: "Não foi possível confirmar o cancelamento. Atualize o status antes de tentar novamente." }, { status: 409 });
  }
}
