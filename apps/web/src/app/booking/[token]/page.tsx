import type { Metadata } from 'next';
import { Suspense } from 'react';
import type { BookingSummary } from '@slotwise/shared';
import { CancelBooking } from '@/components/cancel-booking';
import { formatDay, formatPrice, formatTime } from '@/lib/format';
import { publicGet } from '@/lib/server-api';

export const metadata: Metadata = {
  title: 'Your booking',
  robots: { index: false },
};

const HEADINGS: Record<BookingSummary['status'], string> = {
  confirmed: 'Booking confirmed',
  cancelled: 'Booking cancelled',
  pending_payment: 'Waiting for your deposit',
  expired: 'This hold has ended',
};

export default function BookingConfirmationPage({
  params,
  searchParams,
}: PageProps<'/booking/[token]'>) {
  return (
    <main className="mx-auto w-full max-w-2xl px-6 py-12">
      <Suspense fallback={<p className="text-slate-600">Loading…</p>}>
        <Booking params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Booking({
  params,
  searchParams,
}: {
  params: PageProps<'/booking/[token]'>['params'];
  searchParams: PageProps<'/booking/[token]'>['searchParams'];
}) {
  const { token } = await params;
  const backFromStripe = (await searchParams).paid === '1';
  // Reading the booking also asks Stripe, if the webhook has not arrived yet.
  const booking = await publicGet<BookingSummary>(
    `/bookings/${encodeURIComponent(token)}`,
  );
  const canCancel =
    booking.status === 'confirmed' || booking.status === 'pending_payment';

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">
        {HEADINGS[booking.status]}
      </h1>
      <PaymentNote booking={booking} backFromStripe={backFromStripe} />
      <dl className="mt-6 grid grid-cols-[8rem_1fr] gap-y-2">
        <dt className="text-slate-600">Business</dt>
        <dd>{booking.business}</dd>
        <dt className="text-slate-600">Service</dt>
        <dd>{booking.service}</dd>
        <dt className="text-slate-600">With</dt>
        <dd>{booking.staff}</dd>
        <dt className="text-slate-600">Date</dt>
        <dd>{formatDay(booking.start, booking.timeZone)}</dd>
        <dt className="text-slate-600">Time</dt>
        <dd>
          {formatTime(booking.start, booking.timeZone)} to{' '}
          {formatTime(booking.end, booking.timeZone)} ({booking.timeZone})
        </dd>
        {booking.depositCents > 0 ? (
          <>
            <dt className="text-slate-600">Deposit</dt>
            <dd>
              {formatPrice(booking.depositCents)},{' '}
              {booking.payment === 'paid' || booking.payment === 'lost'
                ? 'paid'
                : 'not paid'}
            </dd>
          </>
        ) : null}
      </dl>
      <p className="mt-6 text-sm text-slate-600">
        Keep this page&apos;s address. It is your private link to view or cancel
        the booking.
      </p>
      {canCancel ? <CancelBooking token={token} /> : null}
    </>
  );
}

function PaymentNote({
  booking,
  backFromStripe,
}: {
  booking: BookingSummary;
  backFromStripe: boolean;
}) {
  if (booking.status === 'pending_payment') {
    return (
      <div className="mt-4 space-y-3 rounded-md bg-amber-50 p-4 text-amber-900">
        {backFromStripe ? (
          <p>
            We are waiting for Stripe to confirm your payment. Reload this page
            in a few seconds.
          </p>
        ) : (
          <p>
            The time is held for you until{' '}
            {booking.holdExpiresAt
              ? formatTime(booking.holdExpiresAt, booking.timeZone)
              : 'the hold ends'}{' '}
            ({booking.timeZone}). Pay the deposit to confirm it; it is not
            refunded if you cancel.
          </p>
        )}
        {booking.checkoutUrl ? (
          <a
            href={booking.checkoutUrl}
            className="inline-block rounded-md bg-indigo-700 px-4 py-2 font-medium text-white hover:bg-indigo-800"
          >
            Pay {formatPrice(booking.depositCents)} deposit
          </a>
        ) : null}
      </div>
    );
  }
  if (booking.payment === 'lost') {
    return (
      <p className="mt-4 rounded-md bg-amber-50 p-4 text-amber-900">
        Your payment arrived after the hold ended and the time was taken. The
        business has been shown the payment and will refund it.
      </p>
    );
  }
  if (booking.status === 'expired') {
    return (
      <p className="mt-4 text-slate-700">
        The deposit was not paid in time, so the time was released. You can book
        again from the business&apos;s booking page.
      </p>
    );
  }
  if (booking.payment === 'paid' && booking.status === 'confirmed') {
    return (
      <p className="mt-4 text-emerald-800">
        Your deposit of {formatPrice(booking.depositCents)} is paid.
      </p>
    );
  }
  return null;
}
