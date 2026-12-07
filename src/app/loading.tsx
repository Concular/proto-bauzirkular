import { Spinner } from '@bamboo/components';

/** Shown while a Server Component is waiting for Concore. */
export default function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center p-layout-margin text-fg-subtle" aria-busy="true">
      <Spinner className="size-icon-size-lg" />
    </div>
  );
}
