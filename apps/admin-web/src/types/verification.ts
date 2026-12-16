import { ActiveContext } from '../types';

export type VerificationStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'withdrawn';

export type VerificationType = 'company' | 'individual' | 'other';

export interface VerificationMaterial {
  id?: string;
  name: string;
  objectKey: string;
  contentType?: string | null;
  sizeBytes?: number | null;
  hash?: string | null;
}

export interface VerificationTenant {
  id: string;
  name: string;
  status: string;
  deletedAt?: string | null;
}

export interface TenantVerification {
  id: string;
  appId: string;
  tenantId: string;
  verificationType: VerificationType;
  legalName: string;
  registrationNo?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  status: VerificationStatus;
  materials: VerificationMaterial[];
  submittedBy: string;
  submittedAt: string;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  createdAt: string;
  updatedAt: string;
  tenant?: VerificationTenant | null;
  canReview?: boolean;
  canEdit?: boolean;
}

export interface TenantVerificationListResponse {
  items: TenantVerification[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  counts: {
    all: number;
    pending: number;
    approved: number;
    rejected: number;
    withdrawn: number;
  };
}

export interface TenantVerificationListQuery {
  page?: number;
  pageSize?: number;
  status?: VerificationStatus | '';
  verificationType?: VerificationType | '';
  search?: string;
}

export interface SubmitTenantVerificationInput {
  tenantId?: string;
  verificationType: VerificationType;
  legalName: string;
  registrationNo?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  materials?: VerificationMaterial[];
}

export interface ReviewTenantVerificationInput {
  note?: string;
}

export type VerificationContext = ActiveContext | undefined;
