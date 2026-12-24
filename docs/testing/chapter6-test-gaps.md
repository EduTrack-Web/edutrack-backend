# Khoảng trống kiểm thử, lỗi và điều kiện còn thiếu (bản cuối)

Sau đợt này, 76/301 yêu cầu được xác minh đầy đủ, 208 một phần và 17 chưa có bằng chứng. 13 sai lệch với SRS đã được sửa và có test hồi quy. NFR-07 chỉ đạt khi chạy 3 tiến trình API.

## 1. Mức độ xác minh

| Trạng thái | Chỉ 387 test nền | Sau đợt 1 (100 test) | Cuối cùng |
|---|---|---|---|
| Full | 0 | 55 | 76 |
| Partial | 222 | 203 | 208 |
| Missing | 79 | 43 | 17 |
| **Tổng** | 301 | 301 | 301 |

Full nghĩa là mọi điều kiện và kết quả của tiêu chí có test đạt trên thành phần thật, không qua dịch vụ ngoài giả lập và không còn sai lệch.

## 2. Tên đăng nhập (US-05.AC6, US-07.AC3)

Quy tắc đã xác nhận: chữ cái không dấu, chữ số, `-` và `_`, dài 3–30 ký tự; tên tự sinh dài tới 35 ký tự chỉ được giữ nguyên, không được tự đặt. Sau khi sửa DEV-01, DEV-02 và DEV-05, các biên 2/3/30/31 và mọi phân vùng đều cho kết quả đúng ở cập nhật hồ sơ, thiết lập hồ sơ và kiểm tra khả dụng (N-API-56 → N-API-60, N-API-63, N-E2E-03, N-E2E-04, N-E2E-11, FE-121, FE-146, FE-148, PW-01). Phần còn lại: lỗi khi rời ô nhập mới được kiểm ở mức hàm, và lỗi dưới ô ở trang tài khoản chưa có E2E.

## 3. Lỗi

| Mã | Mức độ | Ưu tiên | Yêu cầu | Trạng thái | Test hồi quy |
|---|---|---|---|---|---|
| DEV-07 | High | P1 | US-16.AC1; US-17.AC1 | Đã sửa, đã kiểm hồi quy | N-API-25 |
| DEV-10 | High | P1 | NFR-06; US-15.AC1 | Đã sửa, đã kiểm hồi quy | N-INT-04; N-INT-19 |
| DEV-04 | High | P1 | US-12.AC1; US-12.AC4 | Đã sửa, đã kiểm hồi quy | N-API-20; N-API-21; BE-202; PW-06; PW-07 |
| DEV-13 | High | P1 | US-26.AC2; US-19.AC1 | Đã sửa, đã kiểm hồi quy | N-API-62; PW-09 |
| DEV-01 | Medium | P2 | US-05.AC1; US-07.AC2; US-07.AC4; BR-02; BR-03 | Đã sửa, đã kiểm hồi quy | N-API-60; N-API-63; FE-146; FE-148; PW-01 |
| DEV-11 | Medium | P2 | NFR-06 | Đã sửa, đã kiểm hồi quy | N-INT-05; N-INT-18 |
| DEV-09 | Medium | P2 | US-78.AC2; NFR-10 | Đã sửa, đã kiểm hồi quy | N-API-09; BE-242; PW-29 |
| DEV-12 | Medium | P2 | US-05.AC2; US-05.AC3; NFR-05 | Đã sửa, đã kiểm hồi quy | N-NFR-11; PW-05 |
| DEV-02 | Low | P3 | US-07.AC3 | Đã sửa, đã kiểm hồi quy | N-E2E-04; FE-148 |
| DEV-03 | Low | P3 | US-05.AC7 | Đã sửa, đã kiểm hồi quy | N-API-61; FE-147 |
| DEV-05 | Low | P3 | US-07.AC3 | Đã sửa, đã kiểm hồi quy | N-E2E-11 |
| DEV-06 | Low | P3 | US-26.AC1 | Đã sửa, đã kiểm hồi quy | N-API-31 |
| DEV-08 | Low | P3 | US-64.AC2 | Đã sửa, đã kiểm hồi quy | N-API-43; BE-118 |
| PERF-01 | High | P1 | NFR-07 | Một phần – chờ quyết định triển khai | N-NFR-01; K6-01; K6-02 |

Nguyên nhân, tệp thay đổi và kết quả trước/sau từng lỗi có trong `chapter6-defect-log.csv`.

## 4. Điểm cần nhóm làm rõ

- **NFR-07:** chọn cấu hình triển khai (nhiều tiến trình kèm adapter Socket.IO dùng chung, hoặc máy mạnh hơn) rồi đo lại bằng workflow `perf-nfr07`.
- **US-53, NFR-05:** máy chủ nhận mỗi tin một tệp; giới hạn 10 tệp và tổng 50 MB chỉ có ở giao diện.
- **US-05.AC3:** thông báo lỗi chung của multer vẫn ghi 5 MB.
- **US-57:** tên tự sinh dài hơn 30 ký tự không tìm được trong tìm kiếm tài khoản của trò chuyện.
- **Thu hồi phiên:** mã truy cập còn dùng được tối đa 15 phút sau khi thu hồi.
- **Quên mật khẩu:** API trả 404 khi email không tồn tại, nên có thể dò email đã đăng ký.
- **Xóa nhóm lịch:** liên kết ghi chú–sự kiện bị bỏ lại.
- **NFR-02:** webhook Google không có CSRF nhưng không nằm trong danh sách ngoại lệ.
- **US-30.AC1:** giới hạn JSON 1 MB có thể chặn tệp ICS gần 1 MB (đọc mã).
- **US-47, US-56:** ảnh nhóm cho phép GIF theo SRS, khác với ảnh đại diện cá nhân; quy tắc này được giữ nguyên.

## 5. Điều kiện còn thiếu

| Phần kiểm thử | Cần có |
|---|---|
| Đăng nhập, liên kết, đồng bộ Google (US-02.AC4, US-10, US-11, US-20, US-21) | Dự án Google Cloud thử nghiệm, tài khoản thử nghiệm, URL callback riêng |
| Lưu ảnh và tệp lên Cloudinary (US-05.AC2, US-47.AC2, US-56.AC2) | Tài khoản hoặc thư mục Cloudinary thử nghiệm |
| Gửi email thật, OTP của tài khoản không mật khẩu (US-09.AC3, US-12.AC2) | Khóa Resend thử nghiệm và hộp thư nhận thử |
| Tính năng AI | Khóa API thử nghiệm có hạn mức |
| NFR-07 trên môi trường tương đương production | Máy chủ staging và máy tạo tải riêng |
| NFR-08 | Người dùng mới tham gia thực nghiệm có bấm giờ |
| NFR-10 (≥ 99%) | Số liệu giám sát theo thời gian |

## 6. Yêu cầu chưa có bằng chứng (17)

| Yêu cầu | Phần chưa xác minh | Test cần bổ sung / điều kiện |
|---|---|---|
| US-02.AC4 | Toàn bộ luồng callback Google với tài khoản đã liên kết và điều hướng sau đó | Integration với máy chủ OAuth giả lập (cần cấu hình GOOGLE_CLIENT_ID thử nghiệm) |
| US-09.AC3 | Tắt 2FA bằng OTP cho tài khoản không có mật khẩu | API với tài khoản Google-only |
| US-10.AC3 | Google lỗi/hết hạn: liên kết giữ nguyên và hiện lỗi (BE-014 là callback của Google Lịch, không phải liên kết tài khoản) | API callback với state sai/hết hạn |
| US-11.AC1 | Gỡ liên kết thành công và đăng nhập bằng mật khẩu sau đó | API gỡ liên kết tài khoản có mật khẩu |
| US-12.AC2 | Xóa tài khoản Google-only bằng OTP | API gửi OTP xóa và xóa |
| US-15.AC4 | Tự chọn nhóm lịch ghi được đầu tiên | Unit hàm chọn nhóm lịch + E2E |
| US-16.AC2 | Khách có quyền sửa không chuyển được nhóm lịch | API khách canModify gửi calendarId khác |
| US-19.AC2 | Kéo thả và đổi thời lượng ở Ngày/Tuần (FE-137 chỉ định dạng giờ) | Unit hàm làm tròn 15 phút + E2E |
| US-21.AC2 | Bắt buộc chọn giữ hoặc xóa khi bỏ chọn lịch | Integration updateCalendarSelection |
| US-21.AC4 | Thử lại tác vụ lỗi, giới hạn 30 lượt/phút | API retry + 429 |
| US-22.AC5 | Gỡ khách và xóa thông báo lời mời | API cập nhật danh sách khách rồi đếm Notification |
| US-33.AC3 | Sự kiện không tồn tại hoặc tài khoản thiếu email | API mã sự kiện không tồn tại |
| US-36.AC3 | Ảnh đại diện người xem, nhãn +N, con trỏ trực tiếp | E2E nhiều trình duyệt |
| US-47.AC2 | Ảnh đại diện nhóm khi tạo | API tải ảnh với kho lưu trữ thử nghiệm |
| US-52.AC2 | Nhãn “Đã tham gia” | Unit viewerStatus accepted + E2E |
| US-56.AC2 | Tải ảnh đại diện nhóm | Kho lưu trữ thử nghiệm |
| NFR-08 | Thời gian người dùng mới hoàn tất (Chương 8) | Thực nghiệm người dùng, bấm giờ |

## 7. Yêu cầu xác minh một phần (208)

| Yêu cầu | Phần đã xác minh | Phần chưa xác minh | Test cần bổ sung |
|---|---|---|---|
| US-01.AC1 | Tài khoản pending, tên tự sinh dạng nguyen-van-dat-1234, OTP 6 số băm bcrypt, sống 10 phút; biểu mẫu thật tạo được tài khoản | Thư đến hộp thư thật qua Resend (yêu cầu gửi thư bị chặn và ghi lại trong test) | Kiểm tra gửi thư ở môi trường staging với khóa Resend thử nghiệm |
| US-01.AC3 | Máy chủ trả đồng thời lỗi 4 trường và 409 khi trùng email, không tạo bản ghi; giao diện hiện 4 lỗi ngay dưới ô | Giao diện hiện lỗi trùng email ngay dưới ô email | E2E đăng ký bằng email đã tồn tại |
| US-02.AC3 | Trả 202 requiresTwoFactor, không đặt cookie, không tạo phiên | Màn hình nhập OTP; nhập OTP đúng thì cấp phiên qua HTTP; thư thật | API + E2E xác minh OTP 2FA rồi vào hệ thống |
| US-02.AC5 | Service tạo tài khoản mới, emailVerified = true, chưa hoàn tất hồ sơ (repository giả lập) | Trạng thái active trong CSDL thật; callback Google thật | Integration loginWithGoogle với MongoDB thật |
| US-02.AC6 | Service ném 409 GOOGLE_LINK_REQUIRED (giả lập) | Hướng dẫn liên kết hiện trên giao diện | E2E trang đăng nhập với tham số lỗi GOOGLE_LINK_REQUIRED |
| US-02.AC7 | Service trả requiresVerification cho tài khoản pending (giả lập) | OTP được gửi lại; không có phiên trong CSDL; giao diện chuyển sang xác minh | API đăng nhập tài khoản pending, đếm Session và OTP |
| US-02.AC8 | Tài khoản bị khóa đăng nhập nhận mã lỗi, mở khóa thì vào lại được | Không có phiên mới trong CSDL; thông báo trên giao diện | Bổ sung đếm Session sau lần đăng nhập bị chặn |
| US-02.AC9 | Thân phản hồi giống hệt nhau giữa tài khoản không tồn tại và sai mật khẩu | Thông báo hiển thị trên giao diện | E2E đăng nhập sai |
| US-04.AC1 | API trả 200 và yêu cầu gửi thư chứa OTP được tạo | Thư thật; màn hình quên mật khẩu | E2E quên mật khẩu |
| US-05.AC1 | Đổi tên hợp lệ lưu vào CSDL; giữ nguyên tên tự sinh 31–35 ký tự vẫn lưu được hồ sơ (DEV-01 đã sửa) | Lưu đồng thời mọi trường qua HTTP; giao diện hiện thông tin mới; biên họ tên 50 và đơn vị 100 | API lưu đủ trường ở giá trị biên; E2E trang tài khoản |
| US-05.AC2 | Ảnh PNG hợp lệ được lưu (avatarUrl trong CSDL) và ảnh mới hiển thị trên trang tài khoản qua trình duyệt thật | Đường lưu lên Cloudinary của production chưa chạy (môi trường kiểm thử lưu vào thư mục cục bộ) | Chạy lại PW-05 với tài khoản Cloudinary thử nghiệm |
| US-05.AC4 | Lần đổi thứ hai bị từ chối, thông báo có số ngày chờ; đủ 14 ngày thì đổi được | Hiển thị số ngày chờ trên giao diện | E2E trang tài khoản khi còn thời gian chờ |
| US-05.AC5 | Tên trùng khác hoa/thường nhận 409 kèm fieldErrors.username | Lỗi hiện ngay dưới ô ở trang tài khoản | E2E trang tài khoản |
| US-05.AC6 | Biên 2/3/30/31 và mọi phân vùng bị từ chối 422, CSDL không đổi; tên mới 31–35 ký tự do người dùng tự đặt cũng bị từ chối | Lỗi hiện ngay dưới ô ở trang tài khoản | E2E trang tài khoản |
| US-05.AC7 | Bộ kiểm tra trả đồng thời lỗi các trường; số điện thoại chứa ký tự \| bị từ chối ở máy chủ và giao diện (DEV-03 đã sửa) | Gửi nhiều trường sai cùng lúc qua HTTP; giao diện hiện đồng thời | API gửi nhiều trường sai cùng lúc |
| US-06.AC3 | Service cho tài khoản Google đặt mật khẩu lần đầu, không đòi mật khẩu cũ (giả lập) | Lưu vào CSDL thật; hộp thoại không hiện ô mật khẩu hiện tại | API với tài khoản không có passwordHash; E2E hộp thoại |
| US-06.AC4 | 422 kèm fieldErrors.currentPassword | Lỗi ngay dưới ô trên giao diện | E2E đổi mật khẩu |
| US-06.AC5 | Trả đồng thời lỗi mật khẩu mới và xác nhận | Lỗi ngay dưới từng ô trên giao diện | E2E đổi mật khẩu |
| US-07.AC1 | Tài khoản mới được đưa tới /onboarding và đi đủ 4 bước | Chuyển hướng từ mọi trang cần đăng nhập | E2E mở /calendar, /notes, /chat khi chưa hoàn tất |
| US-07.AC3 | Chặn biên 2/31, dấu, ký tự lạ, khoảng trắng (kể cả đầu/cuối, DEV-02 đã sửa), tên trùng khi chuyển bước; lỗi máy chủ ở bước xác nhận hiện dưới ô tên (DEV-05 đã sửa) | Khi rời ô nhập (onBlur) mới kiểm ở mức hàm (FE-112) | E2E rời ô nhập |
| US-08.AC1 | Tối đa 10 phiên hoạt động; phiên hiện tại xếp đầu | Gom theo thiết bị, mặc định 3 nhóm, nút xem tất cả | E2E mục phiên hoạt động |
| US-09.AC1 | OTP đúng bật 2FA trong CSDL; OTP sống 10 phút (đo ở luồng đăng ký dùng chung hàm) | Thư thật; giao diện | E2E bật 2FA |
| US-09.AC4 | Mật khẩu sai 422, OTP sai 400, trạng thái 2FA giữ nguyên | OTP hết hạn ở đúng luồng này; thông báo trên giao diện | API OTP hết hạn; E2E |
| US-10.AC1 | Service ghi googleId vào tài khoản (giả lập) | Callback Google; trạng thái trên giao diện | Integration với OAuth giả lập |
| US-10.AC2 | Service ném 409 GOOGLE_ALREADY_LINKED khi tài khoản đã có liên kết khác (giả lập) | Trường hợp googleId đang thuộc tài khoản EduTrack khác, CSDL thật; thông báo giao diện | Integration hai tài khoản, một googleId |
| US-11.AC2 | Service từ chối PASSWORD_REQUIRED (giả lập) | googleId giữ nguyên trong CSDL | API với tài khoản Google-only |
| US-12.AC1 | Đúng mật khẩu và cụm từ (tên đăng nhập hoặc DELETE): xóa tài khoản và phiên, về /login qua trình duyệt thật | Xóa mã OTP liên quan chưa được đếm sau khi xóa | Đếm Otp theo userId sau khi xóa |
| US-12.AC4 | Mật khẩu sai, cụm từ sai/trống bị từ chối 422 ở máy chủ (DEV-04 đã sửa) và nút xóa bị vô hiệu trên giao diện; tài khoản còn nguyên | OTP sai/hết hạn của tài khoản chưa có mật khẩu | API xóa tài khoản Google-only với OTP sai |
| US-13.AC1 | Trang đăng nhập đổi ngay sang tiếng Anh; định dạng ngày theo ngôn ngữ (hàm) | Mọi màn hình khác; thông báo lỗi đang hiện | E2E đổi ngôn ngữ trên lịch, ghi chú, trò chuyện |
| US-14.AC1 | Lớp dark đổi ngay trên trang đăng nhập | Màu của biểu mẫu và hộp thoại | So sánh ảnh chụp ở hai chế độ |
| US-15.AC2 | Hàm sao chép dời về hiện tại, giữ thời lượng | Khách mời và liên kết chia sẻ không bị sao chép (không có assertion); giao diện | Thêm assertion guests/shareToken; E2E sao chép |
| US-15.AC3 | Hàm sao chép giữ nguyên thời gian tương lai | Khách mời và liên kết chia sẻ; giao diện | Thêm assertion guests/shareToken |
| US-15.AC5 | Máy chủ trả đồng thời lỗi 6 trường, không ghi CSDL; giao diện hiện lỗi tiêu đề | Giao diện hiện đồng thời nhiều trường; khách mời không hợp lệ khi lưu | E2E nhiều trường sai |
| US-16.AC1 | Thành viên quản lý toàn diện và chủ nhóm lịch sửa được sự kiện (DEV-07 đã sửa), CSDL cập nhật | Sửa qua giao diện | E2E sửa sự kiện |
| US-16.AC3 | Service chỉ giữ danh sách khách, bỏ tiêu đề (giả lập) | Quyền mặc định của khách mới; CSDL thật | API khách canInviteOthers |
| US-16.AC4 | Service tách chuỗi theo phạm vi (giả lập) | Hộp thoại chọn phạm vi, ẩn lựa chọn ở lần đầu, xác nhận dừng chuỗi; CSDL thật | Integration sửa 3 phạm vi; E2E hộp thoại |
| US-16.AC5 | Service chặn 403 EVENT_READ_ONLY (giả lập) | Giao diện chỉ xem | E2E mở sự kiện chỉ xem |
| US-17.AC1 | Xóa sự kiện và liên kết ghi chú trong CSDL; chủ nhóm lịch xóa được sự kiện của thành viên (DEV-07 đã sửa) | Hoàn tác 8 giây trên giao diện | E2E xóa và hoàn tác |
| US-17.AC2 | Ba phạm vi xóa đúng quy tắc trong CSDL | Hộp thoại, hoàn tác 8 giây | E2E xóa chuỗi |
| US-17.AC3 | Service bắt buộc chọn phạm vi Google và chặn sự kiện chỉ đọc (giả lập) | Xóa trên Google thật; hộp thoại | Tài khoản Google thử nghiệm |
| US-17.AC4 | Thành viên chỉ xem nhận 403, sự kiện giữ nguyên | Khách mời có quyền chỉnh sửa xóa; thông báo giao diện | API khách canModify gọi DELETE |
| US-18.AC1 | Bấm được cả 5 chế độ; hàm tính ô tháng và xếp sự kiện theo cột đúng | Bố cục từng chế độ; ghi nhớ trong phiên trình duyệt | E2E kiểm tra URL/bố cục và tải lại |
| US-18.AC2 | Nút Hôm nay bấm được | Lịch quay về đúng ngày từ tháng khác | E2E chuyển tháng rồi bấm Hôm nay |
| US-19.AC1 | Kéo thả ở chế độ Tháng dời ngày, giữ thời lượng, nhiệm vụ dời hạn chót tương ứng; nút Hoàn tác đưa về ngày cũ | Thời hạn 8 giây của nút hoàn tác | Kiểm tra nút biến mất sau 8 giây |
| US-19.AC3 | Kéo một lần của chuỗi lặp mở hộp thoại, dữ liệu chưa đổi | Ba lựa chọn phạm vi và kết quả của từng lựa chọn | E2E chọn từng phạm vi |
| US-19.AC4 | Sự kiện Google chỉ đọc không kéo được (draggable = false) | Ngày lễ và đổi thời lượng ở chế độ Ngày/Tuần | E2E ngày lễ và kéo cạnh dưới |
| US-19.AC5 | Máy chủ từ chối thành viên chỉ xem cập nhật (403) | Sự kiện trở về vị trí cũ và báo lỗi | E2E kéo thả bằng tài khoản chỉ xem |
| US-20.AC1 | Bật chia sẻ trả token dùng được; thu hồi được | Tạo lại mã mới; gửi nhanh qua Trò chuyện; giao diện | API regenerate; E2E hộp thoại |
| US-20.AC2 | Người ngoài xem được và gửi đăng ký (201) | Biên lời nhắn 300 ký tự; hủy đăng ký; phạm vi thông tin hiển thị | API biên 300/301 và hủy |
| US-20.AC3 | Duyệt thì người đăng ký vào danh sách khách trong CSDL | Quyền mời người khác; thông báo; nhánh từ chối | API nhánh từ chối và kiểm tra Notification |
| US-20.AC4 | Liên kết đã thu hồi trả 404 | Trang giao diện từ chối hiển thị | E2E mở liên kết đã thu hồi |
| US-20.AC5 | Người tạo nhận 400, đăng ký trùng nhận 409 | Người đã là thành viên/đã được mời; giao diện | API khách đã mời đăng ký lại |
| US-21.AC1 | Ánh xạ hai chiều, trộn thay đổi, hàng đợi (Google giả lập) | Google Calendar thật; rút gọn tên lịch phụ | Tài khoản Google thử nghiệm |
| US-21.AC3 | Khoảng thử lại tăng dần; lỗi 403 hạ quyền chỉ đọc (giả lập) | Dừng đúng sau 5 lần; cảnh báo trên giao diện | Integration worker với Google giả lập trả lỗi |
| US-21.AC5 | Phát hiện trường xung đột và đẩy kết quả (giả lập) | Ba lựa chọn qua HTTP; hộp thoại | API resolution với CSDL thật; E2E |
| US-22.AC1 | Tìm khách bằng tên đăng nhập (200); khách mới ở trạng thái pending | Phân quyền 3 mức; giao diện | API từng mức quyền |
| US-22.AC2 | Mẫu thư mời đúng nội dung (giả lập) | Lưu sự kiện bật email thì gửi cả thông báo và thư | API sendInviteEmails = true |
| US-22.AC3 | Khách nhận thông báo trong ứng dụng khi không bật email | Khẳng định không có thư nào được gửi | Thêm assertion sentEmails rỗng |
| US-22.AC4 | Sai định dạng, không tồn tại, bị khóa, chính mình đều nhận 400 | Khách trùng lặp ở máy chủ; lỗi ngay dưới ô nhập | API khách trùng; E2E |
| US-23.AC1 | Khách rời, trạng thái không còn accepted trong CSDL | Thông báo riêng cho chủ sự kiện khi rời; giao diện | API kiểm tra Notification sau khi rời |
| US-24.AC1 | Bộ kiểm tra và đọc/ghi tùy chọn (giả lập); dải ngày theo ngày bắt đầu tuần | Lưu CSDL thật qua HTTP; bố cục đổi và giữ sau tải lại | API + E2E cài đặt lịch |
| US-24.AC3 | Luồng thêm/kết nối lại tài khoản (giả lập) | Đổi tài khoản chính, bật/tắt chiều đồng bộ | API settings với CSDL thật |
| US-25.AC1 | Dữ liệu ngày lễ và âm lịch 1900–2199 đúng (hàm/service) | Ngày lễ hiện ở 4 chế độ xem; bật mặc định | E2E lịch có ngày lễ |
| US-25.AC2 | Hàm lọc đúng từng nhóm | Công tắc trên thanh bên | E2E thanh bên |
| US-25.AC3 | Tắt toàn bộ trả danh sách rỗng (hàm) | Giao diện | E2E thanh bên |
| US-25.AC4 | Chuỗi ngày dương, âm và ghi chú đúng (hàm) | Hộp thoại chỉ đọc, không có nút sửa/xóa | E2E mở ngày lễ |
| US-26.AC1 | 50 mục con lưu được, 51 mục, 151 ký tự hoặc trùng tên (không phân biệt hoa thường, DEV-06 đã sửa) bị chặn; vào nhóm cố định | Riêng tư và không đẩy Google trên CSDL thật | Kiểm tra visibility và hàng đợi Google |
| US-26.AC2 | Mọi mục con đặt lại chưa hoàn thành (hàm) | Trạng thái hoàn thành của chính nhiệm vụ; giao diện | Thêm assertion isCompleted của nhiệm vụ |
| US-26.AC3 | Đánh dấu hoàn thành lưu CSDL; một lần của chuỗi được tách (giả lập) | Bỏ hoàn thành; các lần tiếp theo/toàn chuỗi; giao diện | Integration 3 phạm vi |
| US-26.AC4 | Hạn chót sớm hơn bắt đầu và hạn chót + lặp đều nhận 400 | Thông báo trên giao diện | E2E biểu mẫu nhiệm vụ |
| US-26.AC5 | Người ngoài không đánh dấu hoàn thành được, dữ liệu giữ nguyên | Sửa nội dung và xóa bởi người không có quyền | API PUT/DELETE bởi người ngoài |
| US-27.AC1 | Biên 100/500 ký tự, 5 phút, màu, múi giờ đúng; người tạo là chủ sở hữu | Giá trị hợp lệ 1.440 phút và 10 nhắc nhở mặc định | API biên trên |
| US-27.AC2 | Ẩn/hiện, từ chối người không có quyền (giả lập) | Sửa thành công và lưu trữ trên CSDL; mục thu gọn ở thanh bên | API lưu trữ + E2E |
| US-27.AC4 | Tên trống 400, tên trùng khác hoa/thường 409 kèm fieldErrors.name | Lỗi ngay dưới ô tên | E2E hộp thoại nhóm lịch |
| US-27.AC5 | Đổi tên và xóa bị từ chối ở máy chủ | Đổi màu được; chặn chia sẻ; giao diện ẩn tùy chọn | API đổi màu, chia sẻ; E2E menu |
| US-28.AC1 | Ba vai trò có đúng quyền trên sự kiện | Thông báo và thư mời khi lưu | API kiểm tra Notification và sentEmails |
| US-28.AC2 | Chuyển Công khai có mã liên kết dùng được | Tạo lại mã làm mã cũ mất hiệu lực; nút sao chép | API tạo lại mã |
| US-28.AC5 | Vai trò chỉnh sửa đổi tên nhóm lịch nhận 403 | Sửa danh sách chia sẻ; giao diện | API gửi sharedWith |
| US-29.AC1 | Khách xem được, mục riêng tư bị ẩn, tải được .ics | Nhiệm vụ bị ẩn; ẩn chi tiết sự kiện bận; lịch tháng chỉ đọc trên giao diện | E2E trang lịch công khai |
| US-29.AC2 | Theo dõi và ngừng theo dõi thành công, lịch gốc còn nguyên | Lịch xuất hiện trong danh sách theo dõi | API đọc danh sách sau khi theo dõi |
| US-29.AC3 | API trả 401 khi chưa đăng nhập | Trình duyệt chuyển sang trang đăng nhập | E2E nút Theo dõi |
| US-29.AC4 | Chủ sở hữu theo dõi nhận 400; lịch riêng tư trả 404 | Ẩn nút theo dõi trên giao diện | E2E trang công khai của chính mình |
| US-30.AC1 | Nhập được sự kiện vào CSDL | Biên 1 MB; xem trước số lượng; thông báo số đã nhập | API tệp sát 1 MB; E2E |
| US-30.AC2 | Tệp rỗng, sai định dạng, không có sự kiện đều nhận 400 | Thông báo trên giao diện | E2E hộp thoại nhập |
| US-30.AC3 | Thành viên chỉ xem nhập nhận 403 | Ẩn chức năng với nhóm nhiệm vụ; thông báo chỉ đọc | E2E menu nhóm lịch |
| US-31.AC2 | Máy chủ từ chối xuất nhóm nhiệm vụ (giả lập) | Ẩn chức năng trên giao diện | E2E menu nhóm lịch |
| US-32.AC1 | Chuỗi mô hình dự phòng, bản nháp có tiêu đề, loại, mục con (AI giả lập) | Dịch vụ AI thật; giới hạn 20 lần/phút; điền biểu mẫu mà không lưu | API 21 yêu cầu; E2E với AI giả lập |
| US-32.AC2 | Mô tả 2 ký tự bị từ chối (giả lập) | Biên 3/500/501; lỗi dưới ô nhập | API biên + E2E |
| US-33.AC1 | Trạng thái đổi trong CSDL, chủ sự kiện nhận thông báo | Thông báo lời mời được đánh dấu đã đọc; xác nhận với sự kiện lặp | API kiểm tra isRead của lời mời; E2E |
| US-33.AC2 | Từ chối rồi tham gia lại thành accepted | Thông báo của lần tham gia lại; giao diện | Đếm riêng thông báo lần hai |
| US-34.AC1 | Mất quyền ngay, lịch biến khỏi danh sách | Thông báo đúng nội dung cho chủ sở hữu (test chỉ kiểm tra có thông báo bất kỳ); xác nhận trên giao diện | Lọc Notification theo loại/nội dung; E2E |
| US-34.AC3 | Chủ sở hữu rời bị từ chối | Ẩn tùy chọn trên giao diện | E2E cài đặt nhóm lịch |
| US-35.AC3 | Máy chủ trả lại tiêu đề mặc định khi tiêu đề trống | Ô nhập trên giao diện tự hiện lại | E2E xóa trắng tiêu đề |
| US-36.AC1 | Tự lưu trong 7 giây kể từ lúc gõ, tải lại còn nội dung; cho phép đúng loại định dạng | Từng định dạng và 6 màu nền trên giao diện; lưu thủ công | E2E định dạng và đổi màu |
| US-36.AC2 | Lưu và đọc bản nháp cục bộ (hàm) | Mất mạng rồi tự đồng bộ khi có mạng | E2E ngắt/nối mạng qua CDP |
| US-36.AC4 | Kiểm tra tham chiếu ảnh hợp lệ (hàm) | Tải ảnh lên và chèn vào nội dung | Cloudinary thử nghiệm; E2E chèn ảnh |
| US-36.AC5 | Ảnh > 10 MB nhận 413, nội dung giả PNG nhận 415 | Thông báo trên giao diện | E2E chọn tệp sai |
| US-37.AC1 | Ghi chú vào thùng rác và không mở được nữa | Hộp thoại xác nhận; biến khỏi danh sách trên giao diện | E2E xóa ghi chú |
| US-38.AC2 | 10 thẻ được nhận, 11 thẻ nhận 422 | Cảnh báo trên giao diện | E2E hộp thoại gắn thẻ |
| US-38.AC3 | Thẻ 50 ký tự lưu được | Tự chọn thẻ mới trong hộp thoại | E2E hộp thoại gắn thẻ |
| US-39.AC1 | Tạo ghi chú đã liên kết hai chiều trong CSDL | Nút Lưu và về sự kiện | E2E từ chi tiết sự kiện |
| US-39.AC2 | Liên kết thấy được từ cả hai phía (CSDL thật); điều kiện quyền (giả lập) | Liên kết sự kiện sẵn có qua HTTP; tìm theo khoảng ngày; giao diện | API liên kết + E2E |
| US-39.AC3 | Máy chủ trả lỗi trường to khi khoảng ngày ngược (giả lập) | Lỗi hiện tại bộ lọc | E2E hộp thoại |
| US-39.AC4 | Quyền kế thừa view và quyền cao nhất edit đúng trên CSDL | Mức nhận xét, chỉnh sửa kế thừa từ sự kiện trên CSDL | Integration cả ba mức |
| US-40.AC2 | Chỉ trả ghi chú có đủ hai thẻ | Giới hạn 10 thẻ lọc; ghi chú chỉ có một trong hai thẻ phải bị loại | API biên 10/11 thẻ và ghi chú thiếu thẻ |
| US-41.AC1 | Mỗi mức quyền chỉ làm được đúng việc của mức đó | Tìm người dùng từ 2 ký tự, chỉ tài khoản hoạt động; giao diện | API collaborator-candidates biên 1/2 ký tự |
| US-41.AC4 | Tự gỡ quyền của mình nhận 403; tự đổi quyền bị chặn (giả lập) | Thao tác lên chủ sở hữu | API gỡ/đổi quyền chủ sở hữu |
| US-42.AC1 | Thời điểm xóa và hạn 30 ngày đúng | Số ngày còn lại hiện trên giao diện | E2E trang thùng rác |
| US-42.AC3 | Xóa đủ thẻ, chia sẻ, liên kết, bình luận, yêu cầu trong CSDL | Xóa ảnh trên Cloudinary thật (thứ tự gọi chỉ kiểm tra bằng giả lập) | Cloudinary thử nghiệm |
| US-43.AC1 | Bản sao thuộc người nhân bản, đúng nội dung, màu, thẻ; không mang cộng tác viên, liên kết, bình luận | Sao chép ảnh | Cloudinary thử nghiệm |
| US-44.AC1 | Tạo thẻ 50 ký tự; sửa tên và màu (giả lập) | Sửa thẻ qua HTTP; 23 màu gợi ý trên giao diện | API PATCH thẻ; E2E quản lý thẻ |
| US-44.AC2 | Trống, 51 ký tự, trùng tên đều bị từ chối kèm fieldErrors.name | Lỗi ngay dưới ô nhập | E2E quản lý thẻ |
| US-45.AC1 | Biên 1.000/300 ký tự lưu được; quyền nhận xét gửi được | Hiện tức thời ở trình duyệt người khác (sự kiện phát chỉ kiểm tra bằng giả lập) | E2E hai trình duyệt |
| US-45.AC2 | Trống và 1.001 ký tự nhận 422 kèm fieldErrors.content | Lỗi ngay dưới ô nhập | E2E bình luận |
| US-45.AC3 | Chủ sở hữu xóa được; người chỉ xem nhận 403 | Tác giả không phải chủ sở hữu tự xóa bình luận của mình | API người bình luận tự xóa |
| US-45.AC4 | Người chỉ xem đọc được bình luận, không gửi được | Biểu mẫu bị ẩn trên giao diện | E2E tài khoản chỉ xem |
| US-46.AC1 | Người chưa có quyền gửi được, yêu cầu ở trạng thái pending, chủ sở hữu nhận thông báo | Người đã có quyền thấp hơn xin nâng quyền trên CSDL thật (hiện chỉ giả lập) | API người chỉ xem xin quyền chỉnh sửa |
| US-46.AC2 | Duyệt thì có đúng quyền comment trong CSDL | Thông báo kết quả của lần duyệt trên CSDL thật; giao diện | Đếm Notification sau khi duyệt |
| US-46.AC3 | Từ chối thì không có quyền, người yêu cầu nhận thông báo | Trạng thái rejected trong CSDL (chưa có assertion) | Thêm assertion trạng thái |
| US-47.AC3 | 101 ký tự và một người nhận 422, đủ hai fieldErrors | Lỗi hiện tại từng trường trên giao diện | E2E hộp thoại tạo nhóm |
| US-48.AC1 | Tin lưu CSDL và hiện ngay ở trình duyệt người nhận | Trạng thái đã xem theo tùy chọn của cả hai người trên hệ thống thật | E2E đã xem với bật/tắt tùy chọn |
| US-48.AC2 | Mở và gửi tin cho chính mình qua HTTP, không cần kết bạn | Số tin chưa đọc bằng 0 trên CSDL thật (hiện chỉ giả lập) | Assertion unreadCount qua HTTP |
| US-48.AC3 | Người chưa kết bạn không đọc, không gửi được | Trường hợp đang chặn nhau | API gửi tin sau khi chặn |
| US-49.AC1 | 5.000 ký tự nhận, 5.001 bị từ chối; trả lời lưu đúng tin gốc | Tách tin và 24 biểu tượng trên giao diện; các thành viên nhận tức thời trong nhóm | E2E nhóm hai trình duyệt |
| US-49.AC2 | Người được nhắc có thông báo chat_mention trong CSDL; ưu tiên high (giả lập) | Biên 50/51 lượt; danh sách gợi ý và dấu @ trên thanh bên | API 51 lượt nhắc; E2E |
| US-50.AC1 | Ghim được trong nhóm, tin gốc giữ nguyên; thông báo thành viên (giả lập) | Ghim trong chat trực tiếp; thông báo trên CSDL thật | API ghim chat trực tiếp |
| US-51.AC1 | Nhận diện đường dẫn sự kiện trong tin (hàm) | Hộp thoại, bộ lọc, tự bật liên kết chia sẻ | E2E chia sẻ sự kiện |
| US-51.AC2 | Nhận diện đường dẫn ghi chú (hàm) | Hộp thoại và gửi; mở theo quyền | E2E chia sẻ ghi chú |
| US-52.AC1 | Hàm trả viewerStatus = owner | Nhãn “Sự kiện của bạn” | E2E thẻ sự kiện |
| US-52.AC3 | Hai khoảng chạm biên không tính là trùng (hàm) | Nhãn “Khung giờ trống” cho người chưa tham gia | Unit trạng thái free của người ngoài + E2E |
| US-52.AC4 | Tính số lịch trùng, tên lịch, gồm lịch bắt đầu sớm hơn và lịch lặp (hàm) | Nhãn trên giao diện | E2E thẻ sự kiện |
| US-52.AC5 | Hàm trả trạng thái past | Nhãn “Sự kiện đã qua” | E2E thẻ sự kiện |
| US-53.AC1 | Kiểm tra định dạng, kích thước, chữ ký tệp; lưu bản ghi (giả lập) | Tải lên kho thật rồi mới phát thông báo; máy chủ chỉ nhận 1 tệp/tin, giao diện tách 10 tệp thành 10 tin (điểm cần nhóm xác nhận) | Kho lưu trữ thử nghiệm; E2E gửi nhiều tệp |
| US-53.AC2 | Máy chủ chặn tệp rỗng, > 50 MB, .exe (422); giao diện có hàm chặn 11 tệp và tổng > 50 MB | Máy chủ không kiểm tra tổng 50 MB/10 tệp; thông báo trên giao diện | E2E chọn tệp sai |
| US-53.AC3 | Service từ chối người ngoài và người bị chặn (giả lập) | Qua HTTP và CSDL thật | API tải tệp sau khi rời nhóm/bị chặn |
| US-54.AC1 | Bạn bè vào thẳng, người lạ nhận lời mời ở luồng tạo nhóm (US-47) | Thêm thành viên vào nhóm đã có | API POST members với bạn và người lạ |
| US-54.AC2 | Duyệt thì người xin vào thành viên trong CSDL; thành viên thường duyệt nhận 403 | Từ chối yêu cầu; thông báo tức thời | API reject và kiểm tra Notification |
| US-54.AC3 | Phó nhóm xóa thành viên thường được, xóa trưởng nhóm nhận 403 | Phó nhóm xóa phó nhóm khác | API hai phó nhóm |
| US-55.AC1 | Phó nhóm rời nhóm thành công (200) | Hộp thoại xác nhận; thành viên thường | E2E rời nhóm |
| US-55.AC3 | Máy chủ từ chối trưởng nhóm rời | Ẩn nút trên giao diện | E2E bảng quản lý nhóm |
| US-56.AC3 | Thành viên thường đổi tên nhận 403 | Đổi ảnh đại diện nhóm | API PUT avatar bởi thành viên thường |
| US-57.AC1 | Email hiện đúng theo ba mức riêng tư | Số điện thoại, giới tính, ngày sinh trên CSDL thật; biên 2 và 254 ký tự; tên > 30 ký tự không tìm được như tài khoản | API từng trường và biên từ khóa |
| US-57.AC2 | Gửi lời mời theo tên đăng nhập (201) | Đọc danh sách Đã gửi/Đã nhận trên CSDL thật | API GET friend-requests hai phía |
| US-57.AC3 | Chấp nhận đổi trạng thái trong CSDL; người gửi không tự chấp nhận được | Từ chối; thu hồi trên CSDL thật | API từ chối và thu hồi |
| US-57.AC4 | Tự gửi và gửi trùng bị từ chối | Đã là bạn bè | API gửi lời mời cho bạn bè |
| US-58.AC1 | Xóa quan hệ bạn, chặn xem hồ sơ, kết bạn và thêm vào nhóm | Ẩn cuộc trò chuyện và kết quả tìm kiếm trên CSDL thật | API danh sách chat và tìm kiếm sau khi chặn |
| US-59.AC1 | Nội dung mới và isEdited = true | Nhãn “Đã chỉnh sửa”; biên 5.000 khi sửa | E2E sửa tin |
| US-59.AC2 | Không phải tác giả và tin đã thu hồi đều bị từ chối | Tin bị quản trị viên gỡ | API sửa tin sau khi quản trị viên gỡ |
| US-59.AC3 | Nội dung trống nhận 422 | Sửa tin bình chọn | API sửa tin bình chọn |
| US-60.AC1 | Nội dung thay thế đúng, gỡ ghim và cảm xúc | Thu hồi tin thăm dò; mọi thành viên thấy ngay | API thu hồi thăm dò |
| US-60.AC2 | Tin 12 giờ 1 phút bị máy chủ từ chối; biên 12 giờ đúng (hàm) | Ẩn thao tác trên giao diện | E2E tin cũ |
| US-61.AC1 | Ẩn khỏi tìm kiếm của người xóa, người khác vẫn thấy | Ẩn khỏi lịch sử, tin ghim, liên kết, số chưa đọc trên CSDL thật | API kiểm tra đủ bốn nơi |
| US-62.AC1 | Đúng quyền, loại tin thu hồi và tin đã xóa phía mình; 255 ký tự bị từ chối | Giới hạn 30 kết quả trên CSDL thật, 60 lượt/phút; tin quản trị viên gỡ | API 31 tin khớp và 429 |
| US-62.AC2 | Tải đúng trang chứa tin được chọn (giả lập) | Cuộn và làm nổi bật | E2E bấm kết quả tìm kiếm |
| US-63.AC1 | Lọc liên kết web, sự kiện (giả lập) | Giới hạn 200 tin; hai mục trên giao diện | Integration 201 tin; E2E |
| US-64.AC1 | Câu hỏi 200 ký tự, 10 phương án 120 ký tự tạo được | Hiện tức thời trong nhóm; bật chọn nhiều | E2E hai trình duyệt |
| US-64.AC2 | Năm trường hợp ngoài biên và phương án trùng nhận 422 kèm fieldErrors.poll (DEV-08 đã sửa) | Lỗi tại trường trên giao diện | E2E tạo bình chọn sai |
| US-64.AC3 | Trưởng nhóm đóng được, thành viên thường nhận 403, phiếu không đổi nữa | Người tạo là thành viên thường và phó nhóm đóng | API hai vai trò còn lại |
| US-65.AC1 | Đổi phiếu và bỏ phiếu đúng trong CSDL | Phần trăm và cập nhật tức thời trên giao diện | E2E thăm dò |
| US-65.AC3 | Bình chọn sau khi đóng bị từ chối | Thăm dò đã thu hồi | API bình chọn sau thu hồi |
| US-66.AC2 | Mô tả 2 ký tự nhận 400, 6 ký tự được nhận | Để trống, 501 ký tự; lỗi tại ô mô tả | API biên 4/5/500/501 |
| US-67.AC1 | Kiểm tra và lưu tùy chọn (giả lập) | Lưu CSDL thật; nghe thử; áp dụng ngay | API + E2E cài đặt trò chuyện |
| US-67.AC2 | Đổi mức hiển thị email có tác dụng ngay với bạn và người lạ | Điện thoại, giới tính, ngày sinh trên CSDL thật | API ba trường còn lại |
| US-68.AC1 | Chấp nhận thì thành thành viên (giả lập) | Qua HTTP với CSDL thật; điều hướng vào nhóm | API + E2E lời mời nhóm |
| US-68.AC2 | Từ chối ghi nhận đúng lời mời (giả lập) | Qua HTTP với CSDL thật | API từ chối |
| US-69.AC3 | Trả lời đủ thì tạo yêu cầu chờ duyệt (202), chưa thành thành viên | Biên 3 câu hỏi, 200 và 500 ký tự | API biên câu hỏi và câu trả lời |
| US-69.AC4 | Thu hồi, tắt và thiếu câu trả lời đều bị từ chối; hết hạn (giả lập) | Thông báo trên giao diện; hết hạn trên CSDL thật | E2E mở liên kết hỏng |
| US-70.AC1 | Dựng tài liệu ghi chú từ tin nhắn (hàm) | Tiêu đề 80 ký tự, tên người gửi, tạo ghi chú thật | Unit biên 80 + E2E |
| US-70.AC2 | Biểu mẫu tạo sự kiện từ tin điền sẵn đúng 120 ký tự đầu | Xác nhận lưu từ biểu mẫu | E2E lưu sự kiện từ tin |
| US-70.AC3 | Hủy biểu mẫu: không tạo sự kiện nào | Nhập thời gian kết thúc trước thời gian bắt đầu | E2E nhập thời gian sai |
| US-71.AC1 | Mốc thời gian đúng; chỉ lấy dữ liệu của người dùng, sắp theo thời gian | Giới hạn 6/4/4/5/5 mục và 4 thẻ trên giao diện; thao tác lời mời | E2E tổng quan có > 6 sự kiện |
| US-71.AC2 | Hàm cập nhật ghi chú gần đây, giữ tối đa 5 mục | Sự kiện Socket.IO thật tới trang tổng quan | E2E hai trình duyệt |
| US-71.AC3 | Thiếu ngày, ngày ngược, ngày không tồn tại đều nhận 400 | Thông báo trên giao diện | E2E bộ lọc tùy chỉnh |
| US-71.AC4 | Tài khoản mới gọi 8 nguồn đều 200; một chỉ số lỗi không kéo theo chỉ số khác (giả lập) | Nút Thử lại riêng cho mục lỗi | E2E với một nguồn lỗi |
| US-72.AC1 | Tính theo ngày, theo nhóm lịch, tỷ lệ liên kết (giả lập) | Biểu đồ và chuyển tab trên giao diện | E2E thống kê cá nhân |
| US-72.AC2 | Nhật ký tháng 31 ngày, năm 12 tháng, đúng số liệu (giả lập) | Bốn mức màu, bấm vào ô | E2E nhật ký |
| US-72.AC3 | Hàm nhận biết khoảng không có dữ liệu | Trạng thái trống của biểu đồ và nhật ký | E2E tài khoản mới |
| US-73.AC1 | 55 thông báo chỉ trả 50; đếm chưa đọc (giả lập) | Làm mới 90 giây/khi mở menu/khi quay lại tab | E2E chuông thông báo |
| US-73.AC2 | Đánh dấu đã đọc trong CSDL, không đụng thông báo người khác | Điều hướng tới màn hình tương ứng | E2E bấm thông báo |
| US-73.AC3 | Mọi thông báo của người dùng chuyển sang đã đọc | Số trên chuông về 0 | E2E chuông thông báo |
| US-73.AC4 | Bấm Tham gia trong menu thông báo: khách chuyển accepted và sự kiện hiện trên lịch | Từ chối, và Duyệt/Từ chối yêu cầu tham gia | E2E các nút còn lại |
| US-74.AC1 | HTML in đúng khổ Letter ngang và lề; tạo tệp PDF A4, A5 | Lề tùy chỉnh 5–50 mm; đọc lại PDF; hộp thoại | Phân tích PDF tạo ra; E2E xuất báo cáo |
| US-74.AC2 | Tạo CSV và workbook ExcelJS thật, đúng giá trị | Tải về từ trình duyệt | E2E tải tệp |
| US-74.AC3 | Lỗi khi tạo tệp Excel hiện thông báo rõ ràng | Lỗi khi tạo tệp PDF | E2E ép lỗi PDF |
| US-75.AC1 | Lọc theo trạng thái, tìm theo email, phân trang đúng dữ liệu thật | Sắp xếp, lọc vai trò, 4 thẻ tổng hợp, mặc định 15 | API từng bộ lọc; E2E |
| US-75.AC2 | Lý do 4 và 501 ký tự bị từ chối; khóa thu hồi phiên, có thư, mở khóa đăng nhập lại được | Ngắt kết nối trò chuyện; thư thật | Integration socket khi bị khóa |
| US-75.AC3 | Nâng, hạ quyền đúng; tài khoản pending không nâng được | Hạ quyền thu hồi phiên trong CSDL | Đếm Session sau hạ quyền |
| US-75.AC4 | Endpoint thu hồi trả 200 | Phiên bị vô hiệu hóa trong CSDL và thông báo cho người dùng | Tạo Session trước khi thu hồi và kiểm tra revokedAt, Notification |
| US-75.AC5 | Máy chủ từ chối tự khóa, tự đổi vai trò, tự thu hồi, khóa admin khác, đổi trùng vai trò; admin cuối cùng (giả lập) | Ẩn nút trên giao diện | E2E trang quản trị |
| US-76.AC1 | Chi tiết có nội dung tin gốc | Số lần vi phạm trước, 3 tin trước/sau, danh sách người báo cáo, mặc định Chờ xử lý | API có 7 tin ngữ cảnh |
| US-76.AC2 | Gỡ nội dung cập nhật tin và báo cáo; ghi chú ngắn bị từ chối | Cảnh cáo, khóa, bỏ qua thành công trên CSDL thật; vô hiệu nút khóa | API từng hành động |
| US-76.AC3 | 51 mục và khóa hàng loạt bị từ chối; hai báo cáo được bỏ qua trong CSDL | Số lượng trả về khi có mục bỏ qua/thất bại trên CSDL thật | Assertion resolvedCount/skippedCount/failedCount qua HTTP |
| US-76.AC4 | Xử lý lần hai bị từ chối | Chế độ chỉ đọc trên giao diện | E2E mở báo cáo đã xử lý |
| US-77.AC1 | Khoảng 365 ngày hợp lệ; ≤ 45 ngày theo ngày, dài hơn theo tháng (hàm) | Đối chiếu 4 thẻ với CSDL; 6 chỉ số chuyển đổi | API so số liệu với dữ liệu mẫu |
| US-77.AC2 | Để trống, ngày ngược, 366 ngày nhận 400 kèm lỗi trường | Lỗi hiện tại bộ lọc | E2E bộ lọc thống kê |
| US-77.AC3 | CSV tải được từ máy chủ; Excel, PDF, in tạo được tệp | Đọc lại giá trị trong Excel/PDF; các khổ giấy A5/Letter | Mở lại workbook và so giá trị |
| US-78.AC1 | Đủ 4 thành phần, MongoDB có độ trễ; trang Tình trạng hiển thị đúng trạng thái từng dịch vụ | Môi trường và thời gian hoạt động chưa có assertion | Thêm assertion môi trường/thời gian chạy |
| US-78.AC2 | Dịch vụ chưa cấu hình, Socket.IO tắt, email/Google không kết nối được hoặc bị từ chối không bị báo bình thường (DEV-09 đã sửa) | Gián đoạn thật của Resend/Google chưa kiểm (lỗi được giả lập ở tầng mạng) | Kiểm tra trên staging với khóa thử nghiệm |
| US-79.AC1 | Đếm đúng tài khoản chờ > 7 ngày và thông báo đã đọc > 30 ngày trên CSDL | Phiên/OTP hết hạn, thùng rác; ngưỡng 14/30 và 60/90 ngày; giao diện | Integration đủ 4 hạng mục |
| US-79.AC2 | Trả danh sách tài khoản đủ điều kiện | Giới hạn 50; hộp thoại | Integration 51 bản ghi |
| US-79.AC3 | Chỉ xóa bản ghi đủ điều kiện, trả đúng số lượng, tổng sau dọn bằng 0 | Giới hạn 50 ghi chú/lượt; dọn riêng từng mục; hộp thoại | Integration 51 ghi chú |
| US-79.AC4 | Người dùng thường nhận 403 | Vô hiệu hóa nút khi số lượng bằng 0 | E2E trang bảo trì |
| NFR-01 | Mật khẩu bcrypt 12, OTP bcrypt 10, refresh token SHA-256; 5 API tiêu biểu không trả trường nhạy cảm | Chưa quét phản hồi của toàn bộ API | Duyệt phản hồi mọi endpoint GET có dữ liệu mẫu |
| NFR-05 | Máy chủ chặn ảnh > 10 MB, ảnh giả, định dạng ngoài JPEG/PNG/WebP (DEV-12 đã sửa), tệp chat > 50 MB, tệp rỗng và định dạng lạ | Máy chủ không giới hạn tổng 50 MB/10 tệp mỗi tin; quét phụ thuộc và bí mật thuộc Chương 5 | Làm rõ yêu cầu giới hạn tổng ở máy chủ |
| NFR-06 | Mốc nhắc gửi trễ dưới 30 giây, đúng một lần; mốc 7 và 28 ngày, lặp hằng năm và ngày trong tuần đúng quy tắc (DEV-10, DEV-11 đã sửa) | Chu kỳ worker Google 3 giây | Test chu kỳ worker |
| NFR-07 | k6, 200 người dùng, 0 lỗi: 1 tiến trình API p95 1.213 ms (KHÔNG ĐẠT); 3 tiến trình API p95 168 ms (ĐẠT) sau tối ưu truy vấn | Chưa đo trên staging/production; cấu hình nhiều tiến trình chưa được triển khai | Chạy workflow perf-nfr07 trên staging sau khi chọn cấu hình triển khai |
| NFR-09 | 7 bề rộng × 8 trang × 2 ngôn ngữ × 2 chế độ màu không tràn ngang | Trang khác (thùng rác, quản trị, soạn ghi chú), trang có nhiều dữ liệu | Mở rộng danh sách trang có dữ liệu mẫu |
| NFR-10 | MongoDB mất kết nối, dịch vụ chưa cấu hình hoặc không phản hồi được báo rõ | Hoạt động ≥ 99% (Chương 7) | Giám sát uptime khi chạy thử |
