import { Component, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { MatChipsModule } from '@angular/material/chips';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DraftDetailService, AttachmentItem, SendMailAttachment } from '../../../features/draft-queue/draft-detail/draft-detail.service';

export type ComposerMode = 'new' | 'reply' | 'replyAll' | 'forward';

export interface ComposerSeed {
  mode: ComposerMode;
  to: string[];
  subject: string;
  /** Plain-text quoted trail (already stripped of HTML) — shown read-only under the compose box. Empty for 'new'. */
  quotedText: string;
  quotedHeader: string; // e.g. "From: X <x@y.com>\nSent: ...\nTo: ...\nSubject: ..."
}

interface StagedAttachment {
  id: string;
  name: string;
  contentType: string;
  base64: string | null;
  loading: boolean;
  error: string | null;
}

const EMAIL_TEMPLATES: { key: string; label: string; icon: string; body: string }[] = [
  {
    key: 'request_info', label: 'Request Information', icon: 'info',
    body: 'Could you please provide the following:\n-\n-\n-\n\nThis will help us move forward with the case resolution.'
  },
  {
    key: 'update', label: 'Status Update', icon: 'update',
    body: 'This is an update on this case.\n\nCurrent Status: \nProgress: \nNext Steps: '
  },
  {
    key: 'approval', label: 'Request Approval', icon: 'check_circle',
    body: 'I need your approval on this case.\n\nDetails:\n\n\nPlease review and approve at your earliest convenience.'
  },
  {
    key: 'follow_up', label: 'Follow Up', icon: 'schedule',
    body: 'Following up on this case.\n\nI wanted to check in on the status and see if there\'s anything needed from your side.'
  },
];

@Component({
  selector: 'app-email-composer',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatButtonModule, MatTooltipModule, MatMenuModule, MatChipsModule],
  templateUrl: './email-composer.html',
  styleUrl: './email-composer.scss',
})
export class EmailComposerComponent {
  private svc = inject(DraftDetailService);
  private snackBar = inject(MatSnackBar);

  // ── Context provided by the host page ─────────────────────────────────────
  caseNo = input.required<string>();
  caseTitle = input<string>('');
  userId = input.required<string>();
  /** id of the latest message in the thread — the anchor the backend always sends against */
  messageId = input<string | null>(null);
  /** real case attachments (Evidence tab) available to attach */
  caseAttachments = input<AttachmentItem[]>([]);

  sent = output<void>();

  templates = EMAIL_TEMPLATES;

  // ── Panel state ──────────────────────────────────────────────────────────
  visible = signal(false);
  mode = signal<ComposerMode>('new');
  toChips = signal<string[]>([]);
  toInput = '';
  toError = signal<string | null>(null);
  subject = '';
  bodyText = '';
  quotedText = signal('');
  quotedHeader = signal('');
  showQuoted = signal(false);

  attachPickerOpen = signal(false);
  staged = signal<StagedAttachment[]>([]);

  sending = signal(false);
  sendError = signal<string | null>(null);

  private readonly emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  modeLabel(): string {
    switch (this.mode()) {
      case 'reply': return 'Reply';
      case 'replyAll': return 'Reply All';
      case 'forward': return 'Forward';
      default: return 'New Message';
    }
  }

  open(seed: ComposerSeed): void {
    this.mode.set(seed.mode);
    this.toChips.set([...seed.to]);
    this.toInput = '';
    this.toError.set(null);
    this.subject = seed.subject;
    this.bodyText = '';
    this.quotedText.set(seed.quotedText);
    this.quotedHeader.set(seed.quotedHeader);
    this.showQuoted.set(!!seed.quotedText);
    this.staged.set([]);
    this.attachPickerOpen.set(false);
    this.sendError.set(null);
    this.visible.set(true);
  }

  close(): void {
    this.visible.set(false);
  }

  // ── Recipients ───────────────────────────────────────────────────────────
  addToChip(): void {
    const raw = this.toInput.trim().replace(/,$/, '');
    if (!raw) return;
    if (!this.emailRe.test(raw)) {
      this.toError.set(`"${raw}" isn't a valid email address`);
      return;
    }
    if (!this.toChips().includes(raw)) {
      this.toChips.update(list => [...list, raw]);
    }
    this.toInput = '';
    this.toError.set(null);
  }

  onToKeydown(ev: KeyboardEvent): void {
    if (ev.key === 'Enter' || ev.key === ',') {
      ev.preventDefault();
      this.addToChip();
    } else if (ev.key === 'Backspace' && !this.toInput && this.toChips().length) {
      this.toChips.update(list => list.slice(0, -1));
    }
  }

  removeToChip(addr: string): void {
    this.toChips.update(list => list.filter(a => a !== addr));
  }

  // ── Templates ────────────────────────────────────────────────────────────
  useTemplate(key: string): void {
    const t = this.templates.find(x => x.key === key);
    if (!t) return;
    this.bodyText = this.bodyText ? `${this.bodyText}\n\n${t.body}` : t.body;
  }

  // ── Attachments (from case Evidence tab) ────────────────────────────────
  toggleAttachPicker(): void {
    this.attachPickerOpen.update(v => !v);
  }

  isStaged(attachmentId: number): boolean {
    return this.staged().some(s => s.id === String(attachmentId));
  }

  toggleCaseAttachment(item: AttachmentItem): void {
    const id = String(item.attachmentId);
    if (this.isStaged(item.attachmentId)) {
      this.staged.update(list => list.filter(s => s.id !== id));
      return;
    }
    const entry: StagedAttachment = {
      id, name: item.fileName || `attachment-${item.attachmentId}`,
      contentType: item.contentType || 'application/octet-stream',
      base64: null, loading: true, error: null,
    };
    this.staged.update(list => [...list, entry]);

    this.svc.attachmentToGraphAttachment(this.caseNo(), item).subscribe({
      next: ({ blob, contentType, name }) => {
        this.blobToBase64(blob).then(base64 => {
          this.staged.update(list => list.map(s => s.id === id ? { ...s, base64, contentType, name, loading: false } : s));
        }).catch(() => {
          this.staged.update(list => list.map(s => s.id === id ? { ...s, loading: false, error: 'Failed to read file' } : s));
        });
      },
      error: () => {
        this.staged.update(list => list.map(s => s.id === id ? { ...s, loading: false, error: 'Failed to fetch attachment' } : s));
      }
    });
  }

  removeStaged(id: string): void {
    this.staged.update(list => list.filter(s => s.id !== id));
  }

  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result as string;
        resolve(result.split(',')[1] ?? '');
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  // ── Send ─────────────────────────────────────────────────────────────────
  get canSend(): boolean {
    return this.toChips().length > 0
      && this.subject.trim().length > 0
      && (this.bodyText.trim().length > 0 || !!this.quotedText())
      && !this.staged().some(s => s.loading)
      && !this.sending();
  }

  send(): void {
    if (!this.canSend) return;
    const msgId = this.messageId();
    if (!msgId) {
      this.sendError.set('No message to anchor this email to yet — the thread hasn\'t loaded.');
      return;
    }

    const attachments: SendMailAttachment[] = this.staged()
      .filter(s => s.base64)
      .map(s => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: s.name,
        contentType: s.contentType,
        contentBytes: s.base64 as string,
      }));

    const parts = [this.bodyText.trim()];
    if (this.quotedText()) {
      parts.push('\n\n──────────');
      if (this.quotedHeader()) parts.push(this.quotedHeader());
      parts.push(this.quotedText());
    }
    const content = parts.filter(Boolean).join('\n');

    this.sending.set(true);
    this.sendError.set(null);

    this.svc.sendMail({
      caseNo: this.caseNo(),
      messageId: msgId,
      userId: this.userId(),
      message: {
        subject: this.subject.trim(),
        body: { contentType: 'Text', content },
        toRecipients: this.toChips().map(address => ({ emailAddress: { address } })),
        attachments,
      }
    }).subscribe(res => {
      this.sending.set(false);
      if (res) {
        this.snackBar.open('Email sent', 'Close', { duration: 2500, panelClass: ['success-snackbar'] });
        this.sent.emit();
        this.close();
      } else {
        this.sendError.set(this.svc.sendMailError() ?? 'Failed to send email');
      }
    });
  }
}
