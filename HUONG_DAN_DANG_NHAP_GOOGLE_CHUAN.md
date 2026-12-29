# Hướng dẫn cài đặt Đăng nhập Google chuẩn RFC 8252 cho MY WORK (Windows `.exe` & Web)

Tài liệu này hướng dẫn từng bước cấu hình **Google Cloud Console** để tính năng **Đăng nhập bằng Google**, **Google Drive (`drive.file`)** và **Google Calendar (`calendar.events`)** hoạt động hợp lệ, không bị lỗi `403: disallowed_useragent`, tuân thủ chính sách bảo mật của Google.

---

## 1. Kiến trúc bảo mật đã tích hợp sẵn

- **Trên Windows Desktop (`.exe`)**:
  - Sử dụng **trình duyệt mặc định của hệ điều hành** (Chrome / Edge / Firefox) kết hợp máy chủ nhận phản hồi **Loopback** tạm thời (`http://127.0.0.1:<cổng_ngẫu_nhiên>/oauth/callback`).
  - Bảo mật **PKCE `S256`** (RFC 7636) và mã chống giả mạo CSRF **`state`** 32-byte.
  - Mã hóa `refresh_token` bằng **Electron `safeStorage`** (Windows DPAPI) vào `auth-session.enc`, **không lưu plaintext trong `localStorage`**.
  - Tự động làm mới `access_token` im lặng trước khi hết hạn 5 phút.
  - Khi bấm **Ngắt kết nối & Đăng xuất an toàn**, ứng dụng gửi yêu cầu thu hồi token tới `oauth2.googleapis.com/revoke`, xóa sạch `auth-session.enc` và đăng xuất Firebase Auth.
- **Trên trình duyệt Web**:
  - Sử dụng `Firebase Auth signInWithPopup(auth, GoogleAuthProvider)` chuẩn.
- **Nguyên tắc quyền tối thiểu (Incremental Authorization)**:
  - **Bước 1 (Đăng nhập)**: Chỉ xin `openid email profile` (không nhạy cảm).
  - **Bước 2 (Kết nối Drive khi người dùng bấm)**: Chỉ xin **`https://www.googleapis.com/auth/drive.file`** (chỉ thấy tệp/thư mục do chính MY WORK tạo ra; **không** dùng scope rộng `drive`).
  - **Bước 3 (Đồng bộ Lịch khi bật)**: Chỉ xin **`https://www.googleapis.com/auth/calendar.events`** kèm `include_granted_scopes=true`.

---

## 2. Tạo dự án & Bật API trên Google Cloud Console

1. Truy cập [https://console.cloud.google.com/](https://console.cloud.google.com/) và chọn đúng project Firebase của **MY WORK**.
2. Vào **APIs & Services → Library**, lần lượt tìm và bấm **Enable** cho:
   - **Google Drive API**
   - **Google Calendar API**

---

## 3. Cấu hình OAuth Consent Screen & Chuyển sang Production

1. Vào **APIs & Services → OAuth consent screen** (hoặc **Google Auth Platform → Branding / Audience / Data Access**).
2. Chọn **External** và điền thông tin tối thiểu:
   - **App name**: `MY WORK`
   - **User support email**: email quản trị của bạn
   - **Developer contact information**: email quản trị của bạn
3. Trong mục **Scopes / Data Access → Add or Remove Scopes**, khai báo đúng 5 quyền tối thiểu sau:
   - `openid`
   - `.../auth/userinfo.email`
   - `.../auth/userinfo.profile`
   - `https://www.googleapis.com/auth/drive.file` *(Non-sensitive — chỉ truy cập tệp do MY WORK tạo)*
   - `https://www.googleapis.com/auth/calendar.events` *(Chỉ đồng bộ sự kiện nhắc việc)*
   > **Cảnh báo:** Tuyệt đối **KHÔNG** thêm quyền rộng `https://www.googleapis.com/auth/drive` (thuộc nhóm Restricted Scope, sẽ yêu cầu kiểm định bảo mật phức tạp).
4. Trong mục **Audience / Publishing status**:
   - Khi thử nghiệm nội bộ: để chế độ **Testing** và thêm email của bạn vào **Test users**.
   - Khi phát hành cho nhiều người dùng: bấm **Publish App** để chuyển sang chế độ **Production** (mọi tài khoản Google đều đăng nhập được mà không bị giới hạn danh sách Test Users).

---

## 4. Tạo OAuth 2.0 Client ID loại **Desktop app** (Cho file `.exe`)

1. Vào **APIs & Services → Credentials → + Create Credentials → OAuth client ID**.
2. Tại **Application type**, chọn bắt buộc là **`Desktop app`** *(KHÔNG chọn Web application cho file `.exe`)*.
3. Đặt tên: `MY WORK Windows Desktop`.
4. Bấm **Create** và sao chép 2 giá trị:
   - **Client ID** (dạng `1234567890-xxxx.apps.googleusercontent.com`)
   - **Client Secret** (dạng `GOCSPX-...`)

> Vì là loại **Desktop app**, Google cho phép tự động dùng `http://127.0.0.1:<port>/oauth/callback` ở mọi cổng ngẫu nhiên theo chuẩn **RFC 8252** mà bạn không cần khai báo thủ công từng cổng.

---

## 5. Khai báo biến môi trường (`.env`)

Tạo tệp `.env` cùng cấp với `package.json` (dựa theo `.env.example`):

```env
# Firebase Web Config (dùng cho kết nối Firebase Auth & Firestore)
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_APP_ID=...

# Google OAuth 2.0 Desktop Client (chỉ dùng phía Electron Main Process)
GOOGLE_DESKTOP_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_DESKTOP_CLIENT_SECRET=...
```

> **Lưu ý bảo mật:**
> - **KHÔNG** gắn tiền tố `VITE_` cho `GOOGLE_DESKTOP_CLIENT_SECRET` để không bao giờ bị đóng gói lộ vào mã JavaScript giao diện web.
> - **KHÔNG** commit tệp `.env` lên GitHub công khai (`.gitignore` đã tự động bỏ qua `.env*`).

---

## 6. Kiểm tra Firebase Authentication

1. Mở [Firebase Console](https://console.firebase.google.com/) → **Authentication → Sign-in method**.
2. Đảm bảo nhà cung cấp **Google** đang ở trạng thái **Enabled**.
3. Sau khi đăng nhập qua trình duyệt hệ thống, Electron chuyển `id_token` và `access_token` vào Firebase bằng `signInWithCredential(auth, GoogleAuthProvider.credential(idToken, accessToken))` để `auth.currentUser.uid` luôn khớp với quy tắc bảo mật `firestore.rules`.

---

## 7. Khắc phục lỗi thường gặp

- **`Chưa cấu hình GOOGLE_DESKTOP_CLIENT_ID`**: Kiểm tra lại tệp `.env` đặt đúng thư mục gốc ứng dụng (hoặc cạnh `resources/` trên bản `.exe`) và điền đủ `GOOGLE_DESKTOP_CLIENT_ID`.
- **`invalid_client`**: Đảm bảo Client ID thuộc loại **Desktop app** và `GOOGLE_DESKTOP_CLIENT_SECRET` (nếu có) khớp chính xác.
- **`access_denied`**: Tài khoản người dùng chưa có trong **Test users** (khi app còn ở chế độ Testing) hoặc người dùng bấm Hủy trên màn hình đồng ý.
- **`auth/unauthorized-domain` (trên Web)**: Thêm tên miền web vào **Firebase Console → Authentication → Settings → Authorized domains**.
