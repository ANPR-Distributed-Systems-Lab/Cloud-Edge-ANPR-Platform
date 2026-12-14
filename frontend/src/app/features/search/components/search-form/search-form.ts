import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
} from '@angular/forms';
import { isPlate, normalizePlate } from '../../../../shared/util/plate';

/** What to look for, with the times in ISO format; a missing part does not narrow the search. */
export interface SearchQuery {
  plate?: string;
  from?: string;
  to?: string;
}

function optionalPlate(control: AbstractControl<string>): ValidationErrors | null {
  return normalizePlate(control.value) === '' || isPlate(control.value) ? null : { format: true };
}

/** "To" must be after "From" when both are given. */
function timeOrder(form: AbstractControl): ValidationErrors | null {
  const { from, to } = form.value;
  return from && to && Date.parse(to) <= Date.parse(from) ? { order: true } : null;
}

/** View 1: the plate and the time range to search for. */
@Component({
  selector: 'app-search-form',
  imports: [ReactiveFormsModule],
  templateUrl: './search-form.html',
  styleUrl: '../../../../shared/detections/query-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchForm {
  private readonly fb = inject(NonNullableFormBuilder);

  readonly searched = output<SearchQuery>();

  protected readonly form = this.fb.group(
    { plate: ['', optionalPlate], from: [''], to: [''] },
    { validators: timeOrder },
  );
  protected readonly unfinishedDate = signal(false);

  protected submit(element: HTMLFormElement): void {
    this.form.markAllAsTouched();
    // A date typed only in part has an empty value, just like no date. Only the browser knows
    // the difference, and without this check the search would silently ignore that date.
    this.unfinishedDate.set(!element.checkValidity());
    if (this.form.invalid || this.unfinishedDate()) {
      return;
    }
    const { plate, from, to } = this.form.getRawValue();
    this.searched.emit({
      plate: normalizePlate(plate) || undefined,
      from: from ? new Date(from).toISOString() : undefined,
      to: to ? new Date(to).toISOString() : undefined,
    });
  }
}
