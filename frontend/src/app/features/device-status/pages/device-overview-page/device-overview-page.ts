import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpContext, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import {
  Activity,
  Cpu,
  Gauge,
  HardDrive,
  History,
  Inbox,
  LucideAngularModule,
  MemoryStick,
  Radar,
  Satellite,
  Thermometer,
  Timer,
} from 'lucide-angular';
import {
  DeviceResponse,
  DeviceService,
  DeviceMetric,
  GpsStateFixEnum,
  MetricsService,
} from '../../../../api/generated/device-management';
import { isHandledGlobally, isTransient } from '../../../../core/http/error-messages';
import { QUIET_TRANSIENT_ERRORS } from '../../../../core/error.interceptor';
import { NotificationService } from '../../../../core/notification.service';
import {
  catchError,
  EMPTY,
  exhaustMap,
  forkJoin,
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

// The status shows the latest measurement only, the history about 100 minutes of them at the
// default 60 s metrics interval.
const STATUS_METRICS_LIMIT = 1;
const HISTORY_METRICS_LIMIT = 100;

// A constant until the runtime config (public/config.json) exists.
const POLL_INTERVAL_MS = 10_000;
// Shorter than the poll interval, so a request that hangs is given up before the next poll is due.
const REQUEST_TIMEOUT_MS = 8_000;

// The page tells about network errors and 5xx itself, with a note at the data, instead of the
// interceptor repeating its message on every poll.
const QUIET = { context: new HttpContext().set(QUIET_TRANSIENT_ERRORS, true) };

/** The GPS state in words, instead of the value of the API. */
const GPS_FIX_LABELS: Record<GpsStateFixEnum, string> = {
  [GpsStateFixEnum.None]: 'No fix',
  [GpsStateFixEnum.Fix2D]: '2D fix',
  [GpsStateFixEnum.Fix3D]: '3D fix',
};

/**
 * View 5 (device status and diagnostics): whether the device of the account is online
 * (GET /api/v1/device) and its latest measurements (GET /api/v1/device/metrics), refreshed while
 * the page is open. The route says which tab is shown (data.tab): the status or the history.
 */
@Component({
  selector: 'app-device-overview-page',
  imports: [DatePipe, DecimalPipe, RouterLink, RouterLinkActive, LucideAngularModule],
  templateUrl: './device-overview-page.html',
  styleUrl: './device-overview-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeviceOverviewPage {
  private readonly deviceService = inject(DeviceService);
  private readonly metricsService = inject(MetricsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  /** Line icons on the readouts. */
  protected readonly icons = {
    Activity,
    Cpu,
    Gauge,
    HardDrive,
    History,
    Inbox,
    MemoryStick,
    Radar,
    Satellite,
    Thermometer,
    Timer,
  };
  protected readonly gpsFixLabels = GPS_FIX_LABELS;

  protected readonly tab: 'status' | 'history' =
    inject(ActivatedRoute).snapshot.data['tab'] ?? 'status';
  protected readonly device = signal<DeviceResponse | null>(null);
  // Oldest first, as the API returns them.
  protected readonly metrics = signal<DeviceMetric[]>([]);
  protected readonly latest = computed(() => this.metrics().at(-1) ?? null);
  protected readonly history = computed(() => [...this.metrics()].reverse());
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  // When the last successful answer came, and whether the latest attempt failed, so the data shown is
  // older. Kept apart for the device and the metrics: either request can fail alone.
  protected readonly deviceUpdatedAt = signal<Date | null>(null);
  protected readonly deviceStale = signal(false);
  protected readonly metricsUpdatedAt = signal<Date | null>(null);
  protected readonly metricsStale = signal(false);

  constructor() {
    this.load();
  }

  protected load(): void {
    this.notifications.clear();
    this.loading.set(true);
    this.error.set(null);

    // Polls only while the browser tab is visible, and at once when it is shown again. Hiding the tab
    // drops the timer together with the requests in flight, as exhaustMap runs inside switchMap.
    // exhaustMap skips a tick while the previous requests still wait, so polls never overlap.
    // The online state changes with time alone, so the device is polled together with the metrics.
    // A network error, a timeout or a 5xx keeps the last data and the polling goes on (request());
    // 401, 403 and DEVICE_NOT_FOUND end it, and Try again calls load() to start it again.
    fromEvent(document, 'visibilitychange')
      .pipe(
        startWith(null),
        switchMap(() =>
          document.hidden
            ? EMPTY
            : timer(0, POLL_INTERVAL_MS).pipe(
                exhaustMap(() =>
                  forkJoin({
                    device: this.request(this.deviceService.getDevice('body', false, QUIET)),
                    metricsResponse: this.request(
                      this.metricsService.listDeviceMetrics(
                        this.tab === 'status' ? STATUS_METRICS_LIMIT : HISTORY_METRICS_LIMIT,
                        undefined,
                        'body',
                        false,
                        QUIET,
                      ),
                    ),
                  }),
                ),
              ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ device, metricsResponse }) => {
          // null: this request failed, its last data stays and is marked as out of date.
          const now = new Date();
          if (device) {
            this.device.set(device);
            this.deviceUpdatedAt.set(now);
          }
          this.deviceStale.set(device === null);
          if (metricsResponse) {
            this.metrics.set(metricsResponse.metrics);
            this.metricsUpdatedAt.set(now);
          }
          this.metricsStale.set(metricsResponse === null);
          this.loading.set(false);
        },
        error: (error: HttpErrorResponse) => {
          if (error.error?.code === 'DEVICE_NOT_FOUND') {
            // Another device may be paired later: its page must not start with the data of this one.
            this.device.set(null);
            this.metrics.set([]);
            this.deviceUpdatedAt.set(null);
            this.metricsUpdatedAt.set(null);
            this.error.set(
              'This account has no device yet. An administrator pairs a device with the account.',
            );
          } else if (isHandledGlobally(error)) {
            // 401 or 403: the interceptor already shows the message.
            // The page keeps only the retry button.
            this.error.set('');
          } else {
            this.error.set('The device could not be loaded.');
          }
          this.loading.set(false);
        },
      });
  }

  /**
   * One request of a poll. A network error, a timeout or a 5xx becomes null: this attempt failed and
   * the next poll tries again. Any other error passes on and ends the polling.
   */
  private request<T>(source: Observable<T>): Observable<T | null> {
    return source.pipe(
      timeout(REQUEST_TIMEOUT_MS),
      catchError((error: unknown) =>
        error instanceof TimeoutError || (error instanceof HttpErrorResponse && isTransient(error))
          ? of(null)
          : throwError(() => error),
      ),
    );
  }
}
