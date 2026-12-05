import adminApiClient from "@/api/axios/axios";
import { ADMIN_API_ENDPOINTS } from "@/api/endPoints/endPoints";

export interface RevenueSummary {
  grossSales: number;
  netSales: number;
  orderRevenue: number;
  manualRevenue: number;
  totalDiscounts: number;
  deliveryCharges: number;
  taxCollected: number;
  successfulCount: number;
  pendingCount: number;
  failedCount: number;
  refundedCount: number;
  avgOrderValue: number;
}

export const revenueService = {
  async getSummary(period: string = "30d"): Promise<RevenueSummary> {
    const [revRes, orderRes] = await Promise.all([
      adminApiClient.get<{
        success: boolean;
        data: {
          summary: {
            totalRevenue: number;
            orderRevenue?: number;
            manualRevenue?: number;
            totalPaidOrders: number;
            averageOrderValue: number;
            breakdown?: {
              discounts?: number;
              deliveryCharges?: number;
              taxes?: number;
              orderRevenue?: number;
              manualRevenue?: number;
            };
          };
        };
      }>(ADMIN_API_ENDPOINTS.DASHBOARD.REVENUE, { params: { period } }),
      adminApiClient.get<{
        success: boolean;
        data: {
          paymentStatusBreakdown?: Array<{ status: string; count: number }>;
        };
      }>(ADMIN_API_ENDPOINTS.DASHBOARD.ORDERS, { params: { period } }),
    ]);

    const s = revRes.data?.data?.summary || {
      totalRevenue: 0,
      totalPaidOrders: 0,
      averageOrderValue: 0,
    };

    const pBreakdown = orderRes.data?.data?.paymentStatusBreakdown || [];
    const getCount = (st: string) => pBreakdown.find((x) => x.status === st)?.count || 0;

    const grossSales = s.totalRevenue || 0;
    const manualRevenue = s.manualRevenue ?? s.breakdown?.manualRevenue ?? 0;
    const orderRevenue =
      s.orderRevenue ?? s.breakdown?.orderRevenue ?? Math.max(0, grossSales - manualRevenue);
    const deliveryCharges = s.breakdown?.deliveryCharges ?? 0;
    const totalDiscounts = s.breakdown?.discounts ?? 0;
    const taxCollected = s.breakdown?.taxes ?? Math.round(orderRevenue * 0.05);
    const netSales = Math.max(0, grossSales - deliveryCharges - taxCollected);

    return {
      grossSales,
      netSales,
      orderRevenue,
      manualRevenue,
      totalDiscounts,
      deliveryCharges,
      taxCollected,
      successfulCount: s.totalPaidOrders || getCount("PAID"),
      pendingCount: getCount("PENDING"),
      failedCount: getCount("FAILED"),
      refundedCount: getCount("REFUNDED"),
      avgOrderValue: s.averageOrderValue || 0,
    };
  },
};
