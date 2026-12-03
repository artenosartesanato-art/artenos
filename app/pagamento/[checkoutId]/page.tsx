'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { initMercadoPago, Payment } from '@mercadopago/sdk-react';
// Ajuste o caminho se o seu arquivo não estiver em lib/supabase.ts
import { getSupabase } from '../../../lib/supabase';
import { notifyCartChanged } from '@/components/marketplace-state';
import { pendingMessage, rejectionMessage } from '@/lib/payment-messages';
import '../../storefront.css';
import '../payment.css';

type Checkout = {
  id: string;
  integration_version: number | null;
  status: 'pending' | 'awaiting_payment' | 'approved' | 'cancelled' | 'refunded';
  total_amount: number;
  mp_status: string | null;
  mp_status_detail: string | null;
  payment_method: string | null;
  pix_qr_code: string | null;
  pix_qr_code_base64: string | null;
  paid_at: string | null;
  receipt_sent_at: string | null;
  created_at: string;
  pix_expires_at: string | null;
  shipping_snapshot: { price: number; company_name: string; service_name: string }[] | null;
};

type Item = {
  id: string; product_name: string; unit_price: number; quantity: number; line_total: number;
  // Presentes após as migrações de 20261029 (disponibilidade e observações).
  made_to_order?: boolean; product_summary?: string | null; customer_notes?: string | null;
};

const brl = (value: number | string) => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });


function methodLabel(method: string | null) {
  if (method === 'bank_transfer' || method === 'pix') return 'Pix';
  if (method === 'credit_card') return 'Cartão de crédito';
  return method ?? '—';
}

export default function PagamentoPage() {
  const supabase = getSupabase();
  const { checkoutId } = useParams<{ checkoutId: string }>();

  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [email, setEmail] = useState('');
  // Aviso no topo: 'info' (andamento) ou 'error' (algo deu errado e o que fazer).
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'error' } | null>({ text: 'Carregando sua compra…', tone: 'info' });
  const noticeRef = useRef<HTMLParagraphElement | null>(null);
  const setMessage = useCallback((text: string, tone: 'info' | 'error' = 'error') => {
    setNotice(text ? { text, tone } : null);
  }, []);
  // Erro aparece no topo: leva a pessoa até ele (no celular, o botão Pagar fica bem abaixo).
  useEffect(() => {
    if (notice?.tone !== 'error' || !noticeRef.current) return;
    noticeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    noticeRef.current.focus({ preventScroll: true });
  }, [notice]);
  const [copied, setCopied] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // Chave pública de quem recebe (a loja, no split; a Artenós, no modelo central).
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [prepareError, setPrepareError] = useState('');
  const syncing = useRef(false);
  const initializedKey = useRef<string | null>(null);

  // ---------- carregar a compra ----------
  const load = useCallback(async () => {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      setMessage('Sua sessão terminou, por isso não conseguimos mostrar a compra. Entre de novo na sua conta e volte para esta página.');
      return null;
    }
    setEmail(sessionData.session.user.email ?? '');

    const { data, error } = await supabase
      .from('checkouts')
      .select('id, integration_version, status, total_amount, mp_status, mp_status_detail, payment_method, pix_qr_code, pix_qr_code_base64, paid_at, receipt_sent_at, created_at, pix_expires_at, shipping_snapshot')
      .eq('id', checkoutId)
      .maybeSingle();

    if (error) {
      console.error('Erro ao consultar compra:', error);
      setMessage(error.code === '42703'
        ? 'O pagamento está em manutenção e nenhuma cobrança foi feita. Tente de novo mais tarde.'
        : 'Não conseguimos carregar sua compra agora (falha de conexão). Atualize a página em instantes.');
      return null;
    }
    if (!data) {
      setMessage('Esta compra não foi encontrada na sua conta. Confira se entrou com o mesmo e-mail usado no carrinho.');
      return null;
    }
    if (data.integration_version !== 2 && data.status !== 'approved') {
      setMessage('Esta compra é de uma versão antiga do site e não pode ser paga. Cancele e faça a compra de novo pelo carrinho.');
      return null;
    }

    // Resumo da peça e observações para a loja; sem a migração, só o básico.
    const detailed = await supabase
      .from('checkout_items')
      .select('id, product_name, unit_price, quantity, line_total, made_to_order, product_summary, customer_notes')
      .eq('checkout_id', checkoutId);
    const itemRows: Item[] | null = detailed.error
      ? (await supabase
        .from('checkout_items')
        .select('id, product_name, unit_price, quantity, line_total')
        .eq('checkout_id', checkoutId)).data
      : detailed.data;

    setCheckout(data as Checkout);
    if (data.status === 'approved') notifyCartChanged();
    setItems((itemRows ?? []) as Item[]);
    // Mostra o motivo da última recusa (o cartão recusado volta a compra para "pendente").
    if (data.status === 'pending' && data.mp_status === 'rejected' && data.mp_status_detail &&
        !['invalid_request', 'pix_key_not_enabled'].includes(data.mp_status_detail)) {
      setMessage('A última tentativa não foi aprovada. ' + rejectionMessage(data.mp_status_detail));
    } else if (data.status === 'awaiting_payment' && pendingMessage(data.mp_status_detail)) {
      setMessage(pendingMessage(data.mp_status_detail), 'info');
    } else {
      setMessage('');
    }
    return data as Checkout;
  }, [supabase, checkoutId, setMessage]);

  // ---------- pergunta ao servidor como está o pagamento ----------
  const sync = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      const response = await fetch('/api/checkout/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ checkoutId }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Não conseguimos falar com o Mercado Pago para conferir o pagamento. Tente de novo em instantes.');
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não conseguimos conferir o pagamento agora. Tente de novo em instantes.');
    } finally {
      syncing.current = false;
    }
  }, [supabase, checkoutId, load, setMessage]);

  // Antes de mostrar o formulário: o servidor decide split × central e devolve a chave certa.
  useEffect(() => {
    if (checkout?.status !== 'pending' || publicKey) return;
    let active = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      const response = await fetch('/api/checkout/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ checkoutId }),
      });
      const result = (await response.json().catch(() => ({}))) as { publicKey?: string; error?: string };
      if (!active) return;
      if (!response.ok || !result.publicKey) {
        setPrepareError(result.error ?? 'Não conseguimos abrir o formulário de pagamento agora. Atualize a página em instantes.');
        return;
      }
      if (initializedKey.current !== result.publicKey) {
        initMercadoPago(result.publicKey, { locale: 'pt-BR' });
        initializedKey.current = result.publicKey;
      }
      setPrepareError('');
      setPublicKey(result.publicKey);
    })();
    return () => { active = false; };
  }, [checkout?.status, publicKey, supabase, checkoutId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      load().then((loaded) => {
        if (loaded && loaded.status !== 'approved') void sync();
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load, sync]);

  // Enquanto espera o Pix (ou análise do cartão), confere a cada 4 segundos.
  useEffect(() => {
    if (checkout?.status !== 'awaiting_payment') return;
    const timer = setInterval(() => void sync(), 4000);
    return () => clearInterval(timer);
  }, [checkout?.status, sync]);

  // ---------- Payment Brick (cartão e Pix) ----------
  const initialization = useMemo(
    () => ({ amount: Number(checkout?.total_amount ?? 0), payer: { email, entityType: 'individual' as const } }),
    [checkout?.total_amount, email]
  );

  const customization = useMemo(
    () => ({
      paymentMethods: {
        creditCard: 'all' as const,
        bankTransfer: 'all' as const, // Pix
        maxInstallments: 12,
      },
    }),
    []
  );

  const onSubmit = useCallback(
    async ({ formData }: { formData: unknown }) => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        setMessage('Sua sessão terminou e nada foi cobrado. Entre de novo na sua conta e volte para esta página.');
        throw new Error('Sessão expirada');
      }

      const response = await fetch('/api/checkout/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({
          checkoutId,
          formData,
          publicKey,
          deviceId: (window as unknown as { MP_DEVICE_SESSION_ID?: string }).MP_DEVICE_SESSION_ID,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        error?: string; code?: string; status?: string; statusDetail?: string | null;
      };

      if (!response.ok) {
        const text = result.error ?? 'Não conseguimos enviar o pagamento ao Mercado Pago. Toque em Atualizar status antes de tentar de novo.';
        if (result.code === 'route_changed') {
          // Quem recebe mudou (ex.: a loja passou a receber pela Artenós): o formulário
          // precisa abrir de novo com a chave certa.
          await load();
          setPublicKey(null);
        }
        setMessage(text);
        throw new Error(text);
      }

      await load();
      if (result.status === 'rejected') {
        setMessage('Pagamento não aprovado. ' + rejectionMessage(result.statusDetail));
      } else if (pendingMessage(result.statusDetail)) {
        setMessage(pendingMessage(result.statusDetail), 'info');
      }
    },
    [supabase, checkoutId, load, publicKey, setMessage]
  );

  async function copyPix() {
    if (!checkout?.pix_qr_code) return;
    try {
      await navigator.clipboard.writeText(checkout.pix_qr_code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage('Seu navegador não deixou copiar automaticamente. Toque no código abaixo, selecione tudo e copie.', 'info');
    }
  }

  async function cancelCheckout() {
    if (!window.confirm('Cancelar esta compra e liberar os produtos reservados?')) return;
    setCancelling(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error('Sua sessão terminou. Entre de novo na sua conta para cancelar a compra.');
      const response = await fetch('/api/checkout/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ checkoutId }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Não conseguimos cancelar agora. Toque em Atualizar status e tente de novo.');
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não conseguimos cancelar agora. Toque em Atualizar status e tente de novo.');
    } finally {
      setCancelling(false);
    }
  }

  // ---------- tela ----------
  const summary = (
    <section className="payment-summary">
      <h2>Sua compra</h2>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <span>
              {item.product_name}
              {item.made_to_order && <small className="payment-item-tag">Sob encomenda</small>}
              {item.product_summary && <small className="payment-item-summary">{item.product_summary}</small>}
              {item.customer_notes && <small className="payment-item-notes">Observações: {item.customer_notes}</small>}
              <small>{item.quantity} × {brl(item.unit_price)}</small>
            </span>
            <strong>{brl(item.line_total)}</strong>
          </li>
        ))}
      </ul>
      <p className="payment-amount"><span>Produtos</span><span>{brl(items.reduce((sum, item) => sum + Number(item.line_total), 0))}</span></p>
      {checkout?.shipping_snapshot?.map((shipping, index) => (
        <p className="payment-amount" key={index}>
          <span>Frete · {shipping.company_name}<small>{shipping.service_name}</small></span>
          <span>{brl(shipping.price)}</span>
        </p>
      ))}
      {checkout && (
        <p className="payment-total">
          <span>Total a pagar</span><strong>{brl(checkout.total_amount)}</strong>
        </p>
      )}
    </section>
  );

  return (
    <div className="store-page payment-page">
    <main id="conteudo" tabIndex={-1} className="payment-main">
      <Link className="payment-back" href="/carrinho">← Voltar ao carrinho</Link>
      <p className="payment-eyebrow">Feito à mão, escolhido por você</p>
      <h1>Pagamento</h1>
      <p className="payment-intro">Confira sua compra e escolha como pagar. A confirmação é feita pelo Mercado Pago.</p>
      <ol className="payment-steps" aria-label="Etapas da compra">
        <li>Carrinho</li><li aria-current={checkout?.status === 'approved' ? undefined : 'step'}>Pagamento</li><li aria-current={checkout?.status === 'approved' ? 'step' : undefined}>Confirmação</li>
      </ol>
      {notice && (
        <p
          ref={noticeRef}
          className={`payment-notice${notice.tone === 'error' ? ' payment-notice--error' : ''}`}
          role={notice.tone === 'error' ? 'alert' : 'status'}
          tabIndex={-1}
        >
          {notice.text}
        </p>
      )}

      {checkout?.status === 'approved' && (
        <section className="payment-card">
          <h2>Pagamento aprovado — comprovante</h2>
          <p>
            Pedido: {checkout.id}
            <br />
            Data: {checkout.paid_at ? new Date(checkout.paid_at).toLocaleString('pt-BR') : '—'}
            <br />
            Forma de pagamento: {methodLabel(checkout.payment_method)}
          </p>
          {summary}
          <p>
            {checkout.receipt_sent_at
              ? `Enviamos o comprovante para ${email}.`
              : 'Você pode salvar este comprovante em PDF. O envio por e-mail ainda não foi confirmado.'}
          </p>
          <button type="button" onClick={() => window.print()}>
            Imprimir / salvar em PDF
          </button>
          <Link className="payment-receipt-link" href="/mensagens">Ir para as mensagens do pedido</Link>
        </section>
      )}

      {checkout && (checkout.status === 'cancelled' || checkout.status === 'refunded') && (
        <p>
          {checkout.status === 'refunded' ? 'Este pagamento foi reembolsado.' : 'Esta compra foi substituída por outra.'}{' '}
          <Link href="/carrinho">Voltar ao carrinho</Link>
        </p>
      )}

      {checkout?.status === 'awaiting_payment' && (
        <section className="payment-card">
          {summary}
          {checkout.pix_qr_code ? (
            <>
              <h2>Pague com Pix</h2>
              <p>Abra o app do seu banco, escolha Pix e leia o QR Code ou use o código copia e cola.</p>
              {checkout.pix_expires_at && <p>Válido até {new Date(checkout.pix_expires_at).toLocaleString('pt-BR')}.</p>}
              {checkout.pix_qr_code_base64 && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`data:image/png;base64,${checkout.pix_qr_code_base64}`}
                  alt="QR Code do Pix"
                  width={220}
                  height={220}
                />
              )}
              <p>
                <textarea aria-label="Código Pix copia e cola" readOnly value={checkout.pix_qr_code} rows={4} />
              </p>
              <button type="button" onClick={copyPix}>
                {copied ? 'Copiado!' : 'Copiar código Pix'}
              </button>
              <p>Aguardando o pagamento... esta tela atualiza sozinha quando o Pix for confirmado.</p>
            </>
          ) : (
            <p>Pagamento em análise. Aguarde, esta tela atualiza sozinha.</p>
          )}
        </section>
      )}

      {checkout?.status === 'pending' && (
        <section className="payment-card">
          {summary}
          <h2>Forma de pagamento</h2>
          {publicKey ? <Payment
            key={publicKey}
            initialization={initialization}
            customization={customization}
            onSubmit={onSubmit}
            onError={() => setMessage('O formulário do Mercado Pago não carregou (conexão instável ou bloqueador de anúncios). Atualize a página e tente de novo.')}
          /> : prepareError ? <p className="payment-notice payment-notice--error" role="alert">{prepareError}</p> : <p role="status">Preparando o pagamento…</p>}
        </section>
      )}
      {checkout && ['pending', 'awaiting_payment'].includes(checkout.status) && (
        <div className="payment-actions">
          <button type="button" onClick={() => void sync()}>Atualizar status</button>
          <button type="button" className="payment-cancel" disabled={cancelling} onClick={() => void cancelCheckout()}>
            {cancelling ? 'Confirmando cancelamento…' : 'Cancelar esta compra'}
          </button>
          <p>Os itens estão reservados para esta compra. Para alterar produtos ou endereço, cancele antes de iniciar outra.</p>
        </div>
      )}
    </main>
    </div>
  );
}
