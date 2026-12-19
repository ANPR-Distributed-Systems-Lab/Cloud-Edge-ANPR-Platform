import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideApi } from '../../api/generated/operations';
import { PlateSuggest } from './plate-suggest';

const SUGGESTIONS_PATH = '/api/v1/detections/plate-suggestions';

@Component({
  imports: [PlateSuggest],
  template: `
    <app-plate-suggest [field]="field" (picked)="picked.push($event)">
      <input #field (input)="values.push(field.value)" />
    </app-plate-suggest>
  `,
})
class TestForm {
  readonly picked: string[] = [];
  readonly values: string[] = [];
}

describe('PlateSuggest', () => {
  let fixture: ComponentFixture<TestForm>;
  let http: HttpTestingController;
  let field: HTMLInputElement;

  // Not all timers: the rendering of Angular waits for real ones.
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideApi('')],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TestForm);
    document.body.append(fixture.nativeElement);
    await render();
    field = fixture.nativeElement.querySelector('input');
    field.focus();
  });

  afterEach(() => {
    vi.useRealTimers();
    fixture.nativeElement.remove();
    http.verify();
  });

  async function render(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function type(text: string, milliseconds = 250): Promise<void> {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(milliseconds);
    await render();
  }

  async function answer(...plates: string[]): Promise<void> {
    http
      .expectOne((sent) => sent.url === SUGGESTIONS_PATH)
      .flush({ items: plates.map((plate) => ({ plate })) });
    await render();
  }

  /** Whether the browser may still act on the key, e.g. send the form on Enter. */
  async function press(key: string): Promise<boolean> {
    const left = field.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
    await render();
    return left;
  }

  function options(): HTMLElement[] {
    return [...fixture.nativeElement.querySelectorAll('[role="option"]')];
  }

  function plates(): string[] {
    return options().map((option) => option.textContent!.trim());
  }

  /** The option a screen reader reads, which is also the one marked on the screen. */
  function marked(): string | undefined {
    const id = field.getAttribute('aria-activedescendant');
    const option = options().find((candidate) => candidate.id === id);
    expect(options().filter((candidate) => candidate.ariaSelected === 'true')).toEqual(
      option ? [option] : [],
    );
    return option?.textContent!.trim();
  }

  it('shows the plates under the field, with the typed part set apart', async () => {
    expect(field.getAttribute('aria-expanded')).toBe('false');

    await type('s g');
    await answer('SG1001A', 'SG2002B');

    expect(plates()).toEqual(['SG1001A', 'SG2002B']);
    expect(options()[0].querySelector('strong')!.textContent).toBe('SG');
    expect(field.getAttribute('aria-expanded')).toBe('true');
    expect(field.getAttribute('aria-controls')).toBe(options()[0].parentElement!.id);
  });

  it('leaves out the old plates that do not match a newer text, before its answer', async () => {
    await type('SG');
    await answer('SG1001A', 'SG2002B');

    await type('SG2', 0);
    expect(plates()).toEqual(['SG2002B']);
    await type('S', 0);
    expect(plates()).toEqual([]);
  });

  it('marks the plates with the arrows and goes round at both ends', async () => {
    await type('SG');
    await answer('SG1001A', 'SG2002B');
    expect(marked()).toBeUndefined();

    for (const [key, plate] of [
      ['ArrowUp', 'SG2002B'],
      ['ArrowDown', 'SG1001A'],
      ['ArrowDown', 'SG2002B'],
      ['ArrowUp', 'SG1001A'],
      ['ArrowUp', 'SG2002B'],
    ]) {
      await press(key);
      expect(marked()).toBe(plate);
    }

    await type('SG2', 0);
    expect(marked()).toBeUndefined();
  });

  it('takes the marked plate on Enter and does not send the form', async () => {
    await type('SG');
    await answer('SG1001A', 'SG2002B');
    await press('ArrowDown');

    expect(await press('Enter')).toBe(false);
    expect(field.value).toBe('SG1001A');
    expect(fixture.componentInstance.values.at(-1)).toBe('SG1001A');
    expect(fixture.componentInstance.picked).toEqual(['SG1001A']);
    expect(plates()).toEqual([]);
  });

  it('leaves Enter to the form while no plate is marked, and a late answer stays hidden', async () => {
    await type('SG');
    expect(await press('Enter')).toBe(true);
    await answer('SG1001A');

    expect(plates()).toEqual([]);
    expect(fixture.componentInstance.picked).toEqual([]);
  });

  it('takes the clicked plate, and the mouse does not move the focus', async () => {
    await type('SG');
    await answer('SG1001A', 'SG2002B');

    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    expect(options()[1].dispatchEvent(press)).toBe(false);
    options()[1].click();
    await render();

    expect(field.value).toBe('SG2002B');
    expect(fixture.componentInstance.picked).toEqual(['SG2002B']);
    expect(plates()).toEqual([]);
  });

  it('closes on Escape and keeps the text; an arrow brings the list back', async () => {
    await type('SG');
    await answer('SG1001A');

    await press('Escape');
    expect(plates()).toEqual([]);
    expect(field.value).toBe('SG');

    await press('ArrowDown');
    expect(marked()).toBe('SG1001A');
  });

  it('closes when the focus leaves the field', async () => {
    await type('SG');
    await answer('SG1001A');

    field.blur();
    await render();
    expect(plates()).toEqual([]);
  });
});
