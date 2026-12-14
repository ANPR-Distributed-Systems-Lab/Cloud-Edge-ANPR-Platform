import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  AlertResponse,
  DetectionPage,
  DetectionResponse,
  ImagePoint,
  DeviceLiveState,
  LiveFeedResponse,
  provideApi,
  SortDirection,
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

/** The test DOM has no showModal() and close(), so they do here what the browser does. */
function stubDialog(): void {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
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
    stubDialog();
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
    expect(headers).toEqual(['Detected', 'Plate', 'Position', 'Details']);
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

  describe('details window', () => {
    const WANTED = { ...detection('BBB222', 'alert-1'), imageUrl: '/old.jpg' };

    beforeEach(async () => {
      feedRequest().flush(page([detection('AAA111'), WANTED], 'c1'));
      await render();
    });

    const ALERT: AlertResponse = {
      alertId: 'alert-1',
      plate: 'BBB222',
      alertText: 'Stolen, black VW',
      createdAt: '2026-12-05T10:00:00Z',
      version: 0,
    };

    afterEach(() => {
      // The tests of other parts of the window leave these two unanswered.
      http.match((request) => request.url.includes('/alerts/') || request.url.endsWith('/search'));
    });

    function alertRequest(): TestRequest {
      return http.expectOne('/api/v1/alerts/alert-1');
    }

    /** The request for the newest (Desc) or the oldest (Asc) detection of the plate. */
    function historyRequest(direction: SortDirection): TestRequest {
      return http.expectOne(
        (request) =>
          request.url.endsWith('/search') && request.params.get('direction') === direction,
      );
    }

    function historyPage(detectedAt: string): DetectionPage {
      return {
        items: [{ ...detection('BBB222'), detectedAt }],
        page: { page: 0, size: 1, totalElements: 4, totalPages: 4 },
      };
    }

    /** The value shown under a label, or undefined when the label is not there. */
    function value(label: string): string | undefined {
      return [...details()!.querySelectorAll('dl > div')]
        .find((row) => row.querySelector('dt')!.textContent === label)
        ?.querySelector('dd')!
        .textContent!.replace(/\s+/g, ' ')
        .trim();
    }

    function details(): HTMLDialogElement | null {
      return fixture.nativeElement.querySelector('dialog');
    }

    function photo(): HTMLImageElement | null {
      return fixture.nativeElement.querySelector('dialog img');
    }

    /** The request for the fresh photo link of a detection. */
    function photoRequest(plate: string): TestRequest {
      return http.expectOne(`/api/v1/detections/id-${plate}`);
    }

    async function openFromList(plate: string): Promise<void> {
      fixture.nativeElement.querySelector(`[aria-label="Details of ${plate}"]`).click();
      await render();
    }

    it('opens from the list with everything known about the detection', async () => {
      await openFromList('BBB222');
      photoRequest('BBB222').flush(WANTED);

      expect(details()!.open).toBe(true);
      expect(details()!.querySelector('h2')!.textContent).toBe('BBB222');
      expect(details()!.querySelector('.badge')!.textContent).toBe('Wanted');
      expect(value('Detected')).toContain('Dec 6, 2026');
      expect(value('Camera position')).toBe('52.23000, 21.01000');
      expect(value('Text confidence')).toBe('88%');
      expect(value('Plate confidence')).toBe('90%');
      expect(value('Device ID')).toBe(DEVICE.deviceId);
      expect(value('Detection ID')).toBe('id-BBB222');
    });

    it('shows the description of the alert and when it was added', async () => {
      await openFromList('BBB222');
      photoRequest('BBB222').flush(WANTED);
      alertRequest().flush(ALERT);
      await render();

      expect(value('Description')).toBe('Stolen, black VW');
      expect(value('Added')).toContain('Dec 5, 2026');
    });

    it('says so when the alert has no description', async () => {
      await openFromList('BBB222');
      photoRequest('BBB222').flush(WANTED);
      alertRequest().flush({ ...ALERT, alertText: null });
      await render();

      expect(value('Description')).toBe('No description');
    });

    it('shows how often the plate was seen, and the first and the last time', async () => {
      await openFromList('BBB222');
      photoRequest('BBB222').flush(WANTED);
      const newest = historyRequest(SortDirection.Desc);
      expect(newest.request.params.get('plate')).toBe('BBB222');
      expect(newest.request.params.get('sort')).toBe('DETECTED_AT');
      expect(newest.request.params.get('size')).toBe('1');
      newest.flush(historyPage('2026-12-13T10:00:00Z'));
      historyRequest(SortDirection.Asc).flush(historyPage('2026-12-02T10:00:00Z'));
      await render();

      expect(value('Times seen')).toBe('4');
      expect(value('First seen')).toContain('Dec 2, 2026');
      expect(value('Last seen')).toContain('Dec 13, 2026');
    });

    it.each(['alert', 'history'])('keeps the rest when the %s cannot be loaded', async (part) => {
      await openFromList('BBB222');
      photoRequest('BBB222').flush(WANTED);
      const failed = part === 'alert' ? alertRequest() : historyRequest(SortDirection.Asc);
      fail(failed, 503);
      await render();

      expect(details()!.textContent).toContain('Some details could not be loaded.');
      expect(notifications.notice()).toBeNull();
      expect(photo()).not.toBeNull();
      expect(value('Text confidence')).toBe('88%');
    });

    it.each([
      { accuracyM: 3.24, fixAgeMs: 420, accuracy: '±3.2 m', age: '0.4 s' },
      // Zero is a good reading, not a missing one.
      { accuracyM: 0, fixAgeMs: 0, accuracy: '±0 m', age: '0.0 s' },
      // A detection stored before these fields were kept.
      { accuracyM: undefined, fixAgeMs: undefined, accuracy: undefined, age: undefined },
    ])('shows how good the position is: $accuracy, $age', async (gps) => {
      await vi.advanceTimersByTimeAsync(5_000);
      const measured = {
        ...detection('GPS333'),
        accuracyM: gps.accuracyM,
        fixAgeMs: gps.fixAgeMs,
      };
      feedRequest().flush(page([measured], 'c2'));
      await render();
      await openFromList('GPS333');
      photoRequest('GPS333').flush(measured);

      expect(value('GPS accuracy')).toBe(gps.accuracy);
      expect(value('GPS reading age')).toBe(gps.age);
    });

    it('does not call a plate without an alert wanted', async () => {
      await openFromList('AAA111');
      photoRequest('AAA111').flush(detection('AAA111'));

      expect(details()!.querySelector('.badge')).toBeNull();
      http.expectNone((request) => request.url.includes('/alerts/'));
      expect(value('Description')).toBeUndefined();
    });

    it('opens from the popup of a pin', async () => {
      fixture.nativeElement.querySelector('[aria-label="Show BBB222 on the map"]').click();
      await render();
      fixture.nativeElement.querySelector('.leaflet-popup-content button').click();
      await render();
      photoRequest('BBB222').flush(WANTED);

      expect(details()!.querySelector('h2')!.textContent).toBe('BBB222');
    });

    it('writes the time on the map with the 24-hour clock', async () => {
      const evening = new Date(2026, 11, 14, 20, 55, 56).toISOString();
      await vi.advanceTimersByTimeAsync(5_000);
      feedRequest().flush({
        ...page([{ ...detection('CCC333'), detectedAt: evening }], 'c2'),
        devices: [{ ...DEVICE, lastSeenAt: evening }],
      });
      await render();

      fixture.nativeElement
        .querySelector('.map path.vehicle')
        .dispatchEvent(new Event('mouseover', { bubbles: true }));
      const tooltips = [...fixture.nativeElement.querySelectorAll('.leaflet-tooltip')];
      expect(tooltips.map((tooltip) => tooltip.textContent)).toContain(
        'Device, last seen 20:55:56',
      );

      fixture.nativeElement.querySelector('[aria-label="Show CCC333 on the map"]').click();
      await render();
      const popup = fixture.nativeElement.querySelector('.leaflet-popup-content');
      expect(popup.querySelector('p').textContent).toBe('14 Dec 2026, 20:55:56');
    });

    it('has no photo link in the popup, as the link of the list expires', async () => {
      fixture.nativeElement.querySelector('[aria-label="Show BBB222 on the map"]').click();
      await render();

      const popup = fixture.nativeElement.querySelector('.leaflet-popup-content');
      expect(popup.querySelector('button').textContent).toBe('Details');
      expect(popup.querySelector('a')).toBeNull();
    });

    it('shows the photo from a fresh link, not from the one in the list', async () => {
      await openFromList('BBB222');
      expect(details()!.textContent).toContain('Loading the photo');
      expect(photo()).toBeNull();

      photoRequest('BBB222').flush({ ...WANTED, imageUrl: '/fresh.jpg' });
      await render();

      expect(photo()!.getAttribute('src')).toBe('/fresh.jpg');
      expect(photo()!.closest('a')!.getAttribute('href')).toBe('/fresh.jpg');
    });

    it('says so when the photo does not open, and asks again with Try again', async () => {
      await openFromList('BBB222');
      photoRequest('BBB222').flush(WANTED);
      await render();

      photo()!.dispatchEvent(new Event('error'));
      await render();
      expect(photo()).toBeNull();
      expect(details()!.textContent).toContain('Photo not available yet.');

      details()!.querySelector<HTMLButtonElement>('.photo button')!.click();
      await render();
      expect(details()!.textContent).toContain('Loading the photo');
      photoRequest('BBB222').flush({ ...WANTED, imageUrl: '/fresh.jpg' });
      await render();
      expect(photo()!.getAttribute('src')).toBe('/fresh.jpg');
      expect(details()!.textContent).not.toContain('Photo not available yet.');
    });

    /** Opens a new detection whose plate has these corners, and answers with its photo link. */
    async function openWithCorners(corners: ImagePoint[] | undefined): Promise<void> {
      const tracked = { ...detection('CCC333'), corners, imageUrl: '/fresh.jpg' };
      await vi.advanceTimersByTimeAsync(5_000);
      feedRequest().flush(page([tracked], 'c2'));
      await render();
      await openFromList('CCC333');
      photoRequest('CCC333').flush(tracked);
      await render();
    }

    /** What the browser does when the photo of 1000 x 500 pixels has arrived. */
    async function photoArrives(): Promise<void> {
      Object.defineProperty(photo()!, 'naturalWidth', { value: 1000 });
      Object.defineProperty(photo()!, 'naturalHeight', { value: 500 });
      photo()!.dispatchEvent(new Event('load'));
      await render();
    }

    it('cuts the plate out of the photo and frames it there', async () => {
      // Tilted: the edges of the box come from different corners.
      await openWithCorners([
        { x: 0.4, y: 0.62 },
        { x: 0.5, y: 0.6 },
        { x: 0.5, y: 0.66 },
        { x: 0.4, y: 0.68 },
      ]);
      expect(details()!.querySelector('.plate')).toBeNull();

      await photoArrives();

      // 100 pixels wide and 40 high, with a margin of 15 pixels on each side.
      const plate = details()!.querySelector('.plate')!;
      const box = plate.getAttribute('viewBox')!.split(' ').map(Number);
      expect(box.map(Math.round)).toEqual([385, 285, 130, 70]);
      const image = plate.querySelector('image')!;
      const attributes = (element: Element, ...names: string[]) =>
        names.map((name) => element.getAttribute(name));
      expect(attributes(image, 'href', 'width', 'height')).toEqual(['/fresh.jpg', '1000', '500']);

      const frame = details()!.querySelector('.frame')!;
      expect(frame.getAttribute('viewBox')).toBe('0 0 1000 500');
      const rectangle = attributes(frame.querySelector('rect')!, 'x', 'y', 'width', 'height');
      expect(rectangle.map(Number)).toEqual(box);
    });

    it.each([
      ['empty', []],
      ['missing', undefined],
    ])('shows only the photo when the corners are %s', async (_, corners) => {
      await openWithCorners(corners);
      await photoArrives();

      expect(photo()).not.toBeNull();
      expect(details()!.querySelector('svg')).toBeNull();
    });

    it('says so when the detection has no photo link', async () => {
      await openFromList('AAA111');
      photoRequest('AAA111').flush(detection('AAA111'));
      await render();

      expect(details()!.textContent).toContain('Photo not available yet.');
    });

    it.each<Transient>(['network', 503])('tells about a %s error only once', async (failure) => {
      await openFromList('BBB222');
      fail(photoRequest('BBB222'), failure);
      await render();

      expect(details()!.textContent).toContain('Photo not available yet.');
      expect(notifications.notice()).toBeNull();
    });

    it('stays open while the feed goes on, until it is closed', async () => {
      await openFromList('BBB222');
      photoRequest('BBB222').flush(WANTED);

      await vi.advanceTimersByTimeAsync(5_000);
      feedRequest().flush(page([detection('CCC333')], 'c2'));
      await render();
      expect(plates()).toEqual(['CCC333', 'BBB222', 'AAA111']);
      expect(details()!.open).toBe(true);

      details()!.querySelector<HTMLButtonElement>('.close')!.click();
      await render();
      expect(details()).toBeNull();
    });
  });

  /** What the browser does when the tab is hidden or shown: changes document.hidden and tells. */
  function setHidden(hidden: boolean): void {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }
});
