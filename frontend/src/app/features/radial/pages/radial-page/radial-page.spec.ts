import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  DetectionResponse,
  DeviceTrack,
  provideApi,
  RadialAnalysisResponse,
  TrackPoint,
} from '../../../../api/generated/operations';
import { errorInterceptor } from '../../../../core/error.interceptor';
import { NotificationService } from '../../../../core/notification.service';
import { RadialPage } from './radial-page';

const PATH = '/api/v1/detections/radial-analysis';

function detection(plate: string, detectedAt: string): DetectionResponse {
  return {
    detectionId: `id-${plate}`,
    deviceId: 'device-1',
    plate,
    detectedAt,
    position: { lat: 50.2885, lon: 18.6754 },
    ocrConfidence: 0.9,
    detectorConfidence: 0.8,
    alertId: null,
  };
}

const CENTER = { lat: 50.2885, lon: 18.6754 };

function point(id: string, recordedAt: string, position = CENTER): TrackPoint {
  return { locationId: id, position, recordedAt };
}

/** A point east of the centre: the circle of the tests is 500 m, its margin ends at 600 m. */
function eastBy(metres: number): { lat: number; lon: number } {
  return {
    lat: CENTER.lat,
    lon: CENTER.lon + metres / (111_195 * Math.cos((CENTER.lat * Math.PI) / 180)),
  };
}

/** A time in the browser's own zone, so the shown times are the same on any machine and in CI. */
function local(day: number, hour: number, minute: number): string {
  return new Date(2026, 11, day, hour, minute).toISOString();
}

const TRACK: DeviceTrack = {
  deviceId: 'device-1',
  thinned: false,
  segments: [
    {
      points: [point('point-1', local(6, 12, 59)), point('point-2', local(6, 13, 0))],
    },
  ],
};

function resultOf(detections: DetectionResponse[], truncated = false): RadialAnalysisResponse {
  return {
    center: { lat: 50.2885, lon: 18.6754 },
    radiusMeters: 500,
    detections,
    tracks: [TRACK],
    truncated,
  };
}

describe('RadialPage', () => {
  let fixture: ComponentFixture<RadialPage>;
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [RadialPage],
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        provideApi(''),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(RadialPage);
    await render();
    fill('lat', '50.2885');
    fill('lon', '18.6754');
    fill('from', '2026-12-06T10:00');
    fill('to', '2026-12-07T10:00');
  });

  afterEach(() => http.verify());

  async function render(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function text(): string {
    return fixture.nativeElement.textContent;
  }

  function fill(id: string, value: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector(`#${id}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  async function analyze(): Promise<void> {
    fixture.nativeElement.querySelector('button[type="submit"]').click();
    await render();
  }

  /** The one analysis waiting now; fails if there is none or more than one. */
  function request(): TestRequest {
    return http.expectOne((sent) => sent.url === PATH);
  }

  /** How many shapes of a class are drawn on the map. */
  function drawn(className: string): number {
    return fixture.nativeElement.querySelectorAll(`.map path.${className}`).length;
  }

  function valueOf(id: string): string {
    return fixture.nativeElement.querySelector(`#${id}`).value;
  }

  /** The outline of the circle on the map, or null when there is none. */
  function circle(): string | null {
    return fixture.nativeElement.querySelector('.map path.area')?.getAttribute('d') ?? null;
  }

  async function click(selector: string, clientX = 0, clientY = 0): Promise<void> {
    fixture.nativeElement
      .querySelector(selector)
      .dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY }));
    await render();
  }

  async function doubleClick(selector: string, clientX = 0, clientY = 0): Promise<void> {
    fixture.nativeElement
      .querySelector(selector)
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX, clientY }));
    await render();
  }

  async function answer(result: RadialAnalysisResponse): Promise<void> {
    request().flush(result);
    await render();
  }

  it('asks for the point, the radius and the time range', async () => {
    await analyze();

    const sent = request();
    // Read from the address itself, as the server does, so a wrongly encoded date would show.
    const params = new URL(sent.request.urlWithParams, 'http://localhost').searchParams;
    expect(params.get('lat')).toBe('50.2885');
    expect(params.get('lon')).toBe('18.6754');
    expect(params.get('radiusMeters')).toBe('500');
    // The inputs hold the local time, the API takes UTC.
    expect(params.get('from')).toBe(new Date('2026-12-06T10:00').toISOString());
    expect(params.get('to')).toBe(new Date('2026-12-07T10:00').toISOString());
    // The server chooses the density of the route since API 0.6.0.
    expect(params.has('trackIntervalSeconds')).toBe(false);
    expect(text()).toContain('Loading');
  });

  it('looks at the last 24 hours unless another range is given', () => {
    const fresh = TestBed.createComponent(RadialPage);
    fresh.detectChanges();
    const time = (id: string) =>
      Date.parse((fresh.nativeElement.querySelector(`#${id}`) as HTMLInputElement).value);

    expect(time('to') - time('from')).toBe(24 * 60 * 60 * 1000);
    expect(Math.abs(Date.now() - time('to'))).toBeLessThan(2 * 60 * 1000);
  });

  it.each([
    ['lat', '', 'Enter a number from -90 to 90.'],
    ['lat', '90.1', 'Enter a number from -90 to 90.'],
    ['lat', '-90.1', 'Enter a number from -90 to 90.'],
    ['lon', '', 'Enter a number from -180 to 180.'],
    ['lon', '180.1', 'Enter a number from -180 to 180.'],
    ['lon', '-180.1', 'Enter a number from -180 to 180.'],
    ['radius', '', 'Enter a whole number from 25 to 50000.'],
    ['radius', '24', 'Enter a whole number from 25 to 50000.'],
    ['radius', '50001', 'Enter a whole number from 25 to 50000.'],
    ['radius', '50.5', 'Enter a whole number from 25 to 50000.'],
    ['from', '', 'Enter a date and time.'],
    ['to', '', 'Enter a date and time.'],
    ['to', '2026-12-06T10:00', '"To" must be later than "From".'],
    ['to', '2026-12-13T10:01', 'The time range can be at most 7 days.'],
  ])('does not ask when %s is "%s"', async (id, value, message) => {
    fill(id, value);
    await analyze();

    http.expectNone((sent) => sent.url === PATH);
    expect(text()).toContain(message);
  });

  it('takes a range of exactly 7 days', async () => {
    fill('to', '2026-12-13T10:00');
    await analyze();

    const params = new URL(request().request.urlWithParams, 'http://localhost').searchParams;
    expect(params.get('to')).toBe(new Date('2026-12-13T10:00').toISOString());
  });

  it('takes a radius of 50 km', async () => {
    fill('radius', '50000');
    await analyze();

    expect(request().request.params.get('radiusMeters')).toBe('50000');
  });

  it('lists the detections with the date, newest first', async () => {
    await analyze();
    await answer(
      resultOf([
        detection('AAA111', '2026-12-06T12:00:00Z'),
        detection('BBB222', '2026-12-07T08:00:00Z'),
      ]),
    );

    expect(text()).toContain('Detections: 2');
    const rows = [...fixture.nativeElement.querySelectorAll('tbody tr')].map(
      (row: Element) => row.textContent!,
    );
    expect(rows[0]).toContain('BBB222');
    expect(rows[0]).toContain('Dec 7, 2026');
    expect(rows[1]).toContain('AAA111');
    expect(text()).not.toContain('There are more.');
  });

  it('opens the details of a detection', async () => {
    // The test DOM has no showModal().
    HTMLDialogElement.prototype.showModal = vi.fn();
    await analyze();
    await answer(resultOf([detection('AAA111', '2026-12-06T12:00:00Z')]));

    fixture.nativeElement.querySelector('[aria-label="Details of AAA111"]').click();
    await render();

    expect(fixture.nativeElement.querySelector('dialog h2').textContent).toBe('AAA111');
    http.match(() => true);
  });

  it('shows no photo when the server has none for it', async () => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    await analyze();
    await answer(resultOf([detection('AAA111', '2026-12-06T12:00:00Z')]));

    fixture.nativeElement.querySelector('[aria-label="Details of AAA111"]').click();
    await render();
    http
      .expectOne('/api/v1/detections/id-AAA111')
      .flush({ ...detection('AAA111', '2026-12-06T12:00:00Z'), imageUrl: null });
    await render();
    // The window also asks for the history of the plate.
    http.match(() => true);

    expect(fixture.nativeElement.querySelector('dialog').textContent).toContain(
      'Photo not available yet.',
    );
  });

  it('draws the circle, a line for each pass of the route and a pin for each detection', async () => {
    await analyze();
    await answer({
      ...resultOf([
        detection('AAA111', '2026-12-06T12:00:00Z'),
        { ...detection('BBB222', '2026-12-07T08:00:00Z'), alertId: 'alert-1' },
      ]),
      tracks: [
        {
          ...TRACK,
          segments: [
            ...TRACK.segments,
            {
              points: [
                point('point-3', '2026-12-06T13:00:00Z'),
                point('point-4', '2026-12-06T13:01:00Z'),
              ],
            },
            // A single point is still a pass through the circle.
            { points: [point('point-5', '2026-12-06T14:00:00Z')] },
          ],
        },
      ],
    });

    expect(drawn('area')).toBe(1);
    expect(drawn('route')).toBe(2);
    expect(drawn('route-dot')).toBe(1);
    // Each pass in its own colour, the dot too.
    expect([drawn('route-0'), drawn('route-1'), drawn('route-2')]).toEqual([1, 1, 1]);
    expect(text()).not.toContain('The route is simplified');
    expect(drawn('pin')).toBe(2);
    expect(drawn('wanted')).toBe(1);
    expect(text()).not.toContain('did not pass through');
  });

  it('takes the point double-clicked on the map, and asks only after Analyze', async () => {
    await doubleClick('.map', 40, 30);

    // A little to the south east of the centre of Gliwice, where the map starts.
    expect(valueOf('lat')).toMatch(/^50\.29\d{0,3}$/);
    expect(valueOf('lon')).toMatch(/^18\.67\d{0,3}$/);
    http.expectNone((sent) => sent.url === PATH);

    await analyze();
    expect(request().request.params.get('lat')).toBe(valueOf('lat'));
  });

  it('draws the chosen circle with the radius of the form, and none when it is wrong', async () => {
    // The map has no size in the test DOM: only a circle at its centre is drawn.
    await doubleClick('.map');
    const before = circle();
    expect(before).not.toBeNull();

    fill('radius', '2000');
    await render();
    expect(circle()).not.toBe(before);

    fill('radius', '10');
    await render();
    expect(circle()).toBeNull();
  });

  it.each([
    ['the radius', () => fill('radius', '100')],
    ['the time range', () => fill('from', '2026-12-06T11:00')],
    ['the point', () => doubleClick('.map')],
  ])('removes the result when %s changes, so there is only one circle', async (_, change) => {
    await analyze();
    await answer(resultOf([detection('AAA111', '2026-12-06T12:00:00Z')]));
    await change();
    await render();

    expect(drawn('area')).toBe(1);
    expect(drawn('route') + drawn('pin')).toBe(0);
    expect(text()).not.toContain('AAA111');
  });

  it('drops the analysis in flight when the form changes', async () => {
    await analyze();
    const sent = request();
    fill('radius', '100');
    await render();

    expect(sent.cancelled).toBe(true);
    expect(text()).not.toContain('Loading');
  });

  it('turns one radar over the circle, as large as the circle, and none when it is wrong', async () => {
    const radars = () => fixture.nativeElement.querySelectorAll('.map .radar');
    await doubleClick('.map');
    for (const radius of ['500', '1000']) {
      fill('radius', radius);
      await render();

      expect(radars().length).toBe(1);
      // The outline is written as 'M x,y a radius,...'; Leaflet rounds both to whole pixels.
      const drawnRadius = Number(/a(\d+),/.exec(circle()!)![1]);
      const difference = parseFloat(radars()[0].style.width) - 2 * drawnRadius;
      expect(Math.abs(difference)).toBeLessThanOrEqual(2);
    }

    fill('radius', '10');
    await render();
    expect(radars().length).toBe(0);
  });

  it('keeps the point and the result after a single click, as to close a popup', async () => {
    await analyze();
    await answer(resultOf([detection('AAA111', '2026-12-06T12:00:00Z')]));
    await click('.map', 40, 30);

    expect(valueOf('lat')).toBe('50.2885');
    expect(text()).toContain('AAA111');
  });

  it('does not zoom in on a double click, as it chooses the point', async () => {
    await doubleClick('.map');
    const before = circle();
    await doubleClick('.map');
    await new Promise((resolve) => setTimeout(resolve, 300));
    await render();

    expect(circle()).toBe(before);
  });

  it('takes the point double-clicked on a line of the route', async () => {
    await analyze();
    await answer(resultOf([]));
    await doubleClick('.map path.route', 40, 30);

    expect(valueOf('lat')).not.toBe('50.2885');
  });

  it('keeps the point when a pin is clicked', async () => {
    await analyze();
    await answer(resultOf([detection('AAA111', '2026-12-06T12:00:00Z')]));
    await click('.map path.pin');

    expect(fixture.nativeElement.querySelector('.leaflet-popup-content')).not.toBeNull();
    expect(valueOf('lat')).toBe('50.2885');
    expect(valueOf('lon')).toBe('18.6754');
  });

  it('removes the old drawing when a new analysis starts', async () => {
    await analyze();
    await answer(resultOf([detection('AAA111', '2026-12-06T12:00:00Z')]));
    await analyze();
    expect(drawn('route') + drawn('pin')).toBe(0);

    await answer(resultOf([detection('BBB222', '2026-12-06T12:00:00Z')]));
    expect(drawn('area')).toBe(1);
    expect(drawn('pin')).toBe(1);
  });

  it('opens the pin of a plate picked in the list, and its details from there', async () => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    await analyze();
    await answer(
      resultOf([
        detection('AAA111', '2026-12-06T12:00:00Z'),
        detection('BBB222', '2026-12-07T08:00:00Z'),
      ]),
    );

    fixture.nativeElement.querySelector('[aria-label="Show AAA111 on the map"]').click();
    await render();
    const popup = fixture.nativeElement.querySelector('.leaflet-popup-content');
    expect(popup.querySelector('strong').textContent).toBe('AAA111');

    popup.querySelector('button').click();
    await render();
    expect(fixture.nativeElement.querySelector('dialog h2').textContent).toBe('AAA111');
    http.match(() => true);
  });

  it('says so when the device was not driving, as then no detection proves nothing', async () => {
    await analyze();
    await answer({ ...resultOf([]), tracks: [] });

    expect(text()).toContain('The device did not pass through this area in this time range.');
    expect(drawn('area')).toBe(1);
    expect(fixture.nativeElement.querySelector('.passes')).toBeNull();
  });

  it('takes the colours in turn over the passes of all devices', async () => {
    const passes = (count: number, device: string) => ({
      deviceId: device,
      thinned: false,
      segments: Array.from({ length: count }, (_, i) => ({
        points: [
          point(`${device}-${i}-a`, '2026-12-06T12:00:00Z'),
          point(`${device}-${i}-b`, '2026-12-06T12:01:00Z'),
        ],
      })),
    });
    await analyze();
    await answer({ ...resultOf([]), tracks: [passes(4, 'replaced'), passes(2, 'device-1')] });

    // Five colours: the second device goes on with the fifth, and its second pass starts again.
    expect(drawn('route-4')).toBe(1);
    expect(drawn('route-0')).toBe(2);
  });

  it('shows the times of a pass over its line', async () => {
    await analyze();
    await answer(resultOf([]));

    fixture.nativeElement
      .querySelector('.map path.route')
      .dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 10, clientY: 10 }));

    const tooltips = [...fixture.nativeElement.querySelectorAll('.leaflet-tooltip')];
    expect(tooltips.map((tooltip) => tooltip.textContent)).toContain('6 Dec 2026, 12:59 – 13:00');
  });

  it('lists the passes with their times, also for those who cannot point at the map', async () => {
    await analyze();
    await answer({
      ...resultOf([]),
      tracks: [
        {
          ...TRACK,
          segments: [
            ...TRACK.segments,
            // Over midnight: the end has its own date.
            {
              points: [point('point-3', local(6, 23, 50)), point('point-4', local(7, 0, 20))],
            },
            { points: [point('point-5', local(7, 9, 0))] },
          ],
        },
      ],
    });

    const list: HTMLElement = fixture.nativeElement.querySelector('.passes');
    expect(list.querySelector('summary')!.textContent).toBe('Passes through the area: 3');
    expect([...list.querySelectorAll('li')].map((item) => item.textContent!.trim())).toEqual([
      '6 Dec 2026, 12:59 – 13:00',
      '6 Dec 2026, 23:50 – 7 Dec 2026, 00:20',
      '7 Dec 2026, 09:00',
    ]);
    expect(
      [...list.querySelectorAll('.swatch')].map((swatch) =>
        swatch.classList.value.split(' ').sort().join(' '),
      ),
    ).toEqual(['route-0 swatch', 'route-1 swatch', 'route-2 swatch']);
  });

  it('leaves out a pass that went only past the circle, and its colour', async () => {
    const pass = (id: string, metres: number) => ({
      points: [
        point(`${id}-a`, '2026-12-06T12:00:00Z', eastBy(metres)),
        point(`${id}-b`, '2026-12-06T12:01:00Z', eastBy(metres + 50)),
      ],
    });
    await analyze();
    await answer({
      ...resultOf([]),
      tracks: [{ ...TRACK, segments: [pass('inside', 0), pass('past', 520), pass('again', 100)] }],
    });

    expect(drawn('route')).toBe(2);
    expect([drawn('route-0'), drawn('route-1'), drawn('route-2')]).toEqual([1, 1, 0]);
    expect(fixture.nativeElement.querySelector('.passes summary').textContent).toBe(
      'Passes through the area: 2',
    );
  });

  it('says the device did not pass through when it went only past the circle', async () => {
    await analyze();
    await answer({
      ...resultOf([]),
      tracks: [
        { ...TRACK, segments: [{ points: [point('past', '2026-12-06T12:00:00Z', eastBy(550))] }] },
      ],
    });

    expect(text()).toContain('The device did not pass through this area in this time range.');
    expect(drawn('route') + drawn('route-dot')).toBe(0);
  });

  it('says when the route is simplified', async () => {
    await analyze();
    await answer({ ...resultOf([]), tracks: [{ ...TRACK, thinned: true }] });

    expect(text()).toContain('The route is simplified');
  });

  it('says so when nothing was detected there', async () => {
    await analyze();
    await answer(resultOf([]));

    expect(text()).toContain('No detections within 500 m of this point');
  });

  it('tells that only the newest are shown when there are too many', async () => {
    await analyze();
    await answer(resultOf([detection('AAA111', '2026-12-06T12:00:00Z')], true));

    expect(text()).toContain('There are more.');
  });

  it('drops the earlier analysis when a new one starts', async () => {
    await analyze();
    const first = request();

    fill('radius', '100');
    await analyze();

    expect(first.cancelled).toBe(true);
    expect(request().request.params.get('radiusMeters')).toBe('100');
  });

  it('does not leave the old result on screen when the new analysis fails', async () => {
    await analyze();
    await answer(resultOf([detection('AAA111', '2026-12-06T12:00:00Z')]));
    await analyze();
    request().flush({ code: 'INTERNAL_ERROR' }, { status: 500, statusText: 'x' });
    await render();

    expect(text()).not.toContain('AAA111');
  });

  it('shows its own message for an error the interceptor does not show', async () => {
    await analyze();
    request().flush({ code: 'VALIDATION_FAILED' }, { status: 400, statusText: 'x' });
    await render();

    expect(text()).toContain('The analysis could not be done.');
    expect(text()).not.toContain('Loading');
  });

  it('leaves a server error to the interceptor', async () => {
    await analyze();
    request().flush({ code: 'INTERNAL_ERROR' }, { status: 500, statusText: 'x' });
    await render();

    expect(TestBed.inject(NotificationService).notice()).not.toBeNull();
    expect(text()).not.toContain('The analysis could not be done.');
    expect(text()).not.toContain('Loading');
  });
});
