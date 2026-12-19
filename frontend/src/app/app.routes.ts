import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth.guard';

/** View 5; data.tab says whether it shows the current status or the history of the measurements. */
const overviewPage = () =>
  import('./features/device-status/pages/device-overview-page/device-overview-page').then(
    (m) => m.DeviceOverviewPage,
  );

const liveFeedPage = () =>
  import('./features/live-feed/pages/live-feed-page/live-feed-page').then((m) => m.LiveFeedPage);

const searchPage = () =>
  import('./features/search/pages/search-page/search-page').then((m) => m.SearchPage);

const radialPage = () =>
  import('./features/radial/pages/radial-page/radial-page').then((m) => m.RadialPage);

const frequentPage = () =>
  import('./features/frequent/pages/frequent-page/frequent-page').then((m) => m.FrequentPage);

const alertsPage = () =>
  import('./features/alerts/pages/alerts-page/alerts-page').then((m) => m.AlertsPage);

/**
 * One page for every section of the configuration; data.section says which part of the form it
 * shows.
 */
const configPage = () =>
  import('./features/devices/pages/device-config-page/device-config-page').then(
    (m) => m.DeviceConfigPage,
  );
const loginPage = () =>
  import('./features/auth/pages/login-page/login-page').then((m) => m.LoginPage);

export const routes: Routes = [
  { path: 'login', loadComponent: loginPage, canActivate: [guestGuard] },
  {
    path: '',
    canActivateChild: [authGuard],
    children: [
      { path: '', redirectTo: 'device', pathMatch: 'full' },
      { path: 'device', loadComponent: overviewPage, data: { tab: 'status' } },
      { path: 'device/history', loadComponent: overviewPage, data: { tab: 'history' } },
      { path: 'config', redirectTo: 'config/models', pathMatch: 'full' },
      { path: 'config/models', loadComponent: configPage, data: { section: 'models' } },
      { path: 'config/reading', loadComponent: configPage, data: { section: 'reading' } },
      { path: 'config/intervals', loadComponent: configPage, data: { section: 'intervals' } },
      { path: 'config/sending', loadComponent: configPage, data: { section: 'sending' } },
      { path: 'config/photos', loadComponent: configPage, data: { section: 'photos' } },
      { path: 'config/camera', loadComponent: configPage, data: { section: 'camera' } },
      { path: 'search', loadComponent: searchPage },
      { path: 'live-feed', loadComponent: liveFeedPage },
      { path: 'radial', loadComponent: radialPage },
      { path: 'frequent', loadComponent: frequentPage },
      { path: 'alerts', loadComponent: alertsPage },
      { path: '**', redirectTo: 'device' },
    ],
  },
];
