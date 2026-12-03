import { getSupabase } from "@/lib/supabase";
import { notifyCartChanged } from "@/components/marketplace-state";

export function getCartErrorMessage(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error && "message" in error
        ? String(error.message)
        : "";

  if (/estoque insuficiente|esgotad|conta está suspensa|escolha uma opção/i.test(message)) return message;
  if (/opção não encontrada|opção escolhida/i.test(message))
    return "Essa opção da peça não está mais disponível. Escolha outra.";
  if (/indisponível|não encontrado/i.test(message))
    return "Este produto não está mais disponível.";
  if (/login/i.test(message)) return "Entre na sua conta para usar o carrinho.";
  if (/quantidade inválida/i.test(message))
    return "A quantidade informada não é válida.";
  return "Não foi possível atualizar o carrinho. Tente novamente.";
}

// Erros ao abrir o pagamento (create_checkout_from_cart / Comprar agora): o que houve e o que fazer.
export function getCheckoutErrorMessage(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error && "message" in error
        ? String(error.message)
        : "";
  const product = (pattern: RegExp) => pattern.exec(message)?.[1]?.trim();

  if (/login/i.test(message)) return "Sua sessão terminou. Entre de novo na sua conta para finalizar a compra.";
  if (/compra antiga em aberto|pagamento em andamento/i.test(message))
    return "Você tem outra compra esperando pagamento. Conclua ou cancele essa compra no aviso abaixo antes de abrir outra.";
  if (/endereço/i.test(message))
    return "Falta completar o endereço de entrega no seu perfil. Complete em Meu perfil e volte ao carrinho.";
  if (/comprador inválido|inativo/i.test(message))
    return "Sua conta está com o cadastro incompleto ou suspenso, por isso a compra não abriu. Confira em Meu perfil ou fale com a Artenós.";
  if (/carrinho está vazio|não tem peças no seu carrinho/i.test(message))
    return "As peças desta loja não estão mais no seu carrinho. Atualize a página e adicione de novo.";
  if (/pertence à sua loja/i.test(message))
    return `A peça ${product(/: (.+)$/) ?? ""} saiu de venda ou é da sua própria loja. Remova ela do carrinho para continuar.`.replace("peça  ", "peça ");
  if (/escolha uma opção/i.test(message)) return message.replace(/\.?$/, ".");
  if (/não está mais disponível/i.test(message)) return message.replace(/\.?$/, ".");
  if (/esgotad/i.test(message)) return `${message}. Remova a peça do carrinho para continuar.`;
  if (/estoque insuficiente/i.test(message)) return `${message}. Diminua a quantidade no carrinho para continuar.`;
  if (/preço de .+ mudou/i.test(message))
    return "O preço de uma peça mudou desde que você a colocou no carrinho. Confira o novo valor e escolha o frete de novo.";
  if (/frete válido|frete/i.test(message))
    return "O frete escolhido expirou (vale por alguns minutos). Escolha a entrega de novo e toque em Pagar.";
  if (/tarifa/i.test(message))
    return "O pagamento está indisponível por uma configuração da Artenós e nada foi cobrado. Tente mais tarde ou fale com a Artenós.";
  return "Não conseguimos abrir o pagamento agora e nada foi cobrado. Atualize a página e tente de novo.";
}

export async function addProductToCart(productId: string, quantity = 1, variantId?: string | null) {
  const { error } = await getSupabase().rpc("add_to_cart", variantId
    ? { p_product_id: productId, p_quantity: quantity, p_variant_id: variantId }
    : { p_product_id: productId, p_quantity: quantity });

  if (error) throw new Error(getCartErrorMessage(error));
  notifyCartChanged();
}
