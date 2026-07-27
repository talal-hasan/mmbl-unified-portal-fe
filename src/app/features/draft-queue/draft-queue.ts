import { Component, inject, OnInit, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRippleModule } from '@angular/material/core';
import { SelectionModel } from '@angular/cdk/collections';
import { DraftQueueService, DraftCaseApi } from './draft-queue.service';

@Component({
  selector: 'app-draft-queue',
  standalone: true,
  imports: [
    CommonModule, FormsModule,
    MatIconModule, MatTooltipModule, MatMenuModule,
    MatSnackBarModule, MatProgressSpinnerModule, MatRippleModule,
  ],
  templateUrl: './draft-queue.html',
  styleUrl: './draft-queue.scss',
})
export class DraftQueueComponent implements OnInit {
  protected svc    = inject(DraftQueueService);
  private router   = inject(Router);
  private snackBar = inject(MatSnackBar);

  // Expose service signals directly to the template
  readonly cases        = this.svc.cases;
  readonly loading      = this.svc.loading;
  readonly error        = this.svc.error;
  readonly stats        = this.svc.stats;
  readonly totalRecords = this.svc.totalRecords;
  readonly hasMore      = this.svc.hasMore;
  readonly remainingCount = this.svc.remainingCount;
  readonly isSearchMode = this.svc.isSearchMode;

  readonly pageSizeOptions = [10, 25, 50, 100];

  // Column sorting state
  sortCol: string = 'receivedAt';
  sortDir: 'asc' | 'desc' = 'desc';

  // Selection
  selection = new SelectionModel<DraftCaseApi>(true, []);

  ngOnInit(): void {
    this.svc.load();
  }

  // ── Search ────────────────────────────────────────────────────────────────
  onSearch(event: Event): void {
    const q = (event.target as HTMLInputElement).value;
    this.svc.search(q);
    this.selection.clear();
  }

  clearSearch(): void {
    this.svc.search('');
    this.selection.clear();
  }

  // ── Sorting ───────────────────────────────────────────────────────────────
  sortBy(col: string): void {
    if (this.sortCol === col) {
      this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortCol = col;
      this.sortDir = 'desc';
    }
    this.svc.setSort(this.sortCol, this.sortDir);
    this.selection.clear();
  }

  getSortIcon(col: string): string {
    if (this.sortCol !== col) return 'unfold_more';
    return this.sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }

  // ── Pagination ────────────────────────────────────────────────────────────
  loadMore(): void {
    const p = this.svc.params();
    this.svc.setPage(p.start + p.pageSize);
  }

  changePageSize(size: number): void {
    this.svc.setPageSize(size);
    this.selection.clear();
  }

  // ── Selection ─────────────────────────────────────────────────────────────
  isAllSelected(): boolean {
    return this.cases().length > 0 && this.selection.selected.length === this.cases().length;
  }
  masterToggle(): void {
    this.isAllSelected()
      ? this.selection.clear()
      : this.cases().forEach(c => this.selection.select(c));
  }

  // ── Row actions ───────────────────────────────────────────────────────────
  openDetail(c: DraftCaseApi): void {
    this.router.navigate(['/draft-cases', c.id]);
  }

  confirmNew(c: DraftCaseApi, event: MouseEvent): void {
    event.stopPropagation();
    this.snackBar.open(`Confirming ${c.id} as new case…`, 'Close', { duration: 3000 });
    // TODO: POST /api/cases/drafts/:id/confirm
  }

  rejectDraft(c: DraftCaseApi, event: MouseEvent): void {
    event.stopPropagation();
    this.snackBar.open(`Rejecting ${c.id}…`, 'Close', { duration: 3000 });
    // TODO: POST /api/cases/drafts/:id/reject
  }

  bulkConfirm(): void {
    const ids = this.selection.selected.map(c => c.id);
    this.snackBar.open(`Bulk confirming ${ids.length} draft(s)…`, 'Close', { duration: 3000 });
    this.selection.clear();
    // TODO: POST /api/cases/drafts/bulk-confirm
  }

  // ── Display helpers ───────────────────────────────────────────────────────
  relativeTime(iso: string): string {
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.floor(diff / 60000);
    if (m < 1)  return 'just now';
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    if (d < 7)  return `${d}d ago`;
    return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
  }

  formatDate(iso: string): string {
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: true,
    });
  }

  // similarity: false = no match found, true = potential duplicate
  similarityLabel(s: boolean): string { return s ? 'Similar found' : 'No match'; }
  similarityClass(s: boolean): string { return s ? 'sim-yes' : 'sim-no'; }

  getDisplayedResults(): string {
    const p = this.svc.params();
    const shown = p.start + this.cases().length;
    const total = this.totalRecords();
    if (total === 0) return '0 results';
    return `${p.start + 1}–${shown} of ${total} drafts`;
  }
}
