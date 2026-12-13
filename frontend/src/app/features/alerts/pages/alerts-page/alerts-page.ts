import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { debounceTime, filter, map, Subscription } from 'rxjs';
import {
  AlertPage,
  AlertResponse,
  AlertsService,
  AlertSortField,
  SortDirection,
} from '../../../../api/generated/operations';
import { isHandledGlobally } from '../../../../core/http/error-messages';
import { NotificationService } from '../../../../core/notification.service';
import { AlertForm } from '../../components/alert-form/alert-form';
import { AlertHistory } from '../../components/alert-history/alert-history';
import { ALERT_NOT_FOUND, AlertTextForm } from '../../components/alert-text-form/alert-text-form';

const PAGE_SIZE = 20;
const SEARCH_DELAY_MS = 250;
const MAX_PLATE_LENGTH = 10;

/** The API takes the beginning of a plate in capitals, without spaces or dashes. */
function toPlatePrefix(text: string): string {
  return text
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, MAX_PLATE_LENGTH);
}

/** View 6: the alert list of the account, one page at a time (GET /api/v1/alerts). */
@Component({
  selector: 'app-alerts-page',
  imports: [AlertForm, AlertHistory, AlertTextForm, DatePipe, ReactiveFormsModule],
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

  /** The form for a new alert is open. */
  protected readonly adding = signal(false);
  /** Id of the alert whose description is being changed. */
  protected readonly editing = signal<string | null>(null);
  /** Id of the alert the user is asked about before it is deleted. */
  protected readonly confirming = signal<string | null>(null);
  protected readonly deleting = signal(false);
  /** Id of the alert whose history is open. */
  protected readonly opened = signal<string | null>(null);

  protected readonly search = new FormControl('', { nonNullable: true });
  /** The beginning of the plate the list is narrowed to; empty shows every alert. */
  protected readonly platePrefix = signal('');

  constructor() {
    this.search.valueChanges
      .pipe(
        // Asks once the typing pauses, not after every letter.
        debounceTime(SEARCH_DELAY_MS),
        map(toPlatePrefix),
        filter((prefix) => prefix !== this.platePrefix()),
        takeUntilDestroyed(),
      )
      .subscribe((prefix) => {
        this.platePrefix.set(prefix);
        this.load(0);
      });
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

  protected toggleHistory(alertId: string): void {
    this.opened.set(this.opened() === alertId ? null : alertId);
  }

  /** Newest first puts the new alert at the top of the list. */
  protected showCreated(alert: AlertResponse): void {
    this.adding.set(false);
    // The new alert may not match what was searched for.
    this.search.setValue('', { emitEvent: false });
    this.platePrefix.set('');
    this.sort.set(AlertSortField.CreatedAt);
    this.direction.set(SortDirection.Desc);
    this.load(0);
    this.notifications.success(`Alert for ${alert.plate} added.`);
  }

  protected showSaved(saved: AlertResponse): void {
    this.editing.set(null);
    // The order does not depend on the description, so only the row changes.
    this.list.update(
      (list) =>
        list && {
          ...list,
          items: list.items.map((alert) => (alert.alertId === saved.alertId ? saved : alert)),
        },
    );
    this.notifications.success(`Alert for ${saved.plate} saved.`);
  }

  protected delete(alert: AlertResponse): void {
    if (this.deleting()) {
      return;
    }
    this.notifications.clear();
    this.deleting.set(true);

    this.alertsService
      .deleteAlert(alert.alertId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.showDeleted(alert),
        error: (error: HttpErrorResponse) => {
          if (error.error?.code === ALERT_NOT_FOUND) {
            // Someone else was faster; the alert is gone either way.
            this.showDeleted(alert);
            return;
          }
          this.deleting.set(false);
          if (!isHandledGlobally(error)) {
            this.notifications.error('The alert could not be deleted.');
          }
        },
      });
  }

  private showDeleted(alert: AlertResponse): void {
    this.deleting.set(false);
    // The last alert of the last page takes that page with it.
    const pageIsEmpty = this.list()?.items.length === 1 && this.pageNumber() > 0;
    this.load(pageIsEmpty ? this.pageNumber() - 1 : this.pageNumber());
    this.notifications.success(`Alert for ${alert.plate} deleted.`);
  }

  protected load(pageNumber: number): void {
    // A slow earlier answer must not replace the newer one.
    this.request?.unsubscribe();
    this.notifications.clear();
    this.editing.set(null);
    this.confirming.set(null);
    this.opened.set(null);
    this.pageNumber.set(pageNumber);
    this.loading.set(true);
    this.error.set(null);

    this.request = this.alertsService
      .listAlerts(
        pageNumber,
        PAGE_SIZE,
        this.sort(),
        this.direction(),
        this.platePrefix() || undefined,
      )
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
