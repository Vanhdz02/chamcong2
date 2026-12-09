# Chấm Công — Kế hoạch ứng dụng Quản lý Nhân công

Ứng dụng Android (cài qua file `.apk`, không qua Play Store) dùng để chấm công, tính lương ngày công, và quản lý tạm ứng/thanh toán cho nhân công thời vụ/công nhật. Chạy hoàn toàn offline trên điện thoại, một người dùng duy nhất, không cần đăng nhập, không cần server.

## 1. Kiến trúc & công nghệ

- **Frontend:** React + TypeScript, đóng gói thành APK Android bằng **Capacitor** (WebView shell).
- **Lưu trữ dữ liệu:** **IndexedDB** thông qua thư viện **Dexie.js** — toàn bộ dữ liệu nằm trên máy, không đồng bộ mạng.
- **Không có backend/API/database server.** Không cần đăng nhập.
- **Ngôn ngữ giao diện:** Tiếng Việt.
- **Đơn vị tiền tệ:** VNĐ, số nguyên (không thập phân), hiển thị có dấu phân cách hàng nghìn (vd: `500.000`).
- **Điều hướng:** Thanh tab dưới cùng (bottom tab bar) với 3 mục: **Hôm nay**, **Nhân viên**, **Tổng quan**.

## 2. Mô hình dữ liệu

### 2.1. Personnel (Nhân công)
| Trường | Kiểu | Ghi chú |
|---|---|---|
| id | string/uuid | khóa chính |
| name | string | họ tên |
| dob | date | ngày sinh |
| phone | string | số điện thoại |
| idNumber | string | số CMND/CCCD |
| startDate | date | ngày bắt đầu làm |
| dailyWage | number (VNĐ) | mức lương ngày **hiện tại**, dùng làm mặc định khi chấm công mới |
| status | enum: Active / Inactive | nhân công đã nghỉ việc thì chuyển Inactive, không xóa |

Lương của mỗi nhân công có thể thay đổi theo thời gian (tăng lương). Khi thay đổi `dailyWage`, các ngày công **đã chấm trước đó không bị ảnh hưởng** vì mỗi bản ghi công đã lưu sẵn mức lương tại thời điểm đó (xem 2.2).

### 2.2. WorkdayEntry (Ngày công)
| Trường | Kiểu | Ghi chú |
|---|---|---|
| id | string/uuid | khóa chính |
| personnelId | ref → Personnel | |
| date | date | ngày công (mỗi nhân công chỉ có tối đa 1 bản ghi/ngày) |
| status | enum: Full / Half / Absent | Cả ngày / Nửa ngày / Vắng |
| wageRateSnapshot | number (VNĐ) | copy từ `dailyWage` của nhân công **tại thời điểm chấm công**, không đổi về sau |

Tiền công của một ngày = `wageRateSnapshot` (nếu Full) hoặc `wageRateSnapshot / 2` (nếu Half, luôn đúng bằng 50%, không nhập tay) hoặc `0` (nếu Absent).

### 2.3. Transaction (Giao dịch: Thanh toán / Tạm ứng)
| Trường | Kiểu | Ghi chú |
|---|---|---|
| id | string/uuid | khóa chính |
| personnelId | ref → Personnel | |
| date | date | ngày giao dịch |
| type | enum: Payment / Advance | Thanh toán (trừ vào lương đã tích lũy) / Tạm ứng (ứng trước, trừ vào lương tương lai) |
| amount | number (VNĐ) | |

Một lần rút tiền có thể sinh ra **hai** bản ghi Transaction riêng biệt (một Payment + một Advance) — xem mục 4.

### 2.4. Công thức tính số dư (Remaining Balance)

```
TotalEarned    = Σ (tiền công mỗi WorkdayEntry của nhân công đó)
TotalPaid      = Σ amount của các Transaction type=Payment
TotalAdvanced  = Σ amount của các Transaction type=Advance

RemainingBalance = TotalEarned − TotalPaid − TotalAdvanced
```

- `RemainingBalance` dương: số tiền đã làm ra nhưng chưa nhận.
- `RemainingBalance` **âm**: nhân công đang nợ (đã tạm ứng vượt quá số đã tích lũy), sẽ tự động được bù dần khi có thêm ngày công mới (không có bước "trả nợ" thủ công riêng).
- Số dư này hiển thị nguyên dạng (có thể âm), **không** được làm tròn về 0.

## 3. Chức năng chấm công (tab "Hôm nay")

- Màn hình mặc định khi mở app.
- Hiển thị danh sách tất cả nhân công **đang Active**, cho một ngày được chọn (mặc định là hôm nay, có thể lùi ngày để chấm công bù cho ngày trước).
- Với mỗi nhân công: chạm để chọn trạng thái **Cả ngày / Nửa ngày / Vắng** cho ngày đang xem.
- Nếu đã có bản ghi công cho ngày đó, sửa lại sẽ ghi đè trạng thái (có cảnh báo xác nhận — xem mục 6).
- Nhân công Inactive không hiện ở đây.

## 4. Chức năng rút tiền (trong trang chi tiết nhân công)

Quy trình khi nhấn "Rút tiền" và nhập số tiền X:

1. Hệ thống lấy `RemainingBalance` hiện tại của nhân công đó.
2. **Nếu X ≤ RemainingBalance:** ghi 1 Transaction `Payment(X)`. Xong, không cần xác nhận thêm.
3. **Nếu X > RemainingBalance:**
   - Phần vượt quá = `X − RemainingBalance` (nếu `RemainingBalance` đang âm sẵn, toàn bộ X trở thành phần vượt quá).
   - Hiện **hộp thoại cảnh báo**: hiển thị rõ (a) số dư lương hiện tại (`RemainingBalance`), (b) số tiền tạm ứng sẽ phát sinh (phần vượt quá), hỏi "Bạn có chắc muốn tạm ứng thêm [X] không?"
   - **Nếu xác nhận (Có):** ghi 2 Transaction riêng biệt: `Payment(RemainingBalance nếu >0, ngược lại không tạo Payment)` + `Advance(phần vượt quá)`.
   - **Nếu từ chối (Không):** **hủy toàn bộ giao dịch**, không ghi gì cả, quay lại màn hình trước đó.

### Ví dụ
- Lương tích lũy hiện tại: 500.000. Nhập rút 700.000 → cảnh báo "Số dư hiện tại: 500.000. Bạn sẽ tạm ứng thêm 200.000?" → Đồng ý → ghi `Payment(500.000)` + `Advance(200.000)`. Từ chối → không ghi gì.
- Số dư đang là **−200.000** (đang nợ tạm ứng cũ). Nhập rút bất kỳ số tiền nào → toàn bộ số tiền đó thành `Advance` mới (vì không còn gì để trả từ lương tích lũy), vẫn hiện cảnh báo trước khi ghi.

## 5. Trang chi tiết nhân công

- Thông tin cá nhân: tên, ngày sinh, SĐT, CMND/CCCD, ngày vào làm, mức lương ngày hiện tại — có thể sửa.
- `RemainingBalance` hiển thị nổi bật ở đầu trang (có thể âm).
- Lịch sử chấm công: danh sách ngày công theo thời gian, có thể sửa/xóa từng ngày (có cảnh báo).
- Lịch sử giao dịch: danh sách Payment/Advance theo thời gian (ngày, loại, số tiền), có thể sửa/xóa từng giao dịch (có cảnh báo).
- Nút "Rút tiền" (xem mục 4).
- Nút chuyển trạng thái Active ⇄ Inactive.
- Nút "Xóa nhân công":
  - Nếu nhân công **chưa có** bất kỳ WorkdayEntry hoặc Transaction nào → cho phép xóa vĩnh viễn (có xác nhận).
  - Nếu **đã có** dữ liệu lịch sử → nút này bị vô hiệu hoặc chỉ cho phép chuyển sang Inactive, không cho xóa (để bảo toàn lịch sử lương).

## 6. Danh sách nhân viên (tab "Nhân viên")

- Danh sách tất cả nhân công (mặc định hiện cả Active và Inactive, có thể lọc), sắp xếp theo tên (A–Z).
- Có ô tìm kiếm ở đầu trang để lọc theo tên.
- Mỗi dòng hiện: tên + `RemainingBalance` hiện tại (số âm hiển thị khác màu, vd đỏ, để dễ nhận biết ai đang nợ tạm ứng).
- Chạm vào một dòng → mở trang chi tiết (mục 5).
- Nút "+ Thêm nhân công" → form nhập các trường ở mục 2.1.

## 7. Tổng quan (tab "Tổng quan")

Màn hình tóm tắt đơn giản, gồm:
- **Tổng đã thanh toán trong tháng** (tổng `Payment` trong tháng hiện tại, trên toàn bộ nhân công).
- **Tổng tạm ứng đang tồn đọng** (tổng các khoản Advance chưa được bù bằng ngày công mới, tức là tổng phần "nợ" thực tế — có thể tính bằng tổng `RemainingBalance` âm của tất cả nhân công).
- **Số nhân công đang hoạt động** (đếm Active).
- Danh sách nhanh: những nhân công có `RemainingBalance < 0` (đang nợ tạm ứng), để dễ theo dõi ai cần làm bù.

## 8. Cơ chế cảnh báo (Warning mechanisms)

| Hành động | Cảnh báo hiển thị |
|---|---|
| Sửa/ghi đè trạng thái ngày công đã có | "Ngày [x] của [tên] đã được chấm là [trạng thái cũ]. Xác nhận đổi thành [trạng thái mới]?" |
| Sửa hoặc xóa một Transaction (Payment/Advance) trong lịch sử | "Thao tác này sẽ thay đổi số dư lương của [tên]. Tiếp tục?" |
| Rút tiền vượt quá số dư hiện có (phát sinh tạm ứng) | "Số dư hiện tại của [tên]: [RemainingBalance]. Bạn sẽ tạm ứng thêm [số tiền vượt]. Tiếp tục?" — Có/Không. Không → hủy toàn bộ, không ghi gì. |
| Xóa vĩnh viễn một nhân công (chỉ khi chưa có lịch sử) | "Xóa vĩnh viễn [tên]? Hành động này không thể hoàn tác." |
| Chuyển nhân công sang Inactive | Cảnh báo nhẹ (không bắt buộc xác nhận mạnh) — nhắc rằng họ sẽ không xuất hiện ở màn hình chấm công hằng ngày nữa, nhưng lịch sử vẫn giữ nguyên. |

## 9. Sao lưu / Phục hồi dữ liệu (Backup)

- Không có server, không tự động đồng bộ mây.
- Chức năng **"Xuất dữ liệu"**: xuất toàn bộ dữ liệu (Personnel, WorkdayEntry, Transaction) ra 1 file JSON duy nhất, người dùng tự lưu/chia sẻ (Zalo, email, Google Drive, USB...).
- Chức năng **"Nhập dữ liệu"**: chọn lại file JSON đã xuất để khôi phục toàn bộ dữ liệu (dùng khi đổi điện thoại hoặc mất dữ liệu).
- Hiển thị nhắc nhở dạng banner: "Lần sao lưu gần nhất: X ngày trước" để nhắc người dùng sao lưu định kỳ.

## 10. Các quyết định đã chốt (tóm tắt nhanh)

- Dự án độc lập, không liên quan tới backend Printix hiện tại.
- 1 người dùng, không phân quyền, không đăng nhập.
- Offline hoàn toàn, không backend/API.
- Nửa ngày luôn = 50% lương ngày, không nhập tay riêng.
- Lương được snapshot theo từng ngày công, tăng lương không ảnh hưởng ngược lịch sử.
- Payment và Advance là 2 loại giao dịch riêng, tách bạch, không gộp chung.
- Số dư (RemainingBalance) có thể âm và hiển thị trực tiếp số âm, không quy về 0.
- Xóa nhân công chỉ được phép khi chưa có lịch sử; có lịch sử thì chỉ cho Inactive.
- Backup thủ công qua file JSON, không cloud tự động.
