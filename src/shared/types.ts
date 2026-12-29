export interface TreeFolder {
  name: string;
  /** Full R2 prefix ending with "/" */
  path: string;
}

export interface TreeFile {
  name: string;
  /** Full R2 key */
  path: string;
  size: number;
}

export interface TreeResponse {
  prefix: string;
  folders: TreeFolder[];
  files: TreeFile[];
  truncated: boolean;
  nextCursor?: string;
}

import type { AuthKind, TokenScope } from './auth';

export interface MeResponse {
  authenticated: boolean;
  username?: string;
  role?: 'owner';
  authKind?: AuthKind;
  scope?: TokenScope;
  tokenId?: string;
  tokenName?: string;
  expiresAt?: number | null;
  features?: FeatureFlags;
}

export interface LoginResponse {
  ok: true;
  username: string;
}

export interface LogoutResponse {
  ok: true;
}

export interface ApiError {
  error: string;
}

export type ProgressKind = 'markdown' | 'text' | 'pdf';

export interface ProgressEntry {
  path: string;
  kind: ProgressKind;
  anchor: string;
  index: number;
  fraction: number;
  total: number;
  updatedAt: number;
  device: string;
}

export interface ProgressGetResponse {
  progress: ProgressEntry | null;
}

export interface ProgressListResponse {
  entries: ProgressEntry[];
}

export interface ProgressPutRequest {
  path: string;
  kind: ProgressKind;
  anchor: string;
  index: number;
  fraction: number;
  total: number;
  device?: string;
}

export interface ProgressPutResponse {
  ok: true;
  updatedAt: number;
}

export interface UploadResponse {
  ok: true;
  path: string;
  size: number;
}

export type AnnotationTargetType = 'text' | 'image' | 'mermaid' | 'pdf_page';

export type AnnotationColor = 'yellow' | 'green' | 'blue';

export interface AnnotationQAEntry {
  question: string;
  answer: string;
  createdAt?: number;
}

export interface Annotation {
  id: string;
  docPath: string;
  docKind: ProgressKind;
  targetType: AnnotationTargetType;
  blockAnchor: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  prefix: string;
  suffix: string;
  assetKey: string;
  color: AnnotationColor;
  note: string;
  qa: AnnotationQAEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface AnnotationCreateRequest {
  docPath: string;
  docKind?: ProgressKind;
  targetType?: AnnotationTargetType;
  blockAnchor?: string;
  startOffset?: number;
  endOffset?: number;
  quote?: string;
  prefix?: string;
  suffix?: string;
  assetKey?: string;
  color?: AnnotationColor;
  note?: string;
  qa?: AnnotationQAEntry[];
}

export interface AnnotationUpdateRequest {
  note?: string;
  color?: AnnotationColor;
  qa?: AnnotationQAEntry[];
}

export interface AnnotationListResponse {
  annotations: Annotation[];
}

export interface AnnotationCreateResponse {
  annotation: Annotation;
}

export interface AnnotationUpdateResponse {
  annotation: Annotation;
}

export type AskTargetType = 'text' | 'image' | 'mermaid' | 'pdf_page' | 'free' | 'document';

export interface FeatureFlags {
  ai: boolean;
  aiVision: boolean;
}

export interface AskHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AskRequest {
  docPath: string;
  targetType: AskTargetType;
  quote?: string;
  surroundingText?: string;
  sectionTitle?: string;
  blockAnchor?: string;
  startOffset?: number;
  endOffset?: number;
  assetKey?: string;
  imageKey?: string;
  imageDataUrl?: string;
  mermaidSource?: string;
  question: string;
  history?: AskHistoryMessage[];
}

export interface QaHistoryEntry {
  id: string;
  docPath: string;
  targetType: AnnotationTargetType;
  blockAnchor: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  assetKey: string;
  question: string;
  answer: string;
  createdAt: number;
}

export interface QaCreateRequest {
  docPath: string;
  targetType?: AnnotationTargetType;
  blockAnchor?: string;
  startOffset?: number;
  endOffset?: number;
  quote?: string;
  assetKey?: string;
  question: string;
  answer: string;
}

export interface QaListResponse {
  entries: QaHistoryEntry[];
}

export interface QaCreateResponse {
  entry: QaHistoryEntry;
}
