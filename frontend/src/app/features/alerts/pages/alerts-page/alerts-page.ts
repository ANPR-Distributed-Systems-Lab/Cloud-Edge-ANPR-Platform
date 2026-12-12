import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import {
  AlertPage,
  AlertsService,
  AlertSortField,
  SortDirection,
} from '../../../../api/generated/operations';
import { isHandledGlobally } from '../../../../core/http/error-messages';
import { NotificationService } from '../../../../core/notification.service';

const PAGE_SIZE = 20;

/** View 6: the alert list of the account, one page at a time (GET /api/v1/alerts). */
@Component({
  selector: 'app-alerts-page',
  imports: [DatePipe],
  templateUrl: './alerts-page.html',
  styleUrl: './alerts-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertsPage {
  private readonly alertsService = inject(AlertsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;

  protected readonly SortField = AlertSortField;
  protected readonly list = signal<AlertPage | null>(null);
  protected readonly pageNumber = signal(0);
  protected readonly sort = signal(AlertSortField.CreatedAt);
  protected readonly direction = signal(SortDirection.Desc);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  constructor() {
    this.load(0);
  }

  /** The same column again turns the order around; another column starts with the newest. */
  protected sortBy(field: AlertSortField): void {
    const reversed = this.sort() === field && this.direction() === SortDirection.Desc;
    this.sort.set(field);
    this.direction.set(reversed ? SortDirection.Asc : SortDirection.Desc);
    this.load(0);
  }

  protected ariaSort(field: AlertSortField): 'ascending' | 'descending' | 'none' {
    if (this.sort() !== field) {
      return 'none';
    }
    return this.direction() === SortDirection.Asc ? 'ascending' : 'descending';
  }

  protected load(pageNumber: number): void {
    // A slow earlier answer must not replace the newer one.
    this.request?.unsubscribe();
    this.notifications.clear();
    this.pageNumber.set(pageNumber);
    this.loading.set(true);
    this.error.set(null);

    this.request = this.alertsService
      .listAlerts(pageNumber, PAGE_SIZE, this.sort(), this.direction())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => {
          this.list.set(list);
          this.loading.set(false);
        },
        error: (error: HttpErrorResponse) => {
          // The error interceptor already shows the global ones; the page adds the retry button.
          this.error.set(isHandledGlobally(error) ? '' : 'The alerts could not be loaded.');
          this.loading.set(false);
        },
      });
  }
}
