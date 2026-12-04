import { getSupabase } from "@/lib/supabase";
import { notifyCartChanged } from "@/components/marketplace-state";
import { getCartErrorMessage } from "./cart-messages";

export { getCartErrorMessage, getCheckoutErrorMessage } from "./cart-messages";

export async function addProductToCart(productId: string, quantity = 1, variantId?: string | null) {
  const { error } = await getSupabase().rpc("add_to_cart", variantId
    ? { p_product_id: productId, p_quantity: quantity, p_variant_id: variantId }
    : { p_product_id: productId, p_quantity: quantity });

  if (error) throw new Error(getCartErrorMessage(error));
  notifyCartChanged();
}
