"use client";
import { useEffect, useRef, useState } from "react";
import {
  api,
  API_URL,
  type Activity,
  type AlertEvent,
  type CartData,
} from "../lib/api";

const EMPTY: CartData = {
  cartCount: 0,
  subtotal: 0,
  discount: 0,
  total: 0,
  items: [],
};

export function useRealtime(
  enabled: boolean,
  onAlert?: (a: AlertEvent) => void,
) {
  const [cart, setCart] = useState<CartData>(EMPTY);
  const [deviceStatus, setDeviceStatus] = useState("offline");
  const [activity, setActivity] = useState<Activity[]>([]);
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);
  const [locked, setLocked] = useState(false);
  const [live, setLive] = useState(false);
  const [orderTick, setOrderTick] = useState(0);
  const alertRef = useRef(onAlert);
  useEffect(() => {
    alertRef.current = onAlert;
  }, [onAlert]);

  useEffect(() => {
    if (!enabled) return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const parse = <T>(e: Event) => JSON.parse((e as MessageEvent).data) as T;

    const connect = async () => {
      try {
        const { ticket } = await api<{ ticket: string }>("/api/stream/ticket", {
          method: "POST",
        });
        if (closed) return;
        es = new EventSource(`${API_URL}/api/stream?ticket=${ticket}`);
        es.onopen = () => setLive(true);
        es.addEventListener("snapshot", (e) => {
          const s = parse<{
            deviceStatus: string;
            telemetry: CartData;
            activity: Activity[];
            alerts?: AlertEvent[];
            locked?: boolean;
          }>(e);
          setDeviceStatus(s.deviceStatus);
          setCart(s.telemetry ?? EMPTY);
          setActivity(s.activity ?? []);
          setAlerts(s.alerts ?? []);
          setLocked(!!s.locked);
        });
        es.addEventListener("telemetry", (e) => setCart(parse<CartData>(e)));
        es.addEventListener("status", (e) =>
          setDeviceStatus(parse<{ deviceStatus: string }>(e).deviceStatus),
        );
        es.addEventListener("activity", (e) =>
          setActivity((a) => [parse<Activity>(e), ...a].slice(0, 50)),
        );
        es.addEventListener("alert", (e) => {
          const a = parse<AlertEvent>(e);
          setAlerts((list) => [a, ...list].slice(0, 50));
          if (a.rule === "fraud_lock") setLocked(a.level === "critical");
          alertRef.current?.(a);
        });
        es.addEventListener("lock", (e) =>
          setLocked(parse<{ locked: boolean }>(e).locked),
        );
        es.addEventListener("order", () => setOrderTick((t) => t + 1));
        es.onerror = () => {
          setLive(false);
          es?.close();
          if (!closed) retry = setTimeout(connect, 3000); // vé cũ đã dùng -> xin vé mới
        };
      } catch {
        setLive(false);
        if (!closed) retry = setTimeout(connect, 3000);
      }
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      es?.close();
    };
  }, [enabled]);

  return { cart, deviceStatus, activity, alerts, locked, live, orderTick };
}
