# EduTrack Backend

REST API dùng Express, TypeScript và MongoDB.

## Cấu hình local

1. Sao chép `.env.example` thành `.env`.
2. Điền các biến:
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
3. Chạy `npm run dev`.

Không commit file `.env`.

API RESTful dùng base URL `/api/v1`.

## Tài khoản development

Khi `NODE_ENV=development`, server tạo hoặc cập nhật hai tài khoản:

- `user` / `User@123`
- `admin` / `Admin@123`

## Scripts

- `npm run dev`: chạy TypeScript watch mode.
- `npm run typecheck`: kiểm tra kiểu.
- `npm run build`: biên dịch vào `dist`.
- `npm start`: chạy bản production đã build.
- `npm run worker`: chạy Worker đồng bộ Google Lịch (khi `RUN_EMBEDDED_WORKER=false`); bản đã build dùng `npm run start:worker`.
- `npm run lint`: phân tích tĩnh bằng ESLint.
- `npm test`: chạy kiểm thử. Cần MongoDB, khai báo `EDUTRACK_TEST_MONGO_URI` (ví dụ `mongodb://127.0.0.1:27017`); mỗi file test tự tạo và xóa database `edutrack_test_*`.
- `npm run test:e2e`: kiểm thử Playwright, cần mã nguồn frontend (`EDUTRACK_TEST_FRONTEND_DIR`).
- `npm run holidays:validate`, `npm run holidays:sync`: kiểm tra và nạp dữ liệu ngày lễ.
