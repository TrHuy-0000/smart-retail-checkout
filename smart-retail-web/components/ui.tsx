"use client";
import React, { useCallback, useState } from "react";
import { X } from "lucide-react";

export const formatVND = (n: number | null | undefined) =>
  (n ?? 0).toLocaleString("vi-VN");
export const errMsg = (e: unknown) =>
  e instanceof Error ? e.message : "Có lỗi xảy ra";

export const btnPrimary =
  "focus-ring inline-flex items-center justify-center gap-2 rounded-lg bg-[#F4C430] px-4 py-2.5 text-sm font-semibold text-[#141A33] transition-colors hover:bg-[#FFD555] disabled:cursor-not-allowed disabled:opacity-50";
export const btnGhost =
  "focus-ring inline-flex items-center justify-center gap-2 rounded-lg border border-[#D3D7E5] bg-white px-3 py-2 text-sm font-medium text-[#141A33] transition-colors hover:bg-[#F1F2F7] disabled:cursor-not-allowed disabled:opacity-50";
export const btnDanger =
  "focus-ring inline-flex items-center justify-center gap-2 rounded-lg border border-[#C4303C]/30 bg-white px-3 py-2 text-sm font-medium text-[#C4303C] transition-colors hover:bg-[#C4303C]/10 disabled:cursor-not-allowed disabled:opacity-50";
export const inputCls =
  "focus-ring w-full rounded-lg border border-[#D3D7E5] bg-white px-3 py-2 text-sm";

export type ToastFn = (text: string, kind?: "ok" | "err") => void;
interface ToastItem {
  id: number;
  kind: "ok" | "err";
  text: string;
}

export function useToasts() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const toast = useCallback<ToastFn>((text, kind = "ok") => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s, { id, kind, text }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 4000);
  }, []);
  return { items, toast };
}

export function Toasts({
  items,
}: {
  items: { id: number; kind: "ok" | "err"; text: string }[];
}) {
  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2"
      aria-live="polite"
    >
      {items.map((t) => (
        <div
          key={t.id}
          className={`max-w-sm rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg ${
            t.kind === "ok" ? "bg-[#1F2A5C]" : "bg-[#C4303C]"
          }`}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#141A33]/50 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={title}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-[family-name:var(--font-display)] text-xl font-semibold">
            {title}
          </h3>
          <button
            onClick={onClose}
            aria-label="Đóng"
            className="focus-ring rounded-md p-1 text-[#5B6283] hover:bg-[#F1F2F7]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Label({
  text,
  children,
}: {
  text: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-[#5B6283]">{text}</span>
      {children}
    </label>
  );
}
