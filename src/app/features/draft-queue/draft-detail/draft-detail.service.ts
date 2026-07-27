import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { catchError, finalize, of, tap, map } from 'rxjs';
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
  tags: { id: number; name: string }[];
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
    conversationId?: string;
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
    // ── Case Category → Subcategory (real shape on GET detail response) ────
    categoryId?: number;
    category?: string;
    subCategoryId?: number;
    subCategory?: string;
    tat?: number;
  };
  // ── Case linking — confirmed real shape from GET /cases/confirmed/{caseNo} ──
  // linkedCaseNos is a flat list of draft case numbers linked to this confirmed
  // case. "Parent" status is derived (linkedCaseNos.length > 0), not a separate
  // boolean field. Per-linked-case detail (subject/sender/etc.) isn't in this
  // payload — a dedicated fetch-by-caseNo endpoint is coming later.
  linkedToCaseNo?: string | null;
  linkedCaseNos?: string[];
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
    categoryId?: number;
    subCategoryId?: number;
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

// ── Duplicate/similarity check — GET /cases/duplicates?caseNo= ──────────────
export interface DuplicateCandidate {
  id: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  receivedAt: string;
  similarity: boolean;
  emailBody: string;
  attachments: boolean;
  toEmailAddress: string[];
  attachmentPaths: string[];
}

export interface DuplicateCheckResponse {
  status: number;
  message: string;
  subject: string;
  totalRecords: number;
  data: DuplicateCandidate[];
}

export interface LinkCasePayload {
  targetCaseNo: string;
  performedBy: string;
  remarks: string;
}

// ── Case Category → Subcategory (real endpoints) ─────────────────────────────
export interface CaseCategory {
  id: number;
  activityType: string;
}
export interface CaseSubcategory {
  id: number;
  categoryId: number;
  activitySubType: string;
  tat: number;
  supportTeam: string;
  severity: string;
}
export interface CaseCategoriesResponse {
  code: number;
  status: string;
  message: string;
  timestamp: string;
  data: CaseCategory[];
}
export interface CaseSubcategoriesResponse {
  code: number;
  status: string;
  message: string;
  timestamp: string;
  data: CaseSubcategory[];
}

// ── Email conversation thread — GET /email/conversation?userId=&conversationId= ──
export interface EmailAddressee {
  emailAddress: { name: string; address: string };
}
export interface EmailThreadMessage {
  id: string;
  subject: string;
  bodyPreview: string;
  conversationId: string;
  receivedDateTime: string;
  sentDateTime: string;
  hasAttachments: boolean;
  isRead: boolean;
  body: { contentType: string; content: string };
  sender: EmailAddressee;
  from: EmailAddressee;
  toRecipients: EmailAddressee[];
  ccRecipients: EmailAddressee[];
}
export interface EmailThreadResponse {
  value: EmailThreadMessage[];
}

// ── Send mail (real endpoint) ─────────────────────────────────────────────
// POST /mmbl/api/v1/email/conversation/send-mail
export interface SendMailAttachment {
  '@odata.type': '#microsoft.graph.fileAttachment';
  name: string;
  contentType: string;
  contentBytes: string; // base64
}
export interface SendMailPayload {
  caseNo: string;
  messageId: string;
  userId: string;
  message: {
    subject: string;
    body: { contentType: 'HTML' | 'Text'; content: string };
    toRecipients: { emailAddress: { address: string } }[];
    attachments: SendMailAttachment[];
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

  private attachmentsLoadedFor: string | null = null;

  loadAttachments(caseNo: string, force = false): void {
    if (this.attachmentsLoadedFor === caseNo && !force) return; // fetch once per case unless forced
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
          this.attachmentsLoadedFor = caseNo;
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

  // ── Duplicate / similarity check (real endpoint) ─────────────────────────────
  // GET /mmbl/api/v1/case-management/cases/duplicates?caseNo={caseNo}
  readonly checkingDuplicates = signal(false);
  readonly duplicateCheckError = signal<string | null>(null);

  checkDuplicates(caseNo: string) {
    this.checkingDuplicates.set(true);
    this.duplicateCheckError.set(null);

    const params = new HttpParams().set('caseNo', caseNo);

    return this.http
      .get<DuplicateCheckResponse>(`${this.base}/case-management/cases/duplicates`, { params })
      .pipe(
        catchError(err => {
          this.duplicateCheckError.set(err.error?.message ?? err.message ?? 'Duplicate check failed');
          return of(null);
        }),
        finalize(() => this.checkingDuplicates.set(false))
      );
  }

  // ── Link draft case to an existing confirmed case (real endpoint) ───────────
  // POST /mmbl/api/v1/case-management/cases/{caseNo}/link
  // body: { targetCaseNo, performedBy, remarks }
  readonly linking    = signal(false);
  readonly linkError  = signal<string | null>(null);

  linkCase(caseNo: string, payload: LinkCasePayload) {
    this.linking.set(true);
    this.linkError.set(null);

    return this.http
      .post<{ status: number; message: string }>(
        `${this.base}/case-management/cases/${caseNo}/link`,
        payload
      )
      .pipe(
        catchError(err => {
          this.linkError.set(err.error?.message ?? err.message ?? 'Failed to link case');
          return of(null);
        }),
        finalize(() => this.linking.set(false))
      );
  }

  // ── Fetch a confirmed case's full detail by caseNo (reused for duplicate-candidate comparison) ──
  // GET /mmbl/api/v1/case-management/cases/confirmed/{caseNo}
  readonly candidateDetail = signal<DraftDetailData | null>(null);
  readonly candidateDetailLoading = signal(false);
  readonly candidateDetailError = signal<string | null>(null);

  loadConfirmedCaseDetail(caseNo: string) {
    this.candidateDetailLoading.set(true);
    this.candidateDetailError.set(null);

    return this.http
      .get<{ status: number; message: string; data: DraftDetailData }>(
        `${this.base}/case-management/cases/confirmed/${caseNo}`
      )
      .pipe(
        tap(res => this.candidateDetail.set(res.data ?? null)),
        catchError(err => {
          this.candidateDetailError.set(err.error?.message ?? err.message ?? 'Failed to load case details');
          return of(null);
        }),
        finalize(() => this.candidateDetailLoading.set(false))
      );
  }

  // ── Case Category → Subcategory cascade (real endpoints) ────────────────────
  readonly categories        = signal<CaseCategory[]>([]);
  readonly categoriesLoading = signal(false);
  readonly categoriesError   = signal<string | null>(null);
  readonly categoriesLoaded  = signal(false);

  // GET /mmbl/api/v1/case-management/categories
  loadCategories(force = false) {
    if (this.categoriesLoaded() && !force) return of(null);
    this.categoriesLoading.set(true);
    this.categoriesError.set(null);

    return this.http
      .get<CaseCategoriesResponse>(`${this.base}/case-management/categories`)
      .pipe(
        catchError(err => {
          this.categoriesError.set(err.error?.message ?? err.message ?? 'Failed to load categories');
          return of(null);
        }),
        finalize(() => this.categoriesLoading.set(false)),
        tap(res => {
          if (res) { this.categories.set(res.data ?? []); this.categoriesLoaded.set(true); }
        })
      );
  }

  readonly subcategories        = signal<CaseSubcategory[]>([]);
  readonly subcategoriesLoading = signal(false);
  readonly subcategoriesError   = signal<string | null>(null);

  // GET /mmbl/api/v1/case-management/categories/{categoryId}/subcategories
  loadSubcategories(categoryId: number) {
    this.subcategoriesLoading.set(true);
    this.subcategoriesError.set(null);
    this.subcategories.set([]);

    return this.http
      .get<CaseSubcategoriesResponse>(`${this.base}/case-management/categories/${categoryId}/subcategories`)
      .pipe(
        catchError(err => {
          this.subcategoriesError.set(err.error?.message ?? err.message ?? 'Failed to load subcategories');
          return of(null);
        }),
        finalize(() => this.subcategoriesLoading.set(false)),
        tap(res => { if (res) this.subcategories.set(res.data ?? []); })
      );
  }

  // ── Email conversation thread (real endpoint) ───────────────────────────────
  // GET /mmbl/api/v1/email/conversation?userId={userId}&conversationId={conversationId}
  // NOTE: deliberately stateless here (no cached signals on this shared root
  // service) — caching per-case state on a singleton caused the thread to show
  // stale data from a previously-viewed case after navigating to a new one.
  // Each component keeps its own emailThread/loading/error/loaded signals,
  // the same pattern already used for movement history.
  loadEmailThread(userId: string, conversationId: string) {
    const params = new HttpParams().set('userId', userId).set('conversationId', conversationId);

    return this.http
      .get<EmailThreadResponse>(`${this.base}/email/conversation`, { params })
      .pipe(
        catchError(err => of({ error: err.error?.message ?? err.message ?? 'Failed to load email thread' })),
        map(res => {
          if ('error' in res) return { messages: null, error: res.error as string };
          // Show newest message first (Outlook-style thread ordering).
          const sorted = [...(res.value ?? [])].sort(
            (a, b) => new Date(b.sentDateTime).getTime() - new Date(a.sentDateTime).getTime()
          );
          return { messages: sorted, error: null };
        })
      );
  }

  // ── Send mail (real endpoint) ───────────────────────────────────────────
  // POST /mmbl/api/v1/email/conversation/send-mail
  // Single endpoint for New/Reply/Reply All/Forward — there's no action
  // discriminator server-side. `messageId` is always the id of the latest
  // message in the thread (per backend contract); Reply/Reply-All/Forward
  // semantics are purely client-side (recipient list, subject prefix, quoted
  // body). NOTE: schema has no ccRecipients field — Reply All folds original
  // cc recipients into toRecipients since there's nowhere else to put them.
  sendingMail = signal(false);
  sendMailError = signal<string | null>(null);

  sendMail(payload: SendMailPayload) {
    this.sendingMail.set(true);
    this.sendMailError.set(null);

    return this.http.post<{ status: number; message: string }>(
      `${this.base}/email/conversation/send-mail`,
      payload
    ).pipe(
      catchError(err => {
        this.sendMailError.set(err.error?.message ?? err.message ?? 'Failed to send email');
        return of(null);
      }),
      finalize(() => this.sendingMail.set(false))
    );
  }

  /** Fetches a case attachment's raw bytes and base64-encodes them for the send-mail attachments[] array. */
  attachmentToGraphAttachment(caseNo: string, item: AttachmentItem) {
    return this.http.get(this.contentUrl(caseNo, item.attachmentId), { responseType: 'blob', observe: 'response' }).pipe(
      map(res => {
        const contentType = res.headers.get('Content-Type') || item.contentType || 'application/octet-stream';
        const blob = res.body as Blob;
        const name = item.fileName || `attachment-${item.attachmentId}`;
        return { blob, contentType, name };
      })
    );
  }

  // ── Tags (real endpoint) ──────────────────────────────────────────────────
  // GET /mmbl/api/v1/case-management/tags, POST .../tags {tagName, active}
  readonly tags = signal<{ id: number; name: string }[]>([]);
  readonly tagsLoading = signal(false);
  readonly tagsError = signal<string | null>(null);
  private tagsLoaded = false;

  loadTags(force = false): void {
    if (this.tagsLoaded && !force) return;
    this.tagsLoading.set(true);
    this.tagsError.set(null);

    this.http.get<{ status: string; data: { tagId: number; tagName: string; active: boolean }[] }>(
      `${this.base}/case-management/tags`
    ).pipe(
      catchError(err => {
        this.tagsError.set(err.error?.message ?? err.message ?? 'Failed to load tags');
        return of(null);
      }),
      finalize(() => this.tagsLoading.set(false))
    ).subscribe(res => {
      if (res?.data) {
        this.tags.set(res.data.filter(t => t.active !== false).map(t => ({ id: t.tagId, name: t.tagName })));
        this.tagsLoaded = true;
      }
    });
  }

  createTag(tagName: string) {
    return this.http.post<{ status: string; data: { tagId: number; tagName: string; active: boolean } }>(
      `${this.base}/case-management/tags`,
      { tagName, active: true }
    ).pipe(
      tap(res => {
        if (res?.data) {
          const newTag = { id: res.data.tagId, name: res.data.tagName };
          this.tags.update(list => list.some(t => t.id === newTag.id) ? list : [...list, newTag]);
        }
      }),
      catchError(err => {
        this.tagsError.set(err.error?.message ?? err.message ?? 'Failed to create tag');
        return of(null);
      })
    );
  }

  clear(): void {
    this.detail.set(null);
    this.error.set(null);
    this.attachments.set([]);
    this.attachmentsLoaded.set(false);
    this.attachmentsLoadedFor = null;
    this.attachmentsError.set(null);
  }
}
