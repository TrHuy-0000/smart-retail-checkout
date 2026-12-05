# Tuần 2–3 – Wiring & thông số firmware

Nguồn: `SmartCheckout/diagram.json` (Wokwi) và `SmartCheckout/src/main.cpp`.

## 1. Bảng nối chân
| Linh kiện | Chân linh kiện | Chân ESP32 | Ghi chú |
|---|---|---|---|
| RFID MFRC522 | SDA (SS) | GPIO 5 | SPI |
| | SCK | GPIO 18 | Bus SPI dùng chung với TFT |
| | MOSI | GPIO 23 | Dùng chung |
| | MISO | GPIO 19 | |
| | RST | GPIO 4 | |
| | 3.3V / GND | 3V3 / GND | **Không cấp 5V cho MFRC522** |
| TFT ILI9341 | CS | GPIO 15 | |
| | D/C | GPIO 2 | |
| | SCK / MOSI | GPIO 18 / 23 | Dùng chung SPI |
| | VCC / GND | 5V / GND | Phần cứng thật: nối RST của TFT lên 3V3 (hoặc EN) |
| LED xanh | Anode | GPIO 25 | Qua điện trở 220 Ω khi làm thật |
| LED đỏ | Anode | GPIO 26 | Qua điện trở 220 Ω |
| Buzzer | + | GPIO 27 | `tone()` |
| PIR | OUT | GPIO 32 | VCC 3V3 trong Wokwi (HC-SR501 thật dùng 5V, OUT 3,3V) |
| Nút nhấn | 1 chân | GPIO 33 | `INPUT_PULLUP`, chân còn lại nối GND → nhấn = LOW |

Hai thiết bị SPI dùng chung SCK/MOSI/MISO, phân biệt bằng chân CS riêng (5 và 15).

```mermaid
flowchart LR
  ESP[ESP32 DevKit C V4]
  ESP -- "5 SS · 18 SCK · 23 MOSI · 19 MISO · 4 RST" --> RFID[MFRC522]
  ESP -- "15 CS · 2 DC · 18 SCK · 23 MOSI" --> TFT[ILI9341]
  ESP -- 25 --> LG[LED xanh]
  ESP -- 26 --> LR[LED đỏ]
  ESP -- 27 --> BZ[Buzzer]
  PIR[PIR] -- OUT → 32 --> ESP
  BTN[Nút] -- 33 pull-up --> ESP
```

## 2. Thông số / ngưỡng (threshold & calibration)
| Hằng số | Giá trị | Ý nghĩa / lý do chọn |
|---|---|---|
| `SCAN_COOLDOWN_MS` | 1200 ms | Bỏ qua cùng 1 UID trong 1,2s – tránh 1 lần đặt thẻ bị đọc thành thêm rồi bỏ |
| `DEBOUNCE_MS` | 50 ms | Chống dội phím cơ khí |
| `LONG_PRESS_MS` | 1500 ms | Phân biệt nhấn ngắn (thanh toán) và nhấn giữ (xóa giỏ) |
| `PIR_HOLD_MS` | 5000 ms | Giữ trạng thái "có khách" 5s sau lần cuối PIR = HIGH, tránh nhấp nháy có/không |
| `LOOKUP_TIMEOUT_MS` | 6000 ms (qua gateway đo được 1,8–3,5s) | Không nhận phản hồi tra cứu → báo "SERVER KHONG PHAN HOI" |
| `ACK_TIMEOUT_MS` | 12000 ms | Không nhận xác nhận thanh toán → giữ giỏ, cho thanh toán lại (cùng `checkoutId`) |
| `MAX_CART_ITEMS` | 20 | Giới hạn RAM + kích thước gói MQTT (buffer 4096 byte) |
| `NOTIFICATION_TIME` | 1200 ms | Thời gian hiện thông báo trên TFT |
| Lật trang giỏ | 3000 ms | Giỏ > 5 món tự lật trang |
| `LED_ON_MS` | 700 ms | LED trạng thái tự tắt |
| MQTT keepalive | 15 s | Broker phát LWT "offline" sau ~1,5 × keepalive nếu ESP32 mất kết nối |
| Reconnect WiFi / MQTT | 5 s / 3 s | Không chặn vòng lặp chính |
| Khóa quầy | 5–3600 s | Do backend gửi (mặc định 30s), firmware giới hạn lại để an toàn |

## 3. State machine của firmware
```mermaid
stateDiagram-v2
  [*] --> IDLE: khởi động, kết nối WiFi/MQTT
  IDLE --> LOOKUP: quét thẻ mới
  SHOPPING --> LOOKUP: quét thẻ mới
  LOOKUP --> SHOPPING: PRODUCT/VOUCHER ok
  LOOKUP --> IDLE: lỗi / timeout 6s (giỏ trống)
  LOOKUP --> SHOPPING: lỗi / timeout 6s (giỏ có hàng)
  SHOPPING --> SHOPPING: quét lại thẻ → bỏ món
  SHOPPING --> CHECKOUT_PENDING: nhấn nút / lệnh checkout
  CHECKOUT_PENDING --> IDLE: ack ok → xóa giỏ
  CHECKOUT_PENDING --> SHOPPING: ack lỗi / timeout 12s
  SHOPPING --> IDLE: nhấn giữ / thẻ ADMIN / lệnh clear (kể cả auto_idle)
  IDLE --> LOCKED: lệnh lock
  SHOPPING --> LOCKED: lệnh lock
  LOCKED --> SHOPPING: thẻ ADMIN / lệnh unlock / hết thời gian
```
Trong `CHECKOUT_PENDING` mọi thao tác đổi giỏ bị chặn; trong `LOCKED` chỉ thẻ ADMIN được xử lý.
