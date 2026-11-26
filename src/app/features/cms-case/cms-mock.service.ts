import { Injectable, signal } from '@angular/core';
import { delay, Observable, of } from 'rxjs';
import {
  CmsCaseDraft,
  CmsLovOption,
  CmsLovResponse,
  CmsSlaPolicy,
  CmsSubmissionResponse,
} from './cms-case.models';

const option = (value: string, label = value): CmsLovOption => ({ value, label });

/**
 * POC-only CMS gateway. Its methods deliberately mirror the future CMS API
 * boundary, so this service can be replaced without changing the form.
 */
@Injectable({ providedIn: 'root' })
export class CmsMockService {
  private readonly drafts = signal<CmsCaseDraft[]>([]);

  private readonly lovResponse: CmsLovResponse = {
    activityNatures: [option('Complaints'), option('Inquiry'), option('Request')],
    // Jazz Cash is present in the source CMS workbook, but deliberately excluded
    // from this CMS flow. It will be handled by the ServiceNow intake flow.
    platforms: ['MCB Bank', 'Islamic Banking'],
    sources: [option('Branch'), option('Call Center'), option('Facebook'), option('WhatsApp')],
    locationsBySource: {
      Branch: [
        option('Faisalabad'),
        option('Islamabad'),
        option('Karachi'),
        option('Lahore'),
        option('Multan'),
        option('Peshawar'),
      ],
      'Call Center': [option('Head Office'), option('Call Center')],
      Facebook: [option('Head Office')],
      WhatsApp: [option('Head Office'), option('Call Center')],
    },
    cities: [
      option('Faisalabad'),
      option('Islamabad'),
      option('Karachi'),
      option('Lahore'),
      option('Multan'),
      option('Peshawar'),
    ],
    genders: [option('Female'), option('Male')],
    geographicConcentrations: [option('Rural'), option('Urban')],
    complaintTypes: [
      option('Account Maintenance'),
      option('Agricultural Loans'),
      option('ATM / Debit Card'),
      option('Auto Loan'),
      option('BB Transactions'),
      option('Branch Services'),
      option('E-banking (Dost Internet Banking)'),
      option('Home Remittance'),
      option('IBFT'),
      option('Loan/Credit Products'),
      option('Payment Gateway'),
      option('RAAST Services'),
    ],
    complaintSubTypesByType: {
      'Account Maintenance': [
        option('Account Opening issues'),
        option('Data/ Record Updation issues'),
        option('Dormant account/ activation issues/ Biometrics'),
      ],
      'Agricultural Loans': [
        option('eCIB issues'),
        option('Loan Processing issues'),
        option('Recovery/ Repayment issues'),
      ],
      'ATM / Debit Card': [
        option('Activation Issues'),
        option('Captured Card'),
        option('Faulty Card'),
        option('Non Payment of Cash'),
        option('Withdrawal Disputes Re-Opening'),
      ],
      'Auto Loan': [
        option('Auction issues'),
        option('Insurance related issues'),
        option('NOC/ Loan clearance issues'),
      ],
      'BB Transactions': [
        option('IBFT Issues'),
        option('Payment Issues'),
        option('UBP/Load Payments'),
      ],
      'Branch Services': [
        option('Account Maintenance'),
        option('Service Issues'),
        option('Staff Behavior'),
      ],
      'E-banking (Dost Internet Banking)': [
        option('Activation / Deactivation Issues'),
        option('Technical Issue'),
        option('OTP delivery issues'),
      ],
      'Home Remittance': [
        option('Delayed payments'),
        option('Payment Issues'),
        option('Return/ claim relates issues'),
      ],
      IBFT: [
        option('IBFT Dispute Reopening'),
        option('Fund Transfer/IBFT'),
        option('RAAST Dispute'),
      ],
      'Loan/Credit Products': [
        option('Loan Processing issues'),
        option('NOC/ Loan clearance issues'),
        option('Recovery/ Repayment issues'),
      ],
      'Payment Gateway': [
        option('Daraz'),
        option('Online Collection'),
        option('Other Merchant Payments'),
      ],
      'RAAST Services': [
        option('RAAST Dispute'),
        option('RAAST ID linking/ Delinking Issue'),
        option('RAAST Dispute Reopening'),
      ],
    },
    supportTeamsByClassification: {
      'ATM / Debit Card::Faulty Card': [option('DRU'), option('FRM'), option('Call Centre')],
      'ATM / Debit Card::Non Payment of Cash': [option('DRU'), option('CFC')],
      'E-banking (Dost Internet Banking)::Technical Issue': [option('DevOps'), option('DRU')],
      'Home Remittance::Payment Issues': [option('Home Remittance')],
      'RAAST Services::RAAST Dispute': [option('BBCR Team'), option('Complaint Management Unit')],
    },
    departments: [
      option('Complaint Management unit'),
      option('Compliance'),
      option('DRU'),
      option('FRM'),
      option('Home Remittance'),
      option('Information Technology'),
      option('OPS POC'),
      option('Risk Management'),
    ],
    slaByClassification: {
      'ATM / Debit Card::Faulty Card': this.sla('3 Days', 'Minor', 1530, [1532, 2552, 3572, 5102]),
      'ATM / Debit Card::Non Payment of Cash': this.sla(
        '4 Days',
        'Minor',
        2040,
        [2042, 3062, 4082, 5612],
      ),
      'E-banking (Dost Internet Banking)::Technical Issue': this.sla(
        '7 Days',
        'Minor',
        3570,
        [3572, 4592, 5612, 7142],
      ),
      'Home Remittance::Payment Issues': this.sla(
        '3 Days',
        'Minor',
        1530,
        [1532, 2552, 3572, 5102],
      ),
      'RAAST Services::RAAST Dispute': this.sla('7 Days', 'Minor', 3570, [3572, 4592, 5612, 7142]),
    },
  };

  getLovs(): Observable<CmsLovResponse> {
    return of(this.lovResponse).pipe(delay(250));
  }

  saveDraft(
    draft: Omit<CmsCaseDraft, 'portalDraftId' | 'source' | 'createdAt'>,
  ): Observable<CmsCaseDraft> {
    const saved: CmsCaseDraft = {
      ...draft,
      portalDraftId: `CMS-DRAFT-${Date.now().toString().slice(-6)}`,
      source: 'manual',
      createdAt: new Date().toISOString(),
    };
    this.drafts.update((items) => [saved, ...items]);
    return of(saved).pipe(delay(450));
  }

  submitCase(draft: CmsCaseDraft): Observable<CmsSubmissionResponse> {
    const response: CmsSubmissionResponse = {
      portalDraftId: draft.portalDraftId,
      externalCaseId: `CMS-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`,
      integrationStatus: 'Submitted',
      externalStatus: 'Open',
      submittedAt: new Date().toISOString(),
    };
    return of(response).pipe(delay(700));
  }

  private sla(
    priorityTitle: string,
    priorityLevel: 'Major' | 'Minor',
    maxResolveMinutes: number,
    escalationMinutes: number[],
  ): CmsSlaPolicy {
    return { priorityTitle, priorityLevel, maxResolveMinutes, escalationMinutes };
  }
}
