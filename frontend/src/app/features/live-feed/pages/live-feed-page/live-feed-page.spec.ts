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
    { locationId: 'l1', position: { lat: 52.2, lon: 21.0 }, recordedAt: '2026-12-06T09:59:00Z' },
    {
      locationId: 'l2',
      position: { lat: 52.23297, lon: 21.028 },
      recordedAt: '2026-12-06T10:00:00Z',
    },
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

/** A failure that may pass by itself: no connection, or an error of the server. */
type Transient = 'network' | 503;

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

  function fail(request: TestRequest, failure: Transient): void {
    if (failure === 'network') {
      request.error(new ProgressEvent('error'));
    } else {
      request.flush(problem(503, 'SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
    }
  }

  function staleNote(): HTMLElement | null {
    return fixture.nativeElement.querySelector('.stale');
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

  it('shows only the columns that tell the user something', async () => {
    feedRequest().flush(page([detection('AAA111')], 'c1'));
    await render();

    const headers = [...fixture.nativeElement.querySelectorAll('thead th')].map((header: Element) =>
      header.textContent!.trim(),
    );
    expect(headers).toEqual(['Detected', 'Plate', 'Position', 'Photo']);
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

  it('gives up on a poll that hangs for 4 seconds and sends the next one on time', async () => {
    const first = feedRequest();

    await vi.advanceTimersByTimeAsync(4_000);
    // The answer comes from a timer, so Angular renders it in the next animation frame.
    await vi.advanceTimersByTimeAsync(16);
    await render();
    expect(first.cancelled).toBe(true);
    expect(text()).toContain('Cannot reach the server. Trying again every 5 seconds.');

    await vi.advanceTimersByTimeAsync(1_000 - 16);
    feedRequest().flush(page([detection('AAA111')], 'c1'));
    await render();
    expect(plates()).toEqual(['AAA111']);
    expect(text()).not.toContain('Cannot reach the server');
  });

  it('says so when the device has not reported its position and nothing was detected', async () => {
    feedRequest().flush({ detections: [], nextCursor: 'c1', hasMore: false, devices: [] });
    await render();

    expect(text()).toContain('has not reported its position yet');
    expect(text()).toContain('No detections yet');
  });

  it('cancels the poll in flight when the tab is hidden', async () => {
    const first = feedRequest();

    setHidden(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(first.cancelled).toBe(true);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    feedRequest().flush(page([detection('AAA111')], 'c1'));
    await render();
    expect(plates()).toEqual(['AAA111']);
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

  it.each<Transient>(['network', 503])(
    'keeps the data with a note after a %s error and goes on from the same cursor once it recovers',
    async (failure) => {
      feedRequest().flush(page([detection('AAA111')], 'c1'));
      await render();
      const error = vi.spyOn(notifications, 'error');

      await vi.advanceTimersByTimeAsync(5_000);
      fail(feedRequest(), failure);
      await render();

      expect(plates()).toEqual(['AAA111']);
      expect(text()).toContain('52.23297, 21.02800');
      expect(staleNote()?.textContent).toContain('Connection lost. Data from');
      expect(text()).not.toContain('Try again');

      // A second failed poll: the notice of the interceptor stays away.
      await vi.advanceTimersByTimeAsync(5_000);
      const retry = feedRequest();
      expect(retry.request.params.get('cursor')).toBe('c1');
      fail(retry, failure);
      await render();
      expect(error).not.toHaveBeenCalled();
      expect(notifications.notice()).toBeNull();

      // Back again: no detection is lost, the poll goes on from where the last good one ended.
      await vi.advanceTimersByTimeAsync(5_000);
      const recovered = feedRequest();
      expect(recovered.request.params.get('cursor')).toBe('c1');
      recovered.flush(page([detection('BBB222')], 'c2'));
      await render();
      expect(plates()).toEqual(['BBB222', 'AAA111']);
      expect(staleNote()).toBeNull();
    },
  );

  it('tells that the server cannot be reached when nothing has loaded yet, and polls on', async () => {
    fail(feedRequest(), 'network');
    await render();

    expect(text()).not.toContain('Loading');
    expect(text()).toContain('Cannot reach the server. Trying again every 5 seconds.');
    expect(text()).not.toContain('has not reported its position yet');
    expect(text()).not.toContain('Try again');

    await vi.advanceTimersByTimeAsync(5_000);
    feedRequest().flush(page([detection('AAA111')], 'c1'));
    await render();
    expect(plates()).toEqual(['AAA111']);
    expect(text()).not.toContain('Cannot reach the server');
  });

  it('keeps the pages it got when a further page fails, and asks again from there', async () => {
    feedRequest().flush(page([detection('AAA111')], 'c1', true));
    await render();
    fail(feedRequest(), 503);
    await render();

    expect(plates()).toEqual(['AAA111']);
    expect(staleNote()).not.toBeNull();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(feedRequest().request.params.get('cursor')).toBe('c1');
  });

  it.each([401, 403])(
    'stops polling after a %i, told by the interceptor, and starts again with Try again',
    async (status) => {
      feedRequest().flush(problem(status, 'ANY'), { status, statusText: 'x' });
      await render();

      expect(notifications.notice()).not.toBeNull();
      expect(text()).toContain('Try again');
      await vi.advanceTimersByTimeAsync(15_000);
      http.expectNone((request) => request.url === URL);

      fixture.nativeElement.querySelector('.failure button').click();
      await render();
      feedRequest().flush(page([detection('AAA111')], 'c1'));
      await render();
      expect(plates()).toEqual(['AAA111']);
      expect(text()).not.toContain('Try again');
    },
  );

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
