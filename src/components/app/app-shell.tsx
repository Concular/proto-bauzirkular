'use client';

import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Button, Menu, Navigation, type MenuGroup, type NavigationSection } from '@bamboo/components';
import { IconBuilding, IconChevronDown, IconLogout2, IconPencil } from '@bamboo/icons';
import { LOCALES } from '@/lib/locale';
import { selectOrganisationAction } from '@/server/actions/account';
import { setLocaleAction } from '@/server/actions/locale';
import type { BuildingOption } from '@/server/queries/buildings';
import { useAccount } from './account-context';
import { CONCEPT_ICONS } from './concepts';

/**
 * The desktop app shell: Bamboo `Navigation` on the left (pages, and the account menu with
 * language, organisation and sign-out at the bottom), the page on the right. Every page of the
 * prototype belongs to a building (`/buildings/<id>/…`): the navigation lists that building's
 * pages, and the building switcher at the top changes the building. Add a page by adding an
 * item to `sections`.
 */
export function AppShell({ buildings, children }: { buildings: BuildingOption[]; children: ReactNode }) {
  const t = useTranslations();
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const accountState = useAccount();
  const [, startTransition] = useTransition();
  const [collapsed, setCollapsed] = useCollapsed();

  // Runs a server function that changes a cookie, then re-renders the page with it.
  const run = (action: () => Promise<unknown>) =>
    startTransition(async () => {
      await action();
      router.refresh();
    });

  // The building in the URL; on a page outside a building, the pages of the first one.
  const [, pathBuildingId, page] = /^\/buildings\/([^/]+)(?:\/([^/]+))?/.exec(pathname) ?? [];
  const building = buildings.find((candidate) => candidate.id === pathBuildingId);
  const base = `/buildings/${pathBuildingId ?? buildings[0]?.id ?? ''}`;

  const sections: NavigationSection[] =
    pathBuildingId || buildings.length > 0
      ? [
          {
            items: [
              { id: 'dashboard', label: t('nav.dashboard'), href: base, icon: IconBuilding },
              { id: 'documents', label: t('nav.documents'), href: `${base}/documents`, icon: CONCEPT_ICONS.documents },
              { id: 'runs', label: t('nav.runs'), href: `${base}/runs`, icon: CONCEPT_ICONS.runs },
              { id: 'drafts', label: t('nav.drafts'), href: `${base}/drafts`, icon: CONCEPT_ICONS.drafts },
            ],
          },
        ]
      : [];
  // Pages of the organisation, not of a building.
  sections.push({
    items: [
      { id: 'catalog', label: t('nav.catalog'), href: '/catalog', icon: CONCEPT_ICONS.reference },
      { id: 'catalog-drafts', label: t('nav.catalogDrafts'), href: '/catalog-drafts', icon: IconPencil },
      { id: 'takeback', label: t('nav.takeback'), href: '/takeback', icon: CONCEPT_ICONS.takeback },
      { id: 'wanted', label: t('nav.wanted'), href: '/wanted', icon: CONCEPT_ICONS.wanted },
    ],
  });
  const organisationPage = ['catalog-drafts', 'catalog', 'takeback', 'wanted'].find((id) => pathname.startsWith(`/${id}`));
  const currentId = organisationPage ?? (pathBuildingId ? sections[0]?.items.find((item) => item.id === (page ?? 'dashboard'))?.id : undefined);

  const menu: MenuGroup[] = [
    {
      items: [
        {
          id: 'language',
          label: t('header.language'),
          meta: t(`header.languages.${locale}`),
          children: [
            {
              items: LOCALES.map((option) => ({
                id: `language-${option}`,
                label: t(`header.languages.${option}`),
                selected: option === locale,
                onSelect: () => run(() => setLocaleAction(option)),
              })),
            },
          ],
        },
      ],
    },
  ];

  let account = { name: t('shell.apiKeyAccount'), email: t('shell.apiKeyMode') };
  if (accountState.mode === 'auth0') {
    const signedIn = accountState.account;
    if (signedIn) {
      account = { name: signedIn.user.name, email: signedIn.user.email };
      if (signedIn.organisations.length > 0) {
        const active = signedIn.organisations.find((o) => o.id === signedIn.activeOrganisationId);
        menu[0].items.push({
          id: 'organisation',
          label: t('header.organisation'),
          meta: active?.name,
          children: [
            {
              items: signedIn.organisations.map((organisation) => ({
                id: `organisation-${organisation.id}`,
                label: organisation.name,
                selected: organisation.id === signedIn.activeOrganisationId,
                onSelect: () => run(() => selectOrganisationAction(organisation.id)),
              })),
            },
          ],
        });
      }
    }
    menu.push({
      items: [
        {
          id: 'sign-out',
          label: t('header.signOut'),
          icon: IconLogout2,
          danger: true,
          // A full page load: /auth/logout is an Auth0 route handled by the middleware, not a page.
          onSelect: () => window.location.assign('/auth/logout'),
        },
      ],
    });
  }

  return (
    <div className="flex min-h-0 flex-1">
      <Navigation
        label={t('shell.navigation')}
        logo={
          buildings.length > 0 ? (
            // TODO: Dropdown missing from the design system; a Button that opens a Menu stands in for it.
            // The Navigation hides this slot in the rail: expand the navigation to switch the building.
            <Menu
              label={t('shell.switchBuilding')}
              backLabel={t('common.back')}
              searchLabel={t('common.search')}
              className="min-w-0"
              groups={[
                {
                  items: buildings.map((option) => ({
                    id: option.id,
                    label: option.name,
                    selected: option.id === building?.id,
                    onSelect: () => router.push(`/buildings/${option.id}/documents`),
                  })),
                },
              ]}
              trigger={
                <Button variant="tertiary" iconRight={IconChevronDown} className="max-w-full min-w-0">
                  <span className="truncate">{building?.name ?? t('shell.chooseBuilding')}</span>
                </Button>
              }
            />
          ) : (
            // TODO: Logo missing from the design system; the product name stands in for it.
            <span className="typo-heading-section text-fg-default">{t('app.title')}</span>
          )
        }
        sections={sections}
        currentId={currentId}
        account={{
          ...account,
          avatarSrc: accountState.mode === 'auth0' ? accountState.account?.user.pictureUrl : undefined,
          menu,
        }}
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        collapseLabel={t('shell.collapse')}
        expandLabel={t('shell.expand')}
      />
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

const COLLAPSED_KEY = 'bamboo-navigation-collapsed';

/**
 * Navigation width, controlled here because Bamboo's own state reads localStorage and the
 * viewport during render, which differs between server and browser (hydration mismatch;
 * reported upstream in docs/bamboo-upstream.md). Server and first client render agree on
 * "expanded"; the remembered choice, else the layout rule (rail below 80rem), applies after mount.
 */
function useCollapsed() {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(COLLAPSED_KEY);
    } catch {
      // Storage may be blocked; fall back to the layout
    }
    // Syncing from browser-only state after hydration.
    setCollapsed(stored !== null ? stored === 'true' : !window.matchMedia('(min-width: 80rem)').matches);
  }, []);
  const change = (next: boolean) => {
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, String(next));
    } catch {
      // Storage may be blocked; the choice then lasts for the session only
    }
  };
  return [collapsed, change] as const;
}
