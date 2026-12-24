# Kiểm toán Git và quy trình triển khai EduTrack

Thời điểm kiểm tra: 24/12/2026. Chỉ đọc: `git fetch --prune`, GitHub REST API công khai và yêu cầu GET tới production. Không push, merge hay deploy.

## 1. Sự kiện đã xác minh

### 1.1. Nhánh và HEAD (sau khi fetch)

| Nhánh | Backend | Frontend | So với `origin/main` (main hơn / nhánh hơn) |
|---|---|---|---|
| `origin/main` | `3ca5ebe` (PR #84) | `49419b1` (PR #86) | — |
| `origin/develop` | `8e08801` | `b699072` | BE 3/0, FE 2/0 (chỉ là merge commit) |
| `origin/fix/team-reported-bugs` = `origin/test/automated-testing` | `0e19ea6` | `2fafe65` | BE 6/0, FE 4/0 |
| `origin/feature/cicd-audit` | `ea65d3f` | `2e06bba` | BE 29/0, FE 22/0 |
| `origin/feature/community-standards` | `a0b10b9` | `29222fc` | BE 3/1, FE 0/2 |

- Cây mã nguồn của `origin/main` và `origin/develop` giống hệt nhau ở cả hai repository (cùng tree SHA: BE `61352ed…`, FE `20126f2…`).
- Mọi nhánh local đều trùng upstream (không ahead, không behind). Hai thư mục làm việc của nhóm ở `develop`, sạch.
- Worktree phụ: `.worktrees/backend-cicd`, `.worktrees/frontend-cicd` (đang ở `feature/community-standards`).
- Thay đổi chưa vào `develop`: chỉ nhánh `feature/community-standards` (README, SECURITY, LICENSE, trường `license`). Không có thay đổi mã nghiệp vụ nào chưa tích hợp.
- Nguy cơ conflict: `git merge-tree` của `community-standards` vào `develop` thành công ở cả hai repository.
- `main` được bảo vệ (API trả `protected: true`); `develop` không được bảo vệ.

### 1.2. Vì sao báo cáo trước nói "ahead 4" nhưng Frontend chỉ liệt kê 3 commit

Báo cáo ngày 23/12 viết "4 commits ahead of remote **in each repo**". Câu này sai với Frontend:

- Backend: 4 commit (`1e54ca5`, `55522f0`, `792e957`, `9792d33`).
- Frontend: **3** commit. `git rev-list --count 2e06bba..d2ce3b2` = 3 (`12266aa`, `817e218`, `d2ce3b2`).

Không mất commit nào: Frontend không có commit Playwright/k6 vì hai phần này nằm ở Backend. Ngoài ra bảng "Môi trường" trong `chapter6-testing-execution.md` còn ghi "(commit CI/CD)" thay cho SHA (BE `9792d33`, FE `d2ce3b2`) và ghi nhánh `feature/cicd-audit`, trong khi các commit đó đã vào `main` qua nhánh khác.

### 1.3. Cặp phiên bản đang chạy

| Thành phần | Commit đang phục vụ | Minh chứng |
|---|---|---|
| Backend | `3ca5ebe` | `GET https://api.edutracksystem.site/api/v1/health` → `commitSha` = `3ca5ebe41b56…`, `database: connected` |
| Frontend | `49419b1` | `GET https://edutracksystem.site/version.json` → `49419b1fdf2e…` |

Cả hai trùng HEAD của `origin/main`.

### 1.4. Pipeline hiện tại

Nguồn: `.github/workflows/ci-cd.yml` của hai repository.

| Giai đoạn theo rubric | Backend | Frontend |
|---|---|---|
| Build | `npm run build` | `npm run build` |
| Lint / phân tích tĩnh | `lint`, `typecheck`, `typecheck:test` | `lint`, `tsc -b` trong build. Không có công cụ phân tích tĩnh riêng (SonarQube/CodeQL) và không đo trùng lặp mã |
| Test | node:test + coverage, Playwright (job riêng) | Vitest + coverage |
| Quét bảo mật | gitleaks toàn bộ lịch sử, `npm audit --audit-level=critical` | như Backend |
| Đóng gói Docker | đẩy image lên GHCR khi push `main` | như Backend |
| Triển khai | Render Deploy Hook | Render Deploy Hook |

- Trigger: PR vào `main`/`develop`; push `main`. Push vào `develop` không chạy CI.
- Deploy phụ thuộc: BE `needs: [ci, e2e, security, package]`; FE `needs: [ci, security, package]`.
- CI của Backend lấy Frontend ở nhánh cùng tên, nếu không có thì `vars.FRONTEND_TEST_REF || main`.
- Image Docker **không phải thứ được chạy trên production**: Render nhận deploy hook rồi tự build từ mã nguồn.
- Artifact CI (báo cáo test, coverage, Playwright) giữ 14 ngày.

### 1.5. Lịch sử chạy pipeline (GitHub Actions, toàn bộ lịch sử đến 24/12)

| Chỉ số | Backend `Backend CI/CD` | Frontend `Frontend CI/CD` |
|---|---|---|
| Số lần chạy | 40 | 48 |
| Success / Failure / Cancelled | 36 / 4 / 0 | 45 / 2 / 1 |
| Tỉ lệ xanh | 90,0% | 93,8% (95,7% nếu bỏ lần bị hủy) |
| Lần deploy thành công (job Deploy) | 12 | 17 |
| Khoảng thời gian | 02/12–24/12 | 02/12–24/12 |
| Từ khi tạo run đến khi deploy xong | 0,7–4 phút | 1–2,2 phút (trừ lần chạy lại #48) |

- Tỉ lệ xanh tính theo kết luận cuối của run. Run FE #48 thất bại ở lần 1 (đẩy Docker image bị GHCR từ chối) rồi thành công khi chạy lại; nếu tính theo lần thử thì thấp hơn.
- Run BE #37 (`f00f7b8`) thất bại ở bước test và bước đẩy image; `0e19ea6` sửa test khởi động Chrome, run #40 xanh toàn bộ.
- Có commit mỗi tuần ISO 48–52 ở cả hai repository (`git log origin/main` từ 23/11).
- Pipeline đủ 6 giai đoạn chỉ có từ khi nhánh CI/CD vào `main`; 10 lần deploy BE và phần lớn lần deploy FE trước 22/12 chạy pipeline 2 job (build và deploy).

### 1.6. Kiểm tra sau deploy

Đo thời lượng bước `Trigger Render Deploy Hook` từ API jobs:

| | Các lần deploy đến 17/12 | Từ 22/12 |
|---|---|---|
| Backend | 0–3 giây | 56 giây (`4a95b82`), 43 giây (`3ca5ebe`) |
| Frontend | 0–2 giây | 1 giây (`8b023b4`), 1 giây (`49419b1`) |

Suy ra từ thời lượng (chưa đọc được log vì cần đăng nhập): Backend **có** chờ đúng commit lên production (`HEALTHCHECK_URL` đã đặt); Frontend **bỏ qua** bước này (`SITE_URL` chưa đặt, script thoát ngay).

### 1.7. Staging, rollback, giám sát

- GitHub ghi 24 bản ghi deployment của Backend với môi trường dạng `develop - edutrack-backend PR #84`, URL `https://edutrack-backend-pr-84.onrender.com`, trạng thái success sau dưới 1 phút: Render đang tạo **preview environment cho mỗi Pull Request Backend**. Frontend không có bản ghi nào.
- Không có môi trường staging cố định nào được khai báo trong mã hay workflow.
- Rollback: không có workflow, script hay tài liệu nào (tìm trong `CONTRIBUTING.md`, `README.md`, `scripts/`).
- Phiên bản: không có git tag; `package.json` BE `1.0.0`, FE `0.0.0`; image gắn thẻ theo version và `sha-xxxxxxx`.
- Giám sát: có API health và trang "Sức khỏe hệ thống" trong quản trị; log dùng `console.*`, không có log tập trung; không thấy cấu hình cảnh báo hay giám sát uptime trong repository.
- Secret: `RENDER_DEPLOY_HOOK_URL` qua GitHub Secrets; gitleaks chạy trong CI.

## 2. Điểm chưa nhất quán

1. Báo cáo 23/12 ghi sai số commit Frontend (mục 1.2) và còn ô "(commit CI/CD)", "Các workflow mới chưa chạy trên GitHub" — nay đã chạy.
2. Frontend được coi là có kiểm tra sau deploy nhưng thực tế bị bỏ qua.
3. Pipeline đóng gói Docker nhưng production build từ mã nguồn, nên image không chứng minh được phiên bản đang chạy.
4. CI Backend có thể test với Frontend `main` trong khi thay đổi Frontend tương ứng chưa merge; thứ tự merge ảnh hưởng kết quả.
5. Tỉ lệ xanh Backend đúng bằng ngưỡng 90%: thêm một lần đỏ trong 9 lần chạy tiếp theo sẽ rơi xuống dưới.
6. Preview environment của Backend chưa rõ dùng database và khóa dịch vụ nào. Nếu dùng chung production, bộ lập lịch nhắc nhở và worker Google trong preview sẽ chạy trên dữ liệu thật.

## 3. Công việc cần thực hiện

| Mã | Việc | Người làm |
|---|---|---|
| G1 | Kiểm tra biến môi trường của Render preview; tắt preview hoặc trỏ sang database riêng | Nhóm (cần Render Dashboard) |
| G2 | Đặt biến `SITE_URL=https://edutracksystem.site` cho repository Frontend | Nhóm (GitHub Settings) |
| G3 | Lập môi trường staging (hoặc chính thức hóa preview) và job deploy staging khi merge vào `develop` | Cần quyết định |
| G4 | Viết quy trình rollback (Render "Rollback to this deploy" hoặc deploy hook kèm commit), diễn tập một lần và chụp minh chứng | Nhóm |
| G5 | Đánh git tag và GitHub Release cho mỗi bản lên production | Nhóm |
| G6 | Giám sát uptime và cảnh báo (ví dụ dịch vụ ping `/api/v1/health` kèm email), lưu log tập trung | Cần quyết định |
| G7 | Thêm phân tích tĩnh và đo trùng lặp (CodeQL hoặc SonarCloud, jscpd) | Cần quyết định |
| G8 | Tắt "Auto-Deploy" trên Render nếu đang bật, để chỉ pipeline xanh mới deploy | Nhóm kiểm tra |

### Trình tự tích hợp không ảnh hưởng bản đang chạy

1. Làm G1 và G8 trước (chỉ đổi cấu hình, không đổi mã).
2. Merge `feature/community-standards` vào `develop`: Frontend trước, Backend sau.
3. Mở PR `develop` → `main`: Frontend trước, chờ deploy và kiểm `version.json`; rồi Backend, chờ health trả đúng commit.
4. Các thay đổi Chương 6 tiếp theo đi nhánh riêng từ `develop`, theo cùng thứ tự.
5. Không đổi mã ứng dụng trong tuần bảo vệ ngoài bản sửa lỗi đã qua pipeline.

## 4. Tiêu chí nghiệm thu

- Health và `version.json` trả đúng SHA của `main` sau mỗi lần deploy, do pipeline tự kiểm (cả hai repository).
- Một lần deploy staging từ commit trong 15 phút, có URL.
- Một lần rollback diễn tập có ảnh và thời gian.
- Tỉ lệ xanh ≥ 90% ở cả hai repository tại thời điểm bảo vệ.
- Ảnh cấu hình giám sát và ít nhất một cảnh báo thử.

## 5. Quyết định cần nhóm phê duyệt

1. Dùng preview của Render làm staging, hay tạo cặp service staging cố định (BE + FE + database riêng)?
2. Giữ Render build từ mã nguồn hay chuyển sang chạy image GHCR?
3. Công cụ giám sát và phân tích tĩnh (ưu tiên gói miễn phí)?
4. Có bảo vệ nhánh `develop` và yêu cầu review PR không (liên quan TC2.4)?
