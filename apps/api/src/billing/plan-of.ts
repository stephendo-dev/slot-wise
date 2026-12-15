import { eq } from 'drizzle-orm';
import type { Plan } from '@slotwise/shared';
import type { DatabaseService } from '../db/database.service.js';
import { businesses } from '../db/schema.js';

/** The business's plan as stored now (the webhook may have changed it since login). */
export async function planOf(
  database: DatabaseService,
  businessId: string,
): Promise<Plan> {
  const [row] = await database.db
    .select({ plan: businesses.plan })
    .from(businesses)
    .where(eq(businesses.id, businessId));
  return row?.plan ?? 'free';
}
