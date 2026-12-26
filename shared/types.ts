export const FIELD_TYPES = [
  'signature',
  'initials',
  'text',
  'date',
  'checkbox',
  'number',
  'select',
  'radio',
  'multiple',
  'image',
  'file',
  'stamp',
  'cells',
  'phone',
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  signature: 'Signature',
  initials: 'Initials',
  text: 'Text',
  date: 'Date',
  checkbox: 'Checkbox',
  number: 'Number',
  select: 'Select',
  radio: 'Radio',
  multiple: 'Multiple',
  image: 'Image',
  file: 'File',
  stamp: 'Stamp',
  cells: 'Cells',
  phone: 'Phone',
};

/** Types that carry an upstream `options` array ({ value, uuid }). */
export const OPTION_FIELD_TYPES: readonly FieldType[] = ['select', 'radio', 'multiple'];

export interface FieldOption {
  value: string;
  uuid: string;
}

export interface FieldArea {
  documentId: string;
  page: number;
  /** Normalized (0..1) within the page, origin top-left. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Radio / multiple option area association (upstream `option_uuid`). */
  optionUuid?: string;
  /** Cells field cell width as a fraction of the page width (upstream `cell_w`). */
  cellW?: number;
}

export interface TemplateField {
  id: string;
  type: FieldType;
  name: string;
  required: boolean;
  submitterId: string;
  areas: FieldArea[];
  /** Upstream options editor data (select / radio / multiple only). */
  options?: FieldOption[];
  preferences?: Record<string, unknown>;
  defaultValue?: unknown;
  description?: string;
  title?: string;
  readonly?: boolean;
  validation?: Record<string, unknown>;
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
  archivedAt?: string | null;
  preferences?: TemplatePreferences;
}

export interface TemplatePreferences {
  /** 'preserved' enforces the signing order; 'any' (default) lets everyone sign right away. */
  signingOrder?: 'preserved' | 'any';
  /** Default email subject / message for requests sent from this template. */
  subject?: string;
  message?: string;
  completedMessage?: string;
  /** Default number of days until the signing link expires (optional). */
  expireDays?: number | null;
  /** Whether invitation emails should be sent for this submission (default true when configured). */
  sendEmail?: boolean;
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
  archivedAt?: string | null;
}

export interface StoredAttachment {
  id: string;
  filename: string;
  contentType: string;
}

export interface FieldValue {
  text?: string;
  checked?: boolean;
  /** PNG data URL for signature / initials drawn on the signer's canvas. */
  imageDataUrl?: string;
  /** Selected option values for `multiple` fields. */
  selections?: string[];
  /** Uploaded attachments for image / stamp / file fields. */
  attachments?: StoredAttachment[];
}

export type FieldValues = Record<string, FieldValue>;

export interface SignerLink {
  submitterId: string;
  roleName: string;
  name: string;
  email: string | null;
  token: string;
  url: string;
  emailStatus: 'sent' | 'not_configured' | 'failed' | 'deferred' | 'skipped';
  /** Provider message id, when the provider returned one. */
  messageId?: string;
}

export type SubmissionStatus = 'pending' | 'completed' | 'declined';
export type SubmitterStatus = 'pending' | 'opened' | 'completed' | 'declined';

export interface SubmissionSummary {
  id: string;
  templateId: string;
  templateName: string;
  name: string;
  status: SubmissionStatus;
  submitterCount: number;
  completedCount: number;
  createdAt: string;
  completedAt: string | null;
  archivedAt?: string | null;
  declinedAt?: string | null;
  declineReason?: string | null;
}

export interface SubmissionSubmitter {
  id: string;
  templateSubmitterId?: string;
  roleName: string;
  name: string;
  email: string | null;
  token: string;
  status: SubmitterStatus;
  openedAt: string | null;
  completedAt: string | null;
  declinedAt: string | null;
  declineReason: string | null;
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
  status: SubmissionStatus;
  createdAt: string;
  completedAt: string | null;
  declinedAt: string | null;
  declineReason: string | null;
  documents: DocumentMeta[];
  fields: TemplateField[];
  submitters: SubmissionSubmitter[];
  events: AuditEvent[];
  hasSignedPdf: boolean;
  signedPdfSize: number | null;
  archivedAt?: string | null;
}

export interface SignPageData {
  submission: {
    id: string;
    name: string;
    status: SubmissionStatus;
    completedAt: string | null;
    declinedAt: string | null;
    declineReason: string | null;
  };
  submitter: {
    id: string;
    roleName: string;
    name: string;
    email: string | null;
    status: SubmitterStatus;
    completedAt: string | null;
    declinedAt: string | null;
    declineReason: string | null;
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
