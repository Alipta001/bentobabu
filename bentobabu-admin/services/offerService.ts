import adminApiClient from "@/api/axios/axios";
import { ADMIN_API_ENDPOINTS } from "@/api/endPoints/endPoints";
import { AdminOffer, OfferDashboardStats } from "@/types";

export interface OfferListParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  offerType?: string;
  applicationMode?: string;
}

export interface OfferListResponse {
  offers: AdminOffer[];
  total: number;
  page: number;
  totalPages: number;
  stats: OfferDashboardStats;
}

export const offerService = {
  async list(params: OfferListParams = {}): Promise<OfferListResponse> {
    const res = await adminApiClient.get<{
      success: boolean;
      data: AdminOffer[];
      total: number;
      page: number;
      totalPages: number;
      stats: OfferDashboardStats;
    }>(ADMIN_API_ENDPOINTS.OFFERS.LIST, { params });

    return {
      offers: Array.isArray(res.data?.data) ? res.data.data : [],
      total: res.data?.total ?? 0,
      page: res.data?.page ?? 1,
      totalPages: res.data?.totalPages ?? 1,
      stats: res.data?.stats ?? {
        totalOffers: 0,
        activeOffers: 0,
        scheduledOffers: 0,
        expiredOffers: 0,
        totalRedemptions: 0,
        totalDiscountGiven: 0,
      },
    };
  },

  async create(payload: Record<string, unknown>): Promise<AdminOffer> {
    const res = await adminApiClient.post<{ success: boolean; data: AdminOffer }>(
      ADMIN_API_ENDPOINTS.OFFERS.CREATE,
      payload
    );
    return res.data.data;
  },

  async update(id: string, payload: Record<string, unknown>): Promise<AdminOffer> {
    const res = await adminApiClient.patch<{ success: boolean; data: AdminOffer }>(
      ADMIN_API_ENDPOINTS.OFFERS.UPDATE(id),
      payload
    );
    return res.data.data;
  },

  async toggleStatus(id: string, isActive: boolean): Promise<AdminOffer> {
    const res = await adminApiClient.patch<{ success: boolean; data: AdminOffer }>(
      ADMIN_API_ENDPOINTS.OFFERS.UPDATE_STATUS(id),
      { isActive }
    );
    return res.data.data;
  },

  async duplicate(id: string): Promise<AdminOffer> {
    const res = await adminApiClient.post<{ success: boolean; data: AdminOffer }>(
      ADMIN_API_ENDPOINTS.OFFERS.DUPLICATE(id)
    );
    return res.data.data;
  },

  async remove(id: string): Promise<void> {
    await adminApiClient.delete(ADMIN_API_ENDPOINTS.OFFERS.DELETE(id));
  },
};
