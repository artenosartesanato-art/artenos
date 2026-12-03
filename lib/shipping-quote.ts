import { getSupabase } from "@/lib/supabase";
import type { ShippingGroup } from "@/lib/cart-groups";

/**
 * Chama a Edge Function calculate-shipping. mode "buy_now" cota só a peça do
 * "Comprar agora"; "cart", o carrinho inteiro. Lança Error com mensagem pronta.
 */
export async function requestShippingQuotes(destinationCep: string, mode: "cart" | "buy_now" = "cart"): Promise<ShippingGroup[]> {
  try {
    const body = mode === "buy_now" ? { destinationCep, mode } : { destinationCep };
    const { data: result, error } = await getSupabase().functions.invoke("calculate-shipping", { body });
    const payload = (result ?? {}) as { groups?: ShippingGroup[]; error?: string };
    if (error || payload.error) {
      let message = payload.error || error?.message;
      if (error && "context" in error && error.context instanceof Response) {
        const details = (await error.context.clone().json().catch(() => null)) as { error?: string } | null;
        message = details?.error || message;
      }
      throw new Error(message || "Não conseguimos calcular o frete agora.");
    }
    return payload.groups ?? [];
  } catch (error) {
    throw new Error(friendlyShippingError(error));
  }
}

function friendlyShippingError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  return /fetch|network|edge function|non-2xx|failed to send/i.test(message) || !message
    ? "As transportadoras não responderam agora (falha de conexão). Tente de novo em instantes."
    : message;
}

export type GuestShippingLine = { productId: string; variantId?: string | null; quantity: number };

/**
 * Estimativa de frete para quem ainda não entrou (carrinho da aba). Não grava cotação:
 * depois do login o frete é recalculado com o CEP do cadastro, antes do pagamento.
 */
export async function requestGuestShippingEstimate(destinationCep: string, lines: GuestShippingLine[]): Promise<ShippingGroup[]> {
  try {
    const { data: result, error } = await getSupabase().functions.invoke("calculate-shipping", {
      body: { destinationCep, mode: "guest", items: lines },
    });
    const payload = (result ?? {}) as { groups?: ShippingGroup[]; error?: string };
    if (error || payload.error) {
      let message = payload.error || error?.message;
      if (error && "context" in error && error.context instanceof Response) {
        const details = (await error.context.clone().json().catch(() => null)) as { error?: string } | null;
        message = details?.error || message;
      }
      // Função ainda sem o modo visitante (deploy pendente): pede login, como antes.
      if (/entre na sua conta|faça login|sessão|jwt|unauthorized/i.test(message ?? "")) {
        throw new Error("Entre na sua conta para calcular o frete desta compra.");
      }
      throw new Error(message || "Não conseguimos calcular o frete agora.");
    }
    return payload.groups ?? [];
  } catch (error) {
    throw new Error(friendlyShippingError(error));
  }
}
