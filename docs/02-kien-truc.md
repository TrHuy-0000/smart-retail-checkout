# Kiến trúc hệ thống 4 tầng (bản cuối)

> Các sơ đồ viết bằng Mermaid – xem trực tiếp trên GitHub/VS Code (extension *Markdown Preview Mermaid*), hoặc dán vào https://mermaid.live để xuất ảnh cho báo cáo/slide.

## 1. Tổng quan
```mermaid
flowchart TB
  subgraph L1["Tầng 1 – Sensing / Physical (ESP32 trên Wokwi)"]
    RFID[RFID MFRC522] --> ESP
    PIR[Cảm biến PIR] --> ESP
    BTN[Nút nhấn] --> ESP
    ESP[ESP32 firmware<br/>giỏ hàng, state, timer] --> TFT[Màn TFT ILI9341]
    ESP --> LED[LED xanh/đỏ]
    ESP --> BZ[Buzzer]
  end
  subgraph L2["Tầng 2 – Network"]
    BROKER[(MQTT broker<br/>HiveMQ :1883)]
    GW[Gateway Node-RED<br/>chuyển tiếp + kiểm tra gói<br/>dashboard /ui]
    BROKER <-- "smartcheckout/# ⇄ gateway/#" --> GW
  end
  subgraph L3["Tầng 3 – Middleware (Node.js)"]
    BRIDGE[MQTT bridge<br/>lookup / checkout / ack]
    AUTO[Automation Engine<br/>5 luật tự động]
    API[REST API + SSE<br/>phân quyền admin/staff]
    DB[(Supabase PostgreSQL<br/>RPC + view)]
    BRIDGE <--> DB
    AUTO --> BRIDGE
    API <--> DB
    BRIDGE --> API
    AUTO --> API
  end
  subgraph L4["Tầng 4 – Application"]
    WEB[Web dashboard Next.js]
    TG[Telegram bot]
  end
  ESP <-- "WiFi / MQTT<br/>smartcheckout/&lt;id&gt;/..." --> BROKER
  BROKER <-- "gateway/&lt;id&gt;/..." --> BRIDGE
  API <-- "HTTPS + SSE" --> WEB
  AUTO -- cảnh báo --> TG
```

## 2. Trách nhiệm từng tầng
| Tầng | Thành phần | Xử lý chính |
|---|---|---|
| 1. Sensing | `SmartCheckout/src/main.cpp` | Đọc RFID (chống quét lặp 1,2s), PIR (giữ trạng thái 5s), nút (chống dội 50ms, nhấn giữ 1,5s); giỏ hàng tối đa 20 món; tính tạm tiền + voucher; state chờ lookup/ack có timeout; khóa quầy; điều khiển TFT/LED/buzzer không chặn (non-blocking) |
| 2. Network | WiFi + MQTT + `node-red/` | 6 topic/thiết bị; QoS 1 phía backend; telemetry *retained*; LWT `offline`; tự kết nối lại WiFi (5s) và MQTT (3s); keepalive 15s. **Gateway Node-RED** chuyển `smartcheckout/#` ⇄ `gateway/#`, loại gói sai định dạng, có LWT riêng (gateway chết → backend thấy quầy offline), dashboard lưu lượng |
| 3. Middleware | `smart-retail-backend` | Kiểm tra payload; tra cứu thẻ, tính lại giá & voucher, tạo đơn idempotent (RPC Postgres); **Automation Engine** chạy luật theo ngưỡng/lịch/state và tự gửi lệnh xuống thiết bị; lưu lịch sử sự kiện; REST + SSE cho web; xác thực & phân quyền; rate-limit |
| 4. Application | `smart-retail-web` | Giỏ hàng realtime, điều khiển từ xa (thanh toán/xóa/bỏ món/mở khóa), quản lý sản phẩm/kho/thẻ/đơn, thống kê, tab Tự động hóa (bật/tắt/chỉnh luật, nhật ký cảnh báo), toast + banner cảnh báo; Telegram |

## 2b. Gateway Node-RED
```mermaid
flowchart LR
  E[ESP32] -- "smartcheckout/id/status|telemetry|event" --> B1[(Broker)]
  B1 --> G1["Node-RED: Kiểm tra + đổi topic ↑<br/>deviceId hợp lệ? JSON? có trường event?"]
  G1 -- "gateway/id/..." --> B2[(Broker)] --> BE[Backend]
  BE -- "gateway/id/command|ack|lookup" --> B2
  B2 --> G2["Node-RED: Kiểm tra + đổi topic ↓"]
  G2 -- "smartcheckout/id/..." --> B1 --> E
  G1 & G2 --> MON[Dashboard /ui<br/>trạng thái, giỏ, lưu lượng, nhật ký]
```
- Gói hợp lệ được chuyển **nguyên văn** (không sửa nội dung); `status` và `telemetry` giữ *retain*.
- Gói sai (JSON hỏng, deviceId lạ, status khác online/offline, event thiếu trường `event`) bị loại và ghi cảnh báo.
- LWT + close message của gateway = `gateway/esp32-checkout-01/status: offline` (retained): tắt Node-RED thì backend coi quầy mất kết nối; bật lại thì trạng thái retained của ESP32 được chuyển tiếp → online.
- Đánh đổi: mỗi gói đi qua broker 2 lần → tra cứu thẻ mất 1,8–3,5s thay vì 0,7–1,3s (đo ngày 04/12/2026) → firmware nâng timeout tra cứu lên 6s, thanh toán 12s.

> Các sơ đồ tuần tự bên dưới vẽ gộp "MQTT broker" – trên thực tế mỗi mũi tên qua broker đi thêm 1 vòng qua Node-RED.

## 3. Luồng uplink – quét thẻ & thanh toán
```mermaid
sequenceDiagram
  participant K as Khách
  participant E as ESP32
  participant M as MQTT broker
  participant B as Backend
  participant D as Supabase
  participant W as Web
  K->>E: Đặt sản phẩm (RFID)
  E->>M: event {event:"lookup", uid}
  M->>B: 
  B->>D: rpc lookup_uid(uid)
  D-->>B: {ok, kind:"PRODUCT", sku, name, price}
  B->>M: lookup {uid, ok, ...}
  M->>E: 
  E->>E: Thêm giỏ, vẽ TFT, LED xanh, bíp
  E->>M: telemetry (retained) + event scan/add
  M->>B: 
  B-->>W: SSE telemetry / activity
  K->>E: Nhấn nút (thanh toán)
  E->>M: event {event:"checkout", checkoutId, uids[], voucherUid}
  M->>B: 
  B->>D: rpc checkout_order_v2 (tính lại giá, khóa dòng kho)
  D-->>B: {ok, orderCode, total}
  B->>M: ack {checkoutId, ok, orderCode, total}
  M->>E: 
  E->>E: Xóa giỏ, hiện mã đơn, nhạc thành công
  B-->>W: SSE order → tải lại thống kê
  B->>B: Automation: kiểm tra tồn kho ngay sau đơn
```

## 4. Luồng downlink – Application → Middleware → Device → Actuator
```mermaid
sequenceDiagram
  participant W as Web (staff/admin)
  participant B as Backend
  participant M as MQTT broker
  participant E as ESP32
  W->>B: POST /api/cart/command {command:"remove_sku", sku}
  B->>B: Xác thực token, kiểm tra quầy online
  B->>M: command {cmd:"remove_sku", sku}
  M->>E: 
  E->>E: Bỏ món, vẽ TFT, bíp
  E->>M: event cmd_result {cmd, ok:true} + telemetry
  M->>B: 
  B-->>W: SSE telemetry (giỏ cập nhật)
```

## 5. Luồng tự động – Middleware tự ra lệnh (không cần người bấm)
```mermaid
sequenceDiagram
  participant E as ESP32
  participant B as Automation Engine
  participant W as Web / Telegram
  E->>B: lookup bị từ chối (UNKNOWN_UID) ×3 trong 60s
  B->>E: command {cmd:"lock", seconds:30}
  E->>E: Màn hình khóa, LED đỏ nháy, còi báo động
  E->>B: event {event:"lock", locked:true}
  B-->>W: alert critical + banner "Quầy đang bị khóa"
  alt Nhân viên mở khóa
    W->>B: POST /api/automation/unlock
    B->>E: command {cmd:"unlock"}
  else Quẹt thẻ ADMIN
    E->>E: lookup → kind ADMIN → mở khóa
  else Hết 30s
    E->>E: Tự mở khóa
  end
  E->>B: event {event:"lock", locked:false, by}
```

## 6. Bảo mật
- Khóa Supabase service-role chỉ nằm ở backend; bảng bật RLS không có policy → khóa anon không đọc được.
- Web dùng token Bearer (so sánh an toàn về thời gian); SSE dùng vé dùng 1 lần 30s; rate-limit 300 req/phút, đăng nhập 30 lần/15 phút; Helmet; CORS giới hạn origin.
- Phân quyền admin/staff ở backend (không chỉ ẩn nút ở giao diện).
- **Hạn chế đã biết:** broker public không mật khẩu – ai biết `DEVICE_ID` có thể gửi lệnh giả. Khi triển khai thật: dùng broker riêng có user/password + TLS (`USE_TLS 1` trong firmware, `mqtts://` ở backend) và ACL theo topic.
