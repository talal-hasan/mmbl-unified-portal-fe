import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import {
  CmsCaseDraft,
  CmsLovOption,
  CmsLovResponse,
  CmsSlaPolicy,
  CmsSubmissionResponse,
} from './cms-case.models';
import { CmsMockService } from './cms-mock.service';

@Component({
  selector: 'app-cms-case',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSnackBarModule,
  ],
  templateUrl: './cms-case.component.html',
  styleUrl: './cms-case.component.scss',
})
export class CmsCaseComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly cms = inject(CmsMockService);
  private readonly snackBar = inject(MatSnackBar);

  readonly lovs = signal<CmsLovResponse | null>(null);
  readonly loading = signal(true);
  readonly submitting = signal(false);
  readonly draft = signal<CmsCaseDraft | null>(null);
  readonly submitted = signal<CmsSubmissionResponse | null>(null);
  readonly step = signal<1 | 2 | 3>(1);

  readonly form = this.fb.nonNullable.group({
    subject: ['', [Validators.required, Validators.maxLength(150)]],
    description: ['', [Validators.required, Validators.maxLength(2000)]],
    customerName: ['', Validators.required],
    cnic: [''],
    mobileNumber: [''],
    activityNature: ['', Validators.required],
    platform: ['', Validators.required],
    complaintType: ['', Validators.required],
    complaintSubType: ['', Validators.required],
    channel: ['', Validators.required],
    location: ['', Validators.required],
    city: ['', Validators.required],
    gender: [''],
    geographicConcentration: [''],
    supportTeam: [''],
    department: [''],
  });

  ngOnInit(): void {
    this.cms.getLovs().subscribe({
      next: (lovs) => {
        this.lovs.set(lovs);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.snackBar.open('Unable to load CMS form values.', 'Close', {
          duration: 3500,
          panelClass: ['snack-error'],
        });
      },
    });
  }

  get subTypes(): CmsLovOption[] {
    return this.lovs()?.complaintSubTypesByType[this.form.controls.complaintType.value] ?? [];
  }

  get locations(): CmsLovOption[] {
    return this.lovs()?.locationsBySource[this.form.controls.channel.value] ?? [];
  }

  get supportTeams(): CmsLovOption[] {
    const type = this.form.controls.complaintType.value;
    const subType = this.form.controls.complaintSubType.value;
    return this.lovs()?.supportTeamsByClassification[`${type}::${subType}`] ?? [];
  }

  get sla(): CmsSlaPolicy | null {
    const type = this.form.controls.complaintType.value;
    const subType = this.form.controls.complaintSubType.value;
    return this.lovs()?.slaByClassification[`${type}::${subType}`] ?? null;
  }

  onComplaintTypeChanged(): void {
    this.form.patchValue({ complaintSubType: '', supportTeam: '' });
  }

  onComplaintSubTypeChanged(): void {
    const teams = this.supportTeams;
    this.form.patchValue({ supportTeam: teams.length === 1 ? teams[0].value : '' });
  }

  onSourceChanged(): void {
    this.form.patchValue({ location: '' });
  }

  continueToReview(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.snackBar.open('Complete the required case fields before review.', 'Close', {
        duration: 3000,
      });
      return;
    }
    this.step.set(2);
  }

  saveDraft(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.snackBar.open('Complete the required case fields before saving.', 'Close', {
        duration: 3000,
      });
      return;
    }
    this.submitting.set(true);
    this.cms.saveDraft(this.toDraftPayload()).subscribe({
      next: (draft) => {
        this.draft.set(draft);
        this.submitting.set(false);
        this.snackBar.open(`${draft.portalDraftId} saved as a portal draft.`, 'Close', {
          duration: 3000,
          panelClass: ['snack-success'],
        });
      },
      error: () => this.handleError('The CMS draft could not be saved.'),
    });
  }

  submitToCms(): void {
    const existingDraft = this.draft();
    if (!existingDraft) {
      this.saveAndSubmit();
      return;
    }
    this.sendDraft(existingDraft);
  }

  startOver(): void {
    this.form.reset();
    this.draft.set(null);
    this.submitted.set(null);
    this.step.set(1);
  }

  private saveAndSubmit(): void {
    this.submitting.set(true);
    this.cms.saveDraft(this.toDraftPayload()).subscribe({
      next: (draft) => {
        this.draft.set(draft);
        this.sendDraft(draft);
      },
      error: () => this.handleError('The CMS draft could not be saved.'),
    });
  }

  private sendDraft(draft: CmsCaseDraft): void {
    this.submitting.set(true);
    this.cms.submitCase(draft).subscribe({
      next: (response) => {
        this.submitted.set(response);
        this.submitting.set(false);
        this.step.set(3);
        this.snackBar.open(`Case ${response.externalCaseId} created successfully.`, 'Close', {
          duration: 4000,
          panelClass: ['snack-success'],
        });
      },
      error: () => this.handleError('CMS submission failed. The portal draft is retained.'),
    });
  }

  private handleError(message: string): void {
    this.submitting.set(false);
    this.snackBar.open(message, 'Close', { duration: 4000, panelClass: ['snack-error'] });
  }

  private toDraftPayload(): Omit<CmsCaseDraft, 'portalDraftId' | 'source' | 'createdAt'> {
    return this.form.getRawValue() as Omit<CmsCaseDraft, 'portalDraftId' | 'source' | 'createdAt'>;
  }
}
