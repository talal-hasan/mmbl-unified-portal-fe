import {
  Component, inject, output, signal, computed,
  ViewChild, ElementRef, AfterViewInit, OnDestroy, HostListener
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule, NavigationEnd } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { filter } from 'rxjs/operators';
import { Subscription } from 'rxjs';
import { ThemeService } from '../core/services/theme.service';
import { AuthService } from '../core/services/auth.service';
import { CasesService } from '../features/cases/cases.service';
import { DraftQueueService } from '../features/draft-queue/draft-queue.service';
import { GlobalSearchService } from '../core/services/global-search.service';
import { BrandingService } from '../core/services/branding.service';

interface NavItem { label: string; path: string; queryParams?: Record<string, string>; badge?: number; }
interface Notification {
  id: number; title: string; message: string;
  time: string; read: boolean; type: 'info'|'warning'|'success'|'error';
}

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [CommonModule, RouterModule, MatIconModule, MatMenuModule, MatButtonModule, MatDividerModule, MatTooltipModule],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
})
export class HeaderComponent implements AfterViewInit, OnDestroy {
  toggleSidebar = output<void>();

  themeService = inject(ThemeService);
  authService  = inject(AuthService);
  casesService = inject(CasesService);
  draftQueueService = inject(DraftQueueService);
  globalSearchService = inject(GlobalSearchService);
  brandingService = inject(BrandingService);
  router       = inject(Router);

  isFullscreen = signal(!!document.fullscreenElement);

  toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  @HostListener('document:fullscreenchange')
  onFullscreenChange(): void {
    this.isFullscreen.set(!!document.fullscreenElement);
  }

  constructor() {
    // Header is mounted app-wide, so kick these off here — the nav badges
    // need real totals even before the user has visited Draft Cases / Cases.
    this.draftQueueService.load();
    this.casesService.loadConfirmedCases();
  }

  @ViewChild('navScroll') navScrollEl!: ElementRef<HTMLElement>;

  private routerSub!: Subscription;
  currentPath = signal('');
  canScrollLeft  = false;
  canScrollRight = false;

  // Live badge counts from the actual API totals (same numbers shown on each list's KPI card)
  readonly draftCount = computed(() => this.draftQueueService.totalRecords());
  readonly casesCount = computed(() => this.casesService.totalRecords());

  readonly navItems = computed<NavItem[]>(() => [
    { label: 'Dashboard',   path: '/dashboard' },
    { label: 'Manual Case', path: '/cms-cases/new' },
    { label: 'Draft Cases', path: '/draft-cases', badge: this.draftCount() },
    { label: 'Cases',       path: '/cases', badge: this.casesCount() },
    { label: 'Ongoing',     path: '/cases', queryParams: { filter: 'ongoing' } },
    { label: 'Breached',    path: '/cases', queryParams: { filter: 'breached' } },
    { label: 'Reports',     path: '/reports' },
  ]);

  readonly userInitials = computed(() => {
    const name = this.authService.user()?.name ?? 'U';
    return name.split(' ').map((p: string) => p[0]).slice(0, 2).join('').toUpperCase();
  });

  notifications = signal<Notification[]>([
    { id: 1, title: 'SLA Breach Alert',      message: '4 cases will breach within 2 hours', time: '5 min ago',  read: false, type: 'warning' },
    { id: 2, title: 'New Draft Ingested',    message: 'Email from ahmed.raza@example.com',  time: '10 min ago', read: false, type: 'info' },
    { id: 3, title: 'Case TC-8892 Resolved', message: 'Closed by Abdullah Kamran',          time: '1h ago',     read: true,  type: 'success' },
    { id: 4, title: 'System Sync Complete',  message: 'CMS sync completed: 142 records',    time: '2h ago',     read: true,  type: 'success' },
  ]);

  unreadCount = computed(() => this.notifications().filter(n => !n.read).length);

  ngAfterViewInit(): void {
    this.routerSub = this.router.events
      .pipe(filter(e => e instanceof NavigationEnd))
      .subscribe((e: any) => this.currentPath.set(e.urlAfterRedirects));
    this.currentPath.set(this.router.url);
    setTimeout(() => this.updateScrollState(), 100);
  }

  ngOnDestroy(): void { this.routerSub?.unsubscribe(); }

  isActive(item: NavItem): boolean {
    const [path, queryString] = this.currentPath().split('?');
    if (path !== item.path) return false;

    const currentParams = new URLSearchParams(queryString ?? '');
    const wantedParams = item.queryParams ?? {};
    const wantedKeys = Object.keys(wantedParams);

    // Must match exactly: same keys present, same values, nothing extra.
    if ([...currentParams.keys()].length !== wantedKeys.length) return false;
    return wantedKeys.every(k => currentParams.get(k) === wantedParams[k]);
  }

  onNavClick(item: NavItem): void { /* router handles navigation */ }

  scrollNav(dir: 1 | -1): void {
    const el = this.navScrollEl?.nativeElement;
    if (!el) return;
    el.scrollBy({ left: dir * 180, behavior: 'smooth' });
    setTimeout(() => this.updateScrollState(), 350);
  }

  updateScrollState(): void {
    const el = this.navScrollEl?.nativeElement;
    if (!el) return;
    this.canScrollLeft  = el.scrollLeft > 0;
    this.canScrollRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
  }

  markAsRead(id: number): void {
    this.notifications.update(ns => ns.map(n => n.id === id ? { ...n, read: true } : n));
  }

  navigateToProfile():       void { this.router.navigate(['/dashboard/profile']); }
  navigateToSettings():      void { this.router.navigate(['/dashboard/settings']); }
  navigateToNotifications(): void { this.router.navigate(['/dashboard/pages/notifications']); }
  logout():                  void { this.authService.logout(); }
}
