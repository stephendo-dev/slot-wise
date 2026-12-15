import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { ROLES } from '@slotwise/shared';

export const userRole = pgEnum('user_role', ROLES);
export const BOOKING_STATUSES = [
  'confirmed',
  'cancelled',
  'pending_payment',
  'expired',
] as const;
export const PLANS = ['free', 'pro'] as const;

export const businesses = pgTable('businesses', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  timeZone: text('time_zone').notNull(),
  // Pro means a Stripe subscription that is active or trialing (the webhook
  // keeps this in step); the demo salon is Pro with no subscription.
  plan: text('plan', { enum: PLANS }).notNull().default('free'),
  stripeCustomerId: text('stripe_customer_id').unique(),
  stripeSubscriptionId: text('stripe_subscription_id'),
  subscriptionStatus: text('subscription_status'),
  // The `created` time of the last Stripe event applied, so a late event
  // cannot undo a newer one.
  billingUpdatedAt: timestamp('billing_updated_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRole('role').notNull(),
  businessId: uuid('business_id')
    .notNull()
    .references(() => businesses.id, { onDelete: 'cascade' }),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// The cookie holds a random token; only its SHA-256 is stored, so a leaked
// table cannot be replayed as a login.
export const sessions = pgTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)],
);

export const staff = pgTable('staff', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id')
    .notNull()
    .references(() => businesses.id, { onDelete: 'cascade' }),
  // The login of a staff member who signs in to see their own bookings.
  userId: uuid('user_id')
    .unique()
    .references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
});

export const services = pgTable('services', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id')
    .notNull()
    .references(() => businesses.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  priceCents: integer('price_cents').notNull(),
  // 0: no deposit. Asked for only while the business is on Pro.
  depositCents: integer('deposit_cents').notNull().default(0),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
});

export const serviceStaff = pgTable(
  'service_staff',
  {
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'cascade' }),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => staff.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.serviceId, table.staffId] })],
);

export const workingHours = pgTable(
  'working_hours',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => staff.id, { onDelete: 'cascade' }),
    weekday: smallint('weekday').notNull(),
    startMinute: smallint('start_minute').notNull(),
    endMinute: smallint('end_minute').notNull(),
  },
  (table) => [
    index('working_hours_staff_idx').on(table.staffId),
    check(
      'working_hours_range',
      sql`${table.startMinute} < ${table.endMinute}`,
    ),
  ],
);

// The database, not only the API, refuses two confirmed bookings of one staff
// member that overlap: see the exclusion constraint in the migration
// `bookings_no_overlap`, which drizzle-kit cannot express.
export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => staff.id),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id),
    startAt: timestamp('start_at', { withTimezone: true }).notNull(),
    endAt: timestamp('end_at', { withTimezone: true }).notNull(),
    customerName: text('customer_name').notNull(),
    customerEmail: text('customer_email').notNull(),
    customerPhone: text('customer_phone').notNull(),
    status: text('status', { enum: BOOKING_STATUSES })
      .notNull()
      .default('confirmed'),
    // The deposit asked for (0: none), the Stripe checkout session that takes
    // it, when the hold on the slot ends, and when Stripe reported it paid.
    depositCents: integer('deposit_cents').notNull().default(0),
    checkoutSessionId: text('checkout_session_id').unique(),
    checkoutUrl: text('checkout_url'),
    holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    // Only the hash of the private link is kept.
    manageTokenHash: text('manage_token_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('bookings_staff_start_idx').on(table.staffId, table.startAt),
    index('bookings_business_start_idx').on(table.businessId, table.startAt),
    check('bookings_range', sql`${table.startAt} < ${table.endAt}`),
    check(
      'bookings_status',
      sql`${table.status} in ('confirmed', 'cancelled', 'pending_payment', 'expired')`,
    ),
    index('bookings_hold_idx')
      .on(table.holdExpiresAt)
      .where(sql`${table.status} = 'pending_payment'`),
  ],
);

// Every Stripe event handled, by id: Stripe may deliver one more than once.
export const stripeEvents = pgTable('stripe_events', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
