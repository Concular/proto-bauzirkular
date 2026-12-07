'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';

/**
 * PATTERN: a list with a detail drawer. The page content on the left, a Bamboo `Panel`
 * (Variant=Embedded) docked on the right at `overlay-drawer-width`; the list stays usable next
 * to it. Below Layout Breit there is no room for both, so the Panel takes the whole area;
 * maximized it does so at every width. Only the layout is here: the Panel is Bamboo's.
 *
 * Next to the list the drawer can be resized: drag its left edge, or focus the edge and use the
 * arrow keys; a double click goes back to the default width. The width is kept in the browser.
 */

const STORAGE_KEY = 'prototype.panelWidth';
/** The drawer never gets narrower than this, nor leaves the list less than `MIN_LIST` of room. */
const MIN_WIDTH = 320;
const MIN_LIST = 320;
const KEY_STEP = 24;
/** Layout Breit (Tailwind `xl`): from here on the drawer sits next to the list. */
const WIDE_QUERY = '(min-width: 80rem)';

function readStoredWidth(): number | undefined {
  try {
    const value = Number(window.localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(value) && value >= MIN_WIDTH ? value : undefined;
  } catch {
    return undefined;
  }
}

function storeWidth(width: number | undefined) {
  try {
    if (width === undefined) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, String(Math.round(width)));
  } catch {
    // Private window or blocked storage: the width then lasts until the page is left.
  }
}

export function SidePanelLayout({
  children,
  panel,
  maximized = false,
  className,
}: {
  /** The page content (rendered as `<main>`). */
  children: ReactNode;
  /** The open Panel, or `null`. */
  panel: ReactNode | null;
  maximized?: boolean;
  /** Layout of the page content, e.g. `gap-gap-stack`. */
  className?: string;
}) {
  const t = useTranslations();
  const container = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  /** The width the person chose; `undefined` is the default (`overlay-drawer-width`). */
  const [width, setWidth] = useState<number | undefined>(undefined);
  const [wide, setWide] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    setWidth(readStoredWidth());
    const query = window.matchMedia(WIDE_QUERY);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const clamp = useCallback((value: number) => {
    const room = container.current?.getBoundingClientRect().width ?? Number.POSITIVE_INFINITY;
    return Math.max(MIN_WIDTH, Math.min(value, room - MIN_LIST));
  }, []);

  const currentWidth = () => aside.current?.getBoundingClientRect().width ?? MIN_WIDTH;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startWidth: currentWidth() };
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    // The drawer is on the right: moving the edge to the left makes it wider.
    setWidth(clamp(drag.current.startWidth + (drag.current.startX - event.clientX)));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    drag.current = null;
    setDragging(false);
    storeWidth(width);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowLeft' ? KEY_STEP : event.key === 'ArrowRight' ? -KEY_STEP : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = clamp(currentWidth() + step);
    setWidth(next);
    storeWidth(next);
  };
  const reset = () => {
    setWidth(undefined);
    storeWidth(undefined);
  };

  const resizable = Boolean(panel) && !maximized && wide;

  return (
    <div ref={container} className={clsx('flex min-h-0 flex-1', dragging && 'select-none')}>
      <main
        className={clsx(
          'min-h-0 min-w-0 flex-1 flex-col p-layout-margin',
          !panel ? 'flex' : maximized ? 'hidden' : 'hidden xl:flex',
          className,
        )}
      >
        {children}
      </main>
      {panel && (
        <aside
          ref={aside}
          style={resizable && width !== undefined ? { width: clamp(width) } : undefined}
          className={clsx(
            'relative min-h-0 min-w-0 border-line-default',
            maximized ? 'flex-1' : 'w-full shrink-0 xl:border-l',
            !maximized && width === undefined && 'xl:w-overlay-drawer-width',
          )}
        >
          {resizable && (
            // The edge between list and drawer. A separator that can be dragged, which also makes it
            // a slider for assistive technology.
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t('common.resizePanel')}
              aria-valuenow={Math.round(width ?? 480)}
              aria-valuemin={MIN_WIDTH}
              tabIndex={0}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onKeyDown={onKeyDown}
              onDoubleClick={reset}
              className={clsx(
                'absolute inset-y-0 left-0 z-10 w-1 -translate-x-1/2 cursor-col-resize touch-none outline-none',
                'hover:bg-line-brand focus-visible:bg-line-brand',
                dragging && 'bg-line-brand',
              )}
            />
          )}
          {panel}
        </aside>
      )}
    </div>
  );
}
