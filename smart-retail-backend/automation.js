// =====================================================
// AUTOMATION ENGINE – Tầng 3 (Middleware)
// Các luật tự động chạy trên backend, không cần người bấm:
//   R1 idle_clear     : giỏ có hàng + không có khách + không thao tác  -> cảnh báo rồi tự xóa giỏ
//   R2 low_stock      : tồn kho <= ngưỡng (định kỳ + sau mỗi đơn)       -> cảnh báo dashboard/Telegram
//   R3 device_offline : quầy mất kết nối quá N giây                    -> cảnh báo nghiêm trọng
//   R4 fraud_lock     : quét lỗi liên tiếp nhiều lần trong cửa sổ thời gian -> khóa quầy tạm thời
//   R5 daily_report   : lịch hằng ngày                                  -> gửi báo cáo doanh thu
//
// Module không phụ thuộc MQTT/Supabase: mọi tác vụ bên ngoài được truyền vào qua `deps`,
// nên có thể kiểm thử bằng đồng hồ giả (xem test/automation.test.js).
// =====================================================

const fs = require("fs");

const RULE_DEFS = {
  idle_clear: {
    name: "Tự xóa giỏ khi khách bỏ đi",
    description:
      "Giỏ có hàng, cảm biến PIR không thấy khách và không có thao tác trong idleSec giây -> cảnh báo trước warnSec giây rồi gửi lệnh xóa giỏ xuống ESP32.",
    params: { idleSec: 60, warnSec: 15 },
  },
  low_stock: {
    name: "Cảnh báo tồn kho thấp",
    description:
      "Kiểm tra định kỳ mỗi intervalMin phút và ngay sau mỗi đơn hàng. Sản phẩm có tồn kho <= ngưỡng sẽ được cảnh báo (mỗi sản phẩm tối đa 1 lần trong cooldownMin phút).",
    params: { intervalMin: 5, cooldownMin: 60 },
  },
  device_offline: {
    name: "Cảnh báo quầy mất kết nối",
    description:
      "Quầy (ESP32) offline liên tục quá graceSec giây -> cảnh báo nghiêm trọng. Khi quầy online lại sẽ báo đã khôi phục.",
    params: { graceSec: 30 },
  },
  fraud_lock: {
    name: "Khóa quầy khi quét lỗi liên tục",
    description:
      "Có maxFailures lần quét/thanh toán bị từ chối trong windowSec giây (thẻ lạ, hàng đã bán, voucher sai...) -> gửi lệnh khóa quầy lockSec giây và báo nhân viên. Mở khóa bằng thẻ ADMIN hoặc từ dashboard.",
    params: { maxFailures: 3, windowSec: 60, lockSec: 30 },
  },
  daily_report: {
    name: "Báo cáo doanh thu hằng ngày",
    description:
      "Đến đúng giờ hour (giờ máy chủ) mỗi ngày, tổng hợp doanh thu trong ngày và gửi lên dashboard/Telegram.",
    params: { hour: 21 },
  },
};

const PARAM_LIMITS = {
  idleSec: [10, 3600],
  warnSec: [0, 600],
  intervalMin: [1, 1440],
  cooldownMin: [1, 10080],
  graceSec: [5, 3600],
  maxFailures: [2, 20],
  windowSec: [10, 3600],
  lockSec: [5, 3600],
  hour: [0, 23],
};

// Hơn số này sản phẩm cần báo cùng lúc thì gộp thành 1 cảnh báo
const LOW_STOCK_GROUP_MIN = 3;

// Lỗi được tính là "quét bất thường" cho luật fraud_lock
const FAILURE_CODES = new Set([
  "UNKNOWN_UID",
  "NOT_IN_STOCK",
  "CARD_INACTIVE",
  "VOUCHER_INVALID",
  "INVALID_UID",
]);

class AutomationEngine {
  /**
   * @param {object} deps
   * @param {(cmd: object) => void} deps.sendCommand  gửi lệnh xuống thiết bị (MQTT command)
   * @param {(event: object) => void} deps.notify     đẩy cảnh báo lên dashboard/Telegram
   * @param {() => Promise<object[]>} deps.fetchStock danh sách product_stock đang bán
   * @param {() => Promise<object>} [deps.fetchDailySummary]
   * @param {(event: object) => void} [deps.saveEvent] lưu lịch sử (Supabase)
   * @param {() => number} [deps.now]
   * @param {string} [deps.configFile] file JSON lưu cấu hình luật
   */
  constructor(deps) {
    this.deps = deps;
    this.now = deps.now || Date.now;
    this.rules = {};
    for (const [id, def] of Object.entries(RULE_DEFS)) {
      this.rules[id] = { enabled: true, params: { ...def.params } };
    }
    this.loadConfig();

    this.history = [];
    this.seq = 0;

    // Trạng thái hệ thống mà các luật quan sát
    this.state = {
      deviceStatus: "offline",
      offlineSince: this.now(),
      offlineAlerted: false,
      cartCount: 0,
      presence: false,
      lastActivityAt: this.now(),
      idlePhase: "ACTIVE", // ACTIVE -> WARNED -> CLEARED
      failures: [],
      lockedUntil: 0,
      lastStockCheck: 0,
      lowStockAlertedAt: {},
      lastReportDay: null,
    };
  }

  // ---------- Cấu hình ----------
  loadConfig() {
    const f = this.deps.configFile;
    if (!f || !fs.existsSync(f)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(f, "utf8"));
      for (const [id, r] of Object.entries(saved)) {
        if (!this.rules[id]) continue;
        this.updateRule(id, r, { persist: false });
      }
    } catch (e) {
      console.warn("⚠️ [Automation] Không đọc được cấu hình:", e.message);
    }
  }

  saveConfig() {
    const f = this.deps.configFile;
    if (!f) return;
    try {
      fs.writeFileSync(f, JSON.stringify(this.rules, null, 2));
    } catch (e) {
      console.warn("⚠️ [Automation] Không lưu được cấu hình:", e.message);
    }
  }

  getRules() {
    return Object.entries(RULE_DEFS).map(([id, def]) => ({
      id,
      name: def.name,
      description: def.description,
      enabled: this.rules[id].enabled,
      params: { ...this.rules[id].params },
    }));
  }

  /** Trả về null nếu hợp lệ, ngược lại là thông báo lỗi */
  updateRule(id, patch, { persist = true } = {}) {
    const rule = this.rules[id];
    if (!rule) return "Không có luật này";
    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== "boolean") return "enabled phải là true/false";
    }
    const nextParams = { ...rule.params };
    if (patch.params !== undefined) {
      if (typeof patch.params !== "object" || patch.params === null)
        return "params không hợp lệ";
      for (const [k, v] of Object.entries(patch.params)) {
        if (!(k in rule.params)) return `Tham số ${k} không tồn tại`;
        const [min, max] = PARAM_LIMITS[k];
        if (!Number.isInteger(v) || v < min || v > max)
          return `${k} phải là số nguyên trong [${min}, ${max}]`;
        nextParams[k] = v;
      }
    }
    if (patch.enabled !== undefined) rule.enabled = patch.enabled;
    rule.params = nextParams;
    if (persist) this.saveConfig();
    return null;
  }

  isLocked() {
    return this.state.lockedUntil > this.now();
  }

  // ---------- Phát sự kiện ----------
  fire(rule, level, text, data = {}) {
    const ev = {
      id: ++this.seq,
      ts: new Date(this.now()).toISOString(),
      rule,
      level, // info | warning | critical
      text,
      data,
    };
    this.history.unshift(ev);
    if (this.history.length > 100) this.history.pop();
    try {
      this.deps.notify(ev);
    } catch (e) {
      console.error("❌ [Automation] notify:", e.message);
    }
    if (this.deps.saveEvent) {
      Promise.resolve()
        .then(() => this.deps.saveEvent(ev))
        .catch(() => {});
    }
    return ev;
  }

  command(cmd) {
    try {
      this.deps.sendCommand(cmd);
    } catch (e) {
      console.error("❌ [Automation] sendCommand:", e.message);
    }
  }

  touch() {
    this.state.lastActivityAt = this.now();
    this.state.idlePhase = "ACTIVE";
  }

  // ---------- Đầu vào từ MQTT ----------
  onStatus(status) {
    const s = this.state;
    if (status === "online") {
      if (s.offlineAlerted && this.rules.device_offline.enabled) {
        const sec = Math.round((this.now() - s.offlineSince) / 1000);
        this.fire("device_offline", "info", `Quầy đã kết nối lại sau ${sec} giây mất kết nối`);
      }
      s.deviceStatus = "online";
      s.offlineSince = null;
      s.offlineAlerted = false;
      this.touch();
    } else if (s.deviceStatus !== "offline") {
      s.deviceStatus = "offline";
      s.offlineSince = this.now();
      s.offlineAlerted = false;
    }
  }

  onTelemetry(t) {
    const prev = this.state.cartCount;
    this.state.cartCount = Number.isFinite(t.cartCount) ? t.cartCount : 0;
    if (this.state.cartCount !== prev) this.touch();
  }

  onEvent(p) {
    const kind = p.event === "scan" ? "scan" : p.event;
    switch (kind) {
      case "presence":
        this.state.presence = !!p.present;
        if (p.present) this.touch();
        break;
      case "scan":
      case "button":
      case "lookup":
      case "checkout":
        this.touch();
        break;
      case "lock":
        if (p.locked === false) this.state.lockedUntil = 0;
        break;
    }
  }

  onLookupResult(ok, error) {
    if (!ok) this.recordFailure(error);
  }

  onCheckoutResult(ok, error) {
    if (ok) {
      this.state.failures = [];
      this.checkLowStock(true).catch(() => {});
    } else {
      this.recordFailure(error);
    }
  }

  recordFailure(error) {
    if (!FAILURE_CODES.has(error)) return;
    const r = this.rules.fraud_lock;
    if (!r.enabled || this.isLocked()) return;
    const now = this.now();
    const s = this.state;
    s.failures = s.failures.filter((t) => now - t < r.params.windowSec * 1000);
    s.failures.push(now);
    if (s.failures.length >= r.params.maxFailures) {
      const n = s.failures.length;
      s.failures = [];
      s.lockedUntil = now + r.params.lockSec * 1000;
      this.command({ cmd: "lock", seconds: r.params.lockSec, reason: "too_many_failures" });
      this.fire(
        "fraud_lock",
        "critical",
        `${n} lần quét bị từ chối trong ${r.params.windowSec}s (lỗi cuối: ${error}) – đã khóa quầy ${r.params.lockSec}s`,
        { failures: n, lastError: error },
      );
    }
  }

  unlock(by = "dashboard") {
    this.state.lockedUntil = 0;
    this.state.failures = [];
    this.command({ cmd: "unlock" });
    this.fire("fraud_lock", "info", `Quầy được mở khóa (${by})`);
  }

  // ---------- Vòng lặp luật (gọi mỗi vài giây) ----------
  async tick() {
    this.tickIdle();
    this.tickOffline();
    await this.checkLowStock(false).catch((e) =>
      console.error("❌ [Automation] low_stock:", e.message),
    );
    await this.tickDailyReport().catch((e) =>
      console.error("❌ [Automation] daily_report:", e.message),
    );
  }

  tickIdle() {
    const r = this.rules.idle_clear;
    const s = this.state;
    if (!r.enabled || s.deviceStatus !== "online" || s.cartCount === 0 || s.presence || this.isLocked())
      return;
    const idleMs = this.now() - s.lastActivityAt;
    const { idleSec, warnSec } = r.params;
    const warnAt = Math.max(0, idleSec - warnSec) * 1000;

    if (s.idlePhase === "ACTIVE" && warnSec > 0 && idleMs >= warnAt && idleMs < idleSec * 1000) {
      s.idlePhase = "WARNED";
      this.command({
        cmd: "alert",
        level: "warning",
        text: `KHONG CO KHACH - XOA GIO SAU ${warnSec}s`,
      });
      this.fire("idle_clear", "warning", `Giỏ ${s.cartCount} món bị bỏ quên – sẽ tự xóa sau ${warnSec}s`);
    } else if (s.idlePhase !== "CLEARED" && idleMs >= idleSec * 1000) {
      s.idlePhase = "CLEARED";
      const n = s.cartCount;
      this.command({ cmd: "clear", reason: "auto_idle" });
      this.fire("idle_clear", "info", `Đã tự xóa giỏ ${n} món sau ${idleSec}s không có khách`);
    }
  }

  tickOffline() {
    const r = this.rules.device_offline;
    const s = this.state;
    if (!r.enabled || s.deviceStatus !== "offline" || s.offlineAlerted || !s.offlineSince) return;
    if (this.now() - s.offlineSince >= r.params.graceSec * 1000) {
      s.offlineAlerted = true;
      this.fire(
        "device_offline",
        "critical",
        `Quầy thanh toán mất kết nối quá ${r.params.graceSec} giây – kiểm tra WiFi/nguồn ESP32`,
      );
    }
  }

  async checkLowStock(force) {
    const r = this.rules.low_stock;
    if (!r.enabled) return [];
    const now = this.now();
    if (!force && now - this.state.lastStockCheck < r.params.intervalMin * 60_000) return [];
    this.state.lastStockCheck = now;

    const stock = await this.deps.fetchStock();
    const low = stock.filter((p) => p.active !== false && p.in_stock <= p.low_stock_threshold);
    const fired = [];
    const due = low.filter((p) => now - (this.state.lowStockAlertedAt[p.sku] || 0) >= r.params.cooldownMin * 60_000);
    for (const p of due) this.state.lowStockAlertedAt[p.sku] = now;

    // Nhiều sản phẩm cùng thấp → gộp 1 cảnh báo để không spam web/Telegram
    if (due.length > LOW_STOCK_GROUP_MIN) {
      const out = due.filter((p) => p.in_stock === 0);
      const names = due.slice(0, 5).map((p) => `${p.sku} (${p.in_stock})`).join(", ");
      fired.push(
        this.fire(
          "low_stock",
          out.length ? "critical" : "warning",
          `${due.length} sản phẩm tồn kho thấp${out.length ? `, ${out.length} hết hàng` : ""}: ${names}${due.length > 5 ? ", ..." : ""}`,
          { count: due.length, outOfStock: out.length, items: due.map((p) => ({ sku: p.sku, inStock: p.in_stock, threshold: p.low_stock_threshold })) },
        ),
      );
      due.length = 0;
    }

    for (const p of due) {
      fired.push(
        this.fire(
          "low_stock",
          p.in_stock === 0 ? "critical" : "warning",
          `${p.name} (${p.sku}) chỉ còn ${p.in_stock} cái (ngưỡng ${p.low_stock_threshold})`,
          { sku: p.sku, inStock: p.in_stock, threshold: p.low_stock_threshold },
        ),
      );
    }
    // Hết cảnh báo khi đã nhập lại hàng
    for (const sku of Object.keys(this.state.lowStockAlertedAt)) {
      if (!low.some((p) => p.sku === sku)) delete this.state.lowStockAlertedAt[sku];
    }
    return fired;
  }

  async tickDailyReport(force = false) {
    const r = this.rules.daily_report;
    if (!r.enabled || !this.deps.fetchDailySummary) return null;
    const d = new Date(this.now());
    const day = d.toISOString().slice(0, 10);
    if (!force && (d.getHours() !== r.params.hour || this.state.lastReportDay === day)) return null;
    this.state.lastReportDay = day;

    const t = await this.deps.fetchDailySummary();
    return this.fire(
      "daily_report",
      "info",
      `Báo cáo ngày ${day} (24 giờ qua): ${t.orders} đơn, ${t.items} món, doanh thu ${Number(t.revenue).toLocaleString("vi-VN")} VND`,
      t,
    );
  }

  /** Chạy thủ công 1 luật từ dashboard (để demo/kiểm thử) */
  async runNow(id) {
    switch (id) {
      case "low_stock": {
        this.state.lowStockAlertedAt = {};
        const fired = await this.checkLowStock(true);
        if (fired.length === 0) this.fire("low_stock", "info", "Đã kiểm tra tồn kho: không có sản phẩm dưới ngưỡng");
        return fired.length;
      }
      case "daily_report":
        await this.tickDailyReport(true);
        return 1;
      default:
        return null;
    }
  }

  snapshot() {
    const s = this.state;
    return {
      rules: this.getRules(),
      history: this.history.slice(0, 50),
      state: {
        deviceStatus: s.deviceStatus,
        cartCount: s.cartCount,
        presence: s.presence,
        idlePhase: s.idlePhase,
        idleSeconds: Math.round((this.now() - s.lastActivityAt) / 1000),
        locked: this.isLocked(),
        lockedUntil: this.isLocked() ? new Date(s.lockedUntil).toISOString() : null,
        recentFailures: s.failures.length,
      },
    };
  }
}

module.exports = { AutomationEngine, RULE_DEFS, FAILURE_CODES };
