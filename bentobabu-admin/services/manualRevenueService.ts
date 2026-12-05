import adminApiClient from "@/api/axios/axios";
import { ADMIN_API_ENDPOINTS } from "@/api/endPoints/endPoints";
import {
  ManualRevenueEntry,
  ManualRevenueListParams,
  ManualRevenueListResponse,
  CreateManualRevenuePayload,
  CorrectManualRevenuePayload,
  VoidManualRevenuePayload,
} from "@/types";

export const manualRevenueService = {
  async list(params?: ManualRevenueListParams): Promise<ManualRevenueListResponse> {
    const res = await adminApiClient.get<{
      success: boolean;
      data: ManualRevenueListResponse;
    }>(ADMIN_API_ENDPOINTS.MANUAL_REVENUE.LIST, { params });

    return res.data.data;
  },

  async create(
    payload: CreateManualRevenuePayload
  ): Promise<{ entry: ManualRevenueEntry; duplicate?: boolean }> {
    const res = await adminApiClient.post<{
      success: boolean;
      duplicate?: boolean;
      data: ManualRevenueEntry;
    }>(ADMIN_API_ENDPOINTS.MANUAL_REVENUE.CREATE, payload);

    return {
      entry: res.data.data,
      duplicate: res.data.duplicate,
    };
  },

  async correct(
    id: string,
    payload: CorrectManualRevenuePayload
  ): Promise<ManualRevenueEntry> {
    const res = await adminApiClient.patch<{
      success: boolean;
      data: ManualRevenueEntry;
    }>(ADMIN_API_ENDPOINTS.MANUAL_REVENUE.CORRECT(id), payload);

    return res.data.data;
  },

  async voidEntry(
    id: string,
    payload: VoidManualRevenuePayload
  ): Promise<ManualRevenueEntry> {
    const res = await adminApiClient.post<{
      success: boolean;
      data: ManualRevenueEntry;
    }>(ADMIN_API_ENDPOINTS.MANUAL_REVENUE.VOID(id), payload);

    return res.data.data;
  },
};
