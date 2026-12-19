import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { isActive, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Folder, FolderOpen, LucideAngularModule } from 'lucide-angular';
import { AuthService } from './core/auth.service';
import { HeaderSearch } from './core/header-search/header-search';
import { NotificationService } from './core/notification.service';

@Component({
  selector: 'app-root',
  imports: [HeaderSearch, RouterOutlet, RouterLink, RouterLinkActive, LucideAngularModule],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly notifications = inject(NotificationService);
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** The menu is for signed-in users; without Cognito (local development) it is always shown. */
  protected readonly showMenu = computed(() => !this.auth.enabled || this.auth.signedIn());

  /** The plate search has a plate field of its own, so the top bar shows none there. */
  protected readonly onPlateSearch = isActive('/search', this.router);

  /** Groups of the side menu: open or collapsed. */
  protected readonly detectionsOpen = signal(true);
  protected readonly deviceOpen = signal(true);
  protected readonly configOpen = signal(true);

  /** Menu items are folders; the open one is the current page. */
  protected readonly icons = { Folder, FolderOpen };

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/login');
  }
}
