import { FREE_STAFF_LIMIT, type Plan } from '@slotwise/shared';

/**
 * The plan rules, in one place: Free has at most FREE_STAFF_LIMIT active staff
 * and takes no deposits; Pro has no staff limit and takes deposits.
 */
export const staffLimit = (plan: Plan): number | null =>
  plan === 'pro' ? null : FREE_STAFF_LIMIT;

export const takesDeposits = (plan: Plan): boolean => plan === 'pro';

/** The deposit a booking of this service asks for now (0 on Free). */
export const depositDue = (plan: Plan, depositCents: number): number =>
  takesDeposits(plan) ? depositCents : 0;

/** Stripe subscription statuses that count as Pro. */
export const isProStatus = (status: string | null | undefined): boolean =>
  status === 'active' || status === 'trialing';

export const STAFF_LIMIT_MESSAGE = `The Free plan allows ${FREE_STAFF_LIMIT} active staff. Upgrade to Pro to add more.`;
export const DEPOSIT_NEEDS_PRO = 'Deposits need the Pro plan.';
