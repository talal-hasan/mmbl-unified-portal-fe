import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { debounceTime, distinctUntilChanged, switchMap, catchError } from 'rxjs/operators';
import { Subject, of } from 'rxjs';

// ── API shapes ────────────────────────────────────────────────────────────────
// Mirrors DraftCaseApi from draft-queue.service.ts — same list/search endpoint,
// same response envelope, only the `status` query param differs (CONFIRMED
// instead of draft). Fields here are a starting point based on the draft
// case shape; confirm against the real confirmed-case response and extend
// as needed (e.g. assignedTo, currentDepartment) once available.
export interface ConfirmedCaseApi {
  id: string;
  caseNo?: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  receivedAt: string;
  priority?: string;
  caseStatus?: string;
  assignedTo?: string | null;
  currentDepartment?: string | null;
  attachments: boolean;
}

export interface ConfirmedCaseListResponse {
  status: number;
  message: string;
  totalRecords: number;
  records: {
    source: string;
    status: string;
    data: ConfirmedCaseApi[];
  };
}

export interface ConfirmedCaseParams {
  start: number;
  pageSize: number;
  sort: string;
  sortOrder: 'asc' | 'desc';
}

@Injectable({ providedIn: 'root' })
export class ConfirmedCasesService {
  private http = inject(HttpClient);
  private readonly base = environment.apiBaseUrl;

  // ── State ──────────────────────────────────────────────────────────────────
  readonly cases        = signal<ConfirmedCaseApi[]>([]);
  readonly totalRecords = signal(0);
  readonly loading      = signal(false);
  readonly error        = signal<string | null>(null);

  readonly params = signal<ConfirmedCaseParams>({
    start: 0,
    pageSize: 25,
    sort: 'receivedAt',
    sortOrder: 'desc',
  });

  readonly stats = computed(() => {
    const all = this.cases();
    return {
      total:           all.length,
      withAttachments: all.filter(c => c.attachments).length,
      unassigned:      all.filter(c => !c.assignedTo).length,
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
          .set('status', 'CONFIRMED')
          .set('start',     p.start)
          .set('pageSize',  p.pageSize)
          .set('sort',      p.sort)
          .set('sortOrder', p.sortOrder);
        return this.http
          .get<ConfirmedCaseListResponse>(`${this.base}/case-management/cases/search`, { params })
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
  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const p = this.params();
    const params = new HttpParams()
      .set('status',    'CONFIRMED')
      .set('start',     p.start)
      .set('pageSize',  p.pageSize)
      .set('sort',      p.sort)
      .set('sortOrder', p.sortOrder);

    this.http
      .get<ConfirmedCaseListResponse>(`${this.base}/case-management/cases`, { params })
      .pipe(catchError(err => {
        this.error.set(err.message ?? 'Failed to load confirmed cases');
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
