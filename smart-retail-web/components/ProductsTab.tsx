"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { api, type ProductStock } from "../lib/api";
import {
  Label,
  Modal,
  btnDanger,
  btnGhost,
  btnPrimary,
  errMsg,
  formatVND,
  inputCls,
  type ToastFn,
} from "./ui";

interface Form {
  sku: string;
  name: string;
  price: string;
  category: string;
  threshold: string;
}
const BLANK: Form = {
  sku: "",
  name: "",
  price: "",
  category: "Áo",
  threshold: "2",
};

export default function ProductsTab({
  toast,
  tick,
}: {
  toast: ToastFn;
  tick: number;
}) {
  const [products, setProducts] = useState<ProductStock[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [reload, setReload] = useState(0);

  const refresh = useCallback(() => setReload((n) => n + 1), []);

  // Tải lại khi: mở tab, sửa/thêm/ẩn sản phẩm (reload), hoặc có đơn mới/hoàn đơn (tick)
  useEffect(() => {
    let off = false;
    api<{ products: ProductStock[] }>("/api/products?all=1")
      .then((r) => !off && setProducts(r.products))
      .catch((e) => toast(errMsg(e), "err"));
    return () => {
      off = true;
    };
  }, [reload, tick, toast]);

  const save = async () => {
    if (!form) return;
    const price = Number(form.price);
    const threshold = Number(form.threshold);
    setBusy(true);
    try {
      const body = {
        name: form.name,
        price,
        category: form.category,
        low_stock_threshold: threshold,
      };
      if (editing) {
        await api(`/api/products/${encodeURIComponent(form.sku)}`, {
          method: "PUT",
          body: JSON.stringify(body),
        });
      } else {
        await api("/api/products", {
          method: "POST",
          body: JSON.stringify({ sku: form.sku, ...body }),
        });
      }
      toast(editing ? "Đã cập nhật sản phẩm" : "Đã thêm sản phẩm");
      setForm(null);
      refresh();
    } catch (e) {
      toast(errMsg(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (p: ProductStock) => {
    try {
      await api(`/api/products/${encodeURIComponent(p.sku)}`, {
        method: p.active ? "DELETE" : "PUT",
        ...(p.active ? {} : { body: JSON.stringify({ active: true }) }),
      });
      refresh();
    } catch (e) {
      toast(errMsg(e), "err");
    }
  };

  const list = products.filter((p) => showHidden || p.active);

  return (
    <section className="rounded-xl border border-[#D3D7E5] bg-white">
      <div className="flex flex-col gap-3 border-b border-[#D3D7E5] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold">
          Sản phẩm ({list.length})
        </h2>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-[#5B6283]">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(e) => setShowHidden(e.target.checked)}
            />
            Hiện sản phẩm đã ẩn
          </label>
          <button
            className={btnPrimary}
            onClick={() => {
              setEditing(false);
              setForm(BLANK);
            }}
          >
            <Plus className="h-4 w-4" /> Thêm sản phẩm
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="bg-[#F1F2F7] text-[#5B6283]">
              <th className="px-6 py-3 font-medium">SKU</th>
              <th className="px-6 py-3 font-medium">Tên</th>
              <th className="px-6 py-3 font-medium">Danh mục</th>
              <th className="px-6 py-3 text-right font-medium">Giá</th>
              <th className="px-6 py-3 text-right font-medium">Tồn kho</th>
              <th className="px-6 py-3 text-right font-medium">Đã bán</th>
              <th className="px-6 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-[#D3D7E5]">
            {list.map((p) => {
              const low = p.active && p.in_stock <= p.low_stock_threshold;
              return (
                <tr key={p.id} className={p.active ? "" : "opacity-50"}>
                  <td className="px-6 py-3 font-[family-name:var(--font-mono)] text-xs">
                    {p.sku}
                  </td>
                  <td className="px-6 py-3 font-medium">{p.name}</td>
                  <td className="px-6 py-3 text-[#5B6283]">{p.category}</td>
                  <td className="px-6 py-3 text-right font-[family-name:var(--font-mono)]">
                    {formatVND(p.price)}
                  </td>
                  <td
                    className={`px-6 py-3 text-right font-semibold ${low ? "text-[#C4303C]" : ""}`}
                  >
                    {p.in_stock}
                    {low && " ⚠"}
                  </td>
                  <td className="px-6 py-3 text-right text-[#5B6283]">
                    {p.sold}
                  </td>
                  <td className="px-6 py-3">
                    <div className="flex justify-end gap-2">
                      <button
                        className={btnGhost}
                        aria-label={`Sửa ${p.name}`}
                        onClick={() => {
                          setEditing(true);
                          setForm({
                            sku: p.sku,
                            name: p.name,
                            price: String(p.price),
                            category: p.category ?? "",
                            threshold: String(p.low_stock_threshold),
                          });
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        className={p.active ? btnDanger : btnGhost}
                        onClick={() => toggle(p)}
                      >
                        {p.active ? "Ẩn" : "Hiện lại"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && (
              <tr>
                <td
                  colSpan={7}
                  className="px-6 py-12 text-center text-[#5B6283]"
                >
                  Chưa có sản phẩm nào.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {form && (
        <Modal
          title={editing ? "Sửa sản phẩm" : "Thêm sản phẩm"}
          onClose={() => setForm(null)}
        >
          <div className="space-y-3">
            <Label text="SKU (A-Z, 0-9, - _)">
              <input
                className={inputCls}
                value={form.sku}
                disabled={editing}
                onChange={(e) =>
                  setForm({ ...form, sku: e.target.value.toUpperCase() })
                }
              />
            </Label>
            <Label text="Tên sản phẩm">
              <input
                className={inputCls}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Label>
            <div className="grid grid-cols-2 gap-3">
              <Label text="Giá (VND)">
                <input
                  className={inputCls}
                  type="number"
                  min={0}
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value })}
                />
              </Label>
              <Label text="Cảnh báo khi tồn ≤">
                <input
                  className={inputCls}
                  type="number"
                  min={0}
                  value={form.threshold}
                  onChange={(e) =>
                    setForm({ ...form, threshold: e.target.value })
                  }
                />
              </Label>
            </div>
            <Label text="Danh mục">
              <input
                className={inputCls}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              />
            </Label>
            <button
              className={`${btnPrimary} w-full`}
              disabled={busy || !form.sku || !form.name || form.price === ""}
              onClick={save}
            >
              Lưu
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
