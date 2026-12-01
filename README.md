# Ôn thi PTIT

Trang web tĩnh gọn nhẹ hỗ trợ ôn thi trắc nghiệm và tự luận từ các file đề PDF cho sinh viên **Học viện Công nghệ Bưu chính Viễn thông (PTIT)** — mở trực tiếp bằng trình duyệt mà không cần cài đặt hay build.

> **Lưu ý phạm vi hiện tại:** Kho lưu trữ hiện mới bao gồm tài liệu của **3 môn học thuộc Năm 3 — Kỳ 1, chuyên ngành Công nghệ thông tin (PTIT)**. Các môn học và học kỳ khác sẽ tiếp tục được cập nhật bổ sung trong thời gian tới.

---

## Nội dung các bộ đề hiện có

Tổng cộng **1.167 câu trắc nghiệm** và **58 câu tự luận**:

| Môn học | Bộ đề trên web | Số lượng | Tình trạng đáp án & giải thích | File nguồn |
| :--- | :--- | :---: | :--- | :--- |
| **Hệ điều hành** | Hệ điều hành (HĐH) | 269 câu (4 chương) | Đủ 100% đáp án & giải thích (đã hiệu đính 9 câu sai ở PDF gốc), kèm 16 ảnh minh họa | `300 câu HĐH key.pdf`, `300 câu HĐH - đề lý thuyết.pdf` |
| **Mạng máy tính** | Trắc nghiệm (INT1336) | 296 câu (8 phần) | Đủ 100% đáp án & giải thích (đã bổ sung 20 câu thiếu & hiệu đính 17 câu sai ở PDF gốc), kèm ảnh | `Ngân hàng Mạng máy tính.pdf` (Phần 1) |
| **Mạng máy tính** | Tự luận (INT1336) | 58 câu (6 phần) | Hỗ trợ đánh dấu trạng thái ôn tập & lưu ghi chú cá nhân | `Ngân hàng Mạng máy tính.pdf` (Phần 2) |
| **Mạng máy tính** | Ngân hàng ĐHTX | 314 câu | Đã bổ sung 100% đáp án & giải thích (gồm 60 câu bảng so khớp trích xuất bằng ảnh) | `Ngân hàng đề thi môn học Mạng máy tính.pdf` |
| **Lịch sử Đảng** | Lịch sử Đảng (PTIT) | 288 câu | Đủ 100% đáp án (trích từ bảng *Answer Keys* cuối file) | `Lịch sử đảng PTIT.pdf` |

---

## Tính năng chính

- **Chế độ Ôn tập:** Lọc theo chương/phần, tìm kiếm theo từ khóa, trộn câu hỏi và thứ tự đáp án, chấm ngay khi chọn kèm giải thích và phóng to hình ảnh minh họa.
- **Chế độ Thi thử:** Tùy chọn số lượng câu (`20 / 40 / 60 / Tất cả`), thời gian đếm ngược, trộn câu/đáp án, hỗ trợ cả chấm điểm sau khi nộp bài lẫn tùy chọn **Hiện đáp án ngay sau khi chọn**.
- **Chế độ Sai & Lưu:** Tự động tổng hợp các câu làm sai và các câu bạn đã đánh dấu để ôn tập trung.
- **Chế độ Tự luận:** Theo dõi tiến độ từng câu (*Chưa ôn / Cần xem lại / Đã thuộc*) và lưu dàn ý ghi chú riêng.
- **Tiện ích:** Bố cục 3 cột (bộ đề & bộ lọc bên trái, câu hỏi ở giữa, mục lục câu bên phải), hỗ trợ phím tắt (`A–E` / `1–5` chọn đáp án, `←` / `→` chuyển câu, `S` đánh dấu), giao diện Sáng / Tối và tự động lưu toàn bộ tiến độ vào `localStorage`.

---

## Cách sử dụng

### 1. Mở trang web ôn tập
- **Cách 1 (Nhanh nhất):** Mở trực tiếp file `web/index.html` bằng trình duyệt (Chrome, Edge, Firefox...).
- **Cách 2 (Server cục bộ):**
  ```bash
  python -m http.server 8000 --directory web
  ```
  Sau đó truy cập `http://localhost:8000`.

### 2. Trích xuất lại dữ liệu khi thêm hoặc sửa PDF
Yêu cầu Python 3 và thư viện `pypdf`:
```bash
python scripts/extract_questions.py
```
Script sẽ đọc các file PDF gốc, gộp dữ liệu hiệu đính/bổ sung từ `scripts/curated_answers.json`, trích xuất hình ảnh vào `web/assets/images/` và xuất lại `web/data/questions.json` cùng `web/data/questions.js`.

---

## Cấu trúc thư mục

```text
.
├── README.md
├── *.pdf                        # Các file đề thi PDF gốc (3 môn Năm 3 Kỳ 1 - CNTT PTIT)
├── scripts/
│   ├── extract_questions.py     # Script bóc tách câu hỏi, đáp án, giải thích & hình ảnh từ PDF
│   └── curated_answers.json     # Dữ liệu hiệu đính đáp án PDF sai & bổ sung giải thích
└── web/
    ├── index.html               # Giao diện chính (HTML thuần)
    ├── styles.css               # Bảng kiểu Sáng / Tối & bố cục 3 cột
    ├── app.js                   # Logic ôn tập, thi thử, tự luận & lưu tiến độ localStorage
    ├── data/
    │   ├── questions.json       # Dữ liệu câu hỏi chuẩn hóa
    │   └── questions.js         # Bản đóng gói window.EXAM_DATA (chạy trực tiếp file://)
    └── assets/images/           # Hình ảnh sơ đồ & bảng so khớp trích xuất từ PDF
```

---

## Kế hoạch cập nhật

- Tiếp tục bổ sung ngân hàng câu hỏi và tài liệu ôn thi cho các môn học tiếp theo của ngành **Công nghệ thông tin — PTIT**.
