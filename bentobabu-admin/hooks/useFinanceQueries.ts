import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAdminAuth } from "@/context/AdminAuthContext";
import {
  CreateExpensePayload,
  CreateMaterialPayload,
  CreatePurchasePayload,
  CreateSupplierPayload,
  ExpenseListParams,
  financeService,
  MaterialListParams,
  MaterialMovementPayload,
  PurchaseListParams,
  RecordPurchasePaymentPayload,
  SupplierListParams,
  UpdateExpensePayload,
  UpdateMaterialPayload,
  UpdatePurchasePayload,
} from "@/services/financeService";

function useAdminQueryReady(): boolean {
  const { status, admin } = useAdminAuth();
  return status === "authenticated" && Boolean(admin && ["ADMIN", "KITCHEN"].includes(admin.role));
}

function shouldRetryAdminQuery(failureCount: number): boolean {
  return failureCount < 1;
}

export function useMaterials(params?: MaterialListParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "finance", "materials", params],
    queryFn: () => financeService.listMaterials(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useMaterialMovements(
  id: string,
  params?: { page?: number; limit?: number; movementType?: string }
) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "finance", "materialMovements", id, params],
    queryFn: () => financeService.getMaterialMovements(id, params),
    enabled: isAuthReady && Boolean(id),
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateMaterial() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateMaterialPayload) => financeService.createMaterial(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "materials"] });
    },
  });
}

export function useUpdateMaterial() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateMaterialPayload }) =>
      financeService.updateMaterial(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "materials"] });
    },
  });
}

export function useToggleMaterialStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      financeService.toggleMaterialStatus(id, isActive),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "materials"] });
    },
  });
}

export function useRecordMaterialMovement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      mode,
      payload,
    }: {
      id: string;
      mode: "CONSUMPTION" | "WASTAGE" | "ADJUSTMENT";
      payload: MaterialMovementPayload;
    }) => {
      if (mode === "CONSUMPTION") return financeService.recordConsumption(id, payload);
      if (mode === "WASTAGE") return financeService.recordWastage(id, payload);
      return financeService.adjustMaterialStock(id, {
        ...payload,
        adjustmentType: payload.adjustmentType || "ADD",
      });
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "materials"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "materialMovements", vars.id] });
    },
  });
}

export function useSuppliers(params?: SupplierListParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "finance", "suppliers", params],
    queryFn: () => financeService.listSuppliers(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateSupplier() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateSupplierPayload) => financeService.createSupplier(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "suppliers"] });
    },
  });
}

export function useUpdateSupplier() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Partial<CreateSupplierPayload> }) =>
      financeService.updateSupplier(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "suppliers"] });
    },
  });
}

export function useToggleSupplierStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      financeService.toggleSupplierStatus(id, isActive),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "suppliers"] });
    },
  });
}

export function usePurchases(params?: PurchaseListParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "finance", "purchases", params],
    queryFn: () => financeService.listPurchases(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function usePurchaseDetail(id: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "finance", "purchaseDetail", id],
    queryFn: () => financeService.getPurchaseDetail(id),
    enabled: isAuthReady && Boolean(id),
    retry: shouldRetryAdminQuery,
  });
}

export function useCreatePurchase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreatePurchasePayload) => financeService.createPurchase(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "purchases"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "materials"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "materialMovements"] });
    },
  });
}

export function useUpdatePurchase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdatePurchasePayload }) =>
      financeService.updatePurchase(id, payload),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "purchases"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "purchaseDetail", vars.id] });
    },
  });
}

export function useVoidPurchase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      financeService.voidPurchase(id, reason),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "purchases"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "purchaseDetail", vars.id] });
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "materials"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "materialMovements"] });
    },
  });
}

export function useRecordPurchasePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      purchaseId,
      payload,
    }: {
      purchaseId: string;
      payload: RecordPurchasePaymentPayload;
    }) => financeService.recordPurchasePayment(purchaseId, payload),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "purchases"] });
      queryClient.invalidateQueries({
        queryKey: ["admin", "finance", "purchaseDetail", vars.purchaseId],
      });
    },
  });
}

export function useVoidPurchasePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      paymentId,
      reason,
    }: {
      paymentId: string;
      purchaseId: string;
      reason: string;
    }) => financeService.voidPurchasePayment(paymentId, reason),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "purchases"] });
      queryClient.invalidateQueries({
        queryKey: ["admin", "finance", "purchaseDetail", vars.purchaseId],
      });
    },
  });
}

export function useExpenses(params?: ExpenseListParams) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "finance", "expenses", params],
    queryFn: () => financeService.listExpenses(params),
    staleTime: 30 * 1000,
    enabled: isAuthReady,
    retry: shouldRetryAdminQuery,
  });
}

export function useExpenseDetail(id: string) {
  const isAuthReady = useAdminQueryReady();
  return useQuery({
    queryKey: ["admin", "finance", "expenseDetail", id],
    queryFn: () => financeService.getExpenseDetail(id),
    enabled: isAuthReady && Boolean(id),
    retry: shouldRetryAdminQuery,
  });
}

export function useCreateExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateExpensePayload) => financeService.createExpense(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "expenses"] });
    },
  });
}

export function useUpdateExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateExpensePayload }) =>
      financeService.updateExpense(id, payload),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "expenses"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "expenseDetail", vars.id] });
    },
  });
}

export function useVoidExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      financeService.voidExpense(id, reason),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "expenses"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "expenseDetail", vars.id] });
    },
  });
}

export function useRecordExpensePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      expenseId,
      payload,
    }: {
      expenseId: string;
      payload: RecordPurchasePaymentPayload;
    }) => financeService.recordExpensePayment(expenseId, payload),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "expenses"] });
      queryClient.invalidateQueries({
        queryKey: ["admin", "finance", "expenseDetail", vars.expenseId],
      });
    },
  });
}

export function useVoidExpensePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      paymentId,
      reason,
    }: {
      paymentId: string;
      expenseId: string;
      reason: string;
    }) => financeService.voidExpensePayment(paymentId, reason),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin", "finance", "expenses"] });
      queryClient.invalidateQueries({
        queryKey: ["admin", "finance", "expenseDetail", vars.expenseId],
      });
    },
  });
}
