import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, of } from 'rxjs';
import { environment } from '../../../../environments/environment';

// ── API response shape ─────────────────────────────────────────────────────
export interface DraftDetailResponse {
  status: number;
  message: string;
  data: DraftDetailData;
}

export interface DraftDetailData {
  caseNo: string;
  caseStatus: string;
  priority: string;
  tags: string[];
  assignedTo: string | null;
  emailData: {
    subject: string;
    sender: string;
    emailBody: string;
    attachmentCount: number;
  };
  caseData: {
    action: string | null;
    requester: string | null;
    createdAt: string;
    updatedAt: string;
    cnic: string[];
    contact: string[];
    name: string[];
    accountNumber: string[];
  };
}

// ── Attachments API ───────────────────────────────────────────────────────
// NOTE: fileName / contentType / sizeBytes currently come back null from the
// list endpoint — backend hasn't populated them yet. We derive a display
// name from attachmentId, and determine the real file type from the
// Content-Type response HEADER on the /content download call (not from
// fileName/extension, since that's unavailable).
export interface AttachmentItem {
  attachmentId: number;
  graphAttachmentId: string;
  fileName: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  downloadUrl: string;       // relative path e.g. /mmbl/api/v1/case-management/cases/{caseNo}/attachments/{id}/content
  extractedText: string;
}

export interface AttachmentsResponse {
  status: number;
  message: string;
  data: {
    caseId: number;
    attachmentCount: number;
    attachments: AttachmentItem[];
  };
}

@Injectable({ providedIn: 'root' })
export class DraftDetailService {
  private http = inject(HttpClient);
  private base  = environment.apiBaseUrl;

  readonly detail  = signal<DraftDetailData | null>(null);
  readonly loading = signal(false);
  readonly error   = signal<string | null>(null);

  // ── Attachments ───────────────────────────────────────────────────────────
  readonly attachments        = signal<AttachmentItem[]>([]);
  readonly attachmentsLoading = signal(false);
  readonly attachmentsLoaded  = signal(false);
  readonly attachmentsError   = signal<string | null>(null);

  load(caseNo: string): void {
    this.loading.set(true);
    this.error.set(null);
    this.detail.set(null);

    this.http
      .get<DraftDetailResponse>(`${this.base}/case-management/cases/draft/${caseNo}`)
      .pipe(
        catchError(err => {
          this.error.set(err.error?.message ?? err.message ?? 'Failed to load draft case');
          this.loading.set(false);
          return of(null);
        })
      )
      .subscribe(res => {
        if (res?.data) this.detail.set(res.data);
        this.loading.set(false);
      });
  }

  loadAttachments(caseNo: string, force = false): void {
    if (this.attachmentsLoaded() && !force) return; // fetch once per visit unless forced
    this.attachmentsLoading.set(true);
    this.attachmentsError.set(null);

    this.http
      .get<AttachmentsResponse>(`${this.base}/case-management/cases/attachments/${caseNo}`)
      .pipe(
        catchError(err => {
          this.attachmentsError.set(err.error?.message ?? err.message ?? 'Failed to load attachments');
          this.attachmentsLoading.set(false);
          return of(null);
        })
      )
      .subscribe(res => {
        if (res?.data) {
          this.attachments.set(res.data.attachments ?? []);
          this.attachmentsLoaded.set(true);
        }
        this.attachmentsLoading.set(false);
      });
  }

  /** Confirmed endpoint: GET /case-management/cases/{caseNo}/attachments/{attachmentId}/content */
  contentUrl(caseNo: string, attachmentId: number): string {
    return `${this.base}/case-management/cases/${caseNo}/attachments/${attachmentId}/content`;
  }

  // ── Upload ────────────────────────────────────────────────────────────────
  readonly uploading      = signal(false);
  readonly uploadError    = signal<string | null>(null);

  /**
   * Uploads one or more files for a draft case.
   * TODO: confirm exact endpoint + field name with backend — this assumes a
   * standard multipart POST returning the updated attachment list. Adjust
   * the URL/field name once backend confirms (mirrors the pattern used by
   * the existing GET/download endpoints under /case-management/cases/{caseNo}).
   */
  uploadAttachments(caseNo: string, files: File[]) {
    this.uploading.set(true);
    this.uploadError.set(null);

    const formData = new FormData();
    files.forEach(f => formData.append('files', f, f.name));

    return this.http
      .post<AttachmentsResponse>(
        `${this.base}/case-management/cases/${caseNo}/attachments`,
        formData
      )
      .pipe(
        catchError(err => {
          this.uploadError.set(err.error?.message ?? err.message ?? 'Upload failed');
          this.uploading.set(false);
          return of(null);
        })
      );
  }

  clear(): void {
    this.detail.set(null);
    this.error.set(null);
    this.attachments.set([]);
    this.attachmentsLoaded.set(false);
    this.attachmentsError.set(null);
  }
}
