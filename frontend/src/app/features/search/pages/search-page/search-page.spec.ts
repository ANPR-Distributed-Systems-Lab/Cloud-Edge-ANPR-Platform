import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import * as L from 'leaflet';
import { DetectionPage, DetectionResponse, provideApi } from '../../../../api/generated/operations';
import { errorInterceptor } from '../../../../core/error.interceptor';
import { NotificationService } from '../../../../core/notification.service';
import { SearchPage } from './search-page';

const PATH = '/api/v1/detections/search';
const SUGGESTIONS_PATH = '/api/v1/detections/plate-suggestions';

function detection(plate: string): DetectionResponse {
  return {
    detectionId: `id-${plate}`,
    deviceId: 'device-1',
    plate,
    detectedAt: '2026-12-06T12:00:00Z',
    position: { lat: 50.2885, lon: 18.6754 },
    ocrConfidence: 0.9,
    detectorConfidence: 0.8,
    alertId: null,
  };
}

function pageOf(plates: string[], page = 0, totalPages = 1): DetectionPage {
  return { items: plates.map(detection), page: { page, size: 50, totalElements: 120, totalPages } };
}

describe('SearchPage', () => {
  let fixture: ComponentFixture<SearchPage>;
  let http: HttpTestingController;
  /** The query of the address the page is opened with. */
  let address: Record<string, string>;

  beforeEach(async () => {
    address = {};
    TestBed.configureTestingModule({
      imports: [SearchPage],
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        provideApi(''),
        {
          provide: ActivatedRoute,
          // Read when the page is created, so each test can open it with its own address.
          useValue: {
            get snapshot() {
              return { queryParamMap: convertToParamMap(address) };
            },
          },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SearchPage);
    await render();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // The tests of the search type a plate too and leave its suggestions unanswered.
    http.match((sent) => sent.url === SUGGESTIONS_PATH);
    http.verify();
  });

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
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function button(name: string): HTMLButtonElement {
    const buttons: HTMLButtonElement[] = [...fixture.nativeElement.querySelectorAll('button')];
    return buttons.find((candidate) => candidate.textContent!.trim() === name)!;
  }

  async function click(name: string): Promise<void> {
    button(name).click();
    await render();
  }

  /** The one search waiting now; fails if there is none or more than one. */
  function request(): TestRequest {
    return http.expectOne((sent) => sent.url === PATH);
  }

  /** The query as the server reads it, so a wrongly encoded date would show. */
  function sentParams(sent: TestRequest): Record<string, string> {
    const address = new URL(sent.request.urlWithParams, 'http://localhost');
    return Object.fromEntries(address.searchParams);
  }

  async function answer(result: DetectionPage): Promise<void> {
    request().flush(result);
    await render();
  }

  function pins(): number {
    return fixture.nativeElement.querySelectorAll('.map path.pin').length;
  }

  function plates(): string[] {
    const cells: HTMLElement[] = [...fixture.nativeElement.querySelectorAll('tbody .plate')];
    return cells.map((cell) => cell.textContent!.trim());
  }

  describe('plate suggestions', () => {
    // Not all timers: the rendering of Angular waits for real ones.
    beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }));
    afterEach(() => vi.useRealTimers());

    /** Types a text and waits as long as given before the next one. */
    async function type(text: string, milliseconds = 250): Promise<void> {
      fill('plate', text);
      await vi.advanceTimersByTimeAsync(milliseconds);
    }

    function suggestionRequest(): TestRequest {
      return http.expectOne((sent) => sent.url === SUGGESTIONS_PATH);
    }

    async function suggest(...found: string[]): Promise<void> {
      suggestionRequest().flush({ items: found.map((plate) => ({ plate })) });
      await render();
    }

    function options(): HTMLElement[] {
      return [...fixture.nativeElement.querySelectorAll('[role="option"]')];
    }

    function suggestions(): string[] {
      return options().map((option) => option.textContent!.trim());
    }

    it('puts the chosen plate in the form, and the search waits for the button', async () => {
      await type('SJ');
      await suggest('SJZ1232');
      options()[0].click();
      await render();
      http.expectNone((sent) => sent.url === PATH);

      await click('Search');
      expect(sentParams(request())['plate']).toBe('SJZ1232');
    });

    it('asks once, when the typing stops, and offers the plates in the given order', async () => {
      await type('s', 100);
      await type('sj', 100);
      await type('sj z', 249);
      http.expectNone((sent) => sent.url === SUGGESTIONS_PATH);

      await vi.advanceTimersByTimeAsync(1);
      const sent = suggestionRequest();
      expect(sentParams(sent)).toEqual({ q: 'SJZ', limit: '10' });
      sent.flush({ items: [{ plate: 'SJZ1232' }, { plate: 'SJZ0001' }] });
      await render();
      expect(suggestions()).toEqual(['SJZ1232', 'SJZ0001']);
    });

    it('asks for nothing until two characters are typed, and clears the old plates', async () => {
      await type('SJ');
      await suggest('SJZ1232');
      await type('S');
      await render();

      http.expectNone((sent) => sent.url === SUGGESTIONS_PATH);
      expect(suggestions()).toEqual([]);
    });

    it('cancels the request for the older text', async () => {
      await type('SJ');
      const older = suggestionRequest();
      await type('SG');

      expect(older.cancelled).toBe(true);
      await suggest('SG1001A');
      expect(suggestions()).toEqual(['SG1001A']);
    });

    it('stays quiet after an error, and the next text gets its plates', async () => {
      await type('SJ');
      suggestionRequest().flush({}, { status: 503, statusText: 'x' });
      await render();
      expect(TestBed.inject(NotificationService).notice()).toBeNull();

      await type('SG');
      await suggest('SG1001A');
      expect(suggestions()).toEqual(['SG1001A']);
    });
  });

  it('asks for the plate in capitals without spaces and the time range, newest first', async () => {
    fill('plate', ' sg 810aj ');
    fill('from', '2026-12-06T10:00');
    fill('to', '2026-12-07T10:00');
    await click('Search');

    expect(sentParams(request())).toEqual({
      plate: 'SG810AJ',
      from: new Date('2026-12-06T10:00').toISOString(),
      to: new Date('2026-12-07T10:00').toISOString(),
      page: '0',
      size: '50',
      sort: 'DETECTED_AT',
      direction: 'DESC',
    });
  });

  describe('opened with a search in the address', () => {
    async function open(query: Record<string, string>): Promise<void> {
      address = query;
      fixture = TestBed.createComponent(SearchPage);
      await render();
    }

    function field(id: string): string {
      return fixture.nativeElement.querySelector(`#${id}`).value;
    }

    it('fills the form and searches right away, newest first', async () => {
      await open({
        plate: 'WA10234',
        from: '2026-11-17T12:00:00.000Z',
        to: '2026-12-17T12:00:00.000Z',
      });

      expect(sentParams(request())).toEqual({
        plate: 'WA10234',
        from: '2026-11-17T12:00:00.000Z',
        to: '2026-12-17T12:00:00.000Z',
        page: '0',
        size: '50',
        sort: 'DETECTED_AT',
        direction: 'DESC',
      });
      expect(field('plate')).toBe('WA10234');
      // The local time of the browser, as the field shows it.
      expect(new Date(field('from')).toISOString()).toBe('2026-11-17T12:00:00.000Z');
      expect(new Date(field('to')).toISOString()).toBe('2026-12-17T12:00:00.000Z');
    });

    it('skips a value it cannot read and searches with the rest', async () => {
      await open({ plate: 'WA-1!', from: 'yesterday', to: '2026-12-17T12:00:00.000Z' });

      expect(sentParams(request())).toEqual({
        to: '2026-12-17T12:00:00.000Z',
        page: '0',
        size: '50',
        sort: 'DETECTED_AT',
        direction: 'DESC',
      });
      expect(field('plate')).toBe('');
      expect(field('from')).toBe('');
    });

    it('waits for the search when nothing in the address can be read', async () => {
      await open({ plate: '!', from: 'soon' });

      http.expectNone((sent) => sent.url === PATH);
      expect(text()).toContain('Search by plate, by time or by both.');
    });
  });

  it('leaves empty fields out of the search', async () => {
    http.expectNone((sent) => sent.url === PATH);
    fill('plate', '  ');
    await click('Search');

    expect(Object.keys(sentParams(request()))).toEqual(['page', 'size', 'sort', 'direction']);
  });

  it.each([
    ['a wrong plate', () => fill('plate', 'SG-810'), '2 to 10 letters and digits'],
    [
      '"To" not after "From"',
      () => {
        fill('from', '2026-12-06T10:00');
        fill('to', '2026-12-06T10:00');
      },
      'must be later than',
    ],
    [
      'a date typed only in part',
      () => {
        // The browser gives such a field an empty value and marks it as invalid.
        const field: HTMLInputElement = fixture.nativeElement.querySelector('#from');
        field.setCustomValidity('incomplete');
      },
      'Enter the whole date and time',
    ],
  ])('sends nothing for %s and says why', async (_, change, message) => {
    change();
    await click('Search');

    http.expectNone((sent) => sent.url === PATH);
    expect(text()).toContain(message);
  });

  it('lists the detections with the date and the number of all results', async () => {
    await click('Search');
    expect(text()).toContain('Loading');
    await answer(pageOf(['AAA111', 'BBB222']));

    expect(text()).not.toContain('Loading');
    expect(text()).toContain('Detections: 120');
    expect(plates()).toEqual(['AAA111', 'BBB222']);
    expect(text()).toContain('Dec 6, 2026');
    expect(button('Next')).toBeUndefined();
  });

  it('turns the pages of the last search, whatever is typed in the meantime', async () => {
    fill('plate', 'SG810AJ');
    await click('Search');
    await answer(pageOf(['AAA111'], 0, 2));
    expect(button('Previous').disabled).toBe(true);

    fill('plate', 'OTHER1');
    await click('Next');
    const next = request();
    expect(sentParams(next)).toMatchObject({ plate: 'SG810AJ', page: '1' });
    next.flush(pageOf(['BBB222'], 1, 2));
    await render();

    expect(plates()).toEqual(['BBB222']);
    expect(text()).toContain('Page 2 of 2');
    expect(button('Next').disabled).toBe(true);

    await click('Search');
    expect(sentParams(request())).toMatchObject({ plate: 'OTHER1', page: '0' });
  });

  it('drops the earlier search and its results when a new one starts', async () => {
    await click('Search');
    await answer(pageOf(['AAA111']));
    await click('Search');
    const slow = request();
    expect(plates()).toEqual([]);

    await click('Search');
    expect(slow.cancelled).toBe(true);
    await answer(pageOf(['BBB222']));
    expect(plates()).toEqual(['BBB222']);
  });

  it('says so when nothing matches', async () => {
    await click('Search');
    await answer({ items: [], page: { page: 0, size: 50, totalElements: 0, totalPages: 0 } });

    expect(text()).toContain('No detections match this search.');
  });

  it('asks for the same page again after an error, and tells about the error once', async () => {
    await click('Search');
    await answer(pageOf(['AAA111'], 0, 2));
    await click('Next');
    request().flush({}, { status: 503, statusText: 'x' });
    await render();

    expect(TestBed.inject(NotificationService).notice()).not.toBeNull();
    expect(text()).not.toContain('The search could not be done.');
    expect(plates()).toEqual([]);

    await click('Try again');
    expect(sentParams(request())['page']).toBe('1');
  });

  it('shows its own message for an error the interceptor does not show', async () => {
    await click('Search');
    request().flush({ code: 'VALIDATION_FAILED' }, { status: 400, statusText: 'x' });
    await render();

    expect(text()).toContain('The search could not be done.');
  });

  it('draws a pin for each detection of the page, and only for this page', async () => {
    await click('Search');
    await answer(pageOf(['AAA111', 'BBB222', 'CCC333'], 0, 2));
    expect(pins()).toBe(3);

    await click('Next');
    await answer(pageOf(['DDD444'], 1, 2));
    expect(pins()).toBe(1);

    await click('Search');
    await answer({ items: [], page: { page: 0, size: 50, totalElements: 0, totalPages: 0 } });
    expect(pins()).toBe(0);
    expect(fixture.nativeElement.querySelector('.map')).not.toBeNull();
  });

  it('moves the map so that all pins of the page fit', async () => {
    const fitBounds = vi.spyOn(L.Map.prototype, 'fitBounds');
    const south = detection('AAA111');
    const north = { ...detection('BBB222'), position: { lat: 52.23, lon: 21.01 } };
    await click('Search');
    await answer({ ...pageOf([]), items: [south, north] });

    const bounds = fitBounds.mock.lastCall![0] as L.LatLngBounds;
    expect(bounds.toBBoxString()).toBe('18.6754,50.2885,21.01,52.23');
  });

  it('opens the pin of a plate picked in the list, and its details from there', async () => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    await click('Search');
    await answer(pageOf(['AAA111', 'BBB222']));
    fixture.nativeElement.querySelector('[aria-label="Show BBB222 on the map"]').click();
    await render();
    const popup = fixture.nativeElement.querySelector('.leaflet-popup-content');
    expect(popup.querySelector('strong').textContent).toBe('BBB222');

    popup.querySelector('button').click();
    await render();
    expect(fixture.nativeElement.querySelector('dialog h2').textContent).toBe('BBB222');
    http.match((sent) => sent.url.startsWith('/api/v1/detections/'));
  });

  it('opens the details of the picked detection and closes them', async () => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    HTMLDialogElement.prototype.close = function () {
      this.dispatchEvent(new Event('close'));
    };
    await click('Search');
    await answer(pageOf(['AAA111', 'BBB222']));
    fixture.nativeElement.querySelector('[aria-label="Details of BBB222"]').click();
    await render();

    const dialog = () => fixture.nativeElement.querySelector('dialog');
    expect(dialog().querySelector('h2').textContent).toBe('BBB222');
    // The content of the window is tested with the live feed.
    http.match((sent) => sent.url.startsWith('/api/v1/detections/'));

    dialog().querySelector('.close').click();
    await render();
    expect(dialog()).toBeNull();
  });
});
