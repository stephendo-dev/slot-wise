'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { DayBookings, PaymentState } from '@slotwise/shared';
import { formatPrice, formatTime } from '@/lib/format';
import { Alert, Card, smallButton, useMutation } from './manager-ui';

export function DateForm({ date }: { date: string }) {
  const router = useRouter();
  const [value, setValue] = useState(date);
  return (
    <form
      className="flex items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (value) router.push(`/dashboard/bookings?date=${value}`);
      }}
    >
      <div>
        <label htmlFor="date" className="block text-sm font-medium">
          Day
        </label>
        <input
          id="date"
          type="date"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="mt-1 rounded-md border border-slate-300 px-3 py-2"
        />
      </div>
      <button type="submit" className={smallButton}>
        Show
      </button>
    </form>
  );
}

export function BookingsDay({
  day,
  canCancel,
}: {
  day: DayBookings;
  canCancel: boolean;
}) {
  const { run, message, busy } = useMutation();

  return (
    <div className="mt-8 space-y-6">
      <Alert message={message} />
      {day.groups.length === 0 ? (
        <p className="text-slate-600">Nothing to show for this day.</p>
      ) : null}
      {day.groups.map((group) => (
        <section key={group.staffId} aria-labelledby={`staff-${group.staffId}`}>
          <h2 id={`staff-${group.staffId}`} className="text-lg font-medium">
            {group.staffName}
          </h2>
          <ul className="mt-2 space-y-2">
            {group.bookings.map((booking) => (
              <Card key={booking.id}>
                <div className="flex items-start justify-between gap-4">
                  <div
                    className={
                      booking.status === 'cancelled' ||
                      booking.status === 'expired'
                        ? 'text-slate-500 line-through'
                        : ''
                    }
                  >
                    <p className="font-medium">
                      {formatTime(booking.start, day.timeZone)} to{' '}
                      {formatTime(booking.end, day.timeZone)} ·{' '}
                      {booking.service}
                    </p>
                    <p className="text-sm">
                      {booking.customerName} · {booking.customerPhone} ·{' '}
                      {booking.customerEmail}
                    </p>
                    <PaymentBadge
                      payment={booking.payment}
                      depositCents={booking.depositCents}
                    />
                  </div>
                  {booking.status === 'cancelled' ||
                  booking.status === 'expired' ? (
                    <span className="text-sm text-slate-600">
                      {booking.status === 'cancelled' ? 'Cancelled' : 'Expired'}
                    </span>
                  ) : canCancel ? (
                    <button
                      type="button"
                      className={smallButton}
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Cancel ${booking.customerName}'s booking?`,
                          )
                        ) {
                          void run('POST', `/bookings/${booking.id}/cancel`);
                        }
                      }}
                    >
                      Cancel
                    </button>
                  ) : null}
                </div>
              </Card>
            ))}
            {group.bookings.length === 0 ? (
              <li className="text-sm text-slate-600">No bookings.</li>
            ) : null}
          </ul>
        </section>
      ))}
    </div>
  );
}

const BADGES: Record<
  Exclude<PaymentState, 'none'>,
  { label: (amount: string) => string; className: string }
> = {
  paid: {
    label: (amount) => `Deposit ${amount} paid`,
    className: 'bg-emerald-50 text-emerald-800',
  },
  awaiting: {
    label: (amount) => `Awaiting ${amount} deposit`,
    className: 'bg-amber-50 text-amber-900',
  },
  unpaid: {
    label: () => 'Deposit not paid',
    className: 'bg-slate-100 text-slate-700',
  },
  lost: {
    label: (amount) =>
      `Paid ${amount} after the slot was taken: refund in Stripe`,
    className: 'bg-red-50 text-red-800',
  },
};

function PaymentBadge({
  payment,
  depositCents,
}: {
  payment: PaymentState;
  depositCents: number;
}) {
  if (payment === 'none') return null;
  const badge = BADGES[payment];
  return (
    <p
      className={`mt-1 inline-block rounded px-2 py-0.5 text-xs font-medium no-underline ${badge.className}`}
    >
      {badge.label(formatPrice(depositCents))}
    </p>
  );
}
