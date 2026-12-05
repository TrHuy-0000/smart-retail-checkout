# Tuần 3, 7, 9 – Test report

Cột **Kết quả**: ✅ = đã chạy và đạt (có bằng chứng ghi kèm), ⬜ = nhóm cần tự chạy trên Wokwi rồi điền kết quả + ảnh chụp/đoạn video.
Không điền ✅ cho bài test chưa thực sự chạy.

## A. Kiểm thử tự động (đã chạy)

### A1. Unit test Automation Engine – `cd smart-retail-backend && npm test`
Kết quả chạy ngày 04/12/2026: **15/15 pass**.

| # | Test case | Input | Kỳ vọng | Kết quả |
|---|---|---|---|---|
| U1 | idle_clear cảnh báo rồi xóa | Online, giỏ 2 món, không khách, chờ 45s rồi 60s | 45s: lệnh `alert`; 60s: `clear{auto_idle}`; không xóa lặp | ✅ |
| U2 | idle_clear khi có khách | PIR = true, chờ 600s | Không gửi lệnh | ✅ |
| U3 | Quét thẻ reset bộ đếm | Chờ 50s → quét → chờ 40s | Không gửi lệnh | ✅ |
| U4 | Tắt luật | `enabled=false`, chờ 999s | Không gửi lệnh | ✅ |
| U5 | low_stock + cooldown | 3 SP, 2 SP dưới ngưỡng | 2 cảnh báo (hết hàng = critical); 10 phút sau: 0; 70 phút: 2 | ✅ |
| U6 | low_stock theo chu kỳ | Kiểm tra lại sau 1 phút / 6 phút | Bỏ qua trước 5 phút, chạy sau 5 phút | ✅ |
| U7 | device_offline | Offline 29s → 30s → online sau 40s | Báo critical đúng 1 lần ở 30s; báo khôi phục "40 giây" | ✅ |
| U8 | Rớt mạng ngắn | Offline 10s rồi online | Không cảnh báo | ✅ |
| U9 | fraud_lock | 3 lỗi trong 10s | Lệnh `lock{30}`; không khóa chồng; tự hết sau 30s | ✅ |
| U10 | Lỗi rải rác | 3 lỗi cách nhau 40s | Không khóa | ✅ |
| U11 | Lỗi server | 5 lần `DB_ERROR` | Không khóa | ✅ |
| U12 | Mở khóa thủ công | `unlock()` | Lệnh `unlock`, hết khóa | ✅ |
| U13 | daily_report | 20:59 → 21:00 → 21:30 | Gửi đúng 1 lần lúc 21:00 | ✅ |
| U14 | Validate tham số | `idleSec=1`, luật không tồn tại, tham số lạ | Trả lỗi; giá trị hợp lệ được lưu | ✅ |
| U15 | low_stock gộp cảnh báo | 30 SP cùng dưới ngưỡng, 1 SP hết | 1 cảnh báo tổng hợp `critical` (không spam 30 tin); cooldown vẫn đúng | ✅ |

### A2. Kiểm thử Database – schema + RPC (PGlite, PostgreSQL nhúng)
Chạy `schema.sql` 2 lần (kiểm tra idempotent) + `seed.sql`, rồi gọi các hàm. Chạy lại ngày 04/12/2026 với **định nghĩa hàm nguyên văn từ DB thật** (`database/function-goc.csv`) – tất cả vẫn đạt:

| # | Input | Kỳ vọng | Thực tế | Kết quả |
|---|---|---|---|---|
| D1 | `lookup_uid('01:02:03:04')` | PRODUCT áo thun 199.000 | `{ok:true, kind:PRODUCT, price:199000}` | ✅ |
| D2 | `lookup_uid` UID lạ | UNKNOWN_UID | `UNKNOWN_UID` | ✅ |
| D3 | Thẻ ADMIN / voucher (chữ thường) | ADMIN / VOUCHER 10% | Đúng, không phân biệt hoa thường | ✅ |
| D3b | Gửi lại cùng `checkoutId` khi giỏ có voucher | Trả đúng đơn cũ, kèm giảm giá | `duplicate:true`, `discount:65800` | ✅ |
| D4 | Thanh toán 2 món + voucher 10% | 658.000 − 65.800 = 592.200 | `total:592200, discount:65800` (khớp công thức firmware) | ✅ |
| D5 | Gửi lại cùng `checkoutId` | Không tạo đơn mới | `duplicate:true`, cùng mã đơn | ✅ |
| D6 | Thanh toán món đã bán | NOT_IN_STOCK | `NOT_IN_STOCK` | ✅ |
| D7 | Thanh toán UID lạ | UNKNOWN_UID | `UNKNOWN_UID` | ✅ |
| D8 | Dùng thẻ ADMIN làm voucher | VOUCHER_INVALID | `VOUCHER_INVALID` | ✅ |
| D9 | DEMO_MODE (`p_mark_sold=false`) + voucher 50.000 | Đơn tạo, kho giữ IN_STOCK, không trừ lượt voucher | `total:79000`, mũ vẫn còn hàng, `used_count` voucher vẫn 0 | ✅ |
| D10 | `sales_summary(1)` | 2 đơn, 3 món, 671.200 | Đúng | ✅ |
| D11 | Hoàn đơn / hoàn lại lần 2 / mã sai | ok / ALREADY_REFUNDED / NOT_FOUND | Đúng; hàng về kho (lượt voucher **không** được trả lại – xem mục C) | ✅ |
| D12 | Ghi `automation_events` | Insert thành công | id = 1 | ✅ |

### A3. Kiểm thử End-to-End qua broker thật (backend + thiết bị giả lập)
Môi trường: backend + `tools/fake-device.js` cùng kết nối `broker.hivemq.com`, `DEVICE_ID` ngẫu nhiên. Log: [`evidence/mqtt-e2e-log.txt`](evidence/mqtt-e2e-log.txt).

| # | Bước | Kỳ vọng | Thực tế | Kết quả |
|---|---|---|---|---|
| E1 | Thiết bị kết nối | Backend thấy `online` | `/api/health` → `deviceStatus:"online"` | ✅ |
| E2 | Đăng nhập admin / staff / sai | 200 admin / 200 staff / 401 | Đúng | ✅ |
| E3 | Staff sửa luật | 403 | 403 "Chỉ tài khoản quản trị..." | ✅ |
| E4 | Admin sửa `graceSec=5` | 200 | 200 | ✅ |
| E5 | Downlink: staff gửi `clear` | Thiết bị nhận, trả `cmd_result ok` | RX `{"cmd":"clear"}` → TX `cmd_result ok` → backend log "Lệnh 'clear' -> OK" | ✅ |
| E6 | Downlink: mở khóa từ web | Thiết bị nhận `unlock`, báo `lock false` | Đúng | ✅ |
| E7 | Uplink: PIR | Backend nhận presence | Trạng thái `presence:true` | ✅ |
| E8 | Ngắt thiết bị đột ngột | LWT → `device_offline` critical | "Quầy thanh toán mất kết nối quá 5 giây" | ✅ |

Ghi chú: lúc chạy E2E này, project Supabase đang *Paused* nên các luồng cần DB được kiểm thử lại ở mục A4.

### A4. End-to-End với Supabase thật (04/12/2026, sau khi project được khôi phục)
Backend tạm ở cổng 5055 + thiết bị giả lập, `DEVICE_ID` ngẫu nhiên, `DEMO_MODE=true`, tắt Telegram. Không tạo đơn hàng thật (số đơn trước/sau đều 5).

| # | Bước | Kỳ vọng | Thực tế | Kết quả |
|---|---|---|---|---|
| R1 | Kết nối DB: 5 bảng, view `product_stock` | Đọc được | OK (30 SP, 33 thẻ hàng, 2 thẻ đặc biệt) | ✅ |
| R2 | Quét `01:02:03:04` | PRODUCT từ DB | `SHIRT-BLUE`, 150.000 → thêm vào giỏ, telemetry cập nhật | ✅ |
| R3 | Quét voucher `AB:CD:EF:01` | VOUCHER | `Voucher 20K`, fixed 20.000 | ✅ |
| R4 | Quét 3 thẻ lạ liên tiếp | UNKNOWN_UID ×3 → `fraud_lock` | Lệnh `lock{30}` xuống thiết bị, `cmd_result ok`, thẻ sau bị bỏ qua | ✅ |
| R5 | `low_stock` khi khởi động | Cảnh báo tồn kho thấp | 30 SP ≤ ngưỡng → **1** cảnh báo gộp (xem U15) | ✅ |
| R6 | `checkout_order_v2` với UID lạ | Khớp chữ ký hàm, từ chối | `UNKNOWN_UID`, không tạo đơn | ✅ |
| R7 | `refund_order` mã không tồn tại | NOT_FOUND | `NOT_FOUND` | ✅ |
| R8 | `sales_summary(1)` | Trả JSON thống kê | OK | ✅ |
| R9 | Ghi `automation_events` (sau khi tạo bảng) | Backend tự lưu sự kiện | Dòng `low_stock` (warning) + `fraud_lock` (critical) được ghi vào DB; ràng buộc `level` chặn giá trị sai | ✅ |

Chưa chạy trên DB thật: thanh toán thành công (sẽ tạo đơn thật) – để nhóm chạy khi demo (F10, G2).

### A5. Gateway Node-RED (04/12/2026)
Thiết bị giả lập (`smartcheckout/`) → Node-RED (`node-red/flows.json`) → backend (`gateway/`) → Supabase thật. Không tạo đơn hàng.

| # | Bước | Kỳ vọng | Thực tế | Kết quả |
|---|---|---|---|---|
| N1 | Khởi động Node-RED | Nạp flow, mở editor + dashboard, nối broker | 28 node; `/` và `/ui` trả 200; nối HiveMQ (2 lần đầu thất bại do broker public chậm, lần 3 OK, tự thử lại mỗi 10s) | ✅ |
| N2 | Quét `01:02:03:04` qua gateway | Tra cứu đúng | `SHIRT-BLUE` 150.000 về tới thiết bị | ✅ |
| N3 | Quét voucher `AB:CD:EF:01` | Áp dụng | −20.000, còn 130.000 (telemetry có `discount`, `voucherUid`) | ✅ |
| N4 | Gửi gói `{not json` vào `smartcheckout/<id>/event` | Gateway loại, không tới backend | Log Node-RED: "Loại gói uplink ...: JSON sai định dạng" | ✅ |
| N5 | 3 thẻ lạ qua gateway | `fraud_lock` → lệnh `lock` về tới thiết bị | `lock{30}` → `cmd_result ok` | ✅ |
| N6 | Tắt hẳn tiến trình Node-RED | Backend thấy quầy offline | `deviceStatus: offline` sau **2s** (LWT của gateway) | ✅ |
| N7 | Bật lại Node-RED | Tự khôi phục | `online` sau **5s**, backend gửi `sync` → thiết bị trả OK | ✅ |
| N8 | Độ trễ tra cứu thẻ | — | Qua gateway **1,8–3,5s**; đi thẳng 0,7–1,3s → firmware nâng `LOOKUP_TIMEOUT_MS` 3s→6s, `ACK_TIMEOUT_MS` 8s→12s | ✅ đã xử lý |

## B. Kiểm thử thủ công trên Wokwi (nhóm tự chạy và điền)

### B1. Firmware – Input → Processing → Output
| # | Input | Processing | Output kỳ vọng | Kết quả / bằng chứng |
|---|---|---|---|---|
| F1 | Quét thẻ sản phẩm hợp lệ | lookup → PRODUCT | TFT thêm dòng, LED xanh, bíp ngắn, telemetry cập nhật | ⬜ |
| F2 | Quét cùng thẻ trong 1,2s | Cooldown | Không thay đổi | ⬜ |
| F3 | Quét lại thẻ đã có (sau 1,2s) | Bỏ khỏi giỏ | Dòng biến mất, 2 tiếng bíp | ⬜ |
| F4 | Quét 2 thẻ cùng SKU | Gộp số lượng | Hiện "(x2)" | ⬜ |
| F5 | Quét thẻ chưa đăng ký | lookup lỗi | "THE CHUA DANG KY", LED đỏ, còi trầm | ⬜ |
| F6 | Quét voucher khi giỏ trống | Kiểm tra giỏ | "GIO HANG TRONG" | ⬜ |
| F7 | Quét voucher 10% khi giỏ có hàng | Tính giảm giá | Footer hiện "-xx.xxx", tổng giảm | ⬜ |
| F8 | Quét voucher thứ 2 | Đã có voucher | "DA AP DUNG VOUCHER" | ⬜ |
| F8b | Quét lại đúng thẻ voucher đang áp dụng | Gỡ voucher | "DA GO VOUCHER", tổng tiền về giá gốc | ⬜ |
| F8c | Sản phẩm tên dài / thông báo dài | Cắt chữ | Tên hiện "xxxxxxxxxx..", chữ không tràn dòng | ⬜ |
| F9 | Quét thẻ ADMIN | Xóa giỏ | "ADMIN: DA XOA GIO HANG" | ⬜ |
| F10 | Nhấn nút ngắn, giỏ có hàng | Checkout → ack | "DANG THANH TOAN..." → mã đơn, nhạc thành công, giỏ trống | ⬜ |
| F11 | Nhấn nút ngắn, giỏ trống | | "GIO HANG TRONG" | ⬜ |
| F12 | Nhấn giữ 1,5s | Long press | Xóa giỏ | ⬜ |
| F13 | Bật PIR | Presence | "KHACH DA TOI QUAY", bíp đôi; web có hoạt động | ⬜ |
| F14 | Tắt backend rồi quét thẻ | Timeout 6s | "SERVER KHONG PHAN HOI" | ⬜ |
| F15 | Tắt backend rồi thanh toán | Timeout 12s | "KHONG NHAN DUOC XAC NHAN", giữ giỏ; bật lại backend, bấm lại → 1 đơn duy nhất | ⬜ |
| F16 | Quét > 5 món | Phân trang | Tự lật trang mỗi 3s, hiện "1/2" | ⬜ |
| F17 | Lặp F1→F10 ≥ 5 lần liên tục | Ổn định | Không treo, không rò bộ nhớ (theo dõi Serial) | ⬜ |

### B2. Automation trên Wokwi
| # | Input | Kỳ vọng | Kết quả / bằng chứng |
|---|---|---|---|
| W1 | Có hàng trong giỏ, PIR tắt, không thao tác 45s | TFT "KHONG CO KHACH - XOA GIO SAU 15s", LED đỏ nháy, còi; web toast vàng | ⬜ |
| W2 | Tiếp tục 15s | "TU DONG XOA GIO (KHONG CO KHACH)", giỏ trống | ⬜ |
| W3 | Quét 3 thẻ lạ trong 60s | Màn hình "QUAY TAM KHOA", đếm ngược, còi báo động; web banner đỏ | ⬜ |
| W4 | Đang khóa: quét thẻ sản phẩm / bấm nút | Bị từ chối | ⬜ |
| W5 | Đang khóa: quét thẻ ADMIN | "DA MO KHOA QUAY" | ⬜ |
| W6 | Đang khóa: bấm "Mở khóa" trên web | Mở khóa | ⬜ |
| W7 | Dừng simulator Wokwi | ~30–50s sau web cảnh báo đỏ + Telegram; chạy lại → báo khôi phục | ⬜ |
| W8 | Đặt `low_stock_threshold` ≥ tồn kho rồi thanh toán | Cảnh báo tồn kho thấp ngay sau đơn | ⬜ |
| W9 | Tab Tự động hóa → "Chạy ngay" báo cáo ngày | Cảnh báo info doanh thu hôm nay | ⬜ |

### B3. Web dashboard
| # | Thao tác | Kỳ vọng | Kết quả |
|---|---|---|---|
| G1 | Đăng nhập bằng STAFF_TOKEN | Nhãn "Nhân viên"; sửa sản phẩm/luật bị từ chối | ⬜ |
| G2 | Bỏ 1 món / bỏ 1 UID / xóa giỏ / thanh toán từ web | Thiết bị phản hồi trong ~1s | ⬜ |
| G3 | Thêm SP, đăng ký UID, tạo voucher, hoàn đơn | Dữ liệu cập nhật, thống kê thay đổi | ⬜ |
| G3b | Xóa UID đang nằm trong giỏ ở quầy | Bị chặn: "Thẻ đang nằm trong giỏ hàng..." (409) | ⬜ |
| G4 | Tắt backend | Chỉ báo "Đang nối lại...", tự kết nối lại khi bật | ⬜ |

## C. Hạn chế đã biết
- Hoàn đơn (`refund_order`) trả hàng về kho nhưng **không trả lại lượt dùng voucher** – chỉ ảnh hưởng voucher có giới hạn `max_uses`.
- `sales_summary(1)` tính **24 giờ gần nhất** (cửa sổ trượt), không phải từ 0h hôm nay → báo cáo lúc 21h tính từ 21h hôm trước.
- Ở `DEMO_MODE` voucher không bị trừ lượt (cố ý, để quét lại được).
- Broker public không xác thực (xem [02-kien-truc.md §6](02-kien-truc.md)).
- Lịch sử automation trong RAM giới hạn 100 sự kiện; bản đầy đủ nằm ở bảng `automation_events`.
- Telemetry PubSubClient chỉ QoS 0; thanh toán được bảo vệ bằng ack + idempotent.
- `next build` báo phiên bản Next.js 16.4.4 có lỗ hổng bảo mật đã công bố → nên nâng cấp Next.js trước khi triển khai.
