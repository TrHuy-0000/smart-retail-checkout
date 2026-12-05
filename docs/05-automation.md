# Tuần 5 & 7 – Middleware / Automation Engine

Mã nguồn: `smart-retail-backend/automation.js` (luật), tích hợp trong `server.js`, kiểm thử ở `test/automation.test.js`.
Middleware **xử lý** chứ không chỉ chuyển tiếp: tự đánh giá ngưỡng, lịch và trạng thái, rồi **tự gửi lệnh xuống thiết bị** hoặc phát cảnh báo.

## 1. Các luật
| ID | Loại | Điều kiện (trigger) | Hành động | Tham số mặc định |
|---|---|---|---|---|
| `idle_clear` | State + timer | Quầy online, giỏ > 0, PIR không thấy khách, không thao tác | Ở mốc `idleSec − warnSec`: lệnh `alert` (LED đỏ nháy, còi, chữ trên TFT) + cảnh báo web. Ở mốc `idleSec`: lệnh `clear {reason:auto_idle}` | `idleSec=60`, `warnSec=15` |
| `low_stock` | Threshold + scheduler | `in_stock ≤ low_stock_threshold` của sản phẩm đang bán; kiểm tra mỗi `intervalMin` và **ngay sau mỗi đơn** | Cảnh báo `warning` (hết hẳn = `critical`) lên web + Telegram; không báo lặp trong `cooldownMin` | `intervalMin=5`, `cooldownMin=60` |
| `device_offline` | Timeout | Trạng thái `offline` (từ LWT) kéo dài ≥ `graceSec` | Cảnh báo `critical`; khi online lại → báo đã khôi phục và thời gian mất kết nối | `graceSec=30` |
| `fraud_lock` | Đếm sự kiện trong cửa sổ trượt | ≥ `maxFailures` lần quét/thanh toán bị từ chối trong `windowSec` | Lệnh `lock {seconds}` → ESP32 khóa quầy, báo động; cảnh báo `critical`. Mở khóa: thẻ ADMIN, nút trên web, hoặc hết giờ | `maxFailures=3`, `windowSec=60`, `lockSec=30` |
| `daily_report` | Scheduler | Đến giờ `hour` mỗi ngày (giờ máy chủ) | Tổng hợp số đơn, số món, doanh thu 24 giờ qua → web + Telegram | `hour=21` |

Kế hoạch yêu cầu tối thiểu 2 luật + 1 kịch bản bất thường. Hệ thống có 5 luật, trong đó `device_offline` và `fraud_lock` là kịch bản bất thường/cảnh báo.

## 2. Vận hành
- Engine chạy `tick()` mỗi 5 giây, ngoài ra phản ứng ngay theo sự kiện MQTT (`onStatus`, `onTelemetry`, `onEvent`, `onLookupResult`, `onCheckoutResult`).
- Cấu hình (bật/tắt, tham số) chỉnh ở tab **Tự động hóa** trên web (chỉ admin) → lưu vào `automation-config.json`, giữ nguyên sau khi khởi động lại.
- Mỗi sự kiện được: đẩy SSE `alert` lên web (toast + nhật ký), ghi vào Hoạt động, lưu bảng `automation_events` (Supabase), gửi Telegram nếu là `warning`/`critical` hoặc là báo cáo ngày.
- API: `GET /api/automation`, `PUT /api/automation/rules/:id` (admin), `POST /api/automation/run/low_stock|daily_report` (admin, để demo), `POST /api/automation/unlock` (admin/staff).

### Bật Telegram (tùy chọn)
1. Chat với `@BotFather` → `/newbot` → lấy token.
2. Nhắn 1 tin cho bot, mở `https://api.telegram.org/bot<TOKEN>/getUpdates` để lấy `chat.id`.
3. Điền `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` vào `.env` của backend.

## 3. State machine luật `idle_clear`
```mermaid
stateDiagram-v2
  [*] --> ACTIVE
  ACTIVE --> WARNED: không thao tác ≥ idleSec − warnSec<br/>(giỏ > 0, không có khách)<br/>→ gửi alert
  WARNED --> CLEARED: không thao tác ≥ idleSec<br/>→ gửi clear(auto_idle)
  WARNED --> ACTIVE: quét thẻ / bấm nút / PIR có khách
  CLEARED --> ACTIVE: thao tác mới / giỏ thay đổi
```

## 4. Kịch bản bất thường (abnormal scenarios) đã xử lý
| # | Tình huống | Phát hiện ở | Phản ứng |
|---|---|---|---|
| A1 | Quét liên tiếp thẻ lạ / hàng đã bán (nghi gian lận) | Middleware (`fraud_lock`) | Khóa quầy, báo động, cảnh báo critical |
| A2 | Quầy mất điện / mất WiFi | Broker LWT → Middleware (`device_offline`) | Cảnh báo critical sau 30s, báo khôi phục |
| A3 | Khách bỏ đi để lại giỏ | PIR + timer (`idle_clear`) | Cảnh báo rồi tự xóa giỏ |
| A4 | Server không phản hồi tra cứu | Firmware (timeout 6s) | "SERVER KHONG PHAN HOI", LED đỏ |
| A5 | Không nhận xác nhận thanh toán | Firmware (timeout 12s) | Giữ giỏ, thanh toán lại dùng cùng `checkoutId` → không tạo đơn trùng |
| A6 | Thanh toán hàng vừa bị bán ở nơi khác | Database (khóa dòng `FOR UPDATE`) | Từ chối `NOT_IN_STOCK` |
| A7 | Voucher hết hạn / hết lượt | Database | Từ chối `CARD_INACTIVE` / `VOUCHER_INVALID` |
| A8 | Giỏ đầy 20 món | Firmware | "GIO HANG DA DAY" |
| A9 | Gửi lệnh khi quầy offline | Middleware | HTTP 503, web vô hiệu hóa nút |
| A10 | Tồn kho thấp / hết hàng | Middleware (`low_stock`) | Cảnh báo warning/critical |
| A11 | Payload MQTT sai định dạng | Middleware (`parseCheckout`, regex UID) / Firmware (lỗi JSON) | Bỏ qua, trả `INVALID_PAYLOAD` |
| A12 | Nhân viên cố sửa dữ liệu/luật | Middleware (phân quyền) | HTTP 403 |
| A13 | Xóa thẻ khỏi kho khi thẻ đang nằm trong giỏ ở quầy | Middleware (so với telemetry) | HTTP 409, không xóa |
| A14 | Backend khởi động lại khi quầy đang có giỏ | Middleware → lệnh `sync` | Thiết bị gửi lại trạng thái + giỏ, web hiển thị đúng ngay |
| A15 | Gói MQTT sai định dạng từ thiết bị | Gateway Node-RED | Loại gói, không chuyển lên backend, đếm trên dashboard |
| A16 | Gateway Node-RED bị tắt / mất mạng | Broker LWT của gateway → Middleware | Backend thấy quầy `offline` sau ~2s → luật `device_offline`; bật lại tự khôi phục |
