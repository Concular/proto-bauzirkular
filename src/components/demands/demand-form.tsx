'use client';

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { AlertBox, Breadcrumb, Button, InputField } from '@bamboo/components';
import { AppHeader } from '@/components/app/app-header';
import { useActionMessages } from '@/components/app/use-action-messages';
import { submitDemandAction, type DemandFormField } from '@/server/actions/demands';

/**
 * PATTERN: a form that calls a server function with `useActionState`.
 * - `pending` drives the button's loading state; the fields reset only after a success.
 * - Field errors come back from the server function's zod validation (`noValidate` lets
 *   them show instead of the browser's own bubbles, so there is one source of truth).
 * - Failures arrive as a code and field errors as message keys; both are translated here,
 *   so the message shown is ours, never Concore's.
 */
export function DemandForm() {
  const t = useTranslations();
  const messages = useActionMessages();
  const [state, submit, pending] = useActionState(submitDemandAction, null);

  // Idempotency key: created on the first submit and reused for retries after a failure, so
  // Concore stores the demand only once. A successful submit starts a fresh one.
  const idempotencyKey = useRef<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) {
      idempotencyKey.current = null;
      formRef.current?.reset();
    }
  }, [state]);

  // onSubmit instead of `<form action>`: React resets a form after every action, which would
  // wipe the user's input when validation fails. Here the form is reset only after a success.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    idempotencyKey.current ??= crypto.randomUUID();
    formData.set('idempotencyKey', idempotencyKey.current);
    startTransition(() => submit(formData));
  };

  const fieldError = (field: DemandFormField) => messages.fieldError(state, field);

  return (
    <>
      <AppHeader title={t('demandForm.title')} />
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('nav.products'), href: '/' }, { label: t('demandForm.title') }]} />

        {state?.ok && (
          <AlertBox
            type="success"
            headline={t('demandForm.successHeadline')}
            description={t('demandForm.successDescription', { id: state.data.id })}
            action={{ label: t('demandForm.backToProducts'), href: '/' }}
          />
        )}

        <form ref={formRef} onSubmit={onSubmit} noValidate className="flex max-w-content-form-max-width flex-col gap-layout-section-gap">
          <fieldset className="flex flex-col gap-gap-stack">
            <legend className="typo-heading-section text-fg-default">{t('demandForm.needHeading')}</legend>
            <InputField label={t('demandForm.name')} name="name" required error={fieldError('name')} />
            <InputField label={t('demandForm.details')} name="details" helperText={t('demandForm.detailsHelp')} error={fieldError('details')} />
            <div className="flex gap-gap-group">
              <InputField label={t('demandForm.amount')} name="amount" helperText={t('demandForm.amountHelp')} inputMode="decimal" error={fieldError('amount')} className="flex-1" />
              <InputField label={t('demandForm.unit')} name="unit" placeholder={t('demandForm.unitPlaceholder')} error={fieldError('unit')} className="flex-1" />
            </div>
            <InputField label={t('demandForm.deliveryLocation')} name="deliveryLocation" error={fieldError('deliveryLocation')} />
          </fieldset>

          <fieldset className="flex flex-col gap-gap-stack">
            <legend className="typo-heading-section text-fg-default">{t('demandForm.contactHeading')}</legend>
            <InputField label={t('demandForm.customerName')} name="customerName" autoComplete="name" required error={fieldError('customerName')} />
            <InputField
              label={t('demandForm.customerEmail')}
              name="customerEmail"
              type="email"
              autoComplete="email"
              required
              error={fieldError('customerEmail')}
            />
            <InputField label={t('demandForm.customerCompany')} name="customerCompany" autoComplete="organization" error={fieldError('customerCompany')} />
          </fieldset>

          {/* Next to the button, so it is in view when the submit fails. */}
          {state && !state.ok && <AlertBox type="error" description={messages.failure(state.code)} />}

          <div className="flex gap-gap-group">
            <Button type="submit" loading={pending}>
              {t('demandForm.submit')}
            </Button>
            <Button variant="tertiary" href="/">
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      </main>
    </>
  );
}
