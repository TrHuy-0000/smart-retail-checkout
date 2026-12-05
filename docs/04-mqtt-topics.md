# Tuần 4 – MQTT topic map & payload

Broker mặc định: `mqtt://broker.hivemq.com:1883`, `deviceId` mặc định `esp32-checkout-01`.

Có **2 tiền tố**, nối với nhau qua gateway Node-RED (`node-red/flows.json`):
| Phía | Tiền tố | Ai dùng |
|---|---|---|
| Thiết bị | `smartcheckout/<deviceId>/...` | ESP32 (Wokwi), `npm run simulate` |
| Backend | `gateway/<deviceId>/...` | `smart-retail-backend` |

| Gateway chuyển | Từ → Đến | Retain |
|---|---|---|
| Uplink | `smartcheckout/+/status`, `telemetry`, `event` → `gateway/<id>/...` | status, telemetry: có; event: không |
| Downlink | `gateway/+/command`, `ack`, `lookup` → `smartcheckout/<id>/...` | không |

Bảng dưới mô tả topic theo **phía thiết bị**; phía backend giống hệt, chỉ thay tiền tố.

## 1. Topic map
| Topic | Hướng | Publisher → Subscriber | QoS | Retain | Mục đích |
|---|---|---|---|---|---|
| `.../status` | Uplink | ESP32 → Backend | 1 | ✔ | `online` khi kết nối; **LWT** `offline` khi mất kết nối đột ngột |
| `.../telemetry` | Uplink | ESP32 → Backend | 0 (thiết bị) | ✔ | Toàn bộ giỏ hàng mỗi khi thay đổi |
| `.../event` | Uplink | ESP32 → Backend | 0 (thiết bị) | ✘ | Sự kiện: `lookup`, `scan`, `checkout`, `presence`, `button`, `lock`, `cmd_result` |
| `.../lookup` | Downlink | Backend → ESP32 | 1 | ✘ | Kết quả tra cứu UID |
| `.../ack` | Downlink | Backend → ESP32 | 1 | ✘ | Kết quả thanh toán |
| `.../command` | Downlink | Backend → ESP32 | 1 | ✘ | Lệnh từ web hoặc Automation Engine |

Backend subscribe `status`, `telemetry`, `event` với QoS 1. ESP32 subscribe `command`, `ack`, `lookup`.
PubSubClient chỉ publish được QoS 0, nên độ tin cậy của thanh toán được đảm bảo ở tầng ứng dụng: `checkoutId` + ack + timeout + gửi lại idempotent.

## 2. Payload mẫu

### Uplink (ESP32 → Backend)
```jsonc
// status (retained, cũng là Last Will)
online

// telemetry (retained)
{"deviceId":"esp32-checkout-01","cartCount":3,"subtotal":857000,"discount":85700,"total":771300,
 "voucherUid":"BC:10:00:00",
 "items":[{"sku":"TSHIRT-WHITE-M","name":"Ao thun trang size M","price":199000,"uids":["01:02:03:04","11:22:33:44"],"qty":2},
          {"sku":"JEANS-BLUE-30","name":"Quan jean xanh 30","price":459000,"uids":["A1:B2:C3:D4"],"qty":1}]}

// event – tra cứu thẻ mới
{"event":"lookup","uid":"01:02:03:04"}
// event – thêm / bỏ món
{"event":"scan","action":"add","uid":"01:02:03:04","sku":"TSHIRT-WHITE-M","name":"Ao thun trang size M","price":199000,"qty":1,"cartCount":1,"total":199000}
// event – yêu cầu thanh toán
{"event":"checkout","checkoutId":"esp32-checkout-01-1A2B3C4D0001F2A0","voucherUid":"BC:10:00:00","items":3,"total":771300,
 "uids":["01:02:03:04","11:22:33:44","A1:B2:C3:D4"]}
// event – cảm biến PIR, nút, khóa quầy, kết quả lệnh
{"event":"presence","present":true,"ts":123456}
{"event":"button","action":"checkout"}
{"event":"lock","locked":true,"seconds":30}
{"event":"lock","locked":false,"by":"admin_card"}
{"event":"cmd_result","cmd":"clear","ok":true}
```

### Downlink (Backend → ESP32)
```jsonc
// lookup – thẻ sản phẩm / voucher / admin / lỗi
{"uid":"01:02:03:04","ok":true,"kind":"PRODUCT","sku":"TSHIRT-WHITE-M","name":"Ao thun trang size M","price":199000}
{"uid":"BC:10:00:00","ok":true,"kind":"VOUCHER","fixed":0,"percent":10,"label":"Giam 10%"}
{"uid":"AD:01:AD:01","ok":true,"kind":"ADMIN","label":"The quan ly"}
{"uid":"DE:AD:BE:EF","ok":false,"error":"UNKNOWN_UID"}

// ack – thanh toán
{"checkoutId":"esp32-checkout-01-1A2B3C4D0001F2A0","ok":true,"duplicate":false,"orderCode":"ORD-1796348915412-K3Q","items":3,"subtotal":857000,"discount":85700,"total":771300}
{"checkoutId":"esp32-checkout-01-1A2B3C4D0001F2A0","ok":false,"error":"NOT_IN_STOCK"}

// command – backend vừa kết nối broker: nhờ thiết bị gửi lại status + telemetry
{"cmd":"sync"}
// command – từ web
{"cmd":"checkout"}
{"cmd":"clear"}
{"cmd":"remove","uid":"01:02:03:04"}
{"cmd":"remove_sku","sku":"TSHIRT-WHITE-M"}
// command – từ Automation Engine
{"cmd":"alert","level":"warning","text":"KHONG CO KHACH - XOA GIO SAU 15s"}
{"cmd":"clear","reason":"auto_idle"}
{"cmd":"lock","seconds":30,"reason":"too_many_failures"}
{"cmd":"unlock"}
```

### Mã lỗi
| Mã | Ý nghĩa | Tính vào luật khóa quầy |
|---|---|---|
| `UNKNOWN_UID` | Thẻ chưa đăng ký | ✔ |
| `NOT_IN_STOCK` | Hàng đã bán / ngừng bán | ✔ |
| `CARD_INACTIVE` | Thẻ đặc biệt bị vô hiệu hoặc đã hết hạn (lúc quét) | ✔ |
| `VOUCHER_INVALID` | Voucher hết lượt (lúc quét); voucher không hợp lệ (lúc thanh toán) | ✔ |
| `EMPTY_CART` | Thanh toán với danh sách UID rỗng | ✘ |
| `INVALID_UID`, `INVALID_PAYLOAD` | Dữ liệu sai định dạng | `INVALID_UID` ✔ |
| `DB_ERROR` | Lỗi máy chủ | ✘ (không phải lỗi của khách) |

## 3. Bằng chứng Publish/Subscribe
- Log thật từ thiết bị giả lập: [`evidence/mqtt-e2e-log.txt`](evidence/mqtt-e2e-log.txt) – có `SUB`, `TX` (publish) và `RX` (nhận lệnh downlink `clear`, `unlock`).
- Khi chạy Wokwi: chụp Serial Monitor các dòng `[MQTT TX]`, `[MQTT RX]`, `[CMD]`, `[ACK]`.
- Có thể quan sát trực tiếp bằng MQTT Explorer / HiveMQ Web Client: subscribe `smartcheckout/#` và `gateway/#`.
- Dashboard Node-RED http://localhost:1880/ui: 15 gói gần nhất (↑ lên / ↓ xuống / ✖ bị loại) và biểu đồ lưu lượng.

## 4. Kiểm tra reconnect
| Tình huống | Hành vi |
|---|---|
| Mất WiFi | `maintainNetwork()` thử lại mỗi 5s, không chặn vòng lặp; TFT hiện `MQTT:OFF` |
| Mất MQTT | `mqttReconnect()` thử lại mỗi 3s; khi nối lại: publish `online`, subscribe lại, gửi lại telemetry |
| ESP32 tắt đột ngột | Broker phát LWT `offline` → backend chuyển trạng thái → luật `device_offline` |
| Backend mất broker | `mqtt.js` tự nối lại mỗi 3s, đánh dấu quầy offline |
| Gateway Node-RED tắt / mất mạng | LWT `gateway/esp32-checkout-01/status: offline` → backend thấy quầy offline (~2s); bật lại → trạng thái retained của ESP32 được chuyển tiếp, quầy online (~5s) |
