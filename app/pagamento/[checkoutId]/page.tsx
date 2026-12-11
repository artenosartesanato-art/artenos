'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { initMercadoPago, Payment } from '@mercadopago/sdk-react';
import { ArrowLeft, Check, CheckCircle2, Clock3, Copy, LoaderCircle, LockKeyhole, Printer, RefreshCw, X, XCircle } from '@/components/icons';
import { Dialog } from '@/components/ui/dialog';
// Ajuste o caminho se o seu arquivo não estiver em lib/supabase.ts
import { getSupabase } from '../../../lib/supabase';
import { notifyCartChanged } from '@/components/marketplace-state';
import { pendingMessage, rejectionMessage } from '@/lib/payment-messages';
import '../../storefront.css';
import '../../carrinho/cart.css';
import '../payment.css';

type Checkout = {
  id: string;
  integration_version: number | null;
  // 'buy_now' = "Comprar agora" (só essa peça, sem passar pelo carrinho).
  source?: 'cart' | 'buy_now' | null;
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
  // Janela "Cancelar esta compra?" e o que a pessoa escolheu para o carrinho.
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cartOutcome, setCartOutcome] = useState<'kept' | 'removed' | null>(null);
  // Chave pública de quem recebe (a loja, no split; a Artenós, no modelo central).
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [prepareError, setPrepareError] = useState('');
  // Muda após um cartão recusado: o formulário abre limpo para a nova tentativa.
  const [brickRound, setBrickRound] = useState(0);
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
      .select('id, integration_version, source, status, total_amount, mp_status, mp_status_detail, payment_method, pix_qr_code, pix_qr_code_base64, paid_at, receipt_sent_at, created_at, pix_expires_at, shipping_snapshot')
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
      // Mesmas cores, cantos e botão da plataforma (ver app/globals.css).
      visual: {
        hideFormTitle: true,
        style: {
          theme: 'default' as const,
          customVariables: {
            baseColor: '#566044', // musgo: botão Pagar e opção escolhida, como "Ir para o pagamento"
            baseColorFirstVariant: '#454d36',
            baseColorSecondVariant: '#edf0e5',
            buttonTextColor: '#ffffff',
            textPrimaryColor: '#4b3026',
            textSecondaryColor: '#6b5a4e',
            formBackgroundColor: '#ffffff',
            inputBackgroundColor: '#ffffff',
            outlinePrimaryColor: '#9c7c68',
            outlineSecondaryColor: '#ead8ca',
            successColor: '#566044',
            errorColor: '#a23827',
            fontWeightSemiBold: '700',
            borderRadiusSmall: '8px',
            borderRadiusMedium: '12px',
            borderRadiusLarge: '18px',
            borderRadiusFull: '999px',
            formPadding: '16px',
            inputFocusedBoxShadow: '0 0 0 3px rgb(86 96 68 / 0.28)',
            inputErrorFocusedBoxShadow: '0 0 0 3px rgb(162 56 39 / 0.22)',
          },
        },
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
        setBrickRound((round) => round + 1);
      } else if (pendingMessage(result.statusDetail)) {
        setMessage(pendingMessage(result.statusDetail), 'info');
      }
    },
    [supabase, checkoutId, load, publicKey, setMessage]
  );

  // O <Payment> do Mercado Pago desmonta e recria o formulário sempre que muda a
  // identidade de onSubmit/onError. Qualquer atualização desta tela (ex.: a
  // conferência do status, que no celular termina depois de a pessoa já ter
  // escolhido "Cartão") apagava os dados digitados e voltava à escolha Pix/cartão.
  // Por isso o Brick recebe funções fixas, que chamam a versão mais recente.
  const onSubmitRef = useRef(onSubmit);
  useEffect(() => { onSubmitRef.current = onSubmit; }, [onSubmit]);
  const brickSubmit = useCallback((data: { formData: unknown }) => onSubmitRef.current(data), []);
  const brickError = useCallback((error: { type?: string } | undefined) => {
    console.error('Payment Brick:', error);
    // Erros não críticos (ex.: consulta da bandeira) não impedem pagar: o próprio
    // formulário mostra o aviso no campo. Só o erro crítico pede para atualizar.
    if (error?.type !== 'critical') return;
    setMessage('O formulário do Mercado Pago não carregou (conexão instável ou bloqueador de anúncios). Atualize a página e tente de novo.');
  }, [setMessage]);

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

  async function cancelCheckout(keepInCart: boolean) {
    setCancelling(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error('Sua sessão terminou. Entre de novo na sua conta para cancelar a compra.');
      const response = await fetch('/api/checkout/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ checkoutId, keepInCart }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string; keptInCart?: boolean; cartError?: boolean };
      if (!response.ok) throw new Error(result.error ?? 'Não conseguimos cancelar agora. Toque em Atualizar status e tente de novo.');
      setCancelOpen(false);
      setCartOutcome(result.keptInCart === false ? 'removed' : 'kept');
      notifyCartChanged();
      await load();
      if (result.cartError) {
        setMessage('A compra foi cancelada e nada foi cobrado, mas não conseguimos tirar as peças do carrinho. Remova pelo carrinho, se quiser.', 'info');
      } else {
        setMessage('');
      }
    } catch (error) {
      setCancelOpen(false);
      setMessage(error instanceof Error ? error.message : 'Não conseguimos cancelar agora. Toque em Atualizar status e tente de novo.');
    } finally {
      setCancelling(false);
    }
  }

  // ---------- tela ----------
  const productsTotal = items.reduce((sum, item) => sum + Number(item.line_total), 0);
  const summary = (
    <aside className="cart-summary payment-summary" aria-labelledby="pagamento-resumo">
      <h2 id="pagamento-resumo">Resumo</h2>
      <ul className="payment-items">
        {items.map((item) => (
          <li key={item.id}>
            <div>
              <strong>{item.product_name}</strong>
              {item.made_to_order && <small className="payment-item-tag">Sob encomenda</small>}
              {item.product_summary && <small className="payment-item-summary">{item.product_summary}</small>}
              {item.customer_notes && <small className="payment-item-notes">Observações: {item.customer_notes}</small>}
              <small>{item.quantity} × {brl(item.unit_price)}</small>
            </div>
            <span>{brl(item.line_total)}</span>
          </li>
        ))}
      </ul>
      <dl>
        <div><dt>Produtos</dt><dd>{brl(productsTotal)}</dd></div>
        {checkout?.shipping_snapshot?.map((shipping, index) => (
          <div key={index}>
            <dt>Frete · {shipping.company_name}<small>{shipping.service_name}</small></dt>
            <dd>{brl(shipping.price)}</dd>
          </div>
        ))}
        {checkout && (
          <div className="cart-summary-total"><dt>Total</dt><dd>{brl(checkout.total_amount)}</dd></div>
        )}
      </dl>
      <p className="payment-secure"><LockKeyhole size={14} aria-hidden="true" /> Pagamento protegido pelo Mercado Pago. A Artenós não guarda os dados do seu cartão.</p>
    </aside>
  );
  const approved = checkout?.status === 'approved';
  const open = checkout && ['pending', 'awaiting_payment'].includes(checkout.status);
  // "Comprar agora" não usa o carrinho: a tela não fala dele nem mexe nele.
  const buyNow = checkout?.source === 'buy_now';

  return (
    <div className="store-page payment-page">
    <main id="conteudo" tabIndex={-1} className="store-container cart-main payment-main">
      {buyNow ? (
        <Link className="payment-back" href={open ? '/comprar-agora' : '/categorias'}>
          <ArrowLeft size={16} aria-hidden="true" /> {open ? 'Voltar à peça e entrega' : 'Continuar comprando'}
        </Link>
      ) : (
        <Link className="payment-back" href="/carrinho"><ArrowLeft size={16} aria-hidden="true" /> Voltar ao carrinho</Link>
      )}
      <header className="cart-heading">
        <div>
          <p className="store-eyebrow">Sua compra</p>
          <h1>{approved ? 'Pagamento aprovado' : checkout?.status === 'cancelled' ? 'Compra cancelada' : 'Pagamento'}</h1>
        </div>
      </header>
      <ol className="cart-steps" aria-label="Etapas da compra">
        <li className="is-done"><span><Check size={13} aria-hidden="true" /></span> {buyNow ? 'Peça e entrega' : 'Carrinho e entrega'}</li>
        <li aria-current={approved ? undefined : 'step'} className={approved ? 'is-done' : undefined}>
          <span>{approved ? <Check size={13} aria-hidden="true" /> : 2}</span> Pagamento
        </li>
        <li aria-current={approved ? 'step' : undefined}><span>3</span> Confirmação</li>
      </ol>
      {notice && (
        <p
          ref={noticeRef}
          className={`an-alert payment-notice ${notice.tone === 'error' ? 'an-alert--error payment-notice--error' : 'an-alert--info'}`}
          role={notice.tone === 'error' ? 'alert' : 'status'}
          tabIndex={-1}
        >
          {notice.text}
        </p>
      )}

      {checkout && (
      <div className="cart-layout payment-layout">
        <div className="payment-content">
          {approved && (
            <section className="payment-card payment-receipt">
              <span className="payment-receipt-icon" aria-hidden="true"><CheckCircle2 size={28} /></span>
              <h2>Comprovante</h2>
              <dl className="payment-receipt-data">
                <div><dt>Pedido</dt><dd>{checkout.id}</dd></div>
                <div><dt>Data</dt><dd>{checkout.paid_at ? new Date(checkout.paid_at).toLocaleString('pt-BR') : '—'}</dd></div>
                <div><dt>Forma de pagamento</dt><dd>{methodLabel(checkout.payment_method)}</dd></div>
              </dl>
              <p className="payment-muted">
                {checkout.receipt_sent_at
                  ? `Enviamos o comprovante para ${email}.`
                  : 'Você pode salvar este comprovante em PDF. O envio por e-mail ainda não foi confirmado.'}
              </p>
              <div className="payment-buttons">
                <button type="button" className="an-btn an-btn--moss" onClick={() => window.print()}>
                  <Printer size={16} aria-hidden="true" /> Imprimir / salvar em PDF
                </button>
                <Link className="an-btn an-btn--secondary payment-receipt-link" href="/mensagens">Ir para as mensagens do pedido</Link>
              </div>
            </section>
          )}

          {checkout.status === 'refunded' && (
            <section className="payment-card payment-result">
              <span className="payment-result-icon" aria-hidden="true"><CheckCircle2 size={28} /></span>
              <h2>Pagamento reembolsado</h2>
              <p className="payment-muted">O valor desta compra foi devolvido pelo Mercado Pago na mesma forma de pagamento.</p>
              <div className="payment-buttons">
                <Link className="an-btn an-btn--moss" href="/pedidos">Ver meus pedidos</Link>
                <Link className="an-btn an-btn--secondary" href="/categorias">Continuar comprando</Link>
              </div>
            </section>
          )}

          {checkout.status === 'cancelled' && (
            <section className="payment-card payment-result">
              <span className="payment-result-icon is-cancelled" aria-hidden="true"><XCircle size={28} /></span>
              <h2>Compra cancelada</h2>
              <p className="payment-muted">
                {buyNow
                  ? 'Nada foi cobrado e a peça reservada voltou para o estoque da loja.'
                  : 'Nada foi cobrado e as peças reservadas voltaram para o estoque da loja.'}
              </p>
              <p className="payment-result-cart">
                {buyNow
                  ? 'Esta compra foi feita pelo Comprar agora, sem passar pelo carrinho, então seu carrinho continua como estava.'
                  : cartOutcome === 'removed'
                  ? 'As peças saíram do seu carrinho.'
                  : cartOutcome === 'kept'
                    ? 'As peças continuam no seu carrinho: ajuste o que precisar e pague de novo por lá.'
                    : 'Se as peças ainda estiverem no seu carrinho, você pode pagar de novo por lá.'}
              </p>
              <div className="payment-buttons">
                {buyNow ? (
                  <>
                    <Link className="an-btn an-btn--moss" href="/categorias">Continuar comprando</Link>
                    <Link className="an-btn an-btn--secondary" href="/comprar-agora">Comprar de novo</Link>
                  </>
                ) : cartOutcome === 'removed' ? (
                  <>
                    <Link className="an-btn an-btn--moss" href="/categorias">Continuar comprando</Link>
                    <Link className="an-btn an-btn--secondary" href="/carrinho">Ver carrinho</Link>
                  </>
                ) : (
                  <>
                    <Link className="an-btn an-btn--moss" href="/carrinho">Voltar ao carrinho</Link>
                    <Link className="an-btn an-btn--secondary" href="/categorias">Continuar comprando</Link>
                  </>
                )}
              </div>
            </section>
          )}

          {checkout.status === 'awaiting_payment' && (
            <section className="payment-card">
              {checkout.pix_qr_code ? (
                <>
                  <h2>Pague com Pix</h2>
                  <p className="payment-muted">Abra o app do seu banco, escolha Pix e leia o QR Code ou use o código copia e cola.</p>
                  {checkout.pix_expires_at && (
                    <p className="payment-pix-expiry"><Clock3 size={15} aria-hidden="true" /> Válido até {new Date(checkout.pix_expires_at).toLocaleString('pt-BR')}</p>
                  )}
                  {checkout.pix_qr_code_base64 && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      className="payment-pix-qr"
                      src={`data:image/png;base64,${checkout.pix_qr_code_base64}`}
                      alt="QR Code do Pix"
                      width={220}
                      height={220}
                    />
                  )}
                  <label className="payment-pix-code">
                    <span>Código Pix copia e cola</span>
                    <textarea aria-label="Código Pix copia e cola" readOnly value={checkout.pix_qr_code} rows={4} />
                  </label>
                  <div className="payment-buttons">
                    <button type="button" className="an-btn an-btn--moss" onClick={copyPix}>
                      {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                      {copied ? 'Copiado!' : 'Copiar código Pix'}
                    </button>
                  </div>
                  <p className="payment-waiting" role="status"><LoaderCircle className="payment-spin" size={15} aria-hidden="true" /> Aguardando o pagamento. Esta tela atualiza sozinha quando o Pix for confirmado.</p>
                </>
              ) : (
                <p className="payment-waiting" role="status"><LoaderCircle className="payment-spin" size={15} aria-hidden="true" /> Pagamento em análise. Aguarde, esta tela atualiza sozinha.</p>
              )}
            </section>
          )}

          {checkout.status === 'pending' && (
            <section className="payment-card payment-form">
              <header className="payment-form-head">
                <h2>Forma de pagamento</h2>
                <p className="payment-muted">Escolha Pix ou cartão de crédito (em até 12 vezes).</p>
              </header>
              {publicKey ? <Payment
                key={`${publicKey}:${brickRound}`}
                initialization={initialization}
                customization={customization}
                onSubmit={brickSubmit}
                onError={brickError}
              /> : prepareError ? <p className="an-alert an-alert--error payment-notice payment-notice--error" role="alert">{prepareError}</p> : <p className="payment-waiting" role="status"><LoaderCircle className="payment-spin" size={15} aria-hidden="true" /> Preparando o pagamento…</p>}
            </section>
          )}

          {open && (
            <div className="payment-actions">
              <div className="payment-buttons">
                <button type="button" className="an-btn an-btn--secondary" onClick={() => void sync()}>
                  <RefreshCw size={16} aria-hidden="true" /> Atualizar status
                </button>
                <button type="button" className="an-btn an-btn--danger payment-cancel" disabled={cancelling} onClick={() => setCancelOpen(true)}>
                  <X size={16} aria-hidden="true" /> Cancelar esta compra
                </button>
              </div>
              <p>
                {buyNow
                  ? 'A peça está reservada para esta compra. Para mudar a quantidade, o endereço ou o frete, cancele e compre de novo.'
                  : 'As peças estão reservadas para esta compra. Para mudar produtos, endereço ou frete, cancele e escolha manter as peças no carrinho.'}
              </p>
            </div>
          )}
          <Dialog open={cancelOpen} onClose={() => { if (!cancelling) setCancelOpen(false); }} labelledBy="cancelar-titulo" describedBy="cancelar-texto"
            className="payment-cancel-dialog" closeLabel="Fechar">
            <div className="payment-cancel-body">
              <h2 id="cancelar-titulo">Cancelar esta compra?</h2>
              <p id="cancelar-texto">
                {buyNow
                  ? 'Nada será cobrado e a peça reservada volta para o estoque da loja.'
                  : 'Nada será cobrado e as peças reservadas voltam para o estoque da loja.'}
                {checkout.status === 'awaiting_payment' && checkout.pix_qr_code ? ' O código Pix gerado deixa de valer.' : ''}
                {buyNow ? ' Seu carrinho não muda.' : ' O que fazer com as peças no seu carrinho?'}
              </p>
              {buyNow ? (
              <div className="payment-cancel-options">
                <button type="button" className="an-btn an-btn--danger" disabled={cancelling} aria-busy={cancelling || undefined} onClick={() => void cancelCheckout(true)}>
                  {cancelling ? <LoaderCircle className="payment-spin" size={16} aria-hidden="true" /> : null} Sim, cancelar compra
                </button>
                <button type="button" className="an-btn an-btn--ghost" disabled={cancelling} onClick={() => setCancelOpen(false)}>
                  Voltar, não cancelar
                </button>
              </div>
              ) : (
              <div className="payment-cancel-options">
                <button type="button" className="an-btn an-btn--moss" disabled={cancelling} aria-busy={cancelling || undefined} onClick={() => void cancelCheckout(true)}>
                  {cancelling ? <LoaderCircle className="payment-spin" size={16} aria-hidden="true" /> : null} Cancelar e manter no carrinho
                </button>
                <small>Para mudar endereço, frete ou quantidade e pagar de novo.</small>
                <button type="button" className="an-btn an-btn--danger" disabled={cancelling} onClick={() => void cancelCheckout(false)}>
                  Cancelar e tirar do carrinho
                </button>
                <button type="button" className="an-btn an-btn--ghost" disabled={cancelling} onClick={() => setCancelOpen(false)}>
                  Voltar, não cancelar
                </button>
              </div>
              )}
            </div>
          </Dialog>
        </div>
        {summary}
      </div>
      )}
    </main>
    </div>
  );
}
