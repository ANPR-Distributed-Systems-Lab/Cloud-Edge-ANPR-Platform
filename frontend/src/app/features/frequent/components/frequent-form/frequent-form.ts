import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 30;
// The limit of the API (D29).
const MAX_RANGE_MS = 90 * DAY_MS;

/** The time range to rank the plates in, in ISO format. */
export interface FrequentQuery {
  from: string;
  to: string;
}

/** The value of a datetime-local input: the local time without a zone, up to the minute. */
function toInputValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function defaultInputs(): FrequentQuery {
  const now = new Date();
  return {
    from: toInputValue(new Date(now.getTime() - DEFAULT_DAYS * DAY_MS)),
    to: toInputValue(now),
  };
}

/** The last 30 days, as the form shows them when it opens. */
export function defaultQuery(): FrequentQuery {
  const { from, to } = defaultInputs();
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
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
  imports: [ReactiveFormsModule],
  templateUrl: './frequent-form.html',
  styleUrl: '../../../../shared/detections/query-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FrequentForm {
  private readonly fb = inject(NonNullableFormBuilder);

  readonly searched = output<FrequentQuery>();

  protected readonly form = this.fb.group(
    {
      from: [defaultInputs().from, Validators.required],
      to: [defaultInputs().to, Validators.required],
    },
    { validators: timeRange },
  );

  protected submit(): void {
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      return;
    }
    const { from, to } = this.form.getRawValue();
    this.searched.emit({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
  }
}
