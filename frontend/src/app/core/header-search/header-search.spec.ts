import { provideHttpClient } from '@angular/common/http';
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

const PATH = '/api/v1/detections/search';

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
        provideHttpClient(),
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
    http.match((sent) => sent.url.endsWith('/plate-suggestions'));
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
    input.dispatchEvent(new Event('input'));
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
