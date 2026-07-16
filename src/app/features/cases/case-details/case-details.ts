import { Component, Inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef, MatDialog } from '@angular/material/dialog';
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
import { CasesComponent } from '../cases.component';
import { WorkOrder } from '../cases.models';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatSelectModule } from '@angular/material/select';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';

import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { IdentifierTable, IdentifierRow } from './identifier-table/identifier-table';
import { IdentifierParserService } from './identifier-parser.service';
import { AuthService } from '../../../core/services/auth.service';


interface ChecklistItem {
  id: string;
  name: string;
  completed: boolean;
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

interface EmailData {
  from: string;
  to: string;
  cc?: string;
  subject: string;
  message: string;
  recipients: string;
  direction: 'sent' | 'received';
  urgent?: boolean;
}
 
interface EmailAttachment {
  id: string;
  name: string;
  size: string;
  file?: File;
}
 
interface EmailTemplate {
  subject: string;
  message: string;
}
 
// 4. UPDATE YOUR ActivityEntry INTERFACE to include email properties
interface ActivityEntry {
  id: string;
  user: string;
  action: string;
  timestamp: string;
  avatar: string;
  initials: string;
  color: string;
  type?: 'email' | 'action';  // ADD THIS
  emailData?: EmailData;       // ADD THIS
  expanded?: boolean;          // ADD THIS
}


@Component({
  selector: 'app-case-details',
  standalone: true,
  imports: [
    CommonModule,
    MatDialogModule,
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
    IdentifierTable,
  ],
  templateUrl: './case-details.html',
  styleUrl: './case-details.scss',
})
export class CaseDetails implements OnInit {
  selectedTabIndex = 0;
  showTodoForm = false;
  todoForm!: FormGroup;

  //Email composer state
  showEmailComposer = false;
  emailForm!: FormGroup;
  showCcBcc = false;
  emailAttachments: EmailAttachment[] = [];

  
  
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

  // Checklist
  checklists: ChecklistItem[] = [];
  showChecklistPanel = false;
  selectedChecklistTemplate = '';

  // Attachment Viewer
  showAttachmentViewer = false;
  selectedAttachment: FileAttachment | null = null;
  attachmentViewerTab = 0;

  // Editable Fields with change tracking
  editableFields: EditableField[] = [
    { id: 'location', label: 'Location', value: 'Suite B', originalValue: 'Suite B', isEditing: false, canDrop: true, hasChanges: false },
    { id: 'asset', label: 'Asset', value: 'TRANE HVAC Suite B', originalValue: 'TRANE HVAC Suite B', isEditing: false, canDrop: true, hasChanges: false },
    { id: 'category', label: 'Category', value: 'Inspection', originalValue: 'Inspection', isEditing: false, canDrop: true, hasChanges: false },
    { id: 'duration', label: 'Duration', value: '30 minutes', originalValue: '30 minutes', isEditing: false, canDrop: true, hasChanges: false },
    { id: 'contact', label: 'Contact', value: '', originalValue: '', isEditing: false, canDrop: true, hasChanges: false },
    { id: 'phone', label: 'Phone', value: '', originalValue: '', isEditing: false, canDrop: true, hasChanges: false }
  ];

  // Display order for the fields (Category, Duration, Location, Asset, Contact, Phone)
  // indexes into editableFields[]
  fieldOrder: number[] = [2, 3, 0, 1, 4, 5];

  // Material icon per field id
  fieldIcons: { [id: string]: string } = {
    location: 'location_on',
    asset: 'build',
    category: 'category',
    duration: 'schedule',
    contact: 'person',
    phone: 'phone',
  };

  // ── Multi-value identifier tables (CNIC / Mobile / Account) ──
  // Pre-filled from OCR where confidence was high; empty rows where not.
  cnicRows: IdentifierRow[] = [
    { id: 'cnic-seed-1', value: '42101-1234567-1', valid: true, ocrMatch: 98, source: 'ocr' },
  ];
  mobileRows: IdentifierRow[] = [
    { id: 'mob-seed-1', value: '03001234567', valid: true, ocrMatch: 91, source: 'ocr' },
  ];
  accountRows: IdentifierRow[] = [];

  onCnicRowsChange(rows: IdentifierRow[]): void {
    this.cnicRows = rows;
    this.hasUnsavedChanges = true;
  }
  onMobileRowsChange(rows: IdentifierRow[]): void {
    this.mobileRows = rows;
    this.hasUnsavedChanges = true;
  }
  onAccountRowsChange(rows: IdentifierRow[]): void {
    this.accountRows = rows;
    this.hasUnsavedChanges = true;
  }

  // Clipboard
  clipboardItems: string[] = [];
  selectedText: string = '';
  isDragging: boolean = false;

  // Change tracking
  hasUnsavedChanges: boolean = false;

  // ── Role / permissions ────────────────────────────────────────────────────
  // Injected in constructor; true when current user is CMU Admin (role='admin')
  isCmuAdmin = false;
  currentUserName = 'Talal Hasan';
  currentUserRole = 'admin';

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

  // Team Members
  teamMembers: TeamMember[] = [
    { id: '1', name: 'John Smith', email: 'john.smith@company.com', initials: 'JS', color: '#3B82F6' },
    { id: '2', name: 'Sarah Johnson', email: 'sarah.j@company.com', initials: 'SJ', color: '#10B981' },
    { id: '3', name: 'Mike Wilson', email: 'mike.w@company.com', initials: 'MW', color: '#F59E0B' },
    { id: '4', name: 'Emily Davis', email: 'emily.d@company.com', initials: 'ED', color: '#EF4444' },
    { id: '5', name: 'Robert Brown', email: 'robert.b@company.com', initials: 'RB', color: '#8B5CF6' }
  ];

  assignedMember: TeamMember | null = null;

  // Email Templates
  private emailTemplates: { [key: string]: EmailTemplate } = {
    request_info: {
      subject: `Information Required - Case Number`,
      message: `Hello,
  
  I need additional information regarding Case Number - title.
  
  Could you please provide the following:
  - 
  - 
  - 
  
  This will help us move forward with the case resolution.
  
  Thank you,
  [Your Name]`
    },
    update: {
      subject: `Status Update - Title/number`,
      message: `Hello,
  
  This is an update on Case Number - Title.
  
  Current Status: [Status]
  Progress: [Details]
  Next Steps: [Next Steps]
  
  Please let me know if you have any questions.
  
  Best regards,
  [Your Name]`
    },
    approval: {
      subject: `Approval Required - Case number`,
      message: `Hello,
  
  I need your approval for Case 123 - case title.
  
  Details:
  [Provide details here]
  
  Please review and approve at your earliest convenience.
  
  Thank you,
  [Your Name]`
    },
    follow_up: {
      subject: `Follow Up - Case umber`,
      message: `Hello,
  
  Following up on Case 123 - title goes here.
  
  I wanted to check in on the status and see if there's anything you need from our side.
  
  Looking forward to your response.
  
  Best regards,
  [Your Name]`
    }
  };

  constructor(
    public dialogRef: MatDialogRef<CasesComponent>,
    @Inject(MAT_DIALOG_DATA) public data: WorkOrder,
    private dialog: MatDialog,
    private snackBar: MatSnackBar,
    private sanitizer: DomSanitizer,
    private fb: FormBuilder,
    private authService: AuthService,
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
  
    // Initialize EMAIL form (NEW)
    this.emailForm = this.fb.group({
      recipientType: ['team', Validators.required],
      teamRecipient: [[]],
      customerEmail: ['customer@example.com'],
      customEmail: ['', [Validators.email]],
      cc: [''],
      subject: ['', Validators.required],
      message: ['', Validators.required],
      urgent: [false]
    });
  
    // Listen to recipient type changes
    this.emailForm.get('recipientType')?.valueChanges.subscribe((type) => {
      this.updateEmailValidators(type);
    });
  }

  /**
 * Update email form validators based on recipient type
 */
  private updateEmailValidators(type: string): void {
    const teamRecipient = this.emailForm.get('teamRecipient');
    const customerEmail = this.emailForm.get('customerEmail');
    const customEmail = this.emailForm.get('customEmail');
  
    // Clear all validators
    teamRecipient?.clearValidators();
    customerEmail?.clearValidators();
    customEmail?.clearValidators();
  
    // Set required validator based on type
    if (type === 'team') {
      teamRecipient?.setValidators([Validators.required]);
    } else if (type === 'customer') {
      customerEmail?.setValidators([Validators.required, Validators.email]);
    } else if (type === 'custom') {
      customEmail?.setValidators([Validators.required, Validators.email]);
    }
  
    // Update validity
    teamRecipient?.updateValueAndValidity();
    customerEmail?.updateValueAndValidity();
    customEmail?.updateValueAndValidity();
  }

  
  
  /**
   * Open email composer
   */
  openEmailComposer(): void {
    this.showEmailComposer = true;
    
    // Pre-fill customer email if available
    const customerEmail = this.editableFields.find(f => f.id === 'phone')?.value;
    if (customerEmail) {
      this.emailForm.patchValue({
        customerEmail: customerEmail
      });
    }
  
    // Pre-fill subject with case reference
    this.emailForm.patchValue({
      subject: `Regarding Case ${this.data.wo} - ${this.data.title}`
    });
  }
  
  /**
   * Close email composer
   */
  closeEmailComposer(): void {
    this.showEmailComposer = false;
    this.emailForm.reset({
      recipientType: 'team',
      urgent: false
    });
    this.showCcBcc = false;
    this.emailAttachments = [];
  }
  
  /**
   * Use email template
   */
  useEmailTemplate(templateKey: string): void {
    const template = this.emailTemplates[templateKey];
    if (template) {
      this.emailForm.patchValue({
        subject: template.subject,
        message: template.message
      });
      this.snackBar.open('Template applied', 'Close', { duration: 2000 });
    }
  }
  
  /**
   * Attach case files to email
   */
  attachCaseFiles(): void {
    // In a real implementation, this would open a file picker dialog
    // showing files from the case. For now, we'll just show a message.
    this.snackBar.open('Select files from the Files tab', 'Close', { duration: 3000 });
  }
  
  /**
   * Remove email attachment
   */
  removeEmailAttachment(attachment: EmailAttachment): void {
    const index = this.emailAttachments.indexOf(attachment);
    if (index >= 0) {
      this.emailAttachments.splice(index, 1);
    }
  }
  
  /**
   * Send email
   */
  sendEmail(): void {
    if (this.emailForm.valid) {
      const formValue = this.emailForm.value;
      let recipients = '';
      let recipientEmails = '';
  
      // Determine recipients based on type
      if (formValue.recipientType === 'team') {
        const selectedMembers = formValue.teamRecipient as TeamMember[];
        recipients = selectedMembers.map(m => m.name).join(', ');
        recipientEmails = selectedMembers.map(m => m.email).join(', ');
      } else if (formValue.recipientType === 'customer') {
        recipients = 'Customer';
        recipientEmails = formValue.customerEmail;
      } else if (formValue.recipientType === 'custom') {
        recipients = formValue.customEmail;
        recipientEmails = formValue.customEmail;
      }
  
      // Create email data
      const emailData: EmailData = {
        from: 'current.user@company.com', // Replace with actual user email
        to: recipientEmails,
        cc: formValue.cc || undefined,
        subject: formValue.subject,
        message: formValue.message,
        recipients: recipients,
        direction: 'sent',
        urgent: formValue.urgent
      };
  
      // Add to activity log
      const newActivity: ActivityEntry = {
        id: Date.now().toString(),
        user: 'Current User',
        action: `sent email: "${formValue.subject}"`,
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
        color: '#dc2626',
        type: 'email',
        emailData: emailData,
        expanded: false
      };
  
      this.activities.unshift(newActivity);
  
      // Show success message
      this.snackBar.open(`Email sent to ${recipients}`, 'Close', { 
        duration: 3000,
        panelClass: ['success-snackbar']
      });
  
      // Close composer
      this.closeEmailComposer();
  
      // Mark as having unsaved changes
      this.hasUnsavedChanges = true;
  
      // In a real implementation, you would call an API service here
      console.log('Sending email:', {
        ...emailData,
        attachments: this.emailAttachments
      });
    }
  }
  
  /**
   * Toggle email thread expansion in activity
   */
  toggleEmailThread(activity: ActivityEntry): void {
    activity.expanded = !activity.expanded;
  }
  
  /**
   * Reply to email from activity
   */
  replyToEmail(activity: ActivityEntry): void {
    if (activity.emailData) {
      // Open composer with reply pre-filled
      this.openEmailComposer();
      
      // Set recipient type to custom and pre-fill
      this.emailForm.patchValue({
        recipientType: 'custom',
        customEmail: activity.emailData.from,
        subject: `Re: ${activity.emailData.subject}`,
        message: `\n\n--- Original Message ---\nFrom: ${activity.emailData.from}\nDate: ${activity.timestamp}\nSubject: ${activity.emailData.subject}\n\n${activity.emailData.message}`
      });
  
      this.snackBar.open('Reply started', 'Close', { duration: 2000 });
    }
  }
  
  /**
   * Forward email from activity
   */
  forwardEmail(activity: ActivityEntry): void {
    if (activity.emailData) {
      // Open composer with forward pre-filled
      this.openEmailComposer();
      
      this.emailForm.patchValue({
        subject: `Fwd: ${activity.emailData.subject}`,
        message: `\n\n--- Forwarded Message ---\nFrom: ${activity.emailData.from}\nTo: ${activity.emailData.to}\nDate: ${activity.timestamp}\nSubject: ${activity.emailData.subject}\n\n${activity.emailData.message}`
      });
  
      this.snackBar.open('Forward started', 'Close', { duration: 2000 });
    }
  }
  
  // 8. ADD SAMPLE EMAIL ACTIVITIES TO YOUR activities ARRAY (in ngOnInit or wherever you initialize activities)
  
  // Example of adding a received email to activities
  ngOnInit() {
    // Existing initialization...
  
    // Add sample email correspondence (optional - for demo)
    const sampleReceivedEmail: ActivityEntry = {
      id: 'email-1',
      user: 'John Manager',
      action: 'received email: "Urgent HVAC Maintenance Required"',
      timestamp: '5 Feb, 2025 at 09:15 AM',
      avatar: '',
      initials: 'JM',
      color: '#3b82f6',
      type: 'email',
      emailData: {
        from: 'john.manager@company.com',
        to: 'you@company.com',
        subject: 'Urgent HVAC Maintenance Required - Suite B',
        message: `Hi,
  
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
  
  Thanks,
  John Manager
  Facilities Department`,
        recipients: 'John Manager',
        direction: 'received'
      },
      expanded: false
    };
  
    // Add to beginning of activities array
    this.activities.unshift(sampleReceivedEmail);
  }

  // ngOnInit() {}
  // ngOnInit() {
  //   // Pre-fill TODO form with case details
  //   if (this.data) {
  //     this.todoForm.patchValue({
  //       title: `Follow-up: ${this.data.title}`,
  //       description: `Related to case: ${this.data.wo} - ${this.data.title}`
  //     });
  //   }
  // }

  close() { 
    if (this.hasUnsavedChanges) {
      const confirmClose = confirm('You have unsaved changes. Are you sure you want to close?');
      if (confirmClose) {
        this.dialogRef.close();
      }
    } else {
      this.dialogRef.close();
    }
  }

  startTimer() { this.snackBar.open('Timer started', 'Close', { duration: 2000 }); }

  // Checklist Methods
  openNewChecklist() { this.showChecklistPanel = true; }
  closeChecklistPanel() { 
    this.showChecklistPanel = false;
    this.selectedChecklistTemplate = '';
  }
  selectChecklistTemplate(template: string) { this.selectedChecklistTemplate = template; }
  createChecklist() {
    if (this.selectedChecklistTemplate) {
      const newItems: ChecklistItem[] = [
        { id: '1', name: 'Inspect air filters', completed: false },
        { id: '2', name: 'Check refrigerant levels', completed: false },
        { id: '3', name: 'Test condenser fan', completed: false }
      ];
      this.checklists.push(...newItems);
      this.closeChecklistPanel();
      this.snackBar.open('Checklist created', 'Close', { duration: 2000 });
    }
  }

  onChecklistChange() {
    this.hasUnsavedChanges = true;
  }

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

  // Field editing and drag-drop
  onFieldClick(field: EditableField) {
    field.isEditing = true;
    setTimeout(() => {
      const input = document.querySelector(`input[ng-reflect-model="${field.value}"]`) as HTMLInputElement;
      if (input) input.focus();
    }, 100);
  }

  onFieldBlur(field: EditableField) {
    field.isEditing = false;
  }

  onFieldChange(field: EditableField) {
    field.hasChanges = field.value !== field.originalValue;
    this.hasUnsavedChanges = this.editableFields.some(f => f.hasChanges);
  }

  onDragOver(event: DragEvent, field: EditableField) {
    event.preventDefault();
    field.isEditing = true;
  }

  onDrop(event: DragEvent, field: EditableField) {
    event.preventDefault();
    const draggedData = event.dataTransfer?.getData('text/plain');
    if (draggedData) {
      field.value = draggedData;
      field.hasChanges = field.value !== field.originalValue;
      this.hasUnsavedChanges = this.editableFields.some(f => f.hasChanges);
    }
    field.isEditing = false;
  }

  // Text selection and clipboard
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

  addToChecklist() {
    if (this.selectedText) {
      const newItem: ChecklistItem = {
        id: Date.now().toString(),
        name: this.selectedText,
        completed: false
      };
      this.checklists.push(newItem);
      this.snackBar.open('Added to checklist', 'Close', { duration: 2000 });
      this.selectedText = '';
      this.hasUnsavedChanges = true;
    }
  }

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

  // Change tracking
  checkForChanges() {
    this.hasUnsavedChanges = this.editableFields.some(field => field.hasChanges);
  }

  // Save changes
  saveChanges() {
    // Update original values
    this.editableFields.forEach(field => {
      field.originalValue = field.value;
      field.hasChanges = false;
    });

    // Add activity entry
    const newActivity: ActivityEntry = {
      id: Date.now().toString(),
      user: 'Current User',
      action: 'Saved changes to case',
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
      color: '#3B82F6'
    };
    this.activities.unshift(newActivity);

    this.hasUnsavedChanges = false;
    this.snackBar.open('Changes saved successfully!', 'Close', { duration: 3000 });

    // Here you would typically make an API call to save the data
    console.log('Saving changes:', {
      fields: this.editableFields,
      checklists: this.checklists,
      assignedMember: this.assignedMember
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
    this.showTodoForm = true;
    // Pre-fill with case info
    this.todoForm.patchValue({
      title: `Follow-up: ${this.data.title}`,
      description: `Related to case ${this.data.wo} - ${this.data.title}`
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
        caseId: this.data.wo,
        caseName: this.data.title,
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