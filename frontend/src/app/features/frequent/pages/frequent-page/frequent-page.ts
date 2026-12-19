import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import {
  DetectionsService,
  FrequentPlatePage,
  FrequentPlateSortField,
} from '../../../../api/generated/operations';
import { isHandledGlobally } from '../../../../core/http/error-messages';
import { NotificationService } from '../../../../core/notification.service';
import {
  defaultQuery,
  FrequentForm,
  FrequentQuery,
} from '../../components/frequent-form/frequent-form';

const PAGE_SIZE = 20;
/** As in the contract of GET /detections/frequent-plates; the server does the counting. */
const ENCOUNTER_GAP_MINUTES = 60;
// Without seconds: an encounter lasts minutes.
const DATE_FORMAT = 'd MMM y, HH:mm';

/** View 7: the plates met most often in a time range (GET /detections/frequent-plates). */
@Component({
  selector: 'app-frequent-page',
  imports: [DatePipe, FrequentForm, RouterLink],
  templateUrl: './frequent-page.html',
  styleUrl: './frequent-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FrequentPage {
  private readonly detectionsService = inject(DetectionsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;

  /** The range shown: pages, sorting and links must not follow later changes in the form. */
  /** The range of the first list, which the form opens with. */
  protected readonly start = defaultQuery();
  protected readonly query = signal<FrequentQuery>(this.start);
  protected readonly SortField = FrequentPlateSortField;
  protected readonly ENCOUNTER_GAP_MINUTES = ENCOUNTER_GAP_MINUTES;
  protected readonly DATE_FORMAT = DATE_FORMAT;
  protected readonly result = signal<FrequentPlatePage | null>(null);
  protected readonly pageNumber = signal(0);
  protected readonly sort = signal<FrequentPlateSortField>(FrequentPlateSortField.Encounters);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    // The list of the last 30 days right away, so the screen never opens empty.
    this.load(0);
  }

  protected search(query: FrequentQuery): void {
    this.query.set(query);
    this.result.set(null);
    this.load(0);
  }

  /** Always the largest first: the API sorts only that way. */
  protected sortBy(field: FrequentPlateSortField): void {
    this.sort.set(field);
    this.load(0);
  }

  /** The positions of the plates on the page shown, counted from 1. */
  protected shownRange(page: FrequentPlatePage): string {
    const first = page.page.page * page.page.size + 1;
    return `${first}–${first + page.items.length - 1}`;
  }

  protected ariaSort(field: FrequentPlateSortField): 'descending' | 'none' {
    return this.sort() === field ? 'descending' : 'none';
  }

  protected load(pageNumber: number): void {
    // A slow earlier answer must not replace the newer one.
    this.request?.unsubscribe();
    this.notifications.clear();
    this.pageNumber.set(pageNumber);
    this.error.set(null);
    this.loading.set(true);

    this.request = this.detectionsService
      .findFrequentPlates(
        this.query().from,
        this.query().to,
        pageNumber,
        PAGE_SIZE,
        this.sort(),
        this.query().minEncounters,
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.result.set(result);
          this.loading.set(false);
        },
        error: (error: HttpErrorResponse) => {
          this.result.set(null);
          this.loading.set(false);
          // The error interceptor already shows the global ones; this adds the retry button.
          this.error.set(isHandledGlobally(error) ? '' : 'The list could not be loaded.');
        },
      });
  }
}
