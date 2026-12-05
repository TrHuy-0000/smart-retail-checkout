# Checklist nghiệm thu theo kế hoạch 10 tuần

✅ có trong repo · 🟡 có nhưng nhóm cần bổ sung/xác nhận · ⬜ nhóm phải tự làm (không tạo được bằng code)

| Tuần | Milestone | Deliverable bắt buộc | Vị trí | Trạng thái |
|---|---|---|---|---|
| 1 | Chốt scope | Problem Statement, Use Case, BOM, sơ đồ kiến trúc V1 | [01-phan-tich-bai-toan.md](01-phan-tich-bai-toan.md) | ✅ |
| 1 | | Bảng phân công | [01 §6](01-phan-tich-bai-toan.md#6-bảng-phân-công) | 🟡 điền tên |
| 2 | **M1** Device Prototype | Simulation Wokwi, circuit/wiring | `SmartCheckout/diagram.json`, [03-wiring.md](03-wiring.md) | ✅ |
| 2 | | Link project simulation | — | ⬜ đưa project lên wokwi.com, dán link vào README |
| 3 | Firmware | Source code firmware | `SmartCheckout/src/main.cpp` (build OK: RAM 14,7%, Flash 61,5%) | ✅ |
| 3 | | Bảng test Input→Processing→Output, threshold/calibration | [06 §B1](06-test-report.md), [03 §2](03-wiring.md) | 🟡 chạy & điền kết quả |
| 4 | **M2** Connected Device | MQTT topic map, payload mẫu | [04-mqtt-topics.md](04-mqtt-topics.md) | ✅ |
| 4 | | Gateway Node-RED (chuyển tiếp + kiểm tra gói, dashboard) | `node-red/flows.json`, [02 §2b](02-kien-truc.md), [06 §A5](06-test-report.md) | ✅ |
| 4 | | Log Publish + Subscribe, nhận command từ network | [evidence/mqtt-e2e-log.txt](evidence/mqtt-e2e-log.txt) | ✅ (nên chụp thêm Serial Wokwi) |
| 5 | Middleware | Flow/rules, ≥1 automation rule, log/event history, command xuống device | `smart-retail-backend/automation.js`, [05-automation.md](05-automation.md), bảng `automation_events` | ✅ |
| 6 | **M3** Full 4-Layer | Dashboard/Web App, remote command, alert, phân quyền | `smart-retail-web` (tab Tự động hóa, vai trò admin/staff), Telegram | ✅ |
| 7 | Business rules | ≥2 automation rules + ≥1 abnormal/alert scenario + test evidence | 5 luật, 16 kịch bản bất thường, 15 unit test | ✅ |
| 8 | **M4** End-to-End | Demo uplink + downlink ổn định | [06 §A3](06-test-report.md), [07-kich-ban-demo.md](07-kich-ban-demo.md) | 🟡 chạy lại với Wokwi + Supabase |
| 9 | Test & docs | Test report, architecture final, wiring, MQTT topics, source, middleware flow | `docs/`, `database/` | ✅ |
| 9 | | Video demo draft | [07 §3](07-kich-ban-demo.md) | ⬜ quay video |
| 10 | Final | Live demo, Q&A từng thành viên | [07 §2, §4](07-kich-ban-demo.md) | ⬜ luyện tập |
| 10 | | Báo cáo, slide/poster | Nội dung lấy từ `docs/` | ⬜ |

## Việc nhóm cần làm tiếp
1. **Supabase**: ✅ đã khôi phục, đã tạo bảng `automation_events`, E2E với DB thật đạt ([06 §A4](06-test-report.md)). Nhớ mở lại project trước demo nếu bị *Paused*.
2. Đưa project lên wokwi.com và lấy link chia sẻ.
3. Chạy các bài test nhóm B trong [06-test-report.md](06-test-report.md), chụp ảnh làm bằng chứng.
4. Điền bảng phân công, quay video, làm slide/báo cáo, luyện Q&A.
5. Nâng cấp Next.js (bản 16.4.4 bị `next build` cảnh báo có lỗ hổng bảo mật).
