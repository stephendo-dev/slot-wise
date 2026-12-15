import { eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { createApp } from './helpers.js';
import { FakePayments, sessionObject, signedEvent } from './fake-payments.js';
import { bookings } from '../src/db/schema.js';
import { localDay } from '../src/slots/slots.js';

const everyDay = {
  ranges: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    start: '09:00',
    end: '17:00',
  })),
};

const customer = {
  name: 'Linh Nguyen',
  email: 'linh@example.com',
  phone: '+84 90 123 4567',
};

describe('Deposits and plans (HTTP, Stripe faked)', () => {
  let ctx: Awaited<ReturnType<typeof createApp>>;
  const payments = new FakePayments();

  beforeAll(async () => {
    ctx = await createApp({ payments });
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(() => {
    payments.configured = true;
  });

  const as = (cookie: string) => ({ Cookie: cookie });

  /** A business with one staff member, 09:00-17:00 every day, and a 60-minute service with a deposit. */
  async function setup(
    options: { plan?: 'free' | 'pro'; depositCents?: number } = {},
  ) {
    const owner = await ctx.signUp();
    await ctx.setPlan(owner.businessId, options.plan ?? 'pro');
    const member = await ctx
      .http()
      .post('/staff')
      .set(as(owner.cookie))
      .send({ name: 'Mai' })
      .expect(201);
    await ctx
      .http()
      .put(`/staff/${member.body.id}/hours`)
      .set(as(owner.cookie))
      .send(everyDay)
      .expect(204);
    const service = await ctx
      .http()
      .post('/services')
      .set(as(owner.cookie))
      .send({
        name: 'Colour',
        durationMinutes: 60,
        priceCents: 9500,
        depositCents:
          options.plan === 'free' ? 0 : (options.depositCents ?? 1000),
      })
      .expect(201);
    await ctx
      .http()
      .put(`/services/${service.body.id}/staff`)
      .set(as(owner.cookie))
      .send({ staffIds: [member.body.id] })
      .expect(204);
    return {
      owner,
      staffId: member.body.id as string,
      serviceId: service.body.id as string,
      slug: owner.body.slug as string,
    };
  }

  async function slots(slug: string, serviceId: string): Promise<string[]> {
    const res = await ctx
      .http()
      .get(`/public/b/${slug}/slots`)
      .query({ serviceId })
      .expect(200);
    return res.body.slots;
  }

  async function bookFirstSlot(slug: string, serviceId: string) {
    const [start] = await slots(slug, serviceId);
    const res = await ctx
      .http()
      .post(`/public/b/${slug}/bookings`)
      .send({ serviceId, start, ...customer })
      .expect(201);
    return { start: start!, res };
  }

  const view = (token: string) =>
    ctx.http().get(`/public/bookings/${token}`).expect(200);

  const sendEvent = ({
    payload,
    signature,
  }: {
    payload: string;
    signature: string;
  }) =>
    ctx
      .http()
      .post('/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signature)
      .send(payload);

  /** The stored booking behind a private link. */
  async function sessionOf(token: string) {
    const hash = createHash('sha256').update(token).digest('hex');
    const [booking] = await ctx.database.db
      .select()
      .from(bookings)
      .where(eq(bookings.manageTokenHash, hash));
    return { booking: booking! };
  }

  describe('setting a deposit', () => {
    it('is refused on Free, and checked against the price on Pro', async () => {
      const free = await setup({ plan: 'free' });
      const refused = await ctx
        .http()
        .patch(`/services/${free.serviceId}`)
        .set(as(free.owner.cookie))
        .send({
          name: 'Colour',
          durationMinutes: 60,
          priceCents: 9500,
          depositCents: 1000,
        })
        .expect(403);
      expect(refused.body.message).toBe('Deposits need the Pro plan.');

      const pro = await setup();
      for (const depositCents of [50, 9600]) {
        await ctx
          .http()
          .patch(`/services/${pro.serviceId}`)
          .set(as(pro.owner.cookie))
          .send({
            name: 'Colour',
            durationMinutes: 60,
            priceCents: 9500,
            depositCents,
          })
          .expect(400);
      }
      const list = await ctx
        .http()
        .get('/services')
        .set(as(pro.owner.cookie))
        .expect(200);
      expect(list.body[0].depositCents).toBe(1000);
    });

    it('shows the deposit on the booking page only while the business is on Pro', async () => {
      const { owner, slug, serviceId } = await setup();
      const page = await ctx.http().get(`/public/b/${slug}`).expect(200);
      expect(page.body.services[0].depositCents).toBe(1000);

      // Back on Free: the deposit stays stored but is not asked for.
      await ctx.setPlan(owner.businessId, 'free');
      const after = await ctx.http().get(`/public/b/${slug}`).expect(200);
      expect(after.body.services[0].depositCents).toBe(0);
      const { res } = await bookFirstSlot(slug, serviceId);
      expect(res.body.checkoutUrl).toBeNull();
      expect(res.body.booking).toMatchObject({
        status: 'confirmed',
        payment: 'none',
      });
    });
  });

  describe('booking a service with a deposit', () => {
    it('holds the slot and sends the customer to Stripe for the deposit', async () => {
      const { slug, serviceId } = await setup();
      const before = Date.now();
      const { start, res } = await bookFirstSlot(slug, serviceId);

      expect(res.body.checkoutUrl).toMatch(
        /^https:\/\/checkout\.stripe\.test\//,
      );
      expect(res.body.booking).toMatchObject({
        status: 'pending_payment',
        depositCents: 1000,
        payment: 'awaiting',
        checkoutUrl: res.body.checkoutUrl,
      });
      const asked = payments.deposits.at(-1)!;
      expect(asked.amountCents).toBe(1000);
      expect(asked.customerEmail).toBe(customer.email);
      expect(asked.name).toContain('Colour');
      expect(asked.description).toContain('Not refunded on cancel');
      expect(asked.successUrl).toBe(
        `https://web.test/booking/${res.body.manageToken}?paid=1`,
      );
      // Stripe needs at least 30 minutes; the hold ends with the session.
      const holdMs = asked.expiresAt.getTime() - before;
      expect(holdMs).toBeGreaterThanOrEqual(30 * 60_000);
      expect(holdMs).toBeLessThanOrEqual(32 * 60_000);
      expect(Date.parse(res.body.booking.holdExpiresAt)).toBe(
        asked.expiresAt.getTime(),
      );

      // The held slot is taken for everyone else.
      expect(await slots(slug, serviceId)).not.toContain(start);
      const second = await ctx
        .http()
        .post(`/public/b/${slug}/bookings`)
        .send({ serviceId, start, ...customer, email: 'other@example.com' })
        .expect(409);
      expect(second.body.message).toMatch(/just taken/);
    });

    it('frees the slot when Stripe cannot open the payment page', async () => {
      const { slug, serviceId } = await setup();
      const [start] = await slots(slug, serviceId);
      payments.failNext = true;
      await ctx
        .http()
        .post(`/public/b/${slug}/bookings`)
        .send({ serviceId, start, ...customer })
        .expect(502);
      expect(await slots(slug, serviceId)).toContain(start);
    });

    it('answers 503 when the API has no Stripe keys', async () => {
      const { slug, serviceId } = await setup();
      payments.configured = false;
      const [start] = await slots(slug, serviceId);
      await ctx
        .http()
        .post(`/public/b/${slug}/bookings`)
        .send({ serviceId, start, ...customer })
        .expect(503);
      payments.configured = true;
      expect(await slots(slug, serviceId)).toContain(start);
    });
  });

  describe('the payment', () => {
    it('confirms the booking once, through the signed webhook', async () => {
      const { slug, serviceId } = await setup();
      const { res } = await bookFirstSlot(slug, serviceId);
      const token = res.body.manageToken as string;
      const sessionId = payments.deposits.at(-1)!.id;
      const paid = payments.pay(sessionId);
      // The customer has not come back yet: only the webhook confirms.
      payments.sessions.set(sessionId, { ...paid, paymentStatus: 'unpaid' });

      const event = signedEvent(
        'checkout.session.completed',
        sessionObject(paid),
      );
      await sendEvent(event).expect(200);
      const first = (await sessionOf(token)).booking;
      expect(first.status).toBe('confirmed');
      expect(first.paidAt).not.toBeNull();

      // The same event again, and a second event for the same session: no change.
      await sendEvent(event).expect(200);
      await sendEvent(
        signedEvent('checkout.session.completed', sessionObject(paid)),
      ).expect(200);
      const again = (await sessionOf(token)).booking;
      expect(again.paidAt!.getTime()).toBe(first.paidAt!.getTime());

      const summary = await view(token);
      expect(summary.body).toMatchObject({
        status: 'confirmed',
        payment: 'paid',
        depositCents: 1000,
        checkoutUrl: null,
        holdExpiresAt: null,
      });
    });

    it('refuses a webhook whose signature does not verify, and changes nothing', async () => {
      const { slug, serviceId } = await setup();
      const { res } = await bookFirstSlot(slug, serviceId);
      const paid = payments.pay(payments.deposits.at(-1)!.id);
      payments.sessions.set(paid.id, { ...paid, paymentStatus: 'unpaid' });

      const forged = signedEvent(
        'checkout.session.completed',
        sessionObject(paid),
        { secret: 'whsec_someone_else' },
      );
      await sendEvent(forged).expect(400);
      await ctx
        .http()
        .post('/stripe/webhook')
        .set('Content-Type', 'application/json')
        .send(forged.payload)
        .expect(400);
      // A valid signature over another body.
      const real = signedEvent(
        'checkout.session.completed',
        sessionObject(paid),
      );
      await sendEvent({
        payload: real.payload.replace('"paid"', '"paid" '),
        signature: real.signature,
      }).expect(400);

      expect((await sessionOf(res.body.manageToken)).booking.status).toBe(
        'pending_payment',
      );
    });

    it('confirms when the customer returns before the webhook', async () => {
      const { slug, serviceId } = await setup();
      const { res } = await bookFirstSlot(slug, serviceId);
      payments.pay(payments.deposits.at(-1)!.id);

      const summary = await view(res.body.manageToken);
      expect(summary.body).toMatchObject({
        status: 'confirmed',
        payment: 'paid',
      });
    });
  });

  describe('a hold that is not paid', () => {
    async function expireHold(token: string) {
      const { booking } = await sessionOf(token);
      await ctx.database.db
        .update(bookings)
        .set({ holdExpiresAt: new Date(Date.now() - 1000) })
        .where(eq(bookings.id, booking.id));
    }

    it('frees the slot after its time, without any webhook', async () => {
      const { slug, serviceId } = await setup();
      const { start, res } = await bookFirstSlot(slug, serviceId);
      await expireHold(res.body.manageToken);

      expect(await slots(slug, serviceId)).toContain(start);
      const summary = await view(res.body.manageToken);
      expect(summary.body).toMatchObject({
        status: 'expired',
        payment: 'unpaid',
        checkoutUrl: null,
      });
    });

    it('frees the slot when Stripe reports the session expired', async () => {
      const { slug, serviceId } = await setup();
      const { start, res } = await bookFirstSlot(slug, serviceId);
      const session = payments.sessions.get(payments.deposits.at(-1)!.id)!;
      await sendEvent(
        signedEvent('checkout.session.expired', {
          ...sessionObject(session),
          status: 'expired',
        }),
      ).expect(200);

      expect((await sessionOf(res.body.manageToken)).booking.status).toBe(
        'expired',
      );
      expect(await slots(slug, serviceId)).toContain(start);
    });

    it('confirms a late payment while the slot is still free', async () => {
      const { slug, serviceId } = await setup();
      const { res } = await bookFirstSlot(slug, serviceId);
      await expireHold(res.body.manageToken);
      await view(res.body.manageToken); // the hold is now expired
      const paid = payments.pay(payments.deposits.at(-1)!.id);
      await sendEvent(
        signedEvent('checkout.session.completed', sessionObject(paid)),
      ).expect(200);

      expect((await view(res.body.manageToken)).body).toMatchObject({
        status: 'confirmed',
        payment: 'paid',
      });
    });

    it('keeps a late payment as lost when the slot was taken, and shows it to the owner', async () => {
      const { owner, slug, serviceId } = await setup();
      const { start, res } = await bookFirstSlot(slug, serviceId);
      const lateSession = payments.deposits.at(-1)!.id;
      await expireHold(res.body.manageToken);

      // Someone else takes the slot, and pays in time.
      const other = await ctx
        .http()
        .post(`/public/b/${slug}/bookings`)
        .send({ serviceId, start, ...customer, email: 'other@example.com' })
        .expect(201);
      payments.pay(payments.deposits.at(-1)!.id);
      await view(other.body.manageToken);

      const paid = payments.pay(lateSession);
      await sendEvent(
        signedEvent('checkout.session.completed', sessionObject(paid)),
      ).expect(200);
      expect((await view(res.body.manageToken)).body).toMatchObject({
        status: 'expired',
        payment: 'lost',
      });

      const day = await ctx
        .http()
        .get('/bookings')
        .query({ date: localDay(Date.parse(start), 'Asia/Ho_Chi_Minh') })
        .set(as(owner.cookie))
        .expect(200);
      const states = day.body.groups[0].bookings.map(
        (b: { payment: string }) => b.payment,
      );
      expect(states.sort()).toEqual(['lost', 'paid']);
    });

    it('is released when the customer cancels, and its payment page is closed', async () => {
      const { slug, serviceId } = await setup();
      const { start, res } = await bookFirstSlot(slug, serviceId);
      const sessionId = payments.deposits.at(-1)!.id;

      const cancelled = await ctx
        .http()
        .post(`/public/bookings/${res.body.manageToken}/cancel`)
        .expect(200);
      expect(cancelled.body).toMatchObject({
        status: 'cancelled',
        payment: 'unpaid',
      });
      expect(payments.expired).toContain(sessionId);
      expect(await slots(slug, serviceId)).toContain(start);
    });
  });

  describe('the dashboard', () => {
    it('shows each booking’s payment state, and leaves out unpaid expired holds', async () => {
      const { owner, slug, serviceId } = await setup();
      const all = await slots(slug, serviceId);
      // A whole day (tomorrow), so three bookings an hour apart fit.
      const tz = 'Asia/Ho_Chi_Minh';
      const days = [...new Set(all.map((s) => localDay(Date.parse(s), tz)))];
      const sameDay = all.filter(
        (s) => localDay(Date.parse(s), tz) === days[1],
      );
      const book = (start: string) =>
        ctx
          .http()
          .post(`/public/b/${slug}/bookings`)
          .send({ serviceId, start, ...customer })
          .expect(201);
      const paid = await book(sameDay[0]!);
      payments.pay(payments.deposits.at(-1)!.id);
      await view(paid.body.manageToken);
      await book(sameDay[4]!); // awaiting payment
      const lapsed = await book(sameDay[8]!);
      await ctx.database.db
        .update(bookings)
        .set({ holdExpiresAt: new Date(Date.now() - 1000) })
        .where(
          eq(
            bookings.id,
            (await sessionOf(lapsed.body.manageToken)).booking.id,
          ),
        );

      const day = await ctx
        .http()
        .get('/bookings')
        .query({ date: localDay(Date.parse(sameDay[0]!), 'Asia/Ho_Chi_Minh') })
        .set(as(owner.cookie))
        .expect(200);
      expect(
        day.body.groups[0].bookings.map(
          (b: { payment: string; depositCents: number }) => [
            b.payment,
            b.depositCents,
          ],
        ),
      ).toEqual([
        ['paid', 1000],
        ['awaiting', 1000],
      ]);
    });
  });

  describe('plans', () => {
    it('caps Free at 2 active staff, and lifts the cap on Pro', async () => {
      const owner = await ctx.signUp();
      for (const name of ['A', 'B']) {
        await ctx
          .http()
          .post('/staff')
          .set(as(owner.cookie))
          .send({ name })
          .expect(201);
      }
      const third = await ctx
        .http()
        .post('/staff')
        .set(as(owner.cookie))
        .send({ name: 'C' })
        .expect(403);
      expect(third.body.message).toMatch(/Free plan allows 2 active staff/);

      const billing = await ctx
        .http()
        .get('/billing')
        .set(as(owner.cookie))
        .expect(200);
      expect(billing.body).toMatchObject({
        plan: 'free',
        activeStaff: 2,
        staffLimit: 2,
        canManage: false,
        isDemo: false,
        paymentsConfigured: true,
      });

      await ctx.setPlan(owner.businessId, 'pro');
      await ctx
        .http()
        .post('/staff')
        .set(as(owner.cookie))
        .send({ name: 'C' })
        .expect(201);
    });

    it('upgrades through Stripe Checkout, confirmed by the webhook', async () => {
      const owner = await ctx.signUp();
      const res = await ctx
        .http()
        .post('/billing/checkout')
        .set(as(owner.cookie))
        .expect(200);
      expect(res.body.url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
      const asked = payments.subscriptions.at(-1)!;
      expect(asked).toMatchObject({
        businessId: owner.businessId,
        customerId: null,
        customerEmail: owner.body.email,
        successUrl:
          'https://web.test/dashboard/plan?session_id={CHECKOUT_SESSION_ID}',
      });

      const paid = payments.pay(asked.id, {
        customerId: `cus_${owner.businessId.slice(0, 8)}`,
        subscriptionId: `sub_${owner.businessId.slice(0, 8)}`,
      });
      await sendEvent(
        signedEvent('checkout.session.completed', sessionObject(paid)),
      ).expect(200);

      const billing = await ctx
        .http()
        .get('/billing')
        .set(as(owner.cookie))
        .expect(200);
      expect(billing.body).toMatchObject({
        plan: 'pro',
        subscriptionStatus: 'active',
        staffLimit: null,
        canManage: true,
      });
      const me = await ctx
        .http()
        .get('/auth/me')
        .set(as(owner.cookie))
        .expect(200);
      expect(me.body.business.plan).toBe('pro');

      await ctx
        .http()
        .post('/billing/checkout')
        .set(as(owner.cookie))
        .expect(409);
      const portal = await ctx
        .http()
        .post('/billing/portal')
        .set(as(owner.cookie))
        .expect(200);
      expect(portal.body.url).toContain(paid.customerId);
    });

    it('confirms the upgrade when the owner returns before the webhook, for their own session only', async () => {
      const owner = await ctx.signUp();
      const stranger = await ctx.signUp();
      await ctx
        .http()
        .post('/billing/checkout')
        .set(as(owner.cookie))
        .expect(200);
      const paid = payments.pay(payments.subscriptions.at(-1)!.id, {
        customerId: `cus_r${owner.businessId.slice(0, 8)}`,
        subscriptionId: `sub_r${owner.businessId.slice(0, 8)}`,
      });

      const strangers = await ctx
        .http()
        .get('/billing')
        .query({ sessionId: paid.id })
        .set(as(stranger.cookie))
        .expect(200);
      expect(strangers.body.plan).toBe('free');

      const back = await ctx
        .http()
        .get('/billing')
        .query({ sessionId: paid.id })
        .set(as(owner.cookie))
        .expect(200);
      expect(back.body.plan).toBe('pro');
    });

    it('follows the subscription: not active means Free, and an older event does not undo a newer one', async () => {
      const owner = await ctx.signUp();
      const subscription = (status: string) => ({
        id: `sub_s${owner.businessId.slice(0, 8)}`,
        object: 'subscription',
        status,
        customer: `cus_s${owner.businessId.slice(0, 8)}`,
        metadata: { businessId: owner.businessId },
      });
      const now = Math.floor(Date.now() / 1000);
      const plan = async () =>
        (await ctx.http().get('/billing').set(as(owner.cookie)).expect(200))
          .body.plan;

      await sendEvent(
        signedEvent('customer.subscription.updated', subscription('active'), {
          created: now,
        }),
      ).expect(200);
      expect(await plan()).toBe('pro');

      await sendEvent(
        signedEvent('customer.subscription.updated', subscription('past_due'), {
          created: now + 10,
        }),
      ).expect(200);
      expect(await plan()).toBe('free');

      // Delivered late: older than what was applied.
      await sendEvent(
        signedEvent('customer.subscription.updated', subscription('active'), {
          created: now + 5,
        }),
      ).expect(200);
      expect(await plan()).toBe('free');

      await sendEvent(
        signedEvent('customer.subscription.updated', subscription('active'), {
          created: now + 20,
        }),
      ).expect(200);
      expect(await plan()).toBe('pro');
      await sendEvent(
        signedEvent('customer.subscription.deleted', subscription('canceled'), {
          created: now + 30,
        }),
      ).expect(200);
      expect(await plan()).toBe('free');
    });

    it('lets only the owner reach the plan endpoints', async () => {
      const owner = await ctx.signUp();
      const staff = await ctx.addStaff(owner);
      for (const [method, path] of [
        ['get', '/billing'],
        ['post', '/billing/checkout'],
        ['post', '/billing/portal'],
      ] as const) {
        await ctx.http()[method](path).set(as(staff.cookie)).expect(403);
        await ctx.http()[method](path).expect(401);
      }
    });

    it('answers 503 for an upgrade when the API has no Stripe keys, and 409 for the portal before any upgrade', async () => {
      const owner = await ctx.signUp();
      await ctx
        .http()
        .post('/billing/portal')
        .set(as(owner.cookie))
        .expect(409);
      payments.configured = false;
      await ctx
        .http()
        .post('/billing/checkout')
        .set(as(owner.cookie))
        .expect(503);
      const billing = await ctx
        .http()
        .get('/billing')
        .set(as(owner.cookie))
        .expect(200);
      expect(billing.body.paymentsConfigured).toBe(false);
    });
  });
});
