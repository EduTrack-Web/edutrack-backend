# Đối chiếu Rubric TC2.5 và TC2.6

Nguồn: Rubric_Do_An_Mon_Hoc_CNPM_v2, ngày đối chiếu 24/12/2026. Đây là tự đánh giá của nhóm, không phải điểm.

## 1. Sự kiện đã xác minh

Số liệu và minh chứng chi tiết ở `chapter6-release-readiness-audit.md` và `chapter6-git-and-deployment-audit.md`.

## 2. Điểm chưa nhất quán

- "100% test pass" chỉ đúng với run CI `3ca5ebe`, không đúng với hai lượt chạy cục bộ cùng mã.
- "Coverage core ≥ 70%" phụ thuộc định nghĩa core Frontend.
- "Commit đến staging ≤ 15 phút" chưa đo được vì chưa có staging chính thức.

## 3. Công việc cần thực hiện và 4. Tiêu chí nghiệm thu

Gộp vào hai cột cuối của bảng dưới.

## 5. Quyết định cần nhóm phê duyệt

Core Frontend; dùng Render preview làm staging; công cụ giám sát; phương án NFR-07.

## TC2.5 — Mức 5

| Điều kiện | Trạng thái | Minh chứng | Việc còn lại | Nghiệm thu khi |
|---|---|---|---|---|
| Test plan rõ ràng | **Chưa** | Không có tài liệu test plan được duyệt; `chapter6-final-testing-plan.md` là bản đề xuất | Duyệt và đưa vào báo cáo | Kế hoạch có phạm vi, tầng, môi trường, tiêu chí vào/ra, người phụ trách |
| ≥ 4 tầng test | Đạt | Unit, Integration, API, E2E, Non-functional | — | — |
| Coverage dòng module core ≥ 70% có báo cáo | **Đạt có điều kiện** | BE 80,20%, FE 86,87% theo định nghĩa hiện hành; 24,68% nếu tính ViewModel | Chốt định nghĩa; test ViewModel; lưu báo cáo coverage lâu dài | Định nghĩa được giảng viên đồng ý, báo cáo HTML đính kèm |
| ≥ 70% test case tự động | Đạt | Toàn bộ 526 test case là tự động | Ca thủ công (NFR-08, Google thật) phải ghi vào danh mục, tỉ lệ vẫn > 70% | Danh mục cập nhật |
| 100% pass ở lần CI cuối | **Chưa bảo đảm** | CI #40 xanh; cục bộ 358/359 hai lượt; NFR-07 trượt | Sửa AUD-01, AUD-12; xử lý NFR-07 | 3 run CI liên tiếp xanh và đo tải đạt, hoặc NFR-07 được ghi rõ là không đạt |
| 0 lỗi Critical/Blocker mở | Đạt theo phân loại hiện tại | Không mục nào Critical còn mở; PERF-01 High còn mở; AUD-08 chưa xác minh | Kiểm tra AUD-08 | Danh sách defect được nhóm ký duyệt |
| Bug tracker có vòng đời và test hồi quy | **Chưa** | Có test hồi quy và CSV; GitHub Issues: 0 | Tạo issue cho DEV, PERF, AUD | Mỗi lỗi có trạng thái, người xử lý, commit, test |
| Test case truy vết tới AC, gồm ca âm và biên | **Một phần** | 301 dòng đủ ID; 75 Full, 197 Partial, 16 Missing; 69 test case chưa gắn yêu cầu | Bổ sung theo `chapter6-traceability-audit.csv`, cập nhật danh mục | Không còn Missing trong phạm vi Chương 6; mọi test case có mã yêu cầu hoặc lý do |

## TC2.6 — Mức 5

| Điều kiện | Trạng thái | Minh chứng | Việc còn lại | Nghiệm thu khi |
|---|---|---|---|---|
| Pipeline ≥ 6 giai đoạn | Đạt | build, lint/typecheck, test, gitleaks + npm audit, Docker, deploy | Nên thêm phân tích tĩnh; image chưa được dùng để deploy | Ảnh run đủ job |
| Tỉ lệ build xanh ≥ 90% | **Đạt sát ngưỡng** | BE 90,0% (36/40), FE 93,8% (45/48) | Giữ xanh, sửa test chập chờn | ≥ 90% lúc bảo vệ |
| ≥ 10 lần deploy tự động, trải theo tiến độ | Đạt | BE 12, FE 17; 02/12–24/12 | — | Ảnh lịch sử Actions |
| Commit đến staging ≤ 15 phút | **Chưa** | Không có staging chính thức; commit tới production ≤ 4 phút; preview BE dưới 1 phút | Lập staging (G1, G3) | Một lần đo có ảnh |
| Secret qua cơ chế nền tảng | Đạt | GitHub Secrets, gitleaks trong CI | — | — |
| Đánh phiên bản và rollback | **Chưa** | Không có tag; không có quy trình rollback | G4, G5 | Tag, release, biên bản diễn tập |
| Giám sát sau deploy: health check, log tập trung, cảnh báo | **Một phần** | API health; BE có kiểm commit sau deploy; FE bỏ qua; không log tập trung, không cảnh báo | G2, G6 | Ảnh dashboard và một cảnh báo thử |

## Vị trí hiện tại (ước lượng)

Cả hai tiêu chí đang đáp ứng các điều kiện **Mức 4** nêu trong rubric (TC2.5: ≥ 2 tầng, coverage ≥ 50%, ≥ 50% tự động, ≥ 95% pass, ≤ 1 lỗi Critical; TC2.6: ≥ 4 giai đoạn, ≥ 80% xanh, ≥ 5 deploy, ≤ 30 phút, có health check). Chưa đủ minh chứng cho Mức 5. Không rơi vào điều kiện chặn G5 hay G6.

## Cập nhật sau khi sửa lỗi và bổ sung test (24/12, trước khi commit)

| Điều kiện TC2.5 | Trạng thái mới | Còn thiếu |
|---|---|---|
| 100% pass ở lần CI cuối | Cục bộ đạt: 429 node:test, 157 Vitest, 120 Playwright | Commit, push và có run CI xanh |
| Coverage core ≥ 70% | Đạt có điều kiện: BE 82,27%, FE 86,87% | Định nghĩa core Frontend; 24,67% nếu tính ViewModel |
| Truy vết tới AC | 216/301 Full (141 chờ soát), 76 Partial, 3 Missing | Soát assertion, bổ sung phần Partial |
| 0 lỗi Critical/Blocker mở | Không có; `PERF-01` High còn mở | Quyết định NFR-07 |
| Bug tracker có vòng đời và test hồi quy | Chưa: lỗi đã có test hồi quy và CSV | Tạo GitHub Issues |

TC2.6 không đổi. Nhóm chỉ dùng hai môi trường dev và test, `main` là production, nên điều kiện "commit đến staging ≤ 15 phút" chưa có minh chứng staging.
