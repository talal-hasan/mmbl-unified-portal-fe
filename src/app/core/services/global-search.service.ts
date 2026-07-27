import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { environment } from '../../../environments/environment';

export interface GlobalSearchResult {
  id: string;
  subject: string;
  senderName: string;
  receivedAt: string;
  kind: 'draft' | 'confirmed';
}

interface CaseSearchResponse {
  status: number;
  message: string;
  totalRecords: number;
  records: {
    source: string;
    status: string;
    data: { id: string; subject: string; senderName: string; receivedAt: string }[];
  };
}

/**
 * Global search — real backend calls against GET /case-management/cases/search,
 * queried once per status (draft, confirmed) since the endpoint only accepts a
 * single status filter, then merged into one result set for the command palette.
 */
@Injectable({ providedIn: 'root' })
export class GlobalSearchService {
  private http = inject(HttpClient);
  private base = environment.apiBaseUrl;

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly results = signal<GlobalSearchResult[]>([]);
  readonly isOpen = signal(false);

  openPalette(): void { this.isOpen.set(true); }
  closePalette(): void { this.isOpen.set(false); this.results.set([]); this.error.set(null); }
  togglePalette(): void { this.isOpen() ? this.closePalette() : this.openPalette(); }

  search(q: string): void {
    const query = q.trim();
    if (!query) {
      this.results.set([]);
      this.error.set(null);
      return;
    }

    this.loading.set(true);
    this.error.set(null);

    const draft$ = this.searchByStatus(query, 'draft').pipe(map(items => items.map(i => ({ ...i, kind: 'draft' as const }))));
    const confirmed$ = this.searchByStatus(query, 'confirmed').pipe(map(items => items.map(i => ({ ...i, kind: 'confirmed' as const }))));

    forkJoin([draft$, confirmed$]).subscribe(([draftResults, confirmedResults]) => {
      this.loading.set(false);
      this.results.set([...draftResults, ...confirmedResults]);
    });
  }

  private searchByStatus(q: string, status: 'draft' | 'confirmed') {
    const params = new HttpParams().set('q', q).set('source', 'email').set('status', status).set('pageSize', 8);
    return this.http.get<CaseSearchResponse>(`${this.base}/case-management/cases/search`, { params }).pipe(
      map(res => res.records?.data ?? []),
      catchError(err => {
        this.error.set(err.error?.message ?? err.message ?? 'Search failed');
        return of([]);
      })
    );
  }

  clear(): void {
    this.results.set([]);
    this.error.set(null);
  }
}
