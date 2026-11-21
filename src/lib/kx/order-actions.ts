// What the order page offers, read from the order's `actions` (GET
// /orders/{id} and the answers of the two endpoints below). The API lists
// what can be done for the order now; the page offers exactly that, and
// nothing when the list is empty. The list is extensible: action types and
// resolutions this app does not know are ignored.
//
//   resolve              POST /orders/{id}/resolve: `continue` the swap at
//                        the source's current rate, or `refund` the deposit
//                        (one of `resolutions`). `refund_address: "on_file"`:
//                        a refund goes to the order's refund address (it is
//                        locked); "required": the end user enters one.
//   set_refund_address   PUT /orders/{id}/refund-address: a refund address
//                        for an order that has none.
//
// status_detail.resolve_url (the hosted order page) is only a fallback link;
// the choices come from `actions`. The texts here go next to the page's
// usual text for the status (OrderView.tsx), and actionSituation ties an
// action's message to the state of the order it answered.

import type { OrderAction, OrderStatus, Resolution, StatusDetail } from './types';

/** A `resolve` action as the page shows it. */
export interface ResolveOffer {
  /** Known resolutions only, `continue` first. Never empty. */
  resolutions: Resolution[];
  refundAddress: 'on_file' | 'required';
  availableUntil: string | null;
}

export type ActionPlan =
  | { kind: 'none' }
  | { kind: 'resolve'; offer: ResolveOffer }
  | { kind: 'set_refund_address'; availableUntil: string | null };

const RESOLUTIONS: readonly Resolution[] = ['continue', 'refund'];

/**
 * The one thing the page offers for these actions. A `resolve` with a known
 * resolution comes first (its refund takes an address too), then
 * `set_refund_address`; anything else is ignored.
 */
export function actionPlan(actions: readonly OrderAction[] | null | undefined): ActionPlan {
  const list = Array.isArray(actions) ? actions : [];
  for (const action of list) {
    if (!action || action.type !== 'resolve') continue;
    const offered = Array.isArray(action.resolutions) ? action.resolutions : [];
    const resolutions = RESOLUTIONS.filter((r) => offered.includes(r));
    if (resolutions.length === 0) continue;
    return {
      kind: 'resolve',
      offer: {
        resolutions,
        // An unknown value asks for an address: the API answers
        // refund_address_locked if one is on file, and the page reads the order again.
        refundAddress: action.refund_address === 'on_file' ? 'on_file' : 'required',
        availableUntil: typeof action.available_until === 'string' ? action.available_until : null,
      },
    };
  }
  const setAddress = list.find((a) => a && a.type === 'set_refund_address');
  if (setAddress) {
    return { kind: 'set_refund_address', availableUntil: typeof setAddress.available_until === 'string' ? setAddress.available_until : null };
  }
  return { kind: 'none' };
}

/** details.actions of a 409 action_not_available: the order's actions now, or null when it has none readable. */
export function actionsFromDetails(details: Record<string, unknown>): OrderAction[] | null {
  const raw = details.actions;
  if (!Array.isArray(raw)) return null;
  return raw.filter((a): a is OrderAction => !!a && typeof a === 'object' && typeof (a as { type?: unknown }).type === 'string');
}

/** "6:30 PM" on the same day, else date and time ("Nov 22, 2026, 6:30 PM"); null for no or an unreadable time. */
export function formatDeadline(iso: string | null | undefined, now: number): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const at = new Date(t);
  if (at.toDateString() === new Date(now).toDateString()) return at.toLocaleTimeString('en', { timeStyle: 'short' });
  return at.toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * The body of the "action required" box for an order that offers actions.
 * `usual` is the page's text for the reason; it stays when it is still right.
 */
export function actionRequiredBody(reason: string, plan: ActionPlan, source: string, network: string, usual: string): string {
  if (plan.kind === 'none') return usual;
  const addAddress = `Add a refund address on ${network} so a refund can reach you.`;
  if (reason === 'source_review') {
    const lead = `${source} is reviewing this order. It may still complete or be refunded.`;
    return plan.kind === 'set_refund_address' ? `${lead} ${addAddress}` : lead;
  }
  if (plan.kind === 'set_refund_address') {
    return reason === 'refund_address_rejected'
      ? `${source} refused the refund address. Add a new one on ${network} so a refund can reach you.`
      : `${usual} ${addAddress}`;
  }
  return usual;
}

/**
 * What happens without a choice, for a `resolve` offer: the automatic
 * resolution and its time when the order has one, else that a choice is needed.
 * Without a `resolve` offer: autoOutcome.
 */
export function resolveDeadline(detail: StatusDetail | null, offer: ResolveOffer, now: number): string {
  const auto = detail?.auto_resolution ?? null;
  if (auto) {
    const at = formatDeadline(detail?.auto_resolution_at ?? offer.availableUntil, now);
    const outcome = auto === 'refund' ? 'refunded' : "continued at the source's current rate";
    return at ? `Without a choice by ${at}, the order will be ${outcome}.` : `Without a choice, the order will be ${outcome}.`;
  }
  const until = formatDeadline(offer.availableUntil, now);
  return `Nothing happens on its own: a choice is needed.${until ? ` You can choose until ${until}.` : ''}`;
}

/**
 * What happens for an order that offers no `resolve` but has an automatic
 * resolution. After a refund was chosen, for example, the order stays
 * action_required with no actions until its source moves on, and
 * status_detail.auto_resolution still says `refund` (to the address on
 * file). Said as the outcome, without "if nobody chooses" and without its
 * time: there is no choice to make. null without one.
 */
export function autoOutcome(detail: StatusDetail | null, refundAddress: string | null): string | null {
  switch (detail?.auto_resolution) {
    case 'refund':
      return `The deposit is refunded${refundAddress ? ` to ${refundAddress}` : ''}.`;
    case 'continue':
      return "The swap continues at the source's current rate.";
    default:
      return null;
  }
}

/**
 * Where the order stands, as far as an action's message goes: its status,
 * status_detail.reason and what it offers (the plan's kind). The page shows
 * the message only while this stays the same: when the order asks again
 * (a refused refund address reopens the form, the status unchanged), the
 * old answer goes.
 */
export function actionSituation(status: OrderStatus, detail: StatusDetail | null, plan: ActionPlan): string {
  return `${status}|${detail?.reason ?? ''}|${plan.kind}`;
}

/** The line under "No deposit arrived in time." for an expired order that offers actions; null when it offers none. */
export function expiredActionText(status: OrderStatus, plan: ActionPlan, network: string, now: number): string | null {
  if (status !== 'expired') return null;
  if (plan.kind === 'set_refund_address') return `If you sent one anyway, add a refund address on ${network} so it can be returned.`;
  if (plan.kind === 'resolve') {
    const until = formatDeadline(plan.offer.availableUntil, now);
    return `If you sent one anyway, choose what happens to it${until ? ` by ${until}` : ''}.`;
  }
  return null;
}

/** The button for a resolution. */
export const RESOLUTION_LABEL: Record<Resolution, string> = {
  continue: 'Continue at the current rate',
  refund: 'Refund the deposit',
};
