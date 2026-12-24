# Chính sách bảo mật

## Phiên bản được hỗ trợ

Chỉ bản mới nhất trên nhánh `main` (đang triển khai) được sửa lỗi bảo mật.

## Cách báo cáo lỗ hổng

Vui lòng **không** mô tả lỗ hổng trong Issue, Pull Request hay nơi công khai khác.

1. Mở tab **Security** của repository và chọn **Report a vulnerability** để gửi báo cáo riêng cho nhóm.
2. Nếu không thấy nút này, tạo một Issue chỉ đề nghị được liên hệ riêng, không kèm chi tiết kỹ thuật.

Báo cáo nên có: mô tả và mức ảnh hưởng, các bước tái hiện, chức năng hoặc API liên quan, phiên bản hoặc commit, đề xuất khắc phục (nếu có).

Đây là đồ án sinh viên nên không có chương trình thưởng. Nhóm cố gắng xác nhận đã nhận báo cáo trong 7 ngày và thông báo khi đã sửa. Vui lòng chờ bản sửa được triển khai trước khi công bố.

## Phạm vi kiểm thử

- Chỉ thử trên bản chạy local của bạn, hoặc bằng tài khoản do chính bạn tạo.
- Không truy cập, sửa hay xóa dữ liệu của người khác.
- Không kiểm thử tải, tấn công từ chối dịch vụ, gửi thư rác hay quét tự động cường độ cao trên hệ thống thật.

## Biện pháp hiện có

- Mật khẩu và mã OTP được băm bằng bcrypt.
- Access token hết hạn sau 15 phút; refresh token lưu dạng băm; cả hai nằm trong cookie HttpOnly.
- Yêu cầu đăng nhập, đăng ký, đặt lại mật khẩu và làm mới phiên được kiểm tra CSRF token và giới hạn tần suất.
- Đăng nhập bằng mật khẩu bị tạm khóa sau 5 lần sai.
- Token đồng bộ Google Lịch được mã hóa AES-256-GCM trước khi lưu.
- HTTP header bảo vệ bằng Helmet; CORS chỉ cho phép các origin đã cấu hình.
- CI quét secret trong lịch sử commit (gitleaks) và chặn thư viện có lỗ hổng mức Critical (`npm audit`).

## Lưu ý khi triển khai

- Đặt `NODE_ENV=production` để không tạo tài khoản development và để cookie có cờ `Secure`.
- Dùng giá trị ngẫu nhiên, riêng biệt cho `JWT_ACCESS_SECRET` và `GOOGLE_TOKEN_ENCRYPTION_KEY`.
- Không commit file `.env`; nếu khóa bị lộ, thu hồi và tạo khóa mới ngay.
