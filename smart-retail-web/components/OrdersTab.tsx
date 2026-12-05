"use client";
import React, { useEffect, useState } from "react";
import { api, type Order, type OrderItem, type Stats } from "../lib/api";
import {
  Modal,
  btnDanger,
  btnGhost,
  errMsg,
  formatVND,
  inputCls,
  type ToastFn,
} from "./ui";

const PAGE = 20;
type Detail = Order & { order_items: OrderItem[] };

export default function OrdersTab({
  tick,
  stats,
  toast,
}: {
  tick: number;
  stats: Stats | null;
  toast: ToastFn;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [reload, setReload] = useState(0);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let off = false;
    const p = new URLSearchParams({
      limit: String(PAGE),
      offset: String(page * PAGE),
    });
    if (status) p.set("status", status);
    if (q.trim()) p.set("q", q.trim());
    api<{ orders: Order[]; total: number }>(`/api/orders?${p.toString()}`)
      .then((r) => {
        if (off) return;
        setOrders(r.orders);
        setTotal(r.total);
      })
      .catch((e) => toast(errMsg(e), "err"));
    return () => {
      off = true;
    };
  }, [page, status, q, tick, reload, toast]);

  const openDetail = async (code: string) => {
    try {
      const r = await api<{ order: Detail }>(
        `/api/orders/${encodeURIComponent(code)}`,
      );
      setDetail(r.order);
    } catch (e) {
      toast(errMsg(e), "err");
    }
  };

  const refund = async (code: string) => {
    if (!window.confirm(`Hoàn đơn ${code}? Hàng sẽ được trả về kho.`)) return;
    setBusy(true);
    try {
      await api(`/api/orders/${encodeURIComponent(code)}/refund`, {
        method: "POST",
      });
      toast("Đã hoàn đơn " + code);
      setDetail(null);
      setReload((n) => n + 1);
    } catch (e) {
      toast(errMsg(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const daily = stats?.summary.daily ?? [];
  const maxRev = Math.max(1, ...daily.map((d) => d.revenue));
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <div className="space-y-6">
      {/* Thống kê 7 ngày */}
      <section className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-[#D3D7E5] bg-white p-5 lg:col-span-2">
          <h2 className="font-[family-name:var(--font-display)] text-lg font-semibold">
            Doanh thu 7 ngày
          </h2>
          {daily.length === 0 ? (
            <p className="mt-6 text-sm text-[#5B6283]">Chưa có dữ liệu.</p>
          ) : (
            <div className="mt-4 flex h-40 items-end gap-3">
              {daily.map((d) => (
                <div
                  key={d.day}
                  className="flex flex-1 flex-col items-center gap-1"
                >
                  <span className="font-[family-name:var(--font-mono)] text-[10px] text-[#5B6283]">
                    {formatVND(d.revenue)}
                  </span>
                  <div
                    className="w-full rounded-t bg-[#1F2A5C]"
                    style={{
                      height: `${Math.max(4, (d.revenue / maxRev) * 100)}%`,
                    }}
                    title={`${d.orders} đơn`}
                  />
                  <span className="text-xs text-[#5B6283]">
                    {d.day.slice(5)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="rounded-xl border border-[#D3D7E5] bg-white p-5">
          <h2 className="font-[family-name:var(--font-display)] text-lg font-semibold">
            Bán chạy
          </h2>
          <ol className="mt-3 space-y-2 text-sm">
            {(stats?.summary.top ?? []).map((t, i) => (
              <li key={t.sku} className="flex justify-between gap-2">
                <span className="truncate">
                  {i + 1}. {t.name}
                </span>
                <span className="font-[family-name:var(--font-mono)] text-[#5B6283]">
                  ×{t.qty}
                </span>
              </li>
            ))}
            {(stats?.summary.top.length ?? 0) === 0 && (
              <li className="text-[#5B6283]">Chưa có dữ liệu.</li>
            )}
          </ol>
        </div>
      </section>

      {/* Danh sách */}
      <section className="rounded-xl border border-[#D3D7E5] bg-white">
        <div className="flex flex-col gap-3 border-b border-[#D3D7E5] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold">
            Lịch sử đơn hàng ({total})
          </h2>
          <div className="flex gap-2">
            <input
              className={`${inputCls} sm:w-48`}
              placeholder="Tìm mã đơn..."
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
            />
            <select
              className={`${inputCls} w-36`}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(0);
              }}
              aria-label="Lọc trạng thái"
            >
              <option value="">Tất cả</option>
              <option value="PAID">Đã thanh toán</option>
              <option value="REFUNDED">Đã hoàn</option>
            </select>
          </div>
        </div>

        {orders.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="bg-[#F1F2F7] text-[#5B6283]">
                  <th className="px-6 py-3 font-medium">Mã đơn</th>
                  <th className="px-6 py-3 text-right font-medium">Số món</th>
                  <th className="px-6 py-3 text-right font-medium">Giảm</th>
                  <th className="px-6 py-3 text-right font-medium">
                    Tổng tiền
                  </th>
                  <th className="px-6 py-3 font-medium">Trạng thái</th>
                  <th className="px-6 py-3 text-right font-medium">
                    Thời gian
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D3D7E5]">
                {orders.map((o) => (
                  <tr
                    key={o.id}
                    onClick={() => openDetail(o.order_code)}
                    className="cursor-pointer hover:bg-[#F1F2F7]/60"
                  >
                    <td className="px-6 py-3.5 font-[family-name:var(--font-mono)] text-xs font-semibold text-[#1F2A5C]">
                      {o.order_code}
                    </td>
                    <td className="px-6 py-3.5 text-right">{o.total_items}</td>
                    <td className="px-6 py-3.5 text-right text-[#5B6283]">
                      {o.discount > 0 ? `-${formatVND(o.discount)}` : "–"}
                    </td>
                    <td className="px-6 py-3.5 text-right font-[family-name:var(--font-mono)] font-semibold">
                      {formatVND(o.total_amount)} VND
                    </td>
                    <td className="px-6 py-3.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${o.status === "PAID" ? "bg-[#1F2A5C]/10 text-[#1F2A5C]" : "bg-[#C4303C]/10 text-[#C4303C]"}`}
                      >
                        {o.status === "PAID" ? "Đã thanh toán" : "Đã hoàn"}
                      </span>
                    </td>
                    <td className="px-6 py-3.5 text-right text-xs text-[#5B6283]">
                      {new Date(o.created_at).toLocaleString("vi-VN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-6 py-16 text-center">
            <p className="font-medium">Chưa có đơn hàng nào</p>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-[#D3D7E5] px-6 py-3 text-sm">
          <span className="text-[#5B6283]">
            Trang {page + 1}/{pages}
          </span>
          <div className="flex gap-2">
            <button
              className={btnGhost}
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
            >
              Trước
            </button>
            <button
              className={btnGhost}
              disabled={page + 1 >= pages}
              onClick={() => setPage((p) => p + 1)}
            >
              Sau
            </button>
          </div>
        </div>
      </section>

      {detail && (
        <Modal
          title={`Đơn ${detail.order_code}`}
          onClose={() => setDetail(null)}
        >
          <ul className="divide-y divide-dashed divide-[#D3D7E5] text-sm">
            {detail.order_items.map((it) => (
              <li key={it.id} className="flex justify-between gap-3 py-2.5">
                <div>
                  <p className="font-medium">{it.product_name}</p>
                  <p className="font-[family-name:var(--font-mono)] text-xs text-[#5B6283]">
                    {it.sku} · {it.uid}
                  </p>
                </div>
                <span className="font-[family-name:var(--font-mono)]">
                  {formatVND(it.unit_price)}
                </span>
              </li>
            ))}
          </ul>
          <dl className="mt-4 space-y-1 border-t border-[#141A33] pt-3 text-sm">
            <div className="flex justify-between">
              <dt>Tạm tính</dt>
              <dd>{formatVND(detail.subtotal ?? detail.total_amount)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Giảm giá</dt>
              <dd>-{formatVND(detail.discount)}</dd>
            </div>
            <div className="flex justify-between text-base font-semibold">
              <dt>Tổng</dt>
              <dd>{formatVND(detail.total_amount)} VND</dd>
            </div>
          </dl>
          {detail.status === "PAID" && (
            <button
              className={`${btnDanger} mt-5 w-full`}
              disabled={busy}
              onClick={() => refund(detail.order_code)}
            >
              Hoàn đơn và trả hàng về kho
            </button>
          )}
        </Modal>
      )}
    </div>
  );
}
