# Đóng góp cho EduTrack Backend

## Nhánh
- `main`: bản đang triển khai. `develop`: nhánh tích hợp.
- Tạo nhánh từ `develop`: `feature/<mô-tả>`, `fix/<mô-tả>`, `test/<mô-tả>`.

## Commit
Theo dạng Conventional Commits, viết bằng tiếng Anh: `feat(calendar): ...`, `fix(chat): ...`, `test: ...`, `docs: ...`, `ci: ...`, `chore: ...`.

## Trước khi mở Pull Request
- `npm run lint`
- `npm run typecheck` và `npm run typecheck:test`
- `npm test`
- `npm run build`

## Pull Request
- Mở vào `develop`; chỉ `develop` được mở vào `main`.
- Cần CI đạt và một thành viên khác duyệt.
- Mô tả thay đổi, cách kiểm tra và ảnh chụp nếu đổi giao diện.
- Thay đổi liên quan cả hai repo: gộp frontend trước, vì CI của backend kiểm thử với frontend trên `main`.

## Bảo mật
Không commit `.env`, khóa API, token hay mật khẩu thật. Không chạy kiểm thử tải hoặc xóa dữ liệu trên hệ thống thật.
