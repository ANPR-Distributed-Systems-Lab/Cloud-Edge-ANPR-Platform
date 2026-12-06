import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  DetectionResponse,
  DeviceLiveState,
  LiveFeedResponse,
  provideApi,
} from '../../../../api/generated/operations';
import { errorInterceptor } from '../../../../core/error.interceptor';
import { NotificationService } from '../../../../core/notification.service';
import { LiveFeedPage } from './live-feed-page';

const URL = '/api/v1/detections/live-feed';

const DEVICE: DeviceLiveState = {
  deviceId: '22222222-2222-2222-2222-222222222222',
  lastSeenAt: '2026-12-06T10:00:00Z',
  lastPosition: { lat: 52.23297, lon: 21.028 },
  track: [
    { position: { lat: 52.2, lon: 21.0 }, recordedAt: '2026-12-06T09:59:00Z' },
    { position: { lat: 52.23297, lon: 21.028 }, recordedAt: '2026-12-06T10:00:00Z' },
  ],
};

function detection(plate: string, alertId: string | null = null): DetectionResponse {
  return {
    detectionId: `id-${plate}`,
    deviceId: DEVICE.deviceId,
    plate,
    detectedAt: '2026-12-06T10:00:00Z',
    position: { lat: 52.23, lon: 21.01 },
    ocrConfidence: 0.88,
    detectorConfidence: 0.9,
    alertId,
  };
}

/** A page of the feed; the API sends detections oldest first. */
function page(
  detections: DetectionResponse[],
  nextCursor: string,
  hasMore = false,
): LiveFeedResponse {
  return { detections, nextCursor, hasMore, devices: [DEVICE] };
}

function problem(status: number, code: string) {
  return { type: 'about:blank', title: 'x', status, code, requestId: 'req-1' };
}

describe('LiveFeedPage', () => {
  let fixture: ComponentFixture<LiveFeedPage>;
  let http: HttpTestingController;
  let notifications: NotificationService;

  beforeEach(async () => {
    // Before the component exists: its polling timer starts in the constructor.
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      imports: [LiveFeedPage],
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        provideApi(''),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    notifications = TestBed.inject(NotificationService);
    fixture = TestBed.createComponent(LiveFeedPage);
    await render();
  });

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

  /** The one feed request waiting now; fails if there is none or more than one. */
  function feedRequest(): TestRequest {
    return http.expectOne((request) => request.url === URL);
  }

  function plates(): string[] {
    return [...fixture.nativeElement.querySelectorAll('tbody .plate')].map((plate: Element) =>
      plate.textContent!.trim(),
    );
  }

  it('asks for the route of 20 minutes without a cursor the first time', () => {
    const request = feedRequest();

    expect(request.request.params.has('cursor')).toBe(false);
    expect(request.request.params.get('windowMinutes')).toBe('20');
    request.flush(page([], 'c1'));
  });

  it('shows the device and the detections, newest first', async () => {
    feedRequest().flush(page([detection('AAA111'), detection('BBB222', 'alert-1')], 'c1'));
    await render();

    expect(text()).toContain('52.23297, 21.02800');
    expect(text()).toContain('2points / 20 min');
    expect(plates()).toEqual(['BBB222', 'AAA111']);
    expect(fixture.nativeElement.querySelector('tr.wanted').textContent).toContain('Wanted');
  });

  it('polls again after 5 seconds from the cursor and puts the new detections on top', async () => {
    feedRequest().flush(page([detection('AAA111')], 'c1'));
    await render();

    await vi.advanceTimersByTimeAsync(5_000);
    const next = feedRequest();
    expect(next.request.params.get('cursor')).toBe('c1');
    next.flush(page([detection('BBB222')], 'c2'));
    await render();

    expect(plates()).toEqual(['BBB222', 'AAA111']);
  });

  it('fetches the next page at once while the server has more', async () => {
    feedRequest().flush(page([detection('AAA111')], 'c1', true));
    await render();

    // No timer tick: the second page follows the first straight away.
    const more = feedRequest();
    expect(more.request.params.get('cursor')).toBe('c1');
    more.flush(page([detection('BBB222')], 'c2'));
    await render();

    expect(plates()).toEqual(['BBB222', 'AAA111']);
  });

  it('does not send a new poll while the previous one is still waiting', async () => {
    // Three ticks pass without an answer to the first poll.
    await vi.advanceTimersByTimeAsync(15_000);

    expect(http.match((request) => request.url === URL).length).toBe(1);
  });

  it('says so when the device has not reported its position and nothing was detected', async () => {
    feedRequest().flush({ detections: [], nextCursor: 'c1', hasMore: false, devices: [] });
    await render();

    expect(text()).toContain('has not reported its position yet');
    expect(text()).toContain('No detections yet');
  });

  it('stops polling in a hidden tab and polls at once when the tab is shown again', async () => {
    feedRequest().flush(page([], 'c1'));
    await render();

    setHidden(true);
    await vi.advanceTimersByTimeAsync(15_000);
    http.expectNone((request) => request.url === URL);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    feedRequest().flush(page([], 'c2'));
  });

  it('starts from the beginning with an empty list when the cursor is rejected', async () => {
    feedRequest().flush(page([detection('AAA111')], 'c1'));
    await render();
    await vi.advanceTimersByTimeAsync(5_000);
    feedRequest().flush(problem(400, 'INVALID_REQUEST'), { status: 400, statusText: 'x' });
    await render();

    expect(text()).toContain('lost its place');
    expect(plates()).toEqual([]);

    fixture.nativeElement.querySelector('.failure button').click();
    await render();
    const restart = feedRequest();
    expect(restart.request.params.has('cursor')).toBe(false);
    restart.flush(page([detection('AAA111')], 'c1'));
    await render();

    // Once, not twice: the list was cleared before the feed started again.
    expect(plates()).toEqual(['AAA111']);
    expect(text()).not.toContain('lost its place');
  });

  it('shows a server error once, with its request id, and stops polling', async () => {
    const error = vi.spyOn(notifications, 'error');
    feedRequest().flush(problem(500, 'INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await render();

    expect(error).toHaveBeenCalledTimes(1);
    expect(notifications.notice()?.text).toContain('req-1');
    expect(text()).not.toContain('could not be loaded');
    expect(text()).toContain('Try again');

    await vi.advanceTimersByTimeAsync(15_000);
    http.expectNone((request) => request.url === URL);
  });

  it('shows its own message for an error the interceptor does not show', async () => {
    feedRequest().flush(problem(404, 'NOT_FOUND'), { status: 404, statusText: 'x' });
    await render();

    expect(text()).toContain('The live feed could not be loaded.');
  });

  /** What the browser does when the tab is hidden or shown: changes document.hidden and tells. */
  function setHidden(hidden: boolean): void {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }
});
