// Kiểm thử các luật tự động bằng đồng hồ giả – chạy: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const { AutomationEngine } = require("../automation");

function setup({ stock = [], summary = { orders: 3, items: 5, revenue: 1500000 }, start } = {}) {
  let now = start ?? new Date(2026, 11, 3, 10, 0, 0).getTime();
  const commands = [];
  const events = [];
  const engine = new AutomationEngine({
    now: () => now,
    sendCommand: (c) => commands.push(c),
    notify: (e) => events.push(e),
    fetchStock: async () => stock,
    fetchDailySummary: async () => summary,
  });
  const advance = (sec) => {
    now += sec * 1000;
  };
  return { engine, commands, events, advance, setNow: (t) => (now = t) };
}

// ---------- R1 idle_clear ----------
test("idle_clear: cảnh báo rồi tự xóa giỏ khi không có khách", () => {
  const { engine, commands, events, advance } = setup();
  engine.onStatus("online");
  engine.onTelemetry({ cartCount: 2 });
  engine.onEvent({ event: "presence", present: false });

  advance(44);
  engine.tickIdle();
  assert.equal(commands.length, 0, "chưa đến lúc cảnh báo");

  advance(1); // 45s = idleSec(60) - warnSec(15)
  engine.tickIdle();
  assert.deepEqual(commands[0].cmd, "alert");
  assert.equal(events.at(-1).level, "warning");

  advance(15); // 60s
  engine.tickIdle();
  assert.deepEqual(commands[1], { cmd: "clear", reason: "auto_idle" });

  advance(30);
  engine.tickIdle();
  assert.equal(commands.length, 2, "không xóa lặp lại");
});

test("idle_clear: không xóa khi khách vẫn đứng ở quầy (PIR = true)", () => {
  const { engine, commands, advance } = setup();
  engine.onStatus("online");
  engine.onTelemetry({ cartCount: 3 });
  engine.onEvent({ event: "presence", present: true });
  advance(600);
  engine.tickIdle();
  assert.equal(commands.length, 0);
});

test("idle_clear: thao tác quét thẻ reset bộ đếm", () => {
  const { engine, commands, advance } = setup();
  engine.onStatus("online");
  engine.onTelemetry({ cartCount: 1 });
  advance(50);
  engine.onEvent({ event: "scan", action: "add" });
  advance(40);
  engine.tickIdle();
  assert.equal(commands.length, 0);
});

test("idle_clear: không chạy khi luật bị tắt", () => {
  const { engine, commands, advance } = setup();
  assert.equal(engine.updateRule("idle_clear", { enabled: false }, { persist: false }), null);
  engine.onStatus("online");
  engine.onTelemetry({ cartCount: 1 });
  advance(999);
  engine.tickIdle();
  assert.equal(commands.length, 0);
});

// ---------- R2 low_stock ----------
test("low_stock: cảnh báo sản phẩm dưới ngưỡng, có cooldown", async () => {
  const stock = [
    { sku: "TSHIRT-01", name: "Áo thun", in_stock: 1, low_stock_threshold: 2, active: true },
    { sku: "JEANS-01", name: "Quần jean", in_stock: 10, low_stock_threshold: 2, active: true },
    { sku: "HAT-01", name: "Mũ", in_stock: 0, low_stock_threshold: 1, active: true },
  ];
  const { engine, events, advance } = setup({ stock });
  const fired = await engine.checkLowStock(true);
  assert.equal(fired.length, 2);
  assert.equal(events.find((e) => e.data.sku === "HAT-01").level, "critical");

  advance(10 * 60);
  assert.equal((await engine.checkLowStock(true)).length, 0, "đang cooldown");

  advance(60 * 60);
  assert.equal((await engine.checkLowStock(true)).length, 2, "hết cooldown báo lại");
});

test("low_stock: chạy theo chu kỳ intervalMin", async () => {
  const stock = [{ sku: "A", name: "A", in_stock: 0, low_stock_threshold: 1 }];
  const { engine, advance } = setup({ stock });
  assert.equal((await engine.checkLowStock(false)).length, 1);
  advance(60);
  stock.push({ sku: "B", name: "B", in_stock: 0, low_stock_threshold: 1 });
  assert.equal((await engine.checkLowStock(false)).length, 0, "chưa đủ 5 phút");
  advance(5 * 60);
  assert.equal((await engine.checkLowStock(false)).length, 1);
});

// ---------- R3 device_offline ----------
test("device_offline: cảnh báo sau graceSec và báo khôi phục", () => {
  const { engine, events, advance } = setup();
  engine.onStatus("online");
  engine.onStatus("offline");
  advance(29);
  engine.tickOffline();
  assert.equal(events.length, 0);
  advance(1);
  engine.tickOffline();
  assert.equal(events[0].level, "critical");
  engine.tickOffline();
  assert.equal(events.length, 1, "chỉ báo 1 lần");
  advance(10);
  engine.onStatus("online");
  assert.equal(events[1].level, "info");
  assert.match(events[1].text, /40 giây/);
});

test("device_offline: rớt mạng ngắn hơn graceSec thì không báo", () => {
  const { engine, events, advance } = setup();
  engine.onStatus("online");
  engine.onStatus("offline");
  advance(10);
  engine.onStatus("online");
  advance(100);
  engine.tickOffline();
  assert.equal(events.length, 0);
});

// ---------- R4 fraud_lock ----------
test("fraud_lock: 3 lần quét lỗi trong 60s -> khóa quầy", () => {
  const { engine, commands, events, advance } = setup();
  engine.onLookupResult(false, "UNKNOWN_UID");
  advance(5);
  engine.onLookupResult(false, "NOT_IN_STOCK");
  advance(5);
  assert.equal(commands.length, 0);
  engine.onCheckoutResult(false, "VOUCHER_INVALID");
  assert.deepEqual(commands[0], { cmd: "lock", seconds: 30, reason: "too_many_failures" });
  assert.equal(events[0].level, "critical");
  assert.ok(engine.isLocked());

  engine.onLookupResult(false, "UNKNOWN_UID");
  assert.equal(commands.length, 1, "đang khóa thì không khóa chồng");

  advance(31);
  assert.ok(!engine.isLocked(), "tự hết khóa sau lockSec");
});

test("fraud_lock: lỗi rải rác ngoài cửa sổ thời gian không khóa", () => {
  const { engine, commands, advance } = setup();
  engine.onLookupResult(false, "UNKNOWN_UID");
  advance(40);
  engine.onLookupResult(false, "UNKNOWN_UID");
  advance(40);
  engine.onLookupResult(false, "UNKNOWN_UID");
  assert.equal(commands.length, 0);
});

test("fraud_lock: lỗi server (DB_ERROR) không bị tính là gian lận", () => {
  const { engine, commands } = setup();
  for (let i = 0; i < 5; i++) engine.onCheckoutResult(false, "DB_ERROR");
  assert.equal(commands.length, 0);
});

test("fraud_lock: mở khóa thủ công gửi lệnh unlock", () => {
  const { engine, commands } = setup();
  for (let i = 0; i < 3; i++) engine.onLookupResult(false, "UNKNOWN_UID");
  engine.unlock("test");
  assert.deepEqual(commands.at(-1), { cmd: "unlock" });
  assert.ok(!engine.isLocked());
});

// ---------- R5 daily_report ----------
test("daily_report: gửi đúng giờ, mỗi ngày 1 lần", async () => {
  const { engine, events, setNow } = setup();
  setNow(new Date(2026, 11, 3, 20, 59).getTime());
  await engine.tickDailyReport();
  assert.equal(events.length, 0);
  setNow(new Date(2026, 11, 3, 21, 0).getTime());
  await engine.tickDailyReport();
  assert.equal(events.length, 1);
  assert.match(events[0].text, /3 đơn/);
  setNow(new Date(2026, 11, 3, 21, 30).getTime());
  await engine.tickDailyReport();
  assert.equal(events.length, 1);
});

// ---------- Cấu hình ----------
test("updateRule: kiểm tra giới hạn tham số", () => {
  const { engine } = setup();
  assert.match(engine.updateRule("idle_clear", { params: { idleSec: 1 } }, { persist: false }), /idleSec/);
  assert.match(engine.updateRule("nope", {}, { persist: false }), /Không có luật/);
  assert.match(engine.updateRule("fraud_lock", { params: { foo: 1 } }, { persist: false }), /foo/);
  assert.equal(engine.updateRule("fraud_lock", { params: { lockSec: 60 } }, { persist: false }), null);
  assert.equal(engine.getRules().find((r) => r.id === "fraud_lock").params.lockSec, 60);
});

test("low_stock: nhiều sản phẩm thấp cùng lúc → gộp 1 cảnh báo", async () => {
  const stock = Array.from({ length: 30 }, (_, i) => ({
    sku: `SKU-${i}`, name: `SP ${i}`, in_stock: i === 0 ? 0 : 1, low_stock_threshold: 2, active: true,
  }));
  const { engine, events, advance } = setup({ stock });
  const fired = await engine.checkLowStock(true);
  assert.equal(fired.length, 1);
  assert.equal(events[0].level, "critical", "có 1 món hết hàng");
  assert.equal(events[0].data.count, 30);
  advance(10 * 60);
  assert.equal((await engine.checkLowStock(true)).length, 0, "đang cooldown");
});
