"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

/** Shared approve/reject mutations for orders — used by both the full
 * Order Approvals page and the notifications bell's quick-action panel. */
export function useOrderMutations() {
  const queryClient = useQueryClient();

  const invalidateAfterMutation = () => {
    queryClient.invalidateQueries({ queryKey: ["orders"] });
    queryClient.invalidateQueries({ queryKey: ["order"] });
    queryClient.invalidateQueries({ queryKey: ["ceramics"] });
    queryClient.invalidateQueries({ queryKey: ["sales"] });
    queryClient.invalidateQueries({ queryKey: ["return-requests"] });
  };

  const approveMutation = useMutation({
    mutationFn: async ({
      orderId,
      overrides,
      ...rest
    }: {
      orderId: string;
      overrides?: { orderItemId: string; priceAtSale?: number; quantity?: number }[];
      /** false: checked, but the goods are still in the shop. */
      goodsLeft?: boolean;
      /** An admin confirmed checking their own order. */
      ownOrder?: boolean;
      reason?: string;
    }) => {
      const res = await fetch(`/api/orders/${orderId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides: overrides ?? [], ...rest }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to check order");
      return json;
    },
    onSuccess: () => {
      toast.success("Order checked.");
      invalidateAfterMutation();
    },
    onError: (error: any) => {
      toast.error(error.message || "Failed to check order");
    },
  });

  const goodsLeftMutation = useMutation({
    mutationFn: async ({ orderId, leftAt }: { orderId: string; leftAt: string | null }) => {
      const res = await fetch(`/api/orders/${orderId}/left`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leftAt }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to record that the goods left");
    },
    onSuccess: () => {
      toast.success("Goods left. The sale is recorded.");
      invalidateAfterMutation();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const correctMutation = useMutation({
    mutationFn: async ({
      orderId,
      items,
      reason,
    }: {
      orderId: string;
      items: { id: string; priceAtSale?: number; quantity?: number }[];
      reason: string;
    }) => {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to correct order");
    },
    onSuccess: () => {
      toast.success("Order corrected.");
      invalidateAfterMutation();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const rejectMutation = useMutation({
    mutationFn: async ({ orderId, reason }: { orderId: string; reason: string }) => {
      const res = await fetch(`/api/orders/${orderId}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to reject order");
      return json;
    },
    onSuccess: () => {
      toast.success("Order rejected.");
      invalidateAfterMutation();
    },
    onError: (error: any) => {
      toast.error(error.message || "Failed to reject order");
    },
  });

  const paymentStatusMutation = useMutation({
    mutationFn: async ({
      orderId,
      paymentStatus,
    }: {
      orderId: string;
      paymentStatus: "paid" | "unpaid";
    }) => {
      const res = await fetch(`/api/orders/${orderId}/payment-status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentStatus }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update payment status");
      return json;
    },
    onSuccess: (_data, variables) => {
      toast.success(
        variables.paymentStatus === "paid" ? "Marked as paid." : "Marked as unpaid.",
      );
      invalidateAfterMutation();
    },
    onError: (error: any) => {
      toast.error(error.message || "Failed to update payment status");
    },
  });

  const returnMutation = useMutation({
    mutationFn: async ({
      orderId,
      items,
      notes,
    }: {
      orderId: string;
      items: { orderItemId: string; quantity: number }[];
      notes?: string;
    }) => {
      const res = await fetch(`/api/orders/${orderId}/returns`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, notes }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to record return");
      return json;
    },
    onSuccess: () => {
      toast.success("Return recorded — stock restored.");
      invalidateAfterMutation();
    },
    onError: (error: any) => {
      toast.error(error.message || "Failed to record return");
    },
  });

  const approveReturnRequestMutation = useMutation({
    mutationFn: async ({
      orderId,
      requestId,
      overrides,
    }: {
      orderId: string;
      requestId: string;
      overrides?: { returnRequestItemId: string; quantity?: number }[];
    }) => {
      const res = await fetch(`/api/orders/${orderId}/return-requests/${requestId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides: overrides ?? [] }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to approve return request");
      return json;
    },
    onSuccess: () => {
      toast.success("Return request approved — stock restored.");
      invalidateAfterMutation();
    },
    onError: (error: any) => {
      toast.error(error.message || "Failed to approve return request");
    },
  });

  const rejectReturnRequestMutation = useMutation({
    mutationFn: async ({
      orderId,
      requestId,
      reason,
    }: {
      orderId: string;
      requestId: string;
      reason: string;
    }) => {
      const res = await fetch(`/api/orders/${orderId}/return-requests/${requestId}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to reject return request");
      return json;
    },
    onSuccess: () => {
      toast.success("Return request rejected.");
      invalidateAfterMutation();
    },
    onError: (error: any) => {
      toast.error(error.message || "Failed to reject return request");
    },
  });

  return {
    approveMutation,
    goodsLeftMutation,
    correctMutation,
    rejectMutation,
    paymentStatusMutation,
    returnMutation,
    approveReturnRequestMutation,
    rejectReturnRequestMutation,
  };
}
