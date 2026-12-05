# Tuần 1 – Phân tích bài toán & kiến trúc

## 1. Problem Statement
Ở cửa hàng thời trang, thanh toán thủ công (quét mã vạch từng món, nhập tay mã giảm giá) gây xếp hàng giờ cao điểm, dễ sai giá, và chủ cửa hàng không biết tồn kho theo thời gian thực. Ngoài ra không phát hiện được các hành vi bất thường tại quầy (quét thẻ lạ, thẻ của hàng đã bán).

**Mục tiêu:** xây dựng quầy tự thanh toán dùng RFID:
- Khách đặt nhiều món có thẻ RFID lên quầy → giỏ hàng tự hiện, tự tính tiền và voucher.
- Mỗi món được định danh bằng UID riêng → biết chính xác món nào còn/đã bán.
- Quản lý theo dõi quầy, đơn hàng, tồn kho từ xa và nhận cảnh báo tự động.

**Phạm vi (scope đã chốt):** 1 quầy ESP32 mô phỏng trên Wokwi (bắt buộc), 1 backend, 1 web dashboard, CSDL Supabase. Thanh toán được mô phỏng bằng nút bấm/web (không tích hợp cổng thanh toán thật). Phần cứng thật là phần thưởng thêm.

## 2. Tác nhân & Use Case
| Tác nhân | Mô tả |
|---|---|
| Khách hàng | Đặt sản phẩm lên quầy, xem giỏ trên màn hình, bấm nút thanh toán |
| Nhân viên thu ngân (staff) | Theo dõi quầy trên web, bỏ món/xóa giỏ/thanh toán hộ, mở khóa quầy |
| Quản trị (admin) | Quản lý sản phẩm, kho, thẻ voucher/admin, hoàn đơn, cấu hình luật tự động |
| Automation Engine | Tác nhân hệ thống: tự xóa giỏ, cảnh báo, khóa quầy, gửi báo cáo |

| Mã | Use case | Tác nhân | Tầng liên quan |
|---|---|---|---|
| UC01 | Quét thẻ sản phẩm → thêm vào giỏ | Khách | 1→2→3→2→1 |
| UC02 | Quét lại thẻ đã có → bỏ khỏi giỏ | Khách | 1 |
| UC03 | Quét thẻ voucher → áp dụng giảm giá | Khách | 1→3→1 |
| UC04 | Thanh toán bằng nút bấm / từ web | Khách, Staff | 1/4→3→DB→1 |
| UC05 | Xóa giỏ (nhấn giữ nút / thẻ ADMIN / web) | Khách, Staff | 1/4→1 |
| UC06 | Xem giỏ hàng và hoạt động realtime | Staff | 1→3→4 |
| UC07 | Quản lý sản phẩm, kho UID, thẻ đặc biệt | Admin | 4→3→DB |
| UC08 | Xem đơn hàng, thống kê, hoàn đơn | Admin | 4→3→DB |
| UC09 | Phát hiện khách bằng PIR | Hệ thống | 1→3 |
| UC10 | Tự xóa giỏ khi khách bỏ đi | Automation | 3→1 |
| UC11 | Cảnh báo tồn kho thấp | Automation | DB→3→4/Telegram |
| UC12 | Cảnh báo quầy mất kết nối | Automation | 2(LWT)→3→4 |
| UC13 | Khóa quầy khi quét lỗi liên tục, mở khóa | Automation, Staff | 3→1, 4→3→1 |
| UC14 | Báo cáo doanh thu hằng ngày | Automation | DB→3→4/Telegram |
| UC15 | Cấu hình luật tự động | Admin | 4→3 |

## 3. Sensor/Input – Actuator/Output – Automation
| Loại | Thiết bị | Vai trò |
|---|---|---|
| Input | RFID MFRC522 | Đọc UID thẻ sản phẩm/voucher/admin |
| Input (sensor) | PIR HC-SR501 | Phát hiện khách đứng trước quầy |
| Input | Nút nhấn | Nhấn ngắn = thanh toán, nhấn giữ 1,5s = xóa giỏ |
| Output | Màn TFT ILI9341 2.8" | Hiển thị giỏ, tổng tiền, thông báo, màn hình khóa |
| Output (actuator) | LED xanh / LED đỏ | Thành công / lỗi, nhấp nháy khi cảnh báo |
| Output (actuator) | Buzzer | Âm báo thêm/bớt/thanh toán/lỗi/báo động |
| Automation | Automation Engine (backend) | 5 luật – xem [05-automation.md](05-automation.md) |

## 4. BOM (Bill of Materials)
| # | Linh kiện | SL | Ghi chú |
|---|---|---|---|
| 1 | ESP32 DevKit C V4 | 1 | Vi điều khiển, WiFi |
| 2 | Module RFID MFRC522 + thẻ/tag 13,56 MHz | 1 + ≥8 thẻ | Thẻ sản phẩm, voucher, admin |
| 3 | Màn hình TFT SPI ILI9341 2.8" 240×320 | 1 | Dùng chung bus SPI với RFID |
| 4 | Cảm biến chuyển động PIR HC-SR501 | 1 | |
| 5 | LED 5mm xanh lá, đỏ | 2 | |
| 6 | Điện trở 220 Ω | 2 | Hạn dòng cho LED (Wokwi không bắt buộc, phần cứng thật bắt buộc) |
| 7 | Buzzer thụ động | 1 | Dùng `tone()` |
| 8 | Nút nhấn | 1 | Dùng pull-up nội |
| 9 | Breadboard, dây cắm, cáp micro-USB | 1 bộ | |

Phần mềm/dịch vụ: PlatformIO + Wokwi, MQTT broker HiveMQ (public), Node.js 20+, Supabase (free tier), Next.js, Telegram Bot (tùy chọn).

## 5. Kiến trúc V1
Xem sơ đồ chi tiết ở [02-kien-truc.md](02-kien-truc.md).
```
Sensing (ESP32 + RFID/PIR/nút/TFT/LED/buzzer)
   │ WiFi
Network (MQTT broker – topic smartcheckout/<deviceId>/*)
   │
Middleware (Node.js: MQTT bridge + Automation Engine + REST/SSE) ── Supabase (PostgreSQL)
   │ HTTPS + SSE
Application (Web dashboard Next.js, Telegram)
```

## 6. Bảng phân công
> Nhóm tự điền/điều chỉnh theo thực tế. Yêu cầu của kế hoạch: **mọi thành viên phải giải thích được toàn bộ kiến trúc**, không chỉ phần mình làm.

| Hạng mục | Phụ trách chính | Hỗ trợ / review |
|---|---|---|
| Firmware ESP32, mô phỏng Wokwi, wiring | | |
| MQTT topic/payload, kết nối & reconnect | | |
| Backend Middleware, Automation Engine | | |
| Database Supabase (schema, RPC) | | |
| Web dashboard | | |
| Test, tài liệu, video, slide | | |
