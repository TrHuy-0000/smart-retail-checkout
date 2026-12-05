export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000";

// ---------- Types ----------
export interface CartLine {
  sku: string;
  name: string;
  price: number;
  qty: number;
  uids: string[];
}
export interface CartData {
  cartCount: number;
  subtotal: number;
  discount: number;
  total: number;
  voucherUid?: string | null;
  items: CartLine[];
}
export interface Activity {
  id: number;
  ts: string;
  type: string;
  text: string;
}
export interface Order {
  id: number;
  order_code: string;
  device_id: string;
  total_amount: number;
  total_items: number;
  subtotal: number | null;
  discount: number;
  status: "PAID" | "REFUNDED";
  voucher_uid?: string | null;
  created_at: string;
}
export interface OrderItem {
  id: number;
  uid: string;
  sku: string;
  product_name: string;
  unit_price: number;
}
export interface ProductStock {
  id: number;
  sku: string;
  name: string;
  price: number;
  category: string | null;
  active: boolean;
  low_stock_threshold: number;
  in_stock: number;
  sold: number;
}
export interface InventoryRow {
  uid: string;
  sku: string;
  status: "IN_STOCK" | "SOLD";
}
export interface SpecialCard {
  uid: string;
  kind: "ADMIN" | "VOUCHER";
  label: string | null;
  discount_fixed: number;
  discount_percent: number;
  max_uses: number | null;
  used_count: number;
  active: boolean;
  expires_at: string | null;
}
export interface Stats {
  summary: {
    daily: { day: string; orders: number; revenue: number; items: number }[];
    top: { sku: string; name: string; qty: number; revenue: number }[];
    totals: { orders: number; revenue: number; items: number };
  };
  lowStock: ProductStock[];
}

export type Role = "admin" | "staff";
export type AlertLevel = "info" | "warning" | "critical";
export interface AlertEvent {
  id: number;
  ts: string;
  rule: string;
  level: AlertLevel;
  text: string;
  data?: Record<string, unknown>;
}
export interface AutomationRule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  params: Record<string, number>;
}
export interface AutomationState {
  rules: AutomationRule[];
  history: AlertEvent[];
  state: {
    deviceStatus: string;
    cartCount: number;
    presence: boolean;
    idlePhase: "ACTIVE" | "WARNED" | "CLEARED";
    idleSeconds: number;
    locked: boolean;
    lockedUntil: string | null;
    recentFailures: number;
  };
}

// ---------- Token (sessionStorage: tự mất khi đóng tab) ----------
const KEY = "sc_token";
export const getToken = () =>
  typeof window === "undefined" ? "" : (sessionStorage.getItem(KEY) ?? "");
export const setToken = (t: string) => sessionStorage.setItem(KEY, t);
export const clearToken = () => sessionStorage.removeItem(KEY);

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Envelope = { success?: boolean; message?: string; error?: string };

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${getToken()}`,
  };
  if (init.body) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers as Record<string, string>) },
    });
  } catch {
    throw new ApiError(0, "Không kết nối được Backend");
  }
  const body = (await res.json().catch(() => null)) as (T & Envelope) | null;

  if (res.status === 401 && typeof window !== "undefined") {
    clearToken();
    window.dispatchEvent(new Event("sc-unauth"));
  }
  if (!res.ok || !body || body.success === false) {
    throw new ApiError(
      res.status,
      body?.message || body?.error || `Lỗi ${res.status}`,
    );
  }
  return body;
}
