export type CmsPlatform = 'MCB Bank' | 'Islamic Banking';

export interface CmsLovOption {
  value: string;
  label: string;
}

export interface CmsSlaPolicy {
  priorityTitle: string;
  priorityLevel: 'Major' | 'Minor';
  maxResolveMinutes: number;
  escalationMinutes: number[];
}

export interface CmsLovResponse {
  activityNatures: CmsLovOption[];
  platforms: CmsPlatform[];
  sources: CmsLovOption[];
  locationsBySource: Record<string, CmsLovOption[]>;
  cities: CmsLovOption[];
  genders: CmsLovOption[];
  geographicConcentrations: CmsLovOption[];
  complaintTypes: CmsLovOption[];
  complaintSubTypesByType: Record<string, CmsLovOption[]>;
  supportTeamsByClassification: Record<string, CmsLovOption[]>;
  departments: CmsLovOption[];
  slaByClassification: Record<string, CmsSlaPolicy>;
}

export interface CmsCaseDraft {
  portalDraftId: string;
  source: 'manual';
  subject: string;
  description: string;
  customerName: string;
  cnic: string;
  mobileNumber: string;
  activityNature: string;
  platform: CmsPlatform;
  complaintType: string;
  complaintSubType: string;
  channel: string;
  location: string;
  city: string;
  gender: string;
  geographicConcentration: string;
  supportTeam: string;
  department: string;
  createdAt: string;
}

export interface CmsSubmissionResponse {
  portalDraftId: string;
  externalCaseId: string;
  integrationStatus: 'Submitted';
  externalStatus: 'Open';
  submittedAt: string;
}
