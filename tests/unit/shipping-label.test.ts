import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildCartPayload, invoiceKeyFromXml, maskDocument, meErrorMessage, parseAgencies, parseLabelForm,
  parseQuoteOptions, parseTracking, suggestVolume, trackingUrlFor,
} from "../../lib/shipping-label.ts";

const sender = {
  name: "Ateliê Flor", document: "111.444.777-35", phone: "(17) 99999-0001", email: "loja@teste.local",
  cep: "15086-426", street: "Rua A", number: "10", complement: "", district: "Centro", city: "Rio Preto", state: "sp",
};
const recipient = {
  name: "Cliente", cep: "01001000", street: "Praça da Sé", number: "1", complement: "apto 2",
  district: "Sé", city: "São Paulo", state: "SP",
};
const volume = { height: 10, width: 15, length: 20, weight: 0.4 };

test("caixa sugerida: uma embalagem usa as medidas dela", () => {
  assert.deepEqual(
    suggestVolume([{ quantity: 1, weight_grams: 350, height_cm: 8, width_cm: 12, length_cm: 16, package_count: 1 }]),
    { height: 8, width: 12, length: 16, weight: 0.35 },
  );
});

test("caixa sugerida: várias unidades empilham alturas e somam pesos", () => {
  const box = suggestVolume([
    { quantity: 2, weight_grams: 300, height_cm: 5, width_cm: 10, length_cm: 20, package_count: 1 },
    { quantity: 1, weight_grams: 200, height_cm: 4, width_cm: 18, length_cm: 12, package_count: 1 },
  ]);
  assert.deepEqual(box, { height: 14, width: 18, length: 20, weight: 0.8 });
});

test("caixa sugerida: peça sem dados de envio não inventa medidas", () => {
  assert.equal(suggestVolume([{ quantity: 1, weight_grams: null, height_cm: 5, width_cm: 5, length_cm: 5, package_count: 1 }]), null);
  assert.equal(suggestVolume([]), null);
});

test("formulário: normaliza CEP, UF e documento e aceita declaração de conteúdo", () => {
  const { form, error } = parseLabelForm({ sender, recipient, volume, declaration: "content", serviceId: "1" });
  assert.equal(error, undefined);
  assert.equal(form!.sender.cep, "15086426");
  assert.equal(form!.sender.state, "SP");
  assert.equal(form!.sender.document, "11144477735");
  assert.equal(form!.declaration, "content");
  assert.equal(form!.invoiceKey, "");
  assert.equal(form!.agencyId, null);
});

test("formulário: bairro, documento do remetente, medidas e chave da nota são conferidos", () => {
  assert.match(parseLabelForm({ sender, recipient: { ...recipient, district: "" }, volume, serviceId: 1 }).error!, /bairro do destinatário/);
  assert.match(parseLabelForm({ sender: { ...sender, document: "" }, recipient, volume, serviceId: 1 }).error!, /CPF ou CNPJ do remetente/);
  assert.match(parseLabelForm({ sender: { ...sender, phone: "999" }, recipient, volume, serviceId: 1 }).error!, /telefone/);
  assert.match(parseLabelForm({ sender, recipient, volume: { ...volume, height: 0 }, serviceId: 1 }).error!, /medidas/);
  assert.match(parseLabelForm({ sender, recipient, volume: { ...volume, weight: 0 }, serviceId: 1 }).error!, /peso/);
  assert.match(parseLabelForm({ sender, recipient, volume, declaration: "invoice", invoiceKey: "123", serviceId: 1 }).error!, /44 números/);
  assert.match(parseLabelForm({ sender, recipient, volume }).error!, /transportadora/);
  const key = "3".repeat(44);
  assert.equal(parseLabelForm({ sender, recipient, volume, declaration: "invoice", invoiceKey: key, serviceId: 1 }).form!.invoiceKey, key);
});

test("carrinho do Melhor Envio: declaração de conteúdo sem nota, CPF em document", () => {
  const { form } = parseLabelForm({ sender, recipient, volume, declaration: "content", serviceId: 2, agencyId: "" });
  form!.recipient.document = "52998224725";
  const payload = buildCartPayload({
    form: form!, items: [{ name: "Vaso de cerâmica", quantity: 2, unitPrice: 45.5 }], insuranceValue: 91, orderCode: "ART-123",
  });
  assert.equal(payload.service, 2);
  assert.equal("agency" in payload, false);
  assert.equal(payload.from.document, "11144477735");
  assert.equal("company_document" in payload.from, false);
  assert.equal(payload.to.document, "52998224725");
  assert.equal(payload.to.postal_code, "01001000");
  assert.equal(payload.to.district, "Sé");
  assert.deepEqual(payload.volumes, [volume]);
  assert.deepEqual(payload.products, [{ name: "Vaso de cerâmica", quantity: 2, unitary_value: 45.5 }]);
  assert.equal(payload.options.non_commercial, true);
  assert.equal("invoice" in payload.options, false);
  assert.equal(payload.options.insurance_value, 91);
  assert.equal(payload.options.tags[0].tag, "Pedido ART-123");
});

test("carrinho do Melhor Envio: CNPJ vai em company_document e nota fiscal leva a chave", () => {
  const key = "3".repeat(44);
  const { form } = parseLabelForm({
    sender: { ...sender, document: "11.222.333/0001-81", stateRegister: "123456" }, recipient, volume,
    declaration: "invoice", invoiceKey: key, serviceId: 3, agencyId: 77,
  });
  const payload = buildCartPayload({ form: form!, items: [], insuranceValue: 10, orderCode: "X" });
  assert.equal(payload.agency, 77);
  assert.equal(payload.from.company_document, "11222333000181");
  assert.equal(payload.from.state_register, "123456");
  assert.equal("document" in payload.from, false);
  assert.equal(payload.options.non_commercial, false);
  assert.deepEqual(payload.options.invoice, { key });
});

test("cotação: lê serviços válidos, ignora os com erro e ordena pelo preço", () => {
  const options = parseQuoteOptions([
    { id: 2, name: "SEDEX", price: "32.10", delivery_range: { min: 1, max: 2 }, company: { id: 1, name: "Correios" } },
    { id: 1, name: "PAC", custom_price: "18.90", custom_delivery_range: { min: 4, max: 6 }, company: { id: 1, name: "Correios" } },
    { id: 3, name: ".Package", error: "Transportadora não atende" },
  ]);
  assert.deepEqual(options.map((option) => [option.serviceId, option.price, option.minDays, option.maxDays]), [[1, 18.9, 4, 6], [2, 32.1, 1, 2]]);
  assert.equal(options[0].companyId, 1);
  assert.deepEqual(parseQuoteOptions({ message: "erro" }), []);
});

test("agências: monta o texto e descarta registros sem id", () => {
  const agencies = parseAgencies([
    { id: 10, name: "Agência Centro", address: { address: "Rua B", number: "20", district: "Centro" } },
    { name: "sem id" },
  ]);
  assert.deepEqual(agencies, [{ id: 10, label: "Agência Centro · Rua B, 20 · Centro" }]);
});

test("erros do Melhor Envio viram mensagens claras", () => {
  assert.match(meErrorMessage({ message: "Saldo insuficiente para a compra" }, 422), /Saldo insuficiente na sua carteira/);
  assert.match(meErrorMessage({ message: "Unauthenticated." }, 401), /Conecte de novo/);
  assert.match(meErrorMessage({ message: "The given data was invalid.", errors: { "to.district": ["O bairro é obrigatório."] } }, 422), /bairro é obrigatório/);
  assert.match(meErrorMessage({ errors: { agency: ["The agency field is required."] } }, 422), /agência/);
  assert.match(meErrorMessage(null, 500), /erro 500/);
});

test("rastreio: código da transportadora, senão o do Melhor Envio", () => {
  assert.deepEqual(parseTracking({ abc: { tracking: "AA123456789BR", melhorenvio_tracking: "ME1", status: "released" } }, "abc"),
    { code: "AA123456789BR", status: "released" });
  assert.equal(parseTracking({ abc: { tracking: null, melhorenvio_tracking: "ME2" } }, "abc").code, "ME2");
  assert.equal(parseTracking(null, "abc").code, "");
  assert.equal(trackingUrlFor("AA123456789BR"), "https://www.melhorrastreio.com.br/rastreio/AA123456789BR");
  assert.equal(trackingUrlFor(""), "");
});

test("chave da NF-e sai do XML; CPF do cliente aparece mascarado", () => {
  const key = "35201212345678000199550010000000011000000010";
  assert.equal(invoiceKeyFromXml(`<nfeProc><protNFe><infProt><chNFe>${key}</chNFe></infProt></protNFe></nfeProc>`), key);
  assert.equal(invoiceKeyFromXml(`<infNFe Id="NFe${key}" versao="4.00">`), key);
  assert.equal(invoiceKeyFromXml(null), "");
  assert.equal(maskDocument("529.982.247-25"), "***.982.247-**");
  assert.equal(maskDocument(""), "");
});
