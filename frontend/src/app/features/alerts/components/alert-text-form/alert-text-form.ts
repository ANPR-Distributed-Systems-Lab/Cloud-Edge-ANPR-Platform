import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  OnInit,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AlertResponse, AlertsService } from '../../../../api/generated/operations';
import { isHandledGlobally } from '../../../../core/http/error-messages';
import { NotificationService } from '../../../../core/notification.service';
import { MAX_TEXT_LENGTH } from '../alert-form/alert-form';

const CONCURRENT_MODIFICATION = 'CONCURRENT_MODIFICATION';
export const ALERT_NOT_FOUND = 'ALERT_NOT_FOUND';

/** View 6: changes the description of an alert in its row (PUT /api/v1/alerts/{alertId}). */
@Component({
  selector: 'app-alert-text-form',
  imports: [ReactiveFormsModule],
  templateUrl: './alert-text-form.html',
  styleUrl: './alert-text-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertTextForm implements OnInit {
  private readonly alertsService = inject(AlertsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  readonly alert = input.required<AlertResponse>();
  readonly saved = output<AlertResponse>();
  readonly cancelled = output<void>();
  /** The alert was changed or deleted by someone else: the list has to be read again. */
  readonly refresh = output<void>();

  protected readonly form = this.fb.group({
    alertText: ['', Validators.maxLength(MAX_TEXT_LENGTH)],
  });
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly outdated = signal<string | null>(null);
  /** The version the text was read with, so a newer one is never overwritten. */
  private version = 0;

  ngOnInit(): void {
    this.form.setValue({ alertText: this.alert().alertText ?? '' });
    this.version = this.alert().version;
  }

  protected submit(): void {
    if (this.form.invalid || this.saving()) {
      return;
    }
    this.notifications.clear();
    this.saving.set(true);
    this.error.set(null);

    this.alertsService
      .updateAlert(this.alert().alertId, {
        // Leaving the description out clears it.
        alertText: this.form.getRawValue().alertText.trim() || undefined,
        version: this.version,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (alert) => this.saved.emit(alert),
        error: (error: HttpErrorResponse) => {
          this.saving.set(false);
          const code = error.error?.code;
          if (code === CONCURRENT_MODIFICATION) {
            this.outdated.set('Someone else changed this alert. Your text was not saved.');
          } else if (code === ALERT_NOT_FOUND) {
            this.outdated.set('This alert no longer exists.');
          } else if (!isHandledGlobally(error)) {
            this.error.set('The description could not be saved.');
          }
        },
      });
  }
}
