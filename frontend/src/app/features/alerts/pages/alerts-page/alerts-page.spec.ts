import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AlertPage, AlertResponse, provideApi } from '../../../../api/generated/operations';
import { errorInterceptor } from '../../../../core/error.interceptor';
import { NotificationService } from '../../../../core/notification.service';
import { AlertsPage } from './alerts-page';

const URL = '/api/v1/alerts';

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
});
