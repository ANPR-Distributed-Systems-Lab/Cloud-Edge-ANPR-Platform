import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { PlateSuggest } from '../../shared/plate-suggest/plate-suggest';
import { isPlate, normalizePlate } from '../../shared/util/plate';

/** The plate field of the top bar: Enter, or a suggested plate, opens the plate search with the detections of the plate. */
@Component({
  selector: 'app-header-search',
  imports: [PlateSuggest],
  templateUrl: './header-search.html',
  styleUrl: './header-search.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeaderSearch {
  private readonly router = inject(Router);

  /** Set by Enter only, so the field is not red while a plate is being typed. */
  protected readonly invalid = signal(false);

  protected submit(event: Event, plate: string): void {
    event.preventDefault();
    if (isPlate(plate)) {
      this.search(plate);
    } else {
      this.invalid.set(true);
    }
  }

  protected search(plate: string): void {
    void this.router.navigate(['/search'], { queryParams: { plate: normalizePlate(plate) } });
  }
}
