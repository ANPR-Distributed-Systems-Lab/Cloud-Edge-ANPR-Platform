import { DatePipe } from '@angular/common';
import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { NgControl } from '@angular/forms';
import { CalendarDays, ChevronLeft, ChevronRight, LucideAngularModule } from 'lucide-angular';
import { addDays, addMonths, monthWeeks, parseInputValue, toInputValue } from './calendar';

const HOURS = 24;
const MINUTES = 60;
/** The width of the window, as in the stylesheet. */
const POPUP_WIDTH_PX = 296;

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * The calendar of a datetime-local field, in place of the one of the browser, which cannot be
 * styled. It wraps the field, which still takes typing and keeps the value of the form.
 */
@Component({
  selector: 'app-date-time-picker',
  imports: [DatePipe, LucideAngularModule],
  templateUrl: './date-time-picker.html',
  styleUrl: './date-time-picker.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(keydown)': 'openByKey($event)',
    '(document:pointerdown)': 'closeOutside($event.target)',
    '(focusout)': 'closeOutside($event.relatedTarget)',
  },
})
export class DateTimePicker {
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The name of the field, for screen readers. */
  readonly label = input.required<string>();
  /** Whether the field may stay empty. */
  readonly clearable = input(false, { transform: booleanAttribute });

  private readonly field = contentChild.required(NgControl);
  private readonly toggleButton = viewChild.required<ElementRef<HTMLElement>>('toggleButton');
  private readonly popup = viewChild<ElementRef<HTMLElement>>('popup');

  protected readonly icons = { CalendarDays, ChevronLeft, ChevronRight };
  protected readonly open = signal(false);
  /** Set where the window would not fit to the right of the field. */
  protected readonly alignedRight = signal(false);
  /** The chosen day (yyyy-MM-dd), or null while the field is empty. */
  protected readonly selected = signal<string | null>(null);
  protected readonly today = signal('');
  /** The day the arrow keys move from; its month is the one shown. */
  protected readonly active = signal('');
  protected readonly hour = signal(0);
  protected readonly minute = signal(0);

  protected readonly month = computed(() => this.active().slice(0, 7));
  protected readonly weeks = computed(() => monthWeeks(this.month()));
  protected readonly timeParts = computed(() => [
    { name: 'Hour', value: this.hour, size: HOURS, text: twoDigits(this.hour()) },
    { name: 'Minute', value: this.minute, size: MINUTES, text: twoDigits(this.minute()) },
  ]);

  protected toggle(): void {
    if (this.open()) {
      this.close();
    } else {
      this.show();
    }
  }

  private show(): void {
    const now = parseInputValue(toInputValue(new Date()))!;
    const value = parseInputValue(this.field().value);
    const { day, hour, minute } = value ?? now;
    this.today.set(now.day);
    this.selected.set(value?.day ?? null);
    this.active.set(day);
    this.hour.set(hour);
    this.minute.set(minute);

    const { left, right } = this.host.nativeElement.getBoundingClientRect();
    const pageWidth = document.documentElement.clientWidth;
    this.alignedRight.set(left + POPUP_WIDTH_PX > pageWidth && right >= POPUP_WIDTH_PX);
    this.open.set(true);
    this.focusActiveDay();
  }

  protected close(): void {
    this.hide();
    this.toggleButton().nativeElement.focus();
  }

  private hide(): void {
    this.open.set(false);
    this.field().control?.markAsTouched();
  }

  /** A click or the focus went to another place; the focus stays there. */
  protected closeOutside(target: EventTarget | null): void {
    if (!this.open() || !(target instanceof Node)) {
      return;
    }
    const inside = [this.popup(), this.toggleButton()];
    if (!inside.some((element) => element?.nativeElement.contains(target))) {
      this.hide();
    }
  }

  /** In the field: the keys that open the calendar of the browser open this one. */
  protected openByKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.open()) {
      event.preventDefault();
      this.close();
      return;
    }
    const inField = event.target instanceof HTMLInputElement && !this.open();
    const opens =
      event.key === ' ' || event.key === 'F4' || (event.altKey && event.key === 'ArrowDown');
    if (inField && opens) {
      event.preventDefault();
      this.show();
    }
  }

  protected pick(day: string): void {
    this.selected.set(day);
    this.active.set(day);
    this.write();
    // A day of the next month shows that month, where the day has another button.
    this.focusActiveDay();
  }

  protected showMonth(step: number): void {
    this.active.update((day) => addMonths(day, step));
  }

  protected moveByKey(event: KeyboardEvent): void {
    const day = this.active();
    const weekday = this.weeks()
      .find((week) => week.includes(day))!
      .indexOf(day);
    const targets: Record<string, string> = {
      ArrowLeft: addDays(day, -1),
      ArrowRight: addDays(day, 1),
      ArrowUp: addDays(day, -7),
      ArrowDown: addDays(day, 7),
      Home: addDays(day, -weekday),
      End: addDays(day, 6 - weekday),
      PageUp: addMonths(day, -1),
      PageDown: addMonths(day, 1),
    };
    const target = targets[event.key];
    if (target !== undefined) {
      event.preventDefault();
      this.active.set(target);
      this.focusActiveDay();
    }
  }

  protected typeTime(part: ReturnType<typeof this.timeParts>[number], box: HTMLInputElement): void {
    const typed = box.value.trim();
    if (/^\d{1,2}$/.test(typed) && Number(typed) < part.size) {
      part.value.set(Number(typed));
      this.write();
    }
    // Also puts the old time back in place of a wrong one.
    box.value = twoDigits(part.value());
  }

  protected timeKey(
    part: ReturnType<typeof this.timeParts>[number],
    event: KeyboardEvent,
    box: HTMLInputElement,
  ): void {
    const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      part.value.update((value) => (value + step + part.size) % part.size);
      box.value = twoDigits(part.value());
      this.write();
    } else if (event.key === 'Enter') {
      // Not the form around it: Enter only ends the choosing of the time.
      event.preventDefault();
      this.typeTime(part, box);
      this.close();
    }
  }

  protected now(): void {
    const { day, hour, minute } = parseInputValue(toInputValue(new Date()))!;
    this.hour.set(hour);
    this.minute.set(minute);
    this.pick(day);
  }

  protected clear(): void {
    this.field().control?.setValue('');
    this.close();
  }

  /** A time set before any day is chosen takes the day the calendar stands on. */
  private write(): void {
    const day = this.selected() ?? this.active();
    this.selected.set(day);
    const time = `${twoDigits(this.hour())}:${twoDigits(this.minute())}`;
    this.field().control?.setValue(`${day}T${time}`);
  }

  private focusActiveDay(): void {
    afterNextRender(
      () => this.popup()?.nativeElement.querySelector<HTMLElement>('.day[tabindex="0"]')?.focus(),
      { injector: this.injector },
    );
  }
}
