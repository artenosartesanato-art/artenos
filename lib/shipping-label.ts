// Regras puras da etiqueta do Melhor Envio (sem rede, sem Next): montar o pedido de
// etiqueta, validar o que a loja preencheu, sugerir a caixa e ler as respostas da API.
// Testável no Node (tests/unit/shipping-label.test.ts).

export type LabelAddress = {
  name: string;
  /** CPF (11) ou CNPJ (14), só números. */
  document: string;
  phone: string;
  email: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
  /** Inscrição estadual (só remetente com CNPJ; opcional). */
  stateRegister?: string;
};

export type LabelVolume = { height: number; width: number; length: number; weight: number };

export type LabelItem = { name: string; quantity: number; unitPrice: number };

export type Declaration = "content" | "invoice";

export type PackagedProduct = {
  quantity: number;
  weight_grams: number | null;
  height_cm: number | null;
  width_cm: number | null;
  length_cm: number | null;
  package_count: number | null;
};

export const onlyDigits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Limites aceitos para uma caixa (cm e kg), largos o bastante para as transportadoras do Melhor Envio. */
export const VOLUME_LIMITS = { minCm: 1, maxCm: 200, minKg: 0.01, maxKg: 50 };

/**
 * Caixa sugerida para o pedido inteiro, a partir dos dados de envio das peças.
 * Uma embalagem só: usa as medidas dela. Várias: empilha (soma as alturas, maior largura
 * e maior comprimento) e soma os pesos. A loja confere e corrige antes de comprar.
 */
export function suggestVolume(products: PackagedProduct[]): LabelVolume | null {
  const boxes: LabelVolume[] = [];
  for (const product of products) {
    const count = Math.max(1, Math.trunc(Number(product.package_count) || 1));
    const height = Number(product.height_cm);
    const width = Number(product.width_cm);
    const length = Number(product.length_cm);
    const grams = Number(product.weight_grams);
    if (!(height > 0 && width > 0 && length > 0 && grams > 0)) return null;
    const units = Math.max(1, Math.trunc(Number(product.quantity) || 1)) * count;
    for (let index = 0; index < units; index++) {
      boxes.push({ height, width, length, weight: grams / 1000 / count });
    }
  }
  if (boxes.length === 0) return null;
  const round1 = (value: number) => Math.ceil(value * 10) / 10;
  return {
    height: round1(Math.min(VOLUME_LIMITS.maxCm, boxes.reduce((sum, box) => sum + box.height, 0))),
    width: round1(Math.max(...boxes.map((box) => box.width))),
    length: round1(Math.max(...boxes.map((box) => box.length))),
    weight: Math.max(VOLUME_LIMITS.minKg, Number(boxes.reduce((sum, box) => sum + box.weight, 0).toFixed(3))),
  };
}

const ADDRESS_FIELDS: [keyof LabelAddress, string][] = [
  ["name", "nome"],
  ["cep", "CEP"],
  ["street", "rua"],
  ["number", "número"],
  ["district", "bairro"],
  ["city", "cidade"],
  ["state", "UF"],
];

/** Normaliza um endereço vindo do formulário (corta espaços, limita tamanhos, só números no CEP). */
export function normalizeAddress(raw: Partial<Record<keyof LabelAddress, unknown>> | null | undefined): LabelAddress {
  const value = raw ?? {};
  return {
    name: clean(value.name, 100),
    document: onlyDigits(value.document).slice(0, 14),
    phone: onlyDigits(value.phone).slice(0, 13),
    email: clean(value.email, 120),
    cep: onlyDigits(value.cep).slice(0, 8),
    street: clean(value.street, 120),
    number: clean(value.number, 20) || "S/N",
    complement: clean(value.complement, 60),
    district: clean(value.district, 80),
    city: clean(value.city, 80),
    state: clean(value.state, 2).toUpperCase(),
    stateRegister: clean(value.stateRegister, 20) || undefined,
  };
}

function addressProblem(address: LabelAddress, who: string) {
  for (const [field, label] of ADDRESS_FIELDS) {
    if (!address[field]) return `Preencha ${label} do ${who}.`;
  }
  if (!/^\d{8}$/.test(address.cep)) return `O CEP do ${who} precisa ter 8 números.`;
  if (!/^[A-Z]{2}$/.test(address.state)) return `A UF do ${who} precisa ter 2 letras (ex.: SP).`;
  if (address.document && !/^(\d{11}|\d{14})$/.test(address.document)) {
    return `O CPF/CNPJ do ${who} está incompleto.`;
  }
  return null;
}

export type LabelForm = {
  sender: LabelAddress;
  recipient: LabelAddress;
  volume: LabelVolume;
  declaration: Declaration;
  invoiceKey: string;
  serviceId: number;
  agencyId: number | null;
};

/** Lê e valida o formulário da etiqueta. Devolve o erro em português ou o formulário pronto. */
export function parseLabelForm(raw: Record<string, unknown>): { form?: LabelForm; error?: string } {
  const sender = normalizeAddress(raw.sender as Record<string, unknown>);
  const recipient = normalizeAddress(raw.recipient as Record<string, unknown>);
  const problem = addressProblem(sender, "remetente") ?? addressProblem(recipient, "destinatário");
  if (problem) return { error: problem };
  if (!/^(\d{11}|\d{14})$/.test(sender.document)) return { error: "Informe o CPF ou CNPJ do remetente (a loja)." };
  if (sender.phone.length < 10) return { error: "Informe o telefone do remetente com DDD." };

  const volumeRaw = (raw.volume ?? {}) as Record<string, unknown>;
  const volume: LabelVolume = {
    height: Number(volumeRaw.height),
    width: Number(volumeRaw.width),
    length: Number(volumeRaw.length),
    weight: Number(volumeRaw.weight),
  };
  for (const side of [volume.height, volume.width, volume.length]) {
    if (!(side >= VOLUME_LIMITS.minCm && side <= VOLUME_LIMITS.maxCm)) {
      return { error: `As medidas da caixa precisam ficar entre ${VOLUME_LIMITS.minCm} e ${VOLUME_LIMITS.maxCm} cm.` };
    }
  }
  if (!(volume.weight >= VOLUME_LIMITS.minKg && volume.weight <= VOLUME_LIMITS.maxKg)) {
    return { error: "Informe o peso da caixa já embalada, em kg (ex.: 0,350)." };
  }

  const declaration: Declaration = raw.declaration === "invoice" ? "invoice" : "content";
  const invoiceKey = onlyDigits(raw.invoiceKey);
  if (declaration === "invoice" && !/^\d{44}$/.test(invoiceKey)) {
    return { error: "A chave de acesso da nota fiscal tem 44 números. Sem nota, escolha declaração de conteúdo." };
  }
  const serviceId = Math.trunc(Number(raw.serviceId));
  if (!(serviceId > 0)) return { error: "Escolha a transportadora e o serviço da etiqueta." };
  const agency = Math.trunc(Number(raw.agencyId));
  return {
    form: {
      sender, recipient, volume, declaration,
      invoiceKey: declaration === "invoice" ? invoiceKey : "",
      serviceId,
      agencyId: agency > 0 ? agency : null,
    },
  };
}

/** Remetente/destinatário no formato do Melhor Envio (CPF em document, CNPJ em company_document). */
export type MeParty = {
  name: string; phone?: string; email?: string; document?: string; company_document?: string; state_register?: string;
  address: string; complement?: string; number: string; district: string; city: string; state_abbr: string;
  country_id: string; postal_code: string;
};

function meParty(address: LabelAddress): MeParty {
  const company = address.document.length === 14;
  return {
    name: address.name,
    phone: address.phone || undefined,
    email: address.email || undefined,
    ...(company
      ? { company_document: address.document, state_register: address.stateRegister || undefined }
      : { document: address.document || undefined }),
    address: address.street,
    complement: address.complement || undefined,
    number: address.number,
    district: address.district,
    city: address.city,
    state_abbr: address.state,
    country_id: "BR",
    postal_code: address.cep,
  };
}

/** Corpo de POST /api/v2/me/cart (uma etiqueta = um pacote). */
export function buildCartPayload(input: {
  form: LabelForm;
  items: LabelItem[];
  insuranceValue: number;
  orderCode: string;
}) {
  const { form } = input;
  return {
    service: form.serviceId,
    ...(form.agencyId ? { agency: form.agencyId } : {}),
    from: meParty(form.sender),
    to: meParty(form.recipient),
    products: input.items.map((item) => ({
      name: clean(item.name, 100),
      quantity: Math.max(1, Math.trunc(item.quantity)),
      unitary_value: Number(Number(item.unitPrice).toFixed(2)),
    })),
    volumes: [{
      height: form.volume.height,
      width: form.volume.width,
      length: form.volume.length,
      weight: form.volume.weight,
    }],
    options: {
      insurance_value: Number(Math.max(0, input.insuranceValue).toFixed(2)),
      receipt: false,
      own_hand: false,
      reverse: false,
      // Sem nota fiscal: o envio sai com declaração de conteúdo.
      non_commercial: form.declaration === "content",
      ...(form.declaration === "invoice" ? { invoice: { key: form.invoiceKey } } : {}),
      platform: "Artenós",
      tags: [{ tag: `Pedido ${input.orderCode}`.slice(0, 60), url: null }],
    },
  };
}

/** Corpo de POST /api/v2/me/shipment/calculate para ver o preço da caixa informada. */
export function buildQuotePayload(form: Pick<LabelForm, "sender" | "recipient" | "volume">, insuranceValue: number) {
  return {
    from: { postal_code: form.sender.cep },
    to: { postal_code: form.recipient.cep },
    volumes: [{ ...form.volume, insurance: Number(Math.max(0, insuranceValue).toFixed(2)) }],
    options: { receipt: false, own_hand: false },
  };
}

export type QuoteOption = {
  serviceId: number; serviceName: string; companyId: number | null; companyName: string;
  price: number; minDays: number | null; maxDays: number | null;
};

/** Lê a cotação do Melhor Envio (ignora serviços com erro). */
export function parseQuoteOptions(body: unknown): QuoteOption[] {
  if (!Array.isArray(body)) return [];
  return body.flatMap((raw) => {
    const service = (raw ?? {}) as Record<string, unknown>;
    const company = (service.company ?? {}) as Record<string, unknown>;
    const range = (service.custom_delivery_range ?? service.delivery_range ?? {}) as Record<string, unknown>;
    const price = Number(service.custom_price ?? service.price);
    const serviceId = Number(service.id);
    if (service.error || !Number.isFinite(price) || !Number.isInteger(serviceId)) return [];
    const min = Number(range.min ?? service.custom_delivery_time ?? service.delivery_time);
    const max = Number(range.max ?? service.custom_delivery_time ?? service.delivery_time);
    return [{
      serviceId,
      serviceName: clean(service.name, 80) || "Serviço",
      companyId: Number.isInteger(Number(company.id)) ? Number(company.id) : null,
      companyName: clean(company.name, 80) || "Transportadora",
      price: Number(price.toFixed(2)),
      minDays: Number.isFinite(min) ? min : null,
      maxDays: Number.isFinite(max) ? max : null,
    }];
  }).sort((a, b) => a.price - b.price);
}

/** Correios (id 1 no Melhor Envio) aceitam postagem em qualquer agência; as outras podem pedir a agência. */
export const CORREIOS_COMPANY_ID = 1;

export type Agency = { id: number; label: string };

export function parseAgencies(body: unknown): Agency[] {
  if (!Array.isArray(body)) return [];
  return body.flatMap((raw) => {
    const agency = (raw ?? {}) as Record<string, unknown>;
    const id = Number(agency.id);
    if (!Number.isInteger(id) || id <= 0) return [];
    const address = (agency.address ?? {}) as Record<string, unknown>;
    const street = [address.address, address.number].filter(Boolean).join(", ");
    const district = clean(address.district, 60);
    const label = [clean(agency.name, 80), clean(street, 100), district].filter(Boolean).join(" · ");
    return [{ id, label: label || `Agência ${id}` }];
  }).slice(0, 60);
}

/** Mensagem em português a partir de um erro da API do Melhor Envio. */
export function meErrorMessage(body: unknown, status: number) {
  const value = (body ?? {}) as { message?: unknown; error?: unknown; errors?: unknown };
  const details: string[] = [];
  if (value.errors && typeof value.errors === "object") {
    for (const messages of Object.values(value.errors as Record<string, unknown>)) {
      for (const message of Array.isArray(messages) ? messages : [messages]) {
        if (typeof message === "string" && message.trim()) details.push(message.trim());
      }
    }
  }
  const main = [value.message, value.error].find((text) => typeof text === "string" && text.trim()) as string | undefined;
  const text = [main, ...details].filter(Boolean).join(" ");
  if (/saldo|balance|insufficient|insuficiente/i.test(text)) {
    return "Saldo insuficiente na sua carteira do Melhor Envio. Adicione saldo (Pix, boleto ou cartão) no site do Melhor Envio e toque em Comprar etiqueta de novo.";
  }
  if (status === 401 || /unauthenticated|token/i.test(text)) {
    return "A conexão com o seu Melhor Envio expirou. Conecte de novo em Envios e etiquetas.";
  }
  if (/agency|ag[eê]ncia/i.test(text)) {
    return `Esta transportadora pede a agência onde você vai postar. Escolha a agência e tente de novo. (${text.slice(0, 200)})`;
  }
  if (text) return `O Melhor Envio recusou: ${text.slice(0, 300)}`;
  return `O Melhor Envio não respondeu como esperado (erro ${status}). Tente de novo em alguns minutos.`;
}

/** Lê POST /api/v2/me/shipment/tracking: código da transportadora (ou o do Melhor Envio). */
export function parseTracking(body: unknown, meOrderId: string) {
  const record = (body ?? {}) as Record<string, unknown>;
  const entry = (record[meOrderId] ?? Object.values(record)[0] ?? {}) as Record<string, unknown>;
  const carrierCode = clean(entry.tracking, 60);
  const meCode = clean(entry.melhorenvio_tracking, 60);
  return { code: carrierCode || meCode || "", status: clean(entry.status, 30) };
}

export function trackingUrlFor(code: string) {
  return code ? `https://www.melhorrastreio.com.br/rastreio/${encodeURIComponent(code)}` : "";
}

/** Chave de acesso (44 números) de uma NF-e a partir do XML guardado no pedido. */
export function invoiceKeyFromXml(xml: string | null | undefined) {
  const text = String(xml ?? "");
  const match = /<chNFe>(\d{44})<\/chNFe>/.exec(text) ?? /Id="NFe(\d{44})"/.exec(text);
  return match ? match[1] : "";
}

/** "123.456.789-01" → "***.456.789-**" (para mostrar o CPF do cliente sem expor tudo). */
export function maskDocument(document: string) {
  const digits = onlyDigits(document);
  if (digits.length === 11) return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  if (digits.length === 14) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.***/****-${digits.slice(12)}`;
  return digits ? "informado" : "";
}
