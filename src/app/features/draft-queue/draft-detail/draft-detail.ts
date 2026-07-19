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
  previewContentType  = signal<string | null>(null);           // real MIME type from response header
  previewLoading      = signal(false);
  previewError        = signal<string | null>(null);

  // Track blob URLs created so we can revoke them on destroy (memory cleanup)
  private blobUrls: string[] = [];

  // ── Upload flow ───────────────────────────────────────────────────────────
  readonly ALLOWED_TYPES = [
    'application/pdf',
    'image/jpeg', 'image/png', 'image/gif', 'image/webp',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ];
  readonly ALLOWED_EXTENSIONS = ['.pdf','.jpg','.jpeg','.png','.gif','.webp','.doc','.docx','.xls','.xlsx'];
  readonly MAX_TOTAL_BYTES = 30 * 1024 * 1024; // 30 MB cumulative cap

  showUploadConfirm = false;
  pendingFiles: File[] = [];
  pendingTotalBytes = 0;
  uploadValidationError = '';
  readonly uploading    = this.svc.uploading;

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

  // ── Upload flow ───────────────────────────────────────────────────────────
  triggerUpload(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = this.ALLOWED_EXTENSIONS.join(',');
    input.onchange = (e) => this.onFilesSelected(e);
    input.click();
  }

  private currentAttachmentsBytes(): number {
    return this.attachments().reduce((sum, a) => sum + (a.sizeBytes ?? 0), 0);
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const selected = Array.from(input.files ?? []);
    if (!selected.length) return;

    this.uploadValidationError = '';
    const errors: string[] = [];

    const invalid = selected.filter(f =>
      !this.ALLOWED_TYPES.includes(f.type) && !this.isAllowedByExtension(f.name)
    );
    if (invalid.length) {
      errors.push(`${invalid.map(f => f.name).join(', ')}: unsupported file type.`);
    }

    const newBytes = selected.reduce((s, f) => s + f.size, 0);
    const afterTotal = this.currentAttachmentsBytes() + newBytes;
    if (afterTotal > this.MAX_TOTAL_BYTES) {
      errors.push(`Total size would exceed the 30 MB cap.`);
    }

    if (errors.length) {
      this.uploadValidationError = errors.join(' ');
      this.snackBar.open(this.uploadValidationError, 'Close', { duration: 6000 });
      return;
    }

    this.pendingFiles = selected.filter(f => !invalid.includes(f));
    this.pendingTotalBytes = newBytes;
    this.showUploadConfirm = true;
    input.value = '';
  }

  private isAllowedByExtension(name: string): boolean {
    const ext = '.' + name.split('.').pop()!.toLowerCase();
    return this.ALLOWED_EXTENSIONS.includes(ext);
  }

  formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }

  confirmUpload(): void {
    const files = this.pendingFiles;
    this.svc.uploadAttachments(this.caseNo, files).subscribe(res => {
      if (res) {
        this.snackBar.open(`${files.length} file(s) uploaded`, 'Close', { duration: 3500, panelClass: ['snack-success'] });
        this.svc.loadAttachments(this.caseNo, true); // force refresh the list
        this.showUploadConfirm = false;
        this.pendingFiles = [];
        this.pendingTotalBytes = 0;
      } else {
        // svc.uploadError signal is already set — surface it
        this.snackBar.open(this.svc.uploadError() ?? 'Upload failed', 'Close', { duration: 5000, panelClass: ['snack-error'] });
      }
    });
  }

  cancelUpload(): void {
    this.showUploadConfirm = false;
    this.pendingFiles = [];
    this.pendingTotalBytes = 0;
    this.uploadValidationError = '';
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
    this.previewContentType.set(null);
    this.previewError.set(null);

    this.fetchPreviewBlob(att);
  }

  /**
   * Fetch the file as a Blob via HttpClient — this carries the Bearer token
   * automatically (the auth interceptor adds it). We don't know the file's
   * real type upfront (fileName/contentType come back null from the list
   * API), so we read the actual Content-Type from the response HEADER to
   * decide how to render it — never guess from a filename extension.
   */
  private fetchPreviewBlob(att: AttachmentItem): void {
    this.previewLoading.set(true);
    this.previewError.set(null);

    const url = this.svc.contentUrl(this.caseNo, att.attachmentId);

    this.http.get(url, { responseType: 'blob', observe: 'response' }).pipe(
      catchError(err => {
        this.previewError.set(err.status === 401
          ? 'Unauthorized — token may have expired. Try refreshing.'
          : `Failed to load preview (${err.status ?? err.message})`);
        this.previewLoading.set(false);
        return of(null);
      })
    ).subscribe(response => {
      if (!response || !response.body) return;
      const contentType = response.headers.get('Content-Type') ?? response.body.type ?? 'application/octet-stream';
      this.previewContentType.set(contentType);

      const objectUrl = URL.createObjectURL(response.body);
      this.blobUrls.push(objectUrl);
      this.previewBlobUrl.set(
        this.sanitizer.bypassSecurityTrustResourceUrl(objectUrl)
      );
      this.previewLoading.set(false);
    });
  }

  closeViewer(): void {
    this.selectedAttachment.set(null);
    this.previewBlobUrl.set(null);
    this.previewContentType.set(null);
    this.previewError.set(null);
  }

  /** Renderer to use based on the real Content-Type header (not filename guessing) */
  getRenderMode(): 'pdf' | 'image' | 'other' {
    const ct = this.previewContentType();
    if (!ct) return 'other';
    if (ct.includes('pdf')) return 'pdf';
    if (ct.startsWith('image/')) return 'image';
    return 'other';
  }

  // Display label — backend doesn't return fileName yet, so fall back to a
  // stable, readable placeholder using the attachment's own ID.
  getFileName(att: AttachmentItem): string {
    return att.fileName ?? `Attachment #${att.attachmentId}`;
  }

  getFileIcon(att: AttachmentItem): string {
    const ct = att.contentType ?? this.previewContentType() ?? '';
    if (ct.includes('pdf')) return 'picture_as_pdf';
    if (ct.startsWith('image/')) return 'image';
    return 'description';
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
