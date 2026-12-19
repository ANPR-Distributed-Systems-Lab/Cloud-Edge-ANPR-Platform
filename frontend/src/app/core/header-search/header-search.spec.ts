import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideApi } from '../../api/generated/operations';
import { SearchPage } from '../../features/search/pages/search-page/search-page';
import { App } from '../../app';
import { errorInterceptor } from '../error.interceptor';
import { NotificationService } from '../notification.service';

const PATH = '/api/v1/detections/search';
const SUGGESTIONS_PATH = '/api/v1/detections/plate-suggestions';

@Component({ template: '' })
class OtherPage {}

describe('HeaderSearch', () => {
  let fixture: ComponentFixture<App>;
  let http: HttpTestingController;
  let router: Router;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        provideApi(''),
        provideRouter([
          { path: 'other', component: OtherPage },
          { path: 'search', component: SearchPage },
        ]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(App);
    await router.navigateByUrl('/other');
    await render();
  });

  afterEach(() => {
    // Filling the form of the page asks for suggestions too, after a delay.
    http.match((sent) => sent.url === SUGGESTIONS_PATH);
    http.verify();
  });

  async function render(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function field(selector = 'app-header-search input'): HTMLInputElement {
    return fixture.nativeElement.querySelector(selector);
  }

  function type(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  async function enter(plate: string): Promise<void> {
    type(field(), plate);
    field().form!.dispatchEvent(new Event('submit', { cancelable: true }));
    await render();
  }

  /** The one search waiting now; fails if there is none or more than one. */
  function request(): TestRequest {
    return http.expectOne((sent) => sent.url === PATH);
  }

  it('opens the plate search from another page and searches once, at any time', async () => {
    await enter(' sg 810aj ');

    expect(router.url).toBe('/search?plate=SG810AJ');
    const params = request().request.params;
    expect(params.get('plate')).toBe('SG810AJ');
    expect(params.has('from')).toBe(false);
    expect(params.has('to')).toBe(false);
    expect(field('#plate').value).toBe('SG810AJ');
  });

  describe('plate suggestions', () => {
    // Not all timers: the rendering of Angular waits for real ones.
    beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }));
    afterEach(() => vi.useRealTimers());

    async function typeAndWait(text: string): Promise<void> {
      type(field(), text);
      await vi.advanceTimersByTimeAsync(250);
    }

    function options(): HTMLElement[] {
      return [...fixture.nativeElement.querySelectorAll('[role="option"]')];
    }

    function suggestions(): string[] {
      return options().map((option) => option.textContent!.trim());
    }

    it('offers the plates that start with the typed text and searches for the chosen one', async () => {
      await typeAndWait('sj z');
      const sent = http.expectOne((found) => found.url === SUGGESTIONS_PATH);
      expect(sent.request.params.get('q')).toBe('SJZ');
      sent.flush({ items: [{ plate: 'SJZ1232' }, { plate: 'SJZ0001' }] });
      await render();

      expect(suggestions()).toEqual(['SJZ1232', 'SJZ0001']);

      options()[1].click();
      await render();
      expect(router.url).toBe('/search?plate=SJZ0001');
      expect(request().request.params.get('plate')).toBe('SJZ0001');
    });

    it('asks for nothing after one character', async () => {
      await typeAndWait('S');

      http.expectNone((sent) => sent.url === SUGGESTIONS_PATH);
      expect(suggestions()).toEqual([]);
    });

    it('stays quiet after an error, and Enter still searches', async () => {
      await typeAndWait('SJ');
      http
        .expectOne((sent) => sent.url === SUGGESTIONS_PATH)
        .flush({}, { status: 503, statusText: 'x' });
      await render();
      expect(TestBed.inject(NotificationService).notice()).toBeNull();

      await enter('SJZ1232');
      expect(request().request.params.get('plate')).toBe('SJZ1232');
    });
  });

  it('is hidden on the plate search, which has its own field, and back on other pages', async () => {
    expect(field()).not.toBeNull();

    for (const address of ['/search', '/search?plate=SG810AJ']) {
      await router.navigateByUrl(address);
      await render();
      expect(field()).toBeNull();
    }

    await router.navigateByUrl('/other');
    await render();
    expect(field()).not.toBeNull();
  });

  it.each(['', 'SG-810'])(
    'stays on the page for the wrong plate "%s" and says why',
    async (plate) => {
      await enter(plate);

      expect(router.url).toBe('/other');
      expect(field().getAttribute('aria-invalid')).toBe('true');
      expect(fixture.nativeElement.textContent).toContain('Enter 2 to 10 letters and digits.');

      type(field(), 'SG');
      await render();
      expect(field().getAttribute('aria-invalid')).toBe('false');
    },
  );
});
