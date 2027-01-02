export type DietaryType = "vegetarian" | "non-vegetarian" | "vegan" | "egg";

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready_for_dispatch"
  | "rider_accepted"
  | "picked_up"
  | "out_for_delivery"
  | "delivered"
  | "cancelled"
  | "failed";

export type PaymentStatus =
  | "pending"
  | "paid"
  | "failed"
  | "refunded"
  | "PENDING"
  | "PAID"
  | "FAILED"
  | "REFUNDED"
  | "REFUND_PENDING"
  | "REFUND_FAILED"
  | "COD_PENDING";

export interface NutritionalInfo {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  fiber?: number;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  tagline?: string;
  image: string;
  imageData?: ProductMediaImage;
  isActive: boolean;
  itemCount?: number;
}

export interface ProductVariant {
  _id?: string;
  id?: string;
  name: string;
  price: number;
  isAvailable: boolean;
  sortOrder?: number;
  metaCatalogId?: string;
  profitPerUnit?: number | null;
}

export interface Product {
  id: string;
  slug: string;
  name: string;
  description: string;
  detailedDescription?: string;
  price: number;
  originalPrice?: number;
  costPrice?: number;
  categoryIds: string[];
  category?: string | { _id: string; id: string; name: string; slug: string };
  categories?: (string | { _id: string; id: string; name: string; slug: string })[];
  dietary: DietaryType;
  imageUrl: string;
  galleryImages?: string[];
  imagesData?: ProductMediaImage[];
  video?: ProductVideo;
  isAvailable: boolean;
  isActive?: boolean;
  isBestseller?: boolean;
  isSignatureItem?: boolean;
  isDailyMenu?: boolean;
  stockQuantity: number;
  lowStockThreshold: number;
  sku: string;
  preparationTime?: number;
  preparationTimeMinutes?: number;
  servingSize?: string;
  nutritionalInfo?: NutritionalInfo;
  ingredients?: string[];
  allergens?: string[];
  hasVariants?: boolean;
  variantLabel?: string;
  variants?: ProductVariant[];
  metaCatalogId?: string;
  profitPerUnit?: number | null;
  createdAt: string;
}

export interface OrderItem {
  productId: string;
  productName: string;
  productImage: string;
  variantId?: string;
  variantName?: string;
  price: number;
  quantity: number;
  dietary?: DietaryType;
  specialInstructions?: string;
}

export type ReceiptStatus = "PENDING" | "GENERATING" | "STORED" | "FAILED";

export type PreparationReminderStatus =
  | "NOT_APPLICABLE"
  | "UPCOMING"
  | "DUE"
  | "LATE_PREP"
  | "ACKNOWLEDGED"
  | "CANCELLED"
  | "COMPLETED";

export interface PreparationReminder {
  reminderAt?: string | null;
  leadMinutes?: number | null;
  status: PreparationReminderStatus;
  sentAt?: string | null;
  acknowledgedAt?: string | null;
  acknowledgedBy?: { id?: string; _id?: string; name?: string; email?: string; role?: string } | string | null;
  isLatePrep?: boolean;
}

export interface DateOrderSlotSummary {
  slotKey: string;
  label: string;
  startTime?: string | null;
  orderCount: number;
  totalItems: number;
}

export interface DateOrderSummary {
  totalOrders: number;
  totalItems: number;
  slots: DateOrderSlotSummary[];
}

export interface SlotReminderSetting {
  slotKey: string;
  label: string;
  startTime: string;
  endTime: string;
  reminderMinutes: number;
}

export interface OrderReceiptMetadata {
  status: ReceiptStatus;
  storageProvider?: string;
  bucket?: string;
  objectKey?: string;
  fileName?: string;
  contentType?: string;
  fileSize?: number;
  generatedAt?: string;
  uploadedAt?: string;
  lastError?: string;
}

export interface Order {
  id: string;
  createdAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  deliveryFee: number;
  tax: number;
  total: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: "razorpay" | "cod";
  deliveryAddress: {
    houseNo: string;
    street: string;
    landmark?: string;
    city: string;
    state: string;
    pincode: string;
    type: "home" | "work" | "other";
  };
  deliverySlot?: string;
  deliveryDateStr?: string | null;
  deliverySlotKey?: string | null;
  deliverySlotLabel?: string;
  deliverySlotStartTime?: string | null;
  deliverySlotEndTime?: string | null;
  preparationReminder?: PreparationReminder;
  deliveryNotes?: string;
  cancellationReason?: string;
  cancellationRequest?: CancellationRequest | null;
  receipt?: OrderReceiptMetadata;
}

export type CancellationRequestStatus = "PENDING" | "APPROVED" | "REJECTED";
export type CancellationRefundStatus =
  | "NOT_REQUIRED"
  | "PENDING"
  | "PROCESSING"
  | "INITIATED"
  | "SUCCESS"
  | "FAILED";

export interface CancellationRequest {
  id: string;
  _id?: string;
  order: string | Order | any;
  customer: string | Customer | any;
  reason: string;
  status: CancellationRequestStatus;
  reviewedBy?: any;
  reviewedAt?: string | null;
  rejectionReason?: string | null;
  refundStatus: CancellationRefundStatus;
  razorpayRefundId?: string | null;
  refundAmount?: number;
  failureReason?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  totalOrders: number;
  totalSpent: number;
  createdAt: string;
  isBlocked?: boolean;
  lastOrderDate?: string;
}

export interface KPISummary {
  totalRevenue: number;
  todayRevenue: number;
  totalOrders: number;
  todayOrders: number;
  pendingOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  totalCustomers: number;
  totalProducts: number;
  lowStockCount: number;
}

export interface RevenueAnalytics {
  dailyRevenue: { date: string; revenue: number; orders: number }[];
  categoryRevenue: { category: string; revenue: number }[];
  bestsellers: { name: string; quantity: number; revenue: number }[];
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  customerName: string;
  amount: number;
  provider: "razorpay" | "cod";
  method: string;
  status: PaymentStatus;
  transactionRef?: string;
  createdAt: string;
}

export interface Coupon {
  id: string;
  code: string;
  discountType: "percentage" | "flat";
  discountValue: number;
  minOrderValue: number;
  maxDiscount?: number;
  usageCount: number;
  usageLimit?: number;
  isActive: boolean;
  description: string;
  expiresAt: string;
}

export type OfferType = "PERCENTAGE" | "FLAT" | "BOGO" | "MIN_ORDER" | "FIRST_ORDER" | "COMBO";
export type OfferApplicationMode = "AUTOMATIC" | "COUPON";

export interface OfferBogoConfig {
  buyQuantity: number;
  getQuantity: number;
  sameProduct: boolean;
  rewardProducts: string[];
  allowMultipleRewards: boolean;
  maxRewardsPerOrder: number;
}

export interface OfferEntityRef {
  id: string;
  _id?: string;
  name: string;
  slug?: string;
  price?: number;
  isActive?: boolean;
  isAvailable?: boolean;
  hasVariants?: boolean;
}

export interface OfferComboItem {
  product: string | OfferEntityRef;
  quantity: number;
}

export interface OfferComboConfig {
  items: OfferComboItem[];
  comboPrice: number | null;
}

export interface AdminOffer {
  id: string;
  name: string;
  internalDescription: string;
  customerDescription: string;
  imageUrl?: string;
  isFeatured?: boolean;
  offerType: OfferType;
  applicationMode: OfferApplicationMode;
  promoCode: string | null;
  discountValueType: "PERCENTAGE" | "FLAT";
  discountValue: number;
  minimumOrderAmount: number;
  maximumDiscount: number | null;
  maxApplicationsPerOrder: number;
  bogoConfig: OfferBogoConfig;
  comboConfig?: OfferComboConfig;
  applicableProducts: (string | OfferEntityRef)[];
  applicableCategories: (string | OfferEntityRef)[];
  isFirstOrderOnly: boolean;
  startDate: string;
  expiryDate: string;
  usageLimit: number | null;
  usageLimitPerUser: number;
  usedCount: number;
  totalDiscountGiven: number;
  priority: number;
  isStackable: boolean;
  canCombineWithCoupon: boolean;
  canCombineWithAutomatic: boolean;
  isActive: boolean;
  isVisibleToCustomers: boolean;
  createdAt?: string;
}

export interface OfferDashboardStats {
  totalOffers: number;
  activeOffers: number;
  scheduledOffers: number;
  expiredOffers: number;
  totalRedemptions: number;
  totalDiscountGiven: number;
}

export interface DeliveryZone {
  id: string;
  pincode: string;
  areaName: string;
  deliveryFee: number;
  freeDeliveryThreshold?: number;
  minOrderValue: number;
  estimatedMinutes: string;
  isServiceable: boolean;
}

export interface ReviewImage {
  url: string;
  publicId?: string | null;
}

export type ReviewStatus = "APPROVED" | "PENDING" | "REJECTED" | "HIDDEN";

export interface Review {
  id: string;
  rating: number; // 1-5
  title?: string;
  comment: string;
  images?: ReviewImage[];
  isVerifiedPurchase?: boolean;
  status?: ReviewStatus;
  isApproved: boolean;
  customer?: {
    id: string;
    name: string;
    email: string;
    phone?: string;
  } | null;
  product?: {
    id: string;
    name: string;
    slug: string;
    image?: string;
    price: number;
  } | null;
  order?: {
    id: string;
    orderNumber: string;
    grandTotal: number;
    orderDate?: string;
  } | null;
  moderation?: {
    moderatedBy?: {
      id: string;
      name: string;
      email: string;
    } | null;
    moderatedAt?: string | null;
    moderationNote?: string;
  };
  createdAt: string;
  updatedAt?: string;

  // Compatibility getters/fallbacks
  productName?: string;
  customerName?: string;
}

export interface AdminReviewStats {
  totalCount: number;
  approvedCount: number;
  hiddenCount: number;
  rejectedCount: number;
  pendingCount: number;
  averageRating: number;
  ratingBreakdown: {
    5: number;
    4: number;
    3: number;
    2: number;
    1: number;
  };
}

export type FssaiStatus = "NOT_APPLIED" | "APPLICATION_SUBMITTED" | "APPROVED" | "EXPIRED" | "SUSPENDED";

export interface BusinessSettings {
  businessName: string;
  tagline: string;
  supportEmail: string;
  supportPhone: string;
  supportWhatsapp?: string;
  supportHours?: string;
  kitchenName?: string;
  kitchenLandmark?: string;
  kitchenAddress: string;
  kitchenPincode?: string;
  kitchenLatitude?: number;
  kitchenLongitude?: number;
  operatingHours: string;
  gstRatePercentage: number;
  freeDeliveryThreshold: number;
  deliveryChargeEnabled?: boolean;
  deliveryChargeAmount?: number;
  minimumOrderValue?: number;
  deliverySlotBookingCutoffMinutes?: number;
  maxAdvanceBookingDays?: number;
  isOrderingEnabled: boolean;
  fssaiStatus?: FssaiStatus;
  fssaiNumber?: string;
  fssaiCertificateUrl?: string;
  gstin?: string;
  gstCertificateUrl?: string;
  websiteUrl?: string;
  businessAddress?: string;
  instagramUrl?: string;
  facebookUrl?: string;
  twitterUrl?: string;
  linkedinUrl?: string;
}

export interface ProductMediaImage {
  publicId: string;
  secureUrl: string;
  format?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
}

export interface ProductVideo {
  secureUrl: string;
  objectKey: string;
  mimeType: string;
  sizeBytes?: number;
  durationSeconds?: number;
  posterUrl?: string | null;
  mediaId?: string;
}

export interface MediaAsset {
  _id: string;
  id?: string;
  provider: "CLOUDINARY" | "R2";
  mediaType: "IMAGE" | "VIDEO";
  publicId?: string;
  objectKey?: string;
  secureUrl: string;
  format?: string;
  mimeType?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  durationSeconds?: number;
  status: "PENDING" | "UPLOADED" | "ACTIVE" | "FAILED" | "DELETED";
  createdAt: string;
}

export interface MediaUsageStats {
  cloudinary?: {
    storage?: { usage: number; limit?: number };
    bandwidth?: { usage: number; limit?: number };
    transformations?: { usage: number; limit?: number };
  };
  r2?: {
    objectCount: number;
    totalSizeBytes: number;
    estimatedGB: number;
    freeTierLimitGB: number;
    usagePercent: number;
    alertLevel: "NORMAL" | "INFO" | "HIGH" | "CRITICAL";
  };
  thresholds?: {
    info: number;
    high: number;
    critical: number;
  };
}

export interface VideoContent {
  _id: string;
  id?: string;
  title: string;
  slug: string;
  description?: string;
  youtubeUrl: string;
  youtubeVideoId: string;
  thumbnailUrl?: string;
  category: string;
  contentType: "Recipes" | "Food Preparation" | "Nutrition Tips" | "Meal Ideas" | string;
  preparationMethods?: string[];
  dietaryTags?: string[];
  mealType?: string[];
  relatedProduct?: string | { _id: string; id?: string; name: string; slug: string; price: number; images?: string[] };
  isFeatured: boolean;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  publishedAt?: string | null;
  createdBy?: string | { _id: string; name: string; email: string };
  embedUrl?: string;
  createdAt: string;
  updatedAt?: string;
}

export type TicketCategory =
  | "ORDER_ISSUE"
  | "PAYMENT_ISSUE"
  | "DELIVERY_ISSUE"
  | "MISSING_INCORRECT_ITEM"
  | "FOOD_QUALITY"
  | "REFUND_REQUEST"
  | "ACCOUNT_ISSUE"
  | "OTHER";

export type TicketStatus =
  | "OPEN"
  | "IN_PROGRESS"
  | "WAITING_FOR_CUSTOMER"
  | "RESOLVED"
  | "CLOSED";

export type TicketPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export interface TicketAttachment {
  url: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
}

export interface AdminTicketMessage {
  id?: string;
  senderId?: string;
  senderName?: string;
  senderRole: "CUSTOMER" | "ADMIN" | "SYSTEM";
  message: string;
  attachments?: TicketAttachment[];
  isInternalNote: boolean;
  createdAt: string;
}

export interface AdminTicketListItem {
  id: string;
  ticketNumber: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  customer: {
    id: string;
    name: string;
    email: string;
    phone?: string;
  } | null;
  assignedTo: {
    id: string;
    name: string;
    email: string;
  } | null;
  order: {
    id: string;
    orderNumber: string;
    orderStatus: string;
    grandTotal: number;
  } | null;
  messageCount: number;
  internalNotesCount: number;
  lastMessageSnippet: string;
  lastMessageAt: string;
  createdAt: string;
}

export interface AdminTicketDetail {
  id: string;
  ticketNumber: string;
  category: TicketCategory;
  subject: string;
  description: string;
  attachments: TicketAttachment[];
  status: TicketStatus;
  priority: TicketPriority;
  customer: {
    id: string;
    name: string;
    email: string;
    phone?: string;
    isActive?: boolean;
    createdAt?: string;
  } | null;
  assignedTo: {
    id: string;
    name: string;
    email: string;
  } | null;
  order: {
    id: string;
    orderNumber: string;
    orderStatus: string;
    paymentStatus?: string;
    paymentMethod?: string;
    grandTotal: number;
    createdAt: string;
    deliveryAddress?: {
      street?: string;
      city?: string;
      state?: string;
      postalCode?: string;
    };
    items?: Array<{
      productName: string;
      quantity: number;
      price: number;
      subtotal: number;
    }>;
  } | null;
  messages: AdminTicketMessage[];
  resolutionNote?: string | null;
  resolvedAt?: string | null;
  closedAt?: string | null;
  createdAt: string;
  lastMessageAt: string;
}

export interface SupportStats {
  total: number;
  open: number;
  inProgress: number;
  waitingForCustomer: number;
  resolved: number;
  closed: number;
}

export interface AdminFaqItem {
  id: string;
  question: string;
  answer: string;
  category: string;
  isPublished: boolean;
  orderIndex: number;
  helpfulCount?: number;
  createdAt: string;
}



// ==========================================
// BUSINESS INTELLIGENCE & ANALYTICS TYPES
// ==========================================

export type DateRangePreset =
  | "today"
  | "yesterday"
  | "7d"
  | "30d"
  | "thisMonth"
  | "lastMonth"
  | "thisYear"
  | "custom";

export interface KpiCardData {
  value: number;
  prevValue: number;
  growth: number;
  text: string;
  hasHistorical: boolean;
}

export interface DashboardOverviewResponse {
  period: string;
  startDate: string;
  endDate: string;
  kpis: {
    totalRevenue: KpiCardData & {
      orderRevenue?: number;
      manualRevenue?: number;
    };
    totalOrders: KpiCardData;
    completedOrders: KpiCardData;
    averageOrderValue: KpiCardData;
    totalCustomers: KpiCardData;
    newCustomers: KpiCardData;
    activeCustomers: KpiCardData;
    cancellationRate: KpiCardData;
  };
  operations: {
    pendingOrders: number;
    confirmedOrders: number;
    preparingOrders: number;
    readyForDispatchOrders: number;
    outForDeliveryOrders: number;
    activeProductsCount: number;
    lowStockCount: number;
  };
}

export interface DashboardRevenueResponse {
  period: string;
  startDate: string;
  endDate: string;
  summary: {
    totalRevenue: number;
    grossSales: number;
    orderRevenue?: number;
    manualRevenue?: number;
    totalPaidOrders: number;
    averageOrderValue: number;
    breakdown: {
      itemSubtotal: number;
      deliveryCharges: number;
      discounts: number;
      taxes: number;
      orderRevenue?: number;
      manualRevenue?: number;
      actualCollectedAmount: number;
      refunds: number;
    };
  };
  timeline: Array<{
    date: string;
    revenue: number;
    manualRevenue?: number;
    paidOrdersCount: number;
    discounts: number;
    deliveryFees: number;
    taxes: number;
    refunds: number;
  }>;
}

export interface DashboardOrdersResponse {
  period: string;
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  cancellationRate: number;
  statusBreakdown: Array<{ status: string; count: number }>;
  cancellationReasons: Array<{ reason: string; count: number }>;
  dailyTimeline: Array<{
    date: string;
    totalOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    pendingOrders: number;
  }>;
}

export interface DashboardProductsResponse {
  period: string;
  totalItemSalesRevenue: number;
  topSellingProducts: Array<{
    productId: string;
    name: string;
    image: string;
    unitsSold: number;
    orderCount: number;
    grossSales: number;
    contributionPercentage: number;
  }>;
  leastSellingProducts: Array<{
    productId: string;
    name: string;
    categoryName: string;
    image: string;
    price: number;
    stockQuantity: number;
    unitsSold: number;
    grossSales: number;
    orderCount: number;
  }>;
  categoryPerformance: Array<{
    categoryId: string;
    name: string;
    orders: number;
    unitsSold: number;
    revenue: number;
    contributionPercentage: number;
  }>;
}

export interface DashboardCustomersResponse {
  period: string;
  totalCustomers: number;
  purchasingCustomers: number;
  newRegistrationsInPeriod: number;
  firstTimePurchasersInPeriod: number;
  repeatPurchaseRate: number;
  segmentation: {
    newCustomers: number;
    repeatCustomers: number;
    highValueCustomers: number;
    inactiveCustomers: number;
  };
  topCustomers: Array<{
    userId: string;
    name: string;
    email: string;
    phone: string;
    orders: number;
    totalSpent: number;
    averageOrderValue: number;
    lastOrderDate: string;
  }>;
}

export interface DashboardLocationsResponse {
  period: string;
  serviceableLocations: Array<{
    pincode: string;
    city: string;
    state: string;
    orderCount: number;
    totalRevenue: number;
    averageOrderValue: number;
  }>;
  unservedDemand: Array<{
    pincode: string;
    locality: string;
    city: string;
    votesCount: number;
    status: string;
  }>;
}

export interface DashboardPaymentsResponse {
  period: string;
  statusBreakdown: Record<string, { count: number; amount: number }>;
  methodDistribution: Array<{ method: string; count: number; amount: number }>;
  refunds: { count: number; amount: number };
}

export interface DashboardDeliveryResponse {
  period: string;
  fleet: { total: number; activeOnline: number };
  ordersQueue: {
    awaitingAssignment: number;
    inTransit: number;
    deliveredInPeriod: number;
  };
  avgDeliveryMinutes: number;
}

export interface DashboardPeakHoursResponse {
  period: string;
  hourlyVelocity: Array<{ hour: number; label: string; orders: number; revenue: number }>;
  dayOfWeekVelocity: Array<{ dayNum: number; day: string; orders: number; revenue: number }>;
}

export interface ServiceExpansionSummaryResponse {
  totalVotes: number;
  uniquePincodesCount: number;
  newVotesInPeriod: number;
  periodDays: number;
  topRequestedArea: {
    pincode: string;
    locality: string;
    city: string;
    state: string;
    votes: number;
    status: string;
  } | null;
}

export interface ServiceExpansionLocationItem {
  rank: number;
  pincode: string;
  locality: string;
  city: string;
  state: string;
  votes: number;
  status: "NEW" | "UNDER_CONSIDERATION" | "PLANNED" | "LAUNCHED" | "REJECTED";
  internalNotes?: string;
  firstVotedAt?: string;
  lastVotedAt?: string;
}

export interface ServiceExpansionLocationsResponse {
  locations: ServiceExpansionLocationItem[];
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  };
}

export type ManualRevenuePaymentMethod =
  | "CASH"
  | "UPI"
  | "BANK_TRANSFER"
  | "CARD"
  | "OTHER";

export type ManualRevenueStatus = "ACTIVE" | "VOIDED";

export interface ManualRevenueActor {
  _id?: string;
  id?: string;
  name?: string;
  email?: string;
}

export interface ManualRevenueAuditEvent {
  action: "CREATED" | "CORRECTED" | "VOIDED";
  actor: string | ManualRevenueActor;
  timestamp: string;
  reason: string;
  previousValues?: Record<string, unknown> | null;
}

export interface ManualRevenueItemInput {
  product: string;
  variantId?: string | null;
  quantity: number;
}

export interface ManualRevenueItemSnapshot {
  product: string;
  productName: string;
  variantId?: string | null;
  variantName?: string | null;
  quantity: number;
  unitPrice: number;
  profitPerUnit: number;
  totalProfit: number;
}

export interface ManualRevenueEntry {
  id: string;
  amount: number;
  currency: string;
  saleDate: string;
  paymentMethod: ManualRevenuePaymentMethod;
  referenceNumber?: string;
  customerName?: string;
  customerPhone?: string;
  description: string;
  notes?: string;
  items?: ManualRevenueItemSnapshot[];
  totalProfit?: number;
  status: ManualRevenueStatus;
  createdBy: string | ManualRevenueActor;
  updatedBy?: string | ManualRevenueActor | null;
  voidedBy?: string | ManualRevenueActor | null;
  voidedAt?: string | null;
  voidReason?: string;
  idempotencyKey: string;
  auditTrail: ManualRevenueAuditEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface ManualRevenueListParams {
  page?: number;
  limit?: number;
  startDate?: string;
  endDate?: string;
  paymentMethod?: ManualRevenuePaymentMethod | "ALL";
  status?: ManualRevenueStatus | "ALL";
}

export interface ManualRevenueListResponse {
  entries: ManualRevenueEntry[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  totals: {
    activeTotalAmount: number;
    activeCount: number;
  };
}

export interface CreateManualRevenuePayload {
  amount: number;
  saleDate?: string;
  paymentMethod: ManualRevenuePaymentMethod;
  referenceNumber?: string;
  customerName?: string;
  customerPhone?: string;
  description: string;
  notes?: string;
  items?: ManualRevenueItemInput[];
  idempotencyKey: string;
}

export interface CorrectManualRevenuePayload {
  amount?: number;
  saleDate?: string;
  paymentMethod?: ManualRevenuePaymentMethod;
  referenceNumber?: string;
  customerName?: string;
  customerPhone?: string;
  description?: string;
  notes?: string;
  items?: ManualRevenueItemInput[];
  reason: string;
}

export interface VoidManualRevenuePayload {
  reason: string;
}

export type MaterialCategory =
  | "INGREDIENT"
  | "PACKAGING"
  | "CLEANING"
  | "KITCHEN_SUPPLY"
  | "OTHER";

export type MaterialUnit = "kg" | "g" | "L" | "ml" | "pcs" | "pack" | "box";

export type MaterialMovementType =
  | "PURCHASE"
  | "CONSUMPTION"
  | "WASTAGE"
  | "ADJUSTMENT"
  | "RETURN"
  | "VOID_REVERSAL";

export interface MaterialItem {
  id: string;
  name: string;
  category: MaterialCategory;
  unit: MaterialUnit;
  currentStock: number;
  totalPurchasedQty: number;
  totalConsumedQty: number;
  totalWastageQty: number;
  totalPurchasedValue: number;
  avgUnitCost: number;
  minStockThreshold: number;
  stockValuation: number;
  isLowStock: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialListResponse {
  materials: MaterialItem[];
  summary: {
    totalActiveMaterials: number;
    lowStockCount: number;
    totalStockValuation: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface MaterialStockLog {
  id: string;
  materialItem: string;
  movementType: MaterialMovementType;
  quantityChange: number;
  previousStock: number;
  newStock: number;
  unitCost: number;
  totalCost: number;
  movementDate: string;
  reason: string;
  referenceType: "MANUAL" | "PURCHASE" | "ADJUSTMENT";
  admin?: { name?: string; email?: string; role?: string } | string;
  createdAt: string;
}

export interface MaterialMovementsResponse {
  movements: MaterialStockLog[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  categoriesSupplied: string[];
  notes: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierListResponse {
  suppliers: Supplier[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface DashboardProfitProductRow {
  productId: string | null;
  productName: string;
  variantId: string | null;
  variantName: string;
  onlineQuantity: number;
  offlineQuantity: number;
  totalQuantity: number;
  onlineProfit: number;
  offlineProfit: number;
  totalProfit: number;
  avgProfitPerUnit: number;
}

export interface DashboardProfitResponse {
  period: string;
  startDate: string;
  endDate: string;
  accountingScopeNote: string;
  summary: {
    totalProfit: number;
    onlineProfit: number;
    offlineProfit: number;
    totalUnitsSold: number;
    onlineUnitsSold: number;
    offlineUnitsSold: number;
    deliveredOrdersCount: number;
    attributedOfflineSalesCount: number;
    unattributedOfflineSalesCount: number;
    partialRefunds: {
      orderCount: number;
      totalRefundAmount: number;
    };
  };
  products: DashboardProfitProductRow[];
}

export type PurchasePaymentStatus = "UNPAID" | "PARTIALLY_PAID" | "PAID";
export type PurchaseStatus = "ACTIVE" | "VOIDED";
export type OutflowPaymentMethod = "CASH" | "UPI" | "BANK_TRANSFER" | "CARD";

export interface PurchaseAuditEvent {
  action: "CREATED" | "CORRECTED" | "VOIDED" | "PAYMENT_RECORDED" | "PAYMENT_VOIDED";
  actor?: { name?: string; email?: string; role?: string } | string;
  timestamp: string;
  reason?: string;
  previousValues?: Record<string, unknown> | null;
}

export interface Purchase {
  id: string;
  itemName: string;
  materialItem?: { id?: string; _id?: string; name: string; unit: MaterialUnit; isActive?: boolean; currentStock?: number; avgUnitCost?: number } | string | null;
  category: MaterialCategory;
  quantity: number;
  unit: MaterialUnit;
  unitPrice: number;
  totalAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  paymentStatus: PurchasePaymentStatus;
  purchaseDate: string;
  supplier?: { id?: string; _id?: string; name: string; phone?: string; email?: string; isActive?: boolean } | string | null;
  supplierNameSnapshot: string;
  receiptUrl: string;
  notes: string;
  stockLogId?: string | null;
  status: PurchaseStatus;
  auditTrail?: PurchaseAuditEvent[];
  voidedAt?: string | null;
  voidReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OutflowPayment {
  id: string;
  referenceType: "PURCHASE";
  referenceId: string;
  amount: number;
  paymentMethod: OutflowPaymentMethod;
  paymentDate: string;
  referenceNumber: string;
  notes: string;
  status: "ACTIVE" | "VOIDED";
  createdBy?: { name?: string; email?: string } | string;
  voidedBy?: { name?: string; email?: string } | string | null;
  voidedAt?: string | null;
  voidReason?: string;
  createdAt: string;
}

export interface PurchaseListResponse {
  purchases: Purchase[];
  summary: {
    totalCount: number;
    totalAmount: number;
    totalPaidAmount: number;
    totalOutstandingAmount: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface PurchaseDetailResponse {
  purchase: Purchase;
  payments: OutflowPayment[];
}

export type ExpenseCategory =
  | "DIGITAL_MARKETING"
  | "OFFLINE_MARKETING"
  | "UTILITIES"
  | "TRANSPORTATION"
  | "KITCHEN_OPERATIONS"
  | "SALARIES_LABOUR"
  | "SOFTWARE_SUBSCRIPTIONS"
  | "ADMINISTRATIVE"
  | "MISCELLANEOUS";

export type ExpenseStatus = "ACTIVE" | "VOIDED";

export interface Expense {
  id: string;
  expenseNumber: string;
  title: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  amountPaise: number;
  paidAmount: number;
  paidAmountPaise: number;
  remainingAmount: number;
  remainingAmountPaise: number;
  paymentStatus: PurchasePaymentStatus;
  expenseDate: string;
  vendorName: string;
  supplierId?: { id?: string; _id?: string; name: string; phone?: string; email?: string; isActive?: boolean } | string | null;
  supplierNameSnapshot: string;
  receiptUrl: string;
  notes: string;
  status: ExpenseStatus;
  auditTrail?: PurchaseAuditEvent[];
  voidedAt?: string | null;
  voidReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseListResponse {
  expenses: Expense[];
  summary: {
    totalCount: number;
    totalAmount: number;
    totalPaidAmount: number;
    totalOutstandingAmount: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ExpenseDetailResponse {
  expense: Expense;
  payments: OutflowPayment[];
}
