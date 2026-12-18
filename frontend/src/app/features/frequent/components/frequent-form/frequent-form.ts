import { ChangeDetectionStrategy, Component, inject, input, OnInit, output } from '@angular/core';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { DateTimePicker } from '../../../../shared/date-time-picker/date-time-picker';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const DEFAULT_DAYS = 30;
// The limits of the API (D29).
const MAX_RANGE_MS = 90 * DAY_MS;
const MIN_ENCOUNTERS = 1;
const MAX_ENCOUNTERS = 1000;

/** The time range to rank the plates in, in ISO format, and the fewest encounters a plate needs. */
export interface FrequentQuery {
  from: string;
  to: string;
  minEncounters: number;
}

/** The value of a datetime-local input: the local time without a zone, up to the minute. */
function toInputValue(iso: string): string {
  const date = new Date(iso);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/**
 * The last 30 days up to the current minute, the minute the form can show. Read once by the page,
 * so the form shows exactly the range of the first list.
 */
export function defaultQuery(): FrequentQuery {
  const to = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
  return {
    from: new Date(to - DEFAULT_DAYS * DAY_MS).toISOString(),
    to: new Date(to).toISOString(),
    // Every plate, as the API lists by default.
    minEncounters: MIN_ENCOUNTERS,
  };
}

/** "To" must be after "From" and at most 90 days later. */
function timeRange(form: AbstractControl): ValidationErrors | null {
  const length = Date.parse(form.value.to) - Date.parse(form.value.from);
  if (length <= 0) {
    return { order: true };
  }
  return length > MAX_RANGE_MS ? { tooLong: true } : null;
}

/** View 7: the time range in which to count the encounters. */
@Component({
  selector: 'app-frequent-form',
  imports: [DateTimePicker, ReactiveFormsModule],
  templateUrl: './frequent-form.html',
  styleUrl: '../../../../shared/detections/query-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FrequentForm implements OnInit {
  private readonly fb = inject(NonNullableFormBuilder);

  /** The range the form opens with: the one of the list shown first. */
  readonly initial = input.required<FrequentQuery>();
  readonly searched = output<FrequentQuery>();

  protected readonly form = this.fb.group(
    {
      from: ['', Validators.required],
      to: ['', Validators.required],
      // An emptied number input gives null.
      minEncounters: this.fb.control<number | null>(MIN_ENCOUNTERS, [
        Validators.required,
        Validators.min(MIN_ENCOUNTERS),
        Validators.max(MAX_ENCOUNTERS),
        Validators.pattern(/^\d+$/),
      ]),
    },
    { validators: timeRange },
  );

  ngOnInit(): void {
    const { from, to, minEncounters } = this.initial();
    this.form.setValue({ from: toInputValue(from), to: toInputValue(to), minEncounters });
  }

  protected submit(): void {
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      return;
    }
    const { from, to, minEncounters } = this.form.getRawValue();
    this.searched.emit({
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
      // Valid, so the number is there.
      minEncounters: minEncounters!,
    });
  }
}
