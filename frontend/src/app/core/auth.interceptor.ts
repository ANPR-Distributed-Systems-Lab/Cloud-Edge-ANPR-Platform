import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, Observable, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';

/** The status Angular gives a request that never reached the server. */
const NO_CONNECTION_STATUS = 0;

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) {
    return next(req);
  }

  const auth = inject(AuthService);
  return tokenFor(auth, req.url).pipe(
    switchMap((token) => next(withToken(req, token))),
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== 401) {
        return throwError(() => error);
      }

      return tokenFor(auth, req.url, true).pipe(
        switchMap((token) => (token ? next(withToken(req, token)) : throwError(() => error))),
      );
    }),
  );
};

/**
 * Amplify throws its own error when it cannot refresh the token, such as without a connection. It
 * becomes a failed request here, so a polling page tries again instead of stopping.
 */
function tokenFor(auth: AuthService, url: string, forceRefresh = false): Observable<string | null> {
  return from(auth.accessToken(forceRefresh)).pipe(
    catchError((error: unknown) =>
      throwError(() => new HttpErrorResponse({ error, status: NO_CONNECTION_STATUS, url })),
    ),
  );
}

function withToken(req: HttpRequest<unknown>, token: string | null): HttpRequest<unknown> {
  return token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
}
