import { Component, HostListener, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { GlobalSearchService } from '../../../core/services/global-search.service';

interface QuickLink {
  keywords: string[];
  label: string;
  hint: string;
  icon: string;
  path: string;
  queryParams?: Record<string, string>;
}

const QUICK_LINKS: QuickLink[] = [
  { keywords: ['draft', 'drafts'], label: 'Draft Cases', hint: 'Go to the draft queue', icon: 'drafts', path: '/draft-cases' },
  { keywords: ['case', 'cases'], label: 'Cases', hint: 'Go to the confirmed cases list', icon: 'folder_open', path: '/cases' },
  { keywords: ['breach', 'breached'], label: 'Breached Cases', hint: 'Cases past their TAT', icon: 'gpp_maybe', path: '/cases', queryParams: { filter: 'breached' } },
  { keywords: ['todo', 'todos', 'task', 'tasks'], label: 'To-Do', hint: 'Go to your task list', icon: 'checklist', path: '/todos' },
  { keywords: ['report', 'reports'], label: 'Reports', hint: 'Go to reports', icon: 'bar_chart', path: '/reports' },
  { keywords: ['dashboard', 'home'], label: 'Dashboard', hint: 'Go to the dashboard', icon: 'dashboard', path: '/dashboard' },
];

@Component({
  selector: 'app-global-search',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule],
  templateUrl: './global-search.component.html',
  styleUrl: './global-search.component.scss',
})
export class GlobalSearchComponent {
  private router = inject(Router);
  protected svc = inject(GlobalSearchService);

  open = this.svc.isOpen;
  query = '';
  private debounceHandle: ReturnType<typeof setTimeout> | null = null;

  matchingLinks = computed(() => {
    const q = this.query.trim().toLowerCase();
    if (!q) return QUICK_LINKS;
    return QUICK_LINKS.filter(l => l.keywords.some(k => k.includes(q) || q.includes(k)));
  });

  @HostListener('document:keydown', ['$event'])
  onKeydown(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      this.toggle();
    } else if (e.key === 'Escape' && this.open()) {
      this.close();
    }
  }

  toggle(): void {
    this.open() ? this.close() : this.show();
  }

  show(): void {
    this.query = '';
    this.svc.openPalette();
  }

  close(): void {
    this.svc.closePalette();
  }

  onQueryChange(): void {
    if (this.debounceHandle) clearTimeout(this.debounceHandle);
    this.debounceHandle = setTimeout(() => this.svc.search(this.query), 300);
  }

  goTo(link: QuickLink): void {
    this.router.navigate([link.path], link.queryParams ? { queryParams: link.queryParams } : {});
    this.close();
  }

  openResult(id: string, kind: 'draft' | 'confirmed'): void {
    this.router.navigate([kind === 'draft' ? '/draft-cases' : '/cases', id]);
    this.close();
  }
}
