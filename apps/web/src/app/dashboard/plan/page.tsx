import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import {
  FREE_STAFF_LIMIT,
  PRO_PRICE_LABEL,
  type BillingView,
} from '@slotwise/shared';
import { PlanActions } from '@/components/plan-actions';
import { apiGet } from '@/lib/server-api';
import { getSession } from '@/lib/session';

export const metadata: Metadata = { title: 'Plan', robots: { index: false } };

export default function PlanPage({
  searchParams,
}: PageProps<'/dashboard/plan'>) {
  return (
    <main className="mx-auto w-full max-w-4xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Plan</h1>
      <Suspense fallback={<p className="mt-6 text-slate-600">Loading…</p>}>
        <Plan searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Plan({
  searchParams,
}: {
  searchParams: PageProps<'/dashboard/plan'>['searchParams'];
}) {
  const session = await getSession();
  if (session?.user.role !== 'owner') redirect('/dashboard');
  // Back from Stripe's checkout: the API checks that session with Stripe.
  const sessionId = (await searchParams).session_id;
  const query =
    typeof sessionId === 'string'
      ? `?sessionId=${encodeURIComponent(sessionId)}`
      : '';
  const billing = await apiGet<BillingView>(`/billing${query}`);
  const pro = billing.plan === 'pro';

  return (
    <div className="mt-6 space-y-6">
      <p className="text-lg">
        You are on <strong>{pro ? 'Pro' : 'Free'}</strong>
        {billing.subscriptionStatus && billing.subscriptionStatus !== 'active'
          ? ` (subscription ${billing.subscriptionStatus.replace('_', ' ')})`
          : ''}
        .
      </p>
      <p className="text-slate-700">
        Active staff: {billing.activeStaff}
        {billing.staffLimit === null ? '' : ` of ${billing.staffLimit}`}.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <section
          aria-labelledby="plan-free"
          className={`rounded-md border p-4 ${pro ? 'border-slate-200' : 'border-indigo-700'}`}
        >
          <h2 id="plan-free" className="font-medium">
            Free
          </h2>
          <ul className="mt-2 list-disc pl-5 text-sm text-slate-700">
            <li>Up to {FREE_STAFF_LIMIT} active staff</li>
            <li>Booking page, calendar and dashboard</li>
            <li>No deposits</li>
          </ul>
        </section>
        <section
          aria-labelledby="plan-pro"
          className={`rounded-md border p-4 ${pro ? 'border-indigo-700' : 'border-slate-200'}`}
        >
          <h2 id="plan-pro" className="font-medium">
            Pro, {PRO_PRICE_LABEL}
          </h2>
          <ul className="mt-2 list-disc pl-5 text-sm text-slate-700">
            <li>Unlimited staff</li>
            <li>Deposits paid by card when booking, through Stripe</li>
          </ul>
        </section>
      </div>

      {billing.isDemo ? (
        <p className="text-slate-700">
          The demo salon is on Pro, so you can try a deposit on its booking
          page. The demo account cannot change the plan; sign up for your own
          business to try the upgrade with Stripe&rsquo;s test card.
        </p>
      ) : !billing.paymentsConfigured ? (
        <p className="text-slate-700">
          Payments are not configured on this server.
        </p>
      ) : (
        <PlanActions pro={pro} canManage={billing.canManage} />
      )}
      <p className="text-sm text-slate-600">
        SlotWise runs Stripe in test mode: no real money moves. Use the card
        4242 4242 4242 4242, any future date and any CVC.
      </p>
    </div>
  );
}
