import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpContext, HttpErrorResponse } from '@angular/common/http';
import {
  catchError,
  EMPTY,
  exhaustMap,
  expand,
  fromEvent,
  Observable,
  of,
  startWith,
  switchMap,
  throwError,
  timeout,
  TimeoutError,
  timer,
} from 'rxjs';
import {
  DetectionResponse,
  DetectionsService,
  DeviceLiveState,
  LiveFeedResponse,
} from '../../../../api/generated/operations';
import { QUIET_TRANSIENT_ERRORS } from '../../../../core/error.interceptor';
import { isHandledGlobally, isTransient } from '../../../../core/http/error-messages';
import { DetectionDetails } from '../../../../shared/detections/detection-details/detection-details';
import { DetectionTable } from '../../../../shared/detections/detection-table/detection-table';
import { LiveFeedMap } from '../../components/live-feed-map/live-feed-map';

// A constant until poll intervals are part of the runtime config (public/config.json).
const POLL_INTERVAL_MS = 5_000;
// Shorter than the poll interval, so a request that hangs is given up before the next poll is due.
const REQUEST_TIMEOUT_MS = 4_000;
/** Length of the device route the server returns, in minutes. */
const WINDOW_MINUTES = 20;
/** The list keeps the newest detections only, so a page left open does not grow without end. */
const KEPT_DETECTIONS = 200;
// The page tells about network errors and 5xx itself, with a note at the data, instead of the
// interceptor repeating its message on every poll.
const QUIET = { context: new HttpContext().set(QUIET_TRANSIENT_ERRORS, true) };

/**
 * View 3: what the device sees right now. Polls the live feed every few seconds from a cursor,
 * so each poll returns only the detections the platform stored since the previous one.
 */

@Component({
  selector: 'app-live-feed-page',
  imports: [DatePipe, DecimalPipe, DetectionDetails, DetectionTable, LiveFeedMap],
  templateUrl: './live-feed-page.html',
  styleUrl: './live-feed-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LiveFeedPage {
  private readonly detectionsService = inject(DetectionsService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly detections = signal<DetectionResponse[]>([]);
  protected readonly device = signal<DeviceLiveState | null>(null);
  protected readonly updatedAt = signal<Date | null>(null);
  /** The latest poll failed for a while (network, timeout, 5xx): the data shown is from updatedAt. */
  protected readonly stale = signal(false);
  protected readonly loading = signal(true);
  /** null: no error; '': an error the interceptor already shows; text: this page's message. */
  protected readonly error = signal<string | null>(null);
  // Never equal, so picking the same plate again still moves the map back to it.
  protected readonly selected = signal<DetectionResponse | null>(null, { equal: () => false });
  /** The detection whose details window is open. */
  protected readonly opened = signal<DetectionResponse | null>(null);
  protected readonly windowMinutes = WINDOW_MINUTES;

  /** Where the next poll continues; opaque, issued by the server. Undefined starts from now. */
  private cursor: string | undefined;

  constructor() {
    this.load();
  }

  /** Starts polling, also again after an error that ended the previous stream. */
  protected load(): void {
    this.error.set(null);
    this.stale.set(false);
    // Each visibility change restarts the timer: none while the tab is hidden, at once when shown.
    // Hiding the tab drops the poll in flight too, as exhaustMap runs inside switchMap.
    // exhaustMap drops ticks while a poll is running, so two polls never race for the cursor.
    // A network error, a timeout or a 5xx keeps the data and the cursor, and the next poll goes on
    // from there; 400, 401, 403 and other errors end the polling until Try again.
    fromEvent(document, 'visibilitychange')
      .pipe(
        startWith(null),
        switchMap(() =>
          document.hidden
            ? EMPTY
            : timer(0, POLL_INTERVAL_MS).pipe(
                exhaustMap(() =>
                  this.poll().pipe(
                    catchError((error: unknown) =>
                      isTransientFailure(error) ? of(null) : throwError(() => error),
                    ),
                  ),
                ),
              ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (page) => (page ? this.show(page) : this.markStale()),
        error: (error: HttpErrorResponse) => {
          if (error.status === 400) {
            // The server no longer accepts the cursor: start again from now. The list is cleared,
            // or the restart would show the detections it already holds a second time.
            this.cursor = undefined;
            this.detections.set([]);
            this.error.set('The live feed lost its place.');
          } else if (isHandledGlobally(error)) {
            // 401 or 403: the interceptor already shows the message.
            this.error.set('');
          } else {
            this.error.set('The live feed could not be loaded.');
          }
          this.loading.set(false);
        },
      });
  }

  /** One poll: a page from the cursor, and the next pages at once while the server has more. */
  private poll(): Observable<LiveFeedResponse> {
    return this.fetch(this.cursor).pipe(
      expand((page) => (page.hasMore ? this.fetch(page.nextCursor) : EMPTY)),
    );
  }

  private fetch(cursor: string | undefined): Observable<LiveFeedResponse> {
    return this.detectionsService
      .getLiveFeed(cursor, WINDOW_MINUTES, 'body', false, QUIET)
      .pipe(timeout(REQUEST_TIMEOUT_MS));
  }

  private show(page: LiveFeedResponse): void {
    this.cursor = page.nextCursor;
    // The server sends the oldest first; the list shows the newest on top.
    const newest = [...page.detections].reverse();
    this.detections.update((shown) => [...newest, ...shown].slice(0, KEPT_DETECTIONS));
    this.device.set(page.devices[0] ?? null);
    this.updatedAt.set(new Date());
    this.stale.set(false);
    this.loading.set(false);
  }

  private markStale(): void {
    this.stale.set(true);
    this.loading.set(false);
  }
}

/** A failure that may pass by itself: the next poll tries again. */
function isTransientFailure(error: unknown): boolean {
  return (
    error instanceof TimeoutError || (error instanceof HttpErrorResponse && isTransient(error))
  );
}
