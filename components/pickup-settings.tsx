"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getSupabase } from "@/lib/supabase";

type Settings = { enabled: boolean; address: string | null; instructions: string | null; city: string | null; state: string | null };

// Minha loja: a loja escolhe se aceita retirada no local. Quando ativa, o cliente vê
// "Retirada na loja (grátis)" entre as opções de entrega; o endereço só aparece depois do pagamento.
export function PickupSettings() {
  const [available, setAvailable] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [address, setAddress] = useState("");
  const [instructions, setInstructions] = useState("");
  const [place, setPlace] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.resolve(getSupabase().rpc("get_my_pickup_settings")).then(({ data, error }) => {
      if (!active) return;
      if (error) return setAvailable(false); // banco sem a migração 20261119
      const row = (Array.isArray(data) ? data[0] : data) as Settings | null;
      setEnabled(Boolean(row?.enabled));
      setAddress(row?.address ?? "");
      setInstructions(row?.instructions ?? "");
      setPlace(row?.city ? `${row.city}${row.state ? `/${row.state}` : ""}` : "");
    });
    return () => { active = false; };
  }, []);

  async function save() {
    if (enabled && address.trim().length < 5) return toast.error("Informe o endereço de retirada (rua, número e bairro).");
    setSaving(true);
    const { error } = await getSupabase().rpc("save_my_pickup_settings", {
      p_enabled: enabled, p_address: address.trim() || null, p_instructions: instructions.trim() || null,
    });
    setSaving(false);
    if (error) return toast.error(error.message || "Não foi possível salvar a retirada.");
    toast.success(enabled ? "Retirada no local ativada." : "Retirada no local desativada.");
  }

  if (!available) return null;

  return (
    <div className="pickup-settings">
      <label className="pickup-toggle">
        <span>
          <strong>Retirada no local</strong>
          <small>
            O cliente compra pelo site e busca a peça com você, sem frete{place ? ` (aparece como "Retirar em ${place}")` : ""}.
            O endereço só é mostrado a quem comprou, depois do pagamento.
          </small>
        </span>
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
      </label>
      {enabled && (
        <>
          <label className="pickup-field">
            <span>Endereço de retirada</span>
            <input value={address} maxLength={300} onChange={(event) => setAddress(event.target.value)}
              placeholder="Rua, número, bairro (e complemento, se houver)" />
          </label>
          <label className="pickup-field">
            <span>Dias, horários e instruções <em>opcional</em></span>
            <textarea rows={2} maxLength={500} value={instructions} onChange={(event) => setInstructions(event.target.value)}
              placeholder="Ex.: Segunda a sexta, das 9h às 17h. Avise pelo chat antes de vir." />
          </label>
        </>
      )}
      <button type="button" className="pickup-save" disabled={saving} onClick={() => void save()}>
        {saving ? "Salvando…" : "Salvar retirada"}
      </button>
    </div>
  );
}
