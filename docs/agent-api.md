# API cho app quản lý (`agent/v1`)

`POST /api/agent` là cửa để app quản lý (hub) đọc số liệu và ghi dữ liệu thay chủ app. Mọi app con dùng chung giao thức này, nên hub thêm app mới chỉ bằng địa chỉ và khóa.

## Khóa

Đặt `HUB_API_KEY` (ít nhất 32 ký tự, `openssl rand -hex 32`) trên Vercel rồi deploy lại. Hub gửi `Authorization: Bearer <khóa>`. Đổi giá trị là thu hồi khóa cũ; bỏ trống là đóng cửa. Khóa chỉ có tác dụng ở route này, không mở được trang hay action nào khác.

## Các lệnh (`op`)

| `op`       | Gửi                               | Trả về                                                            |
| ---------- | --------------------------------- | ----------------------------------------------------------------- |
| `manifest` |                                   | tên app, lời dặn cho AI, danh sách công cụ (JSON Schema), `image` |
| `call`     | `tool`, `args`                    | `{type:"data"}`, `{type:"proposal"}` hoặc `{type:"link"}`         |
| `execute`  | `kind`, `input`, `idempotencyKey` | `message`, `href`, `undo` nếu hoàn tác được                       |
| `undo`     | `kind`, `input` lấy từ `undo`     | `message`                                                         |
| `image`    | `image` (data URL), `text`        | `message`, `proposals`                                            |
| `summary`  | `from`, `to` (gồm cả hai ngày)    | số chính, chi theo danh mục, chi mỗi ngày, việc cần chú ý         |

`call` không bao giờ ghi. Công cụ ghi trả một đề xuất; hub hiện cho người dùng, họ bấm xác nhận thì hub mới gửi `execute`. Gửi lại cùng `idempotencyKey` không ghi hai lần với các thao tác tạo mới.

Lỗi luôn có dạng `{ "error": { "code", "message" } }`. Cài đặt của app và của AI tự động không đổi được qua cửa này.
