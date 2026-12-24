# Kiểm toán mức sẵn sàng nghiệm thu EduTrack (TC2.5, TC2.6)

Ngày 24/12/2026. Mã kiểm tra: BE `3ca5ebe`, FE `49419b1` (nội dung mã nguồn; worktree chạy test ở nhánh `community-standards`, chỉ khác tài liệu và trường `license`). Chỉ kiểm toán và đề xuất, không sửa mã, không push, merge, deploy.

Kết luận: **chưa đủ minh chứng cho Mức 5 ở cả TC2.5 và TC2.6.** Lý do chính: hai lượt chạy test Backend hôm nay đều còn 1 test trượt, NFR-07 không đạt, chưa có bug tracker và test plan, chưa có staging, rollback và giám sát.

## 1. Sự kiện đã xác minh

### 1.1. Chạy lại ngày 24/12 (máy cục bộ, MongoDB cô lập `edutrack_test_*`)

| Lệnh | Kết quả | Minh chứng |
|---|---|---|
| BE `typecheck`, `typecheck:test`, `lint`, `holidays:validate`, `build` | Đạt | — |
| BE `test:ci` lần 1 | **358/359**, trượt test đồng bộ Google (AUD-01) | `evidence-run1-20261224.tap` |
| BE `test:ci` lần 2 | **358/359**, trượt test sắp xếp tổng quan (AUD-12) | `evidence-run2-20261224.tap` |
| BE `test:check-report` (sau lần 1) | **Không đạt** | — |
| Playwright `test:e2e` | 44/44 | `reports/playwright` (cục bộ) |
| FE `lint`, `build`, `test:coverage` | Đạt, Vitest 157/157 | `edutrack/reports` (cục bộ) |
| Đo tải NFR-07 (node:test, 1 tiến trình) | **Trượt**, p95 2270 ms | `evidence-nfr07-node-20261224.tap` |
| k6 | Không chạy lại (máy không còn k6) | số liệu 23/12 |
| `npm audit` | BE 5 moderate; FE 2 high, 1 moderate; 0 critical | |

Run CI trên GitHub cho `3ca5ebe` (#40) xanh. Hai test trượt ở trên phụ thuộc thời điểm chạy nên CI có thể xanh lần này, đỏ lần sau.

### 1.2. Bộ test so với danh mục 526 test case

| Nội dung | Kết quả |
|---|---|
| Test tự động hiện có | 560 chạy mặc định (359 node:test, 157 Vitest, 44 Playwright), thêm 1 đo tải node:test và 2 cấu hình k6 |
| Test case trong danh mục khớp được với test hiện tại | 521 trên 524 (không tính 2 dòng k6) |
| Đã bị xóa hoặc thay thế | `FE-001`, `FE-002`, `FE-003` |
| Test chưa có trong danh mục | 40 |
| Đường dẫn `Source File:dòng` còn đúng | 433 đúng, 84 lệch dòng, 7 không tìm thấy bằng so chuỗi (4 tên sinh động `N-NFR-03..06` vẫn chạy; 3 test đã xóa) |
| Test case không gắn mã yêu cầu | 69 |
| Trùng ID hoặc trùng test | 0 |

Phân biệt khái niệm: **test case** là một dòng trong danh mục; **test** là một `it/test` được chạy (359 ở Backend); **suite** là một `describe` (19); **execution** là một lần chạy. TAP có 378 "điểm" (359 test và 19 suite).

Chênh lệch skipped: suite đo tải NFR-07 bị bỏ qua ở cấp suite. Tổng kết TAP ghi `skipped 0` vì chỉ đếm test; JUnit ghi 1 `<testcase><skipped>` nên có 360 testcase.

524 Pass / 2 Fail (23/12): hai Fail là `N-NFR-01` và `K6-01`. Con số này đúng cho lượt 23/12, **không còn là số hiện hành**.

`K6-01` và `K6-02` là một kịch bản ở hai cấu hình. `K6-02` dùng 3 tiến trình, cấu hình không triển khai được với mã hiện tại, nên không nên tính là một test case Pass.

### 1.3. Tính xác thực và giới hạn

- Theo tệp test: Unit 304 test case không mock, 75 có mock; API 63 dùng HTTP và MongoDB thật; Integration 19 thật; E2E 40 thật.
- Resend, Google, Cloudinary, Gemini không bao giờ được gọi thật (`tests/support/isolated-env.ts` chặn mọi kết nối ra ngoài).
- Coverage Frontend chỉ tính Vitest; Playwright không cộng vào.
- Cột "Actual Results" trong `chapter6-testcases-detailed.json` chỉ có 12 giá trị khác nhau cho 2160 bước, phần lớn là câu mẫu; "Step Details" là mã nguồn trích tự động. Không nên nộp như nhật ký thực thi thủ công.
- Assertion lệch đặc tả đã từng xảy ra: `BE-118`, `BE-202`, `BE-242` khẳng định hành vi sai SRS (đã sửa 23/12). Hôm nay thêm AUD-12. Chưa soát lại từng assertion của toàn bộ bộ test.
- 290 test case tự gắn kỹ thuật giá trị biên hoặc phân vùng không hợp lệ; 49 gắn bảng quyết định vai trò. Nhãn do danh mục tự khai, chưa kiểm từng ca.

### 1.4. Coverage

| Phạm vi (dòng) | Backend | Frontend |
|---|---|---|
| Toàn bộ `src` | 74,23% (26914/36260; 206 tệp) | 17,75% (2683/15112; 294 tệp) |
| Core theo định nghĩa hiện hành | **80,20%** (18024/22474; 72 tệp; nhánh 72,88%) | **86,87%** (2396/2758; 52 tệp; nhánh 70,47%) |
| Core mở rộng đề xuất | 78,43% (109 tệp: thêm repositories, realtime, middleware, scheduler, worker) | **24,68%** (114 tệp: thêm ViewModel) |

- Core Backend: `modules/*/{services,validations,validation,utils}`. Core Frontend: `models|utils` của phân hệ, `shared/models`, `httpClient.ts`, `*Storage.ts`, `translator.ts`, `floatingPopover.ts`. Danh sách từng tệp kèm lý do: `chapter6-core-coverage-scope.csv`.
- **49 và 47 tệp (23/12):** 47 là số tệp khớp quy tắc có dòng thực thi ở commit khi đó; 49 cộng thêm `shared/models/navigation.ts` và `toast.ts` không có dòng thực thi. Phần trăm không đổi. Hôm nay là 52 tệp do thêm 5 tệp mới.
- **ViewModel là rủi ro lớn nhất:** 62 tệp `viewmodels/` chứa luồng nghiệp vụ Frontend và Vitest phủ 0%. Nếu giảng viên coi ViewModel là core thì Frontend không đạt 70%.
- Core Backend dưới 70%: chủ yếu các service đồng bộ Google (30–69%), `note-image.service.ts` 46%, `avatar-migration.service.ts` 0%.

### 1.5. Yêu cầu

SRS Chương 3 có 79 User Story, 291 Acceptance Criteria, 10 NFR; bảng truy vết đủ 301 dòng, không thiếu, không thừa. 300 dòng khớp nguyên văn khi so tự động, 1 dòng cần soát tay. Liên kết hai chiều yêu cầu–test case nhất quán, trừ 3 tham chiếu `BR-02/03` (quy tắc nghiệp vụ, không nằm trong bảng).

| Trạng thái | 23/12 | Đề xuất 24/12 |
|---|---|---|
| Full | 76 | 75, thêm 7 đề xuất chờ duyệt |
| Partial | 208 | 197 |
| Missing | 17 | 16 |
| Không đạt hoặc cần quyết định | — | 4 |
| Kiểm chứng ở chương khác (NFR-08, NFR-10) | — | 2 |

Trong phần chưa Full: 68 thiếu test API/integration, 29 thiếu cả API và giao diện, 111 thiếu test giao diện, 4 cần tài khoản Google thử. 14 trong số "Missing" có thể kiểm ngay mà không cần dịch vụ ngoài (báo cáo trước nói phần lớn cần tài khoản ngoài là chưa đúng). `US-15.AC2`, `AC3`, `US-26.AC2` đang trỏ tới test đã xóa.

## 2. Điểm chưa nhất quán

1. Báo cáo cũ ghi 100% đạt ngoài NFR-07; hôm nay có 2 test chập chờn.
2. NFR-07 ghi Partial trong khi đo trượt.
3. `NFR-02` ghi Full dù webhook Google không theo đúng câu chữ.
4. Danh mục, đường dẫn dòng và coverage 23/12 không còn khớp mã hiện tại.
5. Thư mục `coverage-final/`, `playwright-report/` mà báo cáo cũ nhắc tới không còn trên đĩa; artifact CI chỉ giữ 14 ngày.

## 3. Công việc cần thực hiện

Xem `chapter6-final-testing-plan.md` (thứ tự P0–P3) và `chapter6-defect-review.csv` (26 mục).

## 4. Tiêu chí nghiệm thu

Xem bảng ở `chapter6-rubric-compliance.md`.

## 5. Quyết định cần nhóm phê duyệt

1. Định nghĩa core coverage Frontend: có tính ViewModel không (nên hỏi giảng viên).
2. Chính sách giả lập ở biên dịch vụ ngoài để tính Full.
3. Phương án NFR-07.
4. Mức độ của DEV-11 (đề xuất nâng), DEV-04 (đề xuất hạ), DEV-13.
5. Có bổ sung ngoại lệ webhook vào NFR-02 và làm rõ quy tắc 10 tệp mỗi tin không.

## 6. Cập nhật sau khi sửa lỗi và bổ sung test (24/12, trước khi commit)

Các mục 1–5 ghi hiện trạng trước khi sửa. Số liệu mới đo trên máy cục bộ trước khi đẩy lên nhánh `test/chapter6-acceptance`; kết quả CI xem ở Pull Request.

| Lệnh | Kết quả |
|---|---|
| BE `typecheck`, `typecheck:test`, `lint`, `build` | Đạt |
| BE `test:ci`, `test:check-report` | 429/429, không bỏ qua; đạt |
| Playwright `test:e2e` (2 worker) | 120/120 |
| FE `lint`, `build`, Vitest | Đạt (0 lỗi, 6 cảnh báo cũ); 157/157 |
| Core coverage dòng | BE 82,27% (18499/22487, nhánh 74,96%); FE 86,87%, không đổi |
| Toàn bộ `src` | BE 77,20%; FE 17,75% |

| Trạng thái yêu cầu | Số dòng |
|---|---|
| Full | 75 |
| Full, đề xuất chờ nhóm soát assertion | 141 |
| Partial | 76 |
| Missing | 3 (`US-21.AC2`, `US-47.AC2`, `US-56.AC2`) |
| Không đạt hoặc cần quyết định | 4 |
| Kiểm chứng ở chương khác | 2 |

- Test mới: 145 (`AT-API`, `AT-UI`), danh mục ở `../chapter6-acceptance-testcases.csv`; còn thiếu gì ghi theo từng dòng trong `chapter6-traceability-audit.csv`.
- Lỗi sản phẩm phát hiện và sửa: 10 (`DEV-14`..`DEV-23` trong `../chapter6-defect-log.csv`).
- Khi máy tải nặng, một số test giao diện canh thời gian chưa chắc và đã trượt ngẫu nhiên. Đã sửa bằng cách chờ đúng điều kiện, không tự chạy lại và không bỏ assertion. Cần theo dõi thêm qua CI.
- NFR-07 vẫn không đạt. `npm audit` và k6 không chạy lại.

Điểm đặc tả chưa khớp mã, cần nhóm quyết định (không sửa SRS, không gắn đạt):

1. `US-15.AC2`, `AC3`: bản sao bắt đầu hôm nay theo giờ của mục gốc, không giữ ngày gốc.
2. `US-17.AC3`: giao diện chỉ hỏi Xóa/Hủy, chiều xóa theo cài đặt ghi ngược, không cho chọn hai phương án.
3. `US-71`: "Sự kiện sắp tới" gồm cả mục đã qua trong khoảng thời gian đang chọn.
