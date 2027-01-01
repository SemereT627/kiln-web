"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Tag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** Admin sets how far below the catalog price an agreed price may go unflagged. */
export function LowPriceSetting({ value }: { value: number }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const percent = Number(input);
  const valid = input !== "" && percent >= 0 && percent <= 100;

  const save = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lowPricePercent: percent }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Failed to save");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["settings"] });
      setOpen(false);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setInput(String(value));
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-9">
          <Tag className="size-4" /> Low price: {value}%
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) save.mutate();
          }}
        >
          <Label htmlFor="low-price-percent">Flag prices below the catalog by more than (%)</Label>
          <Input
            id="low-price-percent"
            type="number"
            min={0}
            max={100}
            step="any"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={!valid || save.isPending}>
            Save
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
