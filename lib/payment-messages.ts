// Mensagens do pagamento em português claro, em no máximo duas frases:
// 1) o que aconteceu e por quê; 2) o que a pessoa pode fazer agora.
// Usado pelo servidor (erros do Mercado Pago) e pela tela de pagamento (recusas do cartão).
// Não importa nada do servidor: pode ser usado no navegador.

// Início do aviso gravado na conta da loja quando o Mercado Pago recusa a comissão (split).
export const SPLIT_BLOCKED_PREFIX = 'O Mercado Pago não aceitou dividir a comissão';

// Recusas do cartão (status_detail do Mercado Pago).
const REJECTIONS: Record<string, string> = {
  cc_rejected_insufficient_amount: 'O cartão não tem limite ou saldo suficiente para este valor. Use outro cartão ou pague com Pix.',
  cc_rejected_bad_filled_card_number: 'O número do cartão não confere. Digite o número de novo, com atenção.',
  cc_rejected_bad_filled_date: 'A data de validade não confere. Confira o mês e o ano impressos no cartão.',
  cc_rejected_bad_filled_security_code: 'O código de segurança (CVV) não confere. Confira os 3 ou 4 números no verso do cartão.',
  cc_rejected_bad_filled_other: 'Algum dado do cartão não confere. Revise nome, número, validade e CPF do titular.',
  cc_rejected_call_for_authorize: 'O banco do cartão pediu para autorizar esta compra. Ligue para o banco e tente de novo, ou use outro cartão.',
  cc_rejected_card_disabled: 'O cartão está desativado ou bloqueado. Ative o cartão com o banco ou use outro.',
  cc_rejected_card_error: 'O banco do cartão não conseguiu processar a compra. Tente de novo em instantes ou use outro cartão.',
  cc_rejected_duplicated_payment: 'Você já fez um pagamento igual há pouco. Confira em Pedidos antes de pagar de novo.',
  cc_rejected_high_risk: 'O Mercado Pago recusou por segurança (análise antifraude). Use outro cartão ou pague com Pix.',
  rejected_high_risk: 'O Mercado Pago recusou por segurança (análise antifraude). Use outro cartão ou pague com Pix.',
  cc_rejected_blacklist: 'O Mercado Pago não aceitou este cartão por segurança. Use outro cartão ou pague com Pix.',
  cc_rejected_max_attempts: 'Foram muitas tentativas com este cartão. Use outro cartão ou pague com Pix.',
  cc_rejected_invalid_installments: 'Este cartão não aceita o parcelamento escolhido. Escolha outro número de parcelas.',
  cc_rejected_insufficient_data: 'Faltaram dados do titular do cartão. Confira o nome e o CPF e tente de novo.',
  cc_rejected_by_regulations: 'O pagamento foi recusado por regras do banco. Use outro cartão ou pague com Pix.',
  cc_rejected_3ds_challenge: 'O banco pediu uma confirmação extra que não foi concluída. Tente de novo e confirme no app do banco.',
  cc_rejected_3ds_mandatory: 'O banco exige uma confirmação extra para este cartão. Use outro cartão ou pague com Pix.',
  cc_amount_rate_limit_exceeded: 'O cartão atingiu o limite de valor permitido agora. Use outro cartão ou pague com Pix.',
  cc_rejected_other_reason: 'O banco do cartão recusou sem informar o motivo. Use outro cartão ou pague com Pix.',
  bank_error: 'O banco do cartão teve uma falha ao responder. Tente de novo em instantes.',
};

export function rejectionMessage(statusDetail: string | null | undefined) {
  return REJECTIONS[statusDetail ?? ''] ??
    'O pagamento foi recusado pelo banco ou pelo Mercado Pago. Use outro cartão ou pague com Pix.';
}

// Pagamento criado, mas ainda sem resposta final (cartão em análise).
export function pendingMessage(statusDetail: string | null | undefined) {
  if (statusDetail === 'pending_review_manual') {
    return 'O Mercado Pago está analisando o pagamento (pode levar até 2 dias úteis). Você recebe um aviso quando for aprovado.';
  }
  if (statusDetail === 'pending_contingency') {
    return 'O Mercado Pago está processando o pagamento. Em poucos minutos esta tela atualiza sozinha.';
  }
  return '';
}

export type PaymentErrorCode =
  | 'split_not_allowed'   // a conta da loja não aceita a comissão: o recebimento muda para a Artenós
  | 'split_fee_invalid'   // o VALOR da comissão não foi aceito nesta compra: só ela vai para a Artenós
  | 'pix_key_missing'     // a conta que recebe não tem chave Pix
  | 'card_token'          // dados do cartão expiraram ou não valem para quem recebe
  | 'same_account'        // quem paga é a mesma conta que recebe
  | 'payer_data'          // e-mail ou CPF/CNPJ do comprador inválido
  | 'amount'              // valor fora do permitido
  | 'receiver_access'     // conta que recebe sem autorização válida
  | 'provider_unavailable'// Mercado Pago fora do ar / demora
  | 'unknown';

type ProviderError = { status: number; message: string; body?: unknown };

function causeText(body: unknown) {
  if (!body || typeof body !== 'object') return '';
  const cause = (body as { cause?: unknown }).cause;
  if (!Array.isArray(cause)) return '';
  return cause
    .map((item) => (item && typeof item === 'object'
      ? `${(item as { code?: unknown }).code ?? ''} ${(item as { description?: unknown }).description ?? ''}`
      : String(item)))
    .join(' ');
}

// Texto original da recusa (mensagem + causas), para gravar no banco e mostrar ao admin.
export function providerErrorDetail(error: ProviderError) {
  return { message: (error.message ?? '').slice(0, 500), cause: causeText(error.body).trim().slice(0, 1000) };
}

// Recusa que fala da comissão (application_fee):
// - invalid_amount: o Mercado Pago não aceitou o VALOR (ex.: maior que o permitido). A conta da
//   loja está certa; só esta compra passa para a conta da Artenós.
// - not_allowed: a conta não pode receber com comissão ("You cannot use application_fee with this
//   payment"): conta da própria Artenós, conta sem vínculo com a aplicação, aplicação sem
//   permissão de marketplace. Todas as vendas da loja passam para a Artenós até reconectar.
export type FeeRefusal = 'invalid_amount' | 'not_allowed';

export function feeRefusalKind(text: string): FeeRefusal | null {
  const raw = text.toLowerCase();
  if (!/application_fee|marketplace_fee/.test(raw)) return null;
  if (/greater|higher|bigger|exceed|lower|less than|smaller|must be|maximum|minimum|max_|min_|invalid (value|amount|format)|amount|positive|negative|decimal|number/.test(raw)) {
    return 'invalid_amount';
  }
  return 'not_allowed';
}

// Traduz a recusa do Mercado Pago na criação do pagamento.
export function describeProviderError(error: ProviderError, ctx: { isPix: boolean; reference: string }) {
  const raw = `${error.message} ${causeText(error.body)}`.toLowerCase();
  const ref = ` (ref. ${ctx.reference})`;
  const out = (code: PaymentErrorCode, message: string) => ({ code, message });

  const fee = feeRefusalKind(raw);
  if (fee === 'invalid_amount') {
    return out('split_fee_invalid',
      'O Mercado Pago não aceitou a divisão do valor desta compra com a loja, por isso nada foi cobrado. ' +
      'Já ajustamos o recebimento: escolha a forma de pagamento e toque em Pagar de novo.');
  }
  if (fee === 'not_allowed') {
    return out('split_not_allowed',
      'A conta do Mercado Pago desta loja não aceitou dividir o valor com a Artenós, por isso nada foi cobrado. ' +
      'Já ajustamos o recebimento: escolha a forma de pagamento e toque em Pagar de novo.');
  }
  if (/collector user without key enabled for qr render|without key enabled/.test(raw)) {
    return out('pix_key_missing',
      'O Pix não está disponível porque a conta que recebe ainda não tem chave Pix no Mercado Pago. ' +
      'Pague com cartão ou tente o Pix mais tarde.');
  }
  if (/payer and collector|same user|invalid users involved|cannot pay to yourself|collector.*payer|payer.*email.*forbidden|email.*forbidden|forbidden.*email/.test(raw)) {
    return out('same_account',
      'O e-mail usado para pagar é o mesmo da conta do Mercado Pago que recebe esta venda, por isso nada foi cobrado. ' +
      'Digite outro e-mail no formulário de pagamento (um que não seja da conta que recebe) e toque em Pagar.');
  }
  if (/card_token|card token|invalid card|card.*token|token.*card|security_code/.test(raw) && !ctx.isPix) {
    return out('card_token',
      'Os dados do cartão expiraram antes do envio (o formulário vale por poucos minutos). ' +
      'Preencha o cartão de novo e toque em Pagar.');
  }
  if (/identification|doc_number|cpf|cnpj/.test(raw)) {
    return out('payer_data',
      'O CPF ou CNPJ do seu cadastro não foi aceito pelo Mercado Pago. ' +
      'Corrija o documento em Meu perfil e tente de novo.');
  }
  if (/email/.test(raw)) {
    return out('payer_data',
      'O Mercado Pago não aceitou o e-mail digitado no formulário de pagamento, e nada foi cobrado. ' +
      'Confira se o e-mail está completo e correto (ex.: nome@gmail.com) e toque em Pagar de novo.');
  }
  if (/transaction_amount/.test(raw)) {
    return out('amount',
      'O Mercado Pago não aceitou o valor desta compra para esta forma de pagamento. ' +
      `Tente pagar com Pix ou fale com a Artenós${ref}.`);
  }
  if (error.status === 401 || error.status === 403 || /unauthorized|forbidden|access_token|invalid credentials/.test(raw)) {
    return out('receiver_access',
      'A autorização da conta que recebe esta venda no Mercado Pago expirou, por isso nada foi cobrado. ' +
      `Avise a Artenós pelo WhatsApp ou pela Ajuda${ref}.`);
  }
  if (error.status === 429 || error.status >= 500 || error.status === 0) {
    return out('provider_unavailable',
      'O Mercado Pago demorou para responder e não sabemos ainda se a cobrança foi feita. ' +
      'Toque em Atualizar status antes de tentar de novo, para não pagar duas vezes.');
  }
  return out('unknown',
    'O Mercado Pago recusou o pagamento por um motivo técnico e nada foi cobrado. ' +
    `Tente de novo ou use outra forma de pagamento; se continuar, fale com a Artenós${ref}.`);
}
