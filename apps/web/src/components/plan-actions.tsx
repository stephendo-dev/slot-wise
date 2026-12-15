'use client';

import { useState } from 'react';
import { mutate } from '@/lib/api-client';
import { buttonClass } from './auth-form';
import { Alert, smallButton } from './manager-ui';

/** Opens Stripe: Checkout to upgrade, or the customer portal to manage the plan. */
export function PlanActions({
  pro,
  canManage,
}: {
  pro: boolean;
  canManage: boolean;
}) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function open(path: '/billing/checkout' | '/billing/portal') {
    setBusy(true);
    setMessage('');
    const result = await mutate('POST', path);
    if (result.ok) {
      window.location.assign((result.body as { url: string }).url);
      return;
    }
    setBusy(false);
    setMessage(result.message);
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {pro ? null : (
        <button
          type="button"
          className={buttonClass}
          disabled={busy}
          onClick={() => void open('/billing/checkout')}
        >
          Upgrade to Pro
        </button>
      )}
      {canManage ? (
        <button
          type="button"
          className={smallButton}
          disabled={busy}
          onClick={() => void open('/billing/portal')}
        >
          Manage billing
        </button>
      ) : null}
      <Alert message={message} />
    </div>
  );
}
