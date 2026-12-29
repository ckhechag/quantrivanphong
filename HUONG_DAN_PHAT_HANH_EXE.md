# Hướng dẫn phát hành file cài đặt `.exe` & Tự động cập nhật (Auto-Update) cho MY WORK

Tài liệu này hướng dẫn từng bước để biến mã nguồn **MY WORK** thành file cài đặt Windows **`MY-WORK-Setup-<phiên_bản>.exe`**, phát hành tự động lên **GitHub Releases**, và bật cơ chế tự động cập nhật (`electron-updater`).

---

## 1. Cấu hình kho lưu trữ GitHub (Tự nhận diện tự động)

Mục `"build" -> "publish"` trong `package.json` đã được cấu hình `{ "provider": "github" }` để `electron-builder` **tự động nhận diện** `owner` và `repo` từ kho GitHub hiện tại khi chạy GitHub Actions — bạn **không cần** sửa tay chuỗi giữ chỗ nào nữa.

> Lưu ý: Repo nên ở chế độ **Public** để người dùng tải bản cài đặt và `electron-updater` kiểm tra bản mới mà không cần token cá nhân.

Khi chạy thủ công trong tab **Actions → Release MY WORK Windows EXE → Run workflow**:
- Giữ `publish_release = false` (mặc định) để chỉ build `.exe` và tải qua mục **Artifacts** (không tạo Release, không sợ trùng tag).
- Tick `publish_release = true` nếu bạn muốn đăng trực tiếp lên **GitHub Releases**.

---

## 2. Đẩy mã nguồn lên GitHub lần đầu

Trên máy tính (đã cài Git và Node.js 20+), chạy các lệnh:

```bash
git init
git add .
git commit -m "feat: phat hanh MY WORK Desktop v1.0.0"
git branch -M main
git remote add origin https://github.com/TEN_GITHUB_CUA_BAN/TEN_REPO_CUA_BAN.git
git push -u origin main
```

---

## 3. Phát hành file cài đặt `.exe` đầu tiên (`v1.0.0`)

Đảm bảo `"version"` trong `package.json` khớp với tag sắp tạo (ví dụ `"1.0.0"`), sau đó chạy:

```bash
git tag v1.0.0
git push origin v1.0.0
```

GitHub Actions (`.github/workflows/release-exe.yml`) sẽ tự động chạy trên máy chủ Windows:
1. Cài dependencies (`npm ci`).
2. **Chạy kiểm chứng bắt buộc Lịch Khmer Chankitek** (`npm run verify:khmer`) — đảm bảo `29/12/2026` luôn là **`5 Roch` (`៥ រោច`) tháng `Meakaseir` (`មិគសិរ`)**.
3. Kiểm tra TypeScript cho cả giao diện web và Electron (`npm run typecheck`).
4. Build Vite (`dist/`) + biên dịch Electron (`dist-electron/`).
5. Đóng gói **`MY-WORK-Setup-1.0.0.exe`**, `latest.yml`, `.blockmap` bằng `electron-builder`.
6. Tự động tạo **GitHub Release** `v1.0.0` và đính kèm bộ cài.

Vào tab **Releases** trên GitHub để tải file `MY-WORK-Setup-1.0.0.exe` và cài đặt trên Windows.

> Nếu chỉ muốn chạy thử đóng gói mà chưa tạo Release, vào tab **Actions → Release MY WORK Windows EXE → Run workflow** để tải artifact lưu trong 14 ngày.

---

## 4. Quy trình phát hành bản cập nhật mới (ví dụ `v1.0.1`)

Mỗi khi bạn sửa lỗi hoặc thêm tính năng mới:

1. Tăng `"version"` trong `package.json` (ví dụ `"1.0.0"` → `"1.0.1"`).
2. Commit & push code lên nhánh `main`:
   ```bash
   git add .
   git commit -m "feat: mo ta tinh nang moi"
   git push origin main
   ```
3. Tạo và đẩy tag mới khớp với `package.json`:
   ```bash
   git tag v1.0.1
   git push origin v1.0.1
   ```
4. Chờ GitHub Actions hoàn tất (khoảng 3–5 phút) và xuất Release `v1.0.1` kèm file `latest.yml`.

---

## 5. Cách tính năng Tự động cập nhật & Pop-up hoạt động trên Windows

- **Tự động cập nhật**:
  - Khi mở bản `.exe` đã cài đặt, phần mềm tự kiểm tra GitHub Releases sau 5 giây và lặp lại mỗi 4 giờ.
  - Khi có phiên bản mới, nút **Cập nhật** trên thanh tiêu đề hiện chấm đỏ báo **Có bản mới** và popup nhỏ xuất hiện ở góc dưới phải.
  - Người dùng cũng có thể bấm nút **Cập nhật** hoặc chuột phải vào biểu tượng khay hệ thống (System Tray) chọn **Kiểm tra cập nhật...**.
  - Bạn có thể bật/tắt tùy chọn **Tự động tải ngầm** ngay trong cửa sổ Cập nhật; khi tải xong, nhấn **Khởi động lại & Cài đặt ngay** hoặc tắt app để tự cài đặt.
- **Điều khiển cửa sổ Pop-up Windows**:
  - Thanh tiêu đề màu đỏ `#C1272D` hỗ trợ kéo di chuyển, giữ nguyên nút **Thu nhỏ / Phóng to / Đóng** gốc Windows, Snap Layouts và **nắm kéo tự do 4 góc / 4 cạnh**.
  - Nút **Ghim nổi** (`Always on Top`) giữ MY WORK luôn nằm trên Word, Excel, trình duyệt...
  - Phím tắt toàn cục **`Ctrl + Shift + M`** gọi nhanh pop-up từ bất kỳ màn hình nào (có thể bật/tắt trong cửa sổ Cập nhật).
  - Bấm nút **Đóng (X)** sẽ ẩn gọn xuống khay hệ thống (System Tray); chọn **Thoát hẳn phần mềm** trong menu chuột phải Tray để thoát hoàn toàn.
- **Lưu ý về Đăng nhập Google OAuth trên Desktop**:
  - Do chính sách bảo mật của Google chặn OAuth bên trong cửa sổ nhúng Electron (`403 disallowed_useragent`), bản Windows Desktop hoạt động đầy đủ ở chế độ **lưu trữ cục bộ** cho cả 4 phân hệ. Khi cần đồng bộ Google Drive / Google Calendar, hãy sử dụng bản web trên trình duyệt chuẩn (Chrome/Edge).

---

## 6. Kiểm tra nhanh trên máy local trước khi đẩy tag

```bash
npm run verify:khmer   # Kiểm chứng thuật toán Lịch Khmer Chankitek
npm run typecheck      # Kiểm tra kiểu TypeScript Web + Electron
npm run build          # Build dist/ và dist-electron/
```

Trên Windows, có thể chạy thử đóng gói cục bộ (không publish):

```bash
npm run dist:win
```
