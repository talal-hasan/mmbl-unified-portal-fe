import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { catchError, of, tap, shareReplay } from 'rxjs';
import { environment } from '../../../environments/environment';
import { DraftCase, WorkOrder, DraftQueueStats, SimilarityTier } from './cases.models';

// ── Confirmed cases — real API shapes ──────────────────────────────────────
// Same list endpoint/shape as the draft queue (see DraftQueueService /
// DraftCaseApi), filtered by status=CONFIRMED instead of status=draft.
export interface ConfirmedCaseApi {
  id: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  receivedAt: string;
  similarity: boolean;
  emailBody: string;
  attachments: boolean;
  status?: string; // 'CONFIRMED' | 'CLOSED' — now returned per-row by the list endpoint
}

export interface ConfirmedListResponse {
  status: number;
  message: string;
  totalRecords: number;
  records: {
    source: string;
    status: string;
    data: ConfirmedCaseApi[];
  };
}

/**
 * CasesService
 *
 * Central store for both DraftCases and confirmed WorkOrders.
 * Uses Angular signals so components react automatically.
 *
 * In production: replace the mock arrays with HttpClient calls to
 * your Spring Boot backend:
 *   GET  /api/cases/drafts
 *   GET  /api/cases
 *   POST /api/cases/drafts/:id/merge
 *   POST /api/cases/drafts/:id/confirm
 *   POST /api/cases/drafts/:id/reject
 */
@Injectable({ providedIn: 'root' })
export class CasesService {
  private http = inject(HttpClient);
  private readonly base = environment.apiBaseUrl;

  // ── Signals ────────────────────────────────────────────────────────────────
  // NOTE: drafts()/draftStats() below still use mock data. They're no longer
  // consulted for the header/sidebar badge counts (those now read
  // DraftQueueService.totalRecords() and this service's own totalRecords()
  // directly) — kept only in case something else in this file/consumers still
  // reads `.drafts()`. Safe to remove once confirmed unused.
  private _drafts = signal<DraftCase[]>(MOCK_DRAFTS);
  private _cases  = signal<WorkOrder[]>([]);

  readonly drafts = this._drafts.asReadonly();
  readonly cases  = this._cases.asReadonly();

  readonly casesLoading = signal(false);
  readonly casesError   = signal<string | null>(null);
  readonly casesLoaded  = signal(false);
  readonly totalRecords = signal(0);

  readonly draftStats = computed<DraftQueueStats>(() => {
    const d = this._drafts();
    const pending = d.filter(x => x.status === 'Pending');
    return {
      awaitingDraft:  pending.length,
      highConfidence: pending.filter(x => x.similarityScore >= 80).length,
      aiSuggestions:  pending.filter(x => x.similarityScore >= 80 && x.similarRefs.length > 0).length,
    };
  });

  // ── Confirmed cases (real API) ───────────────────────────────────────────
  /**
   * GET /case-management/cases?status=confirmed,closed — same endpoint/shape as
   * the draft queue. The `status` param now accepts a comma-separated list —
   * "confirmed" alone, "closed" alone, or "confirmed,closed" together (default:
   * both, since the list now shows confirmed and closed cases side by side).
   * The list response only carries id/subject/senderName/senderEmail/receivedAt/
   * similarity/emailBody/attachments/status — priority/assignedTo/category still
   * don't exist at list level, so mapToWorkOrder() fills those with clearly
   * flagged placeholder defaults until the detail page (GET
   * /cases/confirmed/{caseNo}) is opened and/or backend extends this list.
   */
  readonly statusFilter = signal<('confirmed' | 'closed')[]>(['confirmed', 'closed']);

  loadConfirmedCases(force = false, statuses?: ('confirmed' | 'closed')[]) {
    if (statuses) this.statusFilter.set(statuses.length ? statuses : ['confirmed', 'closed']);
    if (this.casesLoaded() && !force) return of(null);
    this.casesLoading.set(true);
    this.casesError.set(null);
    if (force) this.casesLoaded.set(false); // defensive: don't let a concurrent unforced call short-circuit on stale state

    const params = new HttpParams().set('status', this.statusFilter().join(','));

    const req$ = this.http
      .get<ConfirmedListResponse>(`${this.base}/case-management/cases`, { params })
      .pipe(
        catchError(err => {
          this.casesError.set(err.error?.message ?? err.message ?? 'Failed to load confirmed cases');
          this.casesLoading.set(false);
          return of(null);
        }),
        tap(res => {
          if (res) {
            this._cases.set((res.records?.data ?? []).map(c => this.mapToWorkOrder(c)));
            this.totalRecords.set(res.totalRecords ?? 0);
            this.casesLoaded.set(true);
          }
          this.casesLoading.set(false);
        }),
        shareReplay(1)
      );

    req$.subscribe(); // keep firing for existing fire-and-forget callers
    return req$;
  }

  /** List-endpoint mapping — placeholder fields flagged below get overwritten once the detail page loads real data */
  private mapToWorkOrder(c: ConfirmedCaseApi): WorkOrder {
    const closed = (c.status ?? 'CONFIRMED').toUpperCase() === 'CLOSED';
    const workOrder: WorkOrder = {
      id: c.id,
      wo: c.id,
      title: c.subject || '(no subject)',
      description: c.emailBody,
      assignedTo: { name: 'Unassigned', avatar: '', initials: 'UN', color: '#9ca3af' }, // PLACEHOLDER — not in list response
      startDate: this.formatListDate(c.receivedAt),
      startDateRaw: c.receivedAt,
      dueDate: 'TBD',                 // PLACEHOLDER — not in list response
      category: 'General',            // PLACEHOLDER — not in list response
      priority: 'Medium',             // PLACEHOLDER — not in list response
      status: 'Assigned',             // PLACEHOLDER — not in list response
      caseStatus: (c.status ?? 'CONFIRMED').toUpperCase() === 'CLOSED' ? 'Closed' : 'Confirmed',
      location: '—',
      asset: '—',
      source: 'Email',
      tags: [],
      tatRemaining: '—',
      tatBreached: false,
    };
    // CLOSED is the authoritative lifecycle status from the list API. Mirror
    // it in the internal workflow field used by dashboards and reports.
    if (closed) workOrder.status = 'Completed';
    return workOrder;
  }

  private formatListDate(iso: string): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  /** Merge a draft into an existing confirmed case */
  mergeDraft(draftId: string, targetCaseId: string): void {
    this._drafts.update(list =>
      list.map(d => d.id === draftId ? { ...d, status: 'Merged' as const } : d)
    );
    // In production: POST /api/cases/drafts/:draftId/merge { targetCaseId }
    console.log(`[CasesService] Merged draft ${draftId} → case ${targetCaseId}`);
  }

  /** Confirm a draft as a brand-new confirmed case */
  confirmDraft(draftId: string): WorkOrder {
    const draft = this._drafts().find(d => d.id === draftId);
    if (!draft) throw new Error(`Draft ${draftId} not found`);

    const newCase: WorkOrder = {
      id:          `case-${Date.now()}`,
      wo:          `TC-${Math.floor(8800 + Math.random() * 200)}`,
      title:       draft.subject,
      description: draft.body,
      assignedTo:  { name: 'Unassigned', avatar: '', initials: 'UN', color: '#9ca3af' },
      startDate:   new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }),
      dueDate:     'TBD',
      category:    'Email',
      priority:    'Medium',
      status:      'Assigned',
      caseStatus:  'Confirmed',
      location:    '—',
      asset:       '—',
      source:      draft.source,
      tags:        [],
      tatRemaining: '48h 00m',
      tatBreached:  false,
    };

    this._drafts.update(list =>
      list.map(d => d.id === draftId ? { ...d, status: 'Confirmed' as const } : d)
    );
    this._cases.update(list => [newCase, ...list]);

    // In production: POST /api/cases/drafts/:draftId/confirm
    console.log(`[CasesService] Confirmed draft ${draftId} → new case ${newCase.wo}`);
    return newCase;
  }

  /** Bulk confirm multiple drafts */
  bulkConfirm(draftIds: string[]): void {
    draftIds.forEach(id => this.confirmDraft(id));
  }

  /** Reject / discard a draft */
  rejectDraft(draftId: string): void {
    this._drafts.update(list =>
      list.map(d => d.id === draftId ? { ...d, status: 'Rejected' as const } : d)
    );
    // In production: POST /api/cases/drafts/:draftId/reject
  }

  /**
   * Re-request OCR extraction for a draft (FRS OC-01).
   * Sets status to InProgress, then simulates completion after a delay.
   * In production: POST /api/cases/drafts/:draftId/ocr/retry
   */
  requestOcr(draftId: string): void {
    this._drafts.update(list =>
      list.map(d => d.id === draftId ? { ...d, ocrStatus: 'InProgress' as const } : d)
    );

    // Simulate async OCR completion (replace with real API + polling/websocket)
    setTimeout(() => {
      this._drafts.update(list =>
        list.map(d => {
          if (d.id !== draftId) return d;
          const newConfidence = Math.floor(60 + Math.random() * 40); // 60–99
          return {
            ...d,
            ocrStatus: 'Completed' as const,
            similarityScore: newConfidence,
            similarityTier: this.similarityTier(newConfidence),
            ocrExtracted: { ...d.ocrExtracted, confidence: newConfidence },
          };
        })
      );
    }, 2500);
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  /** Look up a single draft by its ID (for the detail page) */
  getDraftById(id: string): DraftCase | undefined {
    return this._drafts().find(d => d.id === id);
  }

  /** Assign a draft to a department (FRS CR-01 Task Delegation) */
  assignToDepartment(draftId: string, department: string): void {
    // In production: POST /api/cases/drafts/:id/assign { department }
    console.log(`[CasesService] Draft ${draftId} assigned to ${department}`);
  }

  similarityTier(score: number): SimilarityTier {
    if (score >= 80) return 'HIGH';
    if (score >= 40) return 'MEDIUM';
    return 'LOW';
  }
}

// ─── Mock data ────────────────────────────────────────────────────────────────

const MOCK_DRAFTS: DraftCase[] = [
  {
    id: '#DRF-8821',
    subject: 'Urgent: Billing Discrepancy - Account TC-8892',
    senderName: 'Ahmed Raza',
    senderEmail: 'ahmed.raza@example.com',
    receivedAt: new Date(Date.now() - 2 * 60000),
    source: 'Email',
    similarityScore: 98,
    similarityTier: 'HIGH',
    similarRefs: [
      { caseId: '#CAS-100', title: 'Billing Discrepancy - Enterprise Client', score: 98,
        customerName: 'Ahmed Raza', cnic: '42101-1234567-1', phone: '03001234567',
        accountNumber: 'PK36MUCB1234567890', status: 'Working', matchedOn: ['cnic','phone','accountNumber'] },
      { caseId: '#CAS-098', title: 'Account Billing Issue Q1', score: 91,
        customerName: 'Ahmed R.', cnic: '42101-1234567-1', phone: '03009999999',
        accountNumber: 'PK36MUCB1234567890', status: 'Completed', matchedOn: ['cnic','accountNumber'] },
    ],
    body: 'I am writing to report a billing discrepancy in my account. The amount charged on Feb 12 does not match my statement.',
    attachments: [{ name: 'statement_feb.pdf', size: '1.2 MB', type: 'pdf' }],
    ocrExtracted: { customerName: 'Ahmed Raza', cnic: '42101-1234567-1', phone: '03001234567', accountNumber: 'PK36MUCB1234567890', confidence: 94, extractedText: 'CUSTOMER: Ahmed Raza\nCNIC: 42101-1234567-1\nMOBILE: 0300-1234567\nACCOUNT: PK36MUCB1234567890\nSUBJECT: Billing discrepancy reported for statement dated 12-Feb-2026.\nAmount charged: PKR 12,500. Expected: PKR 9,800.' },
    ocrStatus: 'Completed',
    status: 'Pending',
  },
  {
    id: '#DRF-8822',
    subject: 'Service Outage - North Sector Branch',
    senderName: 'Help Desk',
    senderEmail: 'help-desk@corp.net',
    receivedAt: new Date(Date.now() - 15 * 60000),
    source: 'Email',
    similarityScore: 65,
    similarityTier: 'MEDIUM',
    similarRefs: [
      { caseId: '#CAS-331', title: 'North Sector Infrastructure Issue', score: 65 },
    ],
    body: 'There is a reported service outage affecting the North Sector branch since 09:00 AM today. Multiple customers unable to transact.',
    attachments: [],
    ocrExtracted: { referenceNumber: 'OUT-2026-0214', confidence: 60 },
    ocrStatus: 'InProgress',
    status: 'Pending',
  },
  {
    id: '#DRF-8823',
    subject: 'New Connection Inquiry: Fiber Optic Upgrade',
    senderName: 'Robert Vance',
    senderEmail: 'r.vance@gmail.com',
    receivedAt: new Date(Date.now() - 60 * 60000),
    source: 'Email',
    similarityScore: 12,
    similarityTier: 'LOW',
    similarRefs: [],
    body: 'We would like to inquire about upgrading our branch connection to fiber optic. Please advise on the process.',
    attachments: [{ name: 'branch_layout.jpg', size: '800 KB', type: 'image' }],
    ocrExtracted: { customerName: 'Robert Vance', confidence: 40 },
    ocrStatus: 'Failed',
    status: 'Pending',
  },
  {
    id: '#DRF-8824',
    subject: 'Re: Pending Invoice #INV-2024-99',
    senderName: 'Accounts Payable',
    senderEmail: 'accounts@partner.io',
    receivedAt: new Date(Date.now() - 2 * 3600000),
    source: 'Email',
    similarityScore: 82,
    similarityTier: 'HIGH',
    similarRefs: [
      { caseId: '#CAS-441', title: 'Invoice Dispute INV-2024-99', score: 82 },
    ],
    body: 'Following up on the pending invoice INV-2024-99 raised on January 15. Please confirm receipt and expected payment date.',
    attachments: [
      { name: 'invoice_2024_99.pdf', size: '450 KB', type: 'pdf' },
      { name: 'payment_terms.pdf', size: '120 KB', type: 'pdf' },
    ],
    ocrExtracted: { referenceNumber: 'INV-2024-99', accountNumber: 'PK91MUCB9876543210', confidence: 88 },
    ocrStatus: 'Completed',
    status: 'Pending',
  },
  {
    id: '#DRF-8825',
    subject: 'Update on previous request - Ticket #TK-5521',
    senderName: 'Client Solutions',
    senderEmail: 'info@client-solutions.com',
    receivedAt: new Date(Date.now() - 4 * 3600000),
    source: 'Email',
    similarityScore: 52,
    similarityTier: 'MEDIUM',
    similarRefs: [
      { caseId: '#CAS-901', title: 'Ticket TK-5521 Resolution', score: 52 },
    ],
    body: 'We are following up on Ticket #TK-5521 submitted last week. The issue has not been resolved and is impacting operations.',
    attachments: [],
    ocrExtracted: { referenceNumber: 'TK-5521', confidence: 55 },
    ocrStatus: 'Pending',
    status: 'Pending',
  },
  {
    id: '#DRF-8826',
    subject: 'IBFT Transaction Dispute Ref#789123',
    senderName: 'Fatima Malik',
    senderEmail: 'fatima.malik@hotmail.com',
    receivedAt: new Date(Date.now() - 5 * 3600000),
    source: 'Email',
    similarityScore: 91,
    similarityTier: 'HIGH',
    similarRefs: [
      { caseId: '#CAS-112', title: 'IBFT Dispute Ref#789100', score: 91,
        customerName: 'Fatima Malik', cnic: '35202-9876543-2', phone: '03211234567',
        referenceNumber: 'IBFT-789100', status: 'Working', matchedOn: ['cnic','phone'] },
      { caseId: '#CAS-108', title: 'IBFT Transaction Query', score: 78,
        customerName: 'F. Malik', cnic: '35202-9876543-2', phone: '03219999999',
        referenceNumber: 'IBFT-700000', status: 'Completed', matchedOn: ['cnic'] },
    ],
    body: 'My IBFT transfer of PKR 50,000 on Feb 11 has not been credited to the beneficiary. Reference number IBFT-789123.',
    attachments: [{ name: 'transaction_receipt.jpg', size: '640 KB', type: 'image' }],
    ocrExtracted: { customerName: 'Fatima Malik', cnic: '35202-9876543-2', phone: '03211234567', referenceNumber: 'IBFT-789123', confidence: 91 },
    ocrStatus: 'Completed',
    status: 'Pending',
  },
  {
    id: '#DRF-8827',
    subject: 'KYC Document Verification Required',
    senderName: 'Compliance Team',
    senderEmail: 'compliance@mmbl-partner.com',
    receivedAt: new Date(Date.now() - 6 * 3600000),
    source: 'Email',
    similarityScore: 34,
    similarityTier: 'LOW',
    similarRefs: [],
    body: 'Please find attached KYC documents for account holder verification. Documents include CNIC copy and utility bill.',
    attachments: [
      { name: 'cnic_front.jpg', size: '1.1 MB', type: 'image' },
      { name: 'utility_bill.pdf', size: '320 KB', type: 'pdf' },
    ],
    ocrExtracted: { customerName: 'Muhammad Usman', cnic: '31304-5678901-3', phone: '03451234567', confidence: 78 },
    ocrStatus: 'Failed',
    status: 'Pending',
  },
];
