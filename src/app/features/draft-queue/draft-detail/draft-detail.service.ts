import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, finalize, of } from 'rxjs';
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
  // ── Department routing (PENDING backend — see note below) ─────────────────
  // Per design discussion: `initiatorDepartment` decides which form this page
  // renders — 'LEA' (full in-system lifecycle) or 'CX' (sync to CMS/ServiceNow
  // only). `currentDepartment` governs list-level visibility elsewhere in the
  // app, not used on this page. Backend derives these from the case record;
  // not yet present in the live API response, so both are optional here.
  // Until backend ships this, the component falls back to the LEA view.
  initiatorDepartment?: 'LEA' | 'CX' | string | null;
  currentDepartment?: string | null;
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
    // The real, well-shaped source of subject data — use this, not the
    // legacy fields below.
    customerInfoData?: UpdateCustomerInfo[];
    // ── DEPRECATED — do not use for seeding Subjects ──────────────────────
    // Backend still sends these, but their shape is unreliable: each entry
    // can come back as an object like {"0": "value"} rather than a plain
    // string, which is exactly what caused subjects to render as literal
    // "[object Object]" text. customerInfoData above is the correct,
    // clean source of the same data.
    cnic?: unknown[];
    contact?: unknown[];
    name?: unknown[];
    accountNumber?: unknown[];
  };
}

// ── LEA case confirmation — PROPOSED payload (not yet a live endpoint) ─────
// This is the contract being proposed to backend for confirming an LEA
// draft as a new case. Backend implementation pending — see confirmAsNew()
// in draft-detail.ts for where this gets sent once the endpoint exists.
export interface LeaRequester {
  name: string;
  designation: string;
  agency: string;
  referenceNo: string;
  referenceDate: string; // ISO date, e.g. "2026-07-16"
}

export interface LeaAction {
  type: string;              // one of LEA_ACTION_TYPES, or 'OTHER'
  otherDescription?: string; // required when type === 'OTHER'
}

export interface LeaSubject {
  name: string;
  cnic: string;
  contacts: string[];
  accounts: string[];
}

export interface LeaConfirmPayload {
  caseNo: string;
  caseType: 'LEA';
  requester: LeaRequester;
  actions: LeaAction[];
  subjects: LeaSubject[];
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

// ── Case Update API — real endpoint ─────────────────────────────────────────
// POST /mmbl/api/v1/case-management/cases/update/{caseNo}
export interface UpdateCustomerInfo {
  cnicNumber: string;
  name: string;
  contactNumber: string;
  accountNumber: string;
}

export interface UpdateCaseAttachment {
  attachmentId?: number;
  graphAttachmentId?: string;
  fileName?: string;
  contentType?: string;
  sizeBytes?: number;
  downloadUrl?: string;
  extractedText?: string;
  bytes?: string;
}

export interface UpdateCasePayload {
  priority: string;
  tags: { id: number; name: string }[];
  caseData: {
    action: string;       // comma-separated selected action values
    requester: string;
    customerInfoData: UpdateCustomerInfo[];
    attachments: UpdateCaseAttachment[];
  };
  performedBy: string;
  remarks?: string;
}

export interface UpdateCaseResponse {
  status: number;
  message: string;
  data?: {
    priority: string;
    tags: { id: number; name: string }[];
    caseData: {
      action: string;
      requester: string;
      customerInfoData: UpdateCustomerInfo[];
      attachments: UpdateCaseAttachment[];
    };
  };
}

// ── Case movement / update history — GET /case-management/cases/movement/{caseNo} ──
// Shared by both draft-detail and confirmed case-details — endpoint is caseNo-generic.
export interface MovementChange {
  fieldName: string;
  previousValue: string | null;
  currentValue: string | null;
  changeType: string;
}

export interface MovementEntry {
  id: number;
  fromDepartment: string | null;
  toDepartment: string | null;
  actionType: string | null;
  performedBy: string | null;
  assignee: string | null;
  remarks: string | null;
  createdAt: string;
  changes: MovementChange[];
}

export interface MovementResponse {
  status: number;
  message: string;
  data: {
    caseNo: string;
    totalRecords: number;
    movements: MovementEntry[];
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
          return of(null);
        }),
        finalize(() => this.uploading.set(false))
      );
  }

  // ── Save case (real endpoint) ─────────────────────────────────────────────
  readonly saving     = signal(false);
  readonly saveError  = signal<string | null>(null);

  updateCase(caseNo: string, payload: UpdateCasePayload) {
    this.saving.set(true);
    this.saveError.set(null);

    return this.http
      .post<UpdateCaseResponse>(`${this.base}/case-management/cases/update/${caseNo}`, payload)
      .pipe(
        catchError(err => {
          this.saveError.set(err.error?.message ?? err.message ?? 'Save failed');
          return of(null);
        }),
        finalize(() => this.saving.set(false))
      );
  }

  // ── Confirm case (real endpoint) ─────────────────────────────────────────────
  // POST /mmbl/api/v1/case-management/case/confirm/{caseNo}
  // body: { performedBy, remarks }
  readonly confirming     = signal(false);
  readonly confirmError   = signal<string | null>(null);

  confirmCaseStatus(caseNo: string, performedBy: string, remarks = '') {
    this.confirming.set(true);
    this.confirmError.set(null);

    return this.http
      .post<{ status: number; message: string }>(
        `${this.base}/case-management/case/confirm/${caseNo}`,
        { performedBy, remarks }
      )
      .pipe(
        catchError(err => {
          this.confirmError.set(err.error?.message ?? err.message ?? 'Failed to confirm case');
          return of(null);
        }),
        finalize(() => this.confirming.set(false))
      );
  }

  // ── Close case (real endpoint) ───────────────────────────────────────────────
  // POST /mmbl/api/v1/case-management/cases/close/{caseNo}
  // body: { remarks }
  readonly closing    = signal(false);
  readonly closeError = signal<string | null>(null);

  closeCase(caseNo: string, remarks = '') {
    this.closing.set(true);
    this.closeError.set(null);

    return this.http
      .post<{ status: number; message: string }>(
        `${this.base}/case-management/cases/close/${caseNo}`,
        { remarks }
      )
      .pipe(
        catchError(err => {
          this.closeError.set(err.error?.message ?? err.message ?? 'Failed to close case');
          return of(null);
        }),
        finalize(() => this.closing.set(false))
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
