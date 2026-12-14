import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  AlertPage,
  AlertResponse,
  DetectionPage,
  DetectionResponse,
  provideApi,
} from '../../../../api/generated/operations';
import { errorInterceptor } from '../../../../core/error.interceptor';
import { NotificationService } from '../../../../core/notification.service';
import { AlertsPage } from './alerts-page';

const URL = '/api/v1/alerts';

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

function alert(plate: string, changes: Partial<AlertResponse> = {}): AlertResponse {
  return {
    alertId: `id-${plate}`,
    plate,
    alertText: 'Stolen, black VW',
    createdAt: '2026-12-10T10:00:00Z',
    lastDetectedAt: null,
    version: 0,
    ...changes,
  };
}

function pageOf(items: AlertResponse[], page = 0, totalPages = 1): AlertPage {
  return { items, page: { page, size: 20, totalElements: items.length, totalPages } };
}

describe('AlertsPage', () => {
  let fixture: ComponentFixture<AlertsPage>;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AlertsPage],
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        provideApi(''),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AlertsPage);
  });

  afterEach(() => http.verify());

  async function render(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function text(): string {
    return fixture.nativeElement.textContent;
  }

  /** The one list request waiting now; fails if there is none or more than one. */
  function listRequest(): TestRequest {
    return http.expectOne((request) => request.url === URL);
  }

  async function answer(list: AlertPage): Promise<void> {
    listRequest().flush(list);
    await render();
  }

  function button(name: string): HTMLButtonElement {
    const buttons: HTMLButtonElement[] = [...fixture.nativeElement.querySelectorAll('button')];
    const found = buttons.find((candidate) => candidate.textContent?.trim() === name);
    if (!found) {
      throw new Error(`No button "${name}"`);
    }
    return found;
  }

  function cells(): string[] {
    const row: HTMLElement = fixture.nativeElement.querySelector('tbody tr');
    return [...row.children].map((cell) => cell.textContent?.trim() ?? '');
  }

  function sortOf(column: string): string | null {
    return button(column).closest('th')!.getAttribute('aria-sort');
  }

  it('asks for the first page, newest first', () => {
    const params = listRequest().request.params;
    expect(params.get('page')).toBe('0');
    expect(params.get('size')).toBe('20');
    expect(params.get('sort')).toBe('CREATED_AT');
    expect(params.get('direction')).toBe('DESC');
  });

  it('shows the plate, the description and when the alert was last triggered', async () => {
    await answer(pageOf([alert('SG810AJ', { lastDetectedAt: '2026-12-06T14:21:00Z' })]));

    const [plate, description, created, lastTriggered] = cells();
    expect(plate).toBe('SG810AJ');
    expect(description).toBe('Stolen, black VW');
    expect(created).toContain('Dec 10, 2026');
    expect(lastTriggered).toContain('Dec 6, 2026');
  });

  it('shows an alert without a description that was never triggered', async () => {
    await answer(pageOf([alert('WA1234', { alertText: null })]));

    expect(cells()[1]).toBe('–');
    expect(cells()[3]).toBe('Never');
  });

  it('sorts by another column, and turns the order around on the second click', async () => {
    await answer(pageOf([alert('SG810AJ')]));
    expect(sortOf('Created')).toBe('descending');

    button('Last triggered').click();
    const first = listRequest();
    expect(first.request.params.get('sort')).toBe('LAST_DETECTED_AT');
    expect(first.request.params.get('direction')).toBe('DESC');
    first.flush(pageOf([alert('SG810AJ')]));
    await render();
    expect(sortOf('Last triggered')).toBe('descending');
    expect(sortOf('Created')).toBe('none');

    button('Last triggered').click();
    const second = listRequest();
    expect(second.request.params.get('sort')).toBe('LAST_DETECTED_AT');
    expect(second.request.params.get('direction')).toBe('ASC');
    second.flush(pageOf([alert('SG810AJ')]));
    await render();
    expect(sortOf('Last triggered')).toBe('ascending');
  });

  it('moves between the pages and stops at both ends', async () => {
    await answer(pageOf([alert('SG810AJ')], 0, 2));
    expect(text()).toContain('Page 1 of 2');
    expect(button('Previous').disabled).toBe(true);

    button('Next').click();
    const request = listRequest();
    expect(request.request.params.get('page')).toBe('1');
    request.flush(pageOf([alert('WA1234')], 1, 2));
    await render();

    expect(text()).toContain('Page 2 of 2');
    expect(text()).toContain('WA1234');
    expect(button('Next').disabled).toBe(true);
    expect(button('Previous').disabled).toBe(false);
  });

  it('goes back to the first page when the order changes', async () => {
    await answer(pageOf([alert('SG810AJ')], 0, 2));
    button('Next').click();
    await answer(pageOf([alert('WA1234')], 1, 2));

    button('Created').click();

    expect(listRequest().request.params.get('page')).toBe('0');
  });

  it('drops the answer to an earlier question', async () => {
    await answer(pageOf([alert('SG810AJ')]));
    button('Created').click();
    const earlier = listRequest();

    button('Last triggered').click();

    expect(earlier.cancelled).toBe(true);
    await answer(pageOf([alert('WA1234')]));
    expect(text()).toContain('WA1234');
  });

  it('says that there are no alerts', async () => {
    await answer(pageOf([], 0, 0));

    expect(text()).toContain('No alerts yet.');
    expect(fixture.nativeElement.querySelector('table')).toBeNull();
  });

  it('loads the same page again after a refused request', async () => {
    await answer(pageOf([alert('SG810AJ')], 0, 2));
    button('Next').click();
    listRequest().flush({ code: 'INVALID_REQUEST' }, { status: 400, statusText: 'x' });
    await render();
    expect(text()).toContain('The alerts could not be loaded.');

    button('Try again').click();
    const retry = listRequest();
    expect(retry.request.params.get('page')).toBe('1');
    retry.flush(pageOf([alert('WA1234')], 1, 2));
    await render();
    expect(text()).toContain('WA1234');
    expect(text()).not.toContain('The alerts could not be loaded.');
  });

  it('leaves the message about a lost connection to the error interceptor', async () => {
    listRequest().error(new ProgressEvent('error'));
    await render();

    expect(TestBed.inject(NotificationService).notice()?.kind).toBe('error');
    expect(text()).not.toContain('The alerts could not be loaded.');
    expect(button('Try again')).toBeTruthy();
  });

  describe('searching by plate', () => {
    beforeEach(async () => {
      await answer(pageOf([alert('SG810AJ')], 0, 2));
    });

    afterEach(() => vi.useRealTimers());

    function type(value: string): void {
      const input: HTMLInputElement = fixture.nativeElement.querySelector('#search');
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }

    /** The clock is fake only while typing: rendering afterwards needs the real one. */
    async function searchFor(value: string): Promise<void> {
      vi.useFakeTimers();
      type(value);
      await vi.advanceTimersByTimeAsync(250);
      // The search schedules a render on the fake clock; it has to run before that clock is gone.
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
    }

    function plateOf(request: TestRequest): string | null {
      return request.request.params.get('plate');
    }

    it('asks once the typing pauses, in capitals and without spaces', async () => {
      vi.useFakeTimers();
      type('w');
      await vi.advanceTimersByTimeAsync(200);
      type('wa-1 ');
      await vi.advanceTimersByTimeAsync(200);
      http.expectNone((request) => request.url === URL);

      await vi.advanceTimersByTimeAsync(50);
      expect(plateOf(listRequest())).toBe('WA1');
    });

    it('does not ask again when only a space is added', async () => {
      await searchFor('WA');
      listRequest().flush(pageOf([alert('WA1234')]));

      await searchFor('WA ');

      http.expectNone((request) => request.url === URL);
    });

    it('starts from the first page', async () => {
      button('Next').click();
      await answer(pageOf([alert('KR5555X')], 1, 2));

      await searchFor('WA');

      expect(listRequest().request.params.get('page')).toBe('0');
    });

    it('keeps the search when the order or the page changes', async () => {
      await searchFor('WA');
      await answer(pageOf([alert('WA1234')], 0, 2));

      button('Last triggered').click();
      const sorted = listRequest();
      expect(plateOf(sorted)).toBe('WA');
      sorted.flush(pageOf([alert('WA1234')], 0, 2));
      await render();

      button('Next').click();
      expect(plateOf(listRequest())).toBe('WA');
    });

    it('says what was not found, and shows every alert again once cleared', async () => {
      await searchFor('zz');
      await answer(pageOf([], 0, 0));
      expect(text()).toContain('No alerts for plates starting with ZZ.');

      await searchFor('');
      const all = listRequest();
      expect(all.request.params.has('plate')).toBe(false);
      all.flush(pageOf([alert('SG810AJ')]));
      await render();
      expect(text()).toContain('SG810AJ');
    });

    it('is cleared by a new alert, which may not match it', async () => {
      await searchFor('WA');
      await answer(pageOf([alert('WA1234')]));
      button('Add alert').click();
      await render();
      const plate: HTMLInputElement = fixture.nativeElement.querySelector('#plate');
      plate.value = 'KR5555X';
      plate.dispatchEvent(new Event('input'));
      button('Add alert').click();
      http.expectOne({ method: 'POST', url: URL }).flush(alert('KR5555X'));

      expect(plateOf(listRequest())).toBeNull();
      expect(fixture.nativeElement.querySelector('#search').value).toBe('');
    });
  });

  describe('changing the description', () => {
    beforeEach(async () => {
      await answer(pageOf([alert('SG810AJ', { version: 3 }), alert('WA1234')]));
      edit('SG810AJ');
      await render();
    });

    function edit(plate: string): void {
      fixture.nativeElement.querySelector(`[aria-label="Edit ${plate}"]`).click();
    }

    function textarea(): HTMLTextAreaElement | null {
      return fixture.nativeElement.querySelector('app-alert-text-form textarea');
    }

    async function save(value: string): Promise<void> {
      textarea()!.value = value;
      textarea()!.dispatchEvent(new Event('input'));
      button('Save').click();
      await render();
    }

    function updateRequest(): TestRequest {
      return http.expectOne({ method: 'PUT', url: `${URL}/id-SG810AJ` });
    }

    async function refuse(status: number, code: string): Promise<void> {
      updateRequest().flush({ code }, { status, statusText: 'x' });
      await render();
    }

    it('starts with the current description and sends the new one with the version', async () => {
      expect(textarea()!.value).toBe('Stolen, black VW');

      await save(' Found ');

      expect(updateRequest().request.body).toEqual({ alertText: 'Found', version: 3 });
    });

    it('changes only the row, and the next change sends the new version', async () => {
      await save('Found');
      updateRequest().flush(alert('SG810AJ', { alertText: 'Found', version: 4 }));
      await render();

      expect(textarea()).toBeNull();
      expect(cells()[1]).toBe('Found');
      expect(text()).toContain('WA1234');
      expect(TestBed.inject(NotificationService).notice()?.text).toBe('Alert for SG810AJ saved.');

      edit('SG810AJ');
      await render();
      await save('Found again');
      expect(updateRequest().request.body.version).toBe(4);
    });

    it('leaves out a cleared description', async () => {
      await save('  ');
      const request = updateRequest();
      expect(JSON.parse(JSON.stringify(request.request.body))).toEqual({ version: 3 });
      request.flush(alert('SG810AJ', { alertText: null, version: 4 }));
      await render();

      expect(cells()[1]).toBe('–');
    });

    it('keeps the text after a conflict and offers the current list', async () => {
      await save('Found');
      await refuse(409, 'CONCURRENT_MODIFICATION');
      expect(text()).toContain('Someone else changed this alert. Your text was not saved.');
      expect(textarea()!.value).toBe('Found');

      button('Refresh the list').click();
      await answer(pageOf([alert('SG810AJ', { alertText: 'Theirs', version: 4 })]));
      expect(textarea()).toBeNull();
      expect(cells()[1]).toBe('Theirs');
    });

    it('says that the alert was deleted in the meantime', async () => {
      await save('Found');
      await refuse(404, 'ALERT_NOT_FOUND');

      expect(text()).toContain('This alert no longer exists.');
      expect(button('Refresh the list')).toBeTruthy();
    });

    it('refuses a description over 500 characters', async () => {
      await save('x'.repeat(501));

      http.expectNone({ method: 'PUT' });
      expect(text()).toContain('Use at most 500 characters.');
    });

    it('keeps the text when the connection is lost, so it can be saved again', async () => {
      await save('Found');
      updateRequest().error(new ProgressEvent('error'));
      await render();

      expect(textarea()!.value).toBe('Found');
      expect(text()).not.toContain('The description could not be saved.');
      button('Save').click();
      updateRequest();
    });

    it('shows its own message for another refusal', async () => {
      await save('Found');
      await refuse(400, 'VALIDATION_FAILED');

      expect(text()).toContain('The description could not be saved.');
    });

    it('closes on Cancel without sending anything', async () => {
      button('Cancel').click();
      await render();

      expect(textarea()).toBeNull();
      http.expectNone({ method: 'PUT' });
    });

    it('closes when the list is sorted', async () => {
      button('Created').click();
      await answer(pageOf([alert('SG810AJ')]));

      expect(textarea()).toBeNull();
      http.expectNone({ method: 'PUT' });
    });
  });

  describe('deleting an alert', () => {
    async function ask(plate: string): Promise<void> {
      fixture.nativeElement.querySelector(`[aria-label="Delete ${plate}"]`).click();
      await render();
    }

    async function confirm(): Promise<void> {
      fixture.nativeElement.querySelector('.danger').click();
      await render();
    }

    function deleteRequest(): TestRequest {
      return http.expectOne({ method: 'DELETE', url: `${URL}/id-SG810AJ` });
    }

    it('asks first and sends nothing until it is confirmed', async () => {
      await answer(pageOf([alert('SG810AJ'), alert('WA1234')]));

      await ask('SG810AJ');

      expect(text()).toContain('Delete SG810AJ?');
      http.expectNone({ method: 'DELETE' });
    });

    it('deletes the alert and reads the same page again', async () => {
      await answer(pageOf([alert('KR5555X')], 0, 2));
      button('Next').click();
      await answer(pageOf([alert('SG810AJ'), alert('WA1234')], 1, 2));

      await ask('SG810AJ');
      await confirm();
      deleteRequest().flush(null, { status: 204, statusText: 'No Content' });
      const reload = listRequest();
      expect(reload.request.params.get('page')).toBe('1');
      reload.flush(pageOf([alert('WA1234')], 1, 2));
      await render();

      expect(text()).not.toContain('SG810AJ');
      expect(text()).toContain('WA1234');
      expect(TestBed.inject(NotificationService).notice()).toEqual({
        kind: 'success',
        text: 'Alert for SG810AJ deleted.',
      });
    });

    it('goes back a page after the last alert of the last page', async () => {
      await answer(pageOf([alert('WA1234')], 0, 2));
      button('Next').click();
      await answer(pageOf([alert('SG810AJ')], 1, 2));

      await ask('SG810AJ');
      await confirm();
      deleteRequest().flush(null, { status: 204, statusText: 'No Content' });

      expect(listRequest().request.params.get('page')).toBe('0');
    });

    it('treats an alert someone else already deleted as deleted', async () => {
      await answer(pageOf([alert('SG810AJ'), alert('WA1234')]));

      await ask('SG810AJ');
      await confirm();
      deleteRequest().flush({ code: 'ALERT_NOT_FOUND' }, { status: 404, statusText: 'x' });
      await answer(pageOf([alert('WA1234')]));

      expect(text()).not.toContain('SG810AJ');
      expect(TestBed.inject(NotificationService).notice()?.kind).toBe('success');
    });

    it('keeps the alert when the connection is lost, so it can be tried again', async () => {
      await answer(pageOf([alert('SG810AJ')]));
      await ask('SG810AJ');
      await confirm();
      deleteRequest().error(new ProgressEvent('error'));
      await render();

      expect(text()).toContain('Delete SG810AJ?');
      expect(TestBed.inject(NotificationService).notice()?.text).toContain(
        'Cannot reach the server.',
      );
      await confirm();
      deleteRequest();
    });

    it('shows its own message for another refusal', async () => {
      await answer(pageOf([alert('SG810AJ')]));
      await ask('SG810AJ');
      await confirm();
      deleteRequest().flush({ code: 'INVALID_REQUEST' }, { status: 400, statusText: 'x' });

      expect(TestBed.inject(NotificationService).notice()).toEqual({
        kind: 'error',
        text: 'The alert could not be deleted.',
      });
    });

    it('closes the question on Cancel without sending anything', async () => {
      await answer(pageOf([alert('SG810AJ')]));
      await ask('SG810AJ');

      button('Cancel').click();
      await render();

      expect(text()).not.toContain('Delete SG810AJ?');
      http.expectNone({ method: 'DELETE' });
    });
  });

  describe('history of an alert', () => {
    const HISTORY_URL = '/api/v1/detections/search';

    function detection(id: string): DetectionResponse {
      return {
        detectionId: id,
        deviceId: 'device-1',
        plate: 'SG810AJ',
        detectedAt: '2026-12-06T14:21:00Z',
        position: { lat: 50.28885, lon: 18.65544 },
        ocrConfidence: 0.9,
        detectorConfidence: 0.9,
        imageUrl: `https://images.example/${id}.jpg`,
      };
    }

    function historyOf(items: DetectionResponse[], page = 0, totalPages = 1): DetectionPage {
      return { items, page: { page, size: 10, totalElements: items.length, totalPages } };
    }

    function historyRequest(): TestRequest {
      return http.expectOne((request) => request.url === HISTORY_URL);
    }

    async function open(plate: string): Promise<void> {
      button(plate).click();
      await render();
    }

    async function answerHistory(history: DetectionPage): Promise<void> {
      historyRequest().flush(history);
      await render();
    }

    function history(): HTMLElement | null {
      return fixture.nativeElement.querySelector('app-alert-history');
    }

    function clickInHistory(name: string): void {
      const buttons = [...history()!.querySelectorAll('button')];
      buttons.find((candidate) => candidate.textContent?.trim() === name)!.click();
    }

    beforeEach(async () => {
      await answer(pageOf([alert('SG810AJ'), alert('WA1234')]));
      http.expectNone((request) => request.url === HISTORY_URL);
    });

    it('asks for the exact plate, newest first, once it is opened', async () => {
      await open('SG810AJ');

      const params = historyRequest().request.params;
      expect(params.get('plate')).toBe('SG810AJ');
      expect(params.get('page')).toBe('0');
      expect(params.get('sort')).toBe('DETECTED_AT');
      expect(params.get('direction')).toBe('DESC');
      expect(button('SG810AJ').getAttribute('aria-expanded')).toBe('true');
    });

    it('shows when and where the plate was seen', async () => {
      await open('SG810AJ');
      await answerHistory(historyOf([detection('d1')]));

      expect(history()!.textContent).toContain('Dec 6, 2026');
      expect(history()!.textContent).toContain('50.28885');
      expect(history()!.textContent).toContain('18.65544');
    });

    it('opens the details of the detection, and the history stays after closing', async () => {
      stubDialog();
      await open('SG810AJ');
      await answerHistory(historyOf([detection('d1'), detection('d2')]));
      history()!.querySelectorAll<HTMLButtonElement>('tbody button')[1].click();
      await render();

      const dialog = () => history()!.querySelector('dialog');
      expect(dialog()!.open).toBe(true);
      // The window asks for a fresh photo link, as the one in the list expires.
      http.expectOne('/api/v1/detections/d2').flush({ ...detection('d2'), imageUrl: '/fresh.jpg' });
      await render();
      expect(dialog()!.querySelector('img')!.getAttribute('src')).toBe('/fresh.jpg');
      // The history of the plate in the window is tested with the live feed.
      http.match((request) => request.url === HISTORY_URL);

      dialog()!.querySelector<HTMLButtonElement>('.close')!.click();
      await render();
      expect(dialog()).toBeNull();
      expect(history()!.querySelectorAll('[aria-label^="Details from"]').length).toBe(2);
    });

    it('closes on the second click', async () => {
      await open('SG810AJ');
      await answerHistory(historyOf([detection('d1')]));

      await open('SG810AJ');

      expect(history()).toBeNull();
      expect(button('SG810AJ').getAttribute('aria-expanded')).toBe('false');
    });

    it('moves to another plate and drops the answer about the first one', async () => {
      await open('SG810AJ');
      const first = historyRequest();

      await open('WA1234');

      expect(first.cancelled).toBe(true);
      expect(historyRequest().request.params.get('plate')).toBe('WA1234');
      expect(fixture.nativeElement.querySelectorAll('app-alert-history').length).toBe(1);
    });

    it('turns the pages of the history and leaves the alert list alone', async () => {
      await open('SG810AJ');
      await answerHistory(historyOf([detection('d1')], 0, 2));

      clickInHistory('Next');
      const request = historyRequest();
      expect(request.request.params.get('page')).toBe('1');
      request.flush(historyOf([detection('d2')], 1, 2));
      await render();

      expect(history()!.textContent).toContain('Page 2 of 2');
      http.expectNone((other) => other.url === URL);
    });

    it('says that the plate has not been detected yet', async () => {
      await open('SG810AJ');
      await answerHistory(historyOf([], 0, 0));

      expect(history()!.textContent).toContain('This plate has not been detected yet.');
    });

    it('keeps the list when the history cannot be loaded, and tries again', async () => {
      await open('SG810AJ');
      historyRequest().flush({ code: 'INVALID_REQUEST' }, { status: 400, statusText: 'x' });
      await render();
      expect(history()!.textContent).toContain('The history could not be loaded.');
      expect(text()).toContain('WA1234');

      clickInHistory('Try again');
      await answerHistory(historyOf([detection('d1')]));
      expect(history()!.textContent).toContain('Dec 6, 2026');
    });

    it('leaves the message about a lost connection to the error interceptor', async () => {
      await open('SG810AJ');
      historyRequest().error(new ProgressEvent('error'));
      await render();

      expect(TestBed.inject(NotificationService).notice()?.kind).toBe('error');
      expect(history()!.textContent).not.toContain('The history could not be loaded.');
    });

    it('closes when the list is sorted', async () => {
      await open('SG810AJ');
      await answerHistory(historyOf([detection('d1')]));

      button('Created').click();
      await answer(pageOf([alert('SG810AJ')]));

      expect(history()).toBeNull();
    });
  });

  describe('adding an alert', () => {
    beforeEach(async () => {
      await answer(pageOf([alert('WA1234')]));
      // Another order than the default, so a test sees that adding goes back to the newest first.
      button('Last triggered').click();
      await answer(pageOf([alert('WA1234')]));
      button('Add alert').click();
      await render();
    });

    function field<T extends HTMLInputElement | HTMLTextAreaElement>(id: string): T {
      return fixture.nativeElement.querySelector(`#${id}`);
    }

    async function type(id: string, value: string): Promise<void> {
      field(id).value = value;
      field(id).dispatchEvent(new Event('input'));
      await render();
    }

    async function submit(): Promise<void> {
      button('Add alert').click();
      await render();
    }

    function createRequest(): TestRequest {
      return http.expectOne({ method: 'POST', url: URL });
    }

    function formIsOpen(): boolean {
      return fixture.nativeElement.querySelector('app-alert-form') !== null;
    }

    it('sends the plate in capitals without spaces and leaves out an empty description', async () => {
      await type('plate', ' sg 810aj ');
      await type('alert-text', '   ');
      await submit();

      expect(JSON.parse(JSON.stringify(createRequest().request.body))).toEqual({
        plate: 'SG810AJ',
      });
    });

    it('closes the form and shows the list from the newest alert', async () => {
      await type('plate', 'SG810AJ');
      await type('alert-text', ' Stolen ');
      await submit();
      const request = createRequest();
      expect(request.request.body.alertText).toBe('Stolen');
      request.flush(alert('SG810AJ'), { status: 201, statusText: 'Created' });
      await render();

      const reload = listRequest();
      expect(reload.request.params.get('page')).toBe('0');
      expect(reload.request.params.get('sort')).toBe('CREATED_AT');
      expect(reload.request.params.get('direction')).toBe('DESC');
      reload.flush(pageOf([alert('SG810AJ'), alert('WA1234')]));
      await render();

      expect(formIsOpen()).toBe(false);
      expect(cells()[0]).toBe('SG810AJ');
      expect(TestBed.inject(NotificationService).notice()).toEqual({
        kind: 'success',
        text: 'Alert for SG810AJ added.',
      });
    });

    it.each(['', 'A', 'SG-810AJ', 'ABCDEFGHIJK'])('refuses the plate "%s"', async (plate) => {
      await type('plate', plate);
      await submit();

      http.expectNone({ method: 'POST', url: URL });
      expect(text()).toContain('Enter 2 to 10 letters and digits');
      expect(field('plate').getAttribute('aria-invalid')).toBe('true');
    });

    it('refuses a description over 500 characters', async () => {
      await type('plate', 'SG810AJ');
      await type('alert-text', 'x'.repeat(501));
      await submit();

      http.expectNone({ method: 'POST', url: URL });
      expect(text()).toContain('Use at most 500 characters.');
    });

    it('says that the plate already has an alert until the plate is changed', async () => {
      await type('plate', 'WA1234');
      await submit();
      createRequest().flush(
        { code: 'ALERT_ALREADY_EXISTS' },
        { status: 409, statusText: 'Conflict' },
      );
      await render();
      expect(text()).toContain('An alert for this plate already exists.');

      await type('plate', 'WA12345');
      expect(text()).not.toContain('An alert for this plate already exists.');
      await submit();
      expect(createRequest().request.body.plate).toBe('WA12345');
    });

    it('keeps what was typed when the connection is lost, so it can be sent again', async () => {
      await type('plate', 'SG810AJ');
      await submit();
      createRequest().error(new ProgressEvent('error'));
      await render();

      expect(field('plate').value).toBe('SG810AJ');
      expect(TestBed.inject(NotificationService).notice()?.kind).toBe('error');
      expect(text()).not.toContain('The alert could not be added.');
      await submit();
      createRequest();
    });

    it('shows its own message for another refusal', async () => {
      await type('plate', 'SG810AJ');
      await submit();
      createRequest().flush({ code: 'INVALID_REQUEST' }, { status: 400, statusText: 'x' });
      await render();

      expect(text()).toContain('The alert could not be added.');
    });

    it('closes on Cancel without sending anything', async () => {
      await type('plate', 'SG810AJ');
      button('Cancel').click();
      await render();

      expect(formIsOpen()).toBe(false);
      http.expectNone({ method: 'POST', url: URL });
    });
  });
});
