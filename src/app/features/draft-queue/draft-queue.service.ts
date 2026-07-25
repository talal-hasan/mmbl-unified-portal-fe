import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { debounceTime, distinctUntilChanged, switchMap, catchError } from 'rxjs/operators';
import { Subject, of, Subscription } from 'rxjs';

// ── API shapes (from actual response) ────────────────────────────────────────
export interface DraftCaseApi {
  id: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  receivedAt: string;
  similarity: boolean;      // false = no similar case; true = potential duplicate
  emailBody: string;
  attachments: boolean;
}

export interface DraftListResponse {
  status: number;
  message: string;
  totalRecords: number;
  records: {
    source: string;
    status: string;
    data: DraftCaseApi[];
  };
}

export interface DraftQueueParams {
  start: number;
  pageSize: number;
  sort: string;
  sortOrder: 'asc' | 'desc';
}

@Injectable({ providedIn: 'root' })
export class DraftQueueService {
  private http = inject(HttpClient);

  // Single source of truth for the API base — comes from environment / env.js
  private readonly base = environment.apiBaseUrl;

  // ── State ──────────────────────────────────────────────────────────────────
  readonly cases        = signal<DraftCaseApi[]>([]);
  readonly totalRecords = signal(0);
  readonly loading      = signal(false);
  readonly error        = signal<string | null>(null);

  readonly params = signal<DraftQueueParams>({
    start: 0,
    pageSize: 25,
    sort: 'receivedAt',
    sortOrder: 'desc',
  });

  readonly stats = computed(() => {
    const all = this.cases();
    return {
      awaitingDraft:   all.length,
      withSimilarity:  all.filter(c => c.similarity).length,
      withAttachments: all.filter(c => c.attachments).length,
    };
  });

  // ── Search ─────────────────────────────────────────────────────────────────
  private searchSubject = new Subject<string>();
  readonly searchQuery  = signal('');
  readonly isSearchMode = computed(() => this.searchQuery().trim().length > 0);

  constructor() {
    this.searchSubject.pipe(
      debounceTime(400),
      distinctUntilChanged(),
      switchMap(q => {
        if (!q.trim()) {
          this.searchQuery.set('');
          return of(null);
        }
        this.loading.set(true);
        this.error.set(null);
        const p = this.params();
        const params = new HttpParams()
          .set('q', q)
          .set('source', 'email')
          .set('status', 'draft')
          .set('start',     p.start)
          .set('pageSize',  p.pageSize)
          .set('sort',      p.sort)
          .set('sortOrder', p.sortOrder);
        return this.http
          .get<DraftListResponse>(`${this.base}/case-management/cases/search`, { params })
          .pipe(catchError(err => {
            this.error.set(err.message ?? 'Search failed');
            this.loading.set(false);
            return of(null);
          }));
      })
    ).subscribe(res => {
      if (res) {
        this.cases.set(res.records?.data ?? []);
        this.totalRecords.set(res.totalRecords ?? 0);
      }
      this.loading.set(false);
    });
  }

  // ── Load ───────────────────────────────────────────────────────────────────
  private loadSub?: Subscription;

  load(): void {
    this.loadSub?.unsubscribe(); // cancel any in-flight request so overlapping calls can't race/clobber each other
    this.loading.set(true);
    this.error.set(null);
    const p = this.params();
    const params = new HttpParams()
      .set('source',    'email')
      .set('status',    'draft')
      .set('start',     p.start)
      .set('pageSize',  p.pageSize)
      .set('sort',      p.sort)
      .set('sortOrder', p.sortOrder);

    this.loadSub = this.http
      .get<DraftListResponse>(`${this.base}/case-management/cases`, { params })
      .pipe(catchError(err => {
        this.error.set(err.message ?? 'Failed to load draft cases');
        this.loading.set(false);
        return of(null);
      }))
      .subscribe(res => {
        if (res) {
          this.cases.set(res.records?.data ?? []);
          this.totalRecords.set(res.totalRecords ?? 0);
        }
        this.loading.set(false);
      });
  }

  // ── Search trigger ─────────────────────────────────────────────────────────
  search(q: string): void {
    this.searchQuery.set(q);
    if (!q.trim()) { this.load(); return; }
    this.searchSubject.next(q);
  }

  // ── Param updates ──────────────────────────────────────────────────────────
  setSort(sort: string, sortOrder: 'asc' | 'desc'): void {
    this.params.update(p => ({ ...p, sort, sortOrder, start: 0 }));
    this.isSearchMode() ? this.searchSubject.next(this.searchQuery()) : this.load();
  }

  setPage(start: number): void {
    this.params.update(p => ({ ...p, start }));
    this.isSearchMode() ? this.searchSubject.next(this.searchQuery()) : this.load();
  }

  setPageSize(pageSize: number): void {
    this.params.update(p => ({ ...p, pageSize, start: 0 }));
    this.isSearchMode() ? this.searchSubject.next(this.searchQuery()) : this.load();
  }

  // ── Pagination helpers ─────────────────────────────────────────────────────
  readonly hasMore = computed(() =>
    this.params().start + this.cases().length < this.totalRecords()
  );
  readonly remainingCount = computed(() =>
    Math.max(0, this.totalRecords() - this.params().start - this.cases().length)
  );
}
