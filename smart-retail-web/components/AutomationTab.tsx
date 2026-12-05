"use client";
import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Info,
  Lock,
  Play,
  Save,
  ShieldAlert,
  Unlock,
} from "lucide-react";
import {
  api,
  type AlertEvent,
  type AutomationRule,
  type AutomationState,
  type Role,
} from "../lib/api";
import { btnGhost, btnPrimary, errMsg, inputCls, type ToastFn } from "./ui";

interface Props {
  role: Role;
  alerts: AlertEvent[];
  locked: boolean;
  online: boolean;
  toast: ToastFn;
}

const PARAM_LABEL: Record<string, string> = {
  idleSec: "Thời gian chờ (giây)",
  warnSec: "Cảnh báo trước (giây)",
  intervalMin: "Chu kỳ kiểm tra (phút)",
  cooldownMin: "Không báo lặp trong (phút)",
  graceSec: "Cho phép mất kết nối (giây)",
  maxFailures: "Số lần lỗi tối đa",
  windowSec: "Trong khoảng (giây)",
  lockSec: "Thời gian khóa (giây)",
  hour: "Giờ gửi báo cáo (0-23)",
};

const IDLE_PHASE: Record<string, string> = {
  ACTIVE: "Đang có thao tác",
  WARNED: "Đã cảnh báo, sắp xóa giỏ",
  CLEARED: "Đã tự xóa giỏ",
};

export const levelStyle = (level: string) =>
  level === "critical"
    ? "border-[#C4303C] bg-[#C4303C]/10 text-[#8E1C27]"
    : level === "warning"
      ? "border-[#E0A100] bg-[#F4C430]/15 text-[#6B4E00]"
      : "border-[#D3D7E5] bg-white text-[#141A33]";

const LevelIcon = ({ level }: { level: string }) =>
  level === "critical" ? (
    <ShieldAlert className="h-4 w-4 shrink-0" />
  ) : level === "warning" ? (
    <AlertTriangle className="h-4 w-4 shrink-0" />
  ) : (
    <Info className="h-4 w-4 shrink-0" />
  );

function RuleCard({
  rule,
  isAdmin,
  onSaved,
  toast,
}: {
  rule: AutomationRule;
  isAdmin: boolean;
  onSaved: () => void;
  toast: ToastFn;
}) {
  // Chỉ giữ các ô đang sửa; phần còn lại luôn lấy từ server (tải lại 5s/lần không ghi đè)
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const params = { ...rule.params, ...draft };
  const dirty = Object.keys(draft).some((k) => draft[k] !== rule.params[k]);
  const runnable = rule.id === "low_stock" || rule.id === "daily_report";

  const save = async (body: Partial<AutomationRule>, msg: string) => {
    setBusy(true);
    try {
      await api(`/api/automation/rules/${rule.id}`, {
        method: "PUT",
        body: JSON.stringify(body),
      });
      if (body.params) setDraft({});
      toast(msg);
      onSaved();
    } catch (e) {
      toast(errMsg(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const runNow = async () => {
    setBusy(true);
    try {
      await api(`/api/automation/run/${rule.id}`, { method: "POST" });
      toast("Đã chạy luật, xem kết quả ở nhật ký bên phải");
    } catch (e) {
      toast(errMsg(e), "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-xl border border-[#D3D7E5] bg-white p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-semibold">{rule.name}</h3>
          <p className="mt-1 text-sm text-[#5B6283]">{rule.description}</p>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[#1F2A5C]"
            checked={rule.enabled}
            disabled={!isAdmin || busy}
            onChange={(e) =>
              save(
                { enabled: e.target.checked },
                e.target.checked ? "Đã bật luật" : "Đã tắt luật",
              )
            }
          />
          {rule.enabled ? "Đang bật" : "Đang tắt"}
        </label>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {Object.entries(params).map(([k, v]) => (
          <label key={k} className="block text-xs">
            <span className="mb-1 block text-[#5B6283]">
              {PARAM_LABEL[k] ?? k}
            </span>
            <input
              type="number"
              className={inputCls}
              value={v}
              disabled={!isAdmin || busy}
              onChange={(e) =>
                setDraft((d) => ({ ...d, [k]: Number(e.target.value) }))
              }
            />
          </label>
        ))}
      </div>

      {isAdmin && (dirty || runnable) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {dirty && (
            <button
              className={btnPrimary}
              disabled={busy}
              onClick={() => save({ params }, "Đã lưu tham số")}
            >
              <Save className="h-4 w-4" /> Lưu tham số
            </button>
          )}
          {runnable && (
            <button className={btnGhost} disabled={busy} onClick={runNow}>
              <Play className="h-4 w-4" /> Chạy ngay
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export default function AutomationTab({
  role,
  alerts,
  locked,
  online,
  toast,
}: Props) {
  const [data, setData] = useState<AutomationState | null>(null);
  const isAdmin = role === "admin";

  const load = useCallback(() => {
    api<AutomationState>("/api/automation")
      .then(setData)
      .catch((e) => toast(errMsg(e), "err"));
  }, [toast]);

  // Tải lại khi có cảnh báo mới và mỗi 5 giây (đồng hồ trạng thái luật)
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load, alerts.length]);

  const unlock = async () => {
    try {
      await api("/api/automation/unlock", { method: "POST" });
      toast("Đã gửi lệnh mở khóa quầy");
      load();
    } catch (e) {
      toast(errMsg(e), "err");
    }
  };

  const st = data?.state;
  const history = alerts.length ? alerts : (data?.history ?? []);

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-5">
      <div className="space-y-4 lg:col-span-3">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5" />
          <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold">
            Luật tự động (Automation Engine)
          </h2>
        </div>
        {!isAdmin && (
          <p className="rounded-md bg-[#F1F2F7] px-3 py-2 text-sm text-[#5B6283]">
            Bạn đang đăng nhập với quyền nhân viên: chỉ xem được luật, không
            chỉnh sửa.
          </p>
        )}
        <ul className="space-y-4">
          {data?.rules.map((r) => (
            <RuleCard
              key={r.id}
              rule={r}
              isAdmin={isAdmin}
              onSaved={load}
              toast={toast}
            />
          )) ?? <p className="text-sm text-[#5B6283]">Đang tải...</p>}
        </ul>
      </div>

      <aside className="space-y-6 lg:col-span-2">
        <section className="rounded-xl bg-[#1F2A5C] p-5 text-white">
          <h2 className="font-[family-name:var(--font-display)] text-lg font-semibold">
            Trạng thái quầy
          </h2>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-[#B9C0E0]">Kết nối</dt>
              <dd>{online ? "Online" : "Offline"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#B9C0E0]">Cảm biến PIR</dt>
              <dd>{st?.presence ? "Có khách" : "Không có khách"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#B9C0E0]">Không thao tác</dt>
              <dd>{st ? `${st.idleSeconds}s` : "–"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#B9C0E0]">Trạng thái giỏ</dt>
              <dd>{st ? IDLE_PHASE[st.idlePhase] : "–"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#B9C0E0]">Lỗi quét gần đây</dt>
              <dd>{st?.recentFailures ?? 0}</dd>
            </div>
          </dl>
          <div
            className={`mt-4 flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 ${locked || st?.locked ? "bg-[#C4303C]" : "bg-[#2D3B80]"}`}
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              {locked || st?.locked ? (
                <>
                  <Lock className="h-4 w-4" /> Quầy đang bị khóa
                </>
              ) : (
                <>
                  <Unlock className="h-4 w-4" /> Quầy hoạt động bình thường
                </>
              )}
            </span>
            {(locked || st?.locked) && (
              <button
                onClick={unlock}
                disabled={!online}
                className="rounded-md bg-white px-3 py-1 text-sm font-semibold text-[#C4303C] disabled:opacity-50"
              >
                Mở khóa
              </button>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-[#D3D7E5] bg-white">
          <h2 className="border-b border-[#D3D7E5] px-5 py-3 font-[family-name:var(--font-display)] text-lg font-semibold">
            Nhật ký cảnh báo
          </h2>
          {history.length === 0 ? (
            <p className="px-5 py-6 text-sm text-[#5B6283]">
              Chưa có cảnh báo nào.
            </p>
          ) : (
            <ul className="max-h-[32rem] space-y-2 overflow-y-auto p-3">
              {history.map((a) => (
                <li
                  key={a.id}
                  className={`flex gap-2 rounded-lg border px-3 py-2 text-sm ${levelStyle(a.level)}`}
                >
                  <LevelIcon level={a.level} />
                  <div className="min-w-0 flex-1">
                    <p>{a.text}</p>
                    <p className="mt-0.5 font-[family-name:var(--font-mono)] text-[11px] opacity-70">
                      {a.rule} · {new Date(a.ts).toLocaleString("vi-VN")}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}
