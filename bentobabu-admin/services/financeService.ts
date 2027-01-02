import adminApiClient from "@/api/axios/axios";
import { ADMIN_API_ENDPOINTS } from "@/api/endPoints/endPoints";
import {
  DateRangePreset,
  Expense,
  ExpenseCategory,
  ExpenseDetailResponse,
  ExpenseListResponse,
  ExpenseStatus,
  MaterialCategory,
  MaterialItem,
  MaterialListResponse,
  MaterialMovementsResponse,
  MaterialUnit,
  OutflowPayment,
  OutflowPaymentMethod,
  Purchase,
  PurchaseDetailResponse,
  PurchaseListResponse,
  PurchasePaymentStatus,
  PurchaseStatus,
  Supplier,
  SupplierListResponse,
} from "@/types";

export interface MaterialListParams {
  page?: number;
  limit?: number;
  search?: string;
  category?: MaterialCategory | "ALL";
  isActive?: "true" | "false" | "all";
  lowStock?: "true";
}

export interface CreateMaterialPayload {
  name: string;
  category: MaterialCategory;
  unit: MaterialUnit;
  minStockThreshold?: number;
  initialStock?: number;
}

export interface UpdateMaterialPayload {
  name?: string;
  category?: MaterialCategory;
  unit?: MaterialUnit;
  minStockThreshold?: number;
}

export interface MaterialMovementPayload {
  quantity: number;
  reason: string;
  movementDate?: string;
  adjustmentType?: "ADD" | "REMOVE" | "SET";
  idempotencyKey: string;
}

export interface SupplierListParams {
  page?: number;
  limit?: number;
  search?: string;
  isActive?: "true" | "false" | "all";
}

export interface CreateSupplierPayload {
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  categoriesSupplied?: string[];
  notes?: string;
}

export interface PurchaseListParams {
  page?: number;
  limit?: number;
  search?: string;
  startDate?: string;
  endDate?: string;
  supplierId?: string;
  materialItemId?: string;
  paymentStatus?: PurchasePaymentStatus | "ALL";
  status?: PurchaseStatus | "ALL";
}

export interface CreatePurchasePayload {
  materialItemId?: string | null;
  supplierId?: string | null;
  supplierNameSnapshot?: string;
  itemName?: string;
  category?: MaterialCategory;
  quantity: number;
  unit?: MaterialUnit;
  unitPrice: number;
  purchaseDate?: string;
  receiptUrl?: string;
  notes?: string;
  idempotencyKey?: string;
  initialPayment?: {
    amount: number;
    paymentMethod: OutflowPaymentMethod;
    paymentDate?: string;
    referenceNumber?: string;
    notes?: string;
  };
}

export interface UpdatePurchasePayload {
  notes?: string;
  receiptUrl?: string;
  purchaseDate?: string;
  itemName?: string;
  reason?: string;
}

export interface RecordPurchasePaymentPayload {
  amount: number;
  paymentMethod: OutflowPaymentMethod;
  paymentDate?: string;
  referenceNumber?: string;
  notes?: string;
  idempotencyKey?: string;
}

export interface ExpenseListParams {
  page?: number;
  limit?: number;
  search?: string;
  category?: ExpenseCategory | "ALL";
  paymentStatus?: PurchasePaymentStatus | "ALL";
  status?: ExpenseStatus | "ALL";
  supplierId?: string;
  period?: DateRangePreset;
  startDate?: string;
  endDate?: string;
}

export interface CreateExpensePayload {
  title: string;
  category: ExpenseCategory;
  description?: string;
  amount: number;
  expenseDate: string;
  vendorName?: string;
  supplierId?: string | null;
  receiptUrl?: string;
  notes?: string;
  idempotencyKey?: string;
  initialPayment?: {
    amount: number;
    paymentMethod: OutflowPaymentMethod;
    paymentDate?: string;
    referenceNumber?: string;
    notes?: string;
  };
}

export interface UpdateExpensePayload {
  title?: string;
  category?: ExpenseCategory;
  description?: string;
  amount?: number;
  expenseDate?: string;
  vendorName?: string;
  supplierId?: string | null;
  receiptUrl?: string;
  notes?: string;
  reason?: string;
}

export const financeService = {
  async listMaterials(params?: MaterialListParams): Promise<MaterialListResponse> {
    const queryParams: Record<string, string | number | undefined> = {
      page: params?.page,
      limit: params?.limit,
      search: params?.search || undefined,
      category: params?.category && params.category !== "ALL" ? params.category : undefined,
      isActive: params?.isActive && params.isActive !== "all" ? params.isActive : undefined,
      lowStock: params?.lowStock,
    };
    const res = await adminApiClient.get<{ success: boolean; data: MaterialListResponse }>(
      ADMIN_API_ENDPOINTS.FINANCE.MATERIALS.LIST,
      { params: queryParams }
    );
    return res.data.data;
  },

  async createMaterial(payload: CreateMaterialPayload): Promise<MaterialItem> {
    const res = await adminApiClient.post<{ success: boolean; data: MaterialItem }>(
      ADMIN_API_ENDPOINTS.FINANCE.MATERIALS.CREATE,
      payload
    );
    return res.data.data;
  },

  async updateMaterial(id: string, payload: UpdateMaterialPayload): Promise<MaterialItem> {
    const res = await adminApiClient.patch<{ success: boolean; data: MaterialItem }>(
      ADMIN_API_ENDPOINTS.FINANCE.MATERIALS.UPDATE(id),
      payload
    );
    return res.data.data;
  },

  async toggleMaterialStatus(id: string, isActive: boolean): Promise<MaterialItem> {
    const res = await adminApiClient.patch<{ success: boolean; data: MaterialItem }>(
      ADMIN_API_ENDPOINTS.FINANCE.MATERIALS.STATUS(id),
      { isActive }
    );
    return res.data.data;
  },

  async getMaterialMovements(
    id: string,
    params?: { page?: number; limit?: number; movementType?: string }
  ): Promise<MaterialMovementsResponse> {
    const res = await adminApiClient.get<{ success: boolean; data: MaterialMovementsResponse }>(
      ADMIN_API_ENDPOINTS.FINANCE.MATERIALS.MOVEMENTS(id),
      { params }
    );
    return res.data.data;
  },

  async recordConsumption(
    id: string,
    payload: Omit<MaterialMovementPayload, "adjustmentType">
  ): Promise<{ material: MaterialItem; duplicate?: boolean }> {
    const res = await adminApiClient.post<{
      success: boolean;
      duplicate?: boolean;
      data: { material: MaterialItem };
    }>(ADMIN_API_ENDPOINTS.FINANCE.MATERIALS.CONSUMPTION(id), payload);
    return { material: res.data.data.material, duplicate: res.data.duplicate };
  },

  async recordWastage(
    id: string,
    payload: Omit<MaterialMovementPayload, "adjustmentType">
  ): Promise<{ material: MaterialItem; duplicate?: boolean }> {
    const res = await adminApiClient.post<{
      success: boolean;
      duplicate?: boolean;
      data: { material: MaterialItem };
    }>(ADMIN_API_ENDPOINTS.FINANCE.MATERIALS.WASTAGE(id), payload);
    return { material: res.data.data.material, duplicate: res.data.duplicate };
  },

  async adjustMaterialStock(
    id: string,
    payload: MaterialMovementPayload & { adjustmentType: "ADD" | "REMOVE" | "SET" }
  ): Promise<{ material: MaterialItem; duplicate?: boolean }> {
    const res = await adminApiClient.post<{
      success: boolean;
      duplicate?: boolean;
      data: { material: MaterialItem };
    }>(ADMIN_API_ENDPOINTS.FINANCE.MATERIALS.ADJUST(id), payload);
    return { material: res.data.data.material, duplicate: res.data.duplicate };
  },

  async listSuppliers(params?: SupplierListParams): Promise<SupplierListResponse> {
    const queryParams: Record<string, string | number | undefined> = {
      page: params?.page,
      limit: params?.limit,
      search: params?.search || undefined,
      isActive: params?.isActive && params.isActive !== "all" ? params.isActive : undefined,
    };
    const res = await adminApiClient.get<{ success: boolean; data: SupplierListResponse }>(
      ADMIN_API_ENDPOINTS.FINANCE.SUPPLIERS.LIST,
      { params: queryParams }
    );
    return res.data.data;
  },

  async createSupplier(payload: CreateSupplierPayload): Promise<Supplier> {
    const res = await adminApiClient.post<{ success: boolean; data: Supplier }>(
      ADMIN_API_ENDPOINTS.FINANCE.SUPPLIERS.CREATE,
      payload
    );
    return res.data.data;
  },

  async updateSupplier(id: string, payload: Partial<CreateSupplierPayload>): Promise<Supplier> {
    const res = await adminApiClient.patch<{ success: boolean; data: Supplier }>(
      ADMIN_API_ENDPOINTS.FINANCE.SUPPLIERS.UPDATE(id),
      payload
    );
    return res.data.data;
  },

  async toggleSupplierStatus(id: string, isActive: boolean): Promise<Supplier> {
    const res = await adminApiClient.patch<{ success: boolean; data: Supplier }>(
      ADMIN_API_ENDPOINTS.FINANCE.SUPPLIERS.STATUS(id),
      { isActive }
    );
    return res.data.data;
  },

  async listPurchases(params?: PurchaseListParams): Promise<PurchaseListResponse> {
    const queryParams: Record<string, string | number | undefined> = {
      page: params?.page,
      limit: params?.limit,
      search: params?.search || undefined,
      startDate: params?.startDate || undefined,
      endDate: params?.endDate || undefined,
      supplierId: params?.supplierId || undefined,
      materialItemId: params?.materialItemId || undefined,
      paymentStatus:
        params?.paymentStatus && params.paymentStatus !== "ALL" ? params.paymentStatus : undefined,
      status: params?.status || undefined,
    };
    const res = await adminApiClient.get<{ success: boolean; data: PurchaseListResponse }>(
      ADMIN_API_ENDPOINTS.FINANCE.PURCHASES.LIST,
      { params: queryParams }
    );
    return res.data.data;
  },

  async createPurchase(payload: CreatePurchasePayload): Promise<Purchase> {
    const res = await adminApiClient.post<{ success: boolean; data: Purchase }>(
      ADMIN_API_ENDPOINTS.FINANCE.PURCHASES.CREATE,
      payload
    );
    return res.data.data;
  },

  async getPurchaseDetail(id: string): Promise<PurchaseDetailResponse> {
    const res = await adminApiClient.get<{ success: boolean; data: PurchaseDetailResponse }>(
      ADMIN_API_ENDPOINTS.FINANCE.PURCHASES.DETAIL(id)
    );
    return res.data.data;
  },

  async updatePurchase(id: string, payload: UpdatePurchasePayload): Promise<Purchase> {
    const res = await adminApiClient.patch<{ success: boolean; data: Purchase }>(
      ADMIN_API_ENDPOINTS.FINANCE.PURCHASES.UPDATE(id),
      payload
    );
    return res.data.data;
  },

  async voidPurchase(id: string, reason: string): Promise<Purchase> {
    const res = await adminApiClient.post<{ success: boolean; data: Purchase }>(
      ADMIN_API_ENDPOINTS.FINANCE.PURCHASES.VOID(id),
      { reason }
    );
    return res.data.data;
  },

  async recordPurchasePayment(
    purchaseId: string,
    payload: RecordPurchasePaymentPayload
  ): Promise<{ purchase: Purchase; payment: OutflowPayment }> {
    const res = await adminApiClient.post<{
      success: boolean;
      data: { purchase: Purchase; payment: OutflowPayment };
    }>(ADMIN_API_ENDPOINTS.FINANCE.PURCHASES.PAYMENTS(purchaseId), payload);
    return res.data.data;
  },

  async voidPurchasePayment(
    paymentId: string,
    reason: string
  ): Promise<{ purchase: Purchase; payment: OutflowPayment }> {
    const res = await adminApiClient.post<{
      success: boolean;
      data: { purchase: Purchase; payment: OutflowPayment };
    }>(ADMIN_API_ENDPOINTS.FINANCE.PAYMENTS.VOID(paymentId), { reason });
    return res.data.data;
  },

  async listExpenses(params?: ExpenseListParams): Promise<ExpenseListResponse> {
    const queryParams: Record<string, string | number | undefined> = {
      page: params?.page,
      limit: params?.limit,
      search: params?.search || undefined,
      category: params?.category && params.category !== "ALL" ? params.category : undefined,
      paymentStatus:
        params?.paymentStatus && params.paymentStatus !== "ALL" ? params.paymentStatus : undefined,
      status: params?.status || undefined,
      supplierId: params?.supplierId || undefined,
      period: params?.period && params.period !== "custom" ? params.period : undefined,
      startDate: params?.startDate || undefined,
      endDate: params?.endDate || undefined,
    };
    const res = await adminApiClient.get<{ success: boolean; data: ExpenseListResponse }>(
      ADMIN_API_ENDPOINTS.FINANCE.EXPENSES.LIST,
      { params: queryParams }
    );
    return res.data.data;
  },

  async createExpense(payload: CreateExpensePayload): Promise<Expense> {
    const res = await adminApiClient.post<{ success: boolean; data: Expense }>(
      ADMIN_API_ENDPOINTS.FINANCE.EXPENSES.CREATE,
      payload
    );
    return res.data.data;
  },

  async getExpenseDetail(id: string): Promise<ExpenseDetailResponse> {
    const res = await adminApiClient.get<{ success: boolean; data: ExpenseDetailResponse }>(
      ADMIN_API_ENDPOINTS.FINANCE.EXPENSES.DETAIL(id)
    );
    return res.data.data;
  },

  async updateExpense(id: string, payload: UpdateExpensePayload): Promise<Expense> {
    const res = await adminApiClient.patch<{ success: boolean; data: Expense }>(
      ADMIN_API_ENDPOINTS.FINANCE.EXPENSES.UPDATE(id),
      payload
    );
    return res.data.data;
  },

  async voidExpense(id: string, reason: string): Promise<Expense> {
    const res = await adminApiClient.post<{ success: boolean; data: Expense }>(
      ADMIN_API_ENDPOINTS.FINANCE.EXPENSES.VOID(id),
      { reason }
    );
    return res.data.data;
  },

  async recordExpensePayment(
    expenseId: string,
    payload: RecordPurchasePaymentPayload
  ): Promise<{ expense: Expense; payment: OutflowPayment }> {
    const res = await adminApiClient.post<{
      success: boolean;
      data: { expense: Expense; payment: OutflowPayment };
    }>(ADMIN_API_ENDPOINTS.FINANCE.EXPENSES.PAYMENTS(expenseId), payload);
    return res.data.data;
  },

  async voidExpensePayment(
    paymentId: string,
    reason: string
  ): Promise<{ expense: Expense; payment: OutflowPayment }> {
    const res = await adminApiClient.post<{
      success: boolean;
      data: { expense: Expense; payment: OutflowPayment };
    }>(ADMIN_API_ENDPOINTS.FINANCE.PAYMENTS.VOID(paymentId), { reason });
    return res.data.data;
  },
};
