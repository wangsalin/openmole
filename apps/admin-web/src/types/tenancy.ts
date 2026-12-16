export type TenantStatus =
  | 'pending_review'
  | 'active'
  | 'rejected'
  | 'disabled'
  | 'overdue'
  | 'expired';

export interface TenantRecord {
  id: string;
  appId: string;
  name: string;
  tenantType?: string | null;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  industry?: string | null;
  region?: string | null;
  status: TenantStatus;
  lifecycleStatus?: string;
  source?: string | null;
  remark?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface TenantPageResponse {
  items: TenantRecord[];
  page?: number;
  pageSize?: number;
  total?: number;
  hasMore?: boolean;
}
