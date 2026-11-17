import { Component, inject, OnInit, OnDestroy, HostListener, signal, computed, WritableSignal } from '@angular/core';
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
import { DomSanitizer, SafeResourceUrl, SafeHtml } from '@angular/platform-browser';
import { catchError, of } from 'rxjs';
import { DraftDetailService, AttachmentItem, LeaRequester, LeaSubject, UpdateCustomerInfo, UpdateCasePayload, UpdateCaseAttachment, MovementEntry, MovementResponse, MovementChange, DuplicateCandidate, CaseCategory, CaseSubcategory, EmailAddressee, EmailThreadMessage } from './draft-detail.service';
import { environment } from '../../../../environments/environment';
import { IdentifierParserService, ClassifiedType } from '../../cases/case-details/identifier-parser.service';
import { AuthService } from '../../../core/services/auth.service';
import { CasesService } from '../../cases/cases.service';
import { EmailComposerComponent, ComposerSeed } from '../../../shared/components/email-composer/email-composer';
import { TagPickerComponent } from '../../../shared/components/tag-picker.component/tag-picker.component';

// ── Selection Tray ───────────────────────────────────────────────────────────
export interface TrayItem {
  id: string;
  text: string;
  source: string;
  selected: boolean;
  used: boolean;
}

// A file staged for upload — appears instantly in the Files list on
// selection, but only actually transfers to the server when Save is
// clicked (bundled as base64 into the same update-case call).
export interface PendingAttachment {
  id: string;
  file: File;
  name: string;
  sizeBytes: number;
  status: 'pending' | 'uploading' | 'error';
  errorMessage?: string;
}

// ── LEA Subjects ──────────────────────────────────────────────────────────────
// One row per person named in the letter. CNIC/Name are single-value (a
// person has exactly one), Contacts/Accounts are multi-value (a person can
// have several). Keeping these linked under one Subject — rather than 3
// independent flat lists — is what lets a dropped cluster ("name + CNIC +
// account", picked non-contiguously) land as one coherent person record.
export interface Subject {
  id: string;
  name: string;
  cnic: string;
  contacts: string[];
  accounts: string[];
}

export const LEA_ACTION_TYPES: { value: string; label: string }[] = [
  { value: 'FREEZE_ACCOUNT',              label: 'Freeze Account' },
  { value: 'UNFREEZE_ACCOUNT',            label: 'Unfreeze Account' },
  { value: 'PROVIDE_ACCOUNT_INFO',        label: 'Provide Account Information' },
  { value: 'PROVIDE_TRANSACTION_HISTORY', label: 'Provide Transaction History' },
  { value: 'BLOCK_TRANSACTION',           label: 'Block Transaction' },
  { value: 'UNBLOCK_TRANSACTION',         label: 'Unblock Transaction' },
  { value: 'OTHER',                       label: 'Other' },
];

type RequesterField = keyof LeaRequester;

@Component({
  selector: 'app-draft-detail',
  standalone: true,
  imports: [
    CommonModule, FormsModule,
    MatIconModule, MatButtonModule, MatTooltipModule,
    MatMenuModule, MatSnackBarModule, MatProgressSpinnerModule,
    EmailComposerComponent,
    TagPickerComponent,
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
  private parser      = inject(IdentifierParserService);
  private authService  = inject(AuthService);
  private casesService = inject(CasesService);
  private base        = environment.apiBaseUrl;

  readonly detail             = this.svc.detail;
  readonly loading            = this.svc.loading;
  readonly error              = this.svc.error;
  readonly attachments        = this.svc.attachments;
  readonly attachmentsLoading = this.svc.attachmentsLoading;
  readonly attachmentsError   = this.svc.attachmentsError;

  caseNo = '';

  // ── History (case movement) ───────────────────────────────────────────────
  movementHistory = signal<MovementEntry[]>([]);
  movementLoading = signal(false);
  movementLoaded  = signal(false);
  movementError   = signal<string | null>(null);

  // ── Department-driven view ────────────────────────────────────────────────
  // 'LEA' → full requester/action/subjects flow, in-system lifecycle.
  // 'CX'  → sync-only, routes to CMS or ServiceNow.
  // Falls back to 'LEA' when backend hasn't sent initiatorDepartment yet
  // (not yet live) — flagged in the UI as a fallback, not a real classification.
  readonly viewMode = computed<'LEA' | 'CX'>(() => {
    const dept = this.detail()?.initiatorDepartment;
    return dept === 'CX' ? 'CX' : 'LEA';
  });
  readonly isDepartmentFallback = computed(() => !this.detail()?.initiatorDepartment);

  // ── LEA: Requester ─────────────────────────────────────────────────────────
  requester = signal<LeaRequester>({
    name: '', designation: '', agency: '', referenceNo: '', referenceDate: '',
  });

  // ── LEA: Action ────────────────────────────────────────────────────────────
  readonly actionTypeOptions = LEA_ACTION_TYPES;
  selectedActionTypes = signal<Set<string>>(new Set());
  selectedTags = signal<{ id: number; name: string }[]>([]);

  updateTags(tags: { id: number; name: string }[]): void {
    this.selectedTags.set(tags);
    this.markDirty();
  }
  otherActionDescription = signal('');

  // ── LEA: Subjects ──────────────────────────────────────────────────────────
  subjects = signal<Subject[]>([]);

  // ── Case Category → Subcategory (real endpoints) ────────────────────────────
  readonly categories        = this.svc.categories;
  readonly categoriesLoading = this.svc.categoriesLoading;
  readonly subcategories        = this.svc.subcategories;
  readonly subcategoriesLoading = this.svc.subcategoriesLoading;
  selectedCategoryId    = signal<number | null>(null);
  selectedSubcategoryId = signal<number | null>(null);
  readonly tatValue = computed(() => {
    const id = this.selectedSubcategoryId();
    return this.subcategories().find(s => s.id === id)?.tat ?? null;
  });

  onCategoryChange(value: string): void {
    const id = value ? Number(value) : null;
    this.selectedCategoryId.set(id);
    this.selectedSubcategoryId.set(null);
    this.svc.subcategories.set([]);
    this.markDirty();
    if (id != null) this.svc.loadSubcategories(id).subscribe();
  }

  onSubcategoryChange(value: string): void {
    this.selectedSubcategoryId.set(value ? Number(value) : null);
    this.markDirty();
  }

  // ── Email conversation thread (real endpoint) ───────────────────────────────
  emailUserId = signal('developer@octans.ai'); // configurable — user can change who the thread is fetched as
  editingEmailUserId = false;
  emailThread        = signal<EmailThreadMessage[]>([]);
  emailThreadLoading  = signal(false);
  emailThreadError    = signal<string | null>(null);
  private emailThreadLoadedFor: string | null = null; // conversationId this was last fetched for
  expandedMessageIds = signal<Set<string>>(new Set());

  loadEmailThread(force = false): void {
    const conversationId = this.detail()?.emailData?.conversationId;
    if (!conversationId) return;
    if (this.emailThreadLoadedFor === conversationId && !force) return;

    this.emailThreadLoading.set(true);
    this.emailThreadError.set(null);
    this.svc.loadEmailThread(this.emailUserId(), conversationId).subscribe(res => {
      this.emailThreadLoading.set(false);
      if (res.messages) {
        this.emailThread.set(res.messages);
        this.emailThreadLoadedFor = conversationId;
        // Expand only the most recent message by default (index 0 — newest-first order)
        if (res.messages.length) this.expandedMessageIds.set(new Set([res.messages[0].id]));
      } else {
        this.emailThreadError.set(res.error);
      }
    });
  }

  applyEmailUserId(value: string): void {
    this.emailUserId.set(value.trim() || 'developer@octans.ai');
    this.editingEmailUserId = false;
    this.loadEmailThread(true);
  }

  toggleMessageExpanded(id: string): void {
    this.expandedMessageIds.update(set => {
      const next = new Set(set);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  /** Strips HTML down to readable plain text — keeps the existing drag/highlight pipeline working unchanged */
  stripHtmlToText(html: string): string {
    if (!html) return '';
    const div = document.createElement('div');
    div.innerHTML = html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li)>/gi, '\n')
      .replace(/<hr\s*\/?>/gi, '\n────────────────────────────\n');
    const text = (div.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
    return text;
  }

  recipientNames(list: EmailAddressee[] | undefined): string {
    return (list ?? []).map(r => r.emailAddress?.name || r.emailAddress?.address).join(', ');
  }

  /** Sanitized HTML render of a thread message body — for the "Message" view */
  private sanitizedBodyCache = new Map<string, SafeHtml>();
  safeMessageHtml(html: string): SafeHtml {
    let cached = this.sanitizedBodyCache.get(html);
    if (!cached) {
      cached = this.sanitizer.bypassSecurityTrustHtml(html || '');
      this.sanitizedBodyCache.set(html, cached);
    }
    return cached;
  }

  /** 'message' = rendered HTML (read-only), 'text' = plain extracted text (draggable/highlighted) */
  messageViewMode = signal<Record<string, 'message' | 'text'>>({});
  setMessageViewMode(id: string, mode: 'message' | 'text'): void {
    this.messageViewMode.update(m => ({ ...m, [id]: mode }));
  }
  getMessageViewMode(id: string): 'message' | 'text' {
    return this.messageViewMode()[id] ?? 'message';
  }

  // ── Email composer (New/Reply/Reply All/Forward) ────────────────────────────
  /** id of the latest message in the thread — always index 0 now that the thread is newest-first */
  latestMessageId = computed<string | null>(() => this.emailThread()[0]?.id ?? null);

  private quotedHeaderFor(msg: EmailThreadMessage): string {
    const from = msg.from?.emailAddress?.name || msg.from?.emailAddress?.address || 'Unknown';
    return `From: ${from}\nSent: ${this.formatDate(msg.sentDateTime)}\nTo: ${this.recipientNames(msg.toRecipients)}\nSubject: ${msg.subject}`;
  }

  composerSeedNew(): ComposerSeed {
    const sender = this.detail()?.emailData?.sender ?? '';
    const match = sender.match(/[^\s<>]+@[^\s<>]+\.[^\s<>]+/); // handles both "name@x.com" and "Name <name@x.com>"
    return { mode: 'new', to: match ? [match[0]] : [], subject: '', quotedText: '', quotedHeader: '' };
  }

  composerSeedReply(msg: EmailThreadMessage): ComposerSeed {
    const from = msg.from?.emailAddress?.address;
    return {
      mode: 'reply',
      to: from ? [from] : [],
      subject: /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`,
      quotedText: this.stripHtmlToText(msg.body.content),
      quotedHeader: this.quotedHeaderFor(msg),
    };
  }

  composerSeedReplyAll(msg: EmailThreadMessage): ComposerSeed {
    const from = msg.from?.emailAddress?.address;
    const others = [...(msg.toRecipients ?? []), ...(msg.ccRecipients ?? [])]
      .map(r => r.emailAddress?.address)
      .filter((a): a is string => !!a && a !== this.emailUserId());
    const to = Array.from(new Set([...(from ? [from] : []), ...others]));
    return {
      mode: 'replyAll',
      to,
      subject: /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`,
      quotedText: this.stripHtmlToText(msg.body.content),
      quotedHeader: this.quotedHeaderFor(msg),
    };
  }

  composerSeedForward(msg: EmailThreadMessage): ComposerSeed {
    return {
      mode: 'forward',
      to: [],
      subject: /^fwd:/i.test(msg.subject) ? msg.subject : `Fwd: ${msg.subject}`,
      quotedText: this.stripHtmlToText(msg.body.content),
      quotedHeader: this.quotedHeaderFor(msg),
    };
  }

  // ── LEA: readiness gate ────────────────────────────────────────────────────
  readonly requesterReady = computed(() => this.requester().name.trim().length > 0);
  readonly actionReady = computed(() => {
    const types = this.selectedActionTypes();
    if (types.size === 0) return false;
    if (types.has('OTHER') && this.otherActionDescription().trim().length === 0) return false;
    return true;
  });
  readonly subjectsReady = computed(() => {
    const subjects = this.subjects();
    const hasDetails = subjects.some(s => this.str(s.name).trim() || this.str(s.cnic).trim() || s.contacts.length > 0 || s.accounts.length > 0);
    return hasDetails && subjects.every(s => !this.str(s.cnic).trim() || /^\d{5}-\d{7}-\d$/.test(this.str(s.cnic)));
  });
  readonly isReadyToConfirm = computed(() =>
    this.requesterReady() && this.actionReady() && this.subjectsReady()
  );

  // ── Dirty tracking — governs which button shows (Confirm vs Save) ─────────
  // Starts false on load/restore. Any genuine user edit after that marks it
  // true, which swaps "Confirm as New Case" for "Save". A successful save
  // resets it to false, bringing "Confirm as New Case" back per the agreed
  // flow: edit → Save appears → Save succeeds → Confirm appears again.
  isDirty = signal(false);
  private markDirty(): void {
    this.isDirty.set(true);
    // Silent local safety net (no toast) — separate from the explicit Save
    // button, which performs the real API call below.
    this.persistToSession();
  }

  // ── CX: system + placeholder fields (finalized fields pending) ─────────────
  cxSystem = signal<'CMS' | 'ServiceNow' | null>(null);
  cxFields = signal<Record<string, string>>({});
  // TODO: placeholder field sets — replace with real CMS/ServiceNow field
  // lists once mapping is finalized.
  readonly cxPlaceholderFields: Record<'CMS' | 'ServiceNow', { key: string; label: string }[]> = {
    CMS: [
      { key: 'cms_ticket_category', label: 'Ticket Category' },
      { key: 'cms_customer_ref',    label: 'Customer Reference' },
      { key: 'cms_description',     label: 'Description' },
    ],
    ServiceNow: [
      { key: 'snow_short_desc', label: 'Short Description' },
      { key: 'snow_assignment_group', label: 'Assignment Group' },
      { key: 'snow_priority',   label: 'Priority' },
    ],
  };

  // ── Right-panel tab ───────────────────────────────────────────────────────
  activeTab: 'email' | 'files' | 'activity' = 'email';

  // ── Attachment viewer ─────────────────────────────────────────────────────
  selectedAttachment  = signal<AttachmentItem | null>(null);
  activeViewerTab: 'preview' | 'text' = 'preview';
  previewBlobUrl      = signal<SafeResourceUrl | null>(null);
  previewContentType  = signal<string | null>(null);
  previewLoading      = signal(false);
  previewError        = signal<string | null>(null);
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
  readonly MAX_TOTAL_BYTES = 30 * 1024 * 1024;

  // Signals, not plain fields — these are mutated from a raw native
  // <input>.onchange callback (see triggerUpload), which sits outside
  // Angular's own event-binding system. A plain field write there won't
  // trigger change detection under zoneless Angular; a signal write always
  // does, regardless of where the write happens.
  showUploadConfirm = signal(false);
  pendingFiles = signal<File[]>([]);         // staged in the confirm modal, before "Add"
  pendingTotalBytes = signal(0);
  uploadValidationError = signal('');

  // Files staged for upload — appear instantly in the Files list once added
  // via the confirm modal, but the actual network transfer only happens
  // when the user clicks Save (bundled into the same update-case call as
  // base64 bytes, per the API's caseData.attachments[].bytes field).
  pendingAttachments = signal<PendingAttachment[]>([]);
  readonly uploading = this.svc.saving; // attachments now upload as part of saveChanges()

  // ── Drag-drop ─────────────────────────────────────────────────────────────
  draggingOver: string | null = null;

  // ── Selection Tray ─────────────────────────────────────────────────────────
  readonly MAX_TRAY_ITEMS = 50;
  trayItems  = signal<TrayItem[]>([]);
  trayOpen   = signal(false);
  selectionFab = signal<{ x: number; y: number; text: string; source: string } | null>(null);
  private draggingTrayItemIds: string[] | null = null;
  editingTrayId: string | null = null;
  editingTrayText = '';

  // "Insert from Tray" popover target — a subject id, 'new-subject', or a
  // requester field name, or null when closed.
  insertMenuFor: string | null = null;

  ngOnInit(): void {
    this.caseNo = this.route.snapshot.paramMap.get('caseNo') ?? '';
    this.svc.load(this.caseNo);
    this.svc.loadCategories().subscribe();

    const interval = setInterval(() => {
      const d = this.detail();
      if (d) {
        clearInterval(interval);
        // A saved session draft (from a previous Save click) takes priority
        // over re-seeding from the raw API arrays — otherwise navigating
        // away and back would silently discard the user's edits.
        const restored = this.restoreFromSession();
        if (!restored) this.seedFromApi(d);
        this.loadEmailThread();
      }
    }, 100);
  }

  ngOnDestroy(): void {
    this.blobUrls.forEach(u => URL.revokeObjectURL(u));
    this.svc.clear();
  }

  /**
   * Seeds Subjects from the API's 4 flat arrays (cnic[], contact[], name[],
   * accountNumber[]). These arrays have NO linkage hint today — if counts
   * align 1:1 we link them into single subjects (reasonable for the common
   * single-person case); otherwise each extra value becomes its own
   * separate, un-linked subject rather than guessing a wrong pairing.
   * Once backend can return already-grouped subjects, this seeding step
   * becomes unnecessary — see LeaSubject contract in draft-detail.service.ts.
   */
  private seedFromApi(d: ReturnType<typeof this.detail>): void {
    if (!d) return;

    // customerInfoData is the correct, clean source — plain strings for
    // cnicNumber/name/contactNumber/accountNumber. The legacy cnic[]/
    // contact[]/name[]/accountNumber[] fields are deprecated and can come
    // back shaped as {"0": "value"} objects rather than plain strings, so
    // they're intentionally not used here (see DraftDetailData comments).
    this.subjects.set(this.groupCustomerInfoIntoSubjects(d.caseData.customerInfoData ?? []));

    // Parse the existing plain-string action field (if present) back into
    // selected chips + Other description — symmetric with encodeActions().
    if (d.caseData.action) {
      const { types, other } = this.decodeActions(d.caseData.action);
      this.selectedActionTypes.set(types);
      this.otherActionDescription.set(other);
    }

    // The API's requester is a single plain string (no structured fields
    // yet) — seed the Name field with it as a reasonable starting point;
    // Designation/Agency/Reference stay empty until the user fills them in.
    if (d.caseData.requester) {
      this.requester.update(r => ({ ...r, name: r.name || d.caseData.requester! }));
    }

    // Category → Subcategory: seed from whatever the detail response already
    // carries, and fetch the matching subcategory list so the dropdown shows
    // the right options (and the saved selection resolves inside them).
    if (d.caseData.categoryId != null) {
      this.selectedCategoryId.set(d.caseData.categoryId);
      this.svc.loadSubcategories(d.caseData.categoryId).subscribe(() => {
        if (d.caseData.subCategoryId != null) this.selectedSubcategoryId.set(d.caseData.subCategoryId);
      });
    }

    this.selectedTags.set(d.tags ?? []);
  }

  /** Joins selected action values into the single comma-separated string the API expects */
  private encodeActions(): string {
    const values = [...this.selectedActionTypes()];
    const other = this.otherActionDescription().trim();
    return values
      .map(v => (v === 'OTHER' && other) ? other : v)
      .join(',');
  }

  /**
   * Splits a comma-separated action string back into chip selections.
   * Any token that matches a known action value is checked directly; any
   * token that doesn't match becomes the "Other" free-text description
   * (with the Other chip checked too) — symmetric with encodeActions().
   */
  private decodeActions(raw: string): { types: Set<string>; other: string } {
    const known = new Set(this.actionTypeOptions.map(o => o.value));
    const tokens = raw.split(',').map(t => t.trim()).filter(t => t);
    const types = new Set<string>();
    let other = '';

    for (const t of tokens) {
      if (known.has(t)) {
        types.add(t);
      } else {
        types.add('OTHER');
        other = other ? `${other}, ${t}` : t;
      }
    }
    return { types, other };
  }

  // ── Requester / CX field updates (kept as TS methods — Angular templates
  // don't support arrow-function expressions like `r => ({...r, x: $event})`) ──
  updateRequesterField(field: RequesterField, value: string): void {
    this.requester.update(r => ({ ...r, [field]: value }));
    this.markDirty();
  }

  updateCxField(key: string, value: string): void {
    this.cxFields.update(v => ({ ...v, [key]: value }));
    this.markDirty();
  }

  // ── Subject CRUD ──────────────────────────────────────────────────────────
  addSubject(): Subject {
    const s: Subject = { id: `subj-${Date.now()}-${Math.random()}`, name: '', cnic: '', contacts: [], accounts: [] };
    this.subjects.update(list => [s, ...list]);
    this.markDirty();
    return s;
  }

  removeSubject(id: string): void {
    this.subjects.update(list => list.filter(s => s.id !== id));
    this.markDirty();
  }

  updateSubjectField(id: string, field: 'name' | 'cnic', value: string): void {
    const formatted = field === 'cnic' ? this.formatCnic(value) : value;
    this.subjects.update(list => list.map(s => s.id === id ? { ...s, [field]: formatted } : s));
    this.markDirty();
  }

  addChip(id: string, field: 'contacts' | 'accounts', value: string): void {
    const v = field === 'contacts' ? this.formatPhone(value) : this.formatAccount(value);
    if (!v) return;
    if (field === 'contacts' && !this.isValidPhone(v)) {
      this.snackBar.open('Enter a valid mobile number: 03XX-XXXXXXX or +923XX-XXXXXXX', 'Close', { duration: 3500 });
      return;
    }
    this.subjects.update(list => list.map(s => {
      if (s.id !== id) return s;
      if (s[field].includes(v)) return s; // dedupe
      return { ...s, [field]: [...s[field], v] };
    }));
    this.markDirty();
  }

  removeChip(id: string, field: 'contacts' | 'accounts', value: string): void {
    this.subjects.update(list => list.map(s =>
      s.id === id ? { ...s, [field]: s[field].filter(v => v !== value) } : s
    ));
    this.markDirty();
  }

  // ── Click-to-edit a chip's value (Contact/Account numbers) ─────────────────
  editingChip = signal<{ subjId: string; field: 'contacts' | 'accounts'; index: number } | null>(null);
  editingChipValue = '';

  isEditingChip(subjId: string, field: 'contacts' | 'accounts', index: number): boolean {
    const e = this.editingChip();
    return !!e && e.subjId === subjId && e.field === field && e.index === index;
  }

  startEditChip(subjId: string, field: 'contacts' | 'accounts', index: number, currentValue: string): void {
    this.editingChip.set({ subjId, field, index });
    this.editingChipValue = currentValue;
  }

  commitChipEdit(): void {
    const e = this.editingChip();
    if (!e) return;
    const newValue = e.field === 'contacts' ? this.formatPhone(this.editingChipValue) : this.formatAccount(this.editingChipValue);
    this.editingChip.set(null);
    if (!newValue) return;
    if (e.field === 'contacts' && !this.isValidPhone(newValue)) {
      this.snackBar.open('Enter a valid mobile number: 03XX-XXXXXXX or +923XX-XXXXXXX', 'Close', { duration: 3500 });
      return;
    }

    this.subjects.update(list => list.map(s => {
      if (s.id !== e.subjId) return s;
      const arr = [...s[e.field]];
      if (arr[e.index] === newValue) return s; // unchanged
      if (arr.includes(newValue)) { arr.splice(e.index, 1); } // would dupe — drop the old one instead
      else { arr[e.index] = newValue; }
      return { ...s, [e.field]: arr };
    }));
    this.markDirty();
  }

  cancelChipEdit(): void {
    this.editingChip.set(null);
  }

  private formatCnic(value: string): string {
    const digits = value.replace(/\D/g, '').slice(0, 13);
    if (digits.length <= 5) return digits;
    if (digits.length <= 12) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
    return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
  }

  private formatPhone(value: string): string {
    const raw = value.trim();
    const digits = raw.replace(/\D/g, '');
    const international = raw.startsWith('+') || digits.startsWith('92');
    if (international) {
      const normalized = (digits.startsWith('92') ? digits : `92${digits}`).slice(0, 12);
      if (normalized.length <= 6) return `+${normalized}`;
      return `+${normalized.slice(0, 6)}-${normalized.slice(6)}`;
    }
    const normalized = digits.slice(0, 11);
    if (normalized && (!normalized.startsWith('0') || (normalized.length > 1 && !normalized.startsWith('03')))) return '';
    if (normalized.length <= 4) return normalized;
    return `${normalized.slice(0, 4)}-${normalized.slice(4)}`;
  }

  private formatAccount(value: string): string {
    return value.replace(/[^a-z0-9]/gi, '').toUpperCase();
  }

  private isValidPhone(value: string): boolean {
    return /^(03\d{2}-\d{7}|\+923\d{2}-\d{7})$/.test(value);
  }

  replaceNameFromPaste(event: ClipboardEvent, id: string): void {
    const pasted = event.clipboardData?.getData('text/plain')?.trim();
    if (!pasted) return;
    event.preventDefault();
    if (window.confirm('Replace the current name with the pasted text?')) this.updateSubjectField(id, 'name', pasted);
  }

  /**
   * Core classify-and-assign logic — shared by drag-drop onto a subject,
   * the Tray batch-drop, and the "Insert from Tray" button fallback. Single
   * code path so all three entry points behave identically.
   */
  /**
   * Defensive string coercion — guards against .trim()/.length crashes when
   * a Subject field arrives as something other than a plain string (a stray
   * number, null, or a stale sessionStorage draft from before this shape
   * existed). Every place that constructs or reads a Subject's cnic/name
   * goes through this rather than trusting the value's type blindly.
   */
  private str(v: unknown): string {
    if (typeof v === 'string') return v;
    if (v === null || v === undefined) return '';
    return String(v);
  }

  /** Coerces a whole Subject's fields to safe types — call at every construction site */
  private sanitizeSubject(s: Partial<Subject> & { id: string }): Subject {
    return {
      id: s.id,
      name: this.str(s.name),
      cnic: this.str(s.cnic),
      contacts: Array.isArray(s.contacts) ? s.contacts.map(c => this.str(c)) : [],
      accounts: Array.isArray(s.accounts) ? s.accounts.map(a => this.str(a)) : [],
    };
  }

  private classifyAndAssign(values: string[], subjectId: string | 'new'): number {
    let targetId = subjectId;
    if (targetId === 'new') {
      const created = this.addSubject();
      targetId = created.id;
    }

    let assigned = 0;
    for (const raw of values) {
      const v = raw.trim();
      if (!v) continue;
      const type: ClassifiedType = this.parser.classify(v);

      if (type === 'name') {
        const subj = this.subjects().find(s => s.id === targetId);
        if (subj && !this.str(subj.name).trim()) {
          this.updateSubjectField(targetId, 'name', v);
          assigned++;
        } else if (subj) {
          this.snackBar.open(`Skipped "${v}" — subject already has a name`, 'Close', { duration: 2500 });
        }
      } else if (type === 'cnic') {
        const normalized = this.parser.normalize(v, 'cnic');
        const subj = this.subjects().find(s => s.id === targetId);
        if (subj && !this.str(subj.cnic).trim()) {
          this.updateSubjectField(targetId, 'cnic', normalized);
          assigned++;
        } else if (subj && subj.cnic !== normalized) {
          this.snackBar.open(`Skipped — subject already has a different CNIC`, 'Close', { duration: 3000 });
        }
      } else if (type === 'mobile') {
        this.addChip(targetId, 'contacts', this.parser.normalize(v, 'mobile'));
        assigned++;
      } else if (type === 'account') {
        this.addChip(targetId, 'accounts', this.parser.normalize(v, 'account'));
        assigned++;
      }
    }
    return assigned;
  }

  // ── Drag-drop from email body / extracted text ─────────────────────────────
  onDragStart(event: DragEvent): void {
    const sel = window.getSelection()?.toString().trim();
    if (sel) event.dataTransfer?.setData('text/plain', sel);
  }

  onDragOver(event: DragEvent, zone: string): void {
    event.preventDefault();
    this.draggingOver = zone;
  }

  onDragLeave(): void { this.draggingOver = null; }

  /** Drop onto a subject card (or the "add new subject" zone) */
  onDropOnSubject(event: DragEvent, subjectId: string | 'new'): void {
    event.preventDefault();
    this.draggingOver = null;
    const text = event.dataTransfer?.getData('text/plain')?.trim();
    if (!text) return;

    const values = text.split(/\r?\n/).map(v => v.trim()).filter(v => v);
    const added = this.classifyAndAssign(values, subjectId);

    if (this.draggingTrayItemIds?.length) {
      const ids = new Set(this.draggingTrayItemIds);
      this.trayItems.update(items => items.map(i => ids.has(i.id) ? { ...i, used: true } : i));
      this.draggingTrayItemIds = null;
    }

    if (added > 0) this.snackBar.open(`${added} value(s) added`, 'Close', { duration: 2000 });
  }

  /** Drop onto a single-value Requester field */
  onDropOnRequester(event: DragEvent, field: RequesterField): void {
    event.preventDefault();
    this.draggingOver = null;
    const text = event.dataTransfer?.getData('text/plain')?.trim();
    if (!text) return;

    const firstLine = text.split(/\r?\n/)[0].trim();
    if (!firstLine) return;

    this.requester.update(r => ({ ...r, [field]: firstLine }));
    this.markDirty();

    if (this.draggingTrayItemIds?.length) {
      const ids = new Set(this.draggingTrayItemIds);
      this.trayItems.update(items => items.map(i => ids.has(i.id) ? { ...i, used: true } : i));
      this.draggingTrayItemIds = null;
    }
    this.snackBar.open('Value added', 'Close', { duration: 1800 });
  }

  toggleActionType(value: string): void {
    this.selectedActionTypes.update(set => {
      const next = new Set(set);
      next.has(value) ? next.delete(value) : next.add(value);
      return next;
    });
    this.markDirty();
  }

  updateOtherActionDescription(value: string): void {
    this.otherActionDescription.set(value);
    this.markDirty();
  }

  // ── Tab switch — lazy-load attachments on first visit ────────────────────
  switchTab(tab: 'email' | 'files' | 'activity'): void {
    this.activeTab = tab;
    if (tab === 'files' && !this.svc.attachmentsLoaded()) {
      this.svc.loadAttachments(this.caseNo);
    }
    if (tab === 'activity' && !this.movementLoaded()) {
      this.loadMovementHistory();
    }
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
    const uploaded = this.attachments().reduce((sum, a) => sum + (a.sizeBytes ?? 0), 0);
    const pending = this.pendingAttachments().reduce((sum, p) => sum + p.sizeBytes, 0);
    return uploaded + pending;
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const selected = Array.from(input.files ?? []);
    if (!selected.length) return;

    this.uploadValidationError.set('');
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
      const msg = errors.join(' ');
      this.uploadValidationError.set(msg);
      this.snackBar.open(msg, 'Close', { duration: 6000 });
      return;
    }

    this.pendingFiles.set(selected.filter(f => !invalid.includes(f)));
    this.pendingTotalBytes.set(newBytes);
    this.showUploadConfirm.set(true);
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

  /**
   * Stages the confirmed files locally — instant, no network call. They
   * appear in the Files list immediately with a "Pending Upload" badge.
   * The actual transfer happens on Save, bundled into the same
   * update-case request as base64 bytes.
   */
  confirmUpload(): void {
    const staged: PendingAttachment[] = this.pendingFiles().map(file => ({
      id: `pending-${Date.now()}-${Math.random()}`,
      file,
      name: file.name,
      sizeBytes: file.size,
      status: 'pending',
    }));

    this.pendingAttachments.update(list => [...list, ...staged]);
    this.markDirty();

    this.showUploadConfirm.set(false);
    this.pendingFiles.set([]);
    this.pendingTotalBytes.set(0);

    this.snackBar.open(
      `${staged.length} file(s) staged — will upload when you click Save`,
      'Close', { duration: 3000 }
    );
  }

  removePendingAttachment(id: string): void {
    this.pendingAttachments.update(list => list.filter(p => p.id !== id));
    this.markDirty();
  }

  cancelUpload(): void {
    this.showUploadConfirm.set(false);
    this.pendingFiles.set([]);
    this.pendingTotalBytes.set(0);
    this.uploadValidationError.set('');
  }

  /** Reads a File as base64 (without the data-URL prefix) for the update-case payload */
  private fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        const base64 = result.includes(',') ? result.split(',')[1] : result;
        resolve(base64);
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  selectAttachment(att: AttachmentItem): void {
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

  getRenderMode(): 'pdf' | 'image' | 'other' {
    const ct = this.previewContentType();
    if (!ct) return 'other';
    if (ct.includes('pdf')) return 'pdf';
    if (ct.startsWith('image/')) return 'image';
    return 'other';
  }

  getFileName(att: AttachmentItem): string {
    return att.fileName ?? `Attachment #${att.attachmentId}`;
  }

  getFileIcon(att: AttachmentItem): string {
    const ct = att.contentType ?? this.previewContentType() ?? '';
    if (ct.includes('pdf')) return 'picture_as_pdf';
    if (ct.startsWith('image/')) return 'image';
    return 'description';
  }

  // ── Selection Tray ─────────────────────────────────────────────────────────
  onSelectableMouseUp(event: MouseEvent, source: string): void {
    const selection = window.getSelection();
    const text = selection?.toString().trim();

    if (!selection || !text || selection.rangeCount === 0) {
      this.selectionFab.set(null);
      return;
    }

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();

    this.selectionFab.set({
      x: rect.right + window.scrollX,
      y: rect.top + window.scrollY - 36,
      text,
      source,
    });
  }

  /** Clicking an identifier highlight selects the whole detected value for dragging or adding to the tray. */
  selectHighlightedIdentifier(event: MouseEvent, source: string): void {
    const highlight = (event.target as HTMLElement).closest('mark.hl-unmatched, mark.hl-matched');
    if (!highlight) return;
    event.preventDefault();
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(highlight);
    selection.removeAllRanges();
    selection.addRange(range);
    const rect = highlight.getBoundingClientRect();
    this.selectionFab.set({ x: rect.right + window.scrollX, y: rect.top + window.scrollY - 36, text: highlight.textContent?.trim() ?? '', source });
  }

  addSelectionToTray(): void {
    const fab = this.selectionFab();
    if (!fab) return;

    if (this.trayItems().length >= this.MAX_TRAY_ITEMS) {
      this.snackBar.open(`Tray is full (max ${this.MAX_TRAY_ITEMS} items) — remove some items first`, 'Close', { duration: 3500 });
      return;
    }

    const alreadyThere = this.trayItems().some(i => i.text === fab.text);
    if (alreadyThere) {
      this.snackBar.open('Already in tray', 'Close', { duration: 2000 });
      this.selectionFab.set(null);
      window.getSelection()?.removeAllRanges();
      return;
    }

    this.trayItems.update(items => [
      ...items,
      { id: `tray-${Date.now()}-${Math.random()}`, text: fab.text, source: fab.source, selected: false, used: false },
    ]);
    this.trayOpen.set(true);
    this.selectionFab.set(null);
    window.getSelection()?.removeAllRanges();
    this.snackBar.open('Added to tray', 'Close', { duration: 1800 });
  }

  dismissSelectionFab(): void {
    this.selectionFab.set(null);
  }

  @HostListener('document:mousedown', ['$event'])
  onDocumentMouseDown(event: MouseEvent): void {
    const target = event.target as HTMLElement;

    if (this.selectionFab() && !target.closest('.selection-fab')) {
      this.selectionFab.set(null);
    }

    if (this.insertMenuFor && !target.closest('.insert-tray-menu') && !target.closest('.insert-tray-trigger')) {
      this.insertMenuFor = null;
    }
  }

  toggleTray(): void {
    this.trayOpen.update(v => !v);
  }

  removeTrayItem(id: string): void {
    this.trayItems.update(items => items.filter(i => i.id !== id));
  }

  clearTray(): void {
    if (this.trayItems().length === 0) return;
    this.trayItems.set([]);
    this.snackBar.open('Tray cleared', 'Close', { duration: 2000 });
  }

  toggleTrayItemSelected(id: string): void {
    this.trayItems.update(items => items.map(i => i.id === id ? { ...i, selected: !i.selected } : i));
  }

  isAllTraySelected(): boolean {
    const items = this.trayItems();
    return items.length > 0 && items.every(i => i.selected);
  }

  toggleSelectAllTray(): void {
    const allSelected = this.isAllTraySelected();
    this.trayItems.update(items => items.map(i => ({ ...i, selected: !allSelected })));
  }

  selectedTrayCount(): number {
    return this.trayItems().filter(i => i.selected).length;
  }

  startEditTrayItem(item: TrayItem, event: MouseEvent): void {
    event.stopPropagation();
    this.editingTrayId = item.id;
    this.editingTrayText = item.text;
  }

  saveEditTrayItem(id: string): void {
    const trimmed = this.editingTrayText.trim();
    if (!trimmed) {
      this.snackBar.open('Value cannot be empty', 'Close', { duration: 2000 });
      return;
    }
    this.trayItems.update(items => items.map(i => i.id === id ? { ...i, text: trimmed } : i));
    this.editingTrayId = null;
    this.editingTrayText = '';
  }

  cancelEditTrayItem(): void {
    this.editingTrayId = null;
    this.editingTrayText = '';
  }

  onTrayItemDragStart(event: DragEvent, item: TrayItem): void {
    const selectedItems = this.trayItems().filter(i => i.selected);
    const batch = selectedItems.length > 1 && item.selected ? selectedItems : [item];

    const payload = batch.map(i => i.text).join('\n');
    event.dataTransfer?.setData('text/plain', payload);
    event.dataTransfer!.effectAllowed = 'copy';
    this.draggingTrayItemIds = batch.map(i => i.id);
  }

  onTrayBatchDragStart(event: DragEvent): void {
    const selectedItems = this.trayItems().filter(i => i.selected);
    if (!selectedItems.length) {
      event.preventDefault();
      return;
    }
    const payload = selectedItems.map(i => i.text).join('\n');
    event.dataTransfer?.setData('text/plain', payload);
    event.dataTransfer!.effectAllowed = 'copy';
    this.draggingTrayItemIds = selectedItems.map(i => i.id);
  }

  // ── Non-drag fallback: "Insert from Tray" ──────────────────────────────────
  openInsertMenu(targetId: string): void {
    this.insertMenuFor = this.insertMenuFor === targetId ? null : targetId;
  }

  closeInsertMenu(): void {
    this.insertMenuFor = null;
  }

  insertTrayItemOntoSubject(subjectId: string | 'new', item: TrayItem): void {
    this.classifyAndAssign([item.text], subjectId);
    this.trayItems.update(items => items.map(i => i.id === item.id ? { ...i, used: true } : i));
    this.snackBar.open('Value inserted', 'Close', { duration: 1800 });
  }

  insertCheckedTrayItemsOntoSubject(subjectId: string | 'new'): void {
    const selectedItems = this.trayItems().filter(i => i.selected);
    if (!selectedItems.length) return;
    const values = selectedItems.map(i => i.text);
    const added = this.classifyAndAssign(values, subjectId);
    const ids = new Set(selectedItems.map(i => i.id));
    this.trayItems.update(items => items.map(i => ids.has(i.id) ? { ...i, used: true } : i));
    this.insertMenuFor = null;
    this.snackBar.open(`${added} value(s) inserted`, 'Close', { duration: 2000 });
  }

  insertTrayItemOntoRequester(field: RequesterField, item: TrayItem): void {
    this.requester.update(r => ({ ...r, [field]: item.text }));
    this.markDirty();
    this.trayItems.update(items => items.map(i => i.id === item.id ? { ...i, used: true } : i));
    this.insertMenuFor = null;
    this.snackBar.open('Value inserted', 'Close', { duration: 1800 });
  }

  // ── Actions ───────────────────────────────────────────────────────────────
  // ── Text highlighting (email body + extracted text) ──────────────────────────
  // Amber = looks like a CNIC/phone/account and ISN'T captured in any subject
  // yet (the primary "here's what to grab" signal). Muted green = already
  // captured. Names are not scanned — free-text name detection via regex is
  // too unreliable and would flag ordinary sentences constantly.
  private normalizedCapturedValues(): Set<string> {
    const set = new Set<string>();
    for (const s of this.subjects()) {
      const cnic = this.str(s.cnic);
      if (cnic.trim()) set.add(this.parser.normalize(cnic, 'cnic'));
      (s.contacts ?? []).forEach(c => set.add(this.parser.normalize(this.str(c), 'mobile')));
      (s.accounts ?? []).forEach(a => set.add(this.parser.normalize(this.str(a), 'account')));
    }
    return set;
  }

  private escapeHtml(s: string): string {
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /**
   * Builds sanitized HTML for a block of text with identifier-shaped
   * substrings wrapped in <mark> tags. Everything except our own <mark>
   * wrapper is HTML-escaped before insertion — the source text (email/OCR
   * content) is never interpreted as markup, only ever as escaped text
   * content, regardless of what it contains.
   */
  /**
   * Memoized per raw-text input, keyed by a fingerprint of currently
   * captured values. This is essential, not just an optimization: an
   * [innerHTML] binding re-evaluates its expression on every change
   * detection cycle. Without caching, a brand-new SafeHtml object gets
   * returned every time — including on the mousedown that starts a text
   * selection drag (our document-level mousedown listener triggers a CD
   * pass) — and Angular rewrites the <pre>'s DOM subtree in response,
   * destroying any selection the instant it starts. Returning the SAME
   * cached object reference when nothing relevant changed lets Angular's
   * identity check skip the DOM write entirely, leaving an in-progress
   * selection undisturbed.
   */
  private highlightCache = new Map<string, { fingerprint: string; html: SafeHtml }>();

  highlightedHtml(text: string): SafeHtml {
    if (!text) return this.sanitizer.bypassSecurityTrustHtml('');

    const captured = this.normalizedCapturedValues();
    const fingerprint = [...captured].sort().join('|');

    const cached = this.highlightCache.get(text);
    if (cached && cached.fingerprint === fingerprint) {
      return cached.html;
    }

    const candidates = this.parser.findCandidates(text);

    let out = '';
    let cursor = 0;

    for (const c of candidates) {
      out += this.escapeHtml(text.slice(cursor, c.start));

      const normalized = this.parser.normalize(c.raw, c.type);
      const isCaptured = captured.has(normalized);
      const cls = isCaptured ? 'hl-matched' : 'hl-unmatched';
      const title = isCaptured
        ? 'Already captured in Subjects'
        : `Looks like a ${c.type === 'cnic' ? 'CNIC' : c.type === 'mobile' ? 'phone number' : 'account number'} — not yet captured`;

      out += `<mark class="${cls}" title="${this.escapeHtml(title)}">${this.escapeHtml(c.raw)}</mark>`;
      cursor = c.end;
    }
    out += this.escapeHtml(text.slice(cursor));

    const html = this.sanitizer.bypassSecurityTrustHtml(out);
    this.highlightCache.set(text, { fingerprint, html });
    return html;
  }


  // ── Save (real API) ────────────────────────────────────────────────────────
  private sessionKey(): string { return `lea-draft-${this.caseNo}`; }
  lastSavedAt = signal<Date | null>(null);
  readonly saving = this.svc.saving;

  /**
   * Maps Subjects (which support MULTIPLE contacts/accounts per person) to
   * the update API's customerInfoData shape (ONE contactNumber and ONE
   * accountNumber per row). Contacts and accounts are zipped by index —
   * row i carries contacts[i] and accounts[i] — producing
   * max(contacts.length, accounts.length, 1) rows per subject so no
   * captured value is silently dropped. A subject with only a name/CNIC
   * and no contacts/accounts yet still emits exactly one row.
   *
   * NOTE: this is a proposed mapping, not a backend-confirmed one — the
   * API has no concept of "these N contacts and M accounts belong to the
   * same person" beyond repeating name/cnic across their rows. Flag to
   * backend if a different shape (e.g. contacts/accounts as arrays) is
   * preferred going forward.
   */
  private buildCustomerInfoData(): UpdateCustomerInfo[] {
    const rows: UpdateCustomerInfo[] = [];
    for (const s of this.subjects()) {
      const rowCount = Math.max(s.contacts.length, s.accounts.length, 1);
      for (let i = 0; i < rowCount; i++) {
        rows.push({
          cnicNumber: s.cnic,
          name: s.name,
          contactNumber: s.contacts[i] ?? '',
          accountNumber: s.accounts[i] ?? '',
        });
      }
    }
    return rows;
  }

  /** Serializes the structured Requester into the API's single plain string field */
  private buildRequesterString(): string {
    const r = this.requester();
    const parts = [r.name, r.designation, r.agency].filter(p => p.trim());
    let out = parts.join(', ');
    if (r.referenceNo || r.referenceDate) {
      const ref = [r.referenceNo, r.referenceDate].filter(p => p.trim()).join(' dated ');
      out += out ? ` (Ref: ${ref})` : `Ref: ${ref}`;
    }
    return out;
  }

  private async buildUpdatePayload(): Promise<UpdateCasePayload> {
    const attachments: UpdateCaseAttachment[] = [];
    for (const p of this.pendingAttachments()) {
      const bytes = await this.fileToBase64(p.file);
      attachments.push({
        fileName: p.name,
        contentType: p.file.type || 'application/octet-stream',
        sizeBytes: p.sizeBytes,
        bytes,
      });
    }

    return {
      priority: this.detail()?.priority ?? 'NORMAL',
      tags: this.selectedTags(),
      caseData: {
        action: this.encodeActions(),
        requester: this.buildRequesterString(),
        customerInfoData: this.buildCustomerInfoData(),
        attachments, // new, not-yet-uploaded files — sent as base64 bytes,
                     // uploaded in the same call as the rest of the form
        categoryId: this.selectedCategoryId() ?? undefined,
        subCategoryId: this.selectedSubcategoryId() ?? undefined,
      },
      performedBy: this.authService.user()?.name ?? 'Unknown',
    };
  }

  saveChanges(): void {
    if (this.viewMode() !== 'LEA') {
      // CX save endpoint doesn't exist yet — session-only placeholder so
      // the button remains functional rather than a dead end.
      this.persistToSession();
      this.lastSavedAt.set(new Date());
      this.isDirty.set(false);
      this.snackBar.open('Changes saved locally (CX save endpoint pending)', 'Close', { duration: 3000 });
      return;
    }

    if (!this.isReadyToConfirm()) {
      this.snackBar.open('Complete the highlighted Requester, Action and Details sections before saving', 'Close', { duration: 4000 });
      return;
    }

    const hasPending = this.pendingAttachments().length > 0;
    if (hasPending) {
      // Show a loading state on staged attachments while they're being
      // encoded + transferred, so the Files list gives clear feedback
      // rather than looking frozen during the save.
      this.pendingAttachments.update(list => list.map(p => ({ ...p, status: 'uploading' as const })));
    }

    this.buildUpdatePayload().then(payload => {
      this.svc.updateCase(this.caseNo, payload).subscribe(res => {
        if (res) {
          this.lastSavedAt.set(new Date());
          this.isDirty.set(false);
          try { sessionStorage.removeItem(this.sessionKey()); } catch { /* ignore */ }

          // Re-sync local state from what the server actually persisted,
          // per the agreed response shape (id/partyIndex ignored).
          if (res.data?.caseData) {
            const { types, other } = this.decodeActions(res.data.caseData.action ?? '');
            this.selectedActionTypes.set(types);
            this.otherActionDescription.set(other);
            this.subjects.set(this.groupCustomerInfoIntoSubjects(res.data.caseData.customerInfoData ?? []));
          }

          if (hasPending) {
            this.pendingAttachments.set([]);
            this.svc.loadAttachments(this.caseNo, true); // refresh with the real, now-persisted attachments
          }

          this.snackBar.open(
            hasPending ? 'Changes and attachments saved' : 'Changes saved',
            'Close', { duration: 2200, panelClass: ['snack-success'] }
          );

          this.movementLoaded.set(false); // force History to refetch — a save just added a new movement entry
          if (this.activeTab === 'activity') this.loadMovementHistory(true);
        } else {
          if (hasPending) {
            // Keep staged files so nothing is lost — mark them errored, retryable
            this.pendingAttachments.update(list => list.map(p => ({ ...p, status: 'error' as const, errorMessage: this.svc.saveError() ?? undefined })));
          }
          this.snackBar.open(this.svc.saveError() ?? 'Save failed', 'Close', { duration: 4500, panelClass: ['snack-error'] });
        }
      });
    });
  }

  /**
   * Reverses buildCustomerInfoData(): groups flat customerInfoData rows
   * back into Subjects by matching cnicNumber (falling back to name when
   * CNIC is blank), merging each row's contact/account back into that
   * subject's chip lists.
   */
  private groupCustomerInfoIntoSubjects(rows: UpdateCustomerInfo[]): Subject[] {
    const byKey = new Map<string, Subject>();
    for (const row of rows) {
      const cnicStr = this.str(row.cnicNumber);
      const nameStr = this.str(row.name);
      const contactStr = this.str(row.contactNumber);
      const accountStr = this.str(row.accountNumber);
      const key = cnicStr.trim() || nameStr.trim() || `row-${byKey.size}`;

      let subj = byKey.get(key);
      if (!subj) {
        subj = this.sanitizeSubject({ id: `subj-${key}`, name: nameStr, cnic: cnicStr, contacts: [], accounts: [] });
        byKey.set(key, subj);
      }
      if (contactStr.trim() && !subj.contacts.includes(contactStr)) subj.contacts.push(contactStr);
      if (accountStr.trim() && !subj.accounts.includes(accountStr)) subj.accounts.push(accountStr);
    }
    return [...byKey.values()];
  }

  /** Silent local safety net — no toast, distinct from the explicit Save button's real API call */
  private persistToSession(): void {
    try {
      sessionStorage.setItem(this.sessionKey(), JSON.stringify({
        requester: this.requester(),
        actionTypes: [...this.selectedActionTypes()],
        otherActionDescription: this.otherActionDescription(),
        subjects: this.subjects(),
        tags: this.selectedTags(),
        savedAt: new Date().toISOString(),
      }));
    } catch { /* storage unavailable — safety net only, not critical */ }
  }

  /** Restores a previously-unsaved session draft for this case, if one exists */
  private restoreFromSession(): boolean {
    try {
      const raw = sessionStorage.getItem(this.sessionKey());
      if (!raw) return false;
      const saved = JSON.parse(raw);

      this.requester.set(saved.requester ?? this.requester());
      this.selectedActionTypes.set(new Set(saved.actionTypes ?? []));
      this.otherActionDescription.set(saved.otherActionDescription ?? '');
      this.subjects.set((saved.subjects ?? []).map((s: any) => this.sanitizeSubject(s)));
      this.selectedTags.set(saved.tags ?? this.selectedTags());
      this.isDirty.set(true); // restored session data is unsaved by definition
      return true;
    } catch {
      return false;
    }
  }

  goBack(): void { this.router.navigate(['/draft-cases']); }

  // ── Quick productivity: Ctrl/Cmd+S saves, copy case number to clipboard ──────
  caseNoCopied = signal(false);

  @HostListener('document:keydown', ['$event'])
  onKeydownShortcut(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (this.isDirty() && !this.saving()) this.saveChanges();
    }
  }

  copyCaseNumber(caseNo: string): void {
    navigator.clipboard?.writeText(caseNo).then(() => {
      this.caseNoCopied.set(true);
      setTimeout(() => this.caseNoCopied.set(false), 1600);
    });
  }

  statusIcon(status: string): string {
    const map: Record<string, string> = {
      DRAFT: 'edit_note', OPEN: 'radio_button_unchecked', CONFIRMED: 'check_circle',
      ROUTED: 'call_split', PENDING: 'hourglass_empty', IN_PROGRESS: 'autorenew',
      COMPLETED: 'task_alt', CLOSED: 'lock', BREACHED: 'warning', REJECTED: 'cancel', LINKED: 'link',
    };
    return map[status] ?? 'circle';
  }

  readonly confirming = this.svc.confirming;

  // ── Duplicate/similarity check + linking ────────────────────────────────────
  readonly checkingDuplicates = this.svc.checkingDuplicates;
  readonly linkingCase        = this.svc.linking;
  showDuplicateModal = signal(false);
  duplicateCandidates = signal<DuplicateCandidate[]>([]);
  selectedDuplicateId = signal<string | null>(null);
  linkRemarks = '';

  /** Entry point for the "Confirm as New Case" button — runs a duplicate check first */
  confirmAsNew(): void {
    if (this.viewMode() === 'LEA' && !this.isReadyToConfirm()) {
      this.snackBar.open('Complete the required fields before confirming', 'Close', { duration: 3000 });
      return;
    }

    this.svc.checkDuplicates(this.caseNo).subscribe(res => {
      console.log('[duplicate check] caseNo:', this.caseNo, 'response:', res, 'error:', this.svc.duplicateCheckError());

      if (res && res.data?.length > 0) {
        this.duplicateCandidates.set(res.data);
        this.selectedDuplicateId.set(null);
        this.linkRemarks = '';
        this.showDuplicateModal.set(true);
      } else {
        if (!res) {
          // Show the REAL failure reason, not a generic message — makes misconfigured
          // endpoints/auth/CORS issues visible instead of silently proceeding.
          const reason = this.svc.duplicateCheckError() ?? 'unknown error';
          this.snackBar.open(`Duplicate check failed (${reason}) — proceeding anyway`, 'Close', { duration: 4000 });
        }
        this.doConfirmAsNew();
      }
    });
  }

  closeDuplicateModal(): void { this.showDuplicateModal.set(false); }

  readonly candidateDetail        = this.svc.candidateDetail;
  readonly candidateDetailLoading = this.svc.candidateDetailLoading;
  readonly candidateDetailError   = this.svc.candidateDetailError;

  selectDuplicate(id: string): void {
    const wasSelected = this.selectedDuplicateId() === id;
    this.selectedDuplicateId.set(wasSelected ? null : id);
    this.svc.candidateDetail.set(null);
    if (!wasSelected) {
      this.svc.loadConfirmedCaseDetail(id).subscribe();
    }
  }

  /** User reviewed the suggestions and wants to proceed as a brand-new case anyway */
  proceedAsNewAnyway(): void {
    this.showDuplicateModal.set(false);
    this.doConfirmAsNew();
  }

  /** User picked a candidate — link this draft to it instead of creating a new case */
  linkToSelectedDuplicate(): void {
    const targetCaseNo = this.selectedDuplicateId();
    if (!targetCaseNo) {
      this.snackBar.open('Select a case to link to', 'Close', { duration: 2200 });
      return;
    }

    this.svc.linkCase(this.caseNo, {
      targetCaseNo,
      performedBy: this.authService.user()?.name ?? 'Unknown',
      remarks: this.linkRemarks,
    }).subscribe(res => {
      if (res) {
        try { sessionStorage.removeItem(this.sessionKey()); } catch { /* ignore */ }
        this.showDuplicateModal.set(false);
        this.snackBar.open(`${this.caseNo} linked to ${targetCaseNo}`, 'Close', {
          duration: 3500, panelClass: ['snack-success'],
        });
        this.casesService.loadConfirmedCases(true).subscribe();
        this.goBack();
      } else {
        this.snackBar.open(this.svc.linkError() ?? 'Failed to link case', 'Close', {
          duration: 4500, panelClass: ['snack-error'],
        });
      }
    });
  }

  /** The actual confirm-as-new-case call, run either directly (no duplicates) or after the user opts to proceed anyway */
  private doConfirmAsNew(): void {
    this.svc.confirmCaseStatus(this.caseNo, this.authService.user()?.name ?? 'Unknown').subscribe(res => {
      if (res) {
        try { sessionStorage.removeItem(this.sessionKey()); } catch { /* ignore */ }
        this.snackBar.open(`${this.caseNo} confirmed — moved to Confirmed Cases`, 'Close', {
          duration: 3500, panelClass: ['snack-success'],
        });
        this.casesService.loadConfirmedCases(true).subscribe(); // the confirmed-cases list was stale otherwise
        this.goBack();
      } else {
        this.snackBar.open(this.svc.confirmError() ?? 'Failed to confirm case', 'Close', {
          duration: 4500, panelClass: ['snack-error'],
        });
      }
    });
  }

  rejectDraft(): void {
    this.snackBar.open(`Draft ${this.caseNo} rejected`, 'Undo', { duration: 3000 });
  }

  // ── Helpers ───────────────────────────────────────────────────────────────
  formatDate(iso: string): string {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: true,
    });
  }

  /** "5 minutes ago" / "3 hours ago" / "2 days ago" — falls back to a short date past 7 days */
  relativeTime(iso: string | undefined | null): string {
    if (!iso) return '—';
    const then = new Date(iso).getTime();
    if (isNaN(then)) return '—';
    const diffMs = Date.now() - then;
    const min = Math.floor(diffMs / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} hour${hr === 1 ? '' : 's'} ago`;
    const day = Math.floor(hr / 24);
    if (day < 7) return `${day} day${day === 1 ? '' : 's'} ago`;
    return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  /** Most recent movement entry's actor — used for "Edited X ago by <name>" */
  readonly lastEditedBy = computed(() => this.movementHistory()[0]?.performedBy ?? null);

  priorityClass(p: string): string {
    return { HIGH: 'pri-high', NORMAL: 'pri-normal', LOW: 'pri-low' }[p] ?? 'pri-normal';
  }

  priorityLabel(p: string): string {
    return { HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' }[p] ?? p;
  }

  // ── History (case movement) ───────────────────────────────────────────────
  loadMovementHistory(force = false): void {
    if (this.movementLoaded() && !force) return;
    this.movementLoading.set(true);
    this.movementError.set(null);

    this.http.get<MovementResponse>(`${this.base}/case-management/cases/movement/${this.caseNo}`)
      .pipe(catchError(err => {
        this.movementError.set(err.error?.message ?? err.message ?? 'Failed to load history');
        this.movementLoading.set(false);
        return of(null);
      }))
      .subscribe(res => {
        if (res) {
          this.movementHistory.set(res.data?.movements ?? []);
          this.movementLoaded.set(true);
        }
        this.movementLoading.set(false);
      });
  }

  /** UPDATED/FORWARD/ROUTED/... → icon + accent color for the timeline marker */
  movementActionMeta(actionType: string | null): { icon: string; color: string; label: string } {
    const map: Record<string, { icon: string; color: string; label: string }> = {
      UPDATED:   { icon: 'edit_note',    color: '#3b82f6', label: 'Updated' },
      FORWARD:   { icon: 'call_split',   color: '#dc2626', label: 'Routed' },
      ROUTED:    { icon: 'call_split',   color: '#dc2626', label: 'Routed' },
      CONFIRMED: { icon: 'check_circle', color: '#10b981', label: 'Confirmed' },
      ASSIGNED:  { icon: 'person_add',   color: '#f59e0b', label: 'Assigned' },
      CLOSED:    { icon: 'lock',         color: '#6b7280', label: 'Closed' },
    };
    return map[actionType ?? ''] ?? { icon: 'circle', color: '#9ca3af', label: actionType || 'Update' };
  }

  /** Human-readable label for a raw API field name (action, requester, customerInfoData, attachment[54], ...) */
  movementFieldLabel(fieldName: string): string {
    if (fieldName.startsWith('attachment[')) return 'Attachment';
    const map: Record<string, string> = {
      action: 'Action', requester: 'Requester', customerInfoData: 'Subjects / Customer Info',
      currentDepartment: 'Department', status: 'Status', priority: 'Priority',
    };
    return map[fieldName] ?? fieldName;
  }

  /** Short, presentable rendering for a change's previous/current value — attachments and customerInfoData get special-cased */
  movementChangeSummary(change: MovementChange): string {
    if (change.changeType === 'ATTACHMENT_ADDED') return `Added ${change.currentValue}`;
    if (change.fieldName === 'customerInfoData') {
      const parse = (v: string | null) => (v ?? '').split(',').filter(p => !p.trim().startsWith('partyIndex') && p.split('=')[1]?.trim()).length;
      const from = parse(change.previousValue);
      const to = parse(change.currentValue);
      return to > from ? `Added subject details (${to} field${to === 1 ? '' : 's'} set)` : 'Updated subject details';
    }
    const from = (change.previousValue ?? '').trim();
    const to = (change.currentValue ?? '').trim();
    if (!from && to) return `Set to "${to}"`;
    if (from && !to) return `Cleared (was "${from}")`;
    return `Changed from "${from}" to "${to}"`;
  }
}
