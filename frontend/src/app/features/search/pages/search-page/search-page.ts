import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import {
  DetectionPage,
  DetectionResponse,
  DetectionsService,
  DetectionSortField,
  SortDirection,
} from '../../../../api/generated/operations';
import { isHandledGlobally } from '../../../../core/http/error-messages';
import { NotificationService } from '../../../../core/notification.service';
import { DetectionDetails } from '../../../../shared/detections/detection-details/detection-details';
import { DetectionTable } from '../../../../shared/detections/detection-table/detection-table';
import { isPlate, normalizePlate } from '../../../../shared/util/plate';
import { SearchForm, SearchQuery } from '../../components/search-form/search-form';
import { SearchMap } from '../../components/search-map/search-map';

const PAGE_SIZE = 50;

/** A time from the address in ISO format, or nothing when it cannot be read. */
function linkedTime(value: string | null): string | undefined {
  return value !== null && !Number.isNaN(Date.parse(value))
    ? new Date(value).toISOString()
    : undefined;
}

/** View 1: where and when a plate was detected, newest first (GET /detections/search). */
@Component({
  selector: 'app-search-page',
  imports: [DetectionDetails, DetectionTable, SearchForm, SearchMap],
  templateUrl: './search-page.html',
  styleUrl: './search-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchPage {
  private readonly detectionsService = inject(DetectionsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private request?: Subscription;
  /** The last search: its further pages must not depend on later changes in the form. */
  private query: SearchQuery = {};

  protected readonly result = signal<DetectionPage | null>(null);
  protected readonly pageNumber = signal(0);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  // Never equal, so picking the same plate again still moves the map back to it.
  protected readonly selected = signal<DetectionResponse | null>(null, { equal: () => false });
  /** The detection whose details window is open. */
  protected readonly opened = signal<DetectionResponse | null>(null);

  /** A search given in the address, e.g. by a plate clicked in View 7; wrong values are skipped. */
  protected readonly linked = this.linkedQuery();

  constructor() {
    if (this.linked !== null) {
      this.search(this.linked);
    }
  }

  private linkedQuery(): SearchQuery | null {
    const params = this.route.snapshot.queryParamMap;
    const plate = params.get('plate');
    const query: SearchQuery = {
      plate: plate !== null && isPlate(plate) ? normalizePlate(plate) : undefined,
      from: linkedTime(params.get('from')),
      to: linkedTime(params.get('to')),
    };
    return (query.plate ?? query.from ?? query.to) ? query : null;
  }

  protected search(query: SearchQuery): void {
    this.query = query;
    this.result.set(null);
    this.load(0);
  }

  protected load(pageNumber: number): void {
    // A slow earlier answer must not replace the newer one.
    this.request?.unsubscribe();
    this.notifications.clear();
    this.pageNumber.set(pageNumber);
    this.error.set(null);
    this.loading.set(true);

    this.request = this.detectionsService
      .searchDetections(
        this.query.plate,
        this.query.from,
        this.query.to,
        pageNumber,
        PAGE_SIZE,
        DetectionSortField.DetectedAt,
        SortDirection.Desc,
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
          this.error.set(isHandledGlobally(error) ? '' : 'The search could not be done.');
        },
      });
  }
}
