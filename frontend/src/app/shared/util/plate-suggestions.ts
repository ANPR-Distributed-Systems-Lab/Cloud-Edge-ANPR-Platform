import { HttpContext } from '@angular/common/http';
import { inject, Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  map,
  Observable,
  of,
  switchMap,
} from 'rxjs';
import { DetectionsService } from '../../api/generated/operations';
import { QUIET_TRANSIENT_ERRORS } from '../../core/error.interceptor';
import { isPlate, normalizePlate } from './plate';

const SUGGESTION_DELAY_MS = 250;
const MAX_SUGGESTIONS = 10;

// The suggestions only help with typing; the search works without them, so it stays quiet.
const QUIET = { context: new HttpContext().set(QUIET_TRANSIENT_ERRORS, true) };

/**
 * Plates that start with what is typed, the most recently detected first. Takes the texts of the
 * field as they change; call it where inject() works, e.g. in a field of a component.
 */
export function plateSuggestions(texts: Observable<string>): Signal<string[]> {
  const detectionsService = inject(DetectionsService);

  function suggest(prefix: string): Observable<string[]> {
    return detectionsService.suggestPlates(prefix, MAX_SUGGESTIONS, 'body', false, QUIET).pipe(
      map((found) => found.items.map((item) => item.plate)),
      // Caught here, so the next text still gets its suggestions.
      catchError(() => of([])),
    );
  }

  return toSignal(
    texts.pipe(
      map(normalizePlate),
      debounceTime(SUGGESTION_DELAY_MS),
      distinctUntilChanged(),
      // A newer text cancels the request for the older one. The API takes from 2 characters.
      switchMap((prefix) => (isPlate(prefix) ? suggest(prefix) : of([]))),
    ),
    { initialValue: [] },
  );
}
