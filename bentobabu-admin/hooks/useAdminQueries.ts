import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { isDefinitiveAuthError, isTransientAuthError, isTransientAuthPaused } from "@/api/axios/axios";
import { useAdminAuth } from "@/context/AdminAuthContext";
import { analyticsService, AnalyticsFilterParams } from "@/services/analyticsService";
import { serviceExpansionService, ExpansionFilterParams } from "@/services/serviceExpansionService";
import { orderService } from "@/services/orderService";
import { productService } from "@/services/productService";
import { categoryService } from "@/services/categoryService";
import { inventoryService, StockAdjustmentPayload } from "@/services/inventoryService";
import { menuService } from "@/services/menuService";
import { customerService } from "@/services/customerService";
import { userService, CreateStaffPayload } from "@/services/userService";
import { revenueService } from "@/services/revenueService";
import { manualRevenueService } from "@/services/manualRevenueService";
import { paymentService } from "@/services/paymentService";
import { couponService } from "@/services/couponService";
import { deliveryService } from "@/services/deliveryService";
import { reviewService } from "@/services/reviewService";
import { settingsService } from "@/services/settingsService";
import { notificationService } from "@/services/notificationService";
import { mediaService, VideoUploadProgressCallback } from "@/services/mediaService";
import { videoService, CreateVideoPayload } from "@/services/videoService";
import {
  deliveryOperationsService,
  GetPartnersParams,
  AccountStatus,
} from "@/services/deliveryOperationsService";
import { cancellationService, CancellationFilterParams } from "@/services/cancellationService";
import { OrderStatus, Product, Category, Coupon, BusinessSettings, ProductVideo, VideoContent } from "@/types";

// ==========================================
// DASHBOARD & ANALYTICS
// ==========================================

function useAdminQueryReady(): boolean {
  const { status, admin } = useAdminAuth();
  return status === "authenticated" && Boolean(admin && ["ADMIN", "KITCHEN"].includes(admin.role));
}

function shouldRetryAdminQuery(failureCount: number, error: unknown): boolean {
  if (isDefinitiveAuthError(error) || isTransientAuthError(error)) {
    return false;
  }
  return failureCount < 1;
}

export function createAuthAwareRefetchInterval(intervalMs: number) {
  return (query: any) => {
    if (isTransientAuthPaused()) {
      return Math.max(intervalMs, 30000);
    }
    if (query?.state?.error) {
      return (query.state.error as any)?.isTransientAuthError ? Math.max(intervalMs, 30000) : false;
    }
    return intervalMs;
  };
}

export function useKPISummary() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "kpis"],
    queryFn: () => analyticsService.getKPISummary(),
    refetchInterval: createAuthAwareRefetchInterval(15000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useRevenueAnalytics(period: string = "30d") {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "revenueAnalytics", period],
    queryFn: () => analyticsService.getRevenueAnalytics(period),
    staleTime: 60 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardProfit(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "profit", params],
    queryFn: () => analyticsService.getProfit(params),
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardSummary(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "summary", params],
    queryFn: () => analyticsService.getDashboardSummary(params),
    staleTime: 30 * 1000,
    refetchInterval: createAuthAwareRefetchInterval(30000),
    refetchOnWindowFocus: false,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardOverview(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "overview", params],
    queryFn: () => analyticsService.getOverview(params),
    staleTime: 30 * 1000,
    refetchInterval: createAuthAwareRefetchInterval(30000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardRevenue(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "revenue", params],
    queryFn: () => analyticsService.getRevenue(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardOrders(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "orders", params],
    queryFn: () => analyticsService.getOrders(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardProducts(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "products", params],
    queryFn: () => analyticsService.getProducts(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardCustomers(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "customers", params],
    queryFn: () => analyticsService.getCustomers(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardLocations(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "locations", params],
    queryFn: () => analyticsService.getLocations(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardPayments(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "payments", params],
    queryFn: () => analyticsService.getPayments(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardDelivery(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "delivery", params],
    queryFn: () => analyticsService.getDelivery(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useDashboardPeakHours(params?: AnalyticsFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dashboard", "peakHours", params],
    queryFn: () => analyticsService.getPeakHours(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useServiceExpansionSummary(periodDays: number = 30) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "serviceExpansion", "summary", periodDays],
    queryFn: () => serviceExpansionService.getSummary(periodDays),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useServiceExpansionLocations(params?: ExpansionFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "serviceExpansion", "locations", params],
    queryFn: () => serviceExpansionService.getLocations(params),
    staleTime: 15 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

// ==========================================
// ORDERS & OPERATIONS
// ==========================================

export function useAdminOrders(params?: { status?: string; search?: string }) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "orders", params],
    queryFn: () => orderService.getAll(params),
    refetchInterval: createAuthAwareRefetchInterval(12000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useAdminOrdersWithSummary(params?: {
  status?: string;
  search?: string;
  deliveryDateFilter?: string;
  deliveryDate?: string;
  deliverySlotKey?: string;
  page?: number;
  limit?: number;
}) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "orders", "summary", params],
    queryFn: () => orderService.getAllWithSummary(params),
    refetchInterval: createAuthAwareRefetchInterval(12000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useAcknowledgePreparation() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => orderService.acknowledgePreparation(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
    },
  });
}

export function useAdminReminderSettings() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "delivery", "reminderSettings"],
    queryFn: () => deliveryService.getReminderSettings(),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useUpdateReminderSettings() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reminderMinutes: Record<string, number>) =>
      deliveryService.updateReminderSettings(reminderMinutes),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "delivery", "reminderSettings"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
    },
  });
}

export function useAdminOrder(id: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "orders", id],
    queryFn: () => orderService.getById(id),
    enabled: isAuthReady && Boolean(!!id),
    retry: shouldRetryAdminQuery,
  });
}

export function useUpdateOrderStatus() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, note }: { id: string; status: OrderStatus | string; note?: string }) =>
      orderService.updateStatus(id, status, note),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "kpis"] });
    },
  });
}

export function useAssignDeliveryPartner() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, deliveryPartnerId }: { orderId: string; deliveryPartnerId: string }) =>
      orderService.assignDeliveryPartner(orderId, deliveryPartnerId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
    },
  });
}

export function useOrderHistory(orderId: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "orderHistory", orderId],
    queryFn: () => orderService.getOrderHistory(orderId),
    enabled: isAuthReady && Boolean(!!orderId),
    retry: shouldRetryAdminQuery,
  });
}

// ==========================================
// PRODUCTS
// ==========================================

export function useAdminProducts(params?: { categoryId?: string; search?: string }) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "products", params],
    queryFn: () => productService.getAll(params),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateProduct() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Omit<Product, "id" | "createdAt">) => productService.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "kpis"] });
    },
  });
}

export function useUpdateProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Product> }) =>
      productService.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "kpis"] });
    },
  });
}

export function useDeleteProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => productService.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "kpis"] });
    },
  });
}

export function useToggleProductAvailability() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isAvailable }: { id: string; isAvailable: boolean }) => {
      return productService.toggleAvailability(id, isAvailable);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "menu"] });
    },
  });
}

export function useToggleProductStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => {
      return productService.toggleStatus(id, isActive);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "menu"] });
    },
  });
}

export function useReorderProducts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderedIds: string[]) => productService.reorder(orderedIds),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });
}

// ==========================================
// CATEGORIES
// ==========================================

export function useAdminCategories() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "categories"],
    queryFn: () => categoryService.getAll(),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateCategory() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Omit<Category, "id">) => categoryService.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "categories"] });
    },
  });
}

export function useToggleCategoryStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      categoryService.toggleStatus(id, isActive),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "categories"] });
    },
  });
}

export function useDeleteCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => categoryService.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "categories"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["categories"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
    },
  });
}

// ==========================================
// INVENTORY
// ==========================================

export function useAdjustStock() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: StockAdjustmentPayload) => inventoryService.adjustStock(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "kpis"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory"] });
    },
  });
}

export function useInventoryHistory(productId: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "inventoryHistory", productId],
    queryFn: () => inventoryService.getHistory(productId),
    enabled: isAuthReady && Boolean(!!productId),
    retry: shouldRetryAdminQuery,
  });
}

export function useDailyInventory(serviceDate?: string, status?: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dailyInventory", serviceDate, status],
    queryFn: () => inventoryService.getDaily({ serviceDate, status }),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useSetDailyCapacity() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      productId: string;
      capacity: number;
      serviceDate?: string;
      reason?: string;
    }) => inventoryService.setDailyCapacity(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyInventory"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "kpis"] });
    },
  });
}

export function useDailyRestock() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      productId: string;
      additionalQuantity: number;
      serviceDate?: string;
      note?: string;
    }) => inventoryService.restockDaily(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyInventory"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "kpis"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyRestockHistory"] });
    },
  });
}

export function useToggleDailyAvailability() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      productId: string;
      isManuallyDisabled: boolean;
      serviceDate?: string;
      reason?: string;
    }) => inventoryService.toggleDailyAvailability(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyInventory"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });
}

export function useDailyRestockHistory(productId: string, serviceDate?: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dailyRestockHistory", productId, serviceDate],
    queryFn: () => inventoryService.getDailyRestockHistory(productId, serviceDate),
    enabled: isAuthReady && Boolean(!!productId),
    retry: shouldRetryAdminQuery,
  });
}

// ==========================================
// ==========================================
// DAILY & WEEKLY MENU SCHEDULING
// ==========================================

export function useDailyMenu(date?: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "dailyMenu", date],
    queryFn: () => menuService.getDailyMenu(date),
    staleTime: 0,
    refetchOnMount: "always",
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useToggleDailyMenuItem() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { date: string; productId: string; isAvailable: boolean }) =>
      menuService.toggleDailyItem(payload),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(["admin", "dailyMenu", variables.date], data);
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "weeklyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });
}

export function useSaveDailyMenu() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      date: string;
      items: Array<{ product: string; isAvailable: boolean }>;
      isPublished?: boolean;
      notes?: string;
    }) => menuService.saveDailyMenu(payload),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(["admin", "dailyMenu", variables.date], data);
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyMenu", variables.date] });
      queryClient.invalidateQueries({ queryKey: ["admin", "weeklyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });
}

export function useContinueYesterday() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (targetDate: string) => menuService.continueYesterday(targetDate),
    onSuccess: (_, targetDate) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyMenu", targetDate] });
      queryClient.invalidateQueries({ queryKey: ["admin", "weeklyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });
}

export function useWeeklyMenu(startDate?: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "weeklyMenu", startDate],
    queryFn: () => menuService.getWeeklyMenu(startDate),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useSaveWeeklyMenu() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      days: Array<{
        date: string;
        items: Array<{ product: string; isAvailable: boolean }>;
        isPublished?: boolean;
      }>;
    }) => menuService.saveWeeklyMenu(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "weeklyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });
}

export function useApplyWeekAll() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { sourceDate: string; targetDates: string[] }) =>
      menuService.applyWeekAll(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "dailyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "weeklyMenu"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });
}

// ==========================================
// CUSTOMERS & STAFF
// ==========================================

export function useAdminCustomers(search?: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "customers", search],
    queryFn: () => customerService.getAll(search),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useToggleBlockCustomer() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isBlocked }: { id: string; isBlocked?: boolean }) =>
      customerService.toggleBlock(id, isBlocked),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "customers"] });
    },
  });
}

export function useAdminStaff(role?: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "staff", role],
    queryFn: () => userService.getStaff(role),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateStaff() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateStaffPayload) => userService.createStaff(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "staff"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryPartners"] });
    },
  });
}

export function useDeliveryPartners() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "deliveryPartners"],
    queryFn: () => userService.getDeliveryPartners(),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

// ==========================================
// REVENUE & PAYMENTS
// ==========================================

export function useRevenueSummary(period: string = "30d") {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "revenueSummary", period],
    queryFn: () => revenueService.getSummary(period),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useAdminPayments() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "payments"],
    queryFn: () => paymentService.getAll(),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

// ==========================================
// COUPONS
// ==========================================

export function useAdminCoupons() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "coupons"],
    queryFn: () => couponService.getAll(),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateCoupon() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Omit<Coupon, "id" | "usageCount">) => couponService.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "coupons"] });
    },
  });
}

export function useToggleCoupon() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (param: string | { id: string; isActive?: boolean }) => {
      const id = typeof param === "string" ? param : param.id;
      const isActive = typeof param === "string" ? undefined : param.isActive;
      return couponService.toggleActive(id, isActive);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "coupons"] });
    },
  });
}

export function useDeleteCoupon() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => couponService.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "coupons"] });
    },
  });
}

// ==========================================
// DELIVERY ZONES & SLOTS
// ==========================================

export function useAdminDeliveryZones() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "deliveryZones"],
    queryFn: () => deliveryService.getZones(),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateDeliveryZone() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      name: string;
      pincodes: string[];
      deliveryCharge?: number;
      freeDeliveryThreshold?: number;
      minimumOrderAmount?: number;
      estimatedDeliveryMinutes?: number;
    }) => deliveryService.createZone(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryZones"] });
    },
  });
}

export function useUpdateDeliveryZone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: {
        name?: string;
        pincodes?: string[];
        deliveryCharge?: number;
        freeDeliveryThreshold?: number;
        minimumOrderAmount?: number;
        estimatedDeliveryMinutes?: number;
        isActive?: boolean;
      };
    }) => deliveryService.updateZone(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryZones"] });
    },
  });
}

export function useDeleteDeliveryZone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deliveryService.deleteZone(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryZones"] });
    },
  });
}

export function useToggleDeliveryZone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isServiceable }: { id: string; isServiceable?: boolean }) =>
      deliveryService.toggleZone(id, isServiceable),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryZones"] });
    },
  });
}

export function useAdminDeliverySlots(params?: { date?: string; isActive?: boolean }) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "deliverySlots", params],
    queryFn: () => deliveryService.getSlots(params),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateDeliverySlot() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      date: string;
      label: string;
      startTime: string;
      endTime: string;
      capacity?: number;
    }) => deliveryService.createSlot(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliverySlots"] });
    },
  });
}

export function useToggleDeliverySlot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive?: boolean }) =>
      deliveryService.toggleSlot(id, isActive),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliverySlots"] });
    },
  });
}

export function useDeleteDeliverySlot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deliveryService.deleteSlot(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliverySlots"] });
    },
  });
}

// Weekly Recurring Schedules Hooks
export function useAdminWeeklySchedules() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "deliveryWeeklySchedules"],
    queryFn: () => deliveryService.getWeeklySchedules(),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useUpdateWeeklySchedule() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      dayOfWeek,
      data,
    }: {
      dayOfWeek: number;
      data: { isDeliveryEnabled?: boolean; slots: any[] };
    }) => deliveryService.updateWeeklySchedule(dayOfWeek, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryWeeklySchedules"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "deliverySlots"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryDateSchedule"] });
    },
  });
}

export function useCopyWeeklySchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ fromDay, toDays }: { fromDay: number; toDays: number[] }) =>
      deliveryService.copyWeeklySchedule(fromDay, toDays),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryWeeklySchedules"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "deliverySlots"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryDateSchedule"] });
    },
  });
}

// Date-Specific Schedules Hooks
export function useAdminDateSchedule(date: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "deliveryDateSchedule", date],
    queryFn: () => deliveryService.getDateSchedule(date),
    enabled: isAuthReady && Boolean(Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date))),
    retry: shouldRetryAdminQuery,
  });
}

export function useUpdateDateSchedule() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      date,
      data,
    }: {
      date: string;
      data: {
        isClosed?: boolean;
        closureReason?: string;
        overrideMode?: "INHERIT" | "REPLACE" | "ADDITIVE";
        disabledSlotKeys?: string[];
        slotOverrides?: any[];
        customSlots?: any[];
      };
    }) => deliveryService.updateDateSchedule(date, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryDateSchedule", variables.date] });
      queryClient.invalidateQueries({ queryKey: ["admin", "deliverySlots"] });
    },
  });
}

export function useRestoreWeeklySchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (date: string) => deliveryService.restoreWeeklySchedule(date),
    onSuccess: (_, date) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryDateSchedule", date] });
      queryClient.invalidateQueries({ queryKey: ["admin", "deliverySlots"] });
    },
  });
}

// ==========================================
// REVIEWS
// ==========================================

export function useAdminReviews(params?: {
  page?: number;
  limit?: number;
  rating?: string;
  status?: string;
  search?: string;
  productId?: string;
}) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "reviews", params],
    queryFn: () => reviewService.getAll(params),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useAdminReviewStats() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "reviews", "stats"],
    queryFn: () => reviewService.getStats(),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useUpdateReviewStatus() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      status,
      moderationNote,
    }: {
      id: string;
      status: import("@/types").ReviewStatus;
      moderationNote?: string;
    }) => reviewService.updateStatus(id, status, moderationNote),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "reviews"] });
    },
  });
}

export function useToggleReviewApproval() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isApproved }: { id: string; isApproved: boolean }) =>
      reviewService.toggleApproval(id, isApproved),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "reviews"] });
    },
  });
}

export function useDeleteReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => reviewService.deleteReview(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "reviews"] });
    },
  });
}

// ==========================================
// SETTINGS
// ==========================================

export function useAdminSettings() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "settings"],
    queryFn: () => settingsService.getSettings(),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useUpdateSettings() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<BusinessSettings>) => settingsService.updateSettings(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
    },
  });
}

// ==========================================
// NOTIFICATIONS MONITORING
// ==========================================

export function useAdminNotifications(params?: {
  channel?: string;
  status?: string;
  eventType?: string;
  page?: number;
  limit?: number;
}) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "notifications", params],
    queryFn: () => notificationService.getNotifications(params),
    refetchInterval: createAuthAwareRefetchInterval(15000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useNotificationStats() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "notificationStats"],
    queryFn: () => notificationService.getStats(),
    refetchInterval: createAuthAwareRefetchInterval(20000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useRetryNotification() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => notificationService.retry(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "notifications"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "notificationStats"] });
    },
  });
}

// ==========================================
// MEDIA STORAGE & MANAGEMENT
// ==========================================

export function useMediaUsage() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "mediaUsage"],
    queryFn: () => mediaService.getUsage(),
    refetchInterval: createAuthAwareRefetchInterval(30000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useMediaList(params?: {
  provider?: string;
  mediaType?: string;
  productId?: string;
  categoryId?: string;
  page?: number;
  limit?: number;
}) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "mediaList", params],
    queryFn: () => mediaService.listMedia(params),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useUploadImage() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      file,
      folder,
      productId,
      categoryId,
    }: {
      file: File;
      folder?: string;
      productId?: string;
      categoryId?: string;
    }) => mediaService.uploadImage(file, folder, productId, categoryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "mediaList"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "mediaUsage"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "categories"] });
    },
  });
}

export function useDeleteImage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mediaService.deleteImage(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "mediaList"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "mediaUsage"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "categories"] });
    },
  });
}

export function useUploadVideo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      file: File;
      productId?: string;
      posterUrl?: string;
      durationSeconds?: number;
      onProgress?: VideoUploadProgressCallback;
    }) => mediaService.uploadVideoWithProgress(params),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "mediaList"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "mediaUsage"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });
}

export function useDeleteVideo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mediaService.deleteVideo(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "mediaList"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "mediaUsage"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });
}

// ==========================================
// VIDEO CONTENT MANAGEMENT
// ==========================================

export function useAdminVideos(params?: {
  status?: string;
  category?: string;
  contentType?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "videos", params],
    queryFn: () => videoService.getAll(params),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useAdminVideo(id: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "videos", id],
    queryFn: () => videoService.getById(id),
    enabled: isAuthReady && Boolean(!!id),
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateVideo() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateVideoPayload) => videoService.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "videos"] });
    },
  });
}

export function useUpdateVideo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<CreateVideoPayload> }) =>
      videoService.update(id, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "videos"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "videos", variables.id] });
    },
  });
}

export function useDeleteVideoContent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => videoService.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "videos"] });
    },
  });
}

export function useUpdateVideoStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: "DRAFT" | "PUBLISHED" | "ARCHIVED" }) =>
      videoService.updateStatus(id, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "videos"] });
    },
  });
}

// ==========================================
// DELIVERY OPERATIONS & LIVE LOCATION MONITORING
// ==========================================

export function useDeliveryOperationsOverview() {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "deliveryOperations", "overview"],
    queryFn: () => deliveryOperationsService.getOverview(),
    refetchInterval: createAuthAwareRefetchInterval(8000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useMonitoredPartners(params?: GetPartnersParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "deliveryOperations", "partners", params],
    queryFn: () => deliveryOperationsService.getPartners(params),
    refetchInterval: createAuthAwareRefetchInterval(8000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useMonitoredPartnerDetail(id: string | null) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "deliveryOperations", "partnerDetail", id],
    queryFn: () => (id ? deliveryOperationsService.getPartnerDetail(id) : null),
    enabled: isAuthReady && Boolean(!!id),
    refetchInterval: createAuthAwareRefetchInterval(10000),
    retry: shouldRetryAdminQuery,
  });
}

export function useUpdatePartnerStatus() {
  const isAuthReady = useAdminQueryReady();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      accountStatus,
      reason,
    }: {
      id: string;
      accountStatus: "ACTIVE" | "SUSPENDED";
      reason?: string;
    }) => deliveryOperationsService.updatePartnerStatus(id, accountStatus, reason),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "deliveryOperations"] });
      queryClient.invalidateQueries({
        queryKey: ["admin", "deliveryOperations", "partnerDetail", variables.id],
      });
    },
  });
}

// ==========================================
// CANCELLATION REQUESTS
// ==========================================

export function useAdminCancellationRequests(params?: CancellationFilterParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "cancellationRequests", params],
    queryFn: () => cancellationService.getAll(params),
    refetchInterval: createAuthAwareRefetchInterval(15000),
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useApproveCancellationRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => cancellationService.approve(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "cancellationRequests"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "kpis"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] });
    },
  });
}

export function useRejectCancellationRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, rejectionReason }: { id: string; rejectionReason: string }) =>
      cancellationService.reject(id, rejectionReason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "cancellationRequests"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
    },
  });
}

export function useRetryRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => cancellationService.retryRefund(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "cancellationRequests"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
    },
  });
}

// ==========================================
// MANUAL OFFLINE REVENUE HOOKS
// ==========================================

export function useManualRevenueEntries(params?: import("@/types").ManualRevenueListParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "manualRevenue", params],
    queryFn: () => manualRevenueService.list(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

function invalidateManualAndDashboardRevenue(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ["admin", "manualRevenue"] });
  queryClient.invalidateQueries({ queryKey: ["admin", "dashboard", "summary"] });
  queryClient.invalidateQueries({ queryKey: ["admin", "dashboard", "revenue"] });
  queryClient.invalidateQueries({ queryKey: ["admin", "dashboard", "overview"] });
  queryClient.invalidateQueries({ queryKey: ["admin", "dashboard", "profit"] });
  queryClient.invalidateQueries({ queryKey: ["admin", "revenueSummary"] });
  queryClient.invalidateQueries({ queryKey: ["admin", "revenueAnalytics"] });
  queryClient.invalidateQueries({ queryKey: ["admin", "kpis"] });
}

export function useCreateManualRevenue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: import("@/types").CreateManualRevenuePayload) =>
      manualRevenueService.create(payload),
    onSuccess: () => {
      invalidateManualAndDashboardRevenue(queryClient);
    },
  });
}

export function useCorrectManualRevenue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: import("@/types").CorrectManualRevenuePayload;
    }) => manualRevenueService.correct(id, payload),
    onSuccess: () => {
      invalidateManualAndDashboardRevenue(queryClient);
    },
  });
}

export function useVoidManualRevenue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: import("@/types").VoidManualRevenuePayload;
    }) => manualRevenueService.voidEntry(id, payload),
    onSuccess: () => {
      invalidateManualAndDashboardRevenue(queryClient);
    },
  });
}
