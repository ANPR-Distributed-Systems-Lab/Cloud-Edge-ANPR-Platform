import { formatDate } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { LOCALE_ID } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FrequentPlate, FrequentPlatePage, provideApi } from '../../../../api/generated/operations';
import { errorInterceptor } from '../../../../core/error.interceptor';
import { APP_LOCALE } from '../../../../core/locale';
import { NotificationService } from '../../../../core/notification.service';
import { FrequentPage } from './frequent-page';

const PATH = '/api/v1/detections/frequent-plates';
// On a whole minute, so the form shows exactly this time.
const NOW = new Date('2026-12-17T12:00:00Z');

function plate(name: string, alertId: string | null = null): FrequentPlate {
  return {
    plate: name,
    alertId,
    encounters: 12,
    days: 9,
    detections: 57,
    firstSeenAt: '2026-11-03T07:42:00Z',
    lastSeenAt: '2026-12-02T08:11:00Z',
  };
}

function pageOf(plates: FrequentPlate[], page = 0, totalPages = 1): FrequentPlatePage {
  return { items: plates, page: { page, size: 20, totalElements: 120, totalPages } };
}

/** A datetime-local value in ISO, as the browser of the test reads it. */
function iso(local: string): string {
  return new Date(local).toISOString();
}

describe('FrequentPage', () => {
  let fixture: ComponentFixture<FrequentPage>;
  let http: HttpTestingController;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    TestBed.configureTestingModule({
      imports: [FrequentPage],
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        provideApi(''),
        provideRouter([]),
        { provide: LOCALE_ID, useValue: APP_LOCALE },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(FrequentPage);
    await render();
  });

  afterEach(() => {
    vi.useRealTimers();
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
    input.dispatchEvent(new Event('input'));
  }

  function button(name: string): HTMLButtonElement {
    const buttons: HTMLButtonElement[] = [...fixture.nativeElement.querySelectorAll('button')];
    return buttons.find((candidate) => candidate.textContent!.trim() === name)!;
  }

  function field(id: string): string {
    return fixture.nativeElement.querySelector(`#${id}`).value;
  }

  async function click(name: string): Promise<void> {
    button(name).click();
    await render();
  }

  /** The text of the page bar, with its line breaks as single spaces. */
  function pagesText(): string {
    return fixture.nativeElement.querySelector('.pages').textContent.replace(/\s+/g, ' ');
  }

  /** The one request waiting now; fails if there is none or more than one. */
  function request(): TestRequest {
    return http.expectOne((sent) => sent.url === PATH);
  }

  /** The query as the server reads it, so a wrongly encoded date would show. */
  function sentParams(sent: TestRequest): Record<string, string> {
    const address = new URL(sent.request.urlWithParams, 'http://localhost');
    return Object.fromEntries(address.searchParams);
  }

  async function answer(result: FrequentPlatePage): Promise<void> {
    request().flush(result);
    await render();
  }

  function plates(): string[] {
    const cells: HTMLElement[] = [...fixture.nativeElement.querySelectorAll('tbody .plate')];
    return cells.map((cell) => cell.textContent!.trim());
  }

  function sorting(name: string): string | null {
    const headers: HTMLElement[] = [...fixture.nativeElement.querySelectorAll('thead th')];
    return headers.find((header) => header.textContent!.trim() === name)!.getAttribute('aria-sort');
  }

  it('opens with the last 30 days, the most encounters first', () => {
    expect(sentParams(request())).toEqual({
      from: '2026-11-17T12:00:00.000Z',
      to: '2026-12-17T12:00:00.000Z',
      page: '0',
      size: '20',
      sort: 'ENCOUNTERS',
      minEncounters: '1',
    });
  });

  it('explains what an encounter is before the first answer', () => {
    request();

    const hint = fixture.nativeElement.querySelector('.hint').textContent.replace(/\s+/g, ' ');
    expect(hint).toContain('An encounter is one meeting with a vehicle');
    expect(hint).toContain('up to 60 minutes apart');
  });

  it('opens the form with exactly the range of the first list', async () => {
    request();
    // In the middle of a minute: the form shows whole minutes, so the list must start from one too.
    vi.setSystemTime(new Date('2026-12-17T12:34:42.500Z'));
    fixture = TestBed.createComponent(FrequentPage);
    await render();

    const sent = sentParams(request());
    expect(sent['to']).toBe('2026-12-17T12:34:00.000Z');
    expect(sent['from']).toBe('2026-11-17T12:34:00.000Z');
    expect(iso(field('from'))).toBe(sent['from']);
    expect(iso(field('to'))).toBe(sent['to']);
  });

  it('shows each plate with its counts, its dates and the mark of a wanted one', async () => {
    await answer(pageOf([plate('WA10234', 'alert-1'), plate('SG4821K')]));

    expect(plates()).toEqual(['WA10234', 'SG4821K']);
    const rows: HTMLElement[] = [...fixture.nativeElement.querySelectorAll('tbody tr')];
    expect(rows.map((row) => row.classList.contains('wanted'))).toEqual([true, false]);
    expect(rows[0].querySelector('.badge')?.textContent).toBe('Wanted');
    expect(rows[1].querySelector('.badge')).toBeNull();
    const cells = [...rows[0].querySelectorAll('td')].map((cell) => cell.textContent!.trim());
    expect(cells).toEqual([
      '12',
      '9',
      '57',
      formatDate('2026-11-03T07:42:00Z', 'd MMM y, HH:mm', APP_LOCALE),
      formatDate('2026-12-02T08:11:00Z', 'd MMM y, HH:mm', APP_LOCALE),
    ]);
    expect(text()).toContain('Plates: 120');
  });

  it('sorts by the column clicked, from the first page, and marks it', async () => {
    await answer(pageOf([plate('WA10234')], 0, 3));
    await click('Next');
    await answer(pageOf([plate('SG4821K')], 1, 3));

    await click('Days');
    const sorted = request();
    expect(sentParams(sorted)['sort']).toBe('DAYS');
    expect(sentParams(sorted)['page']).toBe('0');
    sorted.flush(pageOf([plate('WA10234')]));
    await render();
    expect(sorting('Days')).toBe('descending');
    expect(sorting('Encounters')).toBe('none');

    await click('Last seen');
    expect(sentParams(request())['sort']).toBe('LAST_SEEN');
  });

  it('asks for the next page with the same range and order', async () => {
    await answer(pageOf([plate('WA10234')], 0, 3));
    await click('Days');
    await answer(pageOf([plate('WA10234')], 0, 3));
    // A change in the form that was not shown yet does not move the pages.
    fill('from', '2026-12-01T10:00');

    await click('Next');
    expect(sentParams(request())).toEqual({
      from: '2026-11-17T12:00:00.000Z',
      to: '2026-12-17T12:00:00.000Z',
      page: '1',
      size: '20',
      sort: 'DAYS',
      minEncounters: '1',
    });
  });

  it('sends a new range from the first page', async () => {
    await answer(pageOf([plate('WA10234')]));
    fill('from', '2026-12-01T10:00');
    fill('to', '2027-03-01T10:00');

    await click('Show');
    expect(sentParams(request())).toEqual({
      from: iso('2026-12-01T10:00'),
      to: iso('2027-03-01T10:00'),
      page: '0',
      size: '20',
      sort: 'ENCOUNTERS',
      minEncounters: '1',
    });
  });

  it('sends the fewest encounters asked for from the first page and keeps it on the next', async () => {
    await answer(pageOf([plate('WA10234')], 0, 3));
    await click('Next');
    await answer(pageOf([plate('SG4821K')], 1, 3));

    fill('min-encounters', '3');
    await click('Show');
    const filtered = request();
    expect(sentParams(filtered)['minEncounters']).toBe('3');
    expect(sentParams(filtered)['page']).toBe('0');
    filtered.flush(pageOf([plate('WA10234')], 0, 3));
    await render();

    // Changed but not shown yet: the pages keep the number of the list.
    fill('min-encounters', '5');
    await click('Next');
    expect(sentParams(request())['minEncounters']).toBe('3');
  });

  it.each(['0', '1001', '2.5', ''])('sends nothing for %j encounters', async (value) => {
    await answer(pageOf([plate('WA10234')]));

    fill('min-encounters', value);
    await click('Show');
    expect(text()).toContain('Enter a whole number from 1 to 1000.');
    http.expectNone((sent) => sent.url === PATH);
  });

  it('sends nothing while "To" is not after "From" or the range is over 90 days', async () => {
    await answer(pageOf([plate('WA10234')]));

    fill('from', '2026-12-10T10:00');
    fill('to', '2026-12-10T10:00');
    await click('Show');
    expect(text()).toContain('"To" must be later than "From".');

    fill('from', '2026-12-01T10:00');
    fill('to', '2027-03-01T10:01');
    await click('Show');
    expect(text()).toContain('The time range can be at most 90 days.');

    fill('to', '');
    await click('Show');
    expect(text()).toContain('Enter a date and time.');
    http.expectNone((sent) => sent.url === PATH);
  });

  it('tells which plates of how many the page shows', async () => {
    await answer(pageOf([plate('WA10234')], 0, 2));
    await click('Next');
    await answer({
      items: [plate('SG4821K'), plate('SJZ1232')],
      page: { page: 1, size: 20, totalElements: 22, totalPages: 2 },
    });

    expect(pagesText()).toContain('Plates 21–22 of 22 · Page 2 of 2');
    expect(button('Next').disabled).toBe(true);
    expect(button('Previous').disabled).toBe(false);
  });

  it('shows the pages also when all plates fit on one', async () => {
    await answer({
      items: [plate('WA10234')],
      page: { page: 0, size: 20, totalElements: 1, totalPages: 1 },
    });

    expect(pagesText()).toContain('Plates 1–1 of 1 · Page 1 of 1');
    expect(button('Previous').disabled).toBe(true);
    expect(button('Next').disabled).toBe(true);
  });

  it('links each plate to its detections in the range shown', async () => {
    await answer(pageOf([plate('WA10234')]));
    // Typed but not shown yet: the link keeps the range of the list.
    fill('from', '2026-12-01T10:00');
    await render();

    const link: HTMLAnchorElement = fixture.nativeElement.querySelector('tbody a.plate');
    const target = new URL(link.href);
    expect(target.pathname).toBe('/search');
    expect(Object.fromEntries(target.searchParams)).toEqual({
      plate: 'WA10234',
      from: '2026-11-17T12:00:00.000Z',
      to: '2026-12-17T12:00:00.000Z',
    });
  });

  it('says so when no plate was detected', async () => {
    await answer({ items: [], page: { page: 0, size: 20, totalElements: 0, totalPages: 0 } });

    expect(text()).toContain('No plates were detected in this time range.');
    expect(text()).not.toContain('No plate was met');
    expect(fixture.nativeElement.querySelector('table')).toBeNull();
  });

  it('says the minimum left out every plate when it did', async () => {
    await answer(pageOf([plate('WA10234')]));
    fill('min-encounters', '3');
    await click('Show');
    await answer({ items: [], page: { page: 0, size: 20, totalElements: 0, totalPages: 0 } });
    // Typed but not shown yet: the message keeps the number of the list.
    fill('min-encounters', '7');
    await render();

    expect(text()).toContain('No plate was met at least 3 times in this time range.');
    expect(text()).not.toContain('No plates were detected');
  });

  it('leaves a server error to the global message and offers to try again', async () => {
    request().flush({}, { status: 500, statusText: 'x' });
    await render();

    expect(TestBed.inject(NotificationService).notice()).not.toBeNull();
    expect(text()).not.toContain('The list could not be loaded.');

    await click('Try again');
    expect(sentParams(request())['page']).toBe('0');
  });

  it('shows its own message for an error the interceptor does not show', async () => {
    request().flush({ code: 'VALIDATION_FAILED' }, { status: 400, statusText: 'x' });
    await render();

    expect(text()).toContain('The list could not be loaded.');
  });

  it('drops a slower earlier answer', async () => {
    await answer(pageOf([plate('WA10234')], 0, 3));
    await click('Next');
    const slow = request();
    await click('Days');

    expect(slow.cancelled).toBe(true);
    await answer(pageOf([plate('SG4821K')]));
    expect(plates()).toEqual(['SG4821K']);
  });
});
