# Nội dung GitHub Issue cho các lỗi đã phát hiện

Tạo issue ở repository có tệp được sửa, dán phần tương ứng, gắn nhãn `bug` và nhãn mức độ. Ngày trên GitHub là ngày tạo thật; ngày phát hiện ghi trong nội dung. Giữ issue ở trạng thái mở, chỉ đóng sau khi merge và kiểm lại trên bản đã triển khai.

## [DEV-14] Nhập tệp .ics gần 1 MB bị lỗi 500

- **Mức độ:** Medium · **Ưu tiên:** P2
- **Yêu cầu:** US-30.AC1
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Mở lịch > Nhập .ics > chọn tệp hợp lệ khoảng 1 MB
- **Mong đợi:** Tệp tới 1 MB nhập được; lớn hơn thì báo rõ lý do
- **Thực tế:** Tệp .ics gần 1 MB trả lỗi 500
- **Nguyên nhân:** Giới hạn thân yêu cầu JSON của máy chủ thấp hơn mức 1 MB mà chức năng nhập .ics cho phép
- **Sửa:** Tệp tới 1 MB nhập được; quá 1 MB trả 413 ICS_TOO_LARGE kèm thông báo vi/en (`edutrack-backend c001a8d`)
- **Test hồi quy:** AT-API-044
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-15] JSON sai cú pháp hoặc quá lớn trả lỗi 500

- **Mức độ:** Low · **Ưu tiên:** P3
- **Yêu cầu:** NFR-03
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Gửi POST /api/v1/auth/sessions với JSON thiếu dấu đóng, hoặc thân 1,1 MB
- **Mong đợi:** Trả lỗi 400 hoặc 413, không phải 500
- **Thực tế:** JSON sai cú pháp hoặc quá lớn trả 500
- **Nguyên nhân:** Lỗi của bộ phân tích thân yêu cầu rơi vào nhánh lỗi không xác định
- **Sửa:** Trả 400 INVALID_JSON hoặc 413 PAYLOAD_TOO_LARGE (`edutrack-backend c001a8d`)
- **Test hồi quy:** AT-API-046
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-16] Xóa lịch để lại liên kết ghi chú – sự kiện

- **Mức độ:** Medium · **Ưu tiên:** P2
- **Yêu cầu:** US-39.AC5
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Liên kết ghi chú với một sự kiện > xóa lịch chứa sự kiện đó > xem các liên kết của ghi chú
- **Mong đợi:** Liên kết của sự kiện đã xóa được dọn
- **Thực tế:** Còn liên kết mồ côi sau khi xóa lịch
- **Nguyên nhân:** Xóa lịch xóa sự kiện nhưng không xóa liên kết ghi chú–sự kiện (AUD-02)
- **Sửa:** Liên kết của sự kiện bị xóa được dọn, liên kết khác giữ nguyên (`edutrack-backend c001a8d`)
- **Test hồi quy:** AT-API-045
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-17] Hộp thoại xóa lịch nói sai rằng sự kiện được giữ lại

- **Mức độ:** High · **Ưu tiên:** P1
- **Yêu cầu:** US-27.AC3
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Mở lịch > Chỉnh sửa lịch có sự kiện > Xóa vĩnh viễn lịch > đọc hộp thoại xác nhận
- **Mong đợi:** Hộp thoại nói đúng: sự kiện trong lịch cũng bị xóa
- **Thực tế:** Người dùng bị thông tin sai trước thao tác xóa không hoàn tác được
- **Nguyên nhân:** Câu xác nhận xóa lịch nói sự kiện được giữ lại trong khi máy chủ xóa chúng
- **Sửa:** Hộp thoại nói rõ sự kiện bên trong cũng bị xóa (`edutrack-frontend 8068f59`)
- **Test hồi quy:** AT-UI-010
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-18] Sửa được nội dung tin nhắn bình chọn

- **Mức độ:** Medium · **Ưu tiên:** P2
- **Yêu cầu:** US-59.AC3
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Tạo bình chọn trong nhóm > gọi PATCH sửa nội dung tin nhắn đó
- **Mong đợi:** Máy chủ từ chối, bình chọn không đổi
- **Thực tế:** Sửa được nội dung tin bình chọn
- **Nguyên nhân:** Máy chủ không chặn sửa tin nhắn chứa bình chọn
- **Sửa:** Trả 409 CHAT_POLL_NOT_EDITABLE (`edutrack-backend c001a8d`)
- **Test hồi quy:** AT-API-055
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-19] Khách đã từ chối không mở lại được sự kiện từ thông báo

- **Mức độ:** Medium · **Ưu tiên:** P2
- **Yêu cầu:** US-33.AC2
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Từ chối lời mời sự kiện > mở chuông thông báo > bấm lại lời mời
- **Mong đợi:** Mở chi tiết sự kiện và có nút Tham gia lại
- **Thực tế:** Người đã từ chối không mở lại được sự kiện để tham gia
- **Nguyên nhân:** Bấm thông báo lời mời không điều hướng tới sự kiện
- **Sửa:** Thông báo mở đúng chi tiết sự kiện (`edutrack-frontend 8068f59`)
- **Test hồi quy:** AT-UI-024
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-20] Lưu ghi chú thiếu nội dung trả lỗi 500

- **Mức độ:** Low · **Ưu tiên:** P3
- **Yêu cầu:** US-35.AC3
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Gọi PATCH /api/v1/notes/:id chỉ có title, không có content
- **Mong đợi:** Trả 422 kèm lỗi trường
- **Thực tế:** PATCH thiếu nội dung trả 500
- **Nguyên nhân:** Kiểm tra kích thước nội dung ghi chú không xử lý trường hợp thiếu nội dung
- **Sửa:** Trả 422 (`edutrack-backend 35a2160`)
- **Test hồi quy:** AT-API-066
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-21] Bình chọn không hiện phần trăm

- **Mức độ:** Low · **Ưu tiên:** P3
- **Yêu cầu:** US-65.AC1
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Tạo bình chọn > một thành viên bỏ phiếu > xem kết quả
- **Mong đợi:** Hiện số lượt và phần trăm (US-65.AC1)
- **Thực tế:** Không có phần trăm
- **Nguyên nhân:** Giao diện bình chọn chỉ hiện số lượt, thiếu phần trăm
- **Sửa:** Hiện số lượt và phần trăm, cập nhật tức thời (`edutrack-frontend 8068f59`)
- **Test hồi quy:** AT-UI-044
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-22] Tin nhắn dài làm menu thao tác đóng ngay ở 1280 px

- **Mức độ:** Medium · **Ưu tiên:** P2
- **Yêu cầu:** NFR-09; US-70.AC1
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Cửa sổ 1280 px > mở nhóm có tin nhắn chứa chuỗi dài không khoảng trắng > bấm nút ba chấm
- **Mong đợi:** Menu mở và giữ nguyên
- **Thực tế:** Ở 1280 px bấm nút thao tác thì khung cuộn và menu đóng ngay
- **Nguyên nhân:** Bong bóng tin nhắn không co được nên chuỗi dài làm khung chat tràn ngang
- **Sửa:** Không tràn ngang, menu mở bình thường (`edutrack-frontend 8068f59`)
- **Test hồi quy:** AT-UI-050
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-23] Tiêu đề tháng của lịch bị cắt ở 1280 px

- **Mức độ:** Low · **Ưu tiên:** P3
- **Yêu cầu:** NFR-09
- **Môi trường, phiên bản:** Cục bộ, trình duyệt Chromium và MongoDB kiểm thử; mã BE 8e08801, FE b699072 (24/12/2026)
- **Bước tái hiện:** Cửa sổ 1280 px > mở Lịch trình ở chế độ Tháng
- **Mong đợi:** Tiêu đề "Tháng 12 Năm 2026" hiện đủ
- **Thực tế:** Ở 1280 px tiêu đề tháng chỉ còn chữ "T"
- **Nguyên nhân:** Nhóm tiêu đề lịch được phép co về 0 khi thanh công cụ rộng
- **Sửa:** Tiêu đề hiện đủ, thanh công cụ xuống dòng (`edutrack-frontend 8068f59`)
- **Test hồi quy:** AT-UI-034
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026

## [DEV-24] Dán nội dung từ Word hoặc Claude vào ghi chú thì không lưu được (422)

- **Mức độ:** High · **Ưu tiên:** P1
- **Yêu cầu:** US-36.AC1; US-36.AC2; US-36.AC4
- **Môi trường, phiên bản:** Production: BE 3ca5ebe, FE 49419b1 (nhóm báo 25/12/2026); tái hiện cục bộ trên BE 8e08801, FE b699072
- **Bước tái hiện:** Tạo hoặc mở ghi chú > sao chép văn bản có định dạng từ Word hoặc báo cáo Claude > Ctrl+V vào vùng soạn thảo > chờ tự lưu hoặc bấm Lưu
- **Mong đợi:** Ghi chú lưu được, nội dung còn nguyên sau khi tải lại
- **Thực tế:** PATCH /api/v1/notes/:id trả 422 "Nội dung ghi chú không đúng định dạng được hỗ trợ."; giao diện báo "Lưu thất bại – sẽ thử lại"; tải lại trang thì mất nội dung chưa lưu
- **Nguyên nhân:** Schema của trình soạn thảo rộng hơn schema máy chủ chấp nhận. Máy chủ từ chối cả ghi chú khi gặp một trong các giá trị: textStyle.color không phải #rrggbb (rgb(), tên màu, windowtext, hoặc rỗng do mọi <span style> từ Word sinh ra); mark code; orderedList có type khác null hoặc start = 0; heading, taskList, bulletList nằm sai chỗ trong mục danh sách; ảnh không có publicId; hardBreak mang mark. Khi lưu lỗi 422, bản nháp không được ghi xuống máy
- **Sửa:** Nội dung dán được chuẩn hóa về định dạng hỗ trợ và lưu 200; bảng thành từng dòng có dấu |; ảnh ngoài bị bỏ kèm thông báo; lưu lỗi thì bản nháp được giữ và khôi phục khi tải lại (`edutrack-backend 35a2160; edutrack-frontend be2b1d0`)
- **Test hồi quy:** AT-UI-076; AT-UI-077; AT-UI-078; AT-UI-079; AT-UI-080; AT-UI-081; AT-UI-082; AT-UI-083; AT-UI-084
- **Xác nhận:** Đạt cục bộ ngày 25/12/2026
