import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';

const DAY_MS = 24 * 60 * 60 * 1000;
// The limits of the API.
const MAX_RANGE_MS = 7 * DAY_MS;
const MIN_RADIUS = 25;
const MAX_RADIUS = 5000;

const DEFAULT_RADIUS = 500;

/** What to look for: a circle and a time range, with the times in ISO format. */
export interface RadialQuery {
  lat: number;
  lon: number;
  radiusMeters: number;
  from: string;
  to: string;
}

/** The value of a datetime-local input: the local time without a zone, up to the minute. */
function toInputValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** "To" must be after "From" and at most 7 days later. */
function timeRange(form: AbstractControl): ValidationErrors | null {
  const length = Date.parse(form.value.to) - Date.parse(form.value.from);
  if (length <= 0) {
    return { order: true };
  }
  return length > MAX_RANGE_MS ? { tooLong: true } : null;
}

/** View 2: the point, the radius and the time range to analyze. */
@Component({
  selector: 'app-radial-form',
  imports: [ReactiveFormsModule],
  templateUrl: './radial-form.html',
  styleUrl: './radial-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RadialForm {
  private readonly fb = inject(NonNullableFormBuilder);

  readonly analyze = output<RadialQuery>();

  protected readonly form = this.fb.group(
    {
      lat: this.fb.control<number | null>(null, [
        Validators.required,
        Validators.min(-90),
        Validators.max(90),
      ]),
      lon: this.fb.control<number | null>(null, [
        Validators.required,
        Validators.min(-180),
        Validators.max(180),
      ]),
      // An emptied number input gives null.
      radiusMeters: this.fb.control<number | null>(DEFAULT_RADIUS, [
        Validators.required,
        Validators.min(MIN_RADIUS),
        Validators.max(MAX_RADIUS),
        Validators.pattern(/^\d+$/),
      ]),
      from: [toInputValue(new Date(Date.now() - DAY_MS)), Validators.required],
      to: [toInputValue(new Date()), Validators.required],
    },
    { validators: timeRange },
  );

  protected submit(): void {
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      return;
    }
    const { lat, lon, radiusMeters, from, to } = this.form.getRawValue();
    this.analyze.emit({
      // The form is valid, so the numbers are there.
      lat: lat!,
      lon: lon!,
      radiusMeters: radiusMeters!,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
    });
  }
}
