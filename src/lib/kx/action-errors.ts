// Errors of the order actions (POST /orders/{id}/resolve, PUT
// /orders/{id}/refund-address) -> what the user reads, which input it belongs
// to, and what the order page does next. Branch on `code`, never on
// `message`; anything not listed here falls back to describeKxError
// (errors.ts). Reference: https://docs.kotova.io/x/api/errors
//
//   action_not_available     the order offers something else now (details.actions):
//                            show that and read the order again; with
//                            reason in_progress another action runs: wait Retry-After
//   refund_address_locked    the refund address on file is the only one a refund can use
//   source_not_ready         the source does not take it yet: try later
//   invalid_address          format: fix the address; rejected_by_source: the source
//                            refused it and it was removed: enter another one
//   memo_not_supported       the network takes no memo
//   refund_address_required  a refund needs an address
//   invalid_request          on refund_address / refund_memo: what to change
//                            (details.reason; never shown as a code)
//   source_error (502)       the source refused it: do not repeat it blindly
//   source_unavailable (503) details.reason rate_limited (the source, or
//                            Kotova X holding calls to it back) or busy: it
//                            is busy, try again after Retry-After; paused or
//                            disabled: later; no known reason: unreachable
//   429, other 503s          wait Retry-After, then the user may try again
//                            (rate_limited with reason order_action or
//                            source_actions: Kotova X held the action back and
//                            sent nothing to the source)
//   no answer                timeouts, dropped connections, 5xx without a code: it
//                            may have been applied, so read the order before
//                            anything is sent again

import { SUPPORT_CONTACT } from '../support';
import { KxError } from './client';
import { describeKxError } from './errors';
import { actionsFromDetails } from './order-actions';
import type { OrderAction } from './types';

export type ActionField = 'refund_address' | 'refund_memo';

export interface ActionError {
  message: string;
  /** The input the message belongs to (it is shown there); null: a message for the whole action. */
  field: ActionField | null;
  /** Read the order again: what it offers may have changed, or the outcome is unknown. */
  refresh: boolean;
  /** 409 action_not_available: the order's actions now, to show before that read answers. */
  actions: OrderAction[] | null;
  /** Wait this long before the action may be sent again (Retry-After). */
  retryAfterSeconds: number | null;
  /** No answer: the action may have been applied. The form starts over and the order is read again. */
  outcomeUnknown: boolean;
  code: string;
  requestId: string | null;
}

export interface ActionErrorContext {
  orderId: string;
  /** The order's source, by name. */
  source: string;
  /** The network the deposit came from (where a refund goes), by name. */
  network: string;
  /** That network's word for a memo, from the catalogue; default "memo". */
  memoLabel?: string;
}

/** Codes that mean "no readable answer": the action may or may not have been applied. */
const NO_ANSWER: ReadonlySet<string> = new Set([
  'network_error',
  'client_timeout',
  'proxy_timeout',
  'proxy_unreachable',
  'upstream_invalid_response',
  'unreadable_response',
  'internal_error',
]);

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}

/**
 * invalid_request on refund_address or refund_memo: details.reason (the API's
 * checks of the two fields) as a sentence. A reason not listed gets the
 * general one.
 */
function refundFieldProblem(field: ActionField, reason: string, memoLabel: string): string {
  const memo = field === 'refund_memo';
  switch (reason) {
    case 'required':
      return memo ? `Enter the ${memoLabel}.` : 'Enter the refund address.';
    case 'too_long':
      return memo ? `This ${memoLabel} is too long.` : 'This refund address is too long.';
    case 'invalid_format':
      return memo
        ? `The ${memoLabel} cannot contain line breaks or other control characters.`
        : 'A refund address cannot contain spaces or line breaks. Check what was pasted.';
    case 'requires_refund_address':
      return `The ${memoLabel} goes with a refund address: enter that too.`;
    case 'not_allowed_with_continue':
      return 'A refund address goes only with a refund.';
    default:
      return memo ? `This ${memoLabel} cannot be used.` : 'This refund address cannot be used.';
  }
}

export function describeActionError(err: unknown, ctx: ActionErrorContext): ActionError {
  const base: ActionError = {
    message: '',
    field: null,
    refresh: false,
    actions: null,
    retryAfterSeconds: null,
    outcomeUnknown: false,
    code: 'unexpected',
    requestId: null,
  };
  if (!(err instanceof KxError)) return { ...base, message: describeKxError(err).message };
  const d = err.details;
  const e: ActionError = { ...base, code: err.code, requestId: err.requestId };
  const sourceMessage = str(d.source_message).trim();
  const memoLabel = ctx.memoLabel || 'memo';
  const wait = (fallback: number) => err.retryAfterSeconds ?? fallback;

  switch (err.code) {
    case 'action_not_available': {
      if (d.reason === 'in_progress') {
        const seconds = wait(5);
        return {
          ...e,
          message: `Another action on this order is still being processed. The page reads the order again; try again in ${seconds} s if it is still needed.`,
          refresh: true,
          retryAfterSeconds: seconds,
        };
      }
      return {
        ...e,
        message: 'This is no longer possible for this order. The page now shows what can be done.',
        refresh: true,
        actions: actionsFromDetails(d),
      };
    }
    case 'refund_address_locked':
      return {
        ...e,
        message: 'The refund address given with the order is locked: a refund can only go there.',
        refresh: true,
      };
    case 'source_not_ready':
      return {
        ...e,
        message: `${ctx.source} does not accept this yet${sourceMessage ? ` ("${sourceMessage}")` : ''}. Try again in a few minutes.`,
        refresh: true,
      };
    case 'invalid_address': {
      const field: ActionField = d.field === 'refund_memo' ? 'refund_memo' : 'refund_address';
      if (d.reason === 'rejected_by_source') {
        // The API removed the address from the order: read it again (it offers a new one).
        return {
          ...e,
          field,
          message: `${ctx.source} refused this ${field === 'refund_memo' ? memoLabel : 'refund address'}, so it was removed from the order. Enter another one.`,
          refresh: true,
        };
      }
      return {
        ...e,
        field,
        message: field === 'refund_memo' ? `This ${memoLabel} is not valid on ${ctx.network}.` : `This does not look like a ${ctx.network} address.`,
      };
    }
    case 'memo_not_supported':
      return { ...e, field: 'refund_memo', message: `${ctx.network} takes no ${memoLabel}. Leave it empty.` };
    case 'refund_address_required':
      return { ...e, field: 'refund_address', message: `A refund needs a refund address on ${ctx.network}.`, refresh: true };
    case 'invalid_request': {
      const field = d.field === 'refund_address' || d.field === 'refund_memo' ? (d.field as ActionField) : null;
      if (field) return { ...e, field, message: refundFieldProblem(field, str(d.reason), memoLabel) };
      return { ...e, message: describeKxError(err).message };
    }
    case 'source_error':
      // retryable: false: the source refused it; sending it again would not help.
      return {
        ...e,
        message: `${ctx.source} refused this${sourceMessage ? ` ("${sourceMessage}")` : ''}. If the order still needs it, contact ${SUPPORT_CONTACT} with the order id ${ctx.orderId}.`,
        refresh: true,
      };
    case 'source_unavailable': {
      // details.reason: for an order action rate_limited (the source's own
      // limit, or Kotova X holding calls to it back after one), so the source
      // is reachable; busy reads the same to the user. paused and disabled
      // last longer. Only without a known reason is it said to be out of reach.
      const reason = str(d.reason);
      if (reason === 'rate_limited' || reason === 'busy') {
        const seconds = wait(30);
        return { ...e, message: `${ctx.source} is busy right now. Try again in ${seconds} s.`, retryAfterSeconds: seconds };
      }
      if (reason === 'paused' || reason === 'disabled') {
        // Not over in seconds: no number in the text, but no new request before Retry-After either.
        return { ...e, message: `${ctx.source} does not take this right now. Try again later.`, retryAfterSeconds: err.retryAfterSeconds };
      }
      const seconds = wait(30);
      return { ...e, message: `${ctx.source} cannot be reached right now. Try again in ${seconds} s.`, retryAfterSeconds: seconds };
    }
    case 'service_unavailable': {
      const seconds = wait(10);
      return { ...e, message: `Kotova X cannot process this right now. Try again in ${seconds} s.`, retryAfterSeconds: seconds };
    }
    case 'rate_limited': {
      const seconds = wait(10);
      // Held back by Kotova X, nothing sent: the order's source was asked
      // moments ago (order_action), or it takes no more actions for now (source_actions).
      const message =
        d.reason === 'order_action'
          ? `${ctx.source} was asked about this order moments ago. Try again in ${seconds} s.`
          : d.reason === 'source_actions'
            ? `${ctx.source} takes no more order actions for the moment. Try again in ${seconds} s.`
            : `Too many requests right now. Try again in ${seconds} s.`;
      return { ...e, message, retryAfterSeconds: seconds };
    }
    case 'order_archived':
      // The read answers 410 too, and the page then says so and stops.
      return { ...e, message: describeKxError(err).message, refresh: true };
  }

  if (NO_ANSWER.has(err.code) || (err.status >= 500 && err.code.startsWith('http_'))) {
    return {
      ...e,
      message: 'No answer arrived, so it is not known whether this went through. The page reads the order again: check it before you try again.',
      refresh: true,
      outcomeUnknown: true,
    };
  }
  if (err.status === 429) {
    const seconds = wait(10);
    return { ...e, message: `Too many requests right now. Try again in ${seconds} s.`, retryAfterSeconds: seconds };
  }
  const fallback = describeKxError(err);
  return { ...e, message: fallback.message, retryAfterSeconds: fallback.retryAfterSeconds ?? null };
}
