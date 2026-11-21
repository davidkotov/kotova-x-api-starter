'use client';

// The order's actions on the order page, in this app: the end user's choice
// (POST /orders/{id}/resolve) or a refund address (PUT
// /orders/{id}/refund-address), as the order's `actions` offer them
// (lib/kx/order-actions.ts). Each is confirmed first: a refund or a swap at
// the current rate cannot be undone, and a refund address cannot be changed
// here once it is with the order. One request at a time; its answer (the
// order) replaces the one on screen, and an error says what to do
// (lib/kx/action-errors.ts). The hosted order page stays as a fallback link.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Field from './Field';
import { kx } from '@/lib/kx/client';
import { describeActionError, type ActionError, type ActionField } from '@/lib/kx/action-errors';
import { RESOLUTION_LABEL, type ActionPlan } from '@/lib/kx/order-actions';
import type { Order, OrderAction, Resolution } from '@/lib/kx/types';

export interface ActionMessage {
  tone: 'success' | 'error';
  text: string;
}

/** The order's deposit leg (a refund goes back there), with names from the catalogue. */
export interface RefundLeg {
  ticker: string;
  networkName: string;
  memoSupported: boolean;
  memoLabel: string;
}

type Step =
  | { name: 'choose' }
  /** Entering a refund address: for a refund (`refund`) or for set_refund_address (null). */
  | { name: 'address'; resolution: 'refund' | null }
  /** `address`: the one typed here; null for `continue` and for a refund to the address on file. */
  | { name: 'confirm'; resolution: Resolution | null; address: string | null; memo: string | null; warning: string | null };

type FieldErrors = Partial<Record<ActionField, string>>;

function firstStep(plan: Exclude<ActionPlan, { kind: 'none' }>): Step {
  if (plan.kind === 'set_refund_address') return { name: 'address', resolution: null };
  const { resolutions, refundAddress } = plan.offer;
  // Only a refund, and it needs an address: straight to the address.
  if (resolutions.length === 1 && resolutions[0] === 'refund' && refundAddress === 'required') return { name: 'address', resolution: 'refund' };
  return { name: 'choose' };
}

export default function OrderActions({
  order,
  plan,
  leg,
  now,
  hostedUrl,
  onOrder,
  onRefresh,
  onMessage,
}: {
  order: Order;
  plan: Exclude<ActionPlan, { kind: 'none' }>;
  leg: RefundLeg;
  /** The page's clock (ms), for the wait after Retry-After. */
  now: number;
  /** The hosted order page (resolve_url, else order_url), when it is https. */
  hostedUrl: string | null;
  /** The order an action answered with, and what to tell the user. */
  onOrder: (order: Order, message: string) => void;
  /** Read the order again; `actions` (from a 409) are shown until then. `followUp`: keep polling, the order may move on. */
  onRefresh: (actions: OrderAction[] | null, followUp: boolean) => void;
  /** An error for the whole action, or null to clear the last message. */
  onMessage: (message: ActionMessage | null) => void;
}) {
  const [step, setStep] = useState<Step>(() => firstStep(plan));
  const [address, setAddress] = useState('');
  const [memo, setMemo] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState<'checking' | 'sending' | null>(null);
  const [blockedUntil, setBlockedUntil] = useState<number | null>(null);
  // A second click (or Enter) while a request runs is ignored, before React re-renders.
  const inFlight = useRef(false);
  const confirmRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const shownStep = useRef(step);

  const source = order.source.name;
  const offer = plan.kind === 'resolve' ? plan.offer : null;
  const onFile = offer?.refundAddress === 'on_file';
  const waitSeconds = blockedUntil ? Math.ceil((blockedUntil - now) / 1000) : 0;
  const blocked = waitSeconds > 0;
  const idPrefix = `order-action-${order.id}`;

  // Focus follows a change of step (not the first one shown), so keyboard and
  // screen-reader users land on what changed.
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    if (step.name === 'confirm') confirmRef.current?.focus();
    else if (step.name === 'address') addressRef.current?.focus();
  }, [step]);

  const clearField = (field: ActionField) =>
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });

  function choose(resolution: Resolution) {
    onMessage(null);
    // Continuing needs no address, and a refund to the address on file takes none.
    if (resolution === 'continue' || onFile) setStep({ name: 'confirm', resolution, address: null, memo: null, warning: null });
    else setStep({ name: 'address', resolution });
  }

  /** Advisory format check (POST /addresses/validate); the API checks again, and the source has the last word. */
  async function review(e: FormEvent) {
    e.preventDefault();
    if (step.name !== 'address' || inFlight.current) return;
    const value = address.trim();
    const memoValue = leg.memoSupported ? memo.trim() : '';
    if (!value) {
      setFieldErrors({ refund_address: 'Enter the refund address.' });
      addressRef.current?.focus();
      return;
    }
    onMessage(null);
    inFlight.current = true;
    setBusy('checking');
    const errors: FieldErrors = {};
    let warning: string | null = null;
    try {
      const res = await kx.validateAddress({ currency: order.from.currency, network: order.from.network, address: value, memo: memoValue || null });
      if (res.data.valid === false) errors.refund_address = `This does not look like a ${leg.networkName} address.`;
      else if (res.data.valid === null) warning = `${leg.networkName} has no address format rule here: ${source} checks the address.`;
      // memo.valid is false only for a memo on a network that takes none (there
      // is no memo format rule). The field shows when this page's catalogue (or,
      // before it loads, the deposit) says the network takes one, so this
      // catches the two disagreeing, before the action answers memo_not_supported.
      if (res.data.memo.valid === false) errors.refund_memo = `${leg.networkName} takes no ${leg.memoLabel}. Leave it empty.`;
    } catch {
      // Advisory only: on a rate limit or an outage, go on (the action is checked again).
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
    setFieldErrors(errors);
    if (errors.refund_address || errors.refund_memo) {
      if (errors.refund_address) addressRef.current?.focus();
      return;
    }
    setStep({ name: 'confirm', resolution: step.resolution, address: value, memo: memoValue || null, warning });
  }

  function back() {
    onMessage(null);
    // From the confirmation back to the address it shows; else to the start.
    if (step.name === 'confirm' && step.address !== null) {
      setStep({ name: 'address', resolution: step.resolution === 'refund' ? 'refund' : null });
    } else {
      setStep(firstStep(plan));
    }
  }

  async function send() {
    if (step.name !== 'confirm' || inFlight.current || blocked) return;
    const { resolution, address: typed } = step;
    // An address typed here goes with the request; a refund without one uses the address on file.
    const memoPart = typed && step.memo ? { refund_memo: step.memo } : {};
    if (resolution === null && !typed) {
      setStep({ name: 'address', resolution: null });
      return;
    }
    inFlight.current = true;
    setBusy('sending');
    onMessage(null);
    try {
      const res =
        resolution === null
          ? await kx.setRefundAddress(order.id, { refund_address: typed ?? '', ...memoPart })
          : await kx.resolveOrder(order.id, {
              resolution,
              ...(resolution === 'refund' && typed ? { refund_address: typed, ...memoPart } : {}),
            });
      onOrder(
        res.data,
        resolution === 'continue'
          ? `Your choice was sent: ${source} continues the swap at its current rate. The status updates here.`
          : resolution === 'refund'
            ? `Your choice was sent: ${source} refunds the deposit. The status updates here.`
            : 'The refund address was added to the order.',
      );
      setAddress('');
      setMemo('');
      setFieldErrors({});
      setStep(firstStep(plan));
    } catch (err) {
      handleError(describeActionError(err, { orderId: order.id, source, network: leg.networkName, memoLabel: leg.memoLabel }), step);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  function handleError(e: ActionError, at: Extract<Step, { name: 'confirm' }>) {
    if (e.retryAfterSeconds) setBlockedUntil(Date.now() + e.retryAfterSeconds * 1000);
    if (e.field && at.resolution !== 'continue') {
      // Back to the address, with the message at the input it belongs to.
      setFieldErrors({ [e.field]: e.message });
      setAddress(at.address ?? '');
      setMemo(at.memo ?? '');
      setStep({ name: 'address', resolution: at.resolution === 'refund' ? 'refund' : null });
      onMessage(null);
    } else {
      onMessage({ tone: 'error', text: e.message });
      if (e.outcomeUnknown || e.refresh) setStep(firstStep(plan));
    }
    if (e.refresh) onRefresh(e.actions, e.outcomeUnknown);
  }

  const memoText = (m: string | null) => (m ? ` (${leg.memoLabel} ${m})` : '');

  return (
    <div className="stack" style={{ gap: 12 }} aria-busy={busy !== null}>
      {step.name === 'choose' && offer && (
        <>
          <div className="btn-row" role="group" aria-label="Choose how to proceed">
            {offer.resolutions.map((r) => (
              <button key={r} type="button" className="btn" disabled={busy !== null} onClick={() => choose(r)}>
                {RESOLUTION_LABEL[r]}
              </button>
            ))}
          </div>
          {offer.resolutions.includes('refund') && onFile && (
            <p className="small muted">
              A refund goes to the refund address given with the order
              {order.refund.address ? (
                <>
                  : <span className="mono">{order.refund.address}</span>
                  {memoText(order.refund.memo)}.
                </>
              ) : (
                '.'
              )}
            </p>
          )}
        </>
      )}

      {step.name === 'address' && (
        <form onSubmit={review} noValidate>
          <Field
            id={`${idPrefix}-refund-address`}
            label={`Refund address (${leg.ticker} on ${leg.networkName})`}
            tag={<span className="tag tag-required">Required</span>}
            error={fieldErrors.refund_address}
            hint={`An address on ${leg.networkName} that you control.`}
          >
            <input
              ref={addressRef}
              id={`${idPrefix}-refund-address`}
              className="input input-mono"
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              required
              value={address}
              readOnly={busy !== null}
              aria-invalid={fieldErrors.refund_address ? 'true' : undefined}
              aria-describedby={fieldErrors.refund_address ? `${idPrefix}-refund-address-error` : undefined}
              onChange={(e) => {
                setAddress(e.target.value);
                clearField('refund_address');
              }}
            />
          </Field>
          {leg.memoSupported && (
            <Field
              id={`${idPrefix}-refund-memo`}
              label={`Refund ${leg.memoLabel}`}
              tag={<span className="tag">If needed</span>}
              error={fieldErrors.refund_memo}
              hint="Needed when the refund address is an exchange account that asks for one."
            >
              <input
                id={`${idPrefix}-refund-memo`}
                className="input input-mono"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={memo}
                readOnly={busy !== null}
                aria-invalid={fieldErrors.refund_memo ? 'true' : undefined}
                aria-describedby={fieldErrors.refund_memo ? `${idPrefix}-refund-memo-error` : undefined}
                onChange={(e) => {
                  setMemo(e.target.value);
                  clearField('refund_memo');
                }}
              />
            </Field>
          )}
          <div className="btn-row" style={{ marginTop: 14 }}>
            <button type="submit" className="btn btn-primary" disabled={busy !== null}>
              {busy === 'checking' ? 'Checking...' : step.resolution === 'refund' ? 'Review the refund' : 'Review the address'}
            </button>
            {firstStep(plan).name !== 'address' && (
              <button type="button" className="btn" disabled={busy !== null} onClick={back}>
                Back
              </button>
            )}
          </div>
        </form>
      )}

      {step.name === 'confirm' && (
        <div className="stack" style={{ gap: 10 }} role="group" aria-labelledby={`${idPrefix}-confirm-title`}>
          <div ref={confirmRef} tabIndex={-1}>
            <p id={`${idPrefix}-confirm-title`}>
              <strong>
                {step.resolution === 'continue'
                  ? 'Continue at the current rate?'
                  : step.resolution === 'refund'
                    ? 'Refund the deposit?'
                    : 'Add this refund address?'}
              </strong>
            </p>
            <p style={{ marginTop: 4 }}>
              {step.resolution === 'continue' ? (
                `${source} swaps the deposit at its rate now, so the amount you receive may differ from the order. This cannot be undone.`
              ) : step.resolution === 'refund' ? (
                step.address ? (
                  <>
                    The deposit is returned to <span className="mono">{step.address}</span>
                    {memoText(step.memo)}. This cannot be undone.
                  </>
                ) : (
                  <>
                    The deposit is returned to the refund address given with the order
                    {order.refund.address ? (
                      <>
                        : <span className="mono">{order.refund.address}</span>
                        {memoText(order.refund.memo)}
                      </>
                    ) : null}
                    . This cannot be undone.
                  </>
                )
              ) : (
                <>
                  <span className="mono">{step.address}</span>
                  {memoText(step.memo)} on {leg.networkName}. Check it: once it is with the order, it cannot be changed here.
                </>
              )}
            </p>
            {step.warning && (
              <p className="field-warning" style={{ marginTop: 4 }}>
                {step.warning}
              </p>
            )}
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" disabled={busy !== null || blocked} onClick={send}>
              {busy === 'sending'
                ? 'Sending...'
                : step.resolution === 'continue'
                  ? 'Yes, continue the swap'
                  : step.resolution === 'refund'
                    ? 'Yes, refund the deposit'
                    : 'Yes, add the address'}
            </button>
            <button type="button" className="btn" disabled={busy !== null} onClick={back}>
              Back
            </button>
          </div>
          {blocked && <p className="small muted tabular">You can send it again in {waitSeconds} s.</p>}
        </div>
      )}

      {hostedUrl && (
        <p className="small muted">
          Or use the{' '}
          <a href={hostedUrl} target="_blank" rel="noopener noreferrer">
            hosted order page
          </a>
          .
        </p>
      )}
    </div>
  );
}
