"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";

type PickupInfo = { address: string | null; instructions: string | null; city: string | null; state: string | null; store_name: string | null };

// Pedido com retirada na loja: endereço e instruções (só para quem comprou e para a loja).
export function OrderPickupInfo({ orderId, status }: { orderId: string; status: string }) {
  const [info, setInfo] = useState<PickupInfo | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.resolve(getSupabase().rpc("get_order_pickup", { p_order_id: orderId })).then(({ data, error }) => {
      if (!active || error) return;
      setInfo(((Array.isArray(data) ? data[0] : data) ?? null) as PickupInfo | null);
    });
    return () => { active = false; };
  }, [orderId]);

  return (
    <div className="order-pickup an-alert an-alert--info">
      <div>
        <strong>Retirada na loja{info?.store_name ? ` · ${info.store_name}` : ""}</strong>
        <span>
          {status === "shipped" || status === "out_for_delivery"
            ? "Sua peça está pronta! Combine o melhor horário pela conversa do pedido."
            : status === "delivered"
              ? "Peça retirada."
              : "A loja avisa aqui quando a peça estiver pronta para retirada."}
        </span>
        {info?.address && (
          <span>
            Endereço: {info.address}{info.city ? ` · ${info.city}${info.state ? `/${info.state}` : ""}` : ""}
          </span>
        )}
        {info?.instructions && <span>Horários e instruções: {info.instructions}</span>}
      </div>
    </div>
  );
}
