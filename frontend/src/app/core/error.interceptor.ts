import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { NotificationService } from './notification.service';
import { errorMessage, isHandledGlobally, isTransient } from './http/error-messages';

/**
 * Set on a request whose screen tells about network errors and 5xx itself, such as a polling page
 * that would otherwise get the same message on every attempt. 401 and 403 are still shown.
 */
export const QUIET_TRANSIENT_ERRORS = new HttpContextToken<boolean>(() => false);

/**
 * Shows the message of errors no screen can act on (network, 401/403, 5xx) and always rethrows.
 * Business errors (other 4xx) are left to the screen, so one error never gets two messages.
 */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const notifications = inject(NotificationService);

  return next(req).pipe(
    catchError((error: unknown) => {
      const quiet = req.context.get(QUIET_TRANSIENT_ERRORS);
      if (
        error instanceof HttpErrorResponse &&
        isHandledGlobally(error) &&
        !(quiet && isTransient(error))
      ) {
        notifications.error(errorMessage(error));
      }
      return throwError(() => error);
    }),
  );
};
