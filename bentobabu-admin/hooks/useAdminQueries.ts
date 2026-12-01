import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { isTransientAuthPaused } from "@/api/axios/axios";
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
  return useQuery({
    queryKey: ["admin", "kpis"],
    queryFn: () => analyticsService.getKPISummary(),
    refetchInterval: createAuthAwareRefetchInterval(15000),
  });
}

export function useRevenueAnalytics(period: string = "30d") {
  return useQuery({
    queryKey: ["admin", "revenueAnalytics", period],
    queryFn: () => analyticsService.getRevenueAnalytics(period),
    staleTime: 60 * 1000,
  });
}

export function useDashboardSummary(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "summary", params],
    queryFn: () => analyticsService.getDashboardSummary(params),
    staleTime: 30 * 1000,
    refetchInterval: createAuthAwareRefetchInterval(30000),
    refetchOnWindowFocus: false,
  });
}

export function useDashboardOverview(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "overview", params],
    queryFn: () => analyticsService.getOverview(params),
    staleTime: 30 * 1000,
    refetchInterval: createAuthAwareRefetchInterval(30000),
  });
}

export function useDashboardRevenue(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "revenue", params],
    queryFn: () => analyticsService.getRevenue(params),
    staleTime: 30 * 1000,
  });
}

export function useDashboardOrders(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "orders", params],
    queryFn: () => analyticsService.getOrders(params),
    staleTime: 30 * 1000,
  });
}

export function useDashboardProducts(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "products", params],
    queryFn: () => analyticsService.getProducts(params),
    staleTime: 30 * 1000,
  });
}

export function useDashboardCustomers(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "customers", params],
    queryFn: () => analyticsService.getCustomers(params),
    staleTime: 30 * 1000,
  });
}

export function useDashboardLocations(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "locations", params],
    queryFn: () => analyticsService.getLocations(params),
    staleTime: 30 * 1000,
  });
}

export function useDashboardPayments(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "payments", params],
    queryFn: () => analyticsService.getPayments(params),
    staleTime: 30 * 1000,
  });
}

export function useDashboardDelivery(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "delivery", params],
    queryFn: () => analyticsService.getDelivery(params),
    staleTime: 30 * 1000,
  });
}

export function useDashboardPeakHours(params?: AnalyticsFilterParams) {
  return useQuery({
    queryKey: ["admin", "dashboard", "peakHours", params],
    queryFn: () => analyticsService.getPeakHours(params),
    staleTime: 30 * 1000,
  });
}

export function useServiceExpansionSummary(periodDays: number = 30) {
  return useQuery({
    queryKey: ["admin", "serviceExpansion", "summary", periodDays],
    queryFn: () => serviceExpansionService.getSummary(periodDays),
    staleTime: 30 * 1000,
  });
}

export function useServiceExpansionLocations(params?: ExpansionFilterParams) {
  return useQuery({
    queryKey: ["admin", "serviceExpansion", "locations", params],
    queryFn: () => serviceExpansionService.getLocations(params),
    staleTime: 15 * 1000,
  });
}

// ==========================================
// ORDERS & OPERATIONS
// ==========================================

export function useAdminOrders(params?: { status?: string; search?: string }) {
  return useQuery({
    queryKey: ["admin", "orders", params],
    queryFn: () => orderService.getAll(params),
    refetchInterval: createAuthAwareRefetchInterval(12000),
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
  return useQuery({
    queryKey: ["admin", "orders", "summary", params],
    queryFn: () => orderService.getAllWithSummary(params),
    refetchInterval: createAuthAwareRefetchInterval(12000),
  });
}

export function useAcknowledgePreparation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => orderService.acknowledgePreparation(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
    },
  });
}

export function useAdminReminderSettings() {
  return useQuery({
    queryKey: ["admin", "delivery", "reminderSettings"],
    queryFn: () => deliveryService.getReminderSettings(),
  });
}

export function useUpdateReminderSettings() {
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
  return useQuery({
    queryKey: ["admin", "orders", id],
    queryFn: () => orderService.getById(id),
    enabled: !!id,
  });
}

export function useUpdateOrderStatus() {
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
  return useQuery({
    queryKey: ["admin", "orderHistory", orderId],
    queryFn: () => orderService.getOrderHistory(orderId),
    enabled: !!orderId,
  });
}

// ==========================================
// PRODUCTS
// ==========================================

export function useAdminProducts(params?: { categoryId?: string; search?: string }) {
  return useQuery({
    queryKey: ["admin", "products", params],
    queryFn: () => productService.getAll(params),
  });
}

export function useCreateProduct() {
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

// ==========================================
// CATEGORIES
// ==========================================

export function useAdminCategories() {
  return useQuery({
    queryKey: ["admin", "categories"],
    queryFn: () => categoryService.getAll(),
  });
}

export function useCreateCategory() {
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
  return useQuery({
    queryKey: ["admin", "inventoryHistory", productId],
    queryFn: () => inventoryService.getHistory(productId),
    enabled: !!productId,
  });
}

export function useDailyInventory(serviceDate?: string, status?: string) {
  return useQuery({
    queryKey: ["admin", "dailyInventory", serviceDate, status],
    queryFn: () => inventoryService.getDaily({ serviceDate, status }),
  });
}

export function useSetDailyCapacity() {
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
  return useQuery({
    queryKey: ["admin", "dailyRestockHistory", productId, serviceDate],
    queryFn: () => inventoryService.getDailyRestockHistory(productId, serviceDate),
    enabled: !!productId,
  });
}

// ==========================================
// ==========================================
// DAILY & WEEKLY MENU SCHEDULING
// ==========================================

export function useDailyMenu(date?: string) {
  return useQuery({
    queryKey: ["admin", "dailyMenu", date],
    queryFn: () => menuService.getDailyMenu(date),
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useToggleDailyMenuItem() {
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
  return useQuery({
    queryKey: ["admin", "weeklyMenu", startDate],
    queryFn: () => menuService.getWeeklyMenu(startDate),
  });
}

export function useSaveWeeklyMenu() {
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
  return useQuery({
    queryKey: ["admin", "customers", search],
    queryFn: () => customerService.getAll(search),
  });
}

export function useToggleBlockCustomer() {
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
  return useQuery({
    queryKey: ["admin", "staff", role],
    queryFn: () => userService.getStaff(role),
  });
}

export function useCreateStaff() {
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
  return useQuery({
    queryKey: ["admin", "deliveryPartners"],
    queryFn: () => userService.getDeliveryPartners(),
  });
}

// ==========================================
// REVENUE & PAYMENTS
// ==========================================

export function useRevenueSummary(period: string = "30d") {
  return useQuery({
    queryKey: ["admin", "revenueSummary", period],
    queryFn: () => revenueService.getSummary(period),
  });
}

export function useAdminPayments() {
  return useQuery({
    queryKey: ["admin", "payments"],
    queryFn: () => paymentService.getAll(),
  });
}

// ==========================================
// COUPONS
// ==========================================

export function useAdminCoupons() {
  return useQuery({
    queryKey: ["admin", "coupons"],
    queryFn: () => couponService.getAll(),
  });
}

export function useCreateCoupon() {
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
  return useQuery({
    queryKey: ["admin", "deliveryZones"],
    queryFn: () => deliveryService.getZones(),
  });
}

export function useCreateDeliveryZone() {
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
  return useQuery({
    queryKey: ["admin", "deliverySlots", params],
    queryFn: () => deliveryService.getSlots(params),
  });
}

export function useCreateDeliverySlot() {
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
  return useQuery({
    queryKey: ["admin", "deliveryWeeklySchedules"],
    queryFn: () => deliveryService.getWeeklySchedules(),
  });
}

export function useUpdateWeeklySchedule() {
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
  return useQuery({
    queryKey: ["admin", "deliveryDateSchedule", date],
    queryFn: () => deliveryService.getDateSchedule(date),
    enabled: Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date)),
  });
}

export function useUpdateDateSchedule() {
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
  return useQuery({
    queryKey: ["admin", "reviews", params],
    queryFn: () => reviewService.getAll(params),
  });
}

export function useAdminReviewStats() {
  return useQuery({
    queryKey: ["admin", "reviews", "stats"],
    queryFn: () => reviewService.getStats(),
  });
}

export function useUpdateReviewStatus() {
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
  return useQuery({
    queryKey: ["admin", "settings"],
    queryFn: () => settingsService.getSettings(),
  });
}

export function useUpdateSettings() {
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
  return useQuery({
    queryKey: ["admin", "notifications", params],
    queryFn: () => notificationService.getNotifications(params),
    refetchInterval: createAuthAwareRefetchInterval(15000),
  });
}

export function useNotificationStats() {
  return useQuery({
    queryKey: ["admin", "notificationStats"],
    queryFn: () => notificationService.getStats(),
    refetchInterval: createAuthAwareRefetchInterval(20000),
  });
}

export function useRetryNotification() {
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
  return useQuery({
    queryKey: ["admin", "mediaUsage"],
    queryFn: () => mediaService.getUsage(),
    refetchInterval: createAuthAwareRefetchInterval(30000),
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
  return useQuery({
    queryKey: ["admin", "mediaList", params],
    queryFn: () => mediaService.listMedia(params),
  });
}

export function useUploadImage() {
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
  return useQuery({
    queryKey: ["admin", "videos", params],
    queryFn: () => videoService.getAll(params),
  });
}

export function useAdminVideo(id: string) {
  return useQuery({
    queryKey: ["admin", "videos", id],
    queryFn: () => videoService.getById(id),
    enabled: !!id,
  });
}

export function useCreateVideo() {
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
  return useQuery({
    queryKey: ["admin", "deliveryOperations", "overview"],
    queryFn: () => deliveryOperationsService.getOverview(),
    refetchInterval: createAuthAwareRefetchInterval(8000),
  });
}

export function useMonitoredPartners(params?: GetPartnersParams) {
  return useQuery({
    queryKey: ["admin", "deliveryOperations", "partners", params],
    queryFn: () => deliveryOperationsService.getPartners(params),
    refetchInterval: createAuthAwareRefetchInterval(8000),
  });
}

export function useMonitoredPartnerDetail(id: string | null) {
  return useQuery({
    queryKey: ["admin", "deliveryOperations", "partnerDetail", id],
    queryFn: () => (id ? deliveryOperationsService.getPartnerDetail(id) : null),
    enabled: !!id,
    refetchInterval: createAuthAwareRefetchInterval(10000),
  });
}

export function useUpdatePartnerStatus() {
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
  return useQuery({
    queryKey: ["admin", "cancellationRequests", params],
    queryFn: () => cancellationService.getAll(params),
    refetchInterval: createAuthAwareRefetchInterval(15000),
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
