import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import { HttpContext } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin, Observable } from 'rxjs';
import {
  AlertResponse,
  AlertsService,
  DetectionPage,
  DetectionResponse,
  DetectionsService,
  DetectionSortField,
  SortDirection,
} from '../../../api/generated/operations';
import { QUIET_TRANSIENT_ERRORS } from '../../../core/error.interceptor';

// The window tells about missing data itself, so the interceptor does not say it again.
const QUIET = { context: new HttpContext().set(QUIET_TRANSIENT_ERRORS, true) };

/** Space left around the plate, as a part of its width. */
const PLATE_MARGIN = 0.15;

/** How often the plate was detected, over the whole history of the account. */
interface PlateHistory {
  count: number;
  firstSeenAt: string | undefined;
  lastSeenAt: string | undefined;
}

/** Everything known about one detection, with its photo, in a window over the page. */
@Component({
  selector: 'app-detection-details',
  imports: [DatePipe, DecimalPipe, PercentPipe],
  templateUrl: './detection-details.html',
  styleUrl: './detection-details.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DetectionDetails implements OnInit {
  private readonly detectionsService = inject(DetectionsService);
  private readonly alertsService = inject(AlertsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly detection = input.required<DetectionResponse>();
  readonly closed = output<void>();

  protected readonly photoUrl = signal<string | null>(null);
  protected readonly photoFailed = signal(false);
  /** Size of the loaded photo in pixels; the corners of the plate are fractions of it. */
  protected readonly photoSize = signal<{ width: number; height: number } | null>(null);
  /** The rectangle around the plate in pixels, or null when the corners are not known. */
  protected readonly plateBox = computed(() => {
    const size = this.photoSize();
    const corners = this.detection().corners ?? [];
    if (size === null || corners.length === 0) {
      return null;
    }
    const xs = corners.map((corner) => corner.x * size.width);
    const ys = corners.map((corner) => corner.y * size.height);
    const margin = (Math.max(...xs) - Math.min(...xs)) * PLATE_MARGIN;
    const x = Math.min(...xs) - margin;
    const y = Math.min(...ys) - margin;
    return {
      x,
      y,
      width: Math.max(...xs) + margin - x,
      height: Math.max(...ys) + margin - y,
    };
  });
  protected readonly alert = signal<AlertResponse | null>(null);
  protected readonly history = signal<PlateHistory | null>(null);
  /** The alert or the history could not be loaded; the rest of the window still works. */
  protected readonly incomplete = signal(false);

  constructor() {
    // The window can open only once its element is in the page.
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  ngOnInit(): void {
    this.loadPhoto();
    this.loadAlert();
    this.loadHistory();
  }

  /** The photo link in the list expires after a while, so the window asks for a fresh one. */
  protected loadPhoto(): void {
    this.photoUrl.set(null);
    this.photoSize.set(null);
    this.photoFailed.set(false);

    this.detectionsService
      .getDetection(this.detection().detectionId, 'body', false, QUIET)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (fresh) => {
          this.photoUrl.set(fresh.imageUrl ?? null);
          this.photoFailed.set(fresh.imageUrl === undefined);
        },
        error: () => this.photoFailed.set(true),
      });
  }

  protected photoLoaded(photo: HTMLImageElement): void {
    this.photoSize.set({ width: photo.naturalWidth, height: photo.naturalHeight });
  }

  private loadAlert(): void {
    const alertId = this.detection().alertId;
    if (alertId == null) {
      return;
    }
    this.alertsService
      .getAlert(alertId, 'body', false, QUIET)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (alert) => this.alert.set(alert),
        error: () => this.incomplete.set(true),
      });
  }

  /** The newest and the oldest detection of the plate; each answer also has the total. */
  private loadHistory(): void {
    forkJoin({
      newest: this.oneDetection(SortDirection.Desc),
      oldest: this.oneDetection(SortDirection.Asc),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ newest, oldest }) =>
          this.history.set({
            count: newest.page.totalElements,
            firstSeenAt: oldest.items[0]?.detectedAt,
            lastSeenAt: newest.items[0]?.detectedAt,
          }),
        error: () => this.incomplete.set(true),
      });
  }

  /** The first detection of this plate by time, in the given direction. */
  private oneDetection(direction: SortDirection): Observable<DetectionPage> {
    return this.detectionsService.searchDetections(
      this.detection().plate,
      undefined,
      undefined,
      0,
      1,
      DetectionSortField.DetectedAt,
      direction,
      'body',
      false,
      QUIET,
    );
  }
}
