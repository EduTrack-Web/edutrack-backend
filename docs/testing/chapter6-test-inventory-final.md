# Danh mục kiểm thử EduTrack (bản cuối)

Bộ test cuối có 526 test case: 387 test nền, 108 test bổ sung bằng node:test và Vitest, 29 test Playwright và 2 lần chạy k6. Mỗi test được tính một lần theo mục tiêu chính. Mã test cũ giữ nguyên; test mới tiếp tục đánh số (N-API-62…, N-INT-18…, N-E2E-11, FE-146…, PW-01…, K6-01…).

## 1. Số lượng theo tầng

| Tầng | Test nền | Bổ sung (node:test, Vitest) | Playwright | k6 | Tổng | Pass | Fail |
|---|---|---|---|---|---|---|---|
| Unit | 376 | 3 | 0 | 0 | 379 | 379 | 0 |
| Integration | 5 | 19 | 0 | 0 | 24 | 24 | 0 |
| API | 6 | 63 | 0 | 0 | 69 | 69 | 0 |
| E2E/UI | 0 | 11 | 29 | 0 | 40 | 40 | 0 |
| Non-functional | 0 | 12 | 0 | 2 | 14 | 12 | 2 |
| **Tổng** | 387 | 108 | 29 | 2 | 526 | 524 | 2 |

| Trạng thái | Số test case |
|---|---|
| Pass | 524 |
| Fail | 2 |
| Todo | 0 |
| Skipped | 0 |
| Not Executed | 0 |

## 2. Tiêu chí phân loại

| Tầng | Điều kiện |
|---|---|
| Unit | Kiểm tra logic hàm/service; kho dữ liệu, mạng và dịch vụ ngoài được giả lập hoặc không tham gia |
| Integration | Ít nhất hai thành phần thật làm việc cùng nhau (service với MongoDB, mã với tệp hoặc thư viện thật) |
| API | Gửi yêu cầu HTTP thật tới máy chủ Express và kiểm tra phản hồi |
| E2E/UI | Điều khiển trình duyệt thật qua giao diện, với API và MongoDB thật (Chrome DevTools Protocol hoặc Playwright) |
| Non-functional | Mục tiêu chính là bảo mật, hiệu năng, độ trễ hoặc hiển thị, có ngưỡng đo |

Các trường hợp phân loại lại test nền (ExcelJS, tuyến HTTP, đồng bộ Google, 1.000 lời gọi đồng thời, API client dùng mock) giữ nguyên như đợt trước: 376 Unit, 5 Integration, 6 API.

## 3. Test nền được sửa theo SRS

| Mã | Thay đổi | Lý do |
|---|---|---|
| BE-118 | Phương án thăm dò trùng phải bị từ chối, thay vì 2 phương án được giữ lại | Test cũ khẳng định hành vi trái US-64.AC2 (DEV-08) |
| BE-202 | Xóa tài khoản phải kèm cụm từ xác nhận; thêm trường hợp cụm từ sai | DEV-04 |
| BE-242 | Giả lập phản hồi mạng cho lời gọi thử email/Google; thêm trường hợp không kết nối được | DEV-09: trạng thái dịch vụ không còn chỉ dựa trên cấu hình |

## 4. Playwright theo phân hệ

| Phân hệ | Số test | Mã |
|---|---|---|
| Tài khoản & xác thực | 7 | PW-01 → PW-07 |
| Quản lý lịch trình | 9 | PW-08 → PW-16 |
| Trao đổi nhóm & trực tiếp | 6 | PW-17 → PW-22 |
| Quản lý ghi chú | 3 | PW-23 → PW-25 |
| Thông báo & tổng quan | 2 | PW-26, PW-27 |
| Quản trị hệ thống | 2 | PW-28, PW-29 |

## 5. Test bổ sung, Playwright và k6

| Mã | Tên test | Tệp:dòng | Nhãn cũ | Tầng | Kết quả | Yêu cầu |
|---|---|---|---|---|---|---|
| N-API-01 | [US-76.AC5][US-78.AC3][US-79.AC4] mọi route quản trị từ chối người dùng thường bằng 403 | edutrack-backend/tests/api/admin-dashboard.api.test.ts:44 | — | API | Pass | US-76.AC5 US-78.AC3 US-79.AC4 |
| N-API-02 | [US-75.AC1] tìm kiếm, lọc và phân trang người dùng theo dữ liệu thật | edutrack-backend/tests/api/admin-dashboard.api.test.ts:52 | — | API | Pass | US-75.AC1 |
| N-API-03 | [US-75.AC2][US-02.AC8] khóa: biên lý do 4/5/500/501, thu hồi phiên, gửi email, chặn đăng nhập rồi mở lại | edutrack-backend/tests/api/admin-dashboard.api.test.ts:63 | — | API | Pass | US-02.AC8 US-75.AC2 |
| N-API-04 | [US-75.AC3][US-75.AC4][US-75.AC5] đổi vai trò, thu hồi phiên và các thao tác tự áp dụng bị từ chối | edutrack-backend/tests/api/admin-dashboard.api.test.ts:80 | — | API | Pass | US-75.AC3 US-75.AC4 US-75.AC5 |
| N-API-05 | [US-76.AC1][US-76.AC2][US-76.AC4] xử lý đơn lẻ: chi tiết, bắt ghi chú, gỡ nội dung và chống xử lý lặp | edutrack-backend/tests/api/admin-dashboard.api.test.ts:96 | — | API | Pass | US-76.AC1 US-76.AC2 US-76.AC4 |
| N-API-06 | [US-76.AC3] xử lý hàng loạt: tối đa 50, không cho khóa, báo đúng số lượng | edutrack-backend/tests/api/admin-dashboard.api.test.ts:109 | — | API | Pass | US-76.AC3 |
| N-API-07 | [US-77.AC1][US-77.AC2][US-77.AC3] thống kê: khoảng hợp lệ, khoảng sai bị từ chối, CSV tải được | edutrack-backend/tests/api/admin-dashboard.api.test.ts:119 | — | API | Pass | US-77.AC1 US-77.AC2 US-77.AC3 |
| N-API-08 | [US-78.AC1][US-78.AC2][NFR-10] trạng thái hệ thống: MongoDB có độ trễ, dịch vụ chưa cấu hình không báo bình thường | edutrack-backend/tests/api/admin-dashboard.api.test.ts:136 | — | API | Pass | US-78.AC1 US-78.AC2 NFR-10 |
| N-API-09 | [US-78.AC2][NFR-10] dịch vụ email không phản hồi thì không được báo hoạt động bình thường | edutrack-backend/tests/api/admin-dashboard.api.test.ts:148 | — | API | Pass | US-78.AC2 NFR-10 |
| N-API-10 | [US-71.AC1][US-71.AC3][US-71.AC4] tổng quan: mốc thời gian hợp lệ, tùy chỉnh sai bị từ chối, tài khoản mới nhận số 0 | edutrack-backend/tests/api/admin-dashboard.api.test.ts:162 | — | API | Pass | US-71.AC1 US-71.AC3 US-71.AC4 |
| N-API-11 | [US-73.AC1][US-73.AC2][US-73.AC3] thông báo: tối đa 50, đánh dấu một/tất cả, không đụng của người khác | edutrack-backend/tests/api/admin-dashboard.api.test.ts:175 | — | API | Pass | US-73.AC1 US-73.AC2 US-73.AC3 |
| N-API-12 | [US-01.AC1][US-01.AC2][NFR-01] đăng ký tạo tài khoản chờ xác minh, băm mật khẩu/OTP rồi kích hoạt bằng OTP | edutrack-backend/tests/api/auth-account.api.test.ts:29 | — | API | Pass | US-01.AC1 US-01.AC2 US-09.AC1 NFR-01 |
| N-API-13 | [US-01.AC3] đăng ký sai trả đồng thời lỗi từng trường và email trùng trả 409, không tạo tài khoản | edutrack-backend/tests/api/auth-account.api.test.ts:54 | — | API | Pass | US-01.AC3 |
| N-API-14 | [US-02.AC1][US-03.AC1][US-03.AC2][NFR-01][NFR-03] đăng nhập cấp cookie 15 phút/7 ngày, đăng xuất thu hồi phiên | edutrack-backend/tests/api/auth-account.api.test.ts:69 | — | API | Pass | US-02.AC1 US-03.AC1 US-03.AC2 NFR-01 NFR-03 |
| N-API-15 | [US-02.AC9][US-02.AC10][NFR-04] sai thông tin không lộ tài khoản và khóa 15 phút sau 5 lần sai | edutrack-backend/tests/api/auth-account.api.test.ts:95 | — | API | Pass | US-02.AC9 US-02.AC10 NFR-04 |
| N-API-16 | [US-04.AC1][US-04.AC2][US-04.AC3] quên mật khẩu: OTP sai giữ mật khẩu cũ, OTP đúng đổi và thu hồi mọi phiên | edutrack-backend/tests/api/auth-account.api.test.ts:113 | — | API | Pass | US-04.AC1 US-04.AC2 US-04.AC3 |
| N-API-17 | [US-06.AC1][US-06.AC2][US-06.AC4][US-06.AC5] đổi mật khẩu giữ hoặc thu hồi phiên khác đúng lựa chọn | edutrack-backend/tests/api/auth-account.api.test.ts:134 | — | API | Pass | US-06.AC1 US-06.AC2 US-06.AC4 US-06.AC5 |
| N-API-18 | [US-08.AC1][US-08.AC2][US-08.AC4] phiên hiện tại xếp đầu, không tự thu hồi, thu hồi được phiên khác | edutrack-backend/tests/api/auth-account.api.test.ts:158 | — | API | Pass | US-08.AC1 US-08.AC2 US-08.AC4 |
| N-API-19 | [US-09.AC1][US-09.AC2][US-09.AC4][US-02.AC3] bật/tắt 2FA và đăng nhập 2FA chưa cấp phiên | edutrack-backend/tests/api/auth-account.api.test.ts:177 | — | API | Pass | US-02.AC3 US-09.AC1 US-09.AC2 US-09.AC4 |
| N-API-20 | [US-12.AC1][US-12.AC3][US-12.AC4] xóa tài khoản: sai mật khẩu và admin bị từ chối, đúng thì xóa kèm phiên | edutrack-backend/tests/api/auth-account.api.test.ts:203 | — | API | Pass | US-12.AC1 US-12.AC3 US-12.AC4 |
| N-API-21 | [US-12.AC4] máy chủ từ chối xóa khi cụm từ xác nhận không khớp | edutrack-backend/tests/api/auth-account.api.test.ts:218 | — | API | Pass | US-12.AC4 |
| N-API-22 | [US-15.AC1] tạo sự kiện đúng biên được lưu vào nhóm lịch đã chọn và đọc lại được | edutrack-backend/tests/api/calendar.api.test.ts:50 | — | API | Pass | US-15.AC1 |
| N-API-23 | [US-15.AC5] dữ liệu sai trả lỗi đồng thời cho từng trường và không ghi vào CSDL | edutrack-backend/tests/api/calendar.api.test.ts:65 | — | API | Pass | US-15.AC5 |
| N-API-24 | [US-16.AC1][US-17.AC4][US-28.AC1][US-28.AC4] vai trò chia sẻ quyết định quyền thêm, sửa, xóa sự kiện | edutrack-backend/tests/api/calendar.api.test.ts:83 | — | API | Pass | US-16.AC1 US-17.AC4 US-19.AC5 US-28.AC1 US-28.AC4 |
| N-API-25 | [US-16.AC1][US-17.AC1] chủ nhóm lịch mở, sửa và xóa được sự kiện do thành viên tạo trong lịch của mình | edutrack-backend/tests/api/calendar.api.test.ts:99 | — | API | Pass | US-16.AC1 US-17.AC1 |
| N-API-26 | [US-17.AC2] xóa chuỗi lặp theo từng phạm vi: chỉ lần này, các lần sau, toàn bộ | edutrack-backend/tests/api/calendar.api.test.ts:109 | — | API | Pass | US-17.AC2 |
| N-API-27 | [US-22.AC3][US-33.AC1][US-33.AC2][US-23.AC1] lời mời: chờ → từ chối → tham gia lại → rời, kèm thông báo | edutrack-backend/tests/api/calendar.api.test.ts:125 | — | API | Pass | US-22.AC1 US-22.AC3 US-23.AC1 US-33.AC1 US-33.AC2 |
| N-API-28 | [US-22.AC4] từ chối khách sai định dạng, không tồn tại, bị khóa và chính mình | edutrack-backend/tests/api/calendar.api.test.ts:141 | — | API | Pass | US-22.AC1 US-22.AC4 |
| N-API-29 | [US-20.AC1][US-20.AC2][US-20.AC3][US-20.AC4][US-20.AC5] liên kết sự kiện: xem, đăng ký, duyệt, chống trùng, thu hồi | edutrack-backend/tests/api/calendar.api.test.ts:152 | — | API | Pass | US-20.AC1 US-20.AC2 US-20.AC3 US-20.AC4 US-20.AC5 |
| N-API-30 | [US-26.AC1][US-26.AC4][US-26.AC5] nhiệm vụ vào nhóm cố định, chặn hạn chót sai và người ngoài | edutrack-backend/tests/api/calendar.api.test.ts:172 | — | API | Pass | US-26.AC1 US-26.AC4 US-26.AC5 |
| N-API-62 | [US-26.AC2][US-19.AC1] sửa nhiệm vụ (đổi tiêu đề, dời thời gian và hạn chót) lưu thành công | edutrack-backend/tests/api/calendar.api.test.ts:195 | — | API | Pass | US-19.AC1 US-26.AC2 |
| N-API-31 | [US-26.AC1] máy chủ từ chối danh sách kiểm tra con trùng tên | edutrack-backend/tests/api/calendar.api.test.ts:207 | — | API | Pass | US-26.AC1 |
| N-API-32 | [US-27.AC1][US-27.AC4][US-27.AC5][US-28.AC5][US-28.AC6] nhóm lịch: biên dữ liệu, trùng tên và quyền quản lý | edutrack-backend/tests/api/calendar.api.test.ts:220 | — | API | Pass | US-27.AC1 US-27.AC4 US-27.AC5 US-28.AC5 US-28.AC6 |
| N-API-33 | [US-28.AC2][US-28.AC3][US-29.AC1][US-29.AC2][US-29.AC4] lịch công khai: ẩn mục riêng tư, theo dõi, thu hồi | edutrack-backend/tests/api/calendar.api.test.ts:240 | — | API | Pass | US-28.AC2 US-28.AC3 US-29.AC1 US-29.AC2 US-29.AC3 US-29.AC4 |
| N-API-34 | [US-30.AC1][US-30.AC2][US-30.AC3][US-31.AC1] nhập/xuất .ics khứ hồi, từ chối tệp rỗng và người chỉ xem | edutrack-backend/tests/api/calendar.api.test.ts:268 | — | API | Pass | US-30.AC1 US-30.AC2 US-30.AC3 US-31.AC1 |
| N-API-35 | [US-34.AC1][US-34.AC3] thành viên rời lịch mất quyền ngay, chủ sở hữu không rời được | edutrack-backend/tests/api/calendar.api.test.ts:284 | — | API | Pass | US-34.AC1 US-34.AC3 |
| N-API-36 | [US-47.AC1][US-47.AC3][US-47.AC4] tạo nhóm: bạn vào thẳng, người lạ nhận lời mời, dữ liệu sai và người bị chặn bị từ chối | edutrack-backend/tests/api/chat.api.test.ts:53 | — | API | Pass | US-47.AC1 US-47.AC3 US-47.AC4 US-54.AC1 US-56.AC1 US-58.AC1 |
| N-API-37 | [US-48.AC1][US-48.AC2][US-48.AC3][US-48.AC4] chat trực tiếp: bạn bè, tự nhắn, người lạ và phân trang 30 tin | edutrack-backend/tests/api/chat.api.test.ts:69 | — | API | Pass | US-48.AC1 US-48.AC2 US-48.AC3 US-48.AC4 |
| N-API-38 | [US-49.AC1][US-49.AC2][US-49.AC3][US-49.AC5] nhóm: 5000/5001 ký tự, trả lời, nhắc tên, cảm xúc thay thế, người ngoài bị từ chối | edutrack-backend/tests/api/chat.api.test.ts:85 | — | API | Pass | US-49.AC1 US-49.AC2 US-49.AC3 US-49.AC5 |
| N-API-39 | [US-50.AC1][US-50.AC3][US-50.AC4] chỉ trưởng/phó nhóm ghim và bỏ ghim, tin gốc vẫn còn | edutrack-backend/tests/api/chat.api.test.ts:102 | — | API | Pass | US-50.AC1 US-50.AC3 US-50.AC4 |
| N-API-40 | [US-59.AC1][US-59.AC2][US-59.AC3][US-60.AC1][US-60.AC2][US-60.AC3] sửa và thu hồi: đúng tác giả, đúng mốc 12 giờ | edutrack-backend/tests/api/chat.api.test.ts:115 | — | API | Pass | US-59.AC1 US-59.AC2 US-59.AC3 US-60.AC1 US-60.AC2 US-60.AC3 |
| N-API-41 | [US-61.AC1][US-62.AC1] xóa phía tôi và tìm kiếm: chỉ ẩn với người xóa, loại tin thu hồi, không lộ cho người ngoài | edutrack-backend/tests/api/chat.api.test.ts:138 | — | API | Pass | US-61.AC1 US-62.AC1 |
| N-API-42 | [US-64.AC1][US-64.AC2][US-64.AC3][US-65.AC1][US-65.AC3] thăm dò: biên dữ liệu, đổi/bỏ phiếu và đóng | edutrack-backend/tests/api/chat.api.test.ts:149 | — | API | Pass | US-64.AC1 US-64.AC2 US-64.AC3 US-65.AC1 US-65.AC3 |
| N-API-43 | [US-64.AC2] thăm dò có phương án trùng bị từ chối | edutrack-backend/tests/api/chat.api.test.ts:174 | — | API | Pass | US-64.AC2 |
| N-API-44 | [US-54.AC1][US-54.AC3][US-54.AC4][US-55.AC1][US-55.AC3][US-56.AC1][US-56.AC3] quản lý nhóm theo vai trò | edutrack-backend/tests/api/chat.api.test.ts:180 | — | API | Pass | US-54.AC1 US-54.AC3 US-54.AC4 US-55.AC1 US-55.AC3 US-56.AC1 US-56.AC3 |
| N-API-45 | [US-69.AC1][US-69.AC2][US-69.AC3][US-69.AC4][US-54.AC2] liên kết mời: tạo mới thu hồi cũ, tham gia thẳng, duyệt có câu hỏi, tắt | edutrack-backend/tests/api/chat.api.test.ts:196 | — | API | Pass | US-54.AC2 US-69.AC1 US-69.AC2 US-69.AC3 US-69.AC4 |
| N-API-46 | [US-57.AC2][US-57.AC3][US-57.AC4][US-58.AC1][US-58.AC2][US-58.AC3] kết bạn và chặn | edutrack-backend/tests/api/chat.api.test.ts:223 | — | API | Pass | US-57.AC2 US-57.AC3 US-57.AC4 US-58.AC1 US-58.AC2 US-58.AC3 |
| N-API-47 | [US-57.AC1][US-67.AC2] hồ sơ chỉ hiện trường được phép theo mức riêng tư | edutrack-backend/tests/api/chat.api.test.ts:243 | — | API | Pass | US-57.AC1 US-67.AC2 |
| N-API-48 | [US-66.AC1][US-66.AC2][US-66.AC3] báo cáo tin: gộp người báo cáo, bắt mô tả, chống trùng và tự báo cáo | edutrack-backend/tests/api/chat.api.test.ts:251 | — | API | Pass | US-66.AC1 US-66.AC2 US-66.AC3 |
| N-API-49 | [US-35.AC1][US-35.AC2][US-35.AC3] tạo ghi chú mặc định, giới hạn 200 ký tự và tiêu đề trống về mặc định | edutrack-backend/tests/api/notes.api.test.ts:45 | — | API | Pass | US-35.AC1 US-35.AC2 US-35.AC3 |
| N-API-50 | [US-41.AC1][US-41.AC2][US-41.AC3][US-41.AC4][US-37.AC3] chia sẻ theo mức quyền, đổi và gỡ quyền | edutrack-backend/tests/api/notes.api.test.ts:59 | — | API | Pass | US-37.AC3 US-41.AC1 US-41.AC2 US-41.AC3 US-41.AC4 |
| N-API-51 | [US-45.AC1][US-45.AC2][US-45.AC3][US-45.AC4] bình luận: biên 1000/300 ký tự, xóa đúng quyền, người chỉ xem vẫn đọc được | edutrack-backend/tests/api/notes.api.test.ts:80 | — | API | Pass | US-45.AC1 US-45.AC2 US-45.AC3 US-45.AC4 |
| N-API-52 | [US-46.AC1][US-46.AC2][US-46.AC3][US-46.AC4] yêu cầu truy cập: gửi, từ chối, gửi lại, duyệt, chống trùng | edutrack-backend/tests/api/notes.api.test.ts:99 | — | API | Pass | US-46.AC1 US-46.AC2 US-46.AC3 US-46.AC4 |
| N-API-53 | [US-38.AC2][US-38.AC3][US-44.AC1][US-44.AC2][US-44.AC3] thẻ cá nhân: biên 10/11 thẻ, 50/51 ký tự, trùng tên và xóa thẻ | edutrack-backend/tests/api/notes.api.test.ts:120 | — | API | Pass | US-38.AC2 US-38.AC3 US-44.AC1 US-44.AC2 US-44.AC3 |
| N-API-54 | [US-40.AC1][US-40.AC2] tìm kiếm chỉ trả ghi chú được phép, đủ mọi từ khóa và mọi thẻ | edutrack-backend/tests/api/notes.api.test.ts:140 | — | API | Pass | US-40.AC1 US-40.AC2 |
| N-API-55 | [US-37.AC1][US-42.AC1][US-42.AC2][US-42.AC3] vào thùng rác 30 ngày, khôi phục, xóa vĩnh viễn chỉ bởi chủ sở hữu | edutrack-backend/tests/api/notes.api.test.ts:152 | — | API | Pass | US-37.AC1 US-42.AC1 US-42.AC2 US-42.AC3 |
| N-API-56 | [US-05.AC6] PATCH /users/me chấp nhận/từ chối đúng biên và phân vùng, tên sai không ghi vào CSDL | edutrack-backend/tests/api/username-policy.api.test.ts:29 | — | API | Pass | US-05.AC1 US-05.AC6 |
| N-API-57 | [US-07.AC3] PATCH /users/me/profile-completion dùng cùng quy tắc và giữ trạng thái chưa hoàn tất khi sai | edutrack-backend/tests/api/username-policy.api.test.ts:46 | — | API | Pass | US-07.AC3 |
| N-API-58 | [US-07.AC3][US-05.AC5] GET /users/username-availability nhất quán về định dạng và phát hiện tên trùng không phân biệt hoa thường | edutrack-backend/tests/api/username-policy.api.test.ts:62 | — | API | Pass | US-05.AC5 US-07.AC3 |
| N-API-59 | [US-05.AC4] đổi tên lần hai trong 14 ngày bị từ chối kèm số ngày chờ, đủ 14 ngày thì được | edutrack-backend/tests/api/username-policy.api.test.ts:78 | — | API | Pass | US-05.AC4 |
| N-API-60 | [BR-02][BR-03][US-05.AC1] giữ nguyên tên tự sinh 31–35 ký tự vẫn lưu được hồ sơ | edutrack-backend/tests/api/username-policy.api.test.ts:90 | — | API | Pass | US-05.AC1 US-07.AC2 |
| N-API-63 | [BR-03][US-05.AC6] ngoại lệ tên tự sinh không cho người dùng tự đặt tên mới dài 31–35 ký tự | edutrack-backend/tests/api/username-policy.api.test.ts:101 | — | API | Pass | US-05.AC6 |
| N-API-61 | [US-05.AC7] từ chối số điện thoại chứa ký tự \| | edutrack-backend/tests/api/username-policy.api.test.ts:111 | — | API | Pass | US-05.AC7 |
| N-E2E-01 | [US-01.AC1][US-01.AC2][US-02.AC2][US-07.AC1][US-07.AC2] đăng ký → OTP → đăng nhập → thiết lập 4 bước → tổng quan | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:38 | — | E2E/UI | Pass | US-01.AC1 US-01.AC2 US-02.AC2 US-07.AC1 US-07.AC2 |
| N-E2E-02 | [US-01.AC3] đăng ký sai hiện đồng thời lỗi ngay dưới từng trường | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:68 | — | E2E/UI | Pass | US-01.AC3 |
| N-E2E-03 | [US-07.AC3] bước tên đăng nhập báo lỗi ngay dưới ô với biên 2/31, dấu tiếng Việt, ký tự lạ và tên trùng | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:81 | — | E2E/UI | Pass | US-07.AC3 |
| N-E2E-04 | [US-07.AC3] tên đăng nhập có khoảng trắng đầu/cuối bị từ chối khi chuyển bước | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:97 | — | E2E/UI | Pass | US-07.AC3 |
| N-E2E-11 | [US-07.AC3] tên bị lấy trước khi hoàn tất: lỗi máy chủ hiện dưới ô tên đăng nhập ở bước 2 | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:106 | — | E2E/UI | Pass | US-07.AC3 |
| N-E2E-05 | [US-03.AC1][US-02.AC1] đăng nhập vào tổng quan, đăng xuất, trang bảo vệ chuyển về đăng nhập | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:121 | — | E2E/UI | Pass | US-02.AC1 US-03.AC1 |
| N-E2E-06 | [US-13.AC1][US-13.AC2][US-14.AC1][US-14.AC2] ngôn ngữ và chế độ tối đổi ngay, giữ sau khi tải lại | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:138 | — | E2E/UI | Pass | US-13.AC1 US-13.AC2 US-14.AC1 US-14.AC2 |
| N-E2E-07 | [US-15.AC1][US-15.AC5][US-18.AC1][US-18.AC2] lịch: 5 chế độ xem, bắt lỗi tiêu đề, tạo sự kiện hiện trên lịch | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:157 | — | E2E/UI | Pass | US-15.AC1 US-15.AC5 US-18.AC1 US-18.AC2 |
| N-E2E-08 | [US-35.AC1][US-35.AC2][US-36.AC1] ghi chú: tạo, giới hạn 200 ký tự, tự lưu sau 5 giây và còn nguyên khi tải lại | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:174 | — | E2E/UI | Pass | US-35.AC1 US-35.AC2 US-36.AC1 |
| N-E2E-09 | [US-48.AC1] hai trình duyệt: tin nhắn trực tiếp hiện ở người nhận mà không tải lại | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:191 | — | E2E/UI | Pass | US-48.AC1 |
| N-E2E-10 | [US-75.AC5][US-76.AC5] người dùng thường mở trang quản trị bị đưa về tổng quan | edutrack-backend/tests/e2e/web-journeys.e2e.test.ts:203 | — | E2E/UI | Pass | US-75.AC5 US-76.AC5 |
| N-INT-01 | [NFR-06] nhắc đến hạn gửi đúng một lần dù bộ lập lịch quét lặp và chạy song song | edutrack-backend/tests/integration/calendar-reminders.integration.test.ts:41 | — | Integration | Pass | NFR-06 |
| N-INT-02 | [NFR-06] khách đã chấp nhận nhận nhắc và email, khách chưa phản hồi thì không | edutrack-backend/tests/integration/calendar-reminders.integration.test.ts:51 | — | Integration | Pass | NFR-06 |
| N-INT-03 | [NFR-06] nhiệm vụ đã hoàn thành và sự kiện đã qua không bị nhắc | edutrack-backend/tests/integration/calendar-reminders.integration.test.ts:65 | — | Integration | Pass | NFR-06 |
| N-INT-04 | [NFR-06][US-15.AC1] nhắc trước 7 ngày được gửi khi vừa tới mốc | edutrack-backend/tests/integration/calendar-reminders.integration.test.ts:73 | — | Integration | Pass | US-15.AC1 NFR-06 |
| N-INT-05 | [NFR-06] sự kiện lặp hằng năm không bị nhắc như lặp hằng ngày | edutrack-backend/tests/integration/calendar-reminders.integration.test.ts:80 | — | Integration | Pass | NFR-06 |
| N-INT-18 | [NFR-06] lần lặp hằng năm tiếp theo và chuỗi lặp ngày trong tuần được nhắc đúng mốc | edutrack-backend/tests/integration/calendar-reminders.integration.test.ts:87 | — | Integration | Pass | NFR-06 |
| N-INT-19 | [NFR-06] mốc nhắc tối đa 28 ngày được gửi, sự kiện ngoài mốc thì chưa | edutrack-backend/tests/integration/calendar-reminders.integration.test.ts:104 | — | Integration | Pass | NFR-06 |
| N-INT-06 | [US-27.AC3] xóa nhóm lịch xóa mọi sự kiện bên trong, báo thành viên, không đụng nhóm khác | edutrack-backend/tests/integration/calendar-reminders.integration.test.ts:113 | — | Integration | Pass | US-27.AC3 |
| N-INT-07 | [US-17.AC1] xóa sự kiện gỡ luôn liên kết ghi chú liên quan | edutrack-backend/tests/integration/calendar-reminders.integration.test.ts:126 | — | Integration | Pass | US-17.AC1 |
| N-INT-08 | [US-42.AC3] xóa vĩnh viễn dọn đủ thẻ, chia sẻ, liên kết, bình luận và yêu cầu của đúng ghi chú đó | edutrack-backend/tests/integration/notes-lifecycle.integration.test.ts:54 | — | Integration | Pass | US-42.AC3 |
| N-INT-09 | [US-42.AC4] tác vụ dọn dẹp chỉ xóa ghi chú đã đủ 30 ngày, kể cả tại biên thời gian | edutrack-backend/tests/integration/notes-lifecycle.integration.test.ts:63 | — | Integration | Pass | US-42.AC4 |
| N-INT-10 | [US-38.AC1] thẻ là riêng của từng người trên cùng ghi chú | edutrack-backend/tests/integration/notes-lifecycle.integration.test.ts:76 | — | Integration | Pass | US-38.AC1 |
| N-INT-11 | [US-43.AC1][US-43.AC2] bản sao thuộc người nhân bản, chỉ mang thẻ của họ và độc lập với bản gốc | edutrack-backend/tests/integration/notes-lifecycle.integration.test.ts:89 | — | Integration | Pass | US-43.AC1 US-43.AC2 |
| N-INT-12 | [US-39.AC1][US-39.AC2][US-39.AC4][US-39.AC5] liên kết hai chiều, kế thừa quyền cao nhất và gỡ không xóa gốc | edutrack-backend/tests/integration/notes-lifecycle.integration.test.ts:106 | — | Integration | Pass | US-39.AC1 US-39.AC2 US-39.AC4 US-39.AC5 |
| N-INT-13 | [NFR-03][US-08.AC1] đăng nhập thứ 11 chỉ giữ 10 phiên mới nhất | edutrack-backend/tests/integration/sessions-maintenance.integration.test.ts:23 | — | Integration | Pass | US-08.AC1 NFR-03 |
| N-INT-14 | [NFR-04][NFR-01] OTP: cách nhau 10 giây, tối đa 15 lần/60 phút, vô hiệu sau 5 lần sai | edutrack-backend/tests/integration/sessions-maintenance.integration.test.ts:33 | — | Integration | Pass | NFR-01 NFR-04 |
| N-INT-15 | [NFR-04] OTP hết hạn bị từ chối dù mã đúng | edutrack-backend/tests/integration/sessions-maintenance.integration.test.ts:49 | — | Integration | Pass | US-04.AC3 NFR-04 |
| N-INT-16 | [US-79.AC1][US-79.AC2][US-79.AC3] dọn dẹp chỉ xóa bản ghi quá hạn đủ điều kiện | edutrack-backend/tests/integration/sessions-maintenance.integration.test.ts:56 | — | Integration | Pass | US-79.AC1 US-79.AC2 US-79.AC3 |
| N-INT-17 | [US-71.AC1] tổng quan chỉ lấy dữ liệu của người dùng, sắp theo thời gian (giới hạn 6/4 mục nằm ở giao diện) | edutrack-backend/tests/integration/sessions-maintenance.integration.test.ts:78 | — | Integration | Pass | US-71.AC1 |
| N-NFR-01 | [NFR-07] p95 của tra cứu lịch, ghi chú và tổng quan ≤ 500 ms, không có lỗi | edutrack-backend/tests/nonfunctional/load.nonfunctional.test.ts:33 | — | Non-functional | Fail | NFR-07 |
| N-NFR-02 | [NFR-06] sáu mốc nhắc rải trong 30 giây đều gửi trễ ≤ 30 giây và đúng một lần | edutrack-backend/tests/nonfunctional/reminder-latency.nonfunctional.test.ts:18 | — | Non-functional | Pass | NFR-06 |
| N-NFR-03 | [NFR-09] không tràn ngang ở 7 bề rộng × 8 trang (VI, light) | edutrack-backend/tests/nonfunctional/responsive.nonfunctional.test.ts:54 | — | Non-functional | Pass | NFR-09 |
| N-NFR-04 | [NFR-09] không tràn ngang ở 7 bề rộng × 8 trang (VI, dark) | edutrack-backend/tests/nonfunctional/responsive.nonfunctional.test.ts:54 | — | Non-functional | Pass | NFR-09 |
| N-NFR-05 | [NFR-09] không tràn ngang ở 7 bề rộng × 8 trang (EN, light) | edutrack-backend/tests/nonfunctional/responsive.nonfunctional.test.ts:54 | — | Non-functional | Pass | NFR-09 |
| N-NFR-06 | [NFR-09] không tràn ngang ở 7 bề rộng × 8 trang (EN, dark) | edutrack-backend/tests/nonfunctional/responsive.nonfunctional.test.ts:54 | — | Non-functional | Pass | NFR-09 |
| N-NFR-07 | [NFR-02] 100% route nghiệp vụ trả 401 khi không có phiên | edutrack-backend/tests/nonfunctional/security.nonfunctional.test.ts:50 | — | Non-functional | Pass | NFR-02 |
| N-NFR-08 | [NFR-02] 100% yêu cầu thay đổi dữ liệu trả 403 khi thiếu hoặc sai mã CSRF | edutrack-backend/tests/nonfunctional/security.nonfunctional.test.ts:64 | — | Non-functional | Pass | NFR-02 |
| N-NFR-09 | [NFR-01] phản hồi API không chứa băm mật khẩu, băm OTP hay băm phiên | edutrack-backend/tests/nonfunctional/security.nonfunctional.test.ts:79 | — | Non-functional | Pass | NFR-01 |
| N-NFR-10 | [NFR-05] máy chủ chặn ảnh > 10 MB, nội dung giả dạng ảnh, tệp chat > 50 MB và định dạng lạ | edutrack-backend/tests/nonfunctional/security.nonfunctional.test.ts:87 | — | Non-functional | Pass | US-05.AC3 US-36.AC5 US-53.AC2 NFR-05 |
| N-NFR-11 | [NFR-05][US-05.AC3] ảnh đại diện ngoài JPEG/PNG/WebP bị từ chối vì định dạng | edutrack-backend/tests/nonfunctional/security.nonfunctional.test.ts:109 | — | Non-functional | Pass | US-05.AC3 NFR-05 |
| N-NFR-12 | [NFR-04] đăng nhập giới hạn 10 yêu cầu/15 phút/IP, yêu cầu thứ 11 nhận 429 | edutrack-backend/tests/nonfunctional/security.nonfunctional.test.ts:128 | — | Non-functional | Pass | NFR-04 |
| FE-146 | accepts an unchanged auto-generated username up to 35 chars but still validates edited ones (DEV-01) | edutrack-frontend/src/modules/account/models/accountValidation.test.ts:121 | — | Unit | Pass | — |
| FE-147 | rejects phone numbers that contain the pipe character (DEV-03) | edutrack-frontend/src/modules/account/models/accountValidation.test.ts:129 | — | Unit | Pass | — |
| FE-148 | keeps an unchanged 31–35 char auto-generated username but rejects it when typed as a new name or with spaces (DEV-01, DEV-02) | edutrack-frontend/src/modules/onboarding/models/profileSetupHelpers.test.ts:131 | — | Unit | Pass | — |
| PW-01 | [US-07.AC4] bỏ qua từng bước 1–3 giữ giá trị mặc định rồi hoàn tất | edutrack-backend/e2e/specs/account.spec.ts:9 | — | E2E/UI | Pass | US-07.AC4 |
| PW-02 | [US-07.AC5] bỏ qua toàn bộ trên thanh tiêu đề: đánh dấu hoàn tất và vào tổng quan | edutrack-backend/e2e/specs/account.spec.ts:27 | — | E2E/UI | Pass | US-07.AC5 |
| PW-03 | [US-07.AC6] đăng xuất giữa chừng: về trang đăng nhập, hồ sơ vẫn chưa hoàn tất | edutrack-backend/e2e/specs/account.spec.ts:39 | — | E2E/UI | Pass | US-07.AC6 |
| PW-04 | [US-08.AC3][US-08.AC1] chỉ một phiên thì ẩn nút đăng xuất thiết bị khác; có thêm phiên thì hiện | edutrack-backend/e2e/specs/account.spec.ts:52 | — | E2E/UI | Pass | US-08.AC1 US-08.AC3 |
| PW-05 | [US-05.AC2][US-05.AC3] ảnh PNG được lưu và hiển thị; GIF bị từ chối, ảnh cũ giữ nguyên | edutrack-backend/e2e/specs/account.spec.ts:67 | — | E2E/UI | Pass | US-05.AC2 US-05.AC3 |
| PW-06 | [US-12.AC1][US-12.AC4] xóa tài khoản: cụm từ sai không cho xác nhận, đúng thì xóa và về đăng nhập | edutrack-backend/e2e/specs/account.spec.ts:83 | — | E2E/UI | Pass | US-12.AC1 US-12.AC4 |
| PW-07 | [US-12.AC4] máy chủ từ chối xóa khi gửi thẳng API với cụm từ sai | edutrack-backend/e2e/specs/account.spec.ts:98 | — | E2E/UI | Pass | US-12.AC4 |
| PW-08 | [US-19.AC1] kéo thả sự kiện ở chế độ Tháng giữ thời lượng, hoàn tác đưa về ngày cũ | edutrack-backend/e2e/specs/calendar.spec.ts:17 | — | E2E/UI | Pass | US-19.AC1 |
| PW-09 | [US-19.AC1] kéo nhiệm vụ dời hạn chót tương ứng | edutrack-backend/e2e/specs/calendar.spec.ts:32 | — | E2E/UI | Pass | US-19.AC1 |
| PW-10 | [US-19.AC3] kéo một lần của chuỗi lặp mở hộp thoại chọn phạm vi, chưa đổi dữ liệu | edutrack-backend/e2e/specs/calendar.spec.ts:45 | — | E2E/UI | Pass | US-19.AC3 |
| PW-11 | [US-19.AC4] sự kiện Google chỉ đọc không kéo thả được | edutrack-backend/e2e/specs/calendar.spec.ts:56 | — | E2E/UI | Pass | US-19.AC4 |
| PW-12 | [US-18.AC3] lọc Nhiệm vụ chỉ còn nhiệm vụ, ẩn sự kiện và ngày lễ | edutrack-backend/e2e/specs/calendar.spec.ts:63 | — | E2E/UI | Pass | US-18.AC3 |
| PW-13 | [US-18.AC4][US-18.AC5] chỉ hiện một lịch sở hữu, rồi hiện lại tất cả | edutrack-backend/e2e/specs/calendar.spec.ts:77 | — | E2E/UI | Pass | US-18.AC4 US-18.AC5 |
| PW-14 | [US-24.AC2] đổi ngày bắt đầu tuần rồi Hủy: cấu hình cũ giữ nguyên | edutrack-backend/e2e/specs/calendar.spec.ts:96 | — | E2E/UI | Pass | US-24.AC2 |
| PW-15 | [US-34.AC2] thành viên hủy hộp thoại rời lịch: vẫn giữ quyền truy cập | edutrack-backend/e2e/specs/calendar.spec.ts:110 | — | E2E/UI | Pass | US-34.AC2 |
| PW-16 | [US-23.AC2] khách hủy hộp thoại rời sự kiện: trạng thái tham gia giữ nguyên | edutrack-backend/e2e/specs/calendar.spec.ts:129 | — | E2E/UI | Pass | US-23.AC2 |
| PW-17 | [US-49.AC4] thành viên đang soạn tin: người kia thấy trạng thái đang nhập theo thời gian thực | edutrack-backend/e2e/specs/chat.spec.ts:33 | — | E2E/UI | Pass | US-49.AC4 |
| PW-18 | [US-65.AC2] thăm dò chọn nhiều: tích/bỏ tích cập nhật phiếu ngay cho người khác | edutrack-backend/e2e/specs/chat.spec.ts:50 | — | E2E/UI | Pass | US-65.AC2 |
| PW-19 | [US-50.AC2] chọn tin trong danh sách ghim cuộn đến đúng tin đó | edutrack-backend/e2e/specs/chat.spec.ts:71 | — | E2E/UI | Pass | US-50.AC2 |
| PW-20 | [US-63.AC2] chưa có tin ghim hoặc liên kết: mục tương ứng hiển thị trạng thái trống | edutrack-backend/e2e/specs/chat.spec.ts:91 | — | E2E/UI | Pass | US-63.AC2 |
| PW-21 | [US-55.AC2] hủy hộp thoại rời nhóm: vẫn là thành viên | edutrack-backend/e2e/specs/chat.spec.ts:102 | — | E2E/UI | Pass | US-55.AC2 |
| PW-22 | [US-70.AC2][US-70.AC3] tạo sự kiện từ tin nhắn: tiêu đề điền sẵn 120 ký tự, hủy thì không tạo gì | edutrack-backend/e2e/specs/chat.spec.ts:118 | — | E2E/UI | Pass | US-70.AC2 US-70.AC3 |
| PW-23 | [US-40.AC3] chưa có ghi chú và lọc không có kết quả hiển thị đúng hai trạng thái trống | edutrack-backend/e2e/specs/notes.spec.ts:6 | — | E2E/UI | Pass | US-40.AC3 |
| PW-24 | [US-37.AC2] hủy hộp thoại xóa: ghi chú vẫn được giữ nguyên | edutrack-backend/e2e/specs/notes.spec.ts:19 | — | E2E/UI | Pass | US-37.AC2 |
| PW-25 | [US-36.AC6] rời trang khi còn thay đổi chưa lưu: hiện hộp thoại, chọn Ở lại thì giữ trang | edutrack-backend/e2e/specs/notes.spec.ts:34 | — | E2E/UI | Pass | US-36.AC6 |
| PW-26 | [US-73.AC4][US-22.AC1] chấp nhận lời mời ngay trong menu thông báo cập nhật trạng thái trên lịch | edutrack-backend/e2e/specs/notifications-dashboard.spec.ts:10 | — | E2E/UI | Pass | US-22.AC1 US-73.AC4 |
| PW-27 | [US-74.AC3] tạo tệp Excel gặp lỗi thì báo lỗi rõ ràng | edutrack-backend/e2e/specs/notifications-dashboard.spec.ts:25 | — | E2E/UI | Pass | US-74.AC3 |
| PW-28 | [US-76.AC5][US-79.AC4] người dùng thường mở trang quản trị bị chặn | edutrack-backend/e2e/specs/notifications-dashboard.spec.ts:38 | — | E2E/UI | Pass | US-76.AC5 US-79.AC4 |
| PW-29 | [US-75.AC1][US-78.AC1][US-78.AC2] quản trị viên xem danh sách người dùng và tình trạng dịch vụ | edutrack-backend/e2e/specs/notifications-dashboard.spec.ts:43 | — | E2E/UI | Pass | US-75.AC1 US-78.AC1 US-78.AC2 |
| K6-01 | [NFR-07] k6: 200 người dùng, 1 tiến trình API | edutrack-backend/perf/k6/nfr07.js:1 | — | Non-functional | Fail | NFR-07 |
| K6-02 | [NFR-07] k6: 200 người dùng, 3 tiến trình API | edutrack-backend/perf/k6/nfr07.js:1 | — | Non-functional | Pass | NFR-07 |

## 6. 242 test nền Backend

| Mã | Tên test | Tệp:dòng | Nhãn cũ | Tầng | Kết quả | Yêu cầu |
|---|---|---|---|---|---|---|
| BE-198 | getProfile returns security summary flags and updateProfile updates fields, unsets blanks, and enforces cooldown | edutrack-backend/tests/account/account.service.test.ts:47 | Unit | Unit | Pass | US-05.AC1 US-05.AC4 |
| BE-199 | checkUsernameAvailability validates format and checks conflicts across users | edutrack-backend/tests/account/account.service.test.ts:89 | Unit | Unit | Pass | US-05.AC5 |
| BE-200 | changePassword verifies current password, rejects reuse, allows initial set for Google-only, and logs out other devices | edutrack-backend/tests/account/account.service.test.ts:103 | Unit | Unit | Pass | US-06.AC1 US-06.AC2 US-06.AC3 US-06.AC4 US-06.AC5 NFR-01 |
| BE-201 | session management sorts current session first and prevents revoking the active session | edutrack-backend/tests/account/account.service.test.ts:136 | Unit | Unit | Pass | US-08.AC1 US-08.AC4 |
| BE-202 | 2FA send/enable/disable and Google unlink & account deletion enforce security preconditions | edutrack-backend/tests/account/account.service.test.ts:173 | Unit | Unit | Pass | US-09.AC1 US-09.AC2 US-09.AC4 US-11.AC2 US-12.AC1 US-12.AC3 |
| BE-221 | validateUsernameFormat accepts boundary lengths and rejects whitespace, accents, and invalid symbols | edutrack-backend/tests/account/account.validation.test.ts:12 | Unit | Unit | Pass | US-05.AC6 US-07.AC3 |
| BE-222 | validateUpdateProfile sanitizes valid inputs and rejects non-object or invalid fields simultaneously | edutrack-backend/tests/account/account.validation.test.ts:24 | Unit | Unit | Pass | US-05.AC1 US-05.AC6 US-05.AC7 |
| BE-223 | validateProfileSetup validates optional onboarding fields and rejects oversized values | edutrack-backend/tests/account/account.validation.test.ts:77 | Unit | Unit | Pass | US-07.AC2 US-07.AC3 |
| BE-224 | validateChangePassword enforces password policy for password accounts and Google-only accounts | edutrack-backend/tests/account/account.validation.test.ts:109 | Unit | Unit | Pass | US-06.AC1 US-06.AC3 US-06.AC5 |
| BE-001 | uses a stable Cloudinary path for each user avatar | edutrack-backend/tests/account/avatar-storage.service.test.ts:7 | Unit | Unit | Pass | — |
| BE-002 | accepts only HTTPS Google-hosted avatar URLs | edutrack-backend/tests/account/avatar-storage.service.test.ts:12 | Unit | Unit | Pass | — |
| BE-003 | imports Google avatars only when no custom avatar has replaced them | edutrack-backend/tests/account/avatar-storage.service.test.ts:19 | Unit | Unit | Pass | — |
| BE-004 | setupProfile returns only minimal onboarding fields and omits sensitive security metadata | edutrack-backend/tests/account/onboarding-profile-setup.service.test.ts:29 | Unit | Unit | Pass | US-07.AC2 |
| BE-005 | setupProfile enforces 14-day username cooldown once onboarding is already completed | edutrack-backend/tests/account/onboarding-profile-setup.service.test.ts:76 | Unit | Unit | Pass | US-05.AC4 |
| BE-006 | setupProfile maps duplicate key race condition on username to 409 conflict | edutrack-backend/tests/account/onboarding-profile-setup.service.test.ts:93 | Unit | Unit | Pass | US-05.AC5 US-07.AC3 |
| BE-206 | adminService enforces actor permissions, protects self/admins/last-admin, and updates lock & role cleanly | edutrack-backend/tests/admin/admin.service.test.ts:60 | Unit | Unit | Pass | US-75.AC2 US-75.AC3 US-75.AC5 |
| BE-207 | adminReportsService resolves reports, rolls back on downstream errors, and counts bulk outcomes | edutrack-backend/tests/admin/admin.service.test.ts:127 | Unit | Unit | Pass | US-76.AC1 US-76.AC2 US-76.AC3 US-76.AC4 |
| BE-208 | adminStatsService.exportCsv escapes formula-injection cells and adminMaintenanceService.runCleanup aggregates counts | edutrack-backend/tests/admin/admin.service.test.ts:188 | Unit | Unit | Pass | US-77.AC3 US-79.AC3 |
| BE-225 | admin user validations sanitize queries, clamp limit 50, and enforce lock/role rules | edutrack-backend/tests/admin/admin.validation.test.ts:25 | Unit | Unit | Pass | US-75.AC1 US-75.AC2 US-75.AC3 |
| BE-226 | admin reports validations enforce resolve rules and bulk 50-item cap | edutrack-backend/tests/admin/admin.validation.test.ts:58 | Unit | Unit | Pass | US-76.AC1 US-76.AC2 US-76.AC3 |
| BE-227 | admin stats & maintenance validations enforce 365-day ceiling and integer day bounds | edutrack-backend/tests/admin/admin.validation.test.ts:90 | Unit | Unit | Pass | US-77.AC1 US-77.AC2 US-79.AC1 US-79.AC2 |
| BE-192 | register creates pending user, hashes password, and sends verification OTP; rejects duplicates and bad inputs | edutrack-backend/tests/auth/auth.service.test.ts:78 | Unit | Unit | Pass | US-01.AC1 US-01.AC3 NFR-01 |
| BE-193 | verifyRegistration activates pending user on valid OTP and rejects invalid, expired, or locked OTPs | edutrack-backend/tests/auth/auth.service.test.ts:133 | Unit | Unit | Pass | US-01.AC2 US-04.AC3 NFR-04 |
| BE-194 | login handles lockouts, 5-attempt threshold, pending verification, 2FA challenge, and valid login | edutrack-backend/tests/auth/auth.service.test.ts:167 | Unit | Unit | Pass | US-02.AC1 US-02.AC2 US-02.AC3 US-02.AC7 US-02.AC8 US-02.AC9 US-02.AC10 NFR-04 |
| BE-195 | verifyTwoFactor, forgotPassword, resendOtp, and resetPassword enforce security rules | edutrack-backend/tests/auth/auth.service.test.ts:228 | Unit | Unit | Pass | US-02.AC3 US-04.AC1 US-04.AC2 NFR-01 NFR-04 |
| BE-196 | refresh rotates session tokens and rejects revoked or expired tokens; logout revokes session | edutrack-backend/tests/auth/auth.service.test.ts:281 | Unit | Unit | Pass | US-03.AC1 US-03.AC2 NFR-03 |
| BE-197 | loginWithGoogle creates new user, enforces GOOGLE_LINK_REQUIRED on unlinked email, and links Google accounts safely | edutrack-backend/tests/auth/auth.service.test.ts:316 | Unit | Unit | Pass | US-02.AC5 US-02.AC6 US-10.AC1 US-10.AC2 |
| BE-228 | event invitation, category share, and reminder email templates format VN details and swallow transport errors | edutrack-backend/tests/auth/email-templates.service.test.ts:24 | Unit | Unit | Pass | US-22.AC2 US-28.AC1 |
| BE-007 | requires the Resend API key and sender email | edutrack-backend/tests/auth/email.service.test.ts:24 | Unit | Unit | Pass | US-01.AC1 |
| BE-008 | sends OTP through the Resend HTTPS API | edutrack-backend/tests/auth/email.service.test.ts:33 | Unit | Unit | Pass | US-01.AC1 |
| BE-009 | returns a stable application error when Resend rejects the request | edutrack-backend/tests/auth/email.service.test.ts:58 | Unit | Unit | Pass | US-04.AC1 |
| BE-015 | builds deduplicated ordered model queue | edutrack-backend/tests/calendar/ai-calendar-parser.service.test.ts:17 | Unit | Unit | Pass | US-32.AC1 |
| BE-016 | retries once on transient 503 and succeeds on the primary model | edutrack-backend/tests/calendar/ai-calendar-parser.service.test.ts:31 | Unit | Unit | Pass | US-32.AC1 |
| BE-017 | falls back to secondary model when primary model keeps returning 503 | edutrack-backend/tests/calendar/ai-calendar-parser.service.test.ts:46 | Unit | Unit | Pass | US-32.AC1 |
| BE-018 | throws 503 AI_UNAVAILABLE when all candidate models return 503 | edutrack-backend/tests/calendar/ai-calendar-parser.service.test.ts:63 | Unit | Unit | Pass | US-32.AC1 |
| BE-019 | fails immediately without fallback on 400 bad request | edutrack-backend/tests/calendar/ai-calendar-parser.service.test.ts:77 | Unit | Unit | Pass | US-32.AC1 |
| BE-209 | calendarService validates inputs, enforces category permissions on create/delete, and handles task defaults | edutrack-backend/tests/calendar/calendar-core.service.test.ts:34 | Unit | Unit | Pass | US-15.AC1 US-15.AC5 US-17.AC3 US-26.AC1 US-28.AC4 |
| BE-210 | calendarCategoryService enforces uniqueness, locks task category metadata, and blocks owner leaving | edutrack-backend/tests/calendar/calendar-core.service.test.ts:137 | Unit | Unit | Pass | US-27.AC1 US-27.AC4 US-27.AC5 US-28.AC2 US-34.AC3 |
| BE-211 | calendarShareService validates ownership, blocks tasks, and returns shared preview viewerStatus | edutrack-backend/tests/calendar/calendar-core.service.test.ts:204 | Unit | Unit | Pass | US-20.AC1 US-20.AC2 US-20.AC4 US-20.AC5 |
| BE-212 | calendarIcsService guards task categories and viewer permissions and parses VEVENT entries | edutrack-backend/tests/calendar/calendar-core.service.test.ts:274 | Unit | Unit | Pass | US-28.AC4 US-30.AC1 US-30.AC2 US-30.AC3 US-31.AC2 |
| BE-229 | calendarService.updateEvent enforces permissions and handles recurring modes (this, following, all_this_weekday) | edutrack-backend/tests/calendar/calendar-event-lifecycle.service.test.ts:51 | Unit | Unit | Pass | US-16.AC1 US-16.AC3 US-16.AC4 US-16.AC5 |
| BE-230 | calendarService.deleteEvent and toggleTaskComplete handle recurring modes and cleanup note links | edutrack-backend/tests/calendar/calendar-event-lifecycle.service.test.ts:153 | Unit | Unit | Pass | US-17.AC1 US-17.AC2 US-26.AC3 |
| BE-231 | aiCalendarParserService.parseNaturalLanguageEvent validates prompt, matches editable category, and handles invalid JSON | edutrack-backend/tests/calendar/calendar-workflows.service.test.ts:32 | Unit | Unit | Pass | US-32.AC1 US-32.AC2 |
| BE-232 | calendarShareService handles guest resolution, invitation response/leave, join requests, and public subscriptions | edutrack-backend/tests/calendar/calendar-workflows.service.test.ts:117 | Unit | Unit | Pass | US-20.AC2 US-20.AC3 US-22.AC1 US-22.AC4 US-23.AC1 US-29.AC1 US-29.AC4 US-33.AC1 |
| BE-233 | calendarCategoryService updates, deletes, toggles visibility, and calendar.helpers formats and notifies accurately | edutrack-backend/tests/calendar/calendar-workflows.service.test.ts:212 | Unit | Unit | Pass | US-27.AC2 US-27.AC5 US-28.AC1 US-28.AC5 US-28.AC6 |
| BE-234 | validateCreateEvent collects all simultaneous field errors and accepts valid payloads | edutrack-backend/tests/calendar/calendar.validation.test.ts:12 | Unit | Unit | Pass | US-15.AC1 US-15.AC5 US-22.AC1 US-26.AC1 US-26.AC4 |
| BE-235 | validateUpdateEvent handles recurrence modes, exceptionDates, and partial updates | edutrack-backend/tests/calendar/calendar.validation.test.ts:68 | Unit | Unit | Pass | US-16.AC1 |
| BE-236 | validateCreateCategory and validateUpdateCategory enforce name, hex color, and settings bounds | edutrack-backend/tests/calendar/calendar.validation.test.ts:102 | Unit | Unit | Pass | US-27.AC1 US-27.AC2 |
| BE-237 | googleCalendarOAuth state encode/decode and authorization session enforce PKCE and signatures | edutrack-backend/tests/calendar/google-calendar-oauth-and-sync.service.test.ts:30 | Unit | Unit | Pass | US-24.AC3 |
| BE-238 | googleCalendarOAuthService.completeOAuthCallback handles guards, add flow, and reconnect flow | edutrack-backend/tests/calendar/google-calendar-oauth-and-sync.service.test.ts:88 | Unit | Unit | Pass | US-21.AC1 US-24.AC3 |
| BE-239 | GoogleOutboundSyncProcessor enqueues pushes/deletes, handles 404 recreate and 403 demotion, and pushes conflict resolution | edutrack-backend/tests/calendar/google-calendar-oauth-and-sync.service.test.ts:261 | Unit | Unit | Pass | US-17.AC3 US-21.AC1 US-21.AC3 US-21.AC5 |
| BE-020 | signs and validates Google Calendar OAuth state and rejects tampered payloads | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:45 | Unit | Unit | Pass | US-21.AC1 |
| BE-021 | encryptToken and decryptToken round-trip Google OAuth tokens without exposing plaintext | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:69 | Unit | Unit | Pass | NFR-01 |
| BE-022 | maps all-day EduTrack events with inclusive end dates to Google exclusive end dates and back | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:79 | Unit | Unit | Pass | US-21.AC1 |
| BE-023 | maps timed events, recurrence rules, and EXDATE exceptions bidirectionally | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:117 | Unit | Unit | Pass | US-21.AC1 |
| BE-024 | performs 3-way field merge: auto-merges disjoint changes and flags only conflicting fields | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:149 | Unit | Unit | Pass | US-21.AC1 US-21.AC5 |
| BE-025 | detects concurrent conflicting edits with 2-way fallback comparator | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:185 | Unit | Unit | Pass | US-21.AC5 |
| BE-026 | enforces read-only rules based on Google accessRole, locked flag, and organizer permissions | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:210 | Unit | Unit | Pass | US-16.AC5 |
| BE-027 | computes bounded exponential backoff retry delays (1m base, 30m cap, Retry-After respected) | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:257 | Unit | Unit | Pass | US-21.AC3 |
| BE-028 | enforces separate Google Cloud project IDs between Login OAuth and Calendar Sync OAuth | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:268 | Unit | Unit | Pass | US-21.AC1 |
| BE-029 | maps EduTrack colors to exact or closest Google Calendar colorId and clears colorId when resetting to calendar color | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:292 | Unit | Unit | Pass | US-21.AC1 |
| BE-030 | resolves Google Calendar modern calendarList colors and eventLabelId custom labels | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:339 | Unit | Unit | Pass | US-21.AC1 |
| BE-031 | triggerIntegrationSync executes incremental_sync immediately before resolving while leaving full_sync queued | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:389 | Integration (in-memory) | Unit | Pass | US-21.AC1 |
| BE-032 | validates HTTPS webhook URLs, verifies SHA-256 webhook tokens, and computes hybrid fallback intervals | edutrack-backend/tests/calendar/google-calendar-sync.service.test.ts:619 | Integration (in-memory) | Unit | Pass | US-21.AC1 |
| BE-033 | converts verified Vietnamese lunar fixtures across 1900-2199 | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:59 | Unit | Unit | Pass | US-25.AC1 |
| BE-034 | keeps output valid for deterministic random dates across the verified modern range | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:71 | Unit | Unit | Pass | US-25.AC1 |
| BE-035 | returns identical Vietnamese results when the server timezone changes | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:92 | Unit | Unit | Pass | US-25.AC1 |
| BE-036 | parses date-only values without accepting normalized or malformed dates | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:107 | Unit | Unit | Pass | US-25.AC1 |
| BE-037 | accepts exactly 400 days and rejects larger or reversed ranges | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:119 | Unit | Unit | Pass | US-25.AC1 |
| BE-038 | handles four-digit date-only ordinals without the JavaScript year 0-99 offset | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:133 | Unit | Unit | Pass | — |
| BE-039 | accepts the first and last supported years inclusively | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:139 | Unit | Unit | Pass | US-25.AC1 |
| BE-040 | rejects ranges outside the supported years with an informational code | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:150 | Unit | Unit | Pass | US-25.AC1 |
| BE-041 | builds a complete inclusive range without skipping month boundaries | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:169 | Unit | Unit | Pass | US-25.AC1 |
| BE-042 | records Southern Vietnam alternate lunar date during 1968 Tet divergence | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:182 | Unit | Unit | Pass | US-25.AC1 |
| BE-043 | validates the preferences allowlist and rejects mass-assignment shapes | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:197 | Unit | Unit | Pass | US-24.AC1 |
| BE-044 | collects both from and to validation errors simultaneously | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:234 | Unit | Unit | Pass | — |
| BE-045 | exposes historical UTC+8 offset for pre-1967 dates and UTC+7 for modern dates | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:245 | Unit | Unit | Pass | — |
| BE-046 | reads, persists, and handles missing user or DB errors in calendar preferences | edutrack-backend/tests/calendar/lunar-calendar.service.test.ts:252 | Unit | Unit | Pass | US-24.AC1 |
| BE-047 | accepts the committed official holiday files | edutrack-backend/tests/calendar/official-holiday-dataset.validation.test.ts:33 | Integration (FS) | Integration | Pass | US-25.AC1 |
| BE-048 | accepts distinct, correctly named years | edutrack-backend/tests/calendar/official-holiday-dataset.validation.test.ts:45 | Unit | Unit | Pass | — |
| BE-049 | rejects a file whose name does not match its year | edutrack-backend/tests/calendar/official-holiday-dataset.validation.test.ts:50 | Unit | Unit | Pass | — |
| BE-050 | rejects the same year declared in two files | edutrack-backend/tests/calendar/official-holiday-dataset.validation.test.ts:55 | Unit | Unit | Pass | — |
| BE-051 | reports the file name and field for record-level errors | edutrack-backend/tests/calendar/official-holiday-dataset.validation.test.ts:61 | Unit | Unit | Pass | — |
| BE-052 | reports malformed JSON with its file name | edutrack-backend/tests/calendar/official-holiday-dataset.validation.test.ts:69 | Unit | Unit | Pass | — |
| BE-053 | collects issues from every invalid file instead of stopping at the first | edutrack-backend/tests/calendar/official-holiday-dataset.validation.test.ts:74 | Unit | Unit | Pass | — |
| BE-054 | rejects an empty dataset | edutrack-backend/tests/calendar/official-holiday-dataset.validation.test.ts:84 | Unit | Unit | Pass | — |
| BE-055 | parses the upstream object-map format into day-off entries sorted by date | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:26 | Unit | Unit | Pass | — |
| BE-056 | keeps commas that belong to the Vietnamese name | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:47 | Unit | Unit | Pass | — |
| BE-057 | returns no entries for an empty holidays map | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:52 | Unit | Unit | Pass | — |
| BE-058 | rejects payloads with an unexpected shape instead of returning nothing | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:56 | Unit | Unit | Pass | — |
| BE-059 | rejects values or dates that do not follow the upstream format | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:69 | Unit | Unit | Pass | — |
| BE-060 | builds a draft year that passes the official holiday validator | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:75 | Unit | Unit | Pass | — |
| BE-061 | draft validation rejects upstream dates that belong to another year | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:84 | Unit | Unit | Pass | — |
| BE-062 | pins the upstream package version in the URL | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:89 | Unit | Unit | Pass | — |
| BE-063 | treats HTTP 404 as "no upstream data yet" | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:99 | Unit | Unit | Pass | — |
| BE-064 | returns the parsed body on HTTP 200 | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:103 | Unit | Unit | Pass | — |
| BE-065 | fails on other HTTP errors instead of skipping the year | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:110 | Unit | Unit | Pass | — |
| BE-066 | retries transient HTTP 503 and network errors up to maxAttempts and succeeds when recovered | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:117 | Unit | Unit | Pass | — |
| BE-067 | does not retry non-retryable HTTP 4xx errors | edutrack-backend/tests/calendar/official-holiday-upstream.service.test.ts:131 | Unit | Unit | Pass | — |
| BE-068 | returns 2026 confirmed solar, lunar, swap, compensatory, and Culture Day holidays without duplicating Group A | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:153 | Integration | Integration | Pass | US-25.AC1 |
| BE-069 | preserves Group A observances even when overlapping a Group B day off | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:181 | Integration | Unit | Pass | US-25.AC1 |
| BE-070 | does not guess compensatory, swap, or extended Tet holidays for unconfirmed years while keeping core Tet 1-3 | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:199 | Integration | Unit | Pass | US-25.AC1 |
| BE-071 | handles 1000 concurrent requests with in-flight deduplication and 1000 staggered requests via L1 cache | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:217 | Non-functional | Unit | Pass | — |
| BE-072 | persists official data across simulated backend restart and survives external fetch outage | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:237 | Integration | Unit | Pass | US-25.AC1 |
| BE-073 | degrades gracefully to Group A rule-based holidays when MongoDB is unavailable | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:260 | Integration | Unit | Pass | US-25.AC1 |
| BE-074 | supports version updates, cache invalidation, rollback, and multi-instance optimistic locking | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:276 | Integration | Unit | Pass | US-25.AC1 |
| BE-075 | produces identical holiday dates regardless of server TZ environment variable | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:343 | Integration | Unit | Pass | US-25.AC1 |
| BE-076 | validates official holiday year input strictly and blocks unverified confirmed records | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:364 | Unit | Unit | Pass | US-25.AC1 |
| BE-077 | rejects invalid or oversized date ranges for holidays | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:387 | Unit | Unit | Pass | US-25.AC1 |
| BE-078 | validates all official JSON seed files against Mongoose OfficialHolidayYearModel schema | edutrack-backend/tests/calendar/vietnamese-holidays.service.test.ts:401 | Integration | Integration | Pass | US-25.AC1 |
| BE-088 | accepts valid PNG, PDF, and DOCX files when extension, MIME type, size, and signature match | edutrack-backend/tests/chat/chat-attachment-storage.service.test.ts:25 | Unit | Unit | Pass | US-53.AC1 NFR-05 |
| BE-089 | rejects files whose MIME type mismatches the extension even when binary signature matches | edutrack-backend/tests/chat/chat-attachment-storage.service.test.ts:58 | Unit | Unit | Pass | US-53.AC2 NFR-05 |
| BE-090 | rejects files whose binary signature mismatches the extension and MIME type | edutrack-backend/tests/chat/chat-attachment-storage.service.test.ts:71 | Unit | Unit | Pass | US-53.AC2 NFR-05 |
| BE-091 | rejects empty files and files exceeding 50MB | edutrack-backend/tests/chat/chat-attachment-storage.service.test.ts:85 | Unit | Unit | Pass | US-53.AC2 NFR-05 |
| BE-240 | toChatMessageAttachment and uploadAndPersistAttachment handle persistence and rollback on failure | edutrack-backend/tests/chat/chat-attachments.service.test.ts:16 | Unit | Unit | Pass | US-53.AC1 |
| BE-241 | fetchAuthorizedAttachment enforces group/direct/block permissions and proxies upstream streams | edutrack-backend/tests/chat/chat-attachments.service.test.ts:89 | Unit | Unit | Pass | US-53.AC3 |
| BE-092 | requires at least two selected users and validates all group fields | edutrack-backend/tests/chat/chat-groups.service.test.ts:75 | Unit | Unit | Pass | US-47.AC1 US-47.AC3 US-56.AC1 |
| BE-093 | includes the latest sender and message in each group summary | edutrack-backend/tests/chat/chat-groups.service.test.ts:101 | Unit | Unit | Pass | — |
| BE-094 | adds friends immediately, keeps strangers invited and creates one seven-day link | edutrack-backend/tests/chat/chat-groups.service.test.ts:133 | Unit | Unit | Pass | US-47.AC1 US-69.AC1 |
| BE-095 | rejects group creation when either account has blocked the other | edutrack-backend/tests/chat/chat-groups.service.test.ts:162 | Unit | Unit | Pass | US-47.AC4 US-58.AC1 |
| BE-096 | distinguishes an expired invite link from an invalid link | edutrack-backend/tests/chat/chat-groups.service.test.ts:176 | Unit | Unit | Pass | US-69.AC4 |
| BE-097 | joins through the single invite link and accepts a matching direct invitation | edutrack-backend/tests/chat/chat-groups.service.test.ts:191 | Unit | Unit | Pass | US-69.AC2 |
| BE-098 | does not add an existing member twice | edutrack-backend/tests/chat/chat-groups.service.test.ts:216 | Unit | Unit | Pass | US-69.AC2 |
| BE-099 | removes the new membership if accepting the matching invitation fails | edutrack-backend/tests/chat/chat-groups.service.test.ts:232 | Unit | Unit | Pass | US-69.AC2 |
| BE-100 | returns unread message and mention counts per group and marks group read cleanly | edutrack-backend/tests/chat/chat-groups.service.test.ts:248 | Unit | Unit | Pass | US-49.AC2 |
| BE-101 | prevents group owner from leaving without transferring ownership and updates roles cleanly | edutrack-backend/tests/chat/chat-groups.service.test.ts:275 | Unit | Unit | Pass | US-54.AC3 US-54.AC4 US-55.AC3 |
| BE-102 | lists, accepts and declines direct group invitations for non-friends | edutrack-backend/tests/chat/chat-groups.service.test.ts:312 | Unit | Unit | Pass | US-68.AC1 US-68.AC2 |
| BE-103 | regular members can see pending invitations but only managers/owners see join requests | edutrack-backend/tests/chat/chat-groups.service.test.ts:362 | Unit | Unit | Pass | US-54.AC2 |
| BE-104 | joinByInvite requires answers and creates pending join request when requireJoinApproval is enabled | edutrack-backend/tests/chat/chat-groups.service.test.ts:407 | Unit | Unit | Pass | US-69.AC3 US-69.AC4 |
| BE-105 | returns all field errors for an empty message and invalid client id | edutrack-backend/tests/chat/chat-messages.service.test.ts:55 | Unit | Unit | Pass | US-49.AC1 |
| BE-106 | counts Unicode code points when enforcing the 5000 character limit | edutrack-backend/tests/chat/chat-messages.service.test.ts:67 | Unit | Unit | Pass | US-49.AC1 |
| BE-107 | requires an official group membership before reading messages | edutrack-backend/tests/chat/chat-messages.service.test.ts:81 | Unit | Unit | Pass | US-49.AC5 |
| BE-108 | loads 30 messages, applies joinedAt visibility and creates a stable next cursor | edutrack-backend/tests/chat/chat-messages.service.test.ts:90 | Unit | Unit | Pass | US-48.AC4 |
| BE-109 | loads the selected group message without bypassing joinedAt visibility | edutrack-backend/tests/chat/chat-messages.service.test.ts:109 | Unit | Unit | Pass | US-62.AC2 |
| BE-110 | returns the stored message without creating a duplicate after a retry | edutrack-backend/tests/chat/chat-messages.service.test.ts:136 | Unit | Unit | Pass | US-49.AC1 |
| BE-111 | updates group activity using the newly created message timestamp | edutrack-backend/tests/chat/chat-messages.service.test.ts:156 | Unit | Unit | Pass | US-49.AC1 |
| BE-112 | stores replyToMessageId and hydrates quote preview while masking unavailable targets | edutrack-backend/tests/chat/chat-messages.service.test.ts:172 | Unit | Unit | Pass | US-49.AC1 |
| BE-113 | rejects replying to a hidden or admin-removed target message | edutrack-backend/tests/chat/chat-messages.service.test.ts:204 | Unit | Unit | Pass | US-49.AC1 |
| BE-114 | validates group member mentions, creates priority notifications, and survives notification errors | edutrack-backend/tests/chat/chat-messages.service.test.ts:220 | Unit | Unit | Pass | US-49.AC2 |
| BE-115 | toggles, switches, and removes one reaction per user while rejecting invalid or removed targets | edutrack-backend/tests/chat/chat-messages.service.test.ts:256 | Unit | Unit | Pass | US-49.AC3 |
| BE-116 | enforces group pin permissions, duplicate pin error, and edit/recall ownership | edutrack-backend/tests/chat/chat-messages.service.test.ts:286 | Unit | Unit | Pass | US-50.AC1 US-50.AC3 US-50.AC4 US-59.AC1 US-59.AC2 US-60.AC1 US-60.AC3 |
| BE-117 | extracts shared links for group archive | edutrack-backend/tests/chat/chat-messages.service.test.ts:389 | Unit | Unit | Pass | US-51.AC1 US-63.AC1 |
| BE-118 | creates polls, validates single/multi voting, enforces close permissions, and rejects votes after closing | edutrack-backend/tests/chat/chat-messages.service.test.ts:403 | Unit | Unit | Pass | US-64.AC1 US-64.AC3 US-65.AC1 US-65.AC3 |
| BE-119 | rejects group recall after 12 hours while allowing delete-for-me on any message | edutrack-backend/tests/chat/chat-messages.service.test.ts:489 | Unit | Unit | Pass | US-60.AC2 US-61.AC1 |
| BE-120 | defaults chat preferences to enabled when no record exists | edutrack-backend/tests/chat/chat-preferences.service.test.ts:29 | Unit | Unit | Pass | US-67.AC1 |
| BE-121 | validates boolean flags and profile visibility and persists updated privacy preferences | edutrack-backend/tests/chat/chat-preferences.service.test.ts:43 | Unit | Unit | Pass | US-67.AC1 US-67.AC2 |
| BE-213 | chatReportsService enforces membership, blocks self-reporting and recalled messages, and prevents duplicate reports | edutrack-backend/tests/chat/chat-reports.service.test.ts:27 | Unit | Unit | Pass | US-66.AC1 US-66.AC3 |
| BE-214 | chatReportsService creates pending report for direct messages when accepted participant reports | edutrack-backend/tests/chat/chat-reports.service.test.ts:98 | Unit | Unit | Pass | US-66.AC1 |
| BE-122 | searchMessages searches only accessible conversations and respects group history visibility | edutrack-backend/tests/chat/chat-search.service.test.ts:17 | Unit | Unit | Pass | US-62.AC1 |
| BE-123 | searchMessages rejects an empty query with a field error | edutrack-backend/tests/chat/chat-search.service.test.ts:67 | Unit | Unit | Pass | US-62.AC1 |
| BE-124 | returns fuzzy friend matches but only exact stranger matches | edutrack-backend/tests/chat/chat.service.test.ts:65 | Unit | Unit | Pass | US-57.AC1 |
| BE-125 | returns an existing friend for an exact email search without exposing email | edutrack-backend/tests/chat/chat.service.test.ts:88 | Unit | Unit | Pass | US-57.AC1 |
| BE-126 | hides users when either side has blocked the other | edutrack-backend/tests/chat/chat.service.test.ts:109 | Unit | Unit | Pass | US-57.AC1 US-58.AC1 |
| BE-127 | does not return a blocked account from the accepted friends list | edutrack-backend/tests/chat/chat.service.test.ts:119 | Unit | Unit | Pass | US-58.AC1 |
| BE-128 | creates an outgoing request with a canonical user pair | edutrack-backend/tests/chat/chat.service.test.ts:132 | Unit | Unit | Pass | US-57.AC2 |
| BE-129 | does not create a request when an interaction is blocked | edutrack-backend/tests/chat/chat.service.test.ts:150 | Unit | Unit | Pass | US-58.AC1 |
| BE-130 | maps incoming and outgoing requests without exposing email | edutrack-backend/tests/chat/chat.service.test.ts:163 | Unit | Unit | Pass | US-57.AC2 |
| BE-131 | accepts only a request resolved by the repository for its recipient | edutrack-backend/tests/chat/chat.service.test.ts:181 | Unit | Unit | Pass | US-57.AC3 |
| BE-132 | allows only the sender to revoke a pending friend request | edutrack-backend/tests/chat/chat.service.test.ts:193 | Unit | Unit | Pass | US-57.AC3 |
| BE-133 | rejects revoking a friend request not sent by the current user | edutrack-backend/tests/chat/chat.service.test.ts:208 | Unit | Unit | Pass | US-57.AC3 |
| BE-134 | blocking removes an accepted or pending relationship | edutrack-backend/tests/chat/chat.service.test.ts:217 | Unit | Unit | Pass | US-58.AC1 |
| BE-135 | rejects unblocking a relationship that does not exist | edutrack-backend/tests/chat/chat.service.test.ts:234 | Unit | Unit | Pass | US-58.AC2 |
| BE-136 | filters profile fields by privacy visibility and supports self-search | edutrack-backend/tests/chat/chat.service.test.ts:244 | Unit | Unit | Pass | US-57.AC1 US-67.AC2 |
| BE-137 | maps every accepted friendship to one direct conversation | edutrack-backend/tests/chat/direct-conversations.service.test.ts:69 | Unit | Unit | Pass | US-48.AC1 |
| BE-138 | includes the latest direct message in the conversation summary | edutrack-backend/tests/chat/direct-conversations.service.test.ts:81 | Unit | Unit | Pass | US-48.AC1 |
| BE-139 | requires the current user to be an accepted participant | edutrack-backend/tests/chat/direct-conversations.service.test.ts:94 | Unit | Unit | Pass | US-48.AC3 |
| BE-140 | loads the page anchored at a selected direct message | edutrack-backend/tests/chat/direct-conversations.service.test.ts:105 | Unit | Unit | Pass | US-48.AC4 US-62.AC2 |
| BE-141 | creates a direct message and moves the conversation to the latest position | edutrack-backend/tests/chat/direct-conversations.service.test.ts:127 | Unit | Unit | Pass | US-48.AC1 |
| BE-142 | returns the existing direct message when a technical retry repeats its client id | edutrack-backend/tests/chat/direct-conversations.service.test.ts:146 | Unit | Unit | Pass | US-48.AC1 |
| BE-143 | supports reply and one-reaction-per-user toggle in direct conversations while respecting privacy flags | edutrack-backend/tests/chat/direct-conversations.service.test.ts:163 | Unit | Unit | Pass | US-48.AC1 |
| BE-144 | rejects direct recall after 12 hours while allowing delete-for-me on any message | edutrack-backend/tests/chat/direct-conversations.service.test.ts:224 | Unit | Unit | Pass | US-60.AC2 US-61.AC1 |
| BE-145 | opens self conversation for personal notes and keeps unreadCount at 0 | edutrack-backend/tests/chat/direct-conversations.service.test.ts:249 | Unit | Unit | Pass | US-48.AC2 |
| BE-215 | expandEventOccurrencesInRange returns single occurrence inside window and skips invalid dates or exceptionDates | edutrack-backend/tests/dashboard/dashboard-recurrence.service.test.ts:32 | Unit | Unit | Pass | US-71.AC1 |
| BE-216 | expandEventOccurrencesInRange clamps monthly recurrence to end of shorter months and preserves duration | edutrack-backend/tests/dashboard/dashboard-recurrence.service.test.ts:55 | Unit | Unit | Pass | US-71.AC1 |
| BE-217 | expandEventOccurrencesInRange handles weekdays and custom weekday filters with exceptionDates | edutrack-backend/tests/dashboard/dashboard-recurrence.service.test.ts:77 | Unit | Unit | Pass | US-71.AC1 |
| BE-218 | expandEventOccurrencesInRange respects until boundary on daily recurrence | edutrack-backend/tests/dashboard/dashboard-recurrence.service.test.ts:107 | Unit | Unit | Pass | US-71.AC1 |
| BE-079 | parseDashboardDateRange returns 7-day default window | edutrack-backend/tests/dashboard/dashboard.service.test.ts:73 | Unit | Unit | Pass | US-71.AC1 |
| BE-080 | parseDashboardDateRange validates custom dates and throws AppError with proper code and message | edutrack-backend/tests/dashboard/dashboard.service.test.ts:80 | Unit | Unit | Pass | US-71.AC1 US-71.AC3 |
| BE-081 | parseDashboardDateRange supports today, 7days, month, quarter, and year filters | edutrack-backend/tests/dashboard/dashboard.service.test.ts:112 | Unit | Unit | Pass | US-71.AC1 |
| BE-082 | expandEventOccurrencesInRange expands weekly recurring events into target window and skips exceptions | edutrack-backend/tests/dashboard/dashboard.service.test.ts:161 | Unit | Unit | Pass | US-71.AC1 |
| BE-083 | dashboardService enforces active user and merges events, guest events, recurring events, and holidays | edutrack-backend/tests/dashboard/dashboard.service.test.ts:180 | Unit | Unit | Pass | US-71.AC1 |
| BE-084 | dashboardService.getStats isolates single metric failures and throws when all fail | edutrack-backend/tests/dashboard/dashboard.service.test.ts:243 | Unit | Unit | Pass | US-71.AC4 |
| BE-085 | dashboardService.getAnalytics computes daily activity, category breakdown, notes link ratio, and 28-day heatmap | edutrack-backend/tests/dashboard/dashboard.service.test.ts:316 | Unit | Unit | Pass | US-72.AC1 |
| BE-086 | dashboardService.getAnalytics groups shared and Google calendars distinctly without duplicates | edutrack-backend/tests/dashboard/dashboard.service.test.ts:378 | Unit | Unit | Pass | US-72.AC1 |
| BE-087 | dashboardService.getActivityLog supports month and year modes | edutrack-backend/tests/dashboard/dashboard.service.test.ts:455 | Unit | Unit | Pass | US-72.AC2 |
| BE-010 | getHealth returns commitSha from RENDER_GIT_COMMIT or null when unset | edutrack-backend/tests/health/health.controller.test.ts:24 | Unit | Unit | Pass | NFR-10 |
| BE-242 | getSystemHealthReport classifies healthy, degraded, unconfigured, and down states accurately | edutrack-backend/tests/health/system-health.service.test.ts:15 | Unit | Unit | Pass | US-78.AC1 US-78.AC2 NFR-10 |
| BE-146 | comments service allows comment/edit/owner, blocks view-only, and broadcasts realtime events | edutrack-backend/tests/notes/note-collaboration.service.test.ts:19 | Unit | Unit | Pass | US-45.AC1 US-45.AC2 US-45.AC3 US-45.AC4 |
| BE-147 | access requests notify owner, upgrade permissions on approval, and reject redundant requests | edutrack-backend/tests/notes/note-collaboration.service.test.ts:95 | Unit | Unit | Pass | US-46.AC1 US-46.AC2 US-46.AC4 |
| BE-148 | validateNoteImageReferences rejects path traversal and mismatched Cloudinary URLs | edutrack-backend/tests/notes/note-collaboration.service.test.ts:175 | Unit | Unit | Pass | US-36.AC4 |
| BE-149 | accepts the supported Tiptap nodes and extracts searchable plain text | edutrack-backend/tests/notes/note-content.validation.test.ts:11 | Unit | Unit | Pass | US-36.AC1 |
| BE-150 | extracts unique Cloudinary public ids for note cleanup | edutrack-backend/tests/notes/note-content.validation.test.ts:43 | Unit | Unit | Pass | US-36.AC4 |
| BE-151 | rejects nodes, marks and attributes outside the allowed editor schema | edutrack-backend/tests/notes/note-content.validation.test.ts:56 | Unit | Unit | Pass | US-36.AC1 |
| BE-152 | links both event and task when note is editable and entry is visible | edutrack-backend/tests/notes/note-event-links.service.test.ts:55 | Unit | Unit | Pass | US-39.AC2 |
| BE-153 | rejects missing eventId, invalid eventPermission, unauthorized share change, inaccessible event, and duplicate links | edutrack-backend/tests/notes/note-event-links.service.test.ts:87 | Unit | Unit | Pass | US-39.AC2 |
| BE-154 | shows only linked notes the event viewer can access with permission metadata and skips event lookup when note has no links | edutrack-backend/tests/notes/note-event-links.service.test.ts:142 | Unit | Unit | Pass | US-39.AC2 |
| BE-155 | searchEvents collects simultaneous fieldErrors and includes both events and tasks | edutrack-backend/tests/notes/note-event-links.service.test.ts:176 | Unit | Unit | Pass | US-39.AC2 US-39.AC3 |
| BE-156 | unlink succeeds for note editor or event editor even if the other resource was deleted | edutrack-backend/tests/notes/note-event-links.service.test.ts:209 | Unit | Unit | Pass | US-39.AC5 |
| BE-157 | updates eventPermission only when user can edit note and manage share | edutrack-backend/tests/notes/note-event-links.service.test.ts:229 | Unit | Unit | Pass | US-39.AC4 |
| BE-158 | creating from an event checks edit access and removes an orphan note if linking fails | edutrack-backend/tests/notes/note-event-links.service.test.ts:245 | Unit | Unit | Pass | US-39.AC1 |
| BE-159 | keeps the configured image limit at exactly 10 MB | edutrack-backend/tests/notes/note-image.service.test.ts:8 | Unit | Unit | Pass | US-36.AC5 NFR-05 |
| BE-160 | rejects an unsupported declared image type before upload | edutrack-backend/tests/notes/note-image.service.test.ts:12 | Unit | Unit | Pass | US-36.AC5 NFR-05 |
| BE-161 | rejects a file whose actual signature does not match its MIME type | edutrack-backend/tests/notes/note-image.service.test.ts:19 | Unit | Unit | Pass | US-36.AC5 NFR-05 |
| BE-162 | grants direct edit collaborators permission to manage access and denies view/comment | edutrack-backend/tests/notes/note-shares.service.test.ts:38 | Unit | Unit | Pass | US-41.AC1 |
| BE-163 | prevents an edit collaborator from modifying their own content permission | edutrack-backend/tests/notes/note-shares.service.test.ts:79 | Unit | Unit | Pass | US-41.AC4 |
| BE-164 | allows a direct edit collaborator to grant access and blocks view collaborator | edutrack-backend/tests/notes/note-shares.service.test.ts:90 | Unit | Unit | Pass | US-41.AC1 |
| BE-165 | merges event-inherited permissions without downgrading direct shares or granting share management | edutrack-backend/tests/notes/note-shares.service.test.ts:126 | Unit | Unit | Pass | US-39.AC4 |
| BE-166 | trims tag names and collapses consecutive internal whitespace | edutrack-backend/tests/notes/note-tags.service.test.ts:40 | Unit | Unit | Pass | US-44.AC1 |
| BE-167 | creates a personal tag with a normalized custom color | edutrack-backend/tests/notes/note-tags.service.test.ts:47 | Unit | Unit | Pass | US-38.AC3 US-44.AC1 |
| BE-168 | rejects a duplicate tag name without case sensitivity | edutrack-backend/tests/notes/note-tags.service.test.ts:63 | Unit | Unit | Pass | US-44.AC2 |
| BE-169 | updates the name and color of an owned tag | edutrack-backend/tests/notes/note-tags.service.test.ts:76 | Unit | Unit | Pass | US-44.AC1 |
| BE-170 | deletes an owned tag and all of its personal assignments | edutrack-backend/tests/notes/note-tags.service.test.ts:87 | Unit | Unit | Pass | US-44.AC3 |
| BE-171 | rejects more than ten tags on one note | edutrack-backend/tests/notes/note-tags.service.test.ts:101 | Unit | Unit | Pass | US-38.AC2 |
| BE-172 | groups tags for a note list without loading tags once per note | edutrack-backend/tests/notes/note-tags.service.test.ts:111 | Unit | Unit | Pass | US-38.AC1 |
| BE-173 | filters notes that contain every selected personal tag | edutrack-backend/tests/notes/note-tags.service.test.ts:137 | Unit | Unit | Pass | US-40.AC2 |
| BE-174 | creates an owned note immediately with the default title and empty JSON document | edutrack-backend/tests/notes/notes.service.test.ts:108 | Unit | Unit | Pass | US-35.AC1 |
| BE-175 | uses both owner id and note id when loading an editable note | edutrack-backend/tests/notes/notes.service.test.ts:130 | Unit | Unit | Pass | — |
| BE-176 | does not reveal whether a note exists when it is not owned by the current user | edutrack-backend/tests/notes/notes.service.test.ts:147 | Unit | Unit | Pass | US-41.AC3 |
| BE-177 | searches owned and shared notes and preserves shared access metadata | edutrack-backend/tests/notes/notes.service.test.ts:156 | Unit | Unit | Pass | US-40.AC1 |
| BE-178 | attaches note owner metadata when loading a shared note | edutrack-backend/tests/notes/notes.service.test.ts:178 | Unit | Unit | Pass | — |
| BE-179 | reports pending access request when denied or viewing read-only note | edutrack-backend/tests/notes/notes.service.test.ts:201 | Unit | Unit | Pass | US-46.AC1 |
| BE-180 | ranks a title that starts with a partial query before content-only matches | edutrack-backend/tests/notes/notes.service.test.ts:231 | Unit | Unit | Pass | US-40.AC1 |
| BE-181 | validates and persists the selected note background with autosave content | edutrack-backend/tests/notes/notes.service.test.ts:240 | Unit | Unit | Pass | US-36.AC1 |
| BE-182 | rejects note background values outside the configured palette | edutrack-backend/tests/notes/notes.service.test.ts:267 | Unit | Unit | Pass | US-36.AC1 |
| BE-183 | rejects content updates from a collaborator with view-only permission | edutrack-backend/tests/notes/notes.service.test.ts:282 | Unit | Unit | Pass | US-36.AC1 |
| BE-184 | returns 403 NOTE_ACCESS_DENIED when an active note exists without viewer access | edutrack-backend/tests/notes/notes.service.test.ts:297 | Unit | Unit | Pass | US-41.AC3 |
| BE-185 | collects simultaneous fieldErrors on updateNote and emits realtime update after save | edutrack-backend/tests/notes/notes.service.test.ts:308 | Unit | Unit | Pass | US-35.AC2 |
| BE-186 | moves an owned note to trash for exactly 30 days | edutrack-backend/tests/notes/notes.service.test.ts:352 | Unit | Unit | Pass | US-37.AC1 US-42.AC1 |
| BE-187 | restores a note and clears its trash timestamps through the repository | edutrack-backend/tests/notes/notes.service.test.ts:370 | Unit | Unit | Pass | US-42.AC2 |
| BE-188 | removes Cloudinary images before permanently deleting a trashed note | edutrack-backend/tests/notes/notes.service.test.ts:380 | Unit | Unit | Pass | US-42.AC3 |
| BE-189 | keeps an expired note for retry when image cleanup fails | edutrack-backend/tests/notes/notes.service.test.ts:410 | Unit | Unit | Pass | US-42.AC4 |
| BE-190 | duplicates content, background and personal tag assignments with a localized title | edutrack-backend/tests/notes/notes.service.test.ts:434 | Unit | Unit | Pass | US-43.AC1 |
| BE-191 | uses the English copy prefix when the current interface language is English | edutrack-backend/tests/notes/notes.service.test.ts:462 | Unit | Unit | Pass | US-43.AC1 |
| BE-203 | getNotifications maps notification records and returns unread count | edutrack-backend/tests/notifications/notification.service.test.ts:28 | Unit | Unit | Pass | US-73.AC1 |
| BE-204 | markAsRead and deleteNotification throw 404 when missing and succeed when found | edutrack-backend/tests/notifications/notification.service.test.ts:43 | Unit | Unit | Pass | US-73.AC2 US-73.AC3 |
| BE-205 | createNotification returns mapped notification on success and returns null cleanly on DB failure | edutrack-backend/tests/notifications/notification.service.test.ts:76 | Unit | Unit | Pass | — |
| BE-219 | HTTP integration enforces CSRF token on authenticated state-changing requests and executes Notes CRUD route | edutrack-backend/tests/routes/api-integration.routes.test.ts:50 | API/HTTP | API | Pass | NFR-02 |
| BE-220 | HTTP integration enforces role authorization on admin routes and propagates validation errors | edutrack-backend/tests/routes/api-integration.routes.test.ts:98 | API/HTTP | API | Pass | US-15.AC5 US-76.AC5 US-77.AC1 US-78.AC3 NFR-10 |
| BE-011 | serves only the RESTful API base path | edutrack-backend/tests/routes/rest-api.routes.test.ts:24 | API/HTTP | API | Pass | NFR-02 |
| BE-012 | registers protected RESTful resources instead of returning not found | edutrack-backend/tests/routes/rest-api.routes.test.ts:35 | API/HTTP | API | Pass | NFR-02 |
| BE-013 | does not expose legacy action names under the RESTful base path | edutrack-backend/tests/routes/rest-api.routes.test.ts:60 | API/HTTP | API | Pass | NFR-02 |
| BE-014 | handles Google Calendar OAuth callback inside calendar module without 404 | edutrack-backend/tests/routes/rest-api.routes.test.ts:67 | API/HTTP | API | Pass | — |

## 7. Test nền và bổ sung Frontend

| Mã | Tên test | Tệp:dòng | Nhãn cũ | Tầng | Kết quả | Yêu cầu |
|---|---|---|---|---|---|---|
| FE-121 | accepts valid usernames at boundaries and detects spaces, accents, length, and invalid chars | edutrack-frontend/src/modules/account/models/accountValidation.test.ts:10 | Unit | Unit | Pass | US-05.AC6 US-07.AC3 |
| FE-122 | validates all profile fields simultaneously including VN phone, lengths, and valid DOB | edutrack-frontend/src/modules/account/models/accountValidation.test.ts:22 | Unit | Unit | Pass | US-05.AC1 US-05.AC7 |
| FE-123 | rejects out-of-range, malformed, or future dates of birth in profile form | edutrack-frontend/src/modules/account/models/accountValidation.test.ts:52 | Unit | Unit | Pass | US-05.AC7 |
| FE-124 | validates change-password for password accounts and Google-only accounts without current password | edutrack-frontend/src/modules/account/models/accountValidation.test.ts:81 | Unit | Unit | Pass | US-06.AC1 US-06.AC3 US-06.AC5 |
| FE-146 | accepts an unchanged auto-generated username up to 35 chars but still validates edited ones (DEV-01) | edutrack-frontend/src/modules/account/models/accountValidation.test.ts:121 | — | Unit | Pass | — |
| FE-147 | rejects phone numbers that contain the pipe character (DEV-03) | edutrack-frontend/src/modules/account/models/accountValidation.test.ts:129 | — | Unit | Pass | — |
| FE-140 | generates UTF-8 BOM CSV with formula neutralization and triggers download | edutrack-frontend/src/modules/admin/models/adminStatsExport.test.ts:95 | Unit | Unit | Pass | US-77.AC3 |
| FE-141 | builds 2-sheet ExcelJS workbook cleanly for admin statistics | edutrack-frontend/src/modules/admin/models/adminStatsExport.test.ts:137 | Integration (export ExcelJS) | Integration | Pass | US-77.AC3 |
| FE-142 | generates Admin stats PDF via jsPDF and triggers hidden iframe print report | edutrack-frontend/src/modules/admin/models/adminStatsExport.test.ts:169 | Unit | Unit | Pass | US-77.AC3 |
| FE-116 | validates login identifier and password simultaneously in VI and EN | edutrack-frontend/src/modules/auth/models/authValidation.test.ts:12 | Unit | Unit | Pass | US-02.AC1 US-13.AC1 |
| FE-117 | validates registration fields simultaneously and rejects mismatched or weak passwords | edutrack-frontend/src/modules/auth/models/authValidation.test.ts:24 | Unit | Unit | Pass | US-01.AC1 US-01.AC3 |
| FE-118 | enforces fullName 2..50 boundary and standalone email validation | edutrack-frontend/src/modules/auth/models/authValidation.test.ts:57 | Unit | Unit | Pass | US-01.AC3 |
| FE-119 | accepts strictly 6-digit OTP codes and rejects shorter, longer, or alphabetic codes | edutrack-frontend/src/modules/auth/models/authValidation.test.ts:80 | Unit | Unit | Pass | US-01.AC2 US-02.AC3 |
| FE-120 | validates password reset OTP, new password policy, and confirmation together | edutrack-frontend/src/modules/auth/models/authValidation.test.ts:87 | Unit | Unit | Pass | US-04.AC2 US-04.AC3 |
| FE-001 | sets past events to the current date and time while preserving duration | edutrack-frontend/src/modules/calendar/models/calendarHelpers.test.ts:31 | Unit | Unit | Pass | US-15.AC2 US-26.AC2 |
| FE-002 | keeps future event date and time unchanged | edutrack-frontend/src/modules/calendar/models/calendarHelpers.test.ts:44 | Unit | Unit | Pass | US-15.AC3 |
| FE-003 | shifts past task deadline along with new start time | edutrack-frontend/src/modules/calendar/models/calendarHelpers.test.ts:63 | Unit | Unit | Pass | US-15.AC2 |
| FE-129 | validates event titles, localized default titles, and length boundary | edutrack-frontend/src/modules/calendar/models/calendarValidation.test.ts:15 | Boundary / Negative | Unit | Pass | US-15.AC1 US-15.AC5 |
| FE-130 | validates checklist steps for empty values, max 50 items, max 150 chars, and duplicates | edutrack-frontend/src/modules/calendar/models/calendarValidation.test.ts:23 | Unit | Unit | Pass | US-26.AC1 |
| FE-131 | validates guest and share inputs against format, self/creator, and duplicates | edutrack-frontend/src/modules/calendar/models/calendarValidation.test.ts:39 | Unit | Unit | Pass | US-22.AC1 US-22.AC4 |
| FE-132 | validates custom recurrence rules across interval, weekdays, count, and until boundaries | edutrack-frontend/src/modules/calendar/models/calendarValidation.test.ts:54 | Unit | Unit | Pass | US-15.AC5 |
| FE-133 | collects all event and category validation errors simultaneously | edutrack-frontend/src/modules/calendar/models/calendarValidation.test.ts:101 | Unit | Unit | Pass | US-15.AC1 US-15.AC5 US-26.AC4 US-27.AC1 US-27.AC4 |
| FE-137 | provides 24 formatted hours and wraps minutes around midnight | edutrack-frontend/src/modules/calendar/models/calendarViewUtils.test.ts:12 | Unit | Unit | Pass | — |
| FE-138 | formats all-day, instant, and range event times plus day headers and timezone offsets | edutrack-frontend/src/modules/calendar/models/calendarViewUtils.test.ts:22 | Unit | Unit | Pass | — |
| FE-004 | maps UC-12 OAuth redirect query states including multi-account connection | edutrack-frontend/src/modules/calendar/models/googleCalendarSync.test.ts:12 | Unit | Unit | Pass | US-21.AC1 US-24.AC3 |
| FE-005 | places primary Google sync account first in sidebar sorting | edutrack-frontend/src/modules/calendar/models/googleCalendarSync.test.ts:47 | Unit | Unit | Pass | US-21.AC1 |
| FE-006 | formats all-day and timed conflict ranges clearly | edutrack-frontend/src/modules/calendar/models/googleCalendarSync.test.ts:77 | Unit | Unit | Pass | US-21.AC5 |
| FE-007 | formats read-only event detail schedules cleanly for all-day and timed events | edutrack-frontend/src/modules/calendar/models/googleCalendarSync.test.ts:103 | Unit | Unit | Pass | US-16.AC5 |
| FE-008 | stages multiple existing notes without marking saved notes as dirty before commit | edutrack-frontend/src/modules/calendar/models/linkedNotesDraft.test.ts:41 | Unit | Unit | Pass | US-39.AC2 |
| FE-009 | tracks staged removal, restores if re-added, and cancels permission overrides cleanly | edutrack-frontend/src/modules/calendar/models/linkedNotesDraft.test.ts:58 | Unit | Unit | Pass | US-39.AC2 |
| FE-010 | removes a staged addition immediately without leaving dirty state | edutrack-frontend/src/modules/calendar/models/linkedNotesDraft.test.ts:77 | Unit | Unit | Pass | US-39.AC2 |
| FE-011 | formats local date keys without converting through UTC | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:17 | Unit | Unit | Pass | US-25.AC1 |
| FE-012 | builds the complete month grid range from Sunday through Saturday | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:21 | Unit | Unit | Pass | US-18.AC1 US-24.AC1 |
| FE-013 | builds week and month ranges from Monday through Sunday when week starts on Monday | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:32 | Unit | Unit | Pass | US-18.AC1 US-24.AC1 |
| FE-014 | supports day, cross-month week and leap-year ranges | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:51 | Unit | Unit | Pass | US-24.AC1 |
| FE-015 | requests only missing contiguous cache segments | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:68 | Unit | Unit | Pass | US-24.AC1 |
| FE-016 | shows the lunar month only on its first day and marks leap months in tooltip | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:78 | Unit | Unit | Pass | US-24.AC1 |
| FE-017 | appends the lunar month for boundary days when requested | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:91 | Unit | Unit | Pass | US-24.AC1 |
| FE-018 | detects the first and last day of each solar month including leap February | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:104 | Unit | Unit | Pass | US-24.AC1 |
| FE-019 | clips visible ranges to the supported lunar years | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:113 | Unit | Unit | Pass | US-25.AC1 |
| FE-020 | reports whether the whole visible range is supported | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:130 | Unit | Unit | Pass | US-24.AC1 |
| FE-021 | includes alternate historical region lunar date in tooltip when present | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:137 | Unit | Unit | Pass | US-25.AC1 |
| FE-022 | supports localized tooltip labels for English interface mode | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:155 | Unit | Unit | Pass | US-25.AC1 |
| FE-023 | derives bounding ranges for list view date keys and splits oversized spans into chunks | edutrack-frontend/src/modules/calendar/models/lunarCalendar.test.ts:169 | Unit | Unit | Pass | — |
| FE-024 | filters holidays according to master and category toggles | edutrack-frontend/src/modules/calendar/models/vietnameseHolidays.test.ts:37 | Unit | Unit | Pass | US-25.AC1 US-25.AC2 US-25.AC3 |
| FE-025 | groups visible holidays by solar date and builds descriptive tooltips | edutrack-frontend/src/modules/calendar/models/vietnameseHolidays.test.ts:63 | Unit | Unit | Pass | US-25.AC1 |
| FE-026 | formats solar dates, lunar Can Chi subtitles, and concise holiday notes | edutrack-frontend/src/modules/calendar/models/vietnameseHolidays.test.ts:78 | Unit | Unit | Pass | US-25.AC4 |
| FE-027 | localizes Vietnamese holiday names, lunar labels, and tooltips in English mode | edutrack-frontend/src/modules/calendar/models/vietnameseHolidays.test.ts:115 | Unit | Unit | Pass | US-13.AC1 |
| FE-028 | uses white text on a dark card and keeps the selected background | edutrack-frontend/src/modules/calendar/utils/calendarEventColors.test.ts:5 | Unit | Unit | Pass | — |
| FE-029 | uses white text on teal and medium blue cards with a slightly darker display shade | edutrack-frontend/src/modules/calendar/utils/calendarEventColors.test.ts:9 | Unit | Unit | Pass | — |
| FE-030 | keeps bright yellow and salmon backgrounds with dark text | edutrack-frontend/src/modules/calendar/utils/calendarEventColors.test.ts:14 | Unit | Unit | Pass | — |
| FE-031 | handles short hex colors and falls back if a background is missing or invalid | edutrack-frontend/src/modules/calendar/utils/calendarEventColors.test.ts:19 | Unit | Unit | Pass | — |
| FE-032 | splits an overnight event (21:00 -> 09:00 next day) across two day columns | edutrack-frontend/src/modules/calendar/utils/calendarLayout.test.ts:36 | Unit | Unit | Pass | US-18.AC1 |
| FE-033 | splits a multi-day event across month/year boundary cleanly | edutrack-frontend/src/modules/calendar/utils/calendarLayout.test.ts:67 | Unit | Unit | Pass | US-18.AC1 |
| FE-034 | does not create a phantom segment on the next day when ending at exact 00:00 | edutrack-frontend/src/modules/calendar/utils/calendarLayout.test.ts:86 | Unit | Unit | Pass | US-18.AC1 |
| FE-035 | keeps full 100% width for non-overlapping events | edutrack-frontend/src/modules/calendar/utils/calendarLayout.test.ts:102 | Unit | Unit | Pass | US-18.AC1 |
| FE-036 | cascades overlapping events with increasing zIndex like Google Calendar | edutrack-frontend/src/modules/calendar/utils/calendarLayout.test.ts:111 | Unit | Unit | Pass | US-18.AC1 |
| FE-037 | unifies width across all days of a multi-day event when another event overlaps on one day | edutrack-frontend/src/modules/calendar/utils/calendarLayout.test.ts:150 | Unit | Unit | Pass | US-18.AC1 |
| FE-038 | reuses columns for partially overlapping chains | edutrack-frontend/src/modules/calendar/utils/calendarLayout.test.ts:175 | Unit | Unit | Pass | US-18.AC1 |
| FE-039 | treats the earliest active occurrence as first even when earlier dates were excluded | edutrack-frontend/src/modules/calendar/utils/calendarLayout.test.ts:193 | Unit | Unit | Pass | — |
| FE-040 | rejects empty, whitespace-only, and over-length titles while accepting valid titles | edutrack-frontend/src/modules/calendar/utils/calendarLayout.test.ts:213 | Unit | Unit | Pass | US-15.AC5 |
| FE-134 | returns empty for non-recurring events and clamps monthly occurrences to shorter months | edutrack-frontend/src/modules/calendar/utils/recurrenceExpander.test.ts:35 | Unit | Unit | Pass | — |
| FE-135 | expands weekdays and custom weekday sets while skipping exceptionDates | edutrack-frontend/src/modules/calendar/utils/recurrenceExpander.test.ts:46 | Unit | Unit | Pass | — |
| FE-136 | formats recurrence labels across frequencies in VI and EN | edutrack-frontend/src/modules/calendar/utils/recurrenceExpander.test.ts:73 | Unit | Unit | Pass | US-16.AC4 |
| FE-041 | sắp xếp danh bạ theo bảng chữ cái tiếng Việt (giữ Đ, Ă, Â, Ê, Ô, Ơ, Ư) | edutrack-frontend/src/modules/chat/models/chatContacts.test.ts:13 | Unit | Unit | Pass | — |
| FE-042 | đưa tên không bắt đầu bằng chữ cái vào nhóm khác | edutrack-frontend/src/modules/chat/models/chatContacts.test.ts:30 | Unit | Unit | Pass | — |
| FE-043 | detects @mention triggers at start or after whitespace and ignores email addresses | edutrack-frontend/src/modules/chat/models/chatGroupInteraction.test.ts:34 | Unit | Unit | Pass | US-49.AC2 |
| FE-044 | filters group members excluding current user with accent-insensitive matching and applies selection | edutrack-frontend/src/modules/chat/models/chatGroupInteraction.test.ts:40 | Unit | Unit | Pass | US-49.AC2 |
| FE-045 | resolves selected and typed @username mentions while excluding removed or self users | edutrack-frontend/src/modules/chat/models/chatGroupInteraction.test.ts:49 | Unit | Unit | Pass | US-49.AC2 |
| FE-046 | splits message text into plain and highlighted mention segments cleanly | edutrack-frontend/src/modules/chat/models/chatGroupInteraction.test.ts:59 | Unit | Unit | Pass | US-49.AC2 |
| FE-047 | updates reactions only on the targeted message id | edutrack-frontend/src/modules/chat/models/chatGroupInteraction.test.ts:68 | Unit | Unit | Pass | US-49.AC3 |
| FE-048 | validates group poll drafts simultaneously and extracts shared event/note links | edutrack-frontend/src/modules/chat/models/chatGroupInteraction.test.ts:87 | Unit | Unit | Pass | US-51.AC1 US-51.AC2 US-64.AC1 US-64.AC2 US-70.AC1 |
| FE-049 | returns every field error in one validation pass | edutrack-frontend/src/modules/chat/models/chatGroupValidation.test.ts:6 | Unit | Unit | Pass | US-47.AC3 US-56.AC1 |
| FE-050 | accepts a single-character group name with two distinct selected users | edutrack-frontend/src/modules/chat/models/chatGroupValidation.test.ts:18 | Unit | Unit | Pass | US-47.AC1 |
| FE-051 | shows the date only at the start of each local calendar day | edutrack-frontend/src/modules/chat/models/chatMessageDisplay.test.ts:19 | Unit | Unit | Pass | — |
| FE-052 | shows sender details first and time last in each consecutive run | edutrack-frontend/src/modules/chat/models/chatMessageDisplay.test.ts:25 | Unit | Unit | Pass | — |
| FE-053 | formats Vietnamese and English date headings and time-only labels | edutrack-frontend/src/modules/chat/models/chatMessageDisplay.test.ts:34 | Unit | Unit | Pass | — |
| FE-054 | disables empty submission instead of surfacing an empty-draft error banner | edutrack-frontend/src/modules/chat/models/chatMessageValidation.test.ts:18 | Unit | Unit | Pass | — |
| FE-055 | counts emoji as one character and accepts exactly 5000 characters | edutrack-frontend/src/modules/chat/models/chatMessageValidation.test.ts:25 | Unit | Unit | Pass | US-49.AC1 |
| FE-056 | rejects single-message content longer than 5000 Unicode characters | edutrack-frontend/src/modules/chat/models/chatMessageValidation.test.ts:32 | Unit | Unit | Pass | US-49.AC1 |
| FE-057 | splits messages exceeding 5000 characters into sequential chunks at natural breaks | edutrack-frontend/src/modules/chat/models/chatMessageValidation.test.ts:37 | Unit | Unit | Pass | US-49.AC1 |
| FE-058 | checks whether a message is still within the 12-hour recall window | edutrack-frontend/src/modules/chat/models/chatMessageValidation.test.ts:46 | Unit | Unit | Pass | US-60.AC2 |
| FE-059 | validates single attachment extension, MIME type, and 50MB limit | edutrack-frontend/src/modules/chat/models/chatMessageValidation.test.ts:52 | Unit | Unit | Pass | US-53.AC1 US-53.AC2 NFR-05 |
| FE-060 | enforces max 10 files and max 50MB total size per attachment batch | edutrack-frontend/src/modules/chat/models/chatMessageValidation.test.ts:74 | Unit | Unit | Pass | US-53.AC1 US-53.AC2 NFR-05 |
| FE-061 | shows the online label in Vietnamese and English | edutrack-frontend/src/modules/chat/models/chatPresence.test.ts:8 | Unit | Unit | Pass | — |
| FE-062 | formats recent offline activity by minute, hour and day | edutrack-frontend/src/modules/chat/models/chatPresence.test.ts:13 | Unit | Unit | Pass | — |
| FE-063 | uses an absolute date after seven days | edutrack-frontend/src/modules/chat/models/chatPresence.test.ts:19 | Unit | Unit | Pass | — |
| FE-064 | keeps an email account match when the conversation name did not match | edutrack-frontend/src/modules/chat/models/chatSearchResults.test.ts:31 | Unit | Unit | Pass | US-57.AC1 |
| FE-065 | removes only an account already represented by a matched conversation | edutrack-frontend/src/modules/chat/models/chatSearchResults.test.ts:35 | Unit | Unit | Pass | US-57.AC1 |
| FE-066 | accepts valid email and username identifiers | edutrack-frontend/src/modules/chat/models/chatSearchValidation.test.ts:6 | Unit | Unit | Pass | US-57.AC1 |
| FE-067 | reports malformed email next to the search field | edutrack-frontend/src/modules/chat/models/chatSearchValidation.test.ts:22 | Unit | Unit | Pass | US-57.AC1 |
| FE-068 | allows general keywords without treating them as account identifiers | edutrack-frontend/src/modules/chat/models/chatSearchValidation.test.ts:29 | Unit | Unit | Pass | US-57.AC1 |
| FE-069 | extracts shareToken from /calendar/shared/:token paths | edutrack-frontend/src/modules/chat/models/chatSharedEventConflict.test.ts:52 | Unit | Unit | Pass | US-51.AC1 |
| FE-070 | treats touching boundaries as non-overlapping | edutrack-frontend/src/modules/chat/models/chatSharedEventConflict.test.ts:59 | Unit | Unit | Pass | US-52.AC3 |
| FE-071 | detects conflicts while excluding tasks, free events, and the shared event itself | edutrack-frontend/src/modules/chat/models/chatSharedEventConflict.test.ts:69 | Unit | Unit | Pass | US-52.AC3 US-52.AC4 US-52.AC5 |
| FE-072 | expands recurring own events when checking conflicts | edutrack-frontend/src/modules/chat/models/chatSharedEventConflict.test.ts:98 | Unit | Unit | Pass | US-52.AC4 |
| FE-073 | detects conflict when an earlier-starting event (11:00-14:00) overlaps a shared event (13:00-14:00) and preserves viewerStatus | edutrack-frontend/src/modules/chat/models/chatSharedEventConflict.test.ts:123 | Unit | Unit | Pass | US-52.AC1 US-52.AC4 |
| FE-074 | uses compact relative times for recent messages | edutrack-frontend/src/modules/chat/models/conversationListTime.test.ts:8 | Unit | Unit | Pass | — |
| FE-075 | labels yesterday and formats older dates compactly | edutrack-frontend/src/modules/chat/models/conversationListTime.test.ts:13 | Unit | Unit | Pass | — |
| FE-076 | formats recent requests in Vietnamese | edutrack-frontend/src/modules/chat/models/friendRequestTime.test.ts:8 | Unit | Unit | Pass | — |
| FE-077 | formats older requests in English | edutrack-frontend/src/modules/chat/models/friendRequestTime.test.ts:12 | Unit | Unit | Pass | — |
| FE-078 | handles invalid timestamps without throwing | edutrack-frontend/src/modules/chat/models/friendRequestTime.test.ts:16 | Unit | Unit | Pass | — |
| FE-139 | saves, loads, and clears group and direct chat drafts cleanly | edutrack-frontend/src/modules/chat/services/chatDraftStorage.test.ts:10 | Unit | Unit | Pass | — |
| FE-079 | shows the guide once for each account on the device | edutrack-frontend/src/modules/chat/services/chatOnboardingStorage.test.ts:11 | Unit | Unit | Pass | — |
| FE-080 | validates custom date ranges accurately | edutrack-frontend/src/modules/dashboard/models/dashboardHelpers.test.ts:28 | Unit | Unit | Pass | US-71.AC3 |
| FE-081 | detects empty period based on range-filtered metrics | edutrack-frontend/src/modules/dashboard/models/dashboardHelpers.test.ts:35 | Unit | Unit | Pass | US-71.AC4 US-72.AC3 |
| FE-082 | prepends updated notes and caps recent notes at 5 in realtime | edutrack-frontend/src/modules/dashboard/models/dashboardHelpers.test.ts:58 | Unit | Unit | Pass | US-71.AC2 |
| FE-083 | provides exact Vietnamese spec messages via i18n | edutrack-frontend/src/modules/dashboard/models/dashboardHelpers.test.ts:83 | Unit | Unit | Pass | US-13.AC1 US-71.AC3 US-71.AC4 |
| FE-084 | builds print HTML, clean CSV, and single-sheet Excel workbook with numeric values | edutrack-frontend/src/modules/dashboard/models/dashboardHelpers.test.ts:92 | Integration (pipeline export + ExcelJS) | Integration | Pass | US-74.AC1 US-74.AC2 |
| FE-085 | builds localized export filenames with active period and minute timestamp | edutrack-frontend/src/modules/dashboard/models/dashboardHelpers.test.ts:270 | Unit | Unit | Pass | US-71.AC1 US-74.AC2 |
| FE-086 | formats explicit date ranges for month and quarter presets | edutrack-frontend/src/modules/dashboard/models/dashboardHelpers.test.ts:315 | Unit | Unit | Pass | US-71.AC1 |
| FE-087 | formats ISO date display and builds Monday-aligned calendar grid for GlassDatePicker | edutrack-frontend/src/modules/dashboard/models/dashboardHelpers.test.ts:336 | Unit | Unit | Pass | US-71.AC1 |
| FE-088 | persists and validates dashboard filters across route changes in sessionStorage | edutrack-frontend/src/modules/dashboard/models/dashboardHelpers.test.ts:367 | Unit | Unit | Pass | US-71.AC1 |
| FE-143 | generates PDF across landscape A4 (with rasterized charts & tables) and compact portrait A5 (empty states) | edutrack-frontend/src/modules/dashboard/models/dashboardPdfGenerator.test.ts:107 | Unit | Unit | Pass | US-74.AC1 |
| FE-089 | uses the dictionary selected by the interface language | edutrack-frontend/src/modules/i18n/services/translator.test.ts:6 | Unit | Unit | Pass | US-13.AC1 |
| FE-090 | interpolates typed translation parameters | edutrack-frontend/src/modules/i18n/services/translator.test.ts:11 | Unit | Unit | Pass | US-13.AC1 |
| FE-091 | maps interface languages to formatting locales | edutrack-frontend/src/modules/i18n/services/translator.test.ts:18 | Unit | Unit | Pass | US-13.AC1 |
| FE-092 | uses the agreed five-second autosave interval | edutrack-frontend/src/modules/notes/models/noteAutosave.test.ts:17 | Unit | Unit | Pass | US-36.AC1 |
| FE-093 | rejects images over 10 MB and unsupported types before upload | edutrack-frontend/src/modules/notes/models/noteAutosave.test.ts:21 | Unit | Unit | Pass | US-36.AC4 US-36.AC5 NFR-05 |
| FE-094 | does not create a save attempt when content has not changed | edutrack-frontend/src/modules/notes/models/noteAutosave.test.ts:29 | Unit | Unit | Pass | US-36.AC1 |
| FE-095 | ignores an editor update when the loaded content is unchanged | edutrack-frontend/src/modules/notes/models/noteAutosave.test.ts:36 | Unit | Unit | Pass | US-36.AC1 |
| FE-096 | becomes clean when the user reverts to the last saved content | edutrack-frontend/src/modules/notes/models/noteAutosave.test.ts:45 | Unit | Unit | Pass | US-36.AC1 |
| FE-097 | saves a changed draft once and becomes clean after success | edutrack-frontend/src/modules/notes/models/noteAutosave.test.ts:55 | Unit | Unit | Pass | US-36.AC1 |
| FE-098 | keeps a newer local change pending when an older request finishes last | edutrack-frontend/src/modules/notes/models/noteAutosave.test.ts:69 | Unit | Unit | Pass | US-36.AC1 |
| FE-099 | keeps a failed save pending for the next autosave cycle | edutrack-frontend/src/modules/notes/models/noteAutosave.test.ts:81 | Unit | Unit | Pass | US-36.AC1 |
| FE-100 | sorts notes from newest to oldest by update time | edutrack-frontend/src/modules/notes/models/noteLayout.test.ts:24 | Unit | Unit | Pass | — |
| FE-101 | places chronological items from left to right before continuing downward | edutrack-frontend/src/modules/notes/models/noteLayout.test.ts:34 | Unit | Unit | Pass | — |
| FE-102 | balances uneven note heights by placing the next note into the shortest column | edutrack-frontend/src/modules/notes/models/noteLayout.test.ts:48 | Unit | Unit | Pass | — |
| FE-103 | chooses masonry column counts based on available container width | edutrack-frontend/src/modules/notes/models/noteLayout.test.ts:71 | Unit | Unit | Pass | — |
| FE-104 | formats note card timestamps concisely for today, same year, and past years | edutrack-frontend/src/modules/notes/models/noteLayout.test.ts:77 | Unit | Unit | Pass | — |
| FE-105 | uses the light theme color on dark tag backgrounds | edutrack-frontend/src/modules/notes/models/tagColor.test.ts:6 | Unit | Unit | Pass | — |
| FE-106 | uses the dark theme color on light tag backgrounds | edutrack-frontend/src/modules/notes/models/tagColor.test.ts:11 | Unit | Unit | Pass | — |
| FE-107 | persists, restores, and clears a valid offline note draft | edutrack-frontend/src/modules/notes/services/noteOfflineDraftStorage.test.ts:29 | Unit | Unit | Pass | US-36.AC2 |
| FE-108 | discards corrupted or invalid draft payloads safely | edutrack-frontend/src/modules/notes/services/noteOfflineDraftStorage.test.ts:43 | Unit | Unit | Pass | US-36.AC2 |
| FE-109 | translates notification title and message to English while preserving Vietnamese | edutrack-frontend/src/modules/notifications/models/notificationI18n.test.ts:26 | Unit | Unit | Pass | US-13.AC1 US-73.AC1 |
| FE-110 | formats relative notification timestamps per language | edutrack-frontend/src/modules/notifications/models/notificationI18n.test.ts:36 | Unit | Unit | Pass | US-73.AC1 |
| FE-111 | localizes task deadline reminders, responses, updates, join requests, shared calendars, and mentions to English | edutrack-frontend/src/modules/notifications/models/notificationI18n.test.ts:58 | Unit | Unit | Pass | US-13.AC1 US-73.AC1 |
| FE-112 | calls API only once when onBlur and handleNext check the same username sequentially or concurrently | edutrack-frontend/src/modules/onboarding/models/profileSetupHelpers.test.ts:10 | Unit | Unit | Pass | US-07.AC3 |
| FE-113 | caches taken username result and does not cache transient errors | edutrack-frontend/src/modules/onboarding/models/profileSetupHelpers.test.ts:59 | Unit | Unit | Pass | US-07.AC3 |
| FE-114 | skips API call when username matches current own username | edutrack-frontend/src/modules/onboarding/models/profileSetupHelpers.test.ts:113 | Unit | Unit | Pass | US-07.AC3 |
| FE-148 | keeps an unchanged 31–35 char auto-generated username but rejects it when typed as a new name or with spaces (DEV-01, DEV-02) | edutrack-frontend/src/modules/onboarding/models/profileSetupHelpers.test.ts:131 | — | Unit | Pass | — |
| FE-115 | updates onboarding fields without requiring sensitive fields in setup API response | edutrack-frontend/src/modules/onboarding/models/profileSetupHelpers.test.ts:146 | Unit | Unit | Pass | US-07.AC2 |
| FE-144 | dispatches authApi, accountApi, and notificationApi endpoints with expected HTTP methods | edutrack-frontend/src/shared/api/apiClients.test.ts:25 | Unit | Unit | Pass | US-10.AC1 |
| FE-145 | serializes dashboardApi, notesApi, and adminApi query parameters cleanly | edutrack-frontend/src/shared/api/apiClients.test.ts:69 | Unit | Unit | Pass | US-75.AC1 |
| FE-125 | resolves relative and absolute avatar URLs cleanly | edutrack-frontend/src/shared/api/httpClient.test.ts:23 | Unit | Unit | Pass | — |
| FE-126 | fetches CSRF token before mutating requests and recovers once from stale CSRF 403 | edutrack-frontend/src/shared/api/httpClient.test.ts:29 | Unit | Unit | Pass | NFR-02 |
| FE-127 | silently refreshes expired access tokens once on 401 and replays the original request | edutrack-frontend/src/shared/api/httpClient.test.ts:53 | Unit | Unit | Pass | NFR-03 |
| FE-128 | surfaces backend ApiError with fieldErrors and skips silent refresh on auth-exempt login route | edutrack-frontend/src/shared/api/httpClient.test.ts:79 | Unit | Unit | Pass | US-01.AC3 |
