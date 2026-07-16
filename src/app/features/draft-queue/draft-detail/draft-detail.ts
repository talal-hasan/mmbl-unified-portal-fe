import { Component, inject, OnInit, OnDestroy, signal, computed, WritableSignal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { HttpClient } from '@angular/common/http';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { catchError, of } from 'rxjs';
import { DraftDetailService, AttachmentItem } from './draft-detail.service';
import { environment } from '../../../../environments/environment';

export interface IdentifierRow {
  id: string;
  value: string;
}

@Component({
  selector: 'app-draft-detail',
  standalone: true,
  imports: [
    CommonModule, FormsModule,
    MatIconModule, MatButtonModule, MatTooltipModule,
    MatMenuModule, MatSnackBarModule, MatProgressSpinnerModule,
  ],
  templateUrl: './draft-detail.html',
  styleUrl: './draft-detail.scss',
})
export class DraftDetailComponent implements OnInit, OnDestroy {
  protected svc       = inject(DraftDetailService);
  private route       = inject(ActivatedRoute);
  private router      = inject(Router);
  private snackBar    = inject(MatSnackBar);
  private sanitizer   = inject(DomSanitizer);
  private http        = inject(HttpClient);
  private base        = environment.apiBaseUrl;

  readonly detail             = this.svc.detail;
  readonly loading            = this.svc.loading;
  readonly error              = this.svc.error;
  readonly attachments        = this.svc.attachments;
  readonly attachmentsLoading = this.svc.attachmentsLoading;
  readonly attachmentsError   = this.svc.attachmentsError;

  caseNo = '';

  // ── Identifier rows ───────────────────────────────────────────────────────
  cnicRows    = signal<IdentifierRow[]>([]);
  contactRows = signal<IdentifierRow[]>([]);
  accountRows = signal<IdentifierRow[]>([]);

  // ── Right-panel tab ───────────────────────────────────────────────────────
  activeTab: 'email' | 'files' | 'activity' = 'email';

  // ── Attachment viewer ─────────────────────────────────────────────────────
  selectedAttachment  = signal<AttachmentItem | null>(null);
  activeViewerTab: 'preview' | 'text' = 'preview';
  previewBlobUrl      = signal<SafeResourceUrl | null>(null);  // blob: URL for display
  previewLoading      = signal(false);
  previewError        = signal<string | null>(null);

  // Track blob URLs created so we can revoke them on destroy (memory cleanup)
  private blobUrls: string[] = [];

  // ── Drag-drop ─────────────────────────────────────────────────────────────
  draggingOver: string | null = null;

  ngOnInit(): void {
    this.caseNo = this.route.snapshot.paramMap.get('caseNo') ?? '';
    this.svc.load(this.caseNo);

    // Seed identifier rows once data arrives — use an effect-like pattern
    const interval = setInterval(() => {
      const d = this.detail();
      if (d) {
        clearInterval(interval);
        this.seedRows(d);
      }
    }, 100);
  }

  ngOnDestroy(): void {
    // Revoke all blob URLs to prevent memory leaks
    this.blobUrls.forEach(u => URL.revokeObjectURL(u));
    this.svc.clear();
  }

  private seedRows(d: ReturnType<typeof this.detail>): void {
    if (!d) return;
    this.cnicRows.set(
      (d.caseData.cnic ?? []).map((v, i) => ({ id: `cnic-${i}`, value: v }))
    );
    this.contactRows.set(
      (d.caseData.contact ?? []).map((v, i) => ({ id: `contact-${i}`, value: v }))
    );
    this.accountRows.set(
      (d.caseData.accountNumber ?? []).map((v, i) => ({ id: `acc-${i}`, value: v }))
    );
  }

  // ── Identifier table actions ──────────────────────────────────────────────
  addRow(rows: WritableSignal<IdentifierRow[]>): void {
    rows.update((list: IdentifierRow[]) => [...list, { id: `row-${Date.now()}`, value: '' }]);
  }

  deleteRow(rows: WritableSignal<IdentifierRow[]>, id: string): void {
    rows.update((list: IdentifierRow[]) => list.filter(r => r.id !== id));
  }

  updateRow(rows: WritableSignal<IdentifierRow[]>, id: string, value: string): void {
    rows.update((list: IdentifierRow[]) => list.map(r => r.id === id ? { ...r, value } : r));
  }

  // ── Drag-drop from email body ─────────────────────────────────────────────
  onDragStart(event: DragEvent): void {
    const sel = window.getSelection()?.toString().trim();
    if (sel) event.dataTransfer?.setData('text/plain', sel);
  }

  onDragOver(event: DragEvent, zone: string): void {
    event.preventDefault();
    this.draggingOver = zone;
  }

  onDragLeave(): void { this.draggingOver = null; }

  onDrop(event: DragEvent, rows: WritableSignal<IdentifierRow[]>): void {
    event.preventDefault();
    this.draggingOver = null;
    const text = event.dataTransfer?.getData('text/plain')?.trim();
    if (!text) return;

    // Multi-line drop: split into separate rows
    const values = text.split(/\r?\n/).map(v => v.trim()).filter(v => v);
    rows.update((list: IdentifierRow[]) => {
      const next = [...list];
      values.forEach(v => {
        // Fill empty rows first, then append
        const empty = next.find(r => !r.value);
        if (empty) empty.value = v;
        else next.push({ id: `drop-${Date.now()}-${Math.random()}`, value: v });
      });
      return next;
    });
    this.snackBar.open(`${values.length} value(s) added`, 'Close', { duration: 2000 });
  }

  // ── Tab switch — lazy-load attachments on first visit ────────────────────
  switchTab(tab: 'email' | 'files' | 'activity'): void {
    this.activeTab = tab;
    if (tab === 'files' && !this.svc.attachmentsLoaded()) {
      this.svc.loadAttachments(this.caseNo);
    }
    // deselect when switching away
    if (tab !== 'files') this.selectedAttachment.set(null);
  }

  selectAttachment(att: AttachmentItem): void {
    // Revoke the previous blob URL to free memory
    const prev = this.previewBlobUrl();
    if (prev) {
      const url = (prev as any).changingThisBreaksApplicationSecurity ?? '';
      if (url.startsWith('blob:')) {
        URL.revokeObjectURL(url);
        this.blobUrls = this.blobUrls.filter(u => u !== url);
      }
    }

    this.selectedAttachment.set(att);
    this.activeViewerTab = 'preview';
    this.previewBlobUrl.set(null);
    this.previewError.set(null);

    // Only fetch a blob preview for pdf and image types
    const type = this.getFileType(att.inputFilePath);
    if (type === 'pdf' || type === 'image') {
      this.fetchPreviewBlob(att);
    }
  }

  /**
   * Fetch the file as a Blob via HttpClient — this carries the Bearer token
   * automatically (the auth interceptor adds it), bypassing both the 401 and
   * the X-Frame-Options restriction that blocked the iframe approach.
   */
  private fetchPreviewBlob(att: AttachmentItem): void {
    this.previewLoading.set(true);
    this.previewError.set(null);

    // Send inputFilePath as query param — the server resolves the file from its path
    const url = `${this.base}/case-management/cases/attachment/download`;
    const params = { filePath: att.inputFilePath };

    this.http.get(url, { responseType: 'blob', params }).pipe(
      catchError(err => {
        this.previewError.set(err.status === 401
          ? 'Unauthorized — token may have expired. Try refreshing.'
          : `Failed to load preview (${err.status ?? err.message})`);
        this.previewLoading.set(false);
        return of(null);
      })
    ).subscribe(blob => {
      if (!blob) return;
      const objectUrl = URL.createObjectURL(blob);
      this.blobUrls.push(objectUrl);                   // track for cleanup
      this.previewBlobUrl.set(
        this.sanitizer.bypassSecurityTrustResourceUrl(objectUrl)
      );
      this.previewLoading.set(false);
    });
  }

  closeViewer(): void {
    this.selectedAttachment.set(null);
    this.previewBlobUrl.set(null);
    this.previewError.set(null);
  }

  // Derive a display filename from the server path
  getFileName(path: string): string {
    return path.split('/').pop() ?? path;
  }

  // Derive file type from extension
  getFileType(path: string): 'pdf' | 'image' | 'document' {
    const ext = path.split('.').pop()?.toLowerCase() ?? '';
    if (ext === 'pdf') return 'pdf';
    if (['jpg','jpeg','png','gif','webp','bmp'].includes(ext)) return 'image';
    return 'document';
  }

  getFileIcon(path: string): string {
    const t = this.getFileType(path);
    return { pdf: 'picture_as_pdf', image: 'image', document: 'description' }[t];
  }

  // ── Actions ───────────────────────────────────────────────────────────────
  goBack(): void { this.router.navigate(['/draft-cases']); }

  confirmAsNew(): void {
    this.snackBar.open(`Confirming ${this.caseNo} as new case…`, 'Close', { duration: 3000 });
    // TODO: POST /case-management/cases/draft/:caseNo/confirm
  }

  assignToDept(dept: string): void {
    this.snackBar.open(`Assigned to ${dept}`, 'Close', { duration: 3000, panelClass: ['snack-success'] });
  }

  rejectDraft(): void {
    this.snackBar.open(`Draft ${this.caseNo} rejected`, 'Undo', { duration: 3000 });
    // TODO: POST /case-management/cases/draft/:caseNo/reject
  }

  // ── Helpers ───────────────────────────────────────────────────────────────
  departments = [
    'Fraud Investigation Unit',
    'Customer Care',
    'Compliance',
    'Data Resolution Unit',
    'Legal & Compliance Review',
    'Technical Operations',
  ];

  formatDate(iso: string): string {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: true,
    });
  }

  priorityClass(p: string): string {
    return { HIGH: 'pri-high', NORMAL: 'pri-normal', LOW: 'pri-low' }[p] ?? 'pri-normal';
  }

  priorityLabel(p: string): string {
    return { HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' }[p] ?? p;
  }
}
