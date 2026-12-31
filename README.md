# Báo Cáo Vệ Sinh

Trang web: https://baocao.manhnt-vh.workers.dev
Luồng: trình duyệt → Cloudflare Worker (đăng nhập Google) → Apps Script → Sheet + Drive

    wrangler.jsonc       cấu hình Cloudflare
    src/worker.js        API: đăng nhập, phiên 7 ngày, chuyển tiếp sang Apps Script
    public/              giao diện (mobile + desktop)
    apps-script/Code.gs  mã dán vào Google Apps Script

Làm theo đúng thứ tự dưới đây. Bước 4 sẽ thay trang Apps Script cũ, nên làm sau cùng, ngoài giờ gửi báo cáo.

## Mục "Chỉ số Máy Game"
Dùng Sheet `1dflZBRfAV0JlA0dmnJBUnC2bNha26nwS4_vviyG4pGU` (có 2 tab "Phân Quyền" và "DATA", cấu trúc như báo cáo vệ sinh)
và thư mục Drive `1WQYBVR1YdcLKUciAt-7Sv_Cri8EM8gwA`. Tài khoản deploy Apps Script phải có quyền **Chỉnh sửa** cả hai.
Không cần Apps Script thứ hai: script của báo cáo vệ sinh phục vụ cả hai mục.

## Cập nhật từ bản trước
1. Apps Script: dán `Code.gs` mới, chọn hàm `kiemTra` rồi bấm **Run**, chấp nhận cấp quyền, xem log có 2 dòng OK.
2. Deploy → Manage deployments → bút chì → Version: **New version** → Deploy.
3. GitHub: tải đè `src/`, `public/`, `apps-script/` rồi commit. Cloudflare tự deploy.

## 1. GitHub
1. Tạo repository Private tên `baocao`.
2. Giải nén, tải toàn bộ nội dung thư mục `baocao` lên (Add file → Upload files, kéo thả cả thư mục con).
   Hoặc dùng lệnh:

       git init && git add . && git commit -m "Bao cao ve sinh"
       git branch -M main
       git remote add origin https://github.com/TAI_KHOAN/baocao.git
       git push -u origin main

## 2. Cloudflare
1. Workers & Pages → Create → Import a repository → chọn `baocao`.
2. Project name: `baocao` (phải trùng `name` trong wrangler.jsonc).
3. Deploy command: `npx wrangler deploy`. Build command để trống.
4. Vào Worker → Settings → Variables and Secrets → thêm **Secret** tên `API_SECRET`,
   giá trị là chuỗi ngẫu nhiên dài (từ 32 ký tự). Không đưa chuỗi này lên GitHub.

Từ đó mỗi lần push lên `main`, Cloudflare tự deploy.

## 3. Google Cloud Console
APIs & Services → Credentials → mở OAuth Client ID (loại Web application):
- Authorized JavaScript origins: `https://baocao.manhnt-vh.workers.dev`

## 4. Apps Script
1. Sao lưu `Code.gs` và `index.html` cũ.
2. Thay `Code.gs` bằng `apps-script/Code.gs`. Có thể xóa `index.html`.
3. Project Settings → Script Properties → thêm `API_SECRET` (cùng giá trị ở bước 2).
4. Deploy → Manage deployments → biểu tượng bút chì → Version: **New version**,
   Execute as: **Me**, Who has access: **Anyone** → Deploy. Cách này giữ nguyên URL.

"Anyone" là bắt buộc vì Worker không đăng nhập Google Workspace. Dữ liệu vẫn được khóa bằng `API_SECRET`.
Nếu không thấy lựa chọn "Anyone", quản trị viên Google Workspace funnykids.com.vn đang chặn, cần nhờ họ mở.

## Kiểm tra sau khi chạy
- Đăng nhập bằng một email có trong sheet "Phân Quyền".
- Gửi 1 ảnh, xem dòng mới trong sheet DATA và ngày đó chuyển xanh.
- Thử một email không được phân quyền: phải bị từ chối.
