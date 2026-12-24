# NFR-07: khả năng đáp ứng và phương án triển khai

NFR-07 (SRS Chương 3): 95% yêu cầu tra cứu lịch trình, ghi chú và trang tổng quan phản hồi ≤ 500 ms với 200 người dùng đồng thời. Tài liệu này không triển khai gì.

## 1. Sự kiện đã xác minh

### 1.1. Kết quả đo hiện có (23/12, máy cá nhân Ryzen 5 5500U 12 luồng, 15,3 GB; API, MongoDB và k6 cùng máy)

Nguồn: `docs/testing/k6-report/*-summary.md`.

| Cấu hình | p95 lịch | p95 ghi chú | p95 tổng quan | p95 chung | req/s | Ngưỡng |
|---|---|---|---|---|---|---|
| Mã gốc, 1 tiến trình | 2172 | 3075 | 2946 | 2706 | 70,8 | Không đạt |
| Mã tối ưu, 1 tiến trình | 1061 | 1382 | 1141 | 1213 | 99,3 | Không đạt |
| Mã gốc, 3 tiến trình | 675 | 928 | 878 | 849 | 123,8 | Không đạt |
| Mã tối ưu, 3 tiến trình | 141 | 185 | 165 | 168 | 163,6 | Đạt |

Đo lại ngày 24/12 trên mã hiện tại bằng test node:test (một tiến trình, giữ tải 20 giây, cùng máy, máy không được cô lập riêng): p95 lịch 1931 ms, ghi chú 2472 ms, tổng quan 2193 ms, chung 2270 ms, 87 req/s, 0 lỗi — **không đạt**. Lần đo cùng loại ngày 23/12 là 1589 ms; chưa phân biệt được chênh lệch do mã hay do máy, cần đo lại có kiểm soát. k6 chưa chạy lại ngày 24/12 vì máy không còn k6.

Không nhóm API nào đạt 500 ms với một tiến trình. Kết luận đúng hiện tại: **NFR-07 chưa được chứng minh đạt trên hệ thống đang triển khai.**

### 1.2. Kịch bản k6 (`perf/k6/nfr07.js`, `perf/run-k6.ts`)

| Khía cạnh | Thực tế | Ảnh hưởng tới tính đại diện |
|---|---|---|
| Tải | Tăng 15 giây, giữ 60 giây, giảm 5 giây | Quá ngắn để nói về độ ổn định |
| Nhịp | Nghỉ 0,5–1,5 giây, khoảng 1 yêu cầu/giây/người (~200 req/s nếu máy chủ theo kịp) | Nặng hơn người dùng thật. SRS không định nghĩa nhịp |
| Dữ liệu | 200 người, mỗi người 50 sự kiện (10% lặp tuần) và 30 ghi chú; không có khách mời, lịch chia sẻ, ghi chú chia sẻ, thẻ, liên kết | Nhẹ hơn dữ liệu có cộng tác |
| Endpoint | `GET /calendar/events`, `/notes`, `/dashboard/stats` | Trang tổng quan thật còn gọi thêm API khác (analytics, sự kiện sắp tới) |
| Kết nối realtime | Không mở Socket.IO, không mở SSE | Bỏ qua chi phí thường trực |
| Phân tải | Mỗi VU gắn cố định một tiến trình | Không qua load balancer |
| Ngưỡng | p95 từng nhóm ≤ 500, lỗi = 0 | Đúng với SRS |

### 1.3. Hạ tầng thực tế

- Production chạy trên Render, build từ mã nguồn. Repository không có `render.yaml`; **gói compute, số instance, vùng và gói MongoDB chưa xác minh được**.
- Gói Render (tra ngày 24/12, cần kiểm lại trên trang chính thức): Free 0,1 CPU/512 MB; Starter 0,5 CPU/512 MB khoảng 7 USD/tháng; Standard 1 CPU/2 GB khoảng 25 USD; Pro 2 CPU/4 GB khoảng 85 USD; Pro Plus 4 CPU/8 GB khoảng 175 USD.
- Phép đo đạt dùng 3 tiến trình trên CPU 12 luồng. Nếu production đang ở Free hoặc Starter thì ít CPU hơn nhiều so với máy đo, nên khó đạt ngay cả sau tối ưu (suy luận, chưa đo).

### 1.4. Sẵn sàng chạy nhiều tiến trình

| Thành phần | Trạng thái trong mã | Khi chạy N tiến trình |
|---|---|---|
| Socket.IO (chat, ghi chú, tổng quan) | Không có adapter (`chat.realtime.ts`); client dùng mặc định polling rồi nâng cấp | Sự kiện không tới người ở tiến trình khác; cần adapter chung, và sticky session hoặc chỉ dùng WebSocket |
| Trạng thái trực tuyến | `Map` trong bộ nhớ | Sai |
| SSE đồng bộ Google | `GoogleSyncRealtimeHub` trong bộ nhớ | Trình duyệt không nhận cập nhật; `isUserOnline` sai làm đổi nhịp đồng bộ |
| Rate limit (`express-rate-limit`) | Bộ nhớ từng tiến trình | Giới hạn thực tế nhân N, vi phạm NFR-04 (10 yêu cầu đăng nhập/15 phút/IP) |
| Khóa đăng nhập, giới hạn gửi OTP | Lưu trong MongoDB | Đúng |
| Bộ lập lịch nhắc nhở | `setInterval` ở mọi tiến trình; chống trùng bằng `updateOne` có điều kiện | Không gửi trùng, nhưng quét lặp N lần |
| Dọn thùng rác | `setInterval` ở mọi tiến trình | Lặp việc, xóa ảnh có thể gọi hai lần |
| Worker Google | Lease bằng `findOneAndUpdate`; tắt được bằng `RUN_EMBEDDED_WORKER=false`, có `worker.ts` riêng | Đúng |
| Cache ngày lễ | Bộ nhớ, dữ liệu tính được | Chấp nhận được |
| Pool MongoDB | Mặc định Mongoose (tối đa 100 mỗi tiến trình) | N×100; phải kiểm giới hạn kết nối của gói MongoDB |

Ngoài NFR-07: bộ lập lịch nhắc nhở nạp mọi sự kiện lặp có nhắc của toàn hệ thống mỗi 30 giây và không có index cho truy vấn này; đây là rủi ro tăng theo dữ liệu đối với NFR-06 (đọc mã, chưa đo).

## 2. Điểm chưa nhất quán

- `chapter6-traceability.csv` ghi NFR-07 là Partial, trong khi phép đo một tiến trình **không đạt**. Đúng hơn là "Không đạt ở cấu hình hiện tại".
- Danh mục test tính K6-01 (Fail) và K6-02 (Pass hoặc Fail theo cấu hình) như hai test case của cùng một yêu cầu; đó là hai cấu hình của một test case.
- Tài liệu nói "3 tiến trình thì đạt", nhưng mã chưa chạy đúng được với 3 tiến trình.

## 3. Phương án

| | A. Một tiến trình, tiếp tục tối ưu | B. Một instance lớn, nhiều tiến trình (cluster) | C. Nhiều instance Render và Redis | D. Giữ nguyên, ghi nhận chưa đạt |
|---|---|---|---|---|
| Việc phải làm | Bớt truy vấn, projection, phân trang ghi chú, cache ngắn cho tổng quan | Adapter cluster, sticky, rate limit dùng chung, tách scheduler | Redis adapter, Redis cho rate limit và presence, pub/sub cho SSE, tách worker/scheduler, sticky hoặc chỉ WebSocket | Đo trên cấu hình thật và báo cáo trung thực |
| Quy mô thay đổi | Vừa | Lớn | Rất lớn | Rất nhỏ |
| Chi phí | Không đổi | Cần Pro trở lên (≥ 2 CPU) | Nhiều instance trả phí và Redis | Không đổi |
| Rủi ro | Có thể vẫn không đạt: còn cách ngưỡng 2,4–2,8 lần | Sửa realtime sát ngày bảo vệ | Cao nhất; Render cần kiểm hỗ trợ sticky session | Mất điểm ở NFR-07; TC2.5 cần 100% pass |

**Đề xuất:** làm D trước (đo đúng môi trường), sau đó A trong một khung thời gian nhóm chốt trước. Chỉ chọn B nếu nhóm chấp nhận chi phí gói có từ 2 CPU và còn tối thiểu một tuần để kiểm lại chat, ghi chú, tổng quan với 2 tiến trình. Không đề xuất C cho đồ án.

Không hạ tải, kéo dài thời gian nghỉ hay bỏ ngưỡng để test đạt. Nếu nhóm thấy nhịp 1 yêu cầu/giây không đúng với ý của SRS thì phải ghi mô hình tải (nhịp, tỉ lệ endpoint, thời gian giữ) vào kế hoạch kiểm thử **trước khi đo**, được giảng viên đồng ý, và vẫn báo cáo kết quả của kịch bản nặng.

## 4. Công việc cần thực hiện

1. Lấy từ Render Dashboard: gói compute, số instance, vùng; từ MongoDB: gói và giới hạn kết nối.
2. Dựng staging cùng gói với production (database riêng, dữ liệu seed), chạy k6 từ máy khác, giữ tải ≥ 5 phút, lặp 3 lần.
3. Bổ sung seed có khách mời, lịch chia sẻ, ghi chú chia sẻ và thẻ.
4. Ghi CPU, RAM, số kết nối trong lúc đo.
5. Theo phương án được duyệt, tối ưu rồi đo lại bằng đúng kịch bản.

## 5. Tiêu chí nghiệm thu

- p95 từng nhóm ≤ 500 ms, 0 lỗi, trong cả 3 lần chạy trên cấu hình giống production, có file summary và cấu hình máy.
- Nếu chạy nhiều tiến trình: test chat hai người ở hai tiến trình khác nhau, trạng thái trực tuyến, SSE, giới hạn đăng nhập đều đạt.

## 6. Quyết định cần nhóm phê duyệt

1. Chọn A, B, C hay D.
2. Ngân sách tối đa mỗi tháng và gói Render hiện dùng.
3. Mô hình tải chính thức cho "200 người dùng đồng thời".
4. Có được phép đo trên staging trả phí trong vài ngày không. Không đo tải trên production.

## Nguồn

- [Render compute plans](https://render.com/docs/compute-plans)
- [Render pricing](https://render.com/pricing)
- [Socket.IO: using multiple nodes](https://socket.io/docs/v4/using-multiple-nodes)
