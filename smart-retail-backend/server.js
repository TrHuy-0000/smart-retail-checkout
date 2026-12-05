require("dotenv").config();
const crypto = require("crypto");
const express = require("express");
const mqtt = require("mqtt");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const { AutomationEngine } = require("./automation");

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
const STAFF_TOKEN = process.env.STAFF_TOKEN || "";
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || "";

if (!SUPABASE_URL || !SUPABASE_KEY || !ADMIN_TOKEN) {
  console.error(
    "❌ Thiếu SUPABASE_URL, SUPABASE_KEY hoặc ADMIN_TOKEN trong .env",
  );
  process.exit(1);
}
if (STAFF_TOKEN && STAFF_TOKEN === ADMIN_TOKEN) {
  console.error("❌ STAFF_TOKEN phải khác ADMIN_TOKEN");
  process.exit(1);
}

const CORS_ORIGIN = (process.env.CORS_ORIGIN || "http://localhost:3000")
  .split(",")
  .map((s) => s.trim());
const DEMO_MODE = (process.env.DEMO_MODE || "true").toLowerCase() === "true";
const MQTT_BROKER = process.env.MQTT_BROKER || "mqtt://broker.hivemq.com:1883";
const DEVICE_ID = process.env.DEVICE_ID || "esp32-checkout-01";
const PORT = process.env.PORT || 5000;

const TOPIC_TELEMETRY = `gateway/${DEVICE_ID}/telemetry`;
const TOPIC_EVENT = `gateway/${DEVICE_ID}/event`;
const TOPIC_COMMAND = `gateway/${DEVICE_ID}/command`;
const TOPIC_STATUS = `gateway/${DEVICE_ID}/status`;
const TOPIC_ACK = `gateway/${DEVICE_ID}/ack`;
const TOPIC_LOOKUP = `gateway/${DEVICE_ID}/lookup`;

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false },
});

const UID_RE = /^[0-9A-F]{2}(:[0-9A-F]{2}){3,9}$/i;
const SKU_RE = /^[A-Z0-9][A-Z0-9_-]{1,62}$/;
const isUid = (s) => typeof s === "string" && UID_RE.test(s);
const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
};
const isDate = (s) => typeof s === "string" && !Number.isNaN(Date.parse(s));

const toAscii = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^\x20-\x7E]/g, "?");

const safeEq = (a, b) => {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

const ah = (fn) => (req, res, next) => fn(req, res, next).catch(next);

function dbError(res, error) {
  console.error("❌ [DB]", error.code, error.message);
  if (error.code === "23505")
    return res
      .status(409)
      .json({ success: false, message: "Dữ liệu đã tồn tại (trùng khóa)" });
  if (error.code === "23503")
    return res.status(409).json({
      success: false,
      message:
        "Vướng ràng buộc dữ liệu (không tồn tại hoặc đang được tham chiếu)",
    });
  if (error.code === "23514")
    return res
      .status(400)
      .json({ success: false, message: "Giá trị không hợp lệ" });
  return res.status(500).json({ success: false, message: "Lỗi cơ sở dữ liệu" });
}

const emptyTelemetry = () => ({
  deviceId: DEVICE_ID,
  cartCount: 0,
  subtotal: 0,
  discount: 0,
  total: 0,
  voucherUid: null,
  items: [],
  updatedAt: new Date().toISOString(),
});

let latestTelemetry = emptyTelemetry();
let deviceStatus = "offline";
let lastSeen = null;
const activity = [];
let activitySeq = 0;
const sseClients = new Set();
const inFlightCheckouts = new Set();

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

function pushActivity(type, text) {
  const entry = { id: ++activitySeq, ts: new Date().toISOString(), type, text };
  activity.unshift(entry);
  if (activity.length > 50) activity.pop();
  broadcast("activity", entry);
}

function setStatus(s) {
  if (deviceStatus === s) return;
  deviceStatus = s;
  broadcast("status", { deviceStatus });
}

function sanitizeTelemetry(p) {
  const num = (v) => (Number.isFinite(v) ? v : 0);
  return {
    deviceId: DEVICE_ID,
    cartCount: num(p.cartCount),
    subtotal: num(p.subtotal),
    discount: num(p.discount),
    total: num(p.total),
    voucherUid: typeof p.voucherUid === "string" ? p.voucherUid : null,
    items: Array.isArray(p.items)
      ? p.items.slice(0, 100).map((it) => ({
          sku: String(it?.sku ?? ""),
          name: String(it?.name ?? ""),
          price: num(it?.price),
          qty: num(it?.qty),
          uids: Array.isArray(it?.uids)
            ? it.uids.slice(0, 100).map(String)
            : [],
        }))
      : [],
    updatedAt: new Date().toISOString(),
  };
}

const mqttClient = mqtt.connect(MQTT_BROKER, {
  clientId: `smartcheckout-be-${Math.random().toString(16).slice(2, 10)}`,
  reconnectPeriod: 3000,
  connectTimeout: 10000,
  username: process.env.MQTT_USERNAME || undefined,
  password: process.env.MQTT_PASSWORD || undefined,
});

mqttClient.on("connect", () => {
  console.log(`✅ [MQTT] Đã kết nối broker: ${MQTT_BROKER}`);
  mqttClient.subscribe(
    [TOPIC_TELEMETRY, TOPIC_EVENT, TOPIC_STATUS],
    { qos: 1 },
    (err) => {
      if (err) console.error("❌ [MQTT] Lỗi subscribe:", err);
      else {
        console.log(`📡 [MQTT] Đã subscribe thiết bị ${DEVICE_ID}`);
        publishTo(TOPIC_COMMAND, { cmd: "sync" }, "SYNC");
      }
    },
  );
});
mqttClient.on("error", (err) => console.error("❌ [MQTT Error]", err.message));
mqttClient.on("offline", () => {
  setStatus("offline");
  automation.onStatus("offline");
  console.warn("⚠️ [MQTT] Mất kết nối broker, đang thử lại...");
});

function publishTo(topic, obj, label) {
  mqttClient.publish(topic, JSON.stringify(obj), { qos: 1 }, (err) => {
    if (err) console.error(`❌ [${label}] Gửi thất bại:`, err.message);
  });
}

async function sendTelegram(text) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
  try {
    const r = await fetch(
      `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text }),
      },
    );
    if (!r.ok) console.warn("⚠️ [Telegram] HTTP", r.status);
  } catch (e) {
    console.warn("⚠️ [Telegram]", e.message);
  }
}

let canSaveEvents = true;
const LEVEL_ICON = { info: "ℹ️", warning: "⚠️", critical: "🚨" };

const automation = new AutomationEngine({
  configFile: path.join(__dirname, "automation-config.json"),
  sendCommand: (cmd) => {
    publishTo(TOPIC_COMMAND, cmd, "AUTO");
    console.log(`🤖 [Automation] -> ${DEVICE_ID}: ${JSON.stringify(cmd)}`);
  },
  notify: (ev) => {
    console.log(`🤖 [Automation] ${ev.level.toUpperCase()} ${ev.rule}: ${ev.text}`);
    broadcast("alert", ev);
    pushActivity(ev.level === "info" ? "automation" : "alert", `🤖 ${ev.text}`);
    if (ev.level !== "info" || ev.rule === "daily_report")
      sendTelegram(`${LEVEL_ICON[ev.level] || ""} [${DEVICE_ID}] ${ev.text}`);
  },
  fetchStock: async () => {
    const { data, error } = await supabase
      .from("product_stock")
      .select("*")
      .eq("active", true);
    if (error) throw new Error(error.message);
    return data;
  },
  fetchDailySummary: async () => {
    const { data, error } = await supabase.rpc("sales_summary", { p_days: 1 });
    if (error) throw new Error(error.message);
    return data?.totals ?? { orders: 0, items: 0, revenue: 0 };
  },
  saveEvent: async (ev) => {
    if (!canSaveEvents) return;
    const { error } = await supabase.from("automation_events").insert({
      rule: ev.rule,
      level: ev.level,
      message: ev.text,
      data: ev.data,
      device_id: DEVICE_ID,
      created_at: ev.ts,
    });
    if (error) {
      const missing = error.code === "42P01" || error.code === "PGRST205";
      if (missing) canSaveEvents = false;
      console.warn(
        missing
          ? "⚠️ [Automation] Chưa có bảng automation_events – hãy chạy database/schema.sql. Lịch sử chỉ giữ trong RAM."
          : `⚠️ [Automation] Lưu automation_events thất bại: ${error.message}`,
      );
    }
  },
});

setInterval(() => {
  automation.tick().catch((e) => console.error("❌ [Automation]", e.message));
}, 5000);

async function handleLookup(payload) {
  const uid = typeof payload.uid === "string" ? payload.uid.toUpperCase() : "";
  if (!isUid(uid)) {
    publishTo(TOPIC_LOOKUP, { uid, ok: false, error: "INVALID_UID" }, "LOOKUP");
    return;
  }
  const { data, error } = await supabase.rpc("lookup_uid", { p_uid: uid });
  if (error || !data) {
    console.error("❌ [Lookup]", error?.message);
    publishTo(TOPIC_LOOKUP, { uid, ok: false, error: "DB_ERROR" }, "LOOKUP");
    return;
  }
  automation.onLookupResult(!!data.ok, data.error);
  if (!data.ok) pushActivity("error", `Quét thẻ ${uid} bị từ chối: ${data.error}`);
  const reply = { uid, ...data };
  if (reply.name) reply.name = toAscii(reply.name);
  if (reply.label) reply.label = toAscii(reply.label);
  publishTo(TOPIC_LOOKUP, reply, "LOOKUP");
}

function parseCheckout(p) {
  if (
    typeof p.checkoutId !== "string" ||
    p.checkoutId.length < 8 ||
    p.checkoutId.length > 64
  )
    return null;
  if (!Array.isArray(p.uids) || p.uids.length === 0 || p.uids.length > 100)
    return null;
  if (!p.uids.every(isUid)) return null;
  if (p.voucherUid != null && !isUid(p.voucherUid)) return null;
  return {
    checkoutId: p.checkoutId,
    uids: p.uids.map((u) => u.toUpperCase()),
    voucherUid: p.voucherUid ? p.voucherUid.toUpperCase() : null,
  };
}

function publishAck(ack) {
  publishTo(TOPIC_ACK, ack, "ACK");
  console.log(
    `📨 [ACK] ${ack.checkoutId} -> ok=${ack.ok} ${ack.orderCode || ack.error || ""}`,
  );
}

async function handleCheckout(payload) {
  const req = parseCheckout(payload);
  if (!req) {
    publishAck({
      checkoutId:
        typeof payload.checkoutId === "string" ? payload.checkoutId : "",
      ok: false,
      error: "INVALID_PAYLOAD",
    });
    return;
  }
  if (inFlightCheckouts.has(req.checkoutId)) return;
  inFlightCheckouts.add(req.checkoutId);

  try {
    const orderCode = `ORD-${Date.now()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const { data, error } = await supabase.rpc("checkout_order_v2", {
      p_checkout_id: req.checkoutId,
      p_order_code: orderCode,
      p_device_id: DEVICE_ID,
      p_uids: req.uids,
      p_voucher_uid: req.voucherUid,
      p_mark_sold: !DEMO_MODE,
    });

    if (error || !data) {
      console.error("❌ [Checkout] DB:", error?.message);
      publishAck({ checkoutId: req.checkoutId, ok: false, error: "DB_ERROR" });
      return;
    }

    if (data.ok && !data.duplicate) {
      console.log(
        `🎉 [Checkout] ${data.orderCode} | ${data.items} món | ${data.total} VND`,
      );
      pushActivity(
        "order",
        `Đơn ${data.orderCode}: ${data.items} món, ${data.total.toLocaleString("vi-VN")} VND`,
      );
      broadcast("order", { orderCode: data.orderCode, total: data.total });
    } else if (!data.ok) {
      console.warn("⚠️ [Checkout] Bị từ chối:", data.error);
      pushActivity("error", `Thanh toán bị từ chối: ${data.error}`);
    }
    if (!data.duplicate) automation.onCheckoutResult(!!data.ok, data.error);
    publishAck({ checkoutId: req.checkoutId, ...data });
  } catch (e) {
    console.error("❌ [Checkout] Lỗi không mong đợi:", e.message);
    publishAck({ checkoutId: req.checkoutId, ok: false, error: "DB_ERROR" });
  } finally {
    inFlightCheckouts.delete(req.checkoutId);
  }
}

mqttClient.on("message", async (topic, message) => {
  try {
    const text = message.toString();
    lastSeen = new Date().toISOString();

    if (topic === TOPIC_STATUS) {
      setStatus(text === "online" ? "online" : "offline");
      automation.onStatus(text === "online" ? "online" : "offline");
      pushActivity(
        "status",
        `Quầy ${text === "online" ? "đã kết nối" : "mất kết nối"}`,
      );
      return;
    }

    const payload = JSON.parse(text);
    if (!payload || typeof payload !== "object") return;

    if (topic === TOPIC_TELEMETRY) {
      latestTelemetry = sanitizeTelemetry(payload);
      automation.onTelemetry(latestTelemetry);
      broadcast("telemetry", latestTelemetry);
      return;
    }

    if (topic === TOPIC_EVENT) {
      automation.onEvent(payload);
      switch (
        payload.event === "scan"
          ? payload.action
          : payload.event || payload.action
      ) {
        case "checkout":
          await handleCheckout(payload);
          break;
        case "lookup":
          await handleLookup(payload);
          break;
        case "presence":
          pushActivity(
            "presence",
            payload.present ? "Có khách đến quầy" : "Khách đã rời quầy",
          );
          break;
        case "button":
          pushActivity("button", `Nút bấm: ${payload.action}`);
          break;
        case "lock":
          pushActivity(
            "alert",
            payload.locked
              ? `Quầy bị khóa ${payload.seconds ?? ""}s (${payload.reason ?? ""})`
              : `Quầy đã mở khóa (${payload.by ?? ""})`,
          );
          broadcast("lock", { locked: !!payload.locked });
          break;
        case "cmd_result":
          console.log(
            `📥 [Device] Lệnh '${payload.cmd}' -> ${payload.ok ? "OK" : "FAIL"}`,
          );
          break;
        case "add":
        case "remove":
          pushActivity(
            payload.action,
            `${payload.action === "add" ? "Thêm" : "Bỏ"} ${String(payload.name ?? payload.sku ?? "")}`,
          );
          break;
      }
    }
  } catch (e) {
    console.error(`⚠️ [MQTT RX] ${topic}:`, e.message);
  }
});

const app = express();
app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json({ limit: "10kb" }));
app.use(
  "/api",
  rateLimit({
    windowMs: 60_000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);

function roleOf(token) {
  if (!token) return null;
  if (safeEq(token, ADMIN_TOKEN)) return "admin";
  if (STAFF_TOKEN && safeEq(token, STAFF_TOKEN)) return "staff";
  return null;
}

function requireAuth(req, res, next) {
  const h = req.headers.authorization || "";
  const role = roleOf(h.startsWith("Bearer ") ? h.slice(7) : "");
  if (!role)
    return res
      .status(401)
      .json({ success: false, message: "Chưa xác thực hoặc sai mật khẩu" });
  req.role = role;
  next();
}

function requireAdmin(req, res, next) {
  if (req.role !== "admin")
    return res.status(403).json({
      success: false,
      message: "Chỉ tài khoản quản trị mới được thực hiện thao tác này",
    });
  next();
}

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    mqttConnected: mqttClient.connected,
    deviceStatus,
    lastSeen,
    demoMode: DEMO_MODE,
    uptime: Math.round(process.uptime()),
  });
});

app.post(
  "/api/auth/check",
  rateLimit({
    windowMs: 15 * 60_000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
  }),
  requireAuth,
  (req, res) => res.json({ success: true, role: req.role }),
);

app.use("/api", (req, res, next) =>
  req.path === "/stream" ? next() : requireAuth(req, res, next),
);

const STAFF_WRITE_PATHS = new Set([
  "/cart/command",
  "/stream/ticket",
  "/automation/unlock",
]);
app.use("/api", (req, res, next) =>
  req.method === "GET" || STAFF_WRITE_PATHS.has(req.path)
    ? next()
    : requireAdmin(req, res, next),
);

const tickets = new Map();
app.post("/api/stream/ticket", (req, res) => {
  const now = Date.now();
  for (const [t, exp] of tickets) if (exp < now) tickets.delete(t);
  const ticket = crypto.randomBytes(16).toString("hex");
  tickets.set(ticket, now + 30_000);
  res.json({ success: true, ticket });
});

app.get("/api/stream", (req, res) => {
  const t = String(req.query.ticket || "");
  const exp = tickets.get(t);
  tickets.delete(t);
  if (!exp || exp < Date.now()) return res.status(401).end();

  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write("retry: 3000\n\n");
  sseClients.add(res);
  res.write(
    `event: snapshot\ndata: ${JSON.stringify({ deviceStatus, telemetry: latestTelemetry, activity, alerts: automation.history.slice(0, 20), locked: automation.isLocked() })}\n\n`,
  );
  req.on("close", () => sseClients.delete(res));
});

setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(": ping\n\n");
    } catch {
      sseClients.delete(res);
    }
  }
}, 25_000);

app.get("/api/cart/realtime", (req, res) => {
  res.json({ success: true, deviceStatus, data: latestTelemetry });
});

app.post("/api/cart/command", (req, res) => {
  const { command, uid, sku } = req.body || {};
  let payload = null;

  if (command === "clear") payload = { cmd: "clear" };
  else if (command === "checkout") payload = { cmd: "checkout" };
  else if (command === "remove" && isUid(uid))
    payload = { cmd: "remove", uid: uid.toUpperCase() };
  else if (
    command === "remove_sku" &&
    typeof sku === "string" &&
    sku.length <= 64
  )
    payload = { cmd: "remove_sku", sku };

  if (!payload)
    return res
      .status(400)
      .json({ success: false, message: "Lệnh không hợp lệ" });
  if (deviceStatus !== "online")
    return res
      .status(503)
      .json({ success: false, message: "Quầy thanh toán đang offline!" });

  mqttClient.publish(
    TOPIC_COMMAND,
    JSON.stringify(payload),
    { qos: 1 },
    (err) => {
      if (err)
        return res
          .status(500)
          .json({ success: false, message: "Gửi lệnh thất bại!" });
      console.log(`📤 [Command] ${command} -> ${DEVICE_ID}`);
      res.json({ success: true, message: `Đã gửi lệnh '${command}'` });
    },
  );
});

app.get(
  "/api/orders",
  ah(async (req, res) => {
    const limit = clampInt(req.query.limit, 1, 200, 50);
    const offset = clampInt(req.query.offset, 0, 1_000_000, 0);

    let q = supabase
      .from("orders")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (req.query.status === "PAID" || req.query.status === "REFUNDED")
      q = q.eq("status", req.query.status);
    if (isDate(req.query.from)) q = q.gte("created_at", req.query.from);
    if (isDate(req.query.to)) q = q.lte("created_at", req.query.to);
    if (typeof req.query.q === "string" && req.query.q.trim())
      q = q.ilike("order_code", `%${req.query.q.trim().slice(0, 40)}%`);

    const { data, error, count } = await q;
    if (error) return dbError(res, error);
    res.json({ success: true, orders: data, total: count ?? data.length });
  }),
);

app.get(
  "/api/orders/:code",
  ah(async (req, res) => {
    const { data, error } = await supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("order_code", req.params.code)
      .maybeSingle();
    if (error) return dbError(res, error);
    if (!data)
      return res
        .status(404)
        .json({ success: false, message: "Không tìm thấy đơn hàng" });
    res.json({ success: true, order: data });
  }),
);

app.post(
  "/api/orders/:code/refund",
  ah(async (req, res) => {
    const { data, error } = await supabase.rpc("refund_order", {
      p_order_code: req.params.code,
    });
    if (error) return dbError(res, error);
    if (!data?.ok) {
      const map = { NOT_FOUND: 404, ALREADY_REFUNDED: 409 };
      return res.status(map[data?.error] || 400).json({
        success: false,
        message:
          data?.error === "ALREADY_REFUNDED"
            ? "Đơn đã được hoàn trước đó"
            : "Không hoàn được đơn",
      });
    }
    pushActivity("refund", `Đã hoàn đơn ${req.params.code}`);
    broadcast("order", { orderCode: req.params.code, refunded: true });
    res.json({ success: true });
  }),
);

function readProductBody(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) {
    if (typeof b.name !== "string" || !b.name.trim() || b.name.length > 120)
      return { error: "Tên không hợp lệ" };
    out.name = b.name.trim();
  }
  if (!partial || b.price !== undefined) {
    if (!Number.isInteger(b.price) || b.price < 0 || b.price > 1_000_000_000)
      return { error: "Giá không hợp lệ" };
    out.price = b.price;
  }
  if (b.category !== undefined) {
    if (typeof b.category !== "string" || b.category.length > 40)
      return { error: "Danh mục không hợp lệ" };
    out.category = b.category.trim() || "General";
  }
  if (b.low_stock_threshold !== undefined) {
    if (
      !Number.isInteger(b.low_stock_threshold) ||
      b.low_stock_threshold < 0 ||
      b.low_stock_threshold > 1000
    )
      return { error: "Ngưỡng tồn kho không hợp lệ" };
    out.low_stock_threshold = b.low_stock_threshold;
  }
  if (b.active !== undefined) {
    if (typeof b.active !== "boolean")
      return { error: "Trạng thái không hợp lệ" };
    out.active = b.active;
  }
  return { value: out };
}

app.get(
  "/api/products",
  ah(async (req, res) => {
    let q = supabase
      .from("product_stock")
      .select("*")
      .order("id", { ascending: true });
    if (req.query.all !== "1") q = q.eq("active", true);
    const { data, error } = await q;
    if (error) return dbError(res, error);
    res.json({ success: true, products: data });
  }),
);

app.post(
  "/api/products",
  ah(async (req, res) => {
    const sku = String(req.body?.sku ?? "")
      .trim()
      .toUpperCase();
    if (!SKU_RE.test(sku))
      return res.status(400).json({
        success: false,
        message: "SKU chỉ gồm A-Z, 0-9, '-' và '_' (2-63 ký tự)",
      });
    const { value, error: msg } = readProductBody(req.body, false);
    if (msg) return res.status(400).json({ success: false, message: msg });

    const { data, error } = await supabase
      .from("products")
      .insert({ sku, ...value })
      .select()
      .single();
    if (error) return dbError(res, error);
    res.status(201).json({ success: true, product: data });
  }),
);

app.put(
  "/api/products/:sku",
  ah(async (req, res) => {
    const { value, error: msg } = readProductBody(req.body || {}, true);
    if (msg) return res.status(400).json({ success: false, message: msg });
    if (Object.keys(value).length === 0)
      return res
        .status(400)
        .json({ success: false, message: "Không có gì để cập nhật" });

    const { data, error } = await supabase
      .from("products")
      .update({ ...value, updated_at: new Date().toISOString() })
      .eq("sku", req.params.sku)
      .select()
      .maybeSingle();
    if (error) return dbError(res, error);
    if (!data)
      return res
        .status(404)
        .json({ success: false, message: "Không tìm thấy sản phẩm" });
    res.json({ success: true, product: data });
  }),
);

app.delete(
  "/api/products/:sku",
  ah(async (req, res) => {
    const { error } = await supabase
      .from("products")
      .update({ active: false, updated_at: new Date().toISOString() })
      .eq("sku", req.params.sku);
    if (error) return dbError(res, error);
    res.json({ success: true });
  }),
);

app.get(
  "/api/inventory",
  ah(async (req, res) => {
    let q = supabase
      .from("inventory")
      .select("*")
      .order("uid", { ascending: true })
      .limit(2000);
    if (req.query.status === "IN_STOCK" || req.query.status === "SOLD")
      q = q.eq("status", req.query.status);
    if (typeof req.query.sku === "string" && req.query.sku)
      q = q.eq("sku", req.query.sku);
    const { data, error } = await q;
    if (error) return dbError(res, error);
    res.json({ success: true, inventory: data });
  }),
);

app.post(
  "/api/inventory",
  ah(async (req, res) => {
    const { sku } = req.body || {};
    const raw = Array.isArray(req.body?.uids) ? req.body.uids : [req.body?.uid];
    if (typeof sku !== "string" || !sku)
      return res.status(400).json({ success: false, message: "Thiếu SKU" });
    if (raw.length === 0 || raw.length > 200 || !raw.every(isUid))
      return res.status(400).json({
        success: false,
        message: "UID không hợp lệ (dạng AA:BB:CC:DD)",
      });

    const uids = [...new Set(raw.map((u) => u.toUpperCase()))];
    const { data: clash, error: e1 } = await supabase
      .from("special_cards")
      .select("uid")
      .in("uid", uids);
    if (e1) return dbError(res, e1);
    if (clash.length)
      return res.status(409).json({
        success: false,
        message: `UID trùng thẻ đặc biệt: ${clash[0].uid}`,
      });

    const { data, error } = await supabase
      .from("inventory")
      .insert(
        uids.map((uid) => ({
          uid,
          sku,
          status: "IN_STOCK",
          is_in_cart: false,
        })),
      )
      .select();
    if (error) return dbError(res, error);
    res.status(201).json({ success: true, added: data.length });
  }),
);

app.delete(
  "/api/inventory/:uid",
  ah(async (req, res) => {
    if (!isUid(req.params.uid))
      return res
        .status(400)
        .json({ success: false, message: "UID không hợp lệ" });
    const targetUid = req.params.uid.toUpperCase();
    const inCart = latestTelemetry.items.some((it) =>
      it.uids.some((u) => u.toUpperCase() === targetUid),
    );
    if (inCart)
      return res.status(409).json({
        success: false,
        message: "Thẻ đang nằm trong giỏ hàng trên quầy thanh toán!",
      });
    const { error } = await supabase
      .from("inventory")
      .delete()
      .eq("uid", targetUid);
    if (error) return dbError(res, error);
    res.json({ success: true });
  }),
);

app.post(
  "/api/inventory/reset",
  ah(async (req, res) => {
    if (!DEMO_MODE)
      return res.status(403).json({
        success: false,
        message: "Chỉ được reset kho khi DEMO_MODE=true",
      });
    const { data, error } = await supabase
      .from("inventory")
      .update({ status: "IN_STOCK", is_in_cart: false })
      .neq("status", "IN_STOCK")
      .select("uid");
    if (error) return dbError(res, error);
    res.json({ success: true, restocked: data?.length ?? 0 });
  }),
);

app.get(
  "/api/cards",
  ah(async (req, res) => {
    const { data, error } = await supabase
      .from("special_cards")
      .select("*")
      .order("created_at");
    if (error) return dbError(res, error);
    res.json({ success: true, cards: data });
  }),
);

app.post(
  "/api/cards",
  ah(async (req, res) => {
    const b = req.body || {};
    if (!isUid(b.uid))
      return res
        .status(400)
        .json({ success: false, message: "UID không hợp lệ" });
    if (b.kind !== "ADMIN" && b.kind !== "VOUCHER")
      return res
        .status(400)
        .json({ success: false, message: "Loại thẻ không hợp lệ" });

    const uid = b.uid.toUpperCase();
    const { data: inv, error: e1 } = await supabase
      .from("inventory")
      .select("uid")
      .eq("uid", uid)
      .maybeSingle();
    if (e1) return dbError(res, e1);
    if (inv)
      return res
        .status(409)
        .json({ success: false, message: "UID này đang là thẻ sản phẩm" });

    const row = {
      uid,
      kind: b.kind,
      label: typeof b.label === "string" ? b.label.slice(0, 60) : null,
      discount_fixed:
        Number.isInteger(b.discountFixed) && b.discountFixed >= 0
          ? b.discountFixed
          : 0,
      discount_percent:
        Number.isInteger(b.discountPercent) &&
        b.discountPercent >= 0 &&
        b.discountPercent <= 100
          ? b.discountPercent
          : 0,
      max_uses: Number.isInteger(b.maxUses) && b.maxUses > 0 ? b.maxUses : null,
      expires_at: isDate(b.expiresAt) ? b.expiresAt : null,
    };
    const { data, error } = await supabase
      .from("special_cards")
      .insert(row)
      .select()
      .single();
    if (error) return dbError(res, error);
    res.status(201).json({ success: true, card: data });
  }),
);

app.patch(
  "/api/cards/:uid",
  ah(async (req, res) => {
    if (!isUid(req.params.uid))
      return res
        .status(400)
        .json({ success: false, message: "UID không hợp lệ" });
    const b = req.body || {};
    const patch = {};
    if (typeof b.active === "boolean") patch.active = b.active;
    if (typeof b.label === "string") patch.label = b.label.slice(0, 60);
    if (b.maxUses === null || (Number.isInteger(b.maxUses) && b.maxUses > 0))
      patch.max_uses = b.maxUses;
    if (Object.keys(patch).length === 0)
      return res
        .status(400)
        .json({ success: false, message: "Không có gì để cập nhật" });

    const { data, error } = await supabase
      .from("special_cards")
      .update(patch)
      .eq("uid", req.params.uid.toUpperCase())
      .select()
      .maybeSingle();
    if (error) return dbError(res, error);
    if (!data)
      return res
        .status(404)
        .json({ success: false, message: "Không tìm thấy thẻ" });
    res.json({ success: true, card: data });
  }),
);

app.get("/api/automation", (req, res) => {
  res.json({ success: true, ...automation.snapshot() });
});

app.put("/api/automation/rules/:id", (req, res) => {
  const err = automation.updateRule(req.params.id, req.body || {});
  if (err) return res.status(400).json({ success: false, message: err });
  pushActivity("automation", `Cập nhật luật ${req.params.id}`);
  res.json({ success: true, rules: automation.getRules() });
});

app.post(
  "/api/automation/run/:id",
  ah(async (req, res) => {
    const n = await automation.runNow(req.params.id);
    if (n === null)
      return res.status(400).json({
        success: false,
        message: "Chỉ chạy thủ công được low_stock và daily_report",
      });
    res.json({ success: true, fired: n });
  }),
);

app.post("/api/automation/unlock", (req, res) => {
  if (deviceStatus !== "online")
    return res
      .status(503)
      .json({ success: false, message: "Quầy thanh toán đang offline!" });
  automation.unlock(req.role === "admin" ? "quản trị" : "nhân viên");
  res.json({ success: true });
});

app.get(
  "/api/stats",
  ah(async (req, res) => {
    const days = clampInt(req.query.days, 1, 90, 7);
    const [summary, stock] = await Promise.all([
      supabase.rpc("sales_summary", { p_days: days }),
      supabase.from("product_stock").select("*").eq("active", true),
    ]);
    if (summary.error) return dbError(res, summary.error);
    if (stock.error) return dbError(res, stock.error);

    const lowStock = stock.data.filter(
      (p) => p.in_stock <= p.low_stock_threshold,
    );
    res.json({ success: true, summary: summary.data, lowStock });
  }),
);

app.use("/api", (req, res) =>
  res.status(404).json({ success: false, message: "Không tìm thấy API" }),
);
app.use((err, req, res, next) => {
  console.error("❌ [Unhandled]", err);
  if (res.headersSent) return next(err);
  res.status(500).json({ success: false, message: "Lỗi máy chủ" });
});

process.on("unhandledRejection", (r) =>
  console.error("⚠️ [UnhandledRejection]", r),
);

const server = app.listen(PORT, () => {
  console.log(
    `\n🚀 SMART CHECKOUT BACKEND :${PORT} | DEMO_MODE=${DEMO_MODE}\n`,
  );
});

function shutdown() {
  console.log("🛑 Đang tắt server...");
  mqttClient.end(true);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);