"use client";

import { useState } from "react";
import { AdminPageHead, LoadState } from "@/components/admin-ui";
import { ReturnCard, useReturnRequests } from "@/components/returns";
import { OPEN_RETURN_STATUSES } from "@/lib/returns";

// Todos os pedidos de devolução/cancelamento. "Em análise pela Artenós" = cliente pediu ajuda após recusa.
export default function AdminReturnsPage() {
  const { requests, available, loading, reload } = useReturnRequests("admin");
  const [filter, setFilter] = useState<"open" | "escalated" | "all">("open");
  const list = requests.filter((request) => filter === "all" ? true
    : filter === "escalated" ? request.status === "escalated" : OPEN_RETURN_STATUSES.includes(request.status));
  const escalated = requests.filter((request) => request.status === "escalated").length;

  return (
    <div className="adm-page">
      <AdminPageHead eyebrow="Atendimento" title="Devoluções e cancelamentos"
        description="Acompanhe os pedidos entre clientes e lojas. Quando a loja recusa, o cliente pode pedir ajuda: aí a decisão é sua — reembolsar pelo Mercado Pago ou encerrar com uma explicação." />
      <div className="adm-filters" role="group" aria-label="Filtrar devoluções">
        {([["open", "Em andamento"], ["escalated", `Precisam de você (${escalated})`], ["all", "Todos"]] as const).map(([value, label]) => (
          <button key={value} type="button" className={`adm-btn ${filter === value ? "" : "adm-btn--ghost"}`}
            aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
        ))}
      </div>
      <LoadState loading={loading} error={available ? "" : "O banco ainda não tem devoluções. Execute supabase/migrations/20261118_split_devolucoes.sql."} onRetry={reload}>
        <div className="return-list">
          {list.length === 0 && <div className="adm-card">Nenhum caso aqui.</div>}
          {list.map((request) => <ReturnCard key={request.id} request={request} onChanged={reload} showOrder />)}
        </div>
      </LoadState>
    </div>
  );
}
