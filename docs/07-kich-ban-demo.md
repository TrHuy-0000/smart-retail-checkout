# Tuần 8–10 – Kịch bản demo E2E, video & Q&A

## 1. Chuẩn bị (trước buổi demo 30 phút)
- [ ] Supabase project đang chạy (không *Paused* – free tier tự pause sau ~1 tuần không dùng), đã có bảng `automation_events`.
- [ ] Thẻ demo theo DB thật: hàng `01:02:03:04`, `11:22:33:44` (Áo Basic Xanh), `AA:BB:CC:DD` (Áo Basic Đỏ), `55:66:77:88` (Jean đen); voucher `AB:CD:EF:01` (−20K); ADMIN `FF:EE:DD:CC`; thẻ lạ bất kỳ, ví dụ `DE:AD:BE:01`.
- [ ] Backend `npm start` → `GET /api/health` trả `mqttConnected: true`.
- [ ] Gateway: `cd node-red && npm start` → log có `Connected to broker`; mở dashboard http://localhost:1880/ui. Chỉ chạy **1** Node-RED.
- [ ] Web `npm run dev` → đăng nhập admin ở 1 tab, staff ở 1 cửa sổ ẩn danh.
- [ ] Wokwi đang chạy, TFT hiện `MQTT:ON`, web hiện "Đầu đọc ESP32: Đang kết nối".
- [ ] `DEMO_MODE=true` để quét lại được cùng thẻ; tab Tự động hóa: đặt `idleSec=30`, `warnSec=10`, `graceSec=10` cho demo nhanh.
- [ ] (Tùy chọn) Telegram nhận được tin thử: tab Tự động hóa → Báo cáo ngày → Chạy ngay.
- [ ] Mở sẵn MQTT Explorer / HiveMQ Web Client subscribe `smartcheckout/#` và `gateway/#` để khán giả thấy gói tin đi qua gateway (hoặc chỉ cần mở dashboard Node-RED).

## 2. Kịch bản demo (~8 phút)
| Phút | Bước | Thao tác | Điểm nhấn với giám khảo |
|---|---|---|---|
| 0:00 | Giới thiệu | Slide kiến trúc 4 tầng | Sensing → Network → Middleware → Application |
| 1:00 | **Uplink** | Bật PIR → quét 2 áo + 1 quần | TFT + LED + bíp; gói `event lookup` → `lookup` trên MQTT Explorer; web cập nhật ngay |
| 2:00 | Voucher | Quét thẻ voucher 10% | Giảm giá tính ở thiết bị và **tính lại ở server** |
| 2:30 | Bỏ món | Quét lại 1 áo | Quét lại = bỏ khỏi giỏ |
| 3:00 | **Downlink** | Web: bấm thùng rác 1 món, rồi "Xác nhận thanh toán" | Application → Middleware → Device → Actuator (TFT, buzzer) |
| 4:00 | Kết quả | Tab Đơn hàng + thống kê | Đơn lưu DB, doanh thu cập nhật; kiểm tra tồn kho tự chạy sau đơn |
| 4:30 | **Automation 1** | Quét vài món, tắt PIR, đứng yên | Cảnh báo trước rồi tự xóa giỏ – không ai bấm |
| 5:30 | **Bất thường** | Quét 3 thẻ lạ liên tiếp | Quầy tự khóa, báo động, banner đỏ trên web, Telegram; mở bằng thẻ ADMIN hoặc nút web |
| 6:30 | **Mất kết nối** | Dừng simulator Wokwi | LWT → cảnh báo critical; chạy lại → báo khôi phục |
| 6:50 | **Gateway** | Mở dashboard Node-RED → tắt Node-RED (Ctrl+C) → bật lại | Gateway kiểm tra/đếm gói; tắt gateway → web báo quầy offline ~2s; bật lại tự khôi phục |
| 7:10 | Phân quyền | Cửa sổ staff thử sửa luật | Bị từ chối (403) |
| 7:30 | Kết | Tab Tự động hóa: nhật ký cảnh báo | Tổng kết 5 luật, test 15/15 |

**Phương án dự phòng** (Wokwi chậm/mất mạng): `npm run simulate` và gõ `scan <UID>`, `checkout`, `fail 3`, `offline`. Luồng MQTT y hệt thiết bị thật.

## 3. Quay video demo (3–5 phút)
- Quay màn hình chia đôi: trái là Wokwi (TFT + Serial Monitor), phải là web dashboard. Góc dưới là MQTT Explorer.
- Theo đúng thứ tự mục 2; mỗi bước chèn chú thích 1 dòng (ví dụ "Downlink: Web → MQTT → ESP32").
- Kết video bằng terminal chạy `npm test` (15/15 pass).
- Xuất MP4 1080p, đặt tên `SmartCheckout_Demo_<nhom>.mp4`.

## 4. Câu hỏi Q&A thường gặp (mỗi thành viên phải trả lời được)
| Câu hỏi | Ý chính để trả lời |
|---|---|
| Node-RED làm gì trong hệ thống? | Gateway tầng Network: tách topic thiết bị (`smartcheckout/`) khỏi topic backend (`gateway/`), kiểm tra định dạng gói trước khi chuyển, giám sát lưu lượng; có LWT riêng nên gateway chết thì backend biết |
| Thêm Node-RED có nhược điểm gì? | Thêm 1 điểm lỗi và thêm độ trễ (tra cứu 1,8–3,5s thay vì ~1s, vì mỗi gói qua broker 2 lần) → đã nâng timeout firmware; cải tiến: chạy broker riêng gần máy chủ |
| Vì sao dùng MQTT thay vì HTTP? | Nhẹ, publish/subscribe 2 chiều, giữ kết nối, có retain + LWT để biết thiết bị offline; phù hợp thiết bị yếu |
| QoS bao nhiêu, mất gói thì sao? | Backend QoS 1; ESP32 (PubSubClient) chỉ publish QoS 0 → bù bằng `checkoutId` + ack + timeout 12s + gửi lại idempotent ở DB |
| Làm sao biết thiết bị offline? | LWT `offline` (retained) đăng ký lúc connect, broker tự phát khi mất keepalive 15s |
| Middleware xử lý gì, không chỉ forward? | Tra cứu/tính lại giá, chống đơn trùng, 5 luật tự động tự ra lệnh xuống thiết bị, lưu lịch sử, phân quyền |
| Sao không tin giá từ ESP32? | Thiết bị có thể bị sửa/gửi gói giả → server tính lại từ UID trong DB, trong transaction có khóa dòng |
| Hai quầy bán cùng 1 món? | `SELECT ... FOR UPDATE` trên dòng kho trong `checkout_order_v2` |
| Chống dội nút, quét lặp thế nào? | Debounce 50ms; cooldown 1,2s cho cùng UID; PIR giữ 5s |
| Vì sao code non-blocking? | Buzzer/LED/timeout dùng `millis()`, không `delay()` → vẫn đọc RFID và MQTT trong lúc kêu/nháy |
| Bảo mật? | Token + phân quyền, RLS, vé SSE 1 lần, rate-limit; hạn chế: broker public → giải pháp TLS + user/pass + ACL |
| Mở rộng nhiều quầy? | `DEVICE_ID` trong topic; backend subscribe `smartcheckout/+/...` và lưu `device_id` theo đơn |
| Nếu luật auto-clear xóa nhầm khi khách còn đứng? | Có PIR + cảnh báo trước `warnSec`; mọi thao tác reset bộ đếm; chỉnh/tắt được trên web |
