import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import {
  DetectionResponse,
  DetectionsService,
  RadialAnalysisResponse,
} from '../../../../api/generated/operations';
import { isHandledGlobally } from '../../../../core/http/error-messages';
import { NotificationService } from '../../../../core/notification.service';
import { DetectionDetails } from '../../../../shared/detections/detection-details/detection-details';
import { DetectionTable } from '../../../../shared/detections/detection-table/detection-table';
import { RadialArea, RadialForm, RadialQuery } from '../../components/radial-form/radial-form';
import {
  passesInside,
  passTime,
  RadialMap,
  ROUTE_COLORS,
} from '../../components/radial-map/radial-map';

/** View 2: which plates were detected near a point in a time range (GET /radial-analysis). */
@Component({
  selector: 'app-radial-page',
  imports: [DetectionDetails, DetectionTable, RadialForm, RadialMap],
  templateUrl: './radial-page.html',
  styleUrl: './radial-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RadialPage {
  private readonly detectionsService = inject(DetectionsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;

  /** The circle in the form, drawn on the map before it is analyzed. */
  protected readonly area = signal<RadialArea | null>(null);
  protected readonly result = signal<RadialAnalysisResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  // Never equal, so picking the same plate again still moves the map back to it.
  protected readonly selected = signal<DetectionResponse | null>(null, { equal: () => false });
  /** The detection whose details window is open. */
  protected readonly opened = signal<DetectionResponse | null>(null);
  /** The API returns the oldest first; the list shows the newest on top. */
  protected readonly newestFirst = computed(() => [...(this.result()?.detections ?? [])].reverse());
  protected readonly routeColors = ROUTE_COLORS;
  /** The times of the passes inside the circle, in the order of their colours on the map. */
  protected readonly passes = computed(() => {
    const result = this.result();
    return result === null ? [] : passesInside(result).map((pass) => passTime(pass.segment));
  });
  /** The API leaves out some points of a long route; the page says so. */
  protected readonly thinned = computed(
    () => this.result()?.tracks.some((track) => track.thinned) ?? false,
  );

  /** The result always belongs to what the form says, so any change of the form removes it. */
  protected formChanged(area: RadialArea | null): void {
    this.area.set(area);
    this.reset();
  }

  private reset(): void {
    // A slow earlier answer must not show up later.
    this.request?.unsubscribe();
    this.loading.set(false);
    this.result.set(null);
    this.error.set(null);
  }

  protected analyze(query: RadialQuery): void {
    this.reset();
    this.notifications.clear();
    this.loading.set(true);

    this.request = this.detectionsService
      .analyzeRadius(query.lat, query.lon, query.radiusMeters, query.from, query.to)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.result.set(result);
          this.loading.set(false);
        },
        error: (error: HttpErrorResponse) => {
          this.loading.set(false);
          // The error interceptor already shows the global ones.
          if (!isHandledGlobally(error)) {
            this.error.set('The analysis could not be done.');
          }
        },
      });
  }
}
