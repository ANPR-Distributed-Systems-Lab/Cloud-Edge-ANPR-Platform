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
const STATUS_METRICS_URL = '/api/v1/device/metrics?limit=1';
const HISTORY_METRICS_URL = '/api/v1/device/metrics?limit=100';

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

/** A failure that may pass by itself: no connection, or an error of the server. */
type Transient = 'network' | 503;

function problem(status: number, code: string) {
  return { type: 'about:blank', title: 'x', status, code, requestId: 'req-1' };
}

describe('DeviceOverviewPage', () => {
  let fixture: ComponentFixture<DeviceOverviewPage>;
  let http: HttpTestingController;
  let notifications: NotificationService;
  let metricsUrl: string;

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
    metricsUrl = tab === 'status' ? STATUS_METRICS_URL : HISTORY_METRICS_URL;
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

  /** Lets the next poll go out, 10 seconds after the previous one. */
  async function nextPoll(): Promise<void> {
    await vi.advanceTimersByTimeAsync(10_000);
  }

  function text(): string {
    return fixture.nativeElement.textContent;
  }

  function staleNotes(): HTMLElement[] {
    return [...fixture.nativeElement.querySelectorAll('.stale')];
  }

  function flushMetrics(metrics: DeviceMetric[]): void {
    http.expectOne(metricsUrl).flush({ deviceId: DEVICE.deviceId, metrics });
  }

  async function answer(device: DeviceResponse = DEVICE, metrics = [METRIC]): Promise<void> {
    http.expectOne(URL).flush(device);
    flushMetrics(metrics);
    await render();
  }

  function fail(url: string, failure: Transient): void {
    const request = http.expectOne(url);
    if (failure === 'network') {
      request.error(new ProgressEvent('error'));
    } else {
      request.flush(problem(503, 'SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
    }
  }

  it('shows the name, the state and the dates of the device', async () => {
    await answer();

    expect(text()).toContain('rpi-01');
    expect(text()).toContain('Online');
    expect(text()).toContain('2026'); // both dates are rendered
    expect(text()).not.toContain('never');
  });

  it('says "never" for a device that has not reported yet', async () => {
    await answer({ ...DEVICE, online: false, lastMetricsAt: null }, []);

    expect(text()).toContain('Offline');
    expect(text()).toContain('never');
  });

  it('asks for the latest measurement only on the status tab, and for 100 on the history tab', async () => {
    http.expectOne(URL).flush(DEVICE);
    http.expectOne(STATUS_METRICS_URL).flush({ deviceId: DEVICE.deviceId, metrics: [] });

    await setUp('history');
    http.expectOne(URL).flush(DEVICE);
    http.expectOne(HISTORY_METRICS_URL).flush({ deviceId: DEVICE.deviceId, metrics: [] });
  });

  // The older measurement (50 °C) comes first, as the API orders them.
  it('shows the latest measurement, rounded, as the current state of an online device', async () => {
    await answer(DEVICE, [
      { ...METRIC, recordedAt: '2026-11-29T14:00:30Z', cpuTemperatureC: 50 },
      METRIC,
    ]);

    const current = text();
    expect(current).toContain('Current state');
    expect(current).toContain('63 °C');
    expect(current).toContain('54 %');
    expect(current).toContain('9 detections');
    expect(current).toContain('60 locations');
    expect(current).toContain('7 photos');
    expect(current).toContain('2D fix, 4 satellites');
  });

  it('shows the measurement of an offline device as its last known state, with its time', async () => {
    await answer({ ...DEVICE, online: false });

    expect(text()).not.toContain('Current state');
    // The hour depends on the time zone of the machine that runs the tests.
    expect(text()).toMatch(/Last known state\s+\(Nov 29, \d{1,2}:01\s[AP]M\)/);
    expect(text()).toContain('63 °C');
  });

  it('lists the measurements newest first on the history tab', async () => {
    await setUp('history');
    await answer(DEVICE, [
      { ...METRIC, recordedAt: '2026-11-29T14:00:30Z', cpuTemperatureC: 50 },
      METRIC,
    ]);

    const rows = fixture.nativeElement.querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('td').textContent).toBe('63');
    expect(rows[1].querySelector('td').textContent).toBe('50');
  });

  it.each([
    [GpsStateFixEnum.None, 'No fix (4)'],
    [GpsStateFixEnum.Fix2D, '2D fix (4)'],
    [GpsStateFixEnum.Fix3D, '3D fix (4)'],
  ])('names the GPS state %s for a person', async (fix, shown) => {
    await setUp('history');
    await answer(DEVICE, [{ ...METRIC, gps: { fix, satellites: 4 } }]);

    const cells = fixture.nativeElement.querySelectorAll('tbody td');
    expect(cells[cells.length - 1].textContent).toBe(shown);
  });

  it('says on the history tab that the device has not reported, without a table', async () => {
    await setUp('history');
    await answer(DEVICE, []);

    expect(text()).toContain('has not reported any measurements');
    expect(fixture.nativeElement.querySelector('table')).toBeNull();
  });

  it('shows the status without the history table, and the history without the status', async () => {
    await answer();
    expect(text()).toContain('Current state');
    expect(fixture.nativeElement.querySelector('table')).toBeNull();

    await setUp('history');
    await answer();
    expect(text()).not.toContain('Current state');
    expect(fixture.nativeElement.querySelector('table')).not.toBeNull();
  });

  it('polls again after 10 seconds and shows the new data', async () => {
    await answer();

    await nextPoll();
    await answer({ ...DEVICE, online: false }, [{ ...METRIC, cpuTemperatureC: 71 }]);

    expect(text()).toContain('Offline');
    expect(text()).toContain('71 °C');
  });

  it.each<Transient>(['network', 503])(
    'keeps the data with a note after a %s error, polls on and drops the note once it recovers',
    async (failure) => {
      await answer();
      const error = vi.spyOn(notifications, 'error');

      await nextPoll();
      fail(URL, failure);
      fail(metricsUrl, failure);
      await render();

      expect(text()).toContain('rpi-01');
      expect(text()).toContain('63 °C');
      expect(staleNotes().length).toBe(2); // one at the device, one at the measurements
      expect(staleNotes()[0].textContent).toContain('Connection lost. Data from');
      expect(text()).not.toContain('Try again');

      // A second failed poll: the notice of the interceptor stays away.
      await nextPoll();
      fail(URL, failure);
      fail(metricsUrl, failure);
      await render();
      expect(error).not.toHaveBeenCalled();
      expect(notifications.notice()).toBeNull();

      await nextPoll();
      await answer();
      expect(staleNotes().length).toBe(0);
    },
  );

  it('tells that the server cannot be reached when nothing has loaded yet, and polls on', async () => {
    fail(URL, 'network');
    fail(metricsUrl, 'network');
    await render();

    expect(text()).not.toContain('Loading');
    expect(text()).toContain('Cannot reach the server. Trying again every 10 seconds.');
    expect(text()).not.toContain('Try again');

    await nextPoll();
    await answer();
    expect(text()).toContain('rpi-01');
    expect(text()).not.toContain('Cannot reach the server');
  });

  it('gives up on a request that hangs for 8 seconds and sends the next one on time', async () => {
    const device = http.expectOne(URL);
    const metrics = http.expectOne(metricsUrl);

    await vi.advanceTimersByTimeAsync(8_000);
    // The answer comes from a timer, so Angular renders it in the next animation frame.
    await vi.advanceTimersByTimeAsync(16);
    await render();
    expect(device.cancelled).toBe(true);
    expect(metrics.cancelled).toBe(true);
    expect(text()).toContain('Cannot reach the server');

    await vi.advanceTimersByTimeAsync(2_000 - 16);
    await answer();
    expect(text()).toContain('rpi-01');
  });

  it('keeps refreshing the device when only the measurements fail', async () => {
    await answer();

    await nextPoll();
    http.expectOne(URL).flush({ ...DEVICE, online: false });
    fail(metricsUrl, 503);
    await render();

    expect(text()).toContain('Offline');
    expect(text()).toContain('63 °C');
    expect(staleNotes().length).toBe(1);
    // The note stands under the heading of the measurements, not at the device.
    expect(text().indexOf('Connection lost')).toBeGreaterThan(text().indexOf('Last known state'));
  });

  it('keeps refreshing the measurements when only the device fails', async () => {
    await answer();

    await nextPoll();
    fail(URL, 503);
    flushMetrics([{ ...METRIC, cpuTemperatureC: 71 }]);
    await render();

    expect(text()).toContain('Online');
    expect(text()).toContain('71 °C');
    expect(staleNotes().length).toBe(1);
    // The note stands at the state of the device, above the measurements.
    expect(text().indexOf('Connection lost')).toBeLessThan(text().indexOf('Current state'));
  });

  it('stops polling in a hidden tab and polls at once when the tab is shown again', async () => {
    await answer();

    setHidden(true);
    await vi.advanceTimersByTimeAsync(30_000);
    http.expectNone(URL);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    await answer();
  });

  it('cancels the requests in flight when the tab is hidden', async () => {
    const device = http.expectOne(URL);
    const metrics = http.expectOne(metricsUrl);

    setHidden(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(device.cancelled).toBe(true);
    expect(metrics.cancelled).toBe(true);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    await answer();
    expect(text()).toContain('rpi-01');
  });

  it.each([
    [URL, 401, 'UNAUTHORIZED', true],
    [URL, 403, 'FORBIDDEN', true],
    [URL, 404, 'DEVICE_NOT_FOUND', false],
    [STATUS_METRICS_URL, 401, 'UNAUTHORIZED', true],
    [STATUS_METRICS_URL, 403, 'FORBIDDEN', true],
    [STATUS_METRICS_URL, 404, 'DEVICE_NOT_FOUND', false],
  ])(
    'stops polling after %s answers %i and starts again with Try again',
    async (failing, status, code, notice) => {
      const other = http.expectOne(failing === URL ? STATUS_METRICS_URL : URL);
      http.expectOne(failing).flush(problem(status, code), { status, statusText: 'x' });
      await render();

      // forkJoin drops the other request once one of them fails.
      expect(other.cancelled).toBe(true);
      // 401 and 403 are told by the interceptor, DEVICE_NOT_FOUND by the page.
      expect(notifications.notice() !== null).toBe(notice);
      expect(text()).toContain('Try again');

      await vi.advanceTimersByTimeAsync(30_000);
      http.expectNone(URL);

      fixture.nativeElement.querySelector('button').click();
      await render();
      await answer();
      expect(text()).toContain('rpi-01');
    },
  );

  it('tells that the account has no device, without a notice', async () => {
    http.expectOne(metricsUrl);
    http
      .expectOne(URL)
      .flush(problem(404, 'DEVICE_NOT_FOUND'), { status: 404, statusText: 'Not Found' });
    await render();

    expect(text()).toContain('This account has no device yet');
    expect(notifications.notice()).toBeNull();
  });

  it('forgets the old device when the account loses it while the page polls', async () => {
    await answer();

    await nextPoll();
    http.expectOne(metricsUrl);
    http
      .expectOne(URL)
      .flush(problem(404, 'DEVICE_NOT_FOUND'), { status: 404, statusText: 'Not Found' });
    await render();
    expect(text()).toContain('This account has no device yet');
    expect(text()).not.toContain('rpi-01');

    // Try again while the server cannot be reached: the old device must not come back.
    fixture.nativeElement.querySelector('button').click();
    await render();
    fail(URL, 503);
    fail(metricsUrl, 503);
    await render();
    expect(text()).not.toContain('rpi-01');
    expect(text()).not.toContain('63 °C');
    expect(text()).toContain('Cannot reach the server');
  });

  /** What the browser does when the tab is hidden or shown: changes document.hidden and tells. */
  function setHidden(hidden: boolean): void {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }
});
