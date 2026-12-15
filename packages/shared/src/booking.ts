import { z } from 'zod';

export const bookingCreateSchema = z.object({
  serviceId: z.uuid(),
  /** Leave out to let the business choose ("anyone"). */
  staffId: z.uuid().optional(),
  /** The start of the slot, as an ISO 8601 instant taken from the slots list. */
  start: z.iso.datetime(),
  name: z.string().trim().min(1, 'Enter your name').max(80),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email('Enter a valid email address')),
  phone: z
    .string()
    .trim()
    .regex(/^[+()\d][\d\s()+-]{5,19}$/, 'Enter a phone number'),
});
export type BookingCreateInput = z.infer<typeof bookingCreateSchema>;

export interface PublicService {
  id: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
  /** Paid on Stripe when booking; 0 when none. */
  depositCents: number;
  staff: { id: string; name: string }[];
}

export interface PublicBusiness {
  slug: string;
  name: string;
  timeZone: string;
  services: PublicService[];
}

/** What the customer sees of their own booking. */
export interface BookingSummary {
  business: string;
  timeZone: string;
  service: string;
  staff: string;
  start: string;
  end: string;
  status: BookingStatus;
  depositCents: number;
  payment: PaymentState;
  /** While awaiting payment: Stripe's checkout page, to pay or go back to it. */
  checkoutUrl: string | null;
  /** While awaiting payment: when the hold on the slot ends. */
  holdExpiresAt: string | null;
}

/**
 * confirmed and cancelled as in phase 1; pending_payment holds the slot while
 * the customer pays the deposit; expired is a hold that was not paid in time.
 */
export type BookingStatus =
  'confirmed' | 'cancelled' | 'pending_payment' | 'expired';

/**
 * none: no deposit asked for. awaiting: held, not paid yet. paid: the deposit
 * was paid. unpaid: the hold ended (expired or cancelled) without payment.
 * lost: paid after the hold had ended and the slot was taken; the owner refunds.
 */
export type PaymentState = 'none' | 'awaiting' | 'paid' | 'unpaid' | 'lost';

export interface BookingCreated {
  booking: BookingSummary;
  /** Shown once. Only its hash is stored. */
  manageToken: string;
  /** Set when a deposit is due: the customer is sent here to pay. */
  checkoutUrl: string | null;
}

export interface DayBooking {
  id: string;
  service: string;
  start: string;
  end: string;
  status: BookingStatus;
  depositCents: number;
  payment: PaymentState;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
}

/** The bookings of one local day, grouped by staff member. */
export interface DayBookings {
  date: string;
  timeZone: string;
  groups: { staffId: string; staffName: string; bookings: DayBooking[] }[];
}
