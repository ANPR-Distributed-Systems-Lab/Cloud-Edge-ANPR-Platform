import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import { HttpContext } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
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
import { DetectionResponse, DetectionsService } from '../../../../api/generated/operations';
import { QUIET_TRANSIENT_ERRORS } from '../../../../core/error.interceptor';

// The window tells about a missing photo itself, so the interceptor does not say it again.
const QUIET = { context: new HttpContext().set(QUIET_TRANSIENT_ERRORS, true) };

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
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly detection = input.required<DetectionResponse>();
  readonly closed = output<void>();

  protected readonly photoUrl = signal<string | null>(null);
  protected readonly photoFailed = signal(false);

  constructor() {
    // The window can open only once its element is in the page.
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  ngOnInit(): void {
    this.loadPhoto();
  }

  /** The photo link in the list expires after a while, so the window asks for a fresh one. */
  protected loadPhoto(): void {
    this.photoUrl.set(null);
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
}
