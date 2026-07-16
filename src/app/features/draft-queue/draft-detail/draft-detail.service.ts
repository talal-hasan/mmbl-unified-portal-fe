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
export interface AttachmentItem {
  graphAttachmentId: string;
  inputFilePath: string;    // server path e.g. /unified/ocr/request/.../file.pdf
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

  loadAttachments(caseNo: string): void {
    if (this.attachmentsLoaded()) return; // only fetch once per detail page visit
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

  clear(): void {
    this.detail.set(null);
    this.error.set(null);
    this.attachments.set([]);
    this.attachmentsLoaded.set(false);
    this.attachmentsError.set(null);
  }
}
