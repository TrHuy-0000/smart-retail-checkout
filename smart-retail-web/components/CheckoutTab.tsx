"use client";
import React, { useEffect, useState } from "react";
import { CheckCircle, RefreshCw, ReceiptText, Trash2, X } from "lucide-react";
import {
  api,
  type Activity,
  type CartData,
  type ProductStock,
} from "../lib/api";
import { btnPrimary, errMsg, formatVND, type ToastFn } from "./ui";

interface Props {
  cart: CartData;
  online: boolean;
  activity: Activity[];
  toast: ToastFn;
}

export default function CheckoutTab({ cart, online, activity, toast }: Props) {
  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});

  // Telemetry từ ESP32 không dấu -> lấy tên có dấu từ DB
  useEffect(() => {
    api<{ products: ProductStock[] }>("/api/products?all=1")
      .then((r) =>
        setNames(Object.fromEntries(r.products.map((p) => [p.sku, p.name]))),
      )
      .catch(() => {});
  }, []);

  const send = async (body: Record<string, string>, okMsg: string) => {
    setBusy(true);
    try {
      await api("/api/cart/command", {
        method: "POST",
        body: JSON.stringify(body),
      });
      toast(okMsg);
    } catch (e) {
      toast(errMsg(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const empty = cart.cartCount === 0;

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-5">
      <div className="space-y-6 lg:col-span-3">
        {/* Hóa đơn tạm tính */}
        <div className="receipt bg-white px-6 pb-6 pt-5 shadow-[0_1px_0_#D3D7E5]">
          <div className="flex items-baseline justify-between border-b-2 border-[#141A33] pb-3">
            <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold">
              Hóa đơn tạm tính
            </h2>
            <span className="font-[family-name:var(--font-mono)] text-xs text-[#5B6283]">
              {cart.cartCount} món
            </span>
          </div>

          {!empty ? (
            <ul>
              {cart.items.map((item) => (
                <li
                  key={item.sku}
                  className="border-b border-dashed border-[#D3D7E5] py-3.5"
                >
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {names[item.sku] ?? item.name}
                      </p>
                      <p className="mt-0.5 font-[family-name:var(--font-mono)] text-xs text-[#5B6283]">
                        {item.sku}
                      </p>
                      <p className="mt-1 font-[family-name:var(--font-mono)] text-sm text-[#5B6283]">
                        {item.qty} × {formatVND(item.price)}
                      </p>
                    </div>
                    <p className="font-[family-name:var(--font-mono)] text-base font-semibold">
                      {formatVND(item.price * item.qty)}
                    </p>
                    <button
                      onClick={() =>
                        send(
                          { command: "remove_sku", sku: item.sku },
                          "Đã bỏ 1 sản phẩm",
                        )
                      }
                      disabled={busy || !online}
                      title="Bỏ 1 cái khỏi giỏ"
                      aria-label={`Bỏ ${item.name} khỏi giỏ`}
                      className="focus-ring -mr-1.5 rounded-md p-1.5 text-[#5B6283] hover:bg-[#C4303C]/10 hover:text-[#C4303C] disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {item.uids.map((uid) => (
                      <span
                        key={uid}
                        className="inline-flex items-center gap-1 rounded bg-[#F1F2F7] px-2 py-0.5 font-[family-name:var(--font-mono)] text-[11px] text-[#5B6283]"
                      >
                        {uid}
                        <button
                          onClick={() =>
                            send({ command: "remove", uid }, "Đã bỏ thẻ " + uid)
                          }
                          disabled={busy || !online}
                          aria-label={`Bỏ thẻ ${uid}`}
                          className="hover:text-[#C4303C] disabled:opacity-40"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center py-16 text-center">
              <ReceiptText className="mb-3 h-10 w-10 stroke-1 text-[#9AA0BE]" />
              <p className="font-medium">Giỏ hàng đang trống</p>
              <p className="mt-1 max-w-xs text-sm text-[#5B6283]">
                Đưa thẻ RFID trên sản phẩm qua đầu đọc ESP32, sản phẩm sẽ tự
                hiện ở đây.
              </p>
            </div>
          )}
          <div className="h-3" />
        </div>

        {/* Hoạt động trực tiếp */}
        <section className="rounded-xl border border-[#D3D7E5] bg-white">
          <h2 className="border-b border-[#D3D7E5] px-5 py-3 font-[family-name:var(--font-display)] text-lg font-semibold">
            Hoạt động trực tiếp
          </h2>
          {activity.length === 0 ? (
            <p className="px-5 py-6 text-sm text-[#5B6283]">
              Chưa có hoạt động nào.
            </p>
          ) : (
            <ul className="max-h-64 divide-y divide-[#D3D7E5] overflow-y-auto">
              {activity.map((a) => (
                <li
                  key={a.id}
                  className="flex items-baseline justify-between gap-4 px-5 py-2.5 text-sm"
                >
                  <span className={a.type === "error" ? "text-[#C4303C]" : ""}>
                    {a.text}
                  </span>
                  <time className="shrink-0 font-[family-name:var(--font-mono)] text-xs text-[#5B6283]">
                    {new Date(a.ts).toLocaleTimeString("vi-VN")}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Thanh toán */}
      <aside className="self-start rounded-xl bg-[#1F2A5C] p-6 text-white lg:col-span-2">
        <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold">
          Thanh toán
        </h2>

        <dl className="mt-5 space-y-2.5 text-sm">
          <div className="flex justify-between">
            <dt className="text-[#B9C0E0]">Số mẫu sản phẩm</dt>
            <dd className="font-medium">{cart.items.length}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[#B9C0E0]">Tổng số cái</dt>
            <dd className="font-medium">{cart.cartCount}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[#B9C0E0]">Tạm tính</dt>
            <dd className="font-medium">{formatVND(cart.subtotal)} VND</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[#B9C0E0]">Voucher</dt>
            <dd className="font-medium text-[#F4C430]">
              {cart.discount > 0
                ? `-${formatVND(cart.discount)} VND`
                : "Chưa áp dụng"}
            </dd>
          </div>
        </dl>

        <div className="my-5 border-t border-[#2D3B80] pt-5">
          <p className="text-sm text-[#B9C0E0]">Tổng thanh toán</p>
          <p className="mt-1 font-[family-name:var(--font-display)] text-4xl font-semibold">
            {formatVND(cart.total)}
            <span className="ml-2 text-base font-normal text-[#B9C0E0]">
              VND
            </span>
          </p>
        </div>

        {!online && (
          <p className="mb-3 rounded-md bg-[#C4303C]/20 px-3 py-2 text-sm">
            Quầy đang offline, chưa gửi được lệnh.
          </p>
        )}

        <div className="space-y-3">
          <button
            onClick={() =>
              send(
                { command: "checkout" },
                "Đã gửi lệnh thanh toán, chờ quầy xác nhận",
              )
            }
            disabled={busy || !online || empty}
            className={`${btnPrimary} w-full !py-3.5 disabled:!bg-[#2D3B80] disabled:!text-[#8C95C4]`}
          >
            <CheckCircle className="h-5 w-5" />
            Xác nhận thanh toán
          </button>
          <button
            onClick={() => send({ command: "clear" }, "Đã gửi lệnh xóa giỏ")}
            disabled={busy || !online || empty}
            className="focus-ring flex w-full items-center justify-center gap-2 rounded-lg border border-[#2D3B80] px-4 py-3 text-sm font-medium text-[#E4E7F5] hover:border-[#C4303C] hover:bg-[#C4303C] hover:text-white disabled:cursor-not-allowed disabled:text-[#8C95C4] disabled:hover:border-[#2D3B80] disabled:hover:bg-transparent"
          >
            <RefreshCw className="h-4 w-4" />
            Hủy và xóa giỏ hàng
          </button>
        </div>
      </aside>
    </div>
  );
}
