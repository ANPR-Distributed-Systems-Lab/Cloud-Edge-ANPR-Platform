import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Folder, FolderOpen, LucideAngularModule } from 'lucide-angular';
import { NotificationService } from './core/notification.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, LucideAngularModule],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly notifications = inject(NotificationService);

  /** Groups of the side menu: open or collapsed. */
  protected readonly detectionsOpen = signal(true);
  protected readonly deviceOpen = signal(true);
  protected readonly configOpen = signal(true);

  /** Menu items are folders; the open one is the current page. */
  protected readonly icons = { Folder, FolderOpen };
}
