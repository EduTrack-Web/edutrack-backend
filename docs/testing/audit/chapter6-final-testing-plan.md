# Kế hoạch kiểm thử cuối (đề xuất, chờ nhóm duyệt)

## 1. Hiện trạng đã xác minh

560 test tự động chạy mặc định; hai lượt Backend hôm nay còn 1 test trượt mỗi lượt; NFR-07 không đạt; 75/301 yêu cầu Full. Chi tiết: `chapter6-release-readiness-audit.md`.

**Điểm chưa nhất quán cần xử lý trước:** danh mục 526 test case và số 524 Pass không còn khớp mã hiện tại; `K6-02` được tính Pass với cấu hình chưa triển khai được; "Actual Results" là câu mẫu; coverage Frontend đổi rất lớn theo việc có tính ViewModel hay không.

## 2. Phạm vi và phương pháp

| Tầng | Công cụ | Đối tượng | Môi trường |
|---|---|---|---|
| Unit | node:test, Vitest | service, validation, util, model, ViewModel | không cần dịch vụ |
| Integration | node:test | repository, scheduler, worker, ràng buộc dữ liệu | MongoDB `edutrack_test_*` |
| API | node:test qua HTTP thật | phân quyền, mã lỗi, ca âm, ca biên | như trên |
| E2E/UI | Playwright | luồng chính và thông báo lỗi theo từng AC | frontend build thật |
| Non-functional | node:test, k6 | NFR-01..07, 09 | cục bộ cho chức năng; staging cho tải |

Ngoài Chương 6: NFR-10 (Chương 7), NFR-08 (Chương 8). Không gọi Resend, Google, Cloudinary, Gemini thật trong CI. Không đo tải và không xóa dữ liệu trên production.

**Tiêu chí vào:** mã đã qua lint, typecheck, build; MongoDB kiểm thử sẵn sàng; `EDUTRACK_REQUIRE_FULL_SUITE=1`.
**Tiêu chí ra:** 0 test trượt trong 3 run CI liên tiếp; không test bị bỏ qua ngoài đo tải; core coverage ≥ 70% ở mỗi repository theo định nghĩa đã chốt; 0 lỗi Critical/Blocker mở; mọi lỗi mở đều có issue.

## 3. Công việc theo thứ tự

### P0 — điều kiện để số liệu đáng tin

| # | Việc | Nghiệm thu |
|---|---|---|
| 1 | Sửa AUD-12 (so thứ tự bằng thời gian, cố định mốc giờ) và AUD-01 (chờ theo điều kiện) | Mỗi test chạy lặp 30 lần không trượt; 3 run CI xanh |
| 2 | Kiểm tra database của Render preview (AUD-08) | Ảnh cấu hình |
| 3 | Đặt `SITE_URL` cho Frontend (AUD-07) | Log deploy có dòng "Verified live commit" |
| 4 | Tạo GitHub Issues cho DEV, PERF, AUD | Có nhãn mức độ, liên kết commit và test |
| 5 | Chốt định nghĩa core và chính sách giả lập biên | Ghi vào kế hoạch này |

### P1 — truy vết và danh mục

| # | Việc | Nghiệm thu |
|---|---|---|
| 6 | Test API/integration cho 68 + 29 yêu cầu, ưu tiên phân quyền, xóa dữ liệu, mời khách | Dòng tương ứng chuyển Full kèm assertion |
| 7 | Playwright cho 111 + 29 yêu cầu, gom theo màn hình, tên test gắn mã AC | Như trên |
| 8 | Sửa AUD-02 kèm test hồi quy; quyết định AUD-03, 05, 06 | Issue đóng |
| 9 | Sinh lại danh mục từ báo cáo chạy thật (ID, tên, tệp, kết quả, ngày, commit); bỏ câu mẫu; cập nhật 40 test mới và 3 test đã xóa; tách K6-02 thành thí nghiệm | Script đối chiếu không còn lệch |

Khối lượng P1 lớn (khoảng 200 yêu cầu). Nếu không làm hết được thì ưu tiên 16 Missing, rồi phân hệ Tài khoản, Lịch, và ghi rõ phần còn Partial.

### P2 — coverage

| # | Việc | Nghiệm thu |
|---|---|---|
| 10 | Vitest cho ViewModel lớn nhất: `useEventModalViewModel` (878 dòng), `useCalendarViewModel` (701), `useNoteEditorViewModel` (563), `useChatGroupViewModel` (518), `useDirectConversationViewModel`, `useAccountViewModel`, `useDashboardViewModel` | Báo cáo cả hai số (có và không ViewModel) |
| 11 | Test các service Google với adapter giả lập (30–69%) và `note-image.service` | Mỗi tệp ≥ 70% |

Không đổi phạm vi đo để tăng phần trăm. Thêm ViewModel cần thư viện render hook (`@testing-library/react`, jsdom): xin nhóm duyệt dependency mới.

### P3 — phi chức năng và hồ sơ

| # | Việc | Nghiệm thu |
|---|---|---|
| 12 | NFR-07 theo phương án được duyệt | Xem tài liệu NFR-07 |
| 13 | Chạy bộ cuối trên CI, tải artifact về lưu cùng báo cáo (JUnit, coverage, Playwright, k6) kèm SHA | Thư mục minh chứng không phụ thuộc hạn 14 ngày |
| 14 | Diễn tập rollback, giám sát, tag (TC2.6) | Xem tài liệu Git và triển khai |

## 4. Rủi ro

- Thay đổi lớn sát ngày bảo vệ: chỉ thêm test trước, sửa mã khi test chứng minh có lỗi.
- Test thời gian thực dễ chập chờn: cố định đồng hồ, chờ theo điều kiện, không tự chạy lại để che lỗi.
- Mỗi thành viên phải giải thích được test mình nộp.

## 5. Quyết định cần nhóm phê duyệt

1. Thứ tự và phạm vi P1, P2.
2. Thêm dependency kiểm thử giao diện.
3. Định nghĩa core Frontend và chính sách giả lập biên.
4. Phương án NFR-07 và ngân sách staging.
5. Người phụ trách và hạn cho từng mục.
