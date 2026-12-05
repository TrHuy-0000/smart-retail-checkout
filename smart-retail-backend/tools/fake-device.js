// =====================================================
// FAKE DEVICE – giả lập ESP32 qua MQTT để test E2E khi không mở Wokwi
// Chạy: npm run simulate   (đọc MQTT_BROKER, DEVICE_ID từ .env)
// Ghi mọi gói Publish/Subscribe ra màn hình + file logs/mqtt-<thời gian>.log
//
// Lệnh gõ vào terminal:
//   scan <UID>        quét thẻ (gửi lookup; nếu backend trả PRODUCT thì thêm vào giỏ)
//   checkout          thanh toán giỏ hiện tại
//   presence on|off   giả lập cảm biến PIR
//   button <action>   giả lập nút bấm (checkout | clear)
//   fail <n>          quét n thẻ lạ liên tiếp (test luật fraud_lock)
//   cart              xem giỏ
//   offline           ngắt kết nối đột ngột (test LWT + luật device_offline)
//   online            kết nối lại
//   quit
// =====================================================
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const mqtt = require("mqtt");

const BROKER = process.env.MQTT_BROKER || "mqtt://broker.hivemq.com:1883";
const DEVICE_ID = process.env.DEVICE_ID || "esp32-checkout-01";
const T = (s) => `smartcheckout/${DEVICE_ID}/${s}`;
const TOPICS = {
  telemetry: T("telemetry"),
  event: T("event"),
  status: T("status"),
  command: T("command"),
  ack: T("ack"),
  lookup: T("lookup"),
};

const logDir = path.join(__dirname, "..", "logs");
fs.mkdirSync(logDir, { recursive: true });
const logFile = path.join(logDir, `mqtt-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
const log = (dir, topic, payload) => {
  const line = `${new Date().toISOString()} ${dir} ${topic} ${payload}`;
  console.log(line);
  fs.appendFileSync(logFile, line + "\n");
};

let cart = []; // {uid, sku, name, price}
let voucher = null; // {uid, fixed, percent, label}
let locked = false;
let pendingCheckout = null;
let client = null;

function connect() {
  client = mqtt.connect(BROKER, {
    clientId: `${DEVICE_ID}-fake-${Math.random().toString(16).slice(2, 8)}`,
    username: process.env.MQTT_USERNAME || undefined,
    password: process.env.MQTT_PASSWORD || undefined,
    keepalive: 15,
    reconnectPeriod: 0,
    will: { topic: TOPICS.status, payload: "offline", qos: 1, retain: true },
  });
  client.on("connect", () => {
    console.log(`✅ Fake device ${DEVICE_ID} đã kết nối ${BROKER}`);
    client.subscribe([TOPICS.command, TOPICS.ack, TOPICS.lookup], { qos: 1 });
    log("SUB", `${TOPICS.command}, ${TOPICS.ack}, ${TOPICS.lookup}`, "");
    pub(TOPICS.status, "online", true);
    telemetry();
  });
  client.on("message", (topic, buf) => {
    const text = buf.toString();
    log("RX ", topic, text);
    let p;
    try {
      p = JSON.parse(text);
    } catch {
      return;
    }
    if (topic === TOPICS.lookup) onLookup(p);
    else if (topic === TOPICS.ack) onAck(p);
    else if (topic === TOPICS.command) onCommand(p);
  });
  client.on("error", (e) => console.error("MQTT error:", e.message));
}

function pub(topic, obj, retain = false) {
  const payload = typeof obj === "string" ? obj : JSON.stringify(obj);
  client.publish(topic, payload, { qos: 1, retain });
  log("TX ", topic, payload);
}

const subtotal = () => cart.reduce((s, i) => s + i.price, 0);
// Cùng công thức với firmware: fixed + subtotal*percent/100 (chia nguyên), không vượt subtotal
const discount = () =>
  voucher ? Math.min(subtotal(), voucher.fixed + Math.floor((subtotal() * voucher.percent) / 100)) : 0;
const total = () => subtotal() - discount();

function telemetry() {
  if (cart.length === 0) voucher = null; // giỏ trống thì bỏ voucher (giống firmware)
  const items = {};
  for (const it of cart) {
    items[it.sku] ??= { sku: it.sku, name: it.name, price: it.price, uids: [] };
    items[it.sku].uids.push(it.uid);
  }
  const t = {
    deviceId: DEVICE_ID,
    cartCount: cart.length,
    subtotal: subtotal(),
    discount: discount(),
    total: total(),
    items: Object.values(items).map((i) => ({ ...i, qty: i.uids.length })),
  };
  if (voucher) t.voucherUid = voucher.uid;
  pub(TOPICS.telemetry, t, true);
}

function onLookup(p) {
  if (p.kind === "ADMIN" && locked) {
    locked = false;
    pub(TOPICS.event, { event: "lock", locked: false, by: "admin_card" });
    return;
  }
  if (locked) return console.log("🔒 Quầy đang khóa – bỏ qua thẻ");
  if (!p.ok) return console.log(`❌ Thẻ ${p.uid} bị từ chối: ${p.error}`);
  if (p.kind === "ADMIN") {
    cart = [];
    console.log("🛡️ ADMIN: đã xóa giỏ hàng");
    return telemetry();
  }
  if (p.kind === "VOUCHER") {
    if (cart.length === 0) return console.log("⚠️ Giỏ hàng trống – chưa áp dụng được voucher");
    if (voucher) return console.log("⚠️ Đã áp dụng voucher rồi");
    voucher = { uid: p.uid, fixed: p.fixed || 0, percent: p.percent || 0, label: p.label };
    console.log(`🏷️ Áp dụng ${p.label}: -${discount()} VND, còn ${total()} VND`);
    return telemetry();
  }
  if (p.kind === "PRODUCT" && !cart.some((c) => c.uid === p.uid)) {
    cart.push({ uid: p.uid, sku: p.sku, name: p.name, price: p.price });
    pub(TOPICS.event, { event: "scan", action: "add", uid: p.uid, sku: p.sku, name: p.name, price: p.price, cartCount: cart.length, total: total() });
    telemetry();
  }
}

function onAck(p) {
  if (!pendingCheckout || p.checkoutId !== pendingCheckout) return;
  pendingCheckout = null;
  if (p.ok) {
    console.log(`🎉 Thanh toán OK: ${p.orderCode} – ${p.total} VND`);
    cart = [];
    telemetry();
  } else console.log(`❌ Thanh toán thất bại: ${p.error}`);
}

function onCommand(p) {
  let ok = true;
  switch (p.cmd) {
    case "sync": // backend vừa khởi động lại -> gửi lại trạng thái + giỏ
      pub(TOPICS.status, "online", true);
      telemetry();
      break;
    case "clear":
      cart = [];
      telemetry();
      console.log(p.reason === "auto_idle" ? "🤖 Bị tự động xóa giỏ (không có khách)" : "🗑️ Xóa giỏ");
      break;
    case "checkout":
      doCheckout();
      break;
    case "remove":
      cart = cart.filter((c) => c.uid !== p.uid);
      telemetry();
      break;
    case "remove_sku": {
      const i = cart.map((c) => c.sku).lastIndexOf(p.sku);
      if (i >= 0) cart.splice(i, 1);
      telemetry();
      break;
    }
    case "alert":
      console.log(`🔔 ALERT [${p.level}] ${p.text}`);
      break;
    case "lock":
      locked = true;
      console.log(`🔒 Quầy bị khóa ${p.seconds}s (${p.reason})`);
      pub(TOPICS.event, { event: "lock", locked: true, seconds: p.seconds, reason: p.reason });
      setTimeout(() => {
        if (!locked) return;
        locked = false;
        pub(TOPICS.event, { event: "lock", locked: false, by: "timeout" });
      }, p.seconds * 1000);
      break;
    case "unlock":
      locked = false;
      pub(TOPICS.event, { event: "lock", locked: false, by: "remote" });
      break;
    default:
      ok = false;
  }
  pub(TOPICS.event, { event: "cmd_result", cmd: p.cmd, ok });
}

function scan(uid) {
  if (voucher && voucher.uid === uid && !locked) {
    voucher = null; // quét lại voucher = gỡ voucher
    console.log("🏷️ Đã gỡ voucher");
    return telemetry();
  }
  const c = cart.find((x) => x.uid === uid);
  if (c && !locked) {
    cart = cart.filter((x) => x.uid !== uid);
    pub(TOPICS.event, { event: "scan", action: "remove", uid, sku: c.sku, name: c.name, price: c.price, cartCount: cart.length, total: total() });
    return telemetry();
  }
  pub(TOPICS.event, { event: "lookup", uid });
}

function doCheckout() {
  if (locked) return console.log("🔒 Quầy đang khóa");
  if (cart.length === 0) return console.log("Giỏ trống");
  pendingCheckout = `${DEVICE_ID}-${Date.now().toString(16).toUpperCase()}`;
  const ev = { event: "checkout", checkoutId: pendingCheckout, items: cart.length, total: total(), uids: cart.map((c) => c.uid) };
  if (voucher) ev.voucherUid = voucher.uid;
  pub(TOPICS.event, ev);
}

connect();
console.log(`📝 Log: ${logFile}`);
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const [cmd, arg] = line.trim().split(/\s+/);
  switch (cmd) {
    case "scan":
      if (arg) scan(arg.toUpperCase());
      break;
    case "checkout":
      doCheckout();
      break;
    case "presence":
      pub(TOPICS.event, { event: "presence", present: arg === "on", ts: Date.now() });
      break;
    case "button":
      pub(TOPICS.event, { event: "button", action: arg || "checkout" });
      if (arg === "clear") onCommand({ cmd: "clear" });
      else doCheckout();
      break;
    case "fail": {
      const n = parseInt(arg || "3", 10);
      for (let i = 0; i < n; i++) scan(`DE:AD:BE:${(0xa0 + i).toString(16).toUpperCase()}`);
      break;
    }
    case "cart":
      console.table(cart);
      break;
    case "offline":
      client.stream.destroy(); // ngắt đột ngột -> broker gửi LWT "offline"
      console.log("📴 Đã ngắt đột ngột (broker sẽ phát LWT sau keepalive)");
      break;
    case "online":
      if (!client.connected) connect();
      break;
    case "quit":
      pub(TOPICS.status, "offline", true);
      client.end(false, {}, () => process.exit(0));
      break;
    default:
      if (cmd) console.log("Lệnh: scan <UID> | checkout | presence on|off | button checkout|clear | fail <n> | cart | offline | online | quit");
  }
});
