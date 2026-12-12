import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  provideRouter,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { authGuard, guestGuard } from './auth.guard';
import { AuthService } from './auth.service';

describe('auth guards', () => {
  function run(
    guard: typeof authGuard,
    auth: { enabled: boolean; signedIn: boolean },
    url = '/device/history',
  ): string | boolean {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { enabled: auth.enabled, signedIn: signal(auth.signedIn) },
        },
      ],
    });
    const result = TestBed.runInInjectionContext(() =>
      guard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
    );
    return result instanceof UrlTree
      ? TestBed.inject(Router).serializeUrl(result)
      : (result as boolean);
  }

  describe('authGuard', () => {
    it('sends a signed-out user to sign-in and remembers the page', () => {
      expect(run(authGuard, { enabled: true, signedIn: false })).toBe(
        '/login?returnUrl=%2Fdevice%2Fhistory',
      );
    });

    it('lets a signed-in user through', () => {
      expect(run(authGuard, { enabled: true, signedIn: true })).toBe(true);
    });

    it('lets everybody through without Cognito (local development)', () => {
      expect(run(authGuard, { enabled: false, signedIn: false })).toBe(true);
    });
  });

  describe('guestGuard', () => {
    it('shows the sign-in page to a signed-out user', () => {
      expect(run(guestGuard, { enabled: true, signedIn: false })).toBe(true);
    });

    it('sends a signed-in user to the device page', () => {
      expect(run(guestGuard, { enabled: true, signedIn: true })).toBe('/device');
    });

    it('has no sign-in page without Cognito (local development)', () => {
      expect(run(guestGuard, { enabled: false, signedIn: false })).toBe('/device');
    });
  });
});
