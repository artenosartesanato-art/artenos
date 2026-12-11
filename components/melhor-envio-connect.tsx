"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";

type AccountStatus = {
  connected: boolean;
  status: string;
  account_name: string | null;
  account_email: string | null;
  connected_at: string;
  expires_at: string | null;
  last_error: string | null;
};

const RESULT: Record<string, { text: string; error?: boolean }> = {
  conectado: { text: "Melhor Envio conectado. Agora você já pode gerar etiquetas direto em Vendas." },
  expirado: { text: "A autorização no Melhor Envio expirou ou foi cancelada antes de terminar. Toque em Conectar meu Melhor Envio de novo.", error: true },
  "em-uso": { text: "Esta conta do Melhor Envio já está ligada a outra loja da Artenós. Entre com a conta desta loja e conecte de novo.", error: true },
  erro: { text: "O Melhor Envio não confirmou a conexão agora. Tente de novo em alguns minutos; se continuar, fale com a Artenós.", error: true },
};

// A loja conecta a PRÓPRIA conta do Melhor Envio: as etiquetas são pagas com o saldo dela,
// que já recebe o frete de cada venda.
export function MelhorEnvioConnect({ onChange }: { onChange?: (connected: boolean) => void }) {
  const supabase = getSupabase();
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  // Em ref: um onChange novo a cada render não pode recarregar a conta em loop.
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_shipping_account_status");
    if (error) {
      // Banco sem a migração 20261211: não mostra a seção.
      setAvailable(false);
      return;
    }
    const row = ((Array.isArray(data) ? data[0] : data) ?? null) as AccountStatus | null;
    setAccount(row);
    onChangeRef.current?.(Boolean(row?.connected));
  }, [supabase]);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("me");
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
      const response = await fetch("/api/melhorenvio/oauth/start", {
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
    if (!window.confirm("Desconectar o Melhor Envio? As etiquetas já geradas continuam valendo, mas você não poderá gerar novas pelo site até conectar de novo.")) return;
    setBusy(true);
    const { error } = await supabase.rpc("disconnect_my_shipping_account");
    setBusy(false);
    if (error) return setNotice({ text: "Não foi possível desconectar agora. Atualize a página e tente de novo.", error: true });
    setNotice({ text: "Melhor Envio desconectado." });
    await load();
  }

  if (!available) {
    return (
      <section className="me-connect" aria-labelledby="me-connect-title">
        <h2 id="me-connect-title">Conectar o Melhor Envio</h2>
        <p>A geração de etiquetas pelo site ainda está sendo ativada pela Artenós. Enquanto isso, envie por fora e informe o código de rastreio na venda.</p>
      </section>
    );
  }
  const connected = account?.connected;

  return (
    <section className="me-connect" aria-labelledby="me-connect-title">
      <h2 id="me-connect-title">Sua conta do Melhor Envio</h2>
      {notice && (
        <p className={`an-alert ${notice.error ? "an-alert--error" : "an-alert--info"}`} role="status">{notice.text}</p>
      )}
      {connected ? (
        <>
          <p>
            <strong>Conectada</strong>
            {account!.account_name || account!.account_email
              ? ` (${[account!.account_name, account!.account_email].filter(Boolean).join(" · ")})`
              : ""}{" "}
            desde {new Date(account!.connected_at).toLocaleDateString("pt-BR")}. Em Vendas, cada pedido pago ganha o
            botão <b>Gerar etiqueta</b>.
          </p>
          {account!.last_error && <p className="an-alert an-alert--error" role="alert">Atenção: {account!.last_error}</p>}
          <button type="button" className="an-btn an-btn--ghost" disabled={busy} onClick={() => void disconnect()}>
            Desconectar
          </button>
        </>
      ) : (
        <>
          <p>
            Conecte a sua conta do Melhor Envio para comprar e imprimir etiquetas aqui mesmo, com o rastreio preenchido
            sozinho. Não tem conta? Ela é criada na hora, de graça, quando você tocar no botão.
            {account?.status === "error" && " A conexão anterior venceu: conecte de novo."}
          </p>
          <button type="button" className="an-btn an-btn--moss" disabled={busy} aria-busy={busy} onClick={() => void connect()}>
            {busy ? "Abrindo o Melhor Envio…" : "Conectar meu Melhor Envio"}
          </button>
        </>
      )}
    </section>
  );
}
