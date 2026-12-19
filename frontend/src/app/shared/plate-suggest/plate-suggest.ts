import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
} from '@angular/core';
import { Subject } from 'rxjs';
import { isPlate, normalizePlate } from '../util/plate';
import { plateSuggestions } from '../util/plate-suggestions';

const NOTHING = -1;

/** Numbers the lists, since the field names its list and options by id. */
let lists = 0;

/**
 * The list of plates under a plate field, in place of a datalist, which cannot be styled. It wraps
 * the field; the focus stays there, and the keys only mark an option (the ARIA combobox pattern).
 */
@Component({
  selector: 'app-plate-suggest',
  templateUrl: './plate-suggest.html',
  styleUrl: './plate-suggest.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(input)': 'typing()',
    '(keydown)': 'useKey($event)',
    '(focusout)': 'close()',
  },
})
export class PlateSuggest {
  readonly field = input.required<HTMLInputElement>();
  /** A plate chosen from the list; the field has it already. */
  readonly picked = output<string>();

  protected readonly listId = `plate-suggest-${lists++}`;

  private readonly texts = new Subject<string>();
  private readonly found = plateSuggestions(this.texts);
  private readonly open = signal(false);
  protected readonly typed = signal('');
  /** The position of the marked option, or NOTHING. */
  protected readonly active = signal(NOTHING);

  /** The plates found for an older text stay only while they still match the new one. */
  protected readonly options = computed(() => {
    const typed = this.typed();
    return this.open() && isPlate(typed)
      ? this.found().filter((plate) => plate.startsWith(typed))
      : [];
  });

  constructor() {
    effect(() => this.describeField());
  }

  protected optionId(index: number): string {
    return `${this.listId}-${index}`;
  }

  protected typing(): void {
    const text = this.field().value;
    this.typed.set(normalizePlate(text));
    this.active.set(NOTHING);
    this.open.set(true);
    this.texts.next(text);
  }

  protected close(): void {
    this.open.set(false);
    this.active.set(NOTHING);
  }

  protected useKey(event: KeyboardEvent): void {
    switch (event.key) {
      case 'ArrowDown':
        this.move(event, 1);
        break;
      case 'ArrowUp':
        this.move(event, -1);
        break;
      case 'Escape':
        if (this.options().length > 0) {
          event.preventDefault();
          this.close();
        }
        break;
      case 'Enter':
        this.enter(event);
        break;
    }
  }

  protected pick(plate: string): void {
    const field = this.field();
    field.value = plate;
    // The form around the field learns the value the same way as when it is typed.
    field.dispatchEvent(new Event('input', { bubbles: true }));
    this.close();
    this.picked.emit(plate);
  }

  /** Marks the next option and goes round at the ends; also brings a closed list back. */
  private move(event: KeyboardEvent, step: number): void {
    this.open.set(true);
    const count = this.options().length;
    if (count === 0) {
      return;
    }
    event.preventDefault();
    this.active.update((active) =>
      active === NOTHING && step < 0 ? count - 1 : (active + step + count) % count,
    );
  }

  /** Enter takes the marked option; without one it is left to the form, which searches. */
  private enter(event: KeyboardEvent): void {
    const plate = this.options()[this.active()];
    if (plate === undefined) {
      this.close();
    } else {
      event.preventDefault();
      this.pick(plate);
    }
  }

  /** The field is in the template of the parent, so its ARIA state is written from here. */
  private describeField(): void {
    const field = this.field();
    const shown = this.options().length > 0;
    const active = this.active();
    field.setAttribute('role', 'combobox');
    field.setAttribute('aria-autocomplete', 'list');
    field.setAttribute('aria-expanded', String(shown));
    field.setAttribute('aria-controls', this.listId);
    if (shown && active !== NOTHING) {
      field.setAttribute('aria-activedescendant', this.optionId(active));
    } else {
      field.removeAttribute('aria-activedescendant');
    }
  }
}
