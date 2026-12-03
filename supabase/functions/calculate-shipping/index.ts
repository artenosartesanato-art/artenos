import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

type ShippingPackage = {
  artisan_id: string;
  store_name: string;
  origin_cep: string;
  destination_cep: string;
  cart_signature: string;
  product_id: string;
  product_name: string;
  unit_price: number;
  quantity: number;
  weight_grams: number | null;
  height_cm: number | null;
  width_cm: number | null;
  length_cm: number | null;
  package_count: number | null;
  production_time_days: number | null;
};

type MelhorEnvioService = {
  id?: number;
  name?: string;
  custom_price?: string;
  price?: string;
  custom_delivery_time?: number;
  delivery_time?: number;
  custom_delivery_range?: { min?: number; max?: number };
  delivery_range?: { min?: number; max?: number };
  company?: { name?: string };
  error?: string;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function configuredKey(jsonName: string, legacyName: string) {
  const values = Deno.env.get(jsonName);
  if (values) return JSON.parse(values).default as string;
  return Deno.env.get(legacyName) ?? "";
}


type ParsedService = {
  serviceId: number; serviceName: string; companyName: string; price: number; carrierMin: number; carrierMax: number;
};

// Normaliza a resposta do Melhor Envio (ignora serviços com erro ou dados incompletos).
function parseServices(services: MelhorEnvioService[]): ParsedService[] {
  return services.flatMap((service) => {
    const price = Number(service.custom_price ?? service.price);
    const serviceId = Number(service.id);
    const min = Number(
      service.custom_delivery_range?.min ?? service.delivery_range?.min ??
        service.custom_delivery_time ?? service.delivery_time,
    );
    const max = Number(
      service.custom_delivery_range?.max ?? service.delivery_range?.max ??
        service.custom_delivery_time ?? service.delivery_time,
    );
    if (service.error || !Number.isFinite(price) || price < 0 || !Number.isInteger(serviceId) || !Number.isFinite(min) || !Number.isFinite(max)) return [];
    const carrierMin = Math.max(0, Math.trunc(min));
    return [{
      serviceId,
      serviceName: String(service.name ?? "Serviço de entrega").slice(0, 120),
      companyName: String(service.company?.name ?? "Transportadora").slice(0, 120),
      price: Number(price.toFixed(2)),
      carrierMin,
      carrierMax: Math.max(carrierMin, Math.trunc(max)),
    }];
  });
}

type QuoteItem = {
  unit_price: number; quantity: number; weight_grams: number | null; height_cm: number | null;
  width_cm: number | null; length_cm: number | null; package_count: number | null;
};

async function quoteCarriers(opts: {
  apiBase: string; token: string; userAgent: string; originCep: string; destinationCep: string; items: QuoteItem[];
}): Promise<{ services: ParsedService[]; error: string }> {
  const volumes = opts.items.flatMap((item) => {
    const count = Math.max(1, Number(item.package_count));
    return Array.from({ length: item.quantity * count }, () => ({
      width: Number(item.width_cm),
      height: Number(item.height_cm),
      length: Number(item.length_cm),
      weight: Math.max(0.001, Number((Number(item.weight_grams) / 1000 / count).toFixed(3))),
      insurance: Number((Number(item.unit_price) / count).toFixed(2)),
    }));
  });
  const response = await fetch(`${opts.apiBase}/api/v2/me/shipment/calculate`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${opts.token}`,
      "Content-Type": "application/json",
      "User-Agent": opts.userAgent,
    },
    body: JSON.stringify({
      from: { postal_code: opts.originCep },
      to: { postal_code: opts.destinationCep },
      volumes,
      options: { receipt: false, own_hand: false },
    }),
    signal: AbortSignal.timeout(20000),
  });
  const body = (await response.json().catch(() => ({}))) as MelhorEnvioService[] | { message?: string };
  if (!response.ok || !Array.isArray(body)) {
    return {
      services: [],
      error: (Array.isArray(body) ? "" : body.message) || "A transportadora não conseguiu calcular o frete desta loja agora.",
    };
  }
  return { services: parseServices(body), error: "" };
}

// Estimativa para quem ainda não entrou (carrinho da aba). Não grava cotação: o valor
// final é recalculado com o CEP do cadastro depois do login, antes do pagamento.
const guestHits = new Map<string, number[]>();
function guestAllowed(request: Request) {
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "anon";
  const now = Date.now();
  const recent = (guestHits.get(ip) ?? []).filter((time) => now - time < 60_000);
  if (recent.length >= 20) return false;
  recent.push(now);
  guestHits.set(ip, recent);
  if (guestHits.size > 5000) guestHits.clear();
  return true;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type GuestProduct = {
  id: string; name: string; price: number | string; artisan_id: string; ready_to_ship: boolean | null;
  production_time_days: number | null; shipping_weight_grams: number | null; shipping_height_cm: number | null;
  shipping_width_cm: number | null; shipping_length_cm: number | null; shipping_package_count: number | null;
};
type GuestSeller = {
  id: string; store_name: string | null; full_name: string | null; cep: string | null; city: string | null;
  state: string | null; account_type: string; approval_status: string;
};
type GuestSetting = { artisan_id: string; shipping_origin_cep: string | null; production_time_days: number | null };

async function guestEstimate(opts: {
  supabaseUrl: string; secretKey: string; rawItems: unknown; destinationCep: string; apiBase: string; token: string; userAgent: string;
}) {
  const admin = createClient(opts.supabaseUrl, opts.secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const wanted = (Array.isArray(opts.rawItems) ? opts.rawItems : []).slice(0, 50).flatMap((raw) => {
    const item = (raw ?? {}) as { productId?: unknown; variantId?: unknown; quantity?: unknown };
    const productId = String(item.productId ?? "");
    const variantId = item.variantId ? String(item.variantId) : null;
    const quantity = Math.trunc(Number(item.quantity));
    if (!UUID_RE.test(productId) || (variantId && !UUID_RE.test(variantId)) || !(quantity >= 1 && quantity <= 99)) return [];
    return [{ productId, variantId, quantity }];
  });
  if (wanted.length === 0) return json({ error: "Adicione peças ao carrinho para calcular o frete." }, 400);

  const productIds = [...new Set(wanted.map((item) => item.productId))];
  const { data: products, error: productError } = await admin.from("products")
    .select("id,name,price,artisan_id,active,ready_to_ship,production_time_days,shipping_weight_grams,shipping_height_cm,shipping_width_cm,shipping_length_cm,shipping_package_count")
    .in("id", productIds).eq("active", true);
  if (productError) throw new Error(productError.message);
  const variantIds = wanted.flatMap((item) => (item.variantId ? [item.variantId] : []));
  const { data: variants } = variantIds.length
    ? await admin.from("product_variants").select("id,product_id,price").in("id", variantIds)
    : { data: [] };
  const artisanIds = [...new Set(((products ?? []) as GuestProduct[]).map((product) => product.artisan_id))];
  const [{ data: sellers }, { data: settings }, { data: pickups }] = await Promise.all([
    admin.from("profiles").select("id,store_name,full_name,cep,city,state,account_type,approval_status").in("id", artisanIds),
    admin.from("artisan_store_settings").select("artisan_id,shipping_origin_cep,production_time_days").in("artisan_id", artisanIds),
    admin.from("store_pickup_settings").select("artisan_id,enabled").in("artisan_id", artisanIds).eq("enabled", true),
  ]);

  const byKey = <T,>(rows: unknown, key: (row: T) => string) =>
    new Map<string, T>(((rows ?? []) as T[]).map((row) => [key(row), row]));
  const productMap = byKey<GuestProduct>(products, (row) => row.id);
  const sellerMap = byKey<GuestSeller>(sellers, (row) => row.id);
  const settingMap = byKey<GuestSetting>(settings, (row) => row.artisan_id);
  const pickupSet = new Set((pickups ?? []).map((row: { artisan_id: string }) => row.artisan_id));

  type Line = QuoteItem & { product_name: string; production_days: number };
  const grouped = new Map<string, Line[]>();
  for (const item of wanted) {
    const product = productMap.get(item.productId);
    const seller = product ? sellerMap.get(product.artisan_id) : null;
    if (!product || !seller || seller.account_type !== "artisan" || seller.approval_status !== "active") continue;
    const variant = item.variantId
      ? (variants ?? []).find((row: { id: string; product_id: string }) => row.id === item.variantId && row.product_id === product.id)
      : null;
    const setting = settingMap.get(product.artisan_id);
    grouped.set(product.artisan_id, [...(grouped.get(product.artisan_id) ?? []), {
      product_name: product.name,
      unit_price: Number(variant?.price ?? product.price),
      quantity: item.quantity,
      weight_grams: product.shipping_weight_grams,
      height_cm: product.shipping_height_cm,
      width_cm: product.shipping_width_cm,
      length_cm: product.shipping_length_cm,
      package_count: product.shipping_package_count,
      production_days: Number(product.production_time_days ?? (product.ready_to_ship ? 0 : setting?.production_time_days ?? 0)),
    }]);
  }
  if (grouped.size === 0) return json({ error: "As peças do carrinho não estão mais à venda." }, 400);

  const results = [];
  for (const [artisanId, lines] of grouped) {
    const seller = sellerMap.get(artisanId)!;
    const setting = settingMap.get(artisanId);
    const storeName = seller.store_name || seller.full_name || "Loja Artenós";
    const originCep = digits(setting?.shipping_origin_cep) || digits(seller.cep);
    const productionDays = Math.max(...lines.map((line) => line.production_days));
    const options: Record<string, unknown>[] = [];
    if (pickupSet.has(artisanId)) {
      const place = seller.city ? `${seller.city}${seller.state ? `/${seller.state}` : ""}` : "";
      options.push({
        id: `retirada-${artisanId}`, provider: "retirada", serviceId: 0,
        serviceName: place ? `Retirar em ${place}` : "Retirar com a loja", companyName: "Retirada na loja",
        price: 0, carrierMinDays: 0, carrierMaxDays: 0, productionDays,
        totalMinDays: productionDays, totalMaxDays: productionDays,
      });
    }
    const incomplete = lines.find((line) =>
      !line.weight_grams || !line.height_cm || !line.width_cm || !line.length_cm || !line.package_count);
    let error = "";
    if (!/^\d{8}$/.test(originCep) || incomplete) {
      error = `A loja ainda não completou os dados de envio${incomplete ? ` de ${incomplete.product_name}` : ""}.`;
    } else {
      const quote = await quoteCarriers({
        apiBase: opts.apiBase, token: opts.token, userAgent: opts.userAgent,
        originCep, destinationCep: opts.destinationCep, items: lines,
      });
      error = quote.error;
      for (const service of quote.services) {
        options.push({
          id: `${artisanId}-${service.serviceId}`, provider: "melhor_envio", serviceId: service.serviceId,
          serviceName: service.serviceName, companyName: service.companyName, price: service.price,
          carrierMinDays: service.carrierMin, carrierMaxDays: service.carrierMax, productionDays,
          totalMinDays: service.carrierMin + productionDays, totalMaxDays: service.carrierMax + productionDays,
        });
      }
    }
    options.sort((a, b) => Number(a.price) - Number(b.price));
    results.push(options.length
      ? { artisanId, storeName, originCep, options, estimate: true }
      : { artisanId, storeName, error: error || "Nenhuma transportadora atende esta rota com os volumes informados.", options: [] });
  }
  return json({ groups: results, estimate: true });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Método não permitido." }, 405);

  try {
    const authorization = request.headers.get("authorization") ?? "";
    const { destinationCep: rawDestinationCep, mode: rawMode, items: rawItems } = await request.json().catch(() => ({}));
    // "buy_now": cota só a peça do "Comprar agora" (buy_now_intents), sem o carrinho.
    // "guest": estimativa para quem ainda não entrou (peças enviadas pelo navegador).
    const buyNow = rawMode === "buy_now";
    const guest = rawMode === "guest";
    if (!guest && !authorization.startsWith("Bearer ")) {
      return json({ error: "Entre na sua conta para calcular o frete." }, 401);
    }
    const destinationCep = digits(rawDestinationCep);
    if (!/^\d{8}$/.test(destinationCep)) {
      return json({ error: "Digite um CEP com 8 números para calcular o frete." }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const publicKey = configuredKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
    const secretKey = configuredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
    const melhorEnvioToken = Deno.env.get("MELHOR_ENVIO_TOKEN") ?? "";
    if (!supabaseUrl || !publicKey || !secretKey || !melhorEnvioToken) {
      return json({ error: "O cálculo de frete está fora do ar por uma configuração da Artenós. Tente de novo mais tarde." }, 503);
    }
    const apiBase = (Deno.env.get("MELHOR_ENVIO_API_URL") ?? "https://sandbox.melhorenvio.com.br").replace(/\/$/, "");
    const userAgent = Deno.env.get("MELHOR_ENVIO_USER_AGENT") ?? "Artenos (artenos.artesanato@gmail.com)";

    if (guest) {
      if (!guestAllowed(request)) {
        return json({ error: "Foram muitas consultas de frete seguidas. Aguarde um minuto e tente de novo." }, 429);
      }
      return await guestEstimate({ supabaseUrl, secretKey, rawItems, destinationCep, apiBase, token: melhorEnvioToken, userAgent });
    }

    const userClient = createClient(supabaseUrl, publicKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const token = authorization.slice("Bearer ".length);
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    if (userError || !userData.user) {
      return json({ error: "Sua sessão terminou. Entre de novo na sua conta para calcular o frete." }, 401);
    }

    const { data, error } = await userClient.rpc("get_cart_shipping_packages", buyNow
      ? { p_destination_cep: destinationCep, p_mode: "buy_now" }
      : { p_destination_cep: destinationCep });
    if (error) throw new Error(error.message);
    const packages = (data ?? []) as ShippingPackage[];
    if (packages.length === 0) {
      return json({ error: buyNow ? "Esta peça não está mais disponível." : "O carrinho está vazio ou possui produtos indisponíveis." }, 400);
    }

    const grouped = new Map<string, ShippingPackage[]>();
    for (const item of packages) {
      grouped.set(item.artisan_id, [...(grouped.get(item.artisan_id) ?? []), item]);
    }

    const admin = createClient(supabaseUrl, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Frete de teste: só para os e-mails listados no segredo SHIPPING_TEST_EMAILS
    // (separados por vírgula). Serve para fazer uma compra real de ponta a ponta com
    // valor baixo. Ninguém mais vê essa opção. Deixe o segredo vazio para desligar.
    const testEmails = (Deno.env.get("SHIPPING_TEST_EMAILS") ?? "")
      .split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
    const offerTestShipping = Boolean(userData.user.email) &&
      testEmails.includes(String(userData.user.email).toLowerCase());

    // Lojas que oferecem retirada (store_pickup_settings, migração 20261119).
    const pickupByArtisan = new Map<string, { place: string }>();
    {
      const ids = [...grouped.keys()];
      const { data: pickups } = await admin.from("store_pickup_settings")
        .select("artisan_id,enabled").in("artisan_id", ids).eq("enabled", true);
      if (pickups?.length) {
        const { data: places } = await admin.from("profiles").select("id,city,state")
          .in("id", pickups.map((row) => row.artisan_id));
        for (const row of pickups) {
          const place = places?.find((profile) => profile.id === row.artisan_id);
          pickupByArtisan.set(row.artisan_id, {
            place: place?.city ? `${place.city}${place.state ? `/${place.state}` : ""}` : "",
          });
        }
      }
    }

    const results = [];
    for (const [artisanId, items] of grouped) {
      const reference = items[0];
      const incomplete = items.find(
        (item) =>
          !/^\d{8}$/.test(digits(item.origin_cep)) ||
          !item.weight_grams ||
          !item.height_cm ||
          !item.width_cm ||
          !item.length_cm ||
          !item.package_count ||
          item.production_time_days == null,
      );
      const productionDays = Math.max(...items.map((item) => Number(item.production_time_days ?? 0)));
      // Opções que não dependem da transportadora: retirada na loja (se a loja ativou)
      // e o frete de teste (só para SHIPPING_TEST_EMAILS).
      const extraServices: Record<string, unknown>[] = [];
      const pickup = pickupByArtisan.get(artisanId);
      if (pickup) {
        extraServices.push({
          client_id: userData.user.id,
          artisan_id: artisanId,
          provider: "retirada",
          destination_cep: destinationCep,
          cart_signature: reference.cart_signature,
          service_id: 0,
          service_name: pickup.place ? `Retirar em ${pickup.place}` : "Retirar com a loja",
          company_name: "Retirada na loja",
          price: 0,
          carrier_delivery_min_days: 0,
          carrier_delivery_max_days: 0,
          production_time_days: productionDays,
          total_delivery_min_days: productionDays,
          total_delivery_max_days: productionDays,
        });
      }
      if (offerTestShipping) {
        extraServices.push({
          client_id: userData.user.id,
          artisan_id: artisanId,
          provider: "teste",
          destination_cep: destinationCep,
          cart_signature: reference.cart_signature,
          service_id: 0,
          service_name: "Frete de teste (combinar entrega)",
          company_name: "Artenós · teste",
          price: 0.5,
          carrier_delivery_min_days: 1,
          carrier_delivery_max_days: 3,
          production_time_days: productionDays,
          total_delivery_min_days: 1 + productionDays,
          total_delivery_max_days: 3 + productionDays,
        });
      }

      // Envio pela transportadora: precisa dos dados de envio completos de cada peça.
      let providerServices: Record<string, unknown>[] = [];
      let providerError = "";
      if (incomplete) {
        providerError = `A loja precisa completar os dados de envio de ${incomplete.product_name}.`;
      } else {
        const quote = await quoteCarriers({
          apiBase, token: melhorEnvioToken, userAgent,
          originCep: digits(reference.origin_cep), destinationCep, items,
        });
        providerError = quote.error;
        providerServices = quote.services.map((service) => ({
          client_id: userData.user.id,
          artisan_id: artisanId,
          provider: "melhor_envio",
          destination_cep: destinationCep,
          cart_signature: reference.cart_signature,
          service_id: service.serviceId,
          service_name: service.serviceName,
          company_name: service.companyName,
          price: service.price,
          carrier_delivery_min_days: service.carrierMin,
          carrier_delivery_max_days: service.carrierMax,
          production_time_days: productionDays,
          total_delivery_min_days: service.carrierMin + productionDays,
          total_delivery_max_days: service.carrierMax + productionDays,
        }));
      }

      if (providerError && extraServices.length === 0) {
        results.push({ artisanId, storeName: reference.store_name, error: providerError, options: [] });
        continue;
      }
      const validServices = [...providerServices, ...extraServices];

      if (validServices.length === 0) {
        results.push({
          artisanId,
          storeName: reference.store_name,
          error: "Nenhuma transportadora atende esta rota com os volumes informados.",
          options: [],
        });
        continue;
      }

      // A escolha de frete do carrinho só é zerada quando o próprio carrinho é recotado.
      if (!buyNow) {
        await admin.from("cart_shipping_selections").delete()
          .eq("client_id", userData.user.id).eq("artisan_id", artisanId);
      }
      const { data: savedQuotes, error: saveError } = await admin
        .from("shipping_quotes")
        .insert(validServices)
        .select("id,provider,service_id,service_name,company_name,price,carrier_delivery_min_days,carrier_delivery_max_days,production_time_days,total_delivery_min_days,total_delivery_max_days,expires_at")
        .order("price", { ascending: true });
      if (saveError) throw new Error("Não foi possível salvar as opções de frete.");

      results.push({
        artisanId,
        storeName: reference.store_name,
        originCep: digits(reference.origin_cep),
        options: (savedQuotes ?? []).map((quote) => ({
          id: quote.id,
          provider: quote.provider,
          serviceId: quote.service_id,
          serviceName: quote.service_name,
          companyName: quote.company_name,
          price: Number(quote.price),
          carrierMinDays: quote.carrier_delivery_min_days,
          carrierMaxDays: quote.carrier_delivery_max_days,
          productionDays: quote.production_time_days,
          totalMinDays: quote.total_delivery_min_days,
          totalMaxDays: quote.total_delivery_max_days,
          expiresAt: quote.expires_at,
        })),
      });
    }

    return json({ groups: results });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Não foi possível calcular o frete.";
    return json({ error: message }, 500);
  }
});
