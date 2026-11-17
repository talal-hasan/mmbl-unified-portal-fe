import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { debounceTime, distinctUntilChanged, switchMap, catchError, map } from 'rxjs/operators';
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
  private searchSubject = new Subject<{ query: string; append: boolean }>();
  readonly searchQuery  = signal('');
  readonly isSearchMode = computed(() => this.searchQuery().trim().length > 0);

  constructor() {
    this.searchSubject.pipe(
      debounceTime(400),
      distinctUntilChanged(),
      switchMap(({ query, append }) => {
        const q = query;
        if (!q.trim()) {
          this.searchQuery.set('');
          return of({ response: null as DraftListResponse | null, append });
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
          .pipe(map(response => ({ response, append })), catchError(err => {
            this.error.set(err.message ?? 'Search failed');
            this.loading.set(false);
            return of({ response: null as DraftListResponse | null, append });
          }));
      })
    ).subscribe(({ response, append }) => {
      if (response) {
        const page = response.records?.data ?? [];
        this.cases.update(current => append ? [...current, ...page] : page);
        this.totalRecords.set(response.totalRecords ?? 0);
      }
      this.loading.set(false);
    });
  }

  // ── Load ───────────────────────────────────────────────────────────────────
  private loadSub?: Subscription;

  load(append = false): void {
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
          const page = res.records?.data ?? [];
          this.cases.update(current => append ? [...current, ...page] : page);
          this.totalRecords.set(res.totalRecords ?? 0);
        }
        this.loading.set(false);
      });
  }

  // ── Search trigger ─────────────────────────────────────────────────────────
  search(q: string, append = false): void {
    if (!append) this.params.update(p => ({ ...p, start: 0 }));
    this.searchQuery.set(q);
    if (!q.trim()) { this.load(); return; }
    this.searchSubject.next({ query: q, append });
  }

  // ── Param updates ──────────────────────────────────────────────────────────
  setSort(sort: string, sortOrder: 'asc' | 'desc'): void {
    this.params.update(p => ({ ...p, sort, sortOrder, start: 0 }));
    this.isSearchMode() ? this.search(this.searchQuery()) : this.load();
  }

  setPage(start: number): void {
    this.params.update(p => ({ ...p, start }));
    const append = start > 0;
    this.isSearchMode() ? this.searchSubject.next({ query: this.searchQuery(), append }) : this.load(append);
  }

  setPageSize(pageSize: number): void {
    this.params.update(p => ({ ...p, pageSize, start: 0 }));
    this.isSearchMode() ? this.search(this.searchQuery()) : this.load();
  }

  // ── Pagination helpers ─────────────────────────────────────────────────────
  readonly hasMore = computed(() => this.cases().length < this.totalRecords());
  readonly remainingCount = computed(() => Math.max(0, this.totalRecords() - this.cases().length));
}
