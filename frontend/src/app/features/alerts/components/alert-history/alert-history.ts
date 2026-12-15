import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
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

const PAGE_SIZE = 10;

/** View 6: every detection of a wanted plate, newest first (GET /api/v1/detections/search). */
@Component({
  selector: 'app-alert-history',
  imports: [DatePipe, DecimalPipe, DetectionDetails],
  templateUrl: './alert-history.html',
  styleUrl: './alert-history.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertHistory implements OnInit {
  private readonly detectionsService = inject(DetectionsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;

  readonly plate = input.required<string>();

  protected readonly history = signal<DetectionPage | null>(null);
  protected readonly pageNumber = signal(0);
  protected readonly error = signal<string | null>(null);
  /** The detection shown in the details window. */
  protected readonly opened = signal<DetectionResponse | null>(null);

  ngOnInit(): void {
    this.load(0);
  }

  protected load(pageNumber: number): void {
    // A slow earlier answer must not replace the newer one.
    this.request?.unsubscribe();
    this.notifications.clear();
    this.pageNumber.set(pageNumber);
    this.error.set(null);

    this.request = this.detectionsService
      .searchDetections(
        this.plate(),
        undefined,
        undefined,
        pageNumber,
        PAGE_SIZE,
        DetectionSortField.DetectedAt,
        SortDirection.Desc,
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (history) => this.history.set(history),
        error: (error: HttpErrorResponse) =>
          // The error interceptor already shows the global ones; this adds the retry button.
          this.error.set(isHandledGlobally(error) ? '' : 'The history could not be loaded.'),
      });
  }
}
