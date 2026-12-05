"use client";
import React, { useEffect, useState } from "react";
import {
  API_URL,
  api,
  type InventoryRow,
  type ProductStock,
  type SpecialCard,
} from "../lib/api";
import {
  Label,
  btnDanger,
  btnGhost,
  btnPrimary,
  errMsg,
  formatVND,
  inputCls,
  type ToastFn,
} from "./ui";

export default function InventoryTab({
  toast,
  tick,
}: {
  toast: ToastFn;
  tick: number;
}) {
  const [products, setProducts] = useState<ProductStock[]>([]);
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [cards, setCards] = useState<SpecialCard[]>([]);
  const [demo, setDemo] = useState(false);
  const [filterSku, setFilterSku] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);

  // Đăng ký thẻ mới
  const [regSku, setRegSku] = useState("");
  const [regUids, setRegUids] = useState("");

  // Voucher mới
  const [vUid, setVUid] = useState("");
  const [vLabel, setVLabel] = useState("");
  const [vFixed, setVFixed] = useState("0");
  const [vPercent, setVPercent] = useState("0");
  const [vMax, setVMax] = useState("");

  const refresh = () => setReload((n) => n + 1);

  // Tải lại khi: mở tab, đổi bộ lọc, thao tác xong (reload), hoặc có đơn mới/hoàn đơn (tick)
  useEffect(() => {
    let off = false;
    const p = new URLSearchParams();
    if (filterSku) p.set("sku", filterSku);
    if (filterStatus) p.set("status", filterStatus);

    Promise.all([
      api<{ products: ProductStock[] }>("/api/products"),
      api<{ inventory: InventoryRow[] }>(`/api/inventory?${p.toString()}`),
      api<{ cards: SpecialCard[] }>("/api/cards"),
      fetch(`${API_URL}/api/health`).then(
        (r) => r.json() as Promise<{ demoMode: boolean }>,
      ),
    ])
      .then(([a, b, c, h]) => {
        if (off) return;
        setProducts(a.products);
        setRows(b.inventory);
        setCards(c.cards);
        setDemo(h.demoMode);
      })
      .catch((e) => toast(errMsg(e), "err"));

    return () => {
      off = true;
    };
  }, [filterSku, filterStatus, reload, tick, toast]);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      toast(okMsg);
      refresh();
    } catch (e) {
      toast(errMsg(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const register = () =>
    run(async () => {
      const uids = regUids
        .split(/[\s,;]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({ sku: regSku, uids }),
      });
      setRegUids("");
    }, "Đã đăng ký thẻ mới");

  const createVoucher = () =>
    run(async () => {
      await api("/api/cards", {
        method: "POST",
        body: JSON.stringify({
          uid: vUid.trim().toUpperCase(),
          kind: "VOUCHER",
          label: vLabel,
          discountFixed: Number(vFixed) || 0,
          discountPercent: Number(vPercent) || 0,
          maxUses: vMax ? Number(vMax) : null,
        }),
      });
      setVUid("");
      setVLabel("");
      setVMax("");
    }, "Đã tạo voucher");

  return (
    <div className="space-y-6">
      {/* Đăng ký thẻ */}
      <section className="rounded-xl border border-[#D3D7E5] bg-white p-6">
        <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold">
          Đăng ký thẻ RFID cho sản phẩm
        </h2>
        <p className="mt-1 text-sm text-[#5B6283]">
          Quét thẻ trên quầy, lấy UID ở Serial Monitor, dán vào đây (mỗi UID một
          dòng, dạng AA:BB:CC:DD).
        </p>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <Label text="Sản phẩm">
            <select
              className={inputCls}
              value={regSku}
              onChange={(e) => setRegSku(e.target.value)}
            >
              <option value="">-- chọn SKU --</option>
              {products.map((p) => (
                <option key={p.sku} value={p.sku}>
                  {p.sku} – {p.name}
                </option>
              ))}
            </select>
          </Label>
          <div className="md:col-span-2">
            <Label text="Danh sách UID">
              <textarea
                className={inputCls}
                rows={3}
                value={regUids}
                onChange={(e) => setRegUids(e.target.value)}
              />
            </Label>
          </div>
        </div>
        <button
          className={`${btnPrimary} mt-3`}
          disabled={busy || !regSku || !regUids.trim()}
          onClick={register}
        >
          Đăng ký
        </button>
      </section>

      {/* Danh sách kho */}
      <section className="rounded-xl border border-[#D3D7E5] bg-white">
        <div className="flex flex-col gap-3 border-b border-[#D3D7E5] px-6 py-4 md:flex-row md:items-center md:justify-between">
          <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold">
            Kho theo thẻ ({rows.length})
          </h2>
          <div className="flex flex-wrap gap-2">
            <select
              className={`${inputCls} w-48`}
              value={filterSku}
              onChange={(e) => setFilterSku(e.target.value)}
              aria-label="Lọc SKU"
            >
              <option value="">Mọi SKU</option>
              {products.map((p) => (
                <option key={p.sku} value={p.sku}>
                  {p.sku}
                </option>
              ))}
            </select>
            <select
              className={`${inputCls} w-40`}
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              aria-label="Lọc trạng thái"
            >
              <option value="">Mọi trạng thái</option>
              <option value="IN_STOCK">Trong kho</option>
              <option value="SOLD">Đã bán</option>
            </select>
            {demo && (
              <button
                className={btnDanger}
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "Trả toàn bộ hàng đã bán về kho (chế độ demo)?",
                    )
                  )
                    run(async () => {
                      await api("/api/inventory/reset", { method: "POST" });
                    }, "Đã reset kho");
                }}
              >
                Reset kho (demo)
              </button>
            )}
          </div>
        </div>

        <div className="max-h-96 overflow-y-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="sticky top-0 bg-[#F1F2F7] text-[#5B6283]">
              <tr>
                <th className="px-6 py-2.5 font-medium">UID</th>
                <th className="px-6 py-2.5 font-medium">SKU</th>
                <th className="px-6 py-2.5 font-medium">Trạng thái</th>
                <th className="px-6 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D3D7E5]">
              {rows.map((r) => (
                <tr key={r.uid}>
                  <td className="px-6 py-2.5 font-[family-name:var(--font-mono)] text-xs">
                    {r.uid}
                  </td>
                  <td className="px-6 py-2.5 font-[family-name:var(--font-mono)] text-xs">
                    {r.sku}
                  </td>
                  <td className="px-6 py-2.5">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        r.status === "IN_STOCK"
                          ? "bg-[#1F2A5C]/10 text-[#1F2A5C]"
                          : "bg-[#F4C430]/30 text-[#141A33]"
                      }`}
                    >
                      {r.status === "IN_STOCK" ? "Trong kho" : "Đã bán"}
                    </span>
                  </td>
                  <td className="px-6 py-2.5 text-right">
                    <button
                      className={btnDanger}
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`Xóa thẻ ${r.uid}?`))
                          run(async () => {
                            await api(
                              `/api/inventory/${encodeURIComponent(r.uid)}`,
                              { method: "DELETE" },
                            );
                          }, "Đã xóa thẻ");
                      }}
                    >
                      Xóa
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-6 py-12 text-center text-[#5B6283]"
                  >
                    Không có thẻ nào khớp bộ lọc.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Thẻ đặc biệt */}
      <section className="rounded-xl border border-[#D3D7E5] bg-white p-6">
        <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold">
          Thẻ Admin &amp; Voucher
        </h2>

        <ul className="mt-4 divide-y divide-[#D3D7E5] text-sm">
          {cards.map((c) => (
            <li
              key={c.uid}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div>
                <p className="font-medium">
                  {c.label || c.kind}
                  <span className="ml-2 rounded bg-[#F1F2F7] px-1.5 py-0.5 text-xs">
                    {c.kind}
                  </span>
                  {!c.active && (
                    <span className="ml-2 rounded bg-[#C4303C]/10 px-1.5 py-0.5 text-xs text-[#C4303C]">
                      Đã khóa
                    </span>
                  )}
                </p>
                <p className="font-[family-name:var(--font-mono)] text-xs text-[#5B6283]">
                  {c.uid}
                  {c.kind === "VOUCHER" &&
                    ` · giảm ${formatVND(c.discount_fixed)}đ${
                      c.discount_percent ? ` + ${c.discount_percent}%` : ""
                    } · đã dùng ${c.used_count}${c.max_uses ? `/${c.max_uses}` : ""}`}
                </p>
              </div>
              <button
                className={c.active ? btnDanger : btnGhost}
                disabled={busy}
                onClick={() =>
                  run(
                    async () => {
                      await api(`/api/cards/${encodeURIComponent(c.uid)}`, {
                        method: "PATCH",
                        body: JSON.stringify({ active: !c.active }),
                      });
                    },
                    c.active ? "Đã khóa thẻ" : "Đã mở khóa thẻ",
                  )
                }
              >
                {c.active ? "Khóa" : "Mở khóa"}
              </button>
            </li>
          ))}
          {cards.length === 0 && (
            <li className="py-4 text-[#5B6283]">Chưa có thẻ đặc biệt nào.</li>
          )}
        </ul>

        <h3 className="mt-6 font-medium">Tạo voucher mới</h3>
        <div className="mt-3 grid gap-3 md:grid-cols-5">
          <Label text="UID thẻ">
            <input
              className={inputCls}
              value={vUid}
              onChange={(e) => setVUid(e.target.value)}
              placeholder="AB:CD:EF:02"
            />
          </Label>
          <Label text="Tên">
            <input
              className={inputCls}
              value={vLabel}
              onChange={(e) => setVLabel(e.target.value)}
            />
          </Label>
          <Label text="Giảm tiền (VND)">
            <input
              className={inputCls}
              type="number"
              min={0}
              value={vFixed}
              onChange={(e) => setVFixed(e.target.value)}
            />
          </Label>
          <Label text="Giảm %">
            <input
              className={inputCls}
              type="number"
              min={0}
              max={100}
              value={vPercent}
              onChange={(e) => setVPercent(e.target.value)}
            />
          </Label>
          <Label text="Số lượt tối đa">
            <input
              className={inputCls}
              type="number"
              min={1}
              value={vMax}
              onChange={(e) => setVMax(e.target.value)}
              placeholder="không giới hạn"
            />
          </Label>
        </div>
        <button
          className={`${btnPrimary} mt-3`}
          disabled={busy || !vUid.trim()}
          onClick={createVoucher}
        >
          Tạo voucher
        </button>
      </section>
    </div>
  );
}
