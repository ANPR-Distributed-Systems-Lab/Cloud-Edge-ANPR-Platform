import {
  ApplicationConfig,
  inject,
  isDevMode,
  LOCALE_ID,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';
import { provideApi } from './api/generated/device-management';
import { provideApi as provideOperationsApi } from './api/generated/operations';
import { AppConfigService } from './core/app-config.service';
import { AuthService } from './core/auth.service';
import { devAccountInterceptor } from './core/dev-account.interceptor';
import { errorInterceptor } from './core/error.interceptor';
import { APP_LOCALE } from './core/locale';
import { authInterceptor } from './core/auth.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: LOCALE_ID, useValue: APP_LOCALE },
    provideAppInitializer(async () => {
      const appConfig = inject(AppConfigService);
      const auth = inject(AuthService);
      await appConfig.load();
      // The guards run once this is done, so they already know whether the tab holds a session.
      await auth.configure();
    }),
    provideRouter(routes),
    provideHttpClient(
      withInterceptors([
        ...(isDevMode() ? [devAccountInterceptor] : []),
        errorInterceptor,
        authInterceptor,
      ]),
    ),
    // Same origin: the dev server proxies /api (proxy.conf.json), API Gateway serves it in AWS.
    provideApi(''),
    provideOperationsApi(''),
  ],
};
