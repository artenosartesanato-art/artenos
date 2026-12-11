"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { SPLIT_BLOCKED_PREFIX } from "@/lib/payment-messages";

type AccountStatus = {
  connected: boolean;
  status: string;
  mp_user_id: string;
  connected_at: string;
  expires_at: string | null;
  last_error: string | null;
  split_verified_at?: string | null;
};

const RESULT: Record<string, { text: string; error?: boolean }> = {
  conectado: { text: "Conta do Mercado Pago conectada e testada: o Mercado Pago aceitou separar a comissão. As próximas vendas caem direto na sua conta." },
  "conectado-sem-teste": {
    text: "Conta do Mercado Pago conectada. Não conseguimos testar a divisão agora (por exemplo, a conta ainda não tem chave Pix no Mercado Pago). Se o Mercado Pago recusar na primeira venda, nada é cobrado da cliente e a venda passa para a Artenós, com repasse por Pix.",
  },
  "comissao-recusada": {
    text: "O Mercado Pago não aceita separar a comissão da Artenós nesta conta, então as vendas continuam caindo na Artenós e o repasse é feito por Pix. Confira se entrou com a conta da loja (e não com a da Artenós) e conecte de novo; se continuar, fale com a Artenós.",
    error: true,
  },
  "mesma-conta": {
    text: "Você conectou de novo a mesma conta que o Mercado Pago já tinha recusado, então as vendas continuam caindo na Artenós. Saia da conta no app ou site do Mercado Pago, entre com a conta da loja e conecte de novo.",
    error: true,
  },
  expirado: { text: "A autorização no Mercado Pago expirou ou foi cancelada antes de terminar. Toque em Conectar Mercado Pago de novo.", error: true },
  "em-uso": { text: "Esta conta do Mercado Pago já está ligada a outra loja da Artenós. Entre no Mercado Pago com a conta desta loja e conecte de novo.", error: true },
  "conta-artenos": {
    text: "Essa é a conta do Mercado Pago da própria Artenós, que não pode receber a comissão dela mesma. Conecte a conta da loja; sem conexão, as vendas caem na Artenós e são repassadas por Pix.",
    error: true,
  },
  erro: { text: "O Mercado Pago não confirmou a conexão agora. Tente de novo em alguns minutos; se continuar, fale com a Artenós.", error: true },
};

// Loja conecta a própria conta do Mercado Pago (split): o cliente paga, o Mercado Pago
// separa a comissão da Artenós e o resto cai direto na conta da loja.
export function MercadoPagoConnect() {
  const supabase = getSupabase();
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_payment_account_status");
    if (error) {
      // Banco sem a migração 20261118: não mostra a seção.
      setAvailable(false);
      return;
    }
    setAccount(((Array.isArray(data) ? data[0] : data) ?? null) as AccountStatus | null);
  }, [supabase]);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("mp");
    const timer = window.setTimeout(() => {
      if (result && RESULT[result]) setNotice(RESULT[result]);
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function connect() {
    setBusy(true);
    setNotice(null);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Faça login novamente.");
      const response = await fetch("/api/mercadopago/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: "{}",
      });
      const result = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!response.ok || !result.url) throw new Error(result.error ?? "Não foi possível iniciar a conexão.");
      window.location.href = result.url;
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Não foi possível iniciar a conexão.", error: true });
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Desconectar o Mercado Pago? As próximas vendas voltam a cair na conta da Artenós e o repasse é feito por Pix.")) return;
    setBusy(true);
    const { error } = await supabase.rpc("disconnect_my_payment_account");
    setBusy(false);
    if (error) return setNotice({ text: "Não foi possível desconectar agora. Atualize a página e tente de novo; se continuar, fale com a Artenós.", error: true });
    setNotice({ text: "Mercado Pago desconectado." });
    await load();
  }

  if (!available) return null;
  const connected = account?.connected;
  // O Mercado Pago recusou a comissão nesta conta: as vendas caem na Artenós até a loja conectar de novo.
  const splitBlocked = Boolean(account?.last_error?.startsWith(SPLIT_BLOCKED_PREFIX));

  return (
    <section className="mp-connect" aria-labelledby="mp-connect-title">
      <h2 id="mp-connect-title">Receber direto no Mercado Pago</h2>
      {notice && (
        <p className={`an-alert ${notice.error ? "an-alert--error" : "an-alert--info"}`} role="status">{notice.text}</p>
      )}
      {connected ? (
        <>
          <p>
            <strong>Conta conectada</strong> (ID {account!.mp_user_id}) desde{" "}
            {new Date(account!.connected_at).toLocaleDateString("pt-BR")}.{" "}
            {!splitBlocked &&
              "Em cada venda, o Mercado Pago separa a comissão da Artenós e o restante (peças + frete) cai direto na sua conta, sem esperar repasse."}
          </p>
          {!splitBlocked && account!.split_verified_at && (
            <p className="mp-connect__verified">
              Divisão da comissão testada em {new Date(account!.split_verified_at).toLocaleDateString("pt-BR")}.
            </p>
          )}
          {account!.last_error && <p className="an-alert an-alert--error" role="alert">Atenção: {account!.last_error}</p>}
          <button type="button" className="an-btn an-btn--ghost" disabled={busy} onClick={() => void disconnect()}>
            {splitBlocked ? "Desconectar para conectar de novo" : "Desconectar"}
          </button>
        </>
      ) : (
        <>
          <p>
            Conecte a sua conta do Mercado Pago para receber cada venda na hora, direto na sua conta. Sem conta
            conectada, o valor fica com a Artenós e é repassado por Pix na chave abaixo.
            {account?.status === "error" && " A conexão anterior expirou: conecte de novo."}
          </p>
          <button type="button" className="an-btn an-btn--moss" disabled={busy} aria-busy={busy} onClick={() => void connect()}>
            {busy ? "Abrindo o Mercado Pago…" : "Conectar Mercado Pago"}
          </button>
        </>
      )}
    </section>
  );
}
