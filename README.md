# EduTrack Backend

[![CI/CD](https://github.com/EduTrack-Web/edutrack-backend/actions/workflows/ci-cd.yml/badge.svg?branch=main)](https://github.com/EduTrack-Web/edutrack-backend/actions/workflows/ci-cd.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

REST API và máy chủ thời gian thực của **EduTrack**, ứng dụng web giúp sinh viên quản lý lịch học, công việc, ghi chú và trao đổi với bạn bè. Đây là đồ án Tiểu luận chuyên ngành của nhóm EduTrack.

- Website: https://edutracksystem.site
- Giao diện web: [edutrack-frontend](https://github.com/EduTrack-Web/edutrack-frontend)

## Chức năng

| Module | Nội dung |
| --- | --- |
| Tài khoản và xác thực | Đăng ký xác minh OTP, đăng nhập bằng tên đăng nhập, email hoặc Google, xác thực hai bước, quên mật khẩu, hồ sơ, xóa tài khoản kèm bàn giao dữ liệu dùng chung |
| Lịch | Sự kiện lặp, khách mời, chia sẻ lịch, nhập/xuất ICS, đồng bộ Google Lịch, âm lịch, ngày lễ Việt Nam, tạo lịch bằng trợ lý AI (Gemini) |
| Ghi chú | Soạn thảo định dạng, thẻ, chia sẻ, bình luận, thùng rác 30 ngày, liên kết với sự kiện |
| Trò chuyện | Kết bạn, chat riêng và nhóm, bình chọn, ghim, tệp đính kèm, báo cáo vi phạm |
| Thông báo | Thông báo thời gian thực qua Socket.IO |
| Thống kê | Tổng quan học tập và công việc |
| Quản trị | Quản lý người dùng, xử lý báo cáo, thống kê hệ thống |

## Công nghệ

Node.js 22, Express 5, TypeScript, MongoDB (Mongoose), Socket.IO, JSON Web Token, Cloudinary, Resend, Google OAuth và Calendar API, Gemini API.

## Cấu trúc thư mục

```
src/
  config/     cấu hình và biến môi trường
  modules/    nghiệp vụ, mỗi module gồm routes, controllers, services, repositories
  shared/     middleware và tiện ích dùng chung
  jobs/       tác vụ chạy độc lập
tests/        kiểm thử unit, integration, API, E2E, phi chức năng
e2e/          kiểm thử Playwright
perf/         kiểm thử hiệu năng k6
docs/testing/ tài liệu kiểm thử
```

## Chạy local

Cần Node.js 22 và MongoDB.

1. `npm ci`
2. Sao chép `.env.example` thành `.env` rồi điền các biến:
   - `PORT`: cổng máy chủ, mặc định 8888.
   - `MONGODB_URI`: chuỗi kết nối MongoDB.
   - `CLIENT_ORIGINS`: các origin frontend, phân tách bằng dấu phẩy.
   - `FRONTEND_URL`: URL frontend dùng cho OAuth redirect.
   - `JWT_ACCESS_SECRET`: chuỗi ngẫu nhiên dài dùng ký access token.
   - `RESEND_API_KEY`: API key bí mật của Resend, chỉ cấu hình ở backend.
   - `RESEND_FROM_EMAIL`: địa chỉ người gửi thuộc domain đã xác minh trên Resend.
   - `RESEND_FROM_NAME`: tên người gửi hiển thị, mặc định là `EduTrack`.
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: thông tin OAuth Web Application.
   - `GOOGLE_CALLBACK_URL`: callback đã khai báo trong Google Cloud Console.
   - `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_CALLBACK_URL`: OAuth riêng cho đồng bộ Google Lịch.
   - `GOOGLE_TOKEN_ENCRYPTION_KEY`: khóa mã hóa token Google trước khi lưu.
   - `GOOGLE_CALENDAR_WEBHOOK_URL`: URL công khai để Google báo thay đổi (để trống khi chạy local).
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: lưu ảnh và tệp đính kèm.
   - `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS`: trợ lý AI.
   - `RUN_EMBEDDED_WORKER`: đặt `false` khi chạy Worker đồng bộ thành tiến trình riêng.
   - `HOLIDAY_DATA_BASE_URL`: nơi đọc dữ liệu ngày lễ mới nhất; để trống giá trị để tắt, không khai báo thì dùng nhánh `main`.
3. `npm run dev`

API dùng base URL `/api/v1`; kiểm tra trạng thái tại `/api/v1/health`. Không commit file `.env`.

### Tài khoản development

Khi `NODE_ENV=development`, server tạo hoặc cập nhật hai tài khoản chỉ dùng để phát triển:

- `user` / `User@123`
- `admin` / `Admin@123`

Môi trường triển khai phải đặt `NODE_ENV=production`.

## Scripts

- `npm run dev`: chạy TypeScript watch mode.
- `npm run lint`: phân tích tĩnh bằng ESLint.
- `npm run typecheck`, `npm run typecheck:test`: kiểm tra kiểu mã nguồn và kiểm thử.
- `npm run build`: biên dịch vào `dist`.
- `npm start`: chạy bản production đã build.
- `npm run worker`: chạy Worker đồng bộ Google Lịch (khi `RUN_EMBEDDED_WORKER=false`); bản đã build dùng `npm run start:worker`.
- `npm test`: chạy kiểm thử. Cần MongoDB, khai báo `EDUTRACK_TEST_MONGO_URI` (ví dụ `mongodb://127.0.0.1:27017`); mỗi file test tự tạo và xóa database `edutrack_test_*`.
- `npm run test:e2e`: kiểm thử Playwright, cần mã nguồn frontend (`EDUTRACK_TEST_FRONTEND_DIR`).
- `npm run perf:nfr07`: kiểm thử hiệu năng bằng k6, chỉ chạy trên môi trường thử.
- `npm run holidays:validate`, `npm run holidays:sync`: kiểm tra và nạp dữ liệu ngày lễ.

## CI/CD

GitHub Actions chạy khi mở Pull Request vào `develop`, `main` và khi push lên `main`: lint, typecheck, build, kiểm thử kèm độ phủ, Playwright, quét secret (gitleaks), `npm audit` và build Docker image. Chỉ `main` mới đẩy image lên GitHub Container Registry và triển khai lên Render.

## Đóng góp và bảo mật

Quy trình đóng góp: [CONTRIBUTING.md](CONTRIBUTING.md). Báo lỗ hổng bảo mật: [SECURITY.md](SECURITY.md).

## Nhóm thực hiện

- Phạm Thị Tuyết Minh
- Cáp Thanh Nhàn

## Giấy phép

Phát hành theo [giấy phép MIT](LICENSE).
