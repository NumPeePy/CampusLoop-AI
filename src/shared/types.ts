export type UserRole =
  | 'student'
  | 'moderator'
  | 'admin'
  | 'super_admin'
  | 'dept_coordinator';

export type VerificationStatus =
  | 'unverified'
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'suspended';

export type ResourceCondition = 'like_new' | 'good' | 'fair' | 'worn';

export type ResourceStatus =
  | 'available'
  | 'reserved'
  | 'borrowed'
  | 'paused'
  | 'draft'
  | 'archived'
  | 'expired'
  | 'suspended';

export type SharingMethod = 'borrow' | 'exchange' | 'donate' | 'rent';

export type TransactionStatus =
  | 'reserved'
  | 'handover_pending'
  | 'active'
  | 'return_requested'
  | 'completed'
  | 'cancelled'
  | 'disputed';

export type CampusZone =
  | 'Main Library'
  | 'Electronics Department'
  | 'Mechanical Block'
  | 'Computer Department'
  | 'Central Laboratory'
  | 'Hostel Common Area'
  | 'Student Activity Center';

export type TrustLevel = 'Bronze' | 'Silver' | 'Gold';

export interface UserSummary {
  id: number;
  fullName: string;
  email: string;
  studentId: string;
  role: UserRole;
  verificationStatus: VerificationStatus;
  departmentId: number;
  departmentName: string;
  academicYear: string;
  division: string;
  preferredLocation: CampusZone;
  trustScore: number;
  level: TrustLevel;
  hasSufficientTrustData?: boolean;
  completedTransactionsCount: number;
  onboardingCompleted: boolean;
  locationSharingEnabled: boolean;
  academicInterests: string[];
  neededCategories: string[];
  bio: string;
  publicQrCode: string;
  isDemo: boolean;
}

export interface PeerConnectionRecord {
  id: number;
  fullName: string;
  departmentName: string;
  academicYear: string;
  preferredLocation: CampusZone | 'Hidden';
  verificationStatus: VerificationStatus;
  trustScore: number;
  level: TrustLevel;
  publicQrCode: string;
  activeListingsCount: number;
  connectedAt: string;
}

export interface CategoryRecord {
  id: number;
  name: string;
  slug: string;
  description: string;
  referencePriceInr: number;
  isRestricted: boolean;
  resourceCount?: number;
}

export interface ResourceRecord {
  id: number;
  ownerId: number;
  ownerName: string;
  ownerDepartment: string;
  ownerTrustScore: number;
  ownerVerificationStatus: VerificationStatus;
  title: string;
  categoryId: number;
  categoryName: string;
  subcategory: string;
  description: string;
  condition: ResourceCondition;
  status: ResourceStatus;
  quantity: number;
  availableQty: number;
  location: CampusZone;
  maxBorrowDays: number;
  sharingMethod: SharingMethod;
  rentalPricePerDay: number;
  rentalDeposit: number;
  specialInstructions: string;
  viewsCount: number;
  savesCount?: number;
  txCount?: number;
  images: string[];
  tags: string[];
  isBundle: boolean;
  bundleItems: string[];
  expiresAt: string | null;
  createdAt: string;
  isDemo: boolean;
  matchScore?: number;
  matchReasons?: string[];
  distanceMeters?: number;
}

export interface BorrowRequestRecord {
  id: number;
  resourceId: number;
  resourceTitle: string;
  resourceImage: string;
  resourceLocation: CampusZone;
  sharingMethod: SharingMethod;
  requesterId: number;
  requesterName: string;
  requesterTrustScore: number;
  requesterDepartment: string;
  ownerId: number;
  ownerName: string;
  startDate: string;
  endDate: string;
  suggestedEndDate: string | null;
  intendedUse: string;
  message: string;
  status:
    | 'pending'
    | 'accepted'
    | 'rejected'
    | 'clarification_requested'
    | 'duration_suggested'
    | 'cancelled';
  cancellationReason: string | null;
  createdAt: string;
}

export interface TransactionRecord {
  id: number;
  txCode: string;
  type: SharingMethod;
  requestId: number | null;
  resourceId: number;
  resourceTitle: string;
  resourceCategory: string;
  resourceLocation: CampusZone;
  resourceImage: string;
  ownerId: number;
  ownerName: string;
  borrowerId: number;
  borrowerName: string;
  quantity: number;
  status: TransactionStatus;
  borrowDate: string;
  dueDate: string;
  returnDate: string | null;
  handedOverAt: string | null;
  returnedAt: string | null;
  reservationExpiresAt: string | null;
  paymentStatus: 'none' | 'pending' | 'successful' | 'failed' | 'refund_pending' | 'refunded';
  paymentAmount: number;
  depositAmount: number;
  isOverdue: boolean;
  createdAt: string;
  isDemo: boolean;
}

export interface PlatformSettings {
  approvedEmailDomains: string[];
  maxBorrowDurationDays: number;
  maxActiveBorrowings: number;
  qrExpirationMinutes: number;
  reservationConfirmationHours: number;
  returnGraceHours: number;
  allowExtensions: boolean;
  rentalsEnabled: boolean;
  requireAdminVerification: boolean;
  requireListingModeration: boolean;
  trustWeights: {
    returnReliability: number;
    transactionRatings: number;
    listingAccuracy: number;
    platformActivity: number;
  };
}

export interface ProfileCompletionSummary {
  percentage: number;
  completedCount: number;
  totalCount: number;
  missingFields: string[];
}

export interface SupportTicketRecord {
  id: number;
  userId: number;
  userName?: string;
  userEmail?: string;
  category: string;
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  response: string;
  createdAt: string;
  updatedAt?: string;
}

