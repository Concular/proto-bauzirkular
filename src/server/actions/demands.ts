'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import { parseDeNumber } from '@/lib/format';
import { canTransition, DEMAND_STATUS, type DemandStatus } from '@/lib/marketplace';
import { numericFieldError } from '@/lib/validators';
import { actionFailure } from '@/server/action-failure';
import { cancelDemand, getDemand, setDemandStatus, submitDemand, unwrap } from '@/server/concore';

/**
 * PATTERN: a write, as a server function.
 *
 * 1. Treat the input as untrusted: anyone can call a server function, not only your form.
 * 2. Validate with zod and answer `invalid_input` + field errors before calling Concore. Zod
 *    messages are KEYS under `validation.*` in messages/*.json; the client translates them.
 * 3. Call the SDK through `unwrap`, and return only a code on failure (`actionFailure` logs
 *    the detail on the server).
 * 4. Return a small result the UI needs — never Concore's raw response.
 */

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'tooLong')
    .optional()
    .transform((value) => value || undefined);

const DemandForm = z.object({
  name: z.string().trim().min(3, 'nameTooShort').max(200, 'tooLong'),
  details: text(5000),
  // Typed in German like every Marketplace number field: `1.234,5`; a pasted `1234.5` also works.
  amount: z
    .string()
    .optional()
    .refine((value) => numericFieldError(value, { min: 0 }) === undefined, 'positiveAmount')
    .transform((value) => parseDeNumber(value) ?? undefined)
    .refine((value) => value === undefined || value > 0, 'positiveAmount'),
  unit: text(20),
  deliveryLocation: text(200),
  customerName: z.string().trim().min(1, 'required').max(200, 'tooLong'),
  customerEmail: z.email('email'),
  customerCompany: text(200),
  // Sent by the form, reused when a failed submit is retried: Concore creates the demand once.
  idempotencyKey: z.uuid().optional(),
});

export type DemandFormField = keyof z.input<typeof DemandForm>;
export type DemandReceipt = { id: string };

export async function submitDemandAction(
  _previous: ActionResult<DemandReceipt> | null,
  formData: FormData,
): Promise<ActionResult<DemandReceipt>> {
  const parsed = DemandForm.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, code: 'invalid_input', fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }
  const input = parsed.data;

  try {
    const demand = await unwrap(
      'submitDemand',
      submitDemand({
        headers: input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : undefined,
        body: {
          name: input.name,
          details: input.details,
          user_amount_min: input.amount,
          user_amount_unit: input.amount ? input.unit : undefined,
          delivery_location: input.deliveryLocation,
          origin: 'prototype-starter',
          customer: {
            name: input.customerName,
            email: input.customerEmail,
            company: input.customerCompany,
          },
        },
      }),
    );
    return { ok: true, data: { id: String(demand.id) } };
  } catch (error) {
    return actionFailure('submitDemand', error);
  }
}

const StatusChange = z.object({
  demandId: z.coerce.number().int().positive(),
  status: z.enum(DEMAND_STATUS.values),
  notifyCustomer: z.boolean().default(false),
});

/**
 * PATTERN: a state change guarded by the shared transition table. The table is checked here
 * (on the current status from Concore) so the UI gets `transition_not_allowed` instead of a
 * generic refusal; Concore enforces the same rule.
 */
export async function setDemandStatusAction(input: {
  demandId: string;
  status: string;
  notifyCustomer?: boolean;
}): Promise<ActionResult<{ status: DemandStatus }>> {
  const parsed = StatusChange.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: 'invalid_input', fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }
  const { demandId, status, notifyCustomer } = parsed.data;

  try {
    const current = await unwrap('getDemand', getDemand({ path: { demand_id: demandId } }));
    if (!canTransition(current.status, status)) return { ok: false, code: 'transition_not_allowed' };

    const updated =
      status === 'cancelled'
        ? await unwrap('cancelDemand', cancelDemand({ path: { demand_id: demandId }, body: { notify_customer: notifyCustomer } }))
        : await unwrap(
            'setDemandStatus',
            setDemandStatus({ path: { demand_id: demandId }, body: { status, notify_customer: notifyCustomer } }),
          );
    revalidatePath(`/demands/${demandId}`);
    revalidatePath('/demands');
    return { ok: true, data: { status: updated.status } };
  } catch (error) {
    return actionFailure('setDemandStatus', error);
  }
}
