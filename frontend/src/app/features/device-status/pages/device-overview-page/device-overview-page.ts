import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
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
  MetricsService,
} from '../../../../api/generated/device-management';
import { isHandledGlobally } from '../../../../core/http/error-messages';
import { NotificationService } from '../../../../core/notification.service';
import { EMPTY, exhaustMap, forkJoin, fromEvent, startWith, switchMap, timer } from 'rxjs';

/** Measurements shown in the history (about 50 minutes at the default 30 s metrics interval). */
const METRICS_LIMIT = 100;

// A constant until the runtime config (public/config.json) exists.
const POLL_INTERVAL_MS = 10_000;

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

  protected readonly tab: 'status' | 'history' =
    inject(ActivatedRoute).snapshot.data['tab'] ?? 'status';
  protected readonly device = signal<DeviceResponse | null>(null);
  // Oldest first, as the API returns them.
  protected readonly metrics = signal<DeviceMetric[]>([]);
  protected readonly latest = computed(() => this.metrics().at(-1) ?? null);
  protected readonly history = computed(() => [...this.metrics()].reverse());
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  constructor() {
    this.load();
  }

  protected load(): void {
    this.notifications.clear();
    this.loading.set(true);
    this.error.set(null);

    // Polls only while the browser tab is visible, and at once when it is shown again.
    // exhaustMap skips a tick while the previous requests still wait, so polls never overlap.
    // The online state changes with time alone, so the device is polled together with the metrics.
    // An error ends the polling; Try again calls load() to start it again.
    fromEvent(document, 'visibilitychange')
      .pipe(
        startWith(null),
        switchMap(() => (document.hidden ? EMPTY : timer(0, POLL_INTERVAL_MS))),
        exhaustMap(() =>
          forkJoin({
            device: this.deviceService.getDevice(),
            metricsResponse: this.metricsService.listDeviceMetrics(METRICS_LIMIT),
          }),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ device, metricsResponse }) => {
          this.device.set(device);
          this.metrics.set(metricsResponse.metrics);
          this.loading.set(false);
        },
        error: (error: HttpErrorResponse) => {
          if (error.error?.code === 'DEVICE_NOT_FOUND') {
            this.error.set(
              'This account has no device yet. An administrator pairs a device with the account.',
            );
          } else if (isHandledGlobally(error)) {
            // The error interceptor already shows the message.
            // The page keeps only the retry button.
            this.error.set('');
          } else {
            this.error.set('The device could not be loaded.');
          }
          this.loading.set(false);
        },
      });
  }
}
