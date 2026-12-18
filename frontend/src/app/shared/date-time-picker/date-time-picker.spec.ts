import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { DateTimePicker } from './date-time-picker';

@Component({
  imports: [DateTimePicker, ReactiveFormsModule],
  template: `
    <form (submit)="submitted = true">
      <app-date-time-picker label="From" clearable>
        <input id="from" type="datetime-local" [formControl]="from" />
      </app-date-time-picker>
      <app-date-time-picker label="To">
        <input id="to" type="datetime-local" [formControl]="to" />
      </app-date-time-picker>
      <button type="submit" id="send">Send</button>
    </form>
  `,
})
class Page {
  readonly from = new FormControl('', { nonNullable: true });
  readonly to = new FormControl('2026-12-31T23:59', { nonNullable: true });
  submitted = false;
}

describe('DateTimePicker', () => {
  let fixture: ComponentFixture<Page>;
  let page: Page;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 18, 21, 9));
    fixture = TestBed.createComponent(Page);
    page = fixture.componentInstance;
    // The focus moves only inside the document.
    document.body.append(fixture.nativeElement);
    await render();
  });

  afterEach(() => {
    vi.useRealTimers();
    fixture.nativeElement.remove();
  });

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
  }

  function find<T extends HTMLElement = HTMLElement>(selector: string): T {
    return fixture.nativeElement.querySelector(selector);
  }

  async function click(selector: string): Promise<void> {
    find(selector).click();
    await render();
  }

  async function key(name: string, init: KeyboardEventInit = {}): Promise<void> {
    const event = new KeyboardEvent('keydown', {
      key: name,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    document.activeElement!.dispatchEvent(event);
    await render();
  }

  const open = (name: string) => click(`[aria-label="${name}: open the calendar"]`);
  const day = (name: string) => `[aria-label="${name}"]`;
  const popup = () => find('[role="dialog"]');
  const title = () => find('.month span').textContent!.trim();
  const focused = () => document.activeElement!.getAttribute('aria-label');

  async function action(name: string): Promise<void> {
    const buttons = [...popup().querySelectorAll('button')];
    buttons.find((button) => button.textContent!.trim() === name)!.click();
    await render();
  }

  async function type(part: string, text: string): Promise<void> {
    const box = find<HTMLInputElement>(`[aria-label="${part}"]`);
    box.value = text;
    box.dispatchEvent(new Event('change'));
    await render();
  }

  it('opens an empty field on today with the time of now, and changes nothing yet', async () => {
    await open('From');

    expect(title()).toBe('December 2026');
    expect(focused()).toBe('Friday, 18 December 2026');
    expect(find<HTMLInputElement>(day('Hour')).value).toBe('21');
    expect(find<HTMLInputElement>(day('Minute')).value).toBe('09');
    expect(find('.today').textContent!.trim()).toBe('18');
    expect(find('.selected')).toBeNull();
    expect(page.from.value).toBe('');
  });

  it('opens on the date of the field', async () => {
    page.to.setValue('2027-02-03T04:05');
    await open('To');

    expect(title()).toBe('February 2027');
    expect(find('.selected').textContent!.trim()).toBe('3');
    expect(find<HTMLInputElement>(day('Hour')).value).toBe('04');
    expect(find<HTMLInputElement>(day('Minute')).value).toBe('05');
  });

  it('writes the chosen day and time into the field at once and stays open', async () => {
    await open('From');
    await click(day('Monday, 7 December 2026'));
    expect(page.from.value).toBe('2026-12-07T21:09');
    expect(find<HTMLInputElement>('#from').value).toBe('2026-12-07T21:09');

    await type('Hour', '6');
    await type('Minute', '30');
    expect(page.from.value).toBe('2026-12-07T06:30');
    expect(popup()).not.toBeNull();

    await action('Done');
    expect(popup()).toBeNull();
    expect(focused()).toBe('From: open the calendar');
    expect(page.from.touched).toBe(true);
    expect(page.to.value).toBe('2026-12-31T23:59');
  });

  it('takes the day it stands on when only the time is set', async () => {
    await open('From');
    await type('Hour', '7');

    expect(page.from.value).toBe('2026-12-18T07:09');
  });

  it.each(['24', '-1', 'ab', ''])('puts the old hour back after "%s"', async (wrong) => {
    await open('To');
    await type('Hour', wrong);

    expect(find<HTMLInputElement>(day('Hour')).value).toBe('23');
    expect(page.to.value).toBe('2026-12-31T23:59');
  });

  it('turns the time with the arrows past its ends', async () => {
    await open('To');
    find(day('Hour')).focus();
    await key('ArrowUp');
    expect(page.to.value).toBe('2026-12-31T00:59');
    find(day('Minute')).focus();
    await key('ArrowUp');
    expect(page.to.value).toBe('2026-12-31T00:00');
    await key('ArrowDown');
    expect(page.to.value).toBe('2026-12-31T00:59');
  });

  it('ends with Enter in the time, without sending the form', async () => {
    await open('To');
    const box = find<HTMLInputElement>(day('Minute'));
    box.focus();
    box.value = '15';
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    box.dispatchEvent(enter);
    await render();

    expect(enter.defaultPrevented).toBe(true);
    expect(page.to.value).toBe('2026-12-31T23:15');
    expect(popup()).toBeNull();
    expect(page.submitted).toBe(false);
  });

  it('turns the months over the end of a year without changing the field', async () => {
    await open('To');
    await click('[aria-label="Next month"]');
    expect(title()).toBe('January 2027');
    await click('[aria-label="Previous month"]');
    await click('[aria-label="Previous month"]');
    expect(title()).toBe('November 2026');
    expect(page.to.value).toBe('2026-12-31T23:59');
  });

  it('shows the month of a day picked from the next one', async () => {
    await open('From');
    await click(day('Friday, 1 January 2027'));

    expect(title()).toBe('January 2027');
    expect(page.from.value).toBe('2027-01-01T21:09');
    expect(focused()).toBe('Friday, 1 January 2027');
  });

  it.each([
    ['ArrowLeft', 'Thursday, 17 December 2026'],
    ['ArrowRight', 'Saturday, 19 December 2026'],
    ['ArrowUp', 'Friday, 11 December 2026'],
    ['ArrowDown', 'Friday, 25 December 2026'],
    ['Home', 'Monday, 14 December 2026'],
    ['End', 'Sunday, 20 December 2026'],
    ['PageUp', 'Wednesday, 18 November 2026'],
    ['PageDown', 'Monday, 18 January 2027'],
  ])('moves over the days with %s', async (name, expected) => {
    await open('From');
    await key(name);

    expect(focused()).toBe(expected);
    expect(fixture.nativeElement.querySelectorAll('.day[tabindex="0"]').length).toBe(1);
    expect(page.from.value).toBe('');
  });

  it('sets the time of now', async () => {
    await open('To');
    await action('Now');

    expect(page.to.value).toBe('2026-12-18T21:09');
  });

  it('clears only a field that may be empty', async () => {
    await open('To');
    expect(popup().textContent).not.toContain('Clear');
    await key('Escape');

    page.from.setValue('2026-12-07T06:30');
    await open('From');
    await action('Clear');
    expect(page.from.value).toBe('');
    expect(popup()).toBeNull();
  });

  it('closes with Escape and gives the focus back', async () => {
    await open('From');
    await key('Escape');

    expect(popup()).toBeNull();
    expect(focused()).toBe('From: open the calendar');
  });

  it('closes after a click outside, not after one inside', async () => {
    await open('From');
    find('.time-label').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await render();
    expect(popup()).not.toBeNull();

    find('#send').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await render();
    expect(popup()).toBeNull();
  });

  it('closes when the focus leaves it, and lets it go', async () => {
    await open('From');
    find('#send').focus();
    await render();

    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(find('#send'));
  });

  it('closes with its own button', async () => {
    await open('From');
    const button = find('[aria-label="From: open the calendar"]');
    button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    button.focus();
    button.click();
    await render();

    expect(popup()).toBeNull();
  });

  it.each([
    [' ', false],
    ['F4', false],
    ['ArrowDown', true],
  ])('opens from the field with "%s" in place of the one of the browser', async (name, altKey) => {
    find('#from').focus();
    await key('ArrowDown');
    expect(popup()).toBeNull();

    const event = new KeyboardEvent('keydown', {
      key: name,
      altKey,
      bubbles: true,
      cancelable: true,
    });
    find('#from').dispatchEvent(event);
    await render();
    expect(event.defaultPrevented).toBe(true);
    expect(popup()).not.toBeNull();
  });
});
