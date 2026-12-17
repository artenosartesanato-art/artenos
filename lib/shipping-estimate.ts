// Peso que a transportadora cobra (o maior entre o peso real e o "peso
// cúbico" da caixa: C × L × A ÷ 6000) e avisos para dados de envio que
// encarecem o frete sem necessidade. Sem dependências (testável no Node).

export const CUBIC_DIVISOR = 6000;

export type PackageInput = { weightGrams: number; lengthCm: number; widthCm: number; heightCm: number; boxes: number };

export type PackageEstimate = {
  realKg: number;
  cubicKgPerBox: number;
  /** Peso cobrado somando todas as caixas da peça. */
  billedKg: number;
  /** Caixa grande para o peso: o frete é cobrado pelo tamanho. */
  oversized: boolean;
  /** Mais de uma caixa por peça (raro em artesanato). */
  multipleBoxes: boolean;
};

const round = (value: number, places = 1) => Math.round(value * 10 ** places) / 10 ** places;

export function estimatePackage({ weightGrams, lengthCm, widthCm, heightCm, boxes }: PackageInput): PackageEstimate | null {
  const count = Math.max(1, Math.trunc(boxes) || 1);
  if (![weightGrams, lengthCm, widthCm, heightCm].every((n) => Number.isFinite(n) && n > 0)) return null;
  const realKg = weightGrams / 1000;
  const cubicKgPerBox = (lengthCm * widthCm * heightCm) / CUBIC_DIVISOR;
  const realPerBox = realKg / count;
  const billedKg = Math.max(realPerBox, cubicKgPerBox) * count;
  return {
    realKg: round(realKg, 2),
    cubicKgPerBox: round(cubicKgPerBox),
    billedKg: round(billedKg),
    // Mais de 2 kg cobrados e pelo menos 4× o peso real: medidas provavelmente exageradas.
    oversized: billedKg >= 2 && billedKg >= realKg * 4,
    multipleBoxes: count > 1,
  };
}

// O peso é digitado em quilos (como pedem Correios e Melhor Envio) e guardado em gramas.
// Aceita vírgula ou ponto: "0,35", "0.35", "1,2 kg" e "1" (= 1 kg).
export const MAX_WEIGHT_KG = 30;

/** Quilos digitados → gramas inteiras; NaN quando não é um número. */
export function kgTextToGrams(text: string): number {
  const clean = text.trim().toLowerCase().replace(/\s*kg$/, '').replace(/\s/g, '');
  if (!/^\d*[.,]?\d+$|^\d+[.,]$/.test(clean)) return NaN;
  return Math.round(Number(clean.replace(',', '.')) * 1000);
}

/** Gramas guardadas → texto em quilos para o campo ("350" → "0,35"). */
export function gramsToKgText(grams: number | null | undefined): string {
  const value = Number(grams);
  if (grams === null || grams === undefined || !Number.isFinite(value) || value <= 0) return '';
  return String(value / 1000).replace('.', ',');
}
