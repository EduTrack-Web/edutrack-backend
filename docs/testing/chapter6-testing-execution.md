# Kết quả thực thi kiểm thử EduTrack (bản cuối)

Ngày 23/12/2026 chạy lại toàn bộ sau khi sửa lỗi: 524 trên 526 test case đạt. Hai test không đạt đều thuộc NFR-07 khi API chạy một tiến trình; cùng kịch bản với ba tiến trình API thì đạt. Không còn test todo, bị bỏ qua hay chưa thực thi.

## 1. Kết quả theo tầng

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

E2E/UI gồm 11 test điều khiển Chrome qua DevTools Protocol (node:test) và 29 test Playwright. Non-functional gồm 12 test node:test và 2 lần chạy k6.

## 2. Các lần chạy cuối

| Lần chạy | Lệnh | Kết quả | Thời gian |
|---|---|---|---|
| Backend: Unit, Integration, API, E2E (Chrome), Non-functional, kèm coverage | npm run test:ci | 346 test: 346 Pass, 0 Fail, 0 Skipped, 0 Todo | 146,7 s |
| Kiểm tra báo cáo (chặn xanh giả) | npm run test:check-report | Đạt; đo tải NFR-07 được báo cáo riêng | — |
| Backend: đo tải NFR-07 bằng node:test (1 tiến trình) | EDUTRACK_RUN_PERF=1 npx tsx --test tests/nonfunctional/load.nonfunctional.test.ts | 1 Fail: p95 1.589 ms, 105 req/s, 0 lỗi | ≈ 60 s |
| Frontend: Vitest kèm coverage | npm run test:coverage | 148 test: 148 Pass | 5,9 s |
| Playwright E2E | npm run test:e2e | 29 test: 29 Pass, 0 flaky, 0 retry | 1,1 phút |
| k6 NFR-07 | npm run perf:nfr07 -- <nhãn> (INSTANCES=1 hoặc 3) | 6 lần chạy, xem mục 4 | ≈ 80 s/lần |
| Kiểm tra kiểu và lint | npm run typecheck, typecheck:test (BE); lint, build (FE) | Không lỗi | — |

Bộ Playwright được chạy lặp `--repeat-each=3` cho phân hệ trò chuyện (18/18 đạt) để kiểm tra độ ổn định của các test thời gian thực.

## 3. Lỗi đã sửa

13 sai lệch (DEV-01 đến DEV-13) đã sửa ở cả Backend và Frontend; mỗi lỗi có test hồi quy và các test todo trước đây nay là test bắt buộc. Chi tiết ở `chapter6-defect-log.csv`. DEV-13 được phát hiện trong đợt này nhờ Playwright: sửa bất kỳ nhiệm vụ nào đều trả 500.

## 4. NFR-07: k6 với 200 người dùng đồng thời

Kịch bản: tăng lên 200 người dùng ảo trong 15 giây, giữ 60 giây, giảm 5 giây. Mỗi người dùng gọi lần lượt tra cứu lịch (±15 ngày), danh sách ghi chú và thống kê tổng quan, nghỉ 0,5–1,5 giây giữa hai yêu cầu. Dữ liệu: 200 tài khoản, mỗi tài khoản 50 sự kiện (10% lặp hằng tuần) và 30 ghi chú. Ngưỡng: p95 từng nhóm API ≤ 500 ms và không có yêu cầu lỗi.

| Lần chạy | Cấu hình | Yêu cầu | Throughput (req/s) | Lỗi | p95 lịch (ms) | p95 ghi chú (ms) | p95 tổng quan (ms) | p95 chung (ms) | Ngưỡng |
|---|---|---|---|---|---|---|---|---|---|
| baseline | Mã gốc, 1 tiến trình API | 5.721 | 70,8 | 0,00% | 2.172 | 3.075 | 2.946 | 2.706 | KHÔNG ĐẠT |
| opt1 | + cache ngày lễ, Dashboard tải sự kiện 1 lần | 7.701 | 94,9 | 0,00% | 1.399 | 1.796 | 1.409 | 1.588 | KHÔNG ĐẠT |
| opt2 | + Ghi chú tính quyền chia sẻ 1 lần | 8.115 | 100,3 | 0,00% | 1.095 | 1.491 | 1.241 | 1.302 | KHÔNG ĐẠT |
| opt2-x1 | Mã tối ưu, 1 tiến trình (chạy lại) | 8.063 | 99,3 | 0,00% | 1.061 | 1.382 | 1.141 | 1.213 | KHÔNG ĐẠT |
| baseline-x3 | Mã gốc, 3 tiến trình API | 10.054 | 123,8 | 0,00% | 675 | 928 | 878 | 849 | KHÔNG ĐẠT |
| opt2-x3 | Mã tối ưu, 3 tiến trình API | 13.272 | 163,6 | 0,00% | 141 | 185 | 165 | 168 | ĐẠT |

**Nguyên nhân p95 ban đầu (2.857 ms với node:test, 2.706 ms với k6)** (CPU profile của tiến trình API khi chịu tải và đếm truy vấn cho từng API):
- Tiến trình Node chỉ rảnh 12,7% thời gian: API bị giới hạn bởi CPU của một luồng, phần lớn trong MongoDB driver, Mongoose và BSON (≈ 42%).
- `/dashboard/stats` chạy 30 truy vấn mỗi yêu cầu: tải toàn bộ lịch hai lần (sự kiện sắp tới và hạn chót) và kiểm tra tài khoản ba lần.
- `/notes` chạy 17 truy vấn: quyền chia sẻ được tính hai lần bằng cùng các truy vấn.
- Ngày lễ âm lịch được tính lại ở mỗi yêu cầu (≈ 7,9% CPU).

**Tối ưu đã làm:** lưu đệm ngày lễ theo năm; Dashboard dùng chung một lần tải sự kiện và một lần kiểm tra tài khoản (30 → 20 truy vấn); danh sách ghi chú tính quyền chia sẻ một lần (17 → 11 truy vấn). Kết quả với một tiến trình: p95 chung 2.706 → 1.213 ms, throughput 70,8 → 99,3 req/s. Toàn bộ test hồi quy vẫn đạt.

**Kết luận:** chỉ tối ưu mã thì một tiến trình vẫn không đạt. Chỉ tăng lên 3 tiến trình với mã gốc cũng không đạt (p95 849 ms). Kết hợp mã đã tối ưu với 3 tiến trình API thì đạt (p95 168 ms, 163,6 req/s, 0 lỗi). Đây là đo trên máy cá nhân (MongoDB, k6 và API cùng một máy), không phải production. Muốn chạy nhiều tiến trình khi triển khai, Socket.IO cần adapter dùng chung (ví dụ Redis) và sticky session. Việc này chưa làm và cần nhóm quyết định.

## 5. Độ phủ mã nguồn

Phạm vi đo giữ nguyên như các báo cáo trước. Toàn bộ mã nguồn gồm mọi tệp `src` (Backend 199 tệp, nay thêm 1 tệp; Frontend 289 tệp). Logic nghiệp vụ Backend là `src/modules/*/{services,validations,validation,utils}/*.ts` (68 tệp). Logic nghiệp vụ Frontend là 49 tệp: models/utils của các mô-đun có dòng thực thi, `shared/models`, `httpClient.ts`, các tệp `*Storage.ts`, `translator.ts` và `floatingPopover.ts`.

| Phạm vi | Trước Chương 6 (387 test) | Sau đợt 1 | Cuối cùng |
|---|---|---|---|
| Backend – toàn bộ (dòng) | 59,99% (21.424/35.713) | 73,70% (26.321/35.713) | 73,73% (26.405/35.813) |
| Backend – logic nghiệp vụ (dòng) | 75,64% (16.613/21.963) | 79,89% (17.547/21.963) | 79,92% (17.643/22.077) |
| Backend – toàn bộ (nhánh / hàm) | 63,97% / 67,75% | 71,46% / 78,00% | 71,85% (4.615/6.423) / 78,09% (385/493) |
| Frontend – toàn bộ (dòng) | 17,86% (2.644/14.802) | 17,86% (2.644/14.802) | 17,87% (2.648/14.812) |
| Frontend – logic nghiệp vụ (dòng) | 87,05% (2.359/2.710) | 87,05% (2.359/2.710) | 87,10% (2.363/2.713) |
| Frontend – logic nghiệp vụ (nhánh / hàm) | 70,19% / 90,96% | 70,19% / 90,96% | 70,41% (1.411/2.004) / 90,96% (352/387) |

Coverage Frontend chỉ tính Vitest. 40 test E2E chạy trên frontend đã build trong trình duyệt nên không được ghi vào số liệu này. Coverage Backend có tính các test chạy trong tiến trình kiểm thử, kể cả API thật. Báo cáo chi tiết: `coverage-final/backend` và `coverage-final/frontend` (HTML, `lcov.info`, `coverage-summary.json`). Đường dẫn bằng chứng trong các báo cáo tính từ thư mục chứa báo cáo; coverage HTML và báo cáo Playwright HTML là artifact của CI, không commit vào repository.

Thư mục coverage nền cũ `docs/coverage/` không còn trên đĩa khi lập báo cáo này (bị xóa lúc 20:58 ngày 23/12, ngoài các lệnh của đợt kiểm thử này); số liệu nền lấy từ `chapter6-coverage-final.md`.

## 6. Môi trường

| Thành phần | Giá trị |
|---|---|
| Máy | AMD Ryzen 5 5500U (12 luồng), 15,3 GB RAM, Windows 11 Pro |
| Runtime | Node.js 24.14.0 (CI dùng Node 22), tsx 4.23, Vitest 5, c8 12 |
| E2E | Playwright 1.66.1 với Chromium headless shell 161; Chrome 159 cho bộ node:test |
| Tải | k6 v2.4.0 |
| CSDL | MongoDB 8.2.7 cục bộ; database `edutrack_test_*` riêng, tự xóa; sau mọi lần chạy chỉ còn các database có sẵn |
| Dịch vụ ngoài | Không gọi Resend, Google, Cloudinary, AI thật; email bị chặn và ghi lại cục bộ |
| Nhánh | `feature/cicd-audit` ở cả hai repository |
| Commit | edutrack-backend: 1e54ca5 (bộ test), 55522f0 (sửa lỗi), 792e957 (Playwright, k6, tối ưu NFR-07), (commit CI/CD) (CI/CD và báo cáo). edutrack-frontend: 12266aa (bộ test), 817e218 (sửa lỗi), (commit CI/CD) (CI/CD) |

## 7. CI/CD

- Workflow Backend có MongoDB 8 dạng service container. Bước test đặt `EDUTRACK_REQUIRE_FULL_SUITE=1`: thiếu MongoDB, frontend hoặc Chrome thì test lỗi thay vì bị bỏ qua.
- `npm run test:check-report` đọc báo cáo TAP và thất bại nếu có test bị bỏ qua hoặc còn todo, trừ test đo tải được báo cáo riêng.
- Job Playwright chạy độc lập. Deploy chỉ chạy khi cả hai job đạt.
- Artifact: báo cáo node:test (TAP, JUnit), coverage Backend, báo cáo Playwright (HTML, JSON, JUnit, trace và ảnh khi lỗi). Frontend tải lên JUnit và coverage của Vitest.
- k6 chạy thủ công qua workflow `perf-nfr07.yml` trên runner với MongoDB cô lập, không trỏ tới production.
- Không có secret mới; repository frontend công khai nên CI backend lấy được mã frontend mà không cần token. Các workflow mới chưa chạy trên GitHub vì chưa push.

## 8. Lệnh chạy lại

```bash
# Backend (Git Bash), MongoDB đang chạy ở 27017
export EDUTRACK_TEST_MONGO_URI=mongodb://127.0.0.1:27017
export EDUTRACK_TEST_FRONTEND_DIR=../frontend-cicd/edutrack
npm run test:ci && npm run test:check-report     # toàn bộ node:test + coverage
npm run test:e2e                                  # Playwright, báo cáo ở reports/playwright
EDUTRACK_RUN_PERF=1 npx tsx --test tests/nonfunctional/load.nonfunctional.test.ts
INSTANCES=3 npm run perf:nfr07 -- ten-lan-chay    # k6, báo cáo ở reports/k6
npx tsx perf/query-count.ts                       # đếm truy vấn mỗi API

# Frontend
npm run test:coverage                             # Vitest + coverage, báo cáo ở reports/
```

## 9. Giới hạn

- NFR-07 mới đo trên máy cá nhân; cấu hình nhiều tiến trình chưa được triển khai.
- Chưa kiểm với Google, Cloudinary, Resend và AI thật; các tiêu chí phụ thuộc vào chúng tối đa ở mức Partial.
- Workflow CI mới chỉ được kiểm bằng cách chạy cùng lệnh trên máy cục bộ.
- NFR-08 cần thực nghiệm với người dùng thật, không tự động hóa được.
