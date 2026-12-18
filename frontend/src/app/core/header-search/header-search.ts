import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { isPlate, normalizePlate } from '../../shared/util/plate';

/** The plate field of the top bar: Enter opens the plate search with the detections of the plate. */
@Component({
  selector: 'app-header-search',
  templateUrl: './header-search.html',
  styleUrl: './header-search.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeaderSearch {
  private readonly router = inject(Router);

  /** Set by Enter only, so the field is not red while a plate is being typed. */
  protected readonly invalid = signal(false);

  protected submit(event: Event, field: HTMLInputElement): void {
    event.preventDefault();
    const plate = field.value;
    if (!isPlate(plate)) {
      this.invalid.set(true);
      return;
    }
    void this.router.navigate(['/search'], { queryParams: { plate: normalizePlate(plate) } });
  }
}
