import { Component, OnInit, inject, signal, computed, WritableSignal, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatMenuModule } from '@angular/material/menu';
import { MatRadioModule } from '@angular/material/radio';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { FormsModule } from '@angular/forms';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { HttpClient, HttpParams } from '@angular/common/http';
import { catchError, of } from 'rxjs';
import { ActivatedRoute, Router } from '@angular/router';
import { CasesService } from '../cases.service';
import { DomSanitizer, SafeResourceUrl, SafeHtml } from '@angular/platform-browser';
import { MatSelectModule } from '@angular/material/select';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';

import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { IdentifierParserService, ClassifiedType } from './identifier-parser.service';
import { AuthService } from '../../../core/services/auth.service';
import { environment } from '../../../../environments/environment';
import { EmailComposerComponent, ComposerSeed } from '../../../shared/components/email-composer/email-composer';
import { TagPickerComponent } from '../../../shared/components/tag-picker.component/tag-picker.component';

// ── Real-API types reused as-is from the draft-detail reference implementation ──
import { Subject as LeaSubjectRow, TrayItem, LEA_ACTION_TYPES, PendingAttachment } from '../../draft-queue/draft-detail/draft-detail';
import {
  DraftDetailService, AttachmentItem, LeaRequester,
  UpdateCustomerInfo, UpdateCasePayload, UpdateCaseAttachment, DraftDetailData, CaseCategory, CaseSubcategory, EmailAddressee, EmailThreadMessage,
} from '../../draft-queue/draft-detail/draft-detail.service';

type RequesterField = keyof LeaRequester;

// ── Case movement / routing history — GET /cases/movement/{caseNo} ─────────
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

export interface Department {
  id: number;
  name: string;
  type: string;
}

export interface DepartmentsResponse {
  status: number;
  message: string;
  data: Department[];
}

export interface RoutePayload {
  sourceDepartment: string;
  destinationDepartment: string;
  remarks: string;
  currentAssignee?: string;
  actionType?: string;
  performedBy?: string;
}


interface ActivityEntry {
  id: string;
  user: string;
  action: string;
  timestamp: string;
  avatar: string;
  initials: string;
  color: string;
}

interface FileAttachment {
  id: string;
  name: string;
  size: string;           // human-readable e.g. '1.2 MB'
  sizeBytes: number;      // raw bytes for cap calculation
  uploadedBy: string;
  uploadedByRole: string; // role of uploader for audit
  date: string;
  type: 'pdf' | 'image' | 'email' | 'document' | 'spreadsheet';
  url?: string;
  content?: string;
  extractedText?: string;
  // ── Visibility (Model A) ──────────────────────────────────────────────────
  // Default: 'shared' (visible to all). CMU Admin can toggle to 'internal'.
  // 'internal' = visible only to Manager + CMU Admin.
  visibility: 'shared' | 'internal';
  // When forwarded, which departments this file was explicitly shared with.
  // Populated at forwarding time; empty = uses visibility default.
  sharedWithDepts: string[];
  // ── OCR ──────────────────────────────────────────────────────────────────
  ocrStatus: 'none' | 'queued' | 'processing' | 'completed' | 'failed';
}

interface EditableField {
  id: string;
  label: string;
  value: string;
  originalValue: string;
  isEditing: boolean;
  canDrop: boolean;
  hasChanges: boolean;
}

interface TeamMember {
  id: string;
  name: string;
  email: string;
  initials: string;
  color: string;
}


@Component({
  selector: 'app-case-details',
  standalone: true,
  imports: [
    CommonModule,
    MatTabsModule,
    MatIconModule,
    MatButtonModule,
    MatChipsModule,
    MatMenuModule,
    MatRadioModule,
    MatCheckboxModule,
    MatInputModule,
    MatFormFieldModule,
    MatTooltipModule,
    MatSnackBarModule,
    FormsModule,
    DragDropModule,
    MatSelectModule,
    ReactiveFormsModule,
    MatDatepickerModule,
    MatNativeDateModule,
    MatButtonToggleModule,
    MatProgressSpinnerModule,
    EmailComposerComponent,
    TagPickerComponent,
  ],
  templateUrl: './case-details.html',
  styleUrl: './case-details.scss',
})
export class CaseDetails implements OnInit {
  // ── Real-API state (LEA Requester/Action/Subjects, Tray, Attachments, History) ──
  private http    = inject(HttpClient);
  private parser  = inject(IdentifierParserService);
  protected draftSvc = inject(DraftDetailService); // reused for attachments + updateCase — endpoints are caseNo-generic, not draft-specific
  private base    = environment.apiBaseUrl;

  caseNo = '';
  confirmedDetail = signal<DraftDetailData | null>(null);
  confirmedLoading = signal(false);
  confirmedError = signal<string | null>(null);

  readonly attachments        = this.draftSvc.attachments;
  readonly attachmentsLoading = this.draftSvc.attachmentsLoading;
  readonly saving             = this.draftSvc.saving;

  requester = signal<LeaRequester>({ name: '', designation: '', agency: '', referenceNo: '', referenceDate: '' });
  readonly actionTypeOptions = LEA_ACTION_TYPES;
  selectedActionTypes = signal<Set<string>>(new Set());
  selectedTags = signal<{ id: number; name: string }[]>([]);

  updateTags(tags: { id: number; name: string }[]): void {
    if (this.isClosedCase()) return;
    this.selectedTags.set(tags);
    this.hasUnsavedChanges = true;
  }

  // Staged attachments for the real Evidence tab — files are held here client-side
  // (no network call) and only actually uploaded on Save, bundled as base64 into
  // the same update-case request. This matches draft-detail's confirmed pattern;
  // this component used to call a separate, unconfirmed multipart upload endpoint
  // immediately on file select, which didn't match the agreed process.
  pendingAttachments = signal<PendingAttachment[]>([]);
  otherActionDescription = signal('');
  subjects = signal<LeaSubjectRow[]>([]);
  draggingOver: string | null = null;

  // ── Case Category → Subcategory (real endpoints) ────────────────────────────
  readonly categories        = this.draftSvc.categories;
  readonly categoriesLoading = this.draftSvc.categoriesLoading;
  readonly subcategories        = this.draftSvc.subcategories;
  readonly subcategoriesLoading = this.draftSvc.subcategoriesLoading;
  selectedCategoryId    = signal<number | null>(null);
  selectedSubcategoryId = signal<number | null>(null);
  readonly tatValue = computed(() => {
    const id = this.selectedSubcategoryId();
    return this.subcategories().find(s => s.id === id)?.tat ?? null;
  });

  onCategoryChange(value: string): void {
    if (this.isClosedCase()) return;
    const id = value ? Number(value) : null;
    this.selectedCategoryId.set(id);
    this.selectedSubcategoryId.set(null);
    this.draftSvc.subcategories.set([]);
    this.hasUnsavedChanges = true;
    if (id != null) this.draftSvc.loadSubcategories(id).subscribe();
  }

  onSubcategoryChange(value: string): void {
    if (this.isClosedCase()) return;
    this.selectedSubcategoryId.set(value ? Number(value) : null);
    this.hasUnsavedChanges = true;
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
    const conversationId = this.confirmedDetail()?.emailData?.conversationId;
    if (!conversationId) return;
    if (this.emailThreadLoadedFor === conversationId && !force) return;

    this.emailThreadLoading.set(true);
    this.emailThreadError.set(null);
    this.draftSvc.loadEmailThread(this.emailUserId(), conversationId).subscribe(res => {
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

  /** Strips HTML down to readable plain text — feeds the highlight/drag pipeline */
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
    const sender = this.confirmedDetail()?.emailData?.sender ?? '';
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

  /** Closed cases are read-only — no field edits, no attachments, no actions */
  readonly isClosedCase = computed(() => (this.confirmedDetail()?.caseStatus ?? '').toUpperCase() === 'CLOSED');

  readonly requesterReady = computed(() => this.requester().name.trim().length > 0);
  readonly subjectsReady = computed(() =>
    this.subjects().some(s => this.str(s.name).trim() || this.str(s.cnic).trim() || s.contacts.length > 0 || s.accounts.length > 0)
  );

  // ── Selection Tray ──────────────────────────────────────────────────────────
  readonly MAX_TRAY_ITEMS = 50;
  trayItems  = signal<TrayItem[]>([]);
  trayOpen   = signal(false);
  selectionFab = signal<{ x: number; y: number; text: string; source: string } | null>(null);
  private draggingTrayItemIds: string[] | null = null;
  editingTrayId: string | null = null;
  editingTrayText = '';
  insertMenuFor: string | null = null;

  // ── Attachment preview (ported from draft-detail) ─────────────────────────
  selectedAttachmentApi = signal<AttachmentItem | null>(null);
  activeViewerTab: 'preview' | 'text' = 'preview';
  previewBlobUrl      = signal<SafeResourceUrl | null>(null);
  previewContentType  = signal<string | null>(null);
  previewLoading      = signal(false);
  previewError        = signal<string | null>(null);
  private blobUrls: string[] = [];

  // ── History (case movement) ───────────────────────────────────────────────
  movementHistory = signal<MovementEntry[]>([]);
  movementLoading = signal(false);
  movementLoaded  = signal(false);
  movementError   = signal<string | null>(null);

  // ── Route to Department (distinct from the existing internal "Assign") ────
  showRouteDialog = signal(false);
  routeDepartments = signal<Department[]>([]);
  routeDepartmentsLoading = signal(false);
  routeDestinationDept = '';
  routeRemarks = '';
  routeSubmitting = signal(false);

  // ── Close Case (mark Resolved & Closed) ────────────────────────────────────
  showCloseDialog = signal(false);
  closeRemarks = '';
  readonly closingCase = this.draftSvc.closing;

  selectedTabIndex = 0;
  showTodoForm = false;
  todoForm!: FormGroup;

  // Files with enhanced structure including emails and extracted text
  files: FileAttachment[] = [
    {
      id: '1',
      name: 'Work Order Email.eml',
      size: '45 KB',
      sizeBytes: 46080,
      uploadedBy: 'Talal Hasan',
      uploadedByRole: 'admin',
      date: '5 Feb, 2025',
      type: 'email',
      visibility: 'internal',   // original email — internal by default for sensitive emails
      sharedWithDepts: [],
      ocrStatus: 'none',
      content: `From: John Manager <john@company.com>
To: Talal Hasan <talal@company.com>
Subject: Urgent HVAC Maintenance Required - Suite B
Date: February 5, 2025 09:15 AM

Hi Talal,

We need urgent HVAC maintenance in Suite B. The tenant reported that the AC unit is making unusual noises and not cooling properly.

Details:
- Location: Suite B, 2nd Floor
- Asset: TRANE HVAC Unit
- Issue: Loud noise, poor cooling
- Priority: High
- Required completion: February 10, 2025

Please inspect the condenser fan motor and drain pump. Check for any refrigerant leaks as well.

Contact: Sarah Johnson (Tenant)
Phone: (555) 123-4567

CNINC:

61101-1234506-1
61101-1234506-0
61101-1234506-2
61101-1234506-4

Thanks,
John Manager
Facilities Department`
    },
    {
      id: '2',
      name: 'Equipment Manual.pdf',
      size: '2.4 MB',
      sizeBytes: 2516582,
      uploadedBy: 'John Doe',
      uploadedByRole: 'editor',
      date: '5 Feb, 2025',
      type: 'pdf',
      visibility: 'shared',
      sharedWithDepts: [],
      ocrStatus: 'completed',
      url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      extractedText: `TRANE HVAC MAINTENANCE MANUAL

Model: XR-2000
Serial Number: TRN-2025-001

ROUTINE MAINTENANCE SCHEDULE

Monthly Tasks:
1. Inspect and clean air filters
2. Check refrigerant levels
3. Test condenser fan operation
4. Clean condensate drain
5. Inspect electrical connections
6. Verify thermostat operation

Safety Precautions:
- Always disconnect power before maintenance
- Wear appropriate safety equipment
- Check for refrigerant leaks
- Ensure proper ventilation

Warranty Information:
Valid until: December 2026
Service Provider: TRANE Certified Technicians

For technical support, call: 1-800-TRANE-01`
    },
    {
      id: '3',
      name: 'HVAC Location Photo.jpg',
      size: '1.8 MB',
      sizeBytes: 1887437,
      uploadedBy: 'Abdullah Kareem',
      uploadedByRole: 'editor',
      date: '5 Feb, 2025',
      type: 'image',
      visibility: 'shared',
      sharedWithDepts: [],
      ocrStatus: 'completed',
      url: 'https://images.unsplash.com/photo-1581578731548-c64695cc6952?w=800',
      extractedText: `HVAC Unit - Suite B
Model: TRANE XR-2000
Location: Rooftop Access Panel 2B
Installation Date: 2020
Serial: TRN-2025-001`
    }
  ];

  // Activity data
  activities: ActivityEntry[] = [
    {
      id: '1',
      user: 'Talal Hasan',
      action: 'Created Todo: Follow-up: HVAC Maintenance in Suite B',
      timestamp: '5 Feb, 2025 at 09:30 AM',
      avatar: 'https://i.pravatar.cc/150?img=15',
      initials: 'TH',
      color: '#3B82F6'
    },
    {
      id: '2',
      user: 'Talal Hasan',
      action: 'Changed status to Open',
      timestamp: '5 Feb, 2025 at 09:35 AM',
      avatar: 'https://i.pravatar.cc/150?img=15',
      initials: 'TH',
      color: '#3B82F6'
    },
    {
      id: '3',
      user: 'John Doe',
      action: 'Updated priority to Urgent',
      timestamp: '5 Feb, 2025 at 10:00 AM',
      avatar: 'https://i.pravatar.cc/150?img=15',
      initials: 'JD',
      color: '#3B82F6'
    },
    {
      id: '4',
      user: 'John Doe',
      action: 'Uploaded Equipment Manual.pdf',
      timestamp: '5 Feb, 2025 at 10:15 AM',
      avatar: 'https://i.pravatar.cc/150?img=15',
      initials: 'JD',
      color: '#3B82F6'
    }
  ];

  // (Checklist removed)

  // Attachment Viewer
  showAttachmentViewer = false;
  selectedAttachment: FileAttachment | null = null;
  attachmentViewerTab = 0;

  // Editable Fields (mock — retired) and Multi-Value Identifier rows (mock — retired):
  // superseded by the real Requester/Action/Subjects signals declared above,
  // seeded from GET /cases/confirmed/{caseNo} and saved via updateCase().

  // Clipboard
  clipboardItems: string[] = [];
  selectedText: string = '';
  isDragging: boolean = false;

  // Change tracking
  hasUnsavedChanges: boolean = false;

  // ── Role / permissions ────────────────────────────────────────────────────
  // Injected in constructor; true when current user is CMU Admin (role='admin')
  isCmuAdmin = false;
  currentUserName = '';
  currentUserRole = 'admin';

  /** Always reads the live auth signal — never cache this for API payloads like performedBy */
  private get loggedInUserName(): string {
    return this.authService.user()?.name ?? this.currentUserName ?? 'Unknown';
  }

  // ── File upload state ─────────────────────────────────────────────────────
  readonly MAX_TOTAL_BYTES = 30 * 1024 * 1024; // 30 MB
  readonly ALLOWED_TYPES = [
    'application/pdf',
    'image/jpeg', 'image/png', 'image/gif', 'image/webp',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ];
  readonly ALLOWED_EXTENSIONS = ['.pdf','.jpg','.jpeg','.png','.gif','.webp','.doc','.docx','.xls','.xlsx'];

  showUploadConfirm = false;
  pendingFiles: File[] = [];          // staged before confirmation
  pendingTotalBytes = 0;
  uploadError = '';

  // ── Assign + file-share dialog ────────────────────────────────────────────
  showAssignDialog = false;
  departments = [
    'Data Resolution Unit',
    'Fraud Investigation Unit',
    'Customer Care',
    'Compliance',
    'Legal & Compliance Review',
    'Technical Operations',
  ];
  assignDialogDept = '';
  assignDialogFileChecks: { file: FileAttachment; selected: boolean }[] = [];

  // ── OCR request tracking ──────────────────────────────────────────────────
  ocrPendingIds: Set<string> = new Set();

  assignedMember: TeamMember | null = null;

  constructor(
    private snackBar: MatSnackBar,
    private sanitizer: DomSanitizer,
    private fb: FormBuilder,
    private authService: AuthService,
    private casesService: CasesService,
    private route: ActivatedRoute,
    private router: Router,
  ) {
    const user = this.authService.user();
    if (user) {
      this.isCmuAdmin     = user.role === 'admin';
      this.currentUserName = user.name;
      this.currentUserRole = user.role;
    }
    // Initialize TODO form (existing)
    this.todoForm = this.fb.group({
      title: ['', Validators.required],
      description: [''],
      priority: ['Medium'],
      status: ['Open'],
      dueDate: [null],
      tags: [[]]
    });
  }

  ngOnInit() {
    this.caseNo = this.route.snapshot.paramMap.get('caseNo') ?? '';
    this.loadConfirmedDetail();
    this.draftSvc.loadCategories().subscribe();
    this.draftSvc.loadAttachments(this.caseNo); // Evidence is the default tab — load its data upfront
  }

  // ngOnInit() {}
  // ngOnInit() {
  //   // Pre-fill TODO form with case details
  //   if (this.data) {
  //     this.todoForm.patchValue({
  //       title: `Follow-up: ${this.caseTitle}`,
  //       description: `Related to case: ${this.data.wo} - ${this.data.title}`
  //     });
  //   }
  // }

  /** Real case subject — falls back to the case number until the detail loads */
  get caseTitle(): string {
    return this.confirmedDetail()?.emailData?.subject ?? this.caseNo;
  }

  goBack() {
    if (this.hasUnsavedChanges) {
      const confirmClose = confirm('You have unsaved changes. Are you sure you want to leave?');
      if (!confirmClose) return;
    }
    this.router.navigate(['/cases']);
  }

  close() { this.goBack(); }

  startTimer() { this.snackBar.open('Timer started', 'Close', { duration: 2000 }); }

  // ── Computed helpers ──────────────────────────────────────────────────────

  get totalFileSizeBytes(): number {
    return this.files.reduce((sum, f) => sum + f.sizeBytes, 0);
  }

  get totalFileSizeLabel(): string {
    return this.formatBytes(this.totalFileSizeBytes);
  }

  get remainingCapacityLabel(): string {
    return this.formatBytes(this.MAX_TOTAL_BYTES - this.totalFileSizeBytes);
  }

  formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }

  getFileTypeLabel(type: string): string {
    const map: Record<string, string> = {
      pdf: 'PDF', image: 'Image', email: 'Email',
      document: 'Document', spreadsheet: 'Spreadsheet',
    };
    return map[type] ?? type;
  }

  getFileIcon(type: string): string {
    const map: Record<string, string> = {
      pdf: 'picture_as_pdf', image: 'image', email: 'email',
      document: 'description', spreadsheet: 'table_chart',
    };
    return map[type] ?? 'insert_drive_file';
  }

  // Visible files for the current user
  // CMU Admin + Manager: all files
  // Department member: only 'shared' files OR files where their dept is in sharedWithDepts
  get visibleFiles(): FileAttachment[] {
    if (this.isCmuAdmin || this.currentUserRole === 'admin') return this.files;
    return this.files.filter(f => f.visibility === 'shared');
  }

  // ── Upload flow ───────────────────────────────────────────────────────────

  /** Called by the file input (click on Upload button triggers hidden input) */
  uploadFile(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = this.ALLOWED_EXTENSIONS.join(',');
    input.onchange = (e) => this.onFilesSelected(e);
    input.click();
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const selected = Array.from(input.files ?? []);
    if (!selected.length) return;

    this.uploadError = '';
    const errors: string[] = [];

    // Validate types
    const invalid = selected.filter(f => !this.ALLOWED_TYPES.includes(f.type) && !this.isAllowedByExtension(f.name));
    if (invalid.length) {
      errors.push(`${invalid.map(f => f.name).join(', ')}: unsupported file type.`);
    }

    // Validate cumulative size
    const newBytes = selected.reduce((s, f) => s + f.size, 0);
    const afterTotal = this.totalFileSizeBytes + newBytes;
    if (afterTotal > this.MAX_TOTAL_BYTES) {
      const over = this.formatBytes(afterTotal - this.MAX_TOTAL_BYTES);
      errors.push(`Total size would exceed 30 MB cap by ${over}. Remove some files or reduce file sizes.`);
    }

    if (errors.length) {
      this.uploadError = errors.join(' ');
      this.snackBar.open(this.uploadError, 'Close', { duration: 6000, panelClass: ['snack-error'] });
      return;
    }

    // Valid — stage for confirmation
    this.pendingFiles = selected.filter(f => !invalid.includes(f));
    this.pendingTotalBytes = newBytes;
    this.showUploadConfirm = true;
    input.value = '';   // reset so the same file can be re-selected if user cancels
  }

  private isAllowedByExtension(name: string): boolean {
    const ext = '.' + name.split('.').pop()!.toLowerCase();
    return this.ALLOWED_EXTENSIONS.includes(ext);
  }

  private mimeToType(mime: string, name: string): FileAttachment['type'] {
    if (mime.startsWith('image/')) return 'image';
    if (mime === 'application/pdf') return 'pdf';
    if (mime.includes('spreadsheet') || mime.includes('excel') || name.endsWith('.xls') || name.endsWith('.xlsx')) return 'spreadsheet';
    if (mime.includes('word') || name.endsWith('.doc') || name.endsWith('.docx')) return 'document';
    return 'document';
  }

  /** User confirmed upload */
  confirmUpload(): void {
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

    const newFiles: FileAttachment[] = this.pendingFiles.map((f, i) => ({
      id: `upload-${Date.now()}-${i}`,
      name: f.name,
      size: this.formatBytes(f.size),
      sizeBytes: f.size,
      uploadedBy: this.currentUserName,
      uploadedByRole: this.currentUserRole,
      date: dateStr,
      type: this.mimeToType(f.type, f.name),
      visibility: 'shared',        // FRS: default shared, per requirement 3
      sharedWithDepts: [],
      ocrStatus: 'none',
      url: URL.createObjectURL(f), // local object URL for preview
    }));

    this.files = [...this.files, ...newFiles];

    // Audit trail
    const names = newFiles.map(f => f.name).join(', ');
    this.addActivityEntry(`Uploaded ${newFiles.length} file(s): ${names}`);
    this.hasUnsavedChanges = true;

    this.snackBar.open(
      `${newFiles.length} file(s) uploaded successfully. You can now request OCR extraction.`,
      'Close',
      { duration: 5000, panelClass: ['snack-success'] }
    );

    this.showUploadConfirm = false;
    this.pendingFiles = [];
    this.pendingTotalBytes = 0;
  }

  cancelUpload(): void {
    this.showUploadConfirm = false;
    this.pendingFiles = [];
    this.pendingTotalBytes = 0;
    this.uploadError = '';
  }

  // ── Visibility toggle (CMU Admin only) ───────────────────────────────────────

  toggleVisibility(file: FileAttachment): void {
    if (!this.isCmuAdmin) return;

    const prev = file.visibility;
    file.visibility = prev === 'shared' ? 'internal' : 'shared';

    const action = file.visibility === 'internal'
      ? `marked "${file.name}" as Internal (visible to Manager & CMU Admin only)`
      : `marked "${file.name}" as Shared (visible to all)`;

    this.addActivityEntry(action);
    this.hasUnsavedChanges = true;

    this.snackBar.open(
      file.visibility === 'internal'
        ? `"${file.name}" is now Internal — hidden from departments`
        : `"${file.name}" is now Shared — visible to all`,
      'Close',
      { duration: 3500 }
    );
  }

  // ── OCR trigger ───────────────────────────────────────────────────────────────

  requestOcrForFile(file: FileAttachment, event: MouseEvent): void {
    event.stopPropagation();
    if (file.ocrStatus === 'processing') return;

    file.ocrStatus = 'queued';
    this.ocrPendingIds.add(file.id);
    this.addActivityEntry(`Requested OCR extraction for "${file.name}"`);

    this.snackBar.open(`OCR queued for "${file.name}"`, 'Close', { duration: 2500 });

    // Simulate queue → processing → completed
    setTimeout(() => {
      file.ocrStatus = 'processing';
    }, 500);

    setTimeout(() => {
      file.ocrStatus = 'completed';
      this.ocrPendingIds.delete(file.id);
      if (!file.extractedText) {
        file.extractedText = `OCR EXTRACTION RESULT\nFile: ${file.name}\nExtracted at: ${new Date().toLocaleString()}\n\n[OCR extracted content will appear here after backend processing]`;
      }
      this.addActivityEntry(`OCR extraction completed for "${file.name}"`);
      this.snackBar.open(`OCR completed for "${file.name}" — check the Text tab`, 'View', { duration: 4000 });
    }, 3000);

    // In production: POST /api/cases/{id}/attachments/{file.id}/ocr
  }

  getOcrBtnLabel(status: string): string {
    return { none: 'Extract Text (OCR)', queued: 'Queued…', processing: 'Processing…', completed: 'Re-run OCR', failed: 'Retry OCR' }[status] ?? 'Extract Text (OCR)';
  }
  getOcrBtnIcon(status: string): string {
    return { none: 'document_scanner', queued: 'schedule', processing: 'autorenew', completed: 'refresh', failed: 'refresh' }[status] ?? 'document_scanner';
  }

  // ── Assign + file visibility dialog ──────────────────────────────────────────

  /** Override the old assignToTeamMember to open the proper dialog */
  openAssignDialog(): void {
    if (this.isClosedCase()) return;
    this.assignDialogDept = '';
    // Pre-populate checklist: shared files pre-ticked, internal files unchecked
    this.assignDialogFileChecks = this.files
      .filter(f => f.type !== 'email') // never forward raw email by default
      .map(f => ({ file: f, selected: f.visibility === 'shared' }));
    this.showAssignDialog = true;
  }

  confirmAssign(): void {
    if (!this.assignDialogDept) {
      this.snackBar.open('Please select a department', 'Close', { duration: 2000 });
      return;
    }

    const sharedFiles = this.assignDialogFileChecks.filter(c => c.selected);
    const internalFiles = this.assignDialogFileChecks.filter(c => !c.selected);

    // Record which dept this file is shared with
    sharedFiles.forEach(c => {
      if (!c.file.sharedWithDepts.includes(this.assignDialogDept)) {
        c.file.sharedWithDepts.push(this.assignDialogDept);
      }
    });

    // Audit
    const fileNames = sharedFiles.map(c => c.file.name).join(', ') || 'no files';
    const hiddenNames = internalFiles.map(c => c.file.name).join(', ');
    this.addActivityEntry(
      `Forwarded case to ${this.assignDialogDept} — sharing: ${fileNames}` +
      (hiddenNames ? ` — withheld: ${hiddenNames}` : '')
    );
    this.hasUnsavedChanges = true;

    this.snackBar.open(
      `Case forwarded to ${this.assignDialogDept} with ${sharedFiles.length} file(s)`,
      'Close',
      { duration: 4000, panelClass: ['snack-success'] }
    );

    this.showAssignDialog = false;
    this.assignDialogDept = '';
  }

  cancelAssign(): void {
    this.showAssignDialog = false;
    this.assignDialogDept = '';
    this.assignDialogFileChecks = [];
  }

  toggleAssignFile(check: { file: FileAttachment; selected: boolean }): void {
    check.selected = !check.selected;
  }

  assignSelectedCount(): number {
    return this.assignDialogFileChecks.filter(c => c.selected).length;
  }

  // ── Activity trail helper ────────────────────────────────────────────────────

  private addActivityEntry(action: string): void {
    const entry: ActivityEntry = {
      id: Date.now().toString(),
      user: this.currentUserName,
      action,
      timestamp: new Date().toLocaleString('en-US', {
        day: 'numeric', month: 'short', year: 'numeric',
        hour: 'numeric', minute: '2-digit', hour12: true,
      }),
      avatar: '',
      initials: this.currentUserName.split(' ').map(p => p[0]).join('').slice(0, 2).toUpperCase(),
      color: '#4f46e5',
    };
    this.activities.unshift(entry);
  }
  getPriorityClass(priority: string): string { return `priority-${priority?.toLowerCase()}`; }
  getTotalCost(): number { return 282.50; }

  // Attachment Viewer
  openAttachmentViewer(file: FileAttachment) {
    this.selectedAttachment = file;
    this.showAttachmentViewer = true;
    this.attachmentViewerTab = 0;
  }

  closeAttachmentViewer() {
    this.showAttachmentViewer = false;
    this.selectedAttachment = null;
  }

  getSafeUrl(url: string): SafeResourceUrl {
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  }

  // ── Right-panel tab lazy-loading (Linked Cases=0, History=1, Files=2) ──
  onCdTabChange(index: number): void {
    this.selectedTabIndex = index;
    if (index === 0) this.draftSvc.loadAttachments(this.caseNo);
    if (index === 1) this.loadEmailThread();
    if (index === 2) this.loadMovementHistory();
  }

  /** Stub — dedicated fetch-by-caseNo endpoint for linked case detail is coming later */
  viewLinkedCase(caseNo: string): void {
    this.snackBar.open(`Detail view for ${caseNo} will be available once the API is ready`, 'Close', { duration: 3000 });
  }

  formatDate(iso: string): string {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true,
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

  statusIcon(status: string): string {
    const map: Record<string, string> = {
      DRAFT: 'edit_note', OPEN: 'radio_button_unchecked', CONFIRMED: 'check_circle',
      ROUTED: 'call_split', PENDING: 'hourglass_empty', IN_PROGRESS: 'autorenew',
      COMPLETED: 'task_alt', CLOSED: 'lock', BREACHED: 'warning', REJECTED: 'cancel', LINKED: 'link',
    };
    return map[status] ?? 'circle';
  }

  // ── Quick productivity: Ctrl/Cmd+S saves, copy case number to clipboard ──────
  caseNoCopied = signal(false);

  @HostListener('document:keydown', ['$event'])
  onKeydownShortcut(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (this.hasUnsavedChanges && !this.saving()) this.saveChanges();
    }
  }

  copyCaseNumber(caseNo: string): void {
    navigator.clipboard?.writeText(caseNo).then(() => {
      this.caseNoCopied.set(true);
      setTimeout(() => this.caseNoCopied.set(false), 1600);
    });
  }

  priorityClass(p: string): string {
    return { HIGH: 'pri-high', NORMAL: 'pri-normal', LOW: 'pri-low' }[p] ?? 'pri-normal';
  }

  priorityLabel(p: string): string {
    return { HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' }[p] ?? p;
  }

  // ── Real API: load confirmed case detail ──────────────────────────────────
  private loadConfirmedDetail(): void {
    this.confirmedLoading.set(true);
    this.confirmedError.set(null);

    this.http.get<{ status: number; message: string; data: DraftDetailData }>(
      `${this.base}/case-management/cases/confirmed/${this.caseNo}`
    ).pipe(
      catchError(err => {
        this.confirmedError.set(err.error?.message ?? err.message ?? 'Failed to load case');
        this.confirmedLoading.set(false);
        return of(null);
      })
    ).subscribe(res => {
      if (res?.data) {
        this.confirmedDetail.set(res.data);
        this.seedFromApi(res.data);
      }
      this.confirmedLoading.set(false);
    });
  }

  /** Seeds Requester/Action/Subjects from the confirmed case's real fields — same shape/logic as draft-detail.ts */
  private seedFromApi(d: DraftDetailData): void {
    this.subjects.set(this.groupCustomerInfoIntoSubjects(d.caseData.customerInfoData ?? []));

    if (d.caseData.action) {
      const { types, other } = this.decodeActions(d.caseData.action);
      this.selectedActionTypes.set(types);
      this.otherActionDescription.set(other);
    }
    if (d.caseData.requester) {
      this.requester.update(r => ({ ...r, name: r.name || d.caseData.requester! }));
    }

    if (d.caseData.categoryId != null) {
      this.selectedCategoryId.set(d.caseData.categoryId);
      this.draftSvc.loadSubcategories(d.caseData.categoryId).subscribe(() => {
        if (d.caseData.subCategoryId != null) this.selectedSubcategoryId.set(d.caseData.subCategoryId);
      });
    }

    this.selectedTags.set(d.tags ?? []);
  }

  private encodeActions(): string {
    const values = [...this.selectedActionTypes()];
    const other = this.otherActionDescription().trim();
    return values.map(v => (v === 'OTHER' && other) ? other : v).join(',');
  }

  private decodeActions(raw: string): { types: Set<string>; other: string } {
    const known = new Set(this.actionTypeOptions.map(o => o.value));
    const tokens = raw.split(',').map(t => t.trim()).filter(t => t);
    const types = new Set<string>();
    let other = '';
    for (const t of tokens) {
      if (known.has(t)) { types.add(t); }
      else { types.add('OTHER'); other = other ? `${other}, ${t}` : t; }
    }
    return { types, other };
  }

  updateRequesterField(field: RequesterField, value: string): void {
    if (this.isClosedCase()) return;
    this.requester.update(r => ({ ...r, [field]: value }));
    this.hasUnsavedChanges = true;
  }

  addSubject(): LeaSubjectRow {
    const s: LeaSubjectRow = { id: `subj-${Date.now()}-${Math.random()}`, name: '', cnic: '', contacts: [], accounts: [] };
    if (this.isClosedCase()) return s;
    this.subjects.update(list => [s, ...list]);
    this.hasUnsavedChanges = true;
    return s;
  }

  removeSubject(id: string): void {
    if (this.isClosedCase()) return;
    this.subjects.update(list => list.filter(s => s.id !== id));
    this.hasUnsavedChanges = true;
  }

  updateSubjectField(id: string, field: 'name' | 'cnic', value: string): void {
    if (this.isClosedCase()) return;
    const formatted = field === 'cnic' ? this.formatCnic(value) : value;
    this.subjects.update(list => list.map(s => s.id === id ? { ...s, [field]: formatted } : s));
    this.hasUnsavedChanges = true;
  }

  addChip(id: string, field: 'contacts' | 'accounts', value: string): void {
    if (this.isClosedCase()) return;
    const v = field === 'contacts' ? this.formatPhone(value) : this.formatAccount(value);
    if (!v) return;
    if (field === 'contacts' && !this.isValidPhone(v)) {
      this.snackBar.open('Enter a valid mobile number: 03XX-XXXXXXX or +923XX-XXXXXXX', 'Close', { duration: 3500 });
      return;
    }
    this.subjects.update(list => list.map(s => {
      if (s.id !== id) return s;
      if (s[field].includes(v)) return s;
      return { ...s, [field]: [...s[field], v] };
    }));
    this.hasUnsavedChanges = true;
  }

  removeChip(id: string, field: 'contacts' | 'accounts', value: string): void {
    if (this.isClosedCase()) return;
    this.subjects.update(list => list.map(s =>
      s.id === id ? { ...s, [field]: s[field].filter(v => v !== value) } : s
    ));
    this.hasUnsavedChanges = true;
  }

  // ── Click-to-edit a chip's value (Contact/Account numbers) ─────────────────
  editingChip = signal<{ subjId: string; field: 'contacts' | 'accounts'; index: number } | null>(null);
  editingChipValue = '';

  isEditingChip(subjId: string, field: 'contacts' | 'accounts', index: number): boolean {
    const e = this.editingChip();
    return !!e && e.subjId === subjId && e.field === field && e.index === index;
  }

  startEditChip(subjId: string, field: 'contacts' | 'accounts', index: number, currentValue: string): void {
    if (this.isClosedCase()) return;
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
      if (arr[e.index] === newValue) return s;
      if (arr.includes(newValue)) { arr.splice(e.index, 1); }
      else { arr[e.index] = newValue; }
      return { ...s, [e.field]: arr };
    }));
    this.hasUnsavedChanges = true;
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

  /** Defensive string coercion — guards against .trim()/.length crashes on non-string Subject fields */
  private str(v: unknown): string {
    if (typeof v === 'string') return v;
    if (v === null || v === undefined) return '';
    return String(v);
  }

  private sanitizeSubject(s: Partial<LeaSubjectRow> & { id: string }): LeaSubjectRow {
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

  // ── Drag-drop onto Requester/Subjects (zone-based — distinct signature from the old field-based one) ──
  onDragOver(event: DragEvent, zone: string): void {
    event.preventDefault();
    this.draggingOver = zone;
  }

  onDragLeave(): void { this.draggingOver = null; }

  onDropOnSubject(event: DragEvent, subjectId: string | 'new'): void {
    event.preventDefault();
    this.draggingOver = null;
    if (this.isClosedCase()) return;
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

  onDropOnRequester(event: DragEvent, field: RequesterField): void {
    event.preventDefault();
    this.draggingOver = null;
    if (this.isClosedCase()) return;
    const text = event.dataTransfer?.getData('text/plain')?.trim();
    if (!text) return;

    const firstLine = text.split(/\r?\n/)[0].trim();
    if (!firstLine) return;

    this.requester.update(r => ({ ...r, [field]: firstLine }));
    this.hasUnsavedChanges = true;

    if (this.draggingTrayItemIds?.length) {
      const ids = new Set(this.draggingTrayItemIds);
      this.trayItems.update(items => items.map(i => ids.has(i.id) ? { ...i, used: true } : i));
      this.draggingTrayItemIds = null;
    }
    this.snackBar.open('Value added', 'Close', { duration: 1800 });
  }

  toggleActionType(value: string): void {
    if (this.isClosedCase()) return;
    this.selectedActionTypes.update(set => {
      const next = new Set(set);
      next.has(value) ? next.delete(value) : next.add(value);
      return next;
    });
    this.hasUnsavedChanges = true;
  }

  updateOtherActionDescription(value: string): void {
    if (this.isClosedCase()) return;
    this.otherActionDescription.set(value);
    this.hasUnsavedChanges = true;
  }

  /** Reverses buildCustomerInfoData() — groups flat rows back into Subjects, matching by CNIC (falling back to name) */
  private groupCustomerInfoIntoSubjects(rows: UpdateCustomerInfo[]): LeaSubjectRow[] {
    const byKey = new Map<string, LeaSubjectRow>();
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
      text, source,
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

  dismissSelectionFab(): void { this.selectionFab.set(null); }

  @HostListener('document:mousedown', ['$event'])
  onDocumentMouseDownTray(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (this.selectionFab() && !target.closest('.selection-fab')) this.selectionFab.set(null);
    if (this.insertMenuFor && !target.closest('.insert-tray-menu') && !target.closest('.insert-tray-trigger')) {
      this.insertMenuFor = null;
    }
  }

  toggleTray(): void { this.trayOpen.update(v => !v); }
  removeTrayItem(id: string): void { this.trayItems.update(items => items.filter(i => i.id !== id)); }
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
  selectedTrayCount(): number { return this.trayItems().filter(i => i.selected).length; }

  startEditTrayItem(item: TrayItem, event: MouseEvent): void {
    event.stopPropagation();
    this.editingTrayId = item.id;
    this.editingTrayText = item.text;
  }
  saveEditTrayItem(id: string): void {
    const trimmed = this.editingTrayText.trim();
    if (!trimmed) { this.snackBar.open('Value cannot be empty', 'Close', { duration: 2000 }); return; }
    this.trayItems.update(items => items.map(i => i.id === id ? { ...i, text: trimmed } : i));
    this.editingTrayId = null;
    this.editingTrayText = '';
  }
  cancelEditTrayItem(): void { this.editingTrayId = null; this.editingTrayText = ''; }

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
    if (!selectedItems.length) { event.preventDefault(); return; }
    const payload = selectedItems.map(i => i.text).join('\n');
    event.dataTransfer?.setData('text/plain', payload);
    event.dataTransfer!.effectAllowed = 'copy';
    this.draggingTrayItemIds = selectedItems.map(i => i.id);
  }

  openInsertMenu(targetId: string): void { this.insertMenuFor = this.insertMenuFor === targetId ? null : targetId; }
  closeInsertMenu(): void { this.insertMenuFor = null; }

  insertTrayItemOntoSubject(subjectId: string | 'new', item: TrayItem): void {
    if (this.isClosedCase()) return;
    this.classifyAndAssign([item.text], subjectId);
    this.trayItems.update(items => items.map(i => i.id === item.id ? { ...i, used: true } : i));
    this.snackBar.open('Value inserted', 'Close', { duration: 1800 });
  }

  insertCheckedTrayItemsOntoSubject(subjectId: string | 'new'): void {
    if (this.isClosedCase()) return;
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
    if (this.isClosedCase()) return;
    this.requester.update(r => ({ ...r, [field]: item.text }));
    this.hasUnsavedChanges = true;
    this.trayItems.update(items => items.map(i => i.id === item.id ? { ...i, used: true } : i));
    this.insertMenuFor = null;
    this.snackBar.open('Value inserted', 'Close', { duration: 1800 });
  }

  // ── Text highlighting (email body) — amber = uncaptured identifier, muted green = captured ──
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
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  private highlightCache = new Map<string, { fingerprint: string; html: SafeHtml }>();

  highlightedHtml(text: string): SafeHtml {
    if (!text) return this.sanitizer.bypassSecurityTrustHtml('');
    const captured = this.normalizedCapturedValues();
    const fingerprint = [...captured].sort().join('|');

    const cached = this.highlightCache.get(text);
    if (cached && cached.fingerprint === fingerprint) return cached.html;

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

  // ── Real save (updateCase) ────────────────────────────────────────────────
  private buildCustomerInfoData(): UpdateCustomerInfo[] {
    const rows: UpdateCustomerInfo[] = [];
    for (const s of this.subjects()) {
      const rowCount = Math.max(s.contacts.length, s.accounts.length, 1);
      for (let i = 0; i < rowCount; i++) {
        rows.push({ cnicNumber: s.cnic, name: s.name, contactNumber: s.contacts[i] ?? '', accountNumber: s.accounts[i] ?? '' });
      }
    }
    return rows;
  }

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
      priority: this.confirmedDetail()?.priority ?? 'NORMAL',
      tags: this.selectedTags(),
      caseData: {
        action: this.encodeActions(),
        requester: this.buildRequesterString(),
        customerInfoData: this.buildCustomerInfoData(),
        attachments, // staged files — sent as base64 bytes, uploaded in the same call as the rest of the form
        categoryId: this.selectedCategoryId() ?? undefined,
        subCategoryId: this.selectedSubcategoryId() ?? undefined,
      },
      performedBy: this.loggedInUserName,
    };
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
      UPDATED:   { icon: 'edit_note',   color: '#3b82f6', label: 'Updated' },
      FORWARD:   { icon: 'call_split',  color: '#dc2626', label: 'Routed' },
      ROUTED:    { icon: 'call_split',  color: '#dc2626', label: 'Routed' },
      CONFIRMED: { icon: 'check_circle', color: '#10b981', label: 'Confirmed' },
      ASSIGNED:  { icon: 'person_add',  color: '#f59e0b', label: 'Assigned' },
      CLOSED:    { icon: 'lock',        color: '#6b7280', label: 'Closed' },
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

  formatMovementDate(iso: string): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
  }

  // ── Route to Department (distinct from internal "Assign") ─────────────────
  openRouteDialog(): void {
    if (this.isClosedCase()) return;
    this.routeDestinationDept = '';
    this.routeRemarks = '';
    this.showRouteDialog.set(true);
    if (!this.routeDepartments().length) this.loadDepartments();
  }

  closeRouteDialog(): void { this.showRouteDialog.set(false); }

  private loadDepartments(): void {
    this.routeDepartmentsLoading.set(true);
    this.http.get<DepartmentsResponse>(`${this.base}/case-management/departments`)
      .pipe(catchError(err => {
        this.snackBar.open(err.error?.message ?? 'Failed to load departments', 'Close', { duration: 3500 });
        this.routeDepartmentsLoading.set(false);
        return of(null);
      }))
      .subscribe(res => {
        if (res) this.routeDepartments.set(res.data ?? []);
        this.routeDepartmentsLoading.set(false);
      });
  }

  submitRoute(): void {
    if (!this.routeDestinationDept) {
      this.snackBar.open('Select a destination department', 'Close', { duration: 2500 });
      return;
    }
    this.routeSubmitting.set(true);
    const payload: RoutePayload = {
      sourceDepartment: this.confirmedDetail()?.currentDepartment ?? '',
      destinationDepartment: this.routeDestinationDept,
      remarks: this.routeRemarks,
      performedBy: this.loggedInUserName,
    };

    this.http.post<{ status: number; message: string }>(
      `${this.base}/case-management/cases/route/${this.caseNo}`, payload
    ).pipe(catchError(err => {
      this.snackBar.open(err.error?.message ?? 'Failed to route case', 'Close', { duration: 4000 });
      this.routeSubmitting.set(false);
      return of(null);
    })).subscribe(res => {
      this.routeSubmitting.set(false);
      if (res) {
        this.snackBar.open(`Routed to ${this.routeDestinationDept}`, 'Close', { duration: 3000, panelClass: ['snack-success'] });
        this.closeRouteDialog();
        this.casesService.loadConfirmedCases(true).subscribe(() => this.router.navigate(['/cases']));
      }
    });
  }

  // ── Close Case (mark Resolved & Closed) ────────────────────────────────────
  openCloseDialog(): void {
    if (this.isClosedCase()) return;
    this.closeRemarks = '';
    this.showCloseDialog.set(true);
  }

  closeCloseDialog(): void { this.showCloseDialog.set(false); }

  submitClose(): void {
    this.draftSvc.closeCase(this.caseNo, this.closeRemarks).subscribe(res => {
      if (res) {
        this.snackBar.open(`${this.caseNo} marked resolved & closed`, 'Close', { duration: 3000, panelClass: ['snack-success'] });
        this.closeCloseDialog();
        this.casesService.loadConfirmedCases(true).subscribe(() => this.router.navigate(['/cases']));
      } else {
        this.snackBar.open(this.draftSvc.closeError() ?? 'Failed to close case', 'Close', { duration: 4000, panelClass: ['snack-error'] });
      }
    });
  }

  // ── Attachment preview (ported from draft-detail) ─────────────────────────
  selectAttachmentApi(att: AttachmentItem): void {
    const prev = this.previewBlobUrl();
    if (prev) {
      const url = (prev as any).changingThisBreaksApplicationSecurity ?? '';
      if (url.startsWith('blob:')) {
        URL.revokeObjectURL(url);
        this.blobUrls = this.blobUrls.filter(u => u !== url);
      }
    }
    this.selectedAttachmentApi.set(att);
    this.activeViewerTab = 'preview';
    this.previewBlobUrl.set(null);
    this.previewContentType.set(null);
    this.previewError.set(null);
    this.fetchPreviewBlob(att);
  }

  private fetchPreviewBlob(att: AttachmentItem): void {
    this.previewLoading.set(true);
    this.previewError.set(null);
    const url = this.draftSvc.contentUrl(this.caseNo, att.attachmentId);

    this.http.get(url, { responseType: 'blob', observe: 'response' }).pipe(
      catchError(err => {
        this.previewError.set(err.status === 401 ? 'Unauthorized — token may have expired. Try refreshing.' : `Failed to load preview (${err.status ?? err.message})`);
        this.previewLoading.set(false);
        return of(null);
      })
    ).subscribe(response => {
      if (!response || !response.body) return;
      const contentType = response.headers.get('Content-Type') ?? response.body.type ?? 'application/octet-stream';
      this.previewContentType.set(contentType);
      const objectUrl = URL.createObjectURL(response.body);
      this.blobUrls.push(objectUrl);
      this.previewBlobUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(objectUrl));
      this.previewLoading.set(false);
    });
  }

  closeAttachmentViewerApi(): void {
    this.selectedAttachmentApi.set(null);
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

  getApiFileName(att: AttachmentItem): string { return att.fileName ?? `Attachment #${att.attachmentId}`; }

  getApiFileIcon(att: AttachmentItem): string {
    const ct = att.contentType ?? this.previewContentType() ?? '';
    if (ct.includes('pdf')) return 'picture_as_pdf';
    if (ct.startsWith('image/')) return 'image';
    return 'description';
  }

  triggerAttachmentUpload(): void {
    if (this.isClosedCase()) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = (e) => this.onAttachmentFilesSelected(e);
    input.click();
  }

  private onAttachmentFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (!files.length) return;

    const staged: PendingAttachment[] = files.map((file, i) => ({
      id: `pending-${Date.now()}-${i}`,
      file,
      name: file.name,
      sizeBytes: file.size,
      status: 'pending',
    }));

    this.pendingAttachments.update(list => [...list, ...staged]);
    this.hasUnsavedChanges = true;

    this.snackBar.open(
      `${staged.length} file(s) staged — will upload when you click Save`,
      'Close', { duration: 3000 }
    );
    input.value = '';
  }

  removePendingAttachment(id: string): void {
    this.pendingAttachments.update(list => list.filter(p => p.id !== id));
    this.hasUnsavedChanges = true;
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

  // ── Legacy drag helpers — still used by the clipboard selection FAB ──
  onDragStart(event: DragEvent, text: string) {
    this.isDragging = true;
    event.dataTransfer?.setData('text/plain', text);
  }

  /**
   * Drag directly from the extracted-text <pre>. Uses the live window selection
   * so multi-line / tabular selections are carried intact into the drop target.
   */
  onExtractedDragStart(event: DragEvent) {
    const selection = window.getSelection()?.toString() ?? this.selectedText;
    if (!selection || !selection.trim()) {
      event.preventDefault();
      return;
    }
    this.isDragging = true;
    event.dataTransfer?.setData('text/plain', selection);
    event.dataTransfer!.effectAllowed = 'copy';
  }

  onDragEnd() {
    this.isDragging = false;
  }
  onTextSelected() {
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 0) {
      this.selectedText = selection.toString().trim();
    } else {
      this.selectedText = '';
    }
  }

  copyToClipboard() {
    if (this.selectedText) {
      this.clipboardItems.push(this.selectedText);
      navigator.clipboard.writeText(this.selectedText);
      this.snackBar.open('Copied to clipboard', 'Close', { duration: 2000 });
      this.selectedText = '';
    }
  }

  clearClipboard() {
    this.clipboardItems = [];
    this.snackBar.open('Clipboard cleared', 'Close', { duration: 2000 });
  }

  // Save changes — real API: POST /case-management/cases/update/{caseNo}
  saveChanges() {
    if (this.isClosedCase()) return;
    const hasPending = this.pendingAttachments().length > 0;
    if (hasPending) {
      this.pendingAttachments.update(list => list.map(p => ({ ...p, status: 'uploading' as const })));
    }

    this.buildUpdatePayload().then(payload => {
      this.draftSvc.updateCase(this.caseNo, payload).subscribe(res => {
        if (res) {
          this.hasUnsavedChanges = false;

          if (res.data?.caseData) {
            const { types, other } = this.decodeActions(res.data.caseData.action ?? '');
            this.selectedActionTypes.set(types);
            this.otherActionDescription.set(other);
            this.subjects.set(this.groupCustomerInfoIntoSubjects(res.data.caseData.customerInfoData ?? []));
          }

          if (hasPending) {
            this.pendingAttachments.set([]);
            this.draftSvc.loadAttachments(this.caseNo, true); // refresh with the real, now-persisted attachments
          }

          const newActivity: ActivityEntry = {
            id: Date.now().toString(),
            user: this.currentUserName,
            action: 'Saved changes to case',
            timestamp: new Date().toLocaleString('en-US', {
              day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true
            }),
            avatar: '', initials: 'CU', color: '#3B82F6'
          };
          this.activities.unshift(newActivity);

          this.snackBar.open(
            hasPending ? 'Changes and attachments saved' : 'Changes saved',
            'Close', { duration: 2500, panelClass: ['snack-success'] }
          );

          this.movementLoaded.set(false); // force History to refetch — a save just added a new movement entry
          if (this.selectedTabIndex === 2) this.loadMovementHistory(true);
        } else {
          if (hasPending) {
            // Keep staged files so nothing is lost — mark them errored, retryable
            this.pendingAttachments.update(list => list.map(p => ({ ...p, status: 'error' as const, errorMessage: this.draftSvc.saveError() ?? undefined })));
          }
          this.snackBar.open(this.draftSvc.saveError() ?? 'Save failed', 'Close', { duration: 4500, panelClass: ['snack-error'] });
        }
      });
    });
  }

  // Assign to team member
  assignToTeamMember() {
    this.openAssignDialog();
  }

  /**
 * Open TODO creation form
 */
  openTodoForm(): void {
    if (this.isClosedCase()) return;
    this.showTodoForm = true;
    // Pre-fill with case info
    this.todoForm.patchValue({
      title: `Follow-up: ${this.caseTitle}`,
      description: `Related to case ${this.caseNo} - ${this.caseTitle}`
    });
  }

  /**
   * Close TODO form
   */
  closeTodoForm(): void {
    this.showTodoForm = false;
    this.todoForm.reset({
      priority: 'Medium',
      status: 'Open'
    });
  }

  /**
   * Create TODO from case
   */
  createTodo(): void {
    if (this.todoForm.valid) {
      const todoData = {
        id: Date.now().toString(),
        ...this.todoForm.value,
        caseId: this.caseNo,
        caseName: this.caseTitle,
        createdDate: new Date(),
        assignedTo: 'Current User'
      };

      console.log('Creating TODO:', todoData);

      // Add activity entry
      const newActivity: ActivityEntry = {
        id: Date.now().toString(),
        user: 'Current User',
        action: `Created TODO: ${todoData.title}`,
        timestamp: new Date().toLocaleString('en-US', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        }),
        avatar: '',
        initials: 'CU',
        color: '#dc2626'
      };
      this.activities.unshift(newActivity);

      // Show success message
      this.snackBar.open('TODO created successfully!', 'Close', {
        duration: 3000,
        panelClass: ['success-snackbar']
      });

      this.closeTodoForm();

      // TODO: Integrate with your TODO service
      // Example: this.todoService.createTodo(todoData).subscribe(...)
    }
  }


}
