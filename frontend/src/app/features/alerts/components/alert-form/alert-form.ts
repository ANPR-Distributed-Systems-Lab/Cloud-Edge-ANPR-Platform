import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { AlertResponse, AlertsService } from '../../../../api/generated/operations';
import { isHandledGlobally } from '../../../../core/http/error-messages';
import { NotificationService } from '../../../../core/notification.service';

const PLATE_PATTERN = /^[A-Z0-9]{2,10}$/;
export const MAX_TEXT_LENGTH = 500;
const ALERT_ALREADY_EXISTS = 'ALERT_ALREADY_EXISTS';

/** People write "sg 810aj"; the API takes SG810AJ. */
function normalizePlate(plate: string): string {
  return plate.replace(/\s/g, '').toUpperCase();
}

function plateFormat(control: AbstractControl<string>): ValidationErrors | null {
  return PLATE_PATTERN.test(normalizePlate(control.value)) ? null : { format: true };
}

/** View 6: adds an alert for a plate (POST /api/v1/alerts). */
@Component({
  selector: 'app-alert-form',
  imports: [ReactiveFormsModule],
  templateUrl: './alert-form.html',
  styleUrl: './alert-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertForm {
  private readonly alertsService = inject(AlertsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  readonly created = output<AlertResponse>();
  readonly cancelled = output<void>();

  protected readonly form = this.fb.group({
    plate: ['', plateFormat],
    alertText: ['', Validators.maxLength(MAX_TEXT_LENGTH)],
  });
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected submit(): void {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.saving()) {
      return;
    }
    this.notifications.clear();
    this.saving.set(true);
    this.error.set(null);

    const { plate, alertText } = this.form.getRawValue();
    this.alertsService
      .createAlert({
        plate: normalizePlate(plate),
        // An empty description is left out, so the list shows a dash.
        alertText: alertText.trim() || undefined,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (alert) => this.created.emit(alert),
        error: (error: HttpErrorResponse) => {
          this.saving.set(false);
          if (error.error?.code === ALERT_ALREADY_EXISTS) {
            // Goes away by itself as soon as the plate is changed.
            this.form.controls.plate.setErrors({ taken: true });
          } else if (!isHandledGlobally(error)) {
            this.error.set('The alert could not be added.');
          }
        },
      });
  }
}
