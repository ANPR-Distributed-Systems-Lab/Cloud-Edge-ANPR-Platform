import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { GeoPoint } from '../../../../api/generated/operations';
import { DateTimePicker } from '../../../../shared/date-time-picker/date-time-picker';

const DAY_MS = 24 * 60 * 60 * 1000;
// The limits of the API.
const MAX_RANGE_MS = 7 * DAY_MS;
const MIN_RADIUS = 25;
const MAX_RADIUS = 50_000;

const DEFAULT_RADIUS = 500;

export interface RadialArea {
  lat: number;
  lon: number;
  radiusMeters: number;
}

/** What to look for: a circle and a time range, with the times in ISO format. */
export interface RadialQuery extends RadialArea {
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
  imports: [DateTimePicker, ReactiveFormsModule],
  templateUrl: './radial-form.html',
  styleUrl: '../../../../shared/detections/query-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RadialForm {
  private readonly fb = inject(NonNullableFormBuilder);

  readonly analyze = output<RadialQuery>();
  /** A field was changed: gives the circle, or null while the point or the radius is wrong. */
  readonly changed = output<RadialArea | null>();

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

  constructor() {
    this.form.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.changed.emit(this.area()));
  }

  /** Takes the point clicked on the map. */
  setPoint(point: GeoPoint): void {
    this.form.patchValue({ lat: point.lat, lon: point.lon });
  }

  private area(): RadialArea | null {
    const { lat, lon, radiusMeters } = this.form.controls;
    if (lat.invalid || lon.invalid || radiusMeters.invalid) {
      return null;
    }
    // Valid, so the numbers are there.
    return { lat: lat.value!, lon: lon.value!, radiusMeters: radiusMeters.value! };
  }

  protected submit(): void {
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      return;
    }
    const { from, to } = this.form.getRawValue();
    this.analyze.emit({
      // The form is valid, so the circle is there.
      ...this.area()!,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
    });
  }
}
