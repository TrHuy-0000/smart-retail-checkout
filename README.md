# Smart Retail Checkout – Quầy thanh toán RFID cho cửa hàng thời trang

Đồ án IoT 4 tầng: **Sensing → Network → Middleware → Application**.
Khách đặt sản phẩm gắn thẻ RFID lên quầy, ESP32 đọc thẻ, hỏi giá qua MQTT, hiển thị giỏ hàng trên màn TFT; backend kiểm tra kho/voucher trên Supabase, tạo đơn, chạy các luật tự động; quản lý theo dõi và điều khiển từ web dashboard theo thời gian thực.

```
SmartCheckout/          Tầng 1 – Firmware ESP32 (PlatformIO) + mô phỏng Wokwi (diagram.json)
node-red/               Tầng 2 – Gateway Node-RED: chuyển tiếp + kiểm tra gói MQTT, dashboard giám sát
smart-retail-backend/   Tầng 3 – Middleware Node.js: REST API, SSE, Automation Engine, xử lý tra cứu/thanh toán
smart-retail-web/       Tầng 4 – Web dashboard Next.js (realtime, điều khiển từ xa, cảnh báo)
database/               Schema + hàm RPC + dữ liệu mẫu cho Supabase (PostgreSQL)
docs/                   Tài liệu nộp theo kế hoạch 10 tuần (kiến trúc, MQTT, test report, demo...)
```
Tầng 2 (Network) là WiFi + MQTT broker (`broker.hivemq.com:1883`) + **gateway Node-RED**: ESP32 dùng topic `smartcheckout/<deviceId>/...`, backend dùng `gateway/<deviceId>/...`, Node-RED chuyển tiếp 2 chiều ở giữa.

## Tài liệu
| # | Tài liệu | Nội dung |
|---|---|---|
| 0 | [Checklist nghiệm thu](docs/00-checklist-nghiem-thu.md) | Đối chiếu từng tuần với file nộp |
| 1 | [Phân tích bài toán](docs/01-phan-tich-bai-toan.md) | Problem statement, use case, BOM, phân công |
| 2 | [Kiến trúc 4 tầng](docs/02-kien-truc.md) | Sơ đồ kiến trúc, luồng uplink/downlink |
| 3 | [Wiring](docs/03-wiring.md) | Sơ đồ chân ESP32, thông số firmware |
| 4 | [MQTT topics](docs/04-mqtt-topics.md) | Topic map, payload mẫu, QoS/retain/LWT |
| 5 | [Automation](docs/05-automation.md) | 5 luật tự động, state machine, kịch bản bất thường |
| 6 | [Test report](docs/06-test-report.md) | Bảng test Input→Processing→Output, kết quả |
| 7 | [Kịch bản demo](docs/07-kich-ban-demo.md) | Demo E2E, quay video, chuẩn bị Q&A |

## Chạy hệ thống

### 1. Database (Supabase)
1. Tạo project trên supabase.com (hoặc mở lại project cũ nếu đang bị *Paused*).
2. SQL Editor → chạy `database/schema.sql`, sau đó `database/seed.sql` (sửa UID cho khớp thẻ của bạn).

### 2. Backend (Middleware)
```bash
cd smart-retail-backend
cp .env.example .env      # điền SUPABASE_URL, SUPABASE_KEY, ADMIN_TOKEN...
npm install
npm start                 # http://localhost:5000  –  kiểm tra: GET /api/health
npm test                  # 15 unit test cho Automation Engine
```

### 2b. Gateway Node-RED (bắt buộc – thiếu nó backend và ESP32 không nói chuyện được)
```bash
cd node-red
npm install               # lần đầu
npm start                 # editor http://localhost:1880 – dashboard http://localhost:1880/ui
```
Chỉ chạy **1** Node-RED và **1** backend tại một thời điểm (chạy 2 cái thì mỗi gói tin bị chuyển 2 lần).

### 3. Web dashboard
```bash
cd smart-retail-web
cp .env.example .env.local
npm install
npm run dev               # http://localhost:3000, đăng nhập bằng ADMIN_TOKEN hoặc STAFF_TOKEN
```

### 4. Thiết bị
- **Wokwi (bắt buộc)**: mở thư mục `SmartCheckout` trong VS Code có extension Wokwi → `pio run` → *Wokwi: Start Simulator*. Hoặc tạo project trên wokwi.com, dán `src/main.cpp` + `diagram.json` + thư viện trong `platformio.ini`.
- **Không có Wokwi**: `cd smart-retail-backend && npm run simulate` – thiết bị giả lập qua MQTT, gõ `scan <UID>`, `checkout`, `presence on|off`, `fail 3`, `offline`...

`DEVICE_ID` và broker trong firmware (`main.cpp`) phải trùng với `.env` của backend.

**Thứ tự chạy khi demo** (4 terminal): backend `npm run dev` → Node-RED `npm start` → web `npm run dev` → Wokwi (hoặc `npm run simulate`).

## Tính năng chính
- Quét nhiều thẻ RFID; quét lại cùng thẻ để bỏ khỏi giỏ; thẻ voucher giảm giá, thẻ ADMIN xóa giỏ/mở khóa quầy.
- Thanh toán có xác nhận (ack) và chống tạo đơn trùng; backend tự tính lại giá, không tin số tiền từ thiết bị.
- Cảm biến PIR phát hiện khách; nút bấm: nhấn ngắn = thanh toán, nhấn giữ = xóa giỏ; LED + buzzer báo trạng thái.
- **Automation Engine** (5 luật): tự xóa giỏ bị bỏ quên, cảnh báo tồn kho thấp, cảnh báo quầy mất kết nối, khóa quầy khi quét lỗi liên tục, báo cáo doanh thu hằng ngày. Có thể bật/tắt và chỉnh tham số trên web, cảnh báo qua Telegram (tùy chọn).
- Dashboard realtime (SSE): giỏ hàng, hoạt động, đơn hàng, hoàn đơn, sản phẩm, kho theo UID, thẻ đặc biệt, thống kê, tab Tự động hóa.
- Phân quyền 2 vai trò: **admin** (toàn quyền) và **staff** (xem + điều khiển quầy, không sửa dữ liệu).

## Tác giả
Võ Anh Kiệt & Phạm Trường Huy & Trương Long Vũ
