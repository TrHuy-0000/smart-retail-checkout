"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Fraunces, Be_Vietnam_Pro, IBM_Plex_Mono } from "next/font/google";
import {
  Bot,
  Boxes,
  History,
  Lock,
  LogOut,
  ShoppingCart,
  Shirt,
  Store,
} from "lucide-react";
import {
  api,
  clearToken,
  getToken,
  setToken,
  type AlertEvent,
  type Role,
  type Stats,
} from "../lib/api";
import { useRealtime } from "../hooks/useRealtime";
import {
  Toasts,
  btnPrimary,
  errMsg,
  formatVND,
  inputCls,
  useToasts,
} from "../components/ui";
import CheckoutTab from "../components/CheckoutTab";
import OrdersTab from "../components/OrdersTab";
import ProductsTab from "../components/ProductsTab";
import InventoryTab from "../components/InventoryTab";
import AutomationTab from "../components/AutomationTab";

const display = Fraunces({
  subsets: ["latin", "vietnamese"],
  variable: "--font-display",
  display: "swap",
});
const body = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-body",
  display: "swap",
});
const mono = IBM_Plex_Mono({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

type Tab = "checkout" | "orders" | "products" | "inventory" | "automation";
type Auth = "checking" | "yes" | "no";

export default function SmartCheckoutDashboard() {
  const [auth, setAuth] = useState<Auth>("checking");
  const [role, setRole] = useState<Role>("staff");
  const [tab, setTab] = useState<Tab>("checkout");
  const [stats, setStats] = useState<Stats | null>(null);
  const [password, setPassword] = useState("");
  const [loginErr, setLoginErr] = useState("");
  const { items, toast } = useToasts();

  // Cảnh báo cấp warning/critical từ Automation Engine -> hiện toast
  const onAlert = useCallback(
    (a: AlertEvent) => {
      if (a.level !== "info") toast(a.text, "err");
    },
    [toast],
  );
  const rt = useRealtime(auth === "yes", onAlert);

  // Kiểm tra token đã lưu + tự thoát khi server trả 401
  useEffect(() => {
    const onUnauth = () => setAuth("no");
    window.addEventListener("sc-unauth", onUnauth);
    (async () => {
      if (!getToken()) return setAuth("no");
      try {
        const r = await api<{ role: Role }>("/api/auth/check", {
          method: "POST",
        });
        setRole(r.role ?? "admin");
        setAuth("yes");
      } catch {
        setAuth("no");
      }
    })();
    return () => window.removeEventListener("sc-unauth", onUnauth);
  }, []);

  // Thống kê: tải lại khi có đơn mới / hoàn đơn
  useEffect(() => {
    if (auth !== "yes") return;
    api<Stats>("/api/stats?days=7")
      .then(setStats)
      .catch(() => {});
  }, [auth, rt.orderTick]);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr("");
    setToken(password);
    try {
      const r = await api<{ role: Role }>("/api/auth/check", {
        method: "POST",
      });
      setRole(r.role ?? "admin");
      setPassword("");
      setAuth("yes");
    } catch (err) {
      clearToken();
      setLoginErr(errMsg(err));
    }
  };

  const logout = () => {
    clearToken();
    setAuth("no");
  };

  const wrap = `${display.variable} ${body.variable} ${mono.variable} min-h-screen bg-[#F1F2F7] text-[#141A33] font-[family-name:var(--font-body)]`;
  const styles = (
    <style>{`
      .receipt { position: relative; }
      .receipt::after {
        content: ""; position: absolute; left: 0; right: 0; top: 100%; height: 8px;
        background:
          linear-gradient(135deg, #fff 5px, transparent 0) 0 0 / 14px 10px,
          linear-gradient(225deg, #fff 5px, transparent 0) 0 0 / 14px 10px;
      }
      .focus-ring:focus-visible { outline: 2px solid #F4C430; outline-offset: 2px; }
      @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
    `}</style>
  );

  // ---------- Màn đăng nhập ----------
  if (auth !== "yes") {
    return (
      <div className={`${wrap} flex items-center justify-center p-5`}>
        {styles}
        {auth === "checking" ? (
          <p className="text-[#5B6283]">Đang kiểm tra phiên đăng nhập...</p>
        ) : (
          <form
            onSubmit={login}
            className="w-full max-w-sm rounded-xl bg-[#1F2A5C] p-7 text-white"
          >
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#F4C430] text-[#141A33]">
                <Store className="h-6 w-6" />
              </div>
              <h1 className="font-[family-name:var(--font-display)] text-2xl font-semibold">
                Fashion Smart POS
              </h1>
            </div>
            <label className="block text-sm text-[#B9C0E0]" htmlFor="pw">
              Mật khẩu (quản trị hoặc nhân viên)
            </label>
            <input
              id="pw"
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${inputCls} mt-1 !text-[#141A33]`}
            />
            {loginErr && (
              <p className="mt-2 text-sm text-[#FF9AA2]">{loginErr}</p>
            )}
            <button
              className={`${btnPrimary} mt-4 w-full`}
              disabled={!password}
            >
              Đăng nhập
            </button>
          </form>
        )}
      </div>
    );
  }

  const isOnline = rt.deviceStatus === "online";
  const lowCount = stats?.lowStock.length ?? 0;

  const tabs = [
    { id: "checkout", label: "Quầy thanh toán", icon: ShoppingCart },
    { id: "orders", label: "Đơn hàng", icon: History },
    {
      id: "products",
      label: lowCount ? `Sản phẩm (${lowCount} sắp hết)` : "Sản phẩm",
      icon: Shirt,
    },
    { id: "inventory", label: "Kho & thẻ", icon: Boxes },
    {
      id: "automation",
      label: rt.locked ? "Tự động hóa (quầy đang khóa)" : "Tự động hóa",
      icon: Bot,
    },
  ] as const;

  const strip = [
    { label: "Món trong giỏ", value: String(rt.cart.cartCount), unit: "" },
    { label: "Giỏ tạm tính", value: formatVND(rt.cart.total), unit: "VND" },
    {
      label: "Doanh thu 7 ngày",
      value: formatVND(stats?.summary.totals.revenue ?? 0),
      unit: "VND",
    },
    {
      label: "Đơn 7 ngày",
      value: String(stats?.summary.totals.orders ?? 0),
      unit: "",
    },
  ];

  return (
    <div className={wrap}>
      {styles}
      <Toasts items={items} />

      <header className="bg-[#1F2A5C] text-white">
        <div className="mx-auto max-w-6xl px-5 pt-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#F4C430] text-[#141A33]">
                <Store className="h-6 w-6" />
              </div>
              <div>
                <h1 className="font-[family-name:var(--font-display)] text-2xl font-semibold leading-tight">
                  Fashion Smart POS
                </h1>
                <p className="text-sm text-[#B9C0E0]">
                  Quầy thanh toán RFID cho cửa hàng thời trang
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 self-start md:self-auto">
              <div
                className="flex items-center gap-2.5 rounded-md border border-[#2D3B80] px-3.5 py-2 text-sm"
                role="status"
              >
                <span
                  className={`h-2.5 w-2.5 rounded-full ${!rt.live ? "bg-[#9AA0BE]" : isOnline ? "animate-pulse bg-[#F4C430]" : "bg-[#C4303C]"}`}
                />
                <span className="text-[#B9C0E0]">Đầu đọc ESP32</span>
                <span className="font-semibold">
                  {!rt.live
                    ? "Đang nối lại..."
                    : isOnline
                      ? "Đang kết nối"
                      : "Mất kết nối"}
                </span>
              </div>
              <span className="rounded-md bg-[#2D3B80] px-2.5 py-1 text-xs font-semibold uppercase tracking-wide">
                {role === "admin" ? "Quản trị" : "Nhân viên"}
              </span>
              <button
                onClick={logout}
                title="Đăng xuất"
                aria-label="Đăng xuất"
                className="focus-ring rounded-md border border-[#2D3B80] p-2 text-[#B9C0E0] hover:text-white"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>

          <nav className="mt-6 flex gap-1 overflow-x-auto" role="tablist">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.id)}
                  className={`focus-ring flex items-center gap-2 whitespace-nowrap border-b-[3px] px-4 py-3 text-sm font-medium transition-colors ${active ? "border-[#F4C430] text-white" : "border-transparent text-[#B9C0E0] hover:text-white"}`}
                >
                  <Icon className="h-4 w-4" />
                  {t.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-6">
        {rt.locked && (
          <div
            role="alert"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#C4303C] px-5 py-3 text-white"
          >
            <span className="flex items-center gap-2 font-medium">
              <Lock className="h-5 w-5" />
              Quầy đang bị khóa do quét lỗi nhiều lần liên tiếp. Kiểm tra quầy
              rồi mở khóa.
            </span>
            <button
              onClick={() => setTab("automation")}
              className="rounded-md bg-white px-3 py-1.5 text-sm font-semibold text-[#C4303C]"
            >
              Xem chi tiết
            </button>
          </div>
        )}
        <section
          aria-label="Số liệu tổng quan"
          className="mb-6 grid grid-cols-2 rounded-xl border border-[#D3D7E5] bg-white md:grid-cols-4 md:divide-x md:divide-[#D3D7E5]"
        >
          {strip.map((s, i) => (
            <div
              key={s.label}
              className={`px-5 py-4 ${i < 2 ? "border-b border-[#D3D7E5] md:border-b-0" : ""} ${i % 2 === 0 ? "border-r border-[#D3D7E5] md:border-r-0" : ""}`}
            >
              <p className="text-sm text-[#5B6283]">{s.label}</p>
              <p className="mt-1 font-[family-name:var(--font-display)] text-2xl font-semibold">
                {s.value}
                {s.unit && (
                  <span className="ml-1.5 text-sm font-normal text-[#5B6283]">
                    {s.unit}
                  </span>
                )}
              </p>
            </div>
          ))}
        </section>

        {tab === "checkout" && (
          <CheckoutTab
            cart={rt.cart}
            online={isOnline}
            activity={rt.activity}
            toast={toast}
          />
        )}
        {tab === "orders" && (
          <OrdersTab tick={rt.orderTick} stats={stats} toast={toast} />
        )}
        {tab === "products" && (
          <ProductsTab toast={toast} tick={rt.orderTick} />
        )}
        {tab === "inventory" && (
          <InventoryTab toast={toast} tick={rt.orderTick} />
        )}
        {tab === "automation" && (
          <AutomationTab
            role={role}
            alerts={rt.alerts}
            locked={rt.locked}
            online={isOnline}
            toast={toast}
          />
        )}
      </main>
    </div>
  );
}
