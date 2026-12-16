export const FIELD_TYPES = ['signature', 'initials', 'text', 'date', 'checkbox'] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  signature: 'Signature',
  initials: 'Initials',
  text: 'Text',
  date: 'Date',
  checkbox: 'Checkbox',
};

export interface FieldArea {
  documentId: string;
  page: number;
  /** Normalized (0..1) within the page, origin top-left. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TemplateField {
  id: string;
  type: FieldType;
  name: string;
  required: boolean;
  submitterId: string;
  areas: FieldArea[];
}

export interface TemplateSubmitter {
  id: string;
  role: string;
}

export interface DocumentMeta {
  id: string;
  name: string;
  pageCount: number;
  size: number;
}

export interface TemplateDetail {
  id: string;
  name: string;
  submitters: TemplateSubmitter[];
  fields: TemplateField[];
  documents: DocumentMeta[];
  createdAt: string;
  updatedAt: string;
}

export interface TemplateSummary {
  id: string;
  name: string;
  submitterCount: number;
  fieldCount: number;
  documentCount: number;
  submissionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FieldValue {
  text?: string;
  checked?: boolean;
  /** PNG data URL for signature / initials drawn on the signer's canvas. */
  imageDataUrl?: string;
}

export type FieldValues = Record<string, FieldValue>;

export interface SignerLink {
  submitterId: string;
  roleName: string;
  name: string;
  email: string | null;
  token: string;
  url: string;
  emailStatus: 'sent' | 'not_configured' | 'failed';
}

export interface SubmissionSummary {
  id: string;
  templateId: string;
  templateName: string;
  name: string;
  status: 'pending' | 'completed';
  submitterCount: number;
  completedCount: number;
  createdAt: string;
  completedAt: string | null;
}

export interface SubmissionSubmitter {
  id: string;
  templateSubmitterId?: string;
  roleName: string;
  name: string;
  email: string | null;
  token: string;
  status: 'pending' | 'opened' | 'completed';
  openedAt: string | null;
  completedAt: string | null;
  values: FieldValues;
}

export interface AuditEvent {
  id: string;
  submissionId: string;
  submitterId: string | null;
  type: string;
  detail: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface SubmissionDetail {
  id: string;
  templateId: string;
  templateName: string;
  name: string;
  status: 'pending' | 'completed';
  createdAt: string;
  completedAt: string | null;
  documents: DocumentMeta[];
  fields: TemplateField[];
  submitters: SubmissionSubmitter[];
  events: AuditEvent[];
  hasSignedPdf: boolean;
  signedPdfSize: number | null;
}

export interface SignPageData {
  submission: {
    id: string;
    name: string;
    status: 'pending' | 'completed';
    completedAt: string | null;
  };
  submitter: {
    id: string;
    roleName: string;
    name: string;
    email: string | null;
    status: 'pending' | 'opened' | 'completed';
    completedAt: string | null;
  };
  documents: DocumentMeta[];
  fields: TemplateField[];
  values: FieldValues;
  allCompleted: boolean;
  canDownloadFinal: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthStatus {
  needsSetup: boolean;
  user: AuthUser | null;
}

export interface ApiErrorBody {
  error: string;
  message: string;
}
