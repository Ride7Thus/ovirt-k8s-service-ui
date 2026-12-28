import { Button, Masthead, MastheadBrand, MastheadContent, MastheadMain, Nav, NavGroup, NavItem, Page, PageSidebar, PageSidebarBody, Toolbar, ToolbarContent, ToolbarItem } from '@patternfly/react-core';
import { CubesIcon, InfoCircleIcon, LayerGroupIcon, TachometerAltIcon } from '@patternfly/react-icons';
import type { ComponentType, ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from './auth';
import { useT } from '../i18n';
import type { MessageKey } from '../i18n/en';

interface Item {
  to: string;
  label: MessageKey;
  icon: ComponentType;
}

const GROUPS: { title: MessageKey; items: Item[] }[] = [
  { title: 'nav.groupOverview', items: [{ to: '/dashboard', label: 'nav.dashboard', icon: TachometerAltIcon }] },
  {
    title: 'nav.groupKubernetes',
    items: [
      { to: '/clusters', label: 'nav.clusters', icon: CubesIcon },
      { to: '/versions', label: 'nav.versions', icon: LayerGroupIcon },
    ],
  },
  { title: 'nav.groupService', items: [{ to: '/service', label: 'nav.service', icon: InfoCircleIcon }] },
];

export function Layout({ children }: { children: ReactNode }) {
  const { t } = useT();
  const { embedded, logout } = useAuth();

  const nav = (
    <Nav aria-label="Kubernetes" data-testid="k8s-nav">
      {GROUPS.map((g) => (
        <NavGroup key={g.title} title={t(g.title)}>
          {g.items.map((i) => (
            <NavItem key={i.to}>
              <NavLink to={i.to} className={({ isActive }) => `pf-v5-c-nav__link${isActive ? ' active pf-m-current' : ''}`}>
                <i.icon />
                {t(i.label)}
              </NavLink>
            </NavItem>
          ))}
        </NavGroup>
      ))}
    </Nav>
  );

  const masthead = embedded ? undefined : (
    <Masthead className="ovirt-masthead" display={{ default: 'inline' }}>
      <MastheadMain>
        <MastheadBrand component="div">
          <span className="ovirt-brand">
            <img src="./favicon.svg" width={22} height={22} alt="" />
            <span>
              <b>oVirt</b> {t('app.title')}
            </span>
          </span>
        </MastheadBrand>
      </MastheadMain>
      <MastheadContent>
        <Toolbar isFullHeight isStatic>
          <ToolbarContent>
            <ToolbarItem align={{ default: 'alignRight' }}>
              <Button variant="plain" style={{ color: '#d1d1d1' }} onClick={logout} data-testid="logout">
                {t('auth.logout')}
              </Button>
            </ToolbarItem>
          </ToolbarContent>
        </Toolbar>
      </MastheadContent>
    </Masthead>
  );

  return (
    <Page
      header={masthead}
      sidebar={
        <PageSidebar className="k8s-sidebar" isSidebarOpen>
          <PageSidebarBody>{nav}</PageSidebarBody>
        </PageSidebar>
      }
    >
      {children}
    </Page>
  );
}
