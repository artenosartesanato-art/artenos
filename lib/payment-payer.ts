// E-mail de quem paga, enviado ao Mercado Pago na criação do pagamento.
// O formulário do Mercado Pago (Brick) pede o e-mail: vale o que a pessoa digitou,
// se for um e-mail válido. Sem ele, usa o e-mail da conta na Artenós.
// Isso também resolve a recusa "quem paga é quem recebe": se o e-mail da conta for o
// mesmo da conta do Mercado Pago que recebe a venda, basta usar outro e-mail no formulário.
const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[a-z]{2,}$/i;

export function isValidPayerEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value.trim());
}

export function pickPayerEmail(formData: Record<string, unknown> | null, accountEmail: string | null | undefined) {
  const payer = formData?.payer;
  const typed = payer && typeof payer === 'object' ? (payer as { email?: unknown }).email : undefined;
  if (isValidPayerEmail(typed)) return typed.trim().toLowerCase();
  return isValidPayerEmail(accountEmail) ? accountEmail.trim().toLowerCase() : undefined;
}
