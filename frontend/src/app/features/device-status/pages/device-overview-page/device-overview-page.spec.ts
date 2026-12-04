import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import {
  DeviceMetric,
  DeviceResponse,
  GpsStateFixEnum,
  provideApi,
} from '../../../../api/generated/device-management';
import { errorInterceptor } from '../../../../core/error.interceptor';
import { NotificationService } from '../../../../core/notification.service';
import { DeviceOverviewPage } from './device-overview-page';

const URL = '/api/v1/device';
const METRICS_URL = '/api/v1/device/metrics?limit=100';

const DEVICE: DeviceResponse = {
  deviceId: 'b352e6fb-0000-4000-8000-000000000001',
  username: 'rpi-01',
  createdAt: '2026-11-24T15:16:03Z',
  lastMetricsAt: '2026-11-24T16:40:00Z',
  online: true,
};

const METRIC: DeviceMetric = {
  recordedAt: '2026-11-29T14:01:00Z',
  cpuTemperatureC: 63.04,
  cpuUsagePercent: 53.7,
  ramUsagePercent: 38.1,
  processingFps: 9.5,
  queues: { detectionsPending: 9, locationsPending: 60, imagesPending: 7 },
  diskFreeMb: 21391,
  uptimeSeconds: 86460,
  gps: { fix: GpsStateFixEnum.Fix2D, satellites: 4 },
};

function problem(status: number, code: string) {
  return { type: 'about:blank', title: 'x', status, code, requestId: 'req-1' };
}

describe('DeviceOverviewPage', () => {
  let fixture: ComponentFixture<DeviceOverviewPage>;
  let http: HttpTestingController;
  let notifications: NotificationService;

  beforeEach(async () => {
    // Before the component exists: its polling timer starts in the constructor.
    vi.useFakeTimers();
    await setUp('status');
  });

  /** Creates the page on the given tab, as the route would (data.tab). */
  async function setUp(tab: 'status' | 'history'): Promise<void> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [DeviceOverviewPage],
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        provideApi(''),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { data: { tab } } } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    notifications = TestBed.inject(NotificationService);
    fixture = TestBed.createComponent(DeviceOverviewPage);
    await render();
  }

  afterEach(() => {
    // Drops the override of setHidden(), so a failed test does not leave the next one hidden.
    Reflect.deleteProperty(document, 'hidden');
    vi.useRealTimers();
    http.verify();
  });

  async function render(): Promise<void> {
    // Runs what is due now, such as the first poll, which the timer sends at 0 ms.
    await vi.advanceTimersByTimeAsync(0);
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function text(): string {
    return fixture.nativeElement.textContent;
  }

  function flushMetrics(metrics: DeviceMetric[]): void {
    http.expectOne(METRICS_URL).flush({ deviceId: DEVICE.deviceId, metrics });
  }

  it('shows the name, the state and the dates of the device', async () => {
    http.expectOne({ method: 'GET', url: URL }).flush(DEVICE);
    flushMetrics([METRIC]);
    await render();

    expect(text()).toContain('rpi-01');
    expect(text()).toContain('Online');
    expect(text()).toContain('2026'); // both dates are rendered
    expect(text()).not.toContain('never');
  });

  it('says "never" for a device that has not reported yet', async () => {
    http.expectOne(URL).flush({ ...DEVICE, online: false, lastMetricsAt: null });
    flushMetrics([]);
    await render();

    expect(text()).toContain('Offline');
    expect(text()).toContain('never');
  });

  it('tells that the account has no device, without a notice', async () => {
    const metricsRequest = http.expectOne(METRICS_URL);
    http
      .expectOne(URL)
      .flush(problem(404, 'DEVICE_NOT_FOUND'), { status: 404, statusText: 'Not Found' });
    await render();

    // forkJoin drops the other request once one of them fails.
    expect(metricsRequest.cancelled).toBe(true);
    expect(text()).toContain('This account has no device yet');
    expect(notifications.notice()).toBeNull();
  });

  it('shows a server error once, with its request id', async () => {
    const error = vi.spyOn(notifications, 'error');
    const metricsRequest = http.expectOne(METRICS_URL);
    http.expectOne(URL).flush(problem(500, 'INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await render();

    expect(metricsRequest.cancelled).toBe(true);
    expect(error).toHaveBeenCalledTimes(1);
    expect(notifications.notice()?.text).toContain('req-1');
    expect(text()).not.toContain('could not be loaded');
    expect(text()).toContain('Try again');
  });

  // The older measurement (50 °C) comes first, as the API orders them.
  it('shows the latest measurement, rounded', async () => {
    http.expectOne(URL).flush(DEVICE);
    flushMetrics([{ ...METRIC, recordedAt: '2026-11-29T14:00:30Z', cpuTemperatureC: 50 }, METRIC]);
    await render();

    const current = text();
    expect(current).toContain('63 °C');
    expect(current).toContain('54 %');
    expect(current).toContain('9 detections');
    expect(current).toContain('60 locations');
    expect(current).toContain('7 photos');
    expect(current).toContain('FIX_2D, 4 satellites');
  });

  it('lists the measurements newest first on the history tab', async () => {
    await setUp('history');
    http.expectOne(URL).flush(DEVICE);
    flushMetrics([{ ...METRIC, recordedAt: '2026-11-29T14:00:30Z', cpuTemperatureC: 50 }, METRIC]);
    await render();

    const rows = fixture.nativeElement.querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('td').textContent).toBe('63');
    expect(rows[1].querySelector('td').textContent).toBe('50');
  });

  it('says on the history tab that the device has not reported, without a table', async () => {
    await setUp('history');
    http.expectOne(URL).flush(DEVICE);
    flushMetrics([]);
    await render();

    expect(text()).toContain('has not reported any measurements');
    expect(fixture.nativeElement.querySelector('table')).toBeNull();
  });

  it('shows the status without the history table, and the history without the status', async () => {
    http.expectOne(URL).flush(DEVICE);
    flushMetrics([METRIC]);
    await render();
    expect(text()).toContain('Current state');
    expect(fixture.nativeElement.querySelector('table')).toBeNull();

    await setUp('history');
    http.expectOne(URL).flush(DEVICE);
    flushMetrics([METRIC]);
    await render();
    expect(text()).not.toContain('Current state');
    expect(fixture.nativeElement.querySelector('table')).not.toBeNull();
  });

  it('polls again after 10 seconds and shows the new data', async () => {
    http.expectOne(URL).flush(DEVICE);
    flushMetrics([METRIC]);
    await render();

    await vi.advanceTimersByTimeAsync(10_000);
    http.expectOne(URL).flush({ ...DEVICE, online: false });
    flushMetrics([{ ...METRIC, cpuTemperatureC: 71 }]);
    await render();

    expect(text()).toContain('Offline');
    expect(text()).toContain('71 °C');
  });

  it('does not send a new poll while the previous one is still waiting', async () => {
    // Three ticks pass without an answer to the first poll.
    await vi.advanceTimersByTimeAsync(30_000);

    expect(http.match(URL).length).toBe(1);
    expect(http.match(METRICS_URL).length).toBe(1);
  });

  it('stops polling in a hidden tab and polls at once when the tab is shown again', async () => {
    http.expectOne(URL).flush(DEVICE);
    flushMetrics([METRIC]);
    await render();

    setHidden(true);
    await vi.advanceTimersByTimeAsync(30_000);
    http.expectNone(URL);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(URL).flush(DEVICE);
    flushMetrics([METRIC]);
  });

  it('stops polling after an error and starts again with Try again', async () => {
    http.expectOne(METRICS_URL);
    http.expectOne(URL).flush(problem(500, 'INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await render();

    await vi.advanceTimersByTimeAsync(30_000);
    http.expectNone(URL);

    fixture.nativeElement.querySelector('button').click();
    await render();
    http.expectOne(URL).flush(DEVICE);
    flushMetrics([METRIC]);
    await render();

    expect(text()).toContain('rpi-01');
  });

  /** What the browser does when the tab is hidden or shown: changes document.hidden and tells. */
  function setHidden(hidden: boolean): void {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }
});
