# Bàn giao cho AI tiếp quản (cập nhật 07/12/2026)

Đọc `C:\Users\ADMIN\Desktop\Calude\THU-KY.md` trước: mục 0 có câu mở đầu, mục 2 quy định, mục 4 gu của anh, mục 5 việc còn dở. Sau đó đọc file này để biết chi tiết kỹ thuật. THU-KY.md ghi nhật ký từng việc theo giờ Việt Nam.

## Dự án là gì

Đây là web show "Xóm Trade · Động Đu Chart" phát trên TikTok Live. Có hai trang chính:

- **Overlay:** màn hình khách xem, khung dọc 1080×1920, đưa vào OBS bằng Browser Source.
- **Admin:** trang điều khiển show.

Show tự diễn được cả khi chưa nối TikTok. Phố hàng rong có 36 ghế khách (4 hàng × 8, thêm 4 ghế VIP) và một quán trà đá mini ở góc phải dưới. Phía trên là chart vàng XAU/USD lấy từ TradingView. Show có giọng đọc, nhạc nền, show ca nhạc, order nhạc bằng quà, tiểu phẩm, Bò/Gấu, vòng quay và các trò khác.

## Quy định của chủ dự án (bắt buộc)

- Lưu mọi file trong `C:\Users\ADMIN\Desktop\Calude` (máy DESKTOP-DOFIVS7), không lưu lên đám mây.
- Sau mỗi việc phải cập nhật `C:\Users\ADMIN\Desktop\Calude\THU-KY.md`: ngày giờ Việt Nam, việc đã làm, file đã sửa, việc còn dở.
- **Không** mở hay gửi đi các file cookie hoặc phiên đăng nhập TikTok:
  - `output/cookie-nick*.json`
  - `data/tiktok-sessions.json`
  - `output/chrome-profiles`
- **Không** kết nối TikTok Live thật khi chưa hỏi anh.
- **Không** commit `scripts/open-tiktok-chrome-profiles.mjs`. File này chứa cookie thô và phải để ngoài git.
- **Không** đẩy lên GitHub khi chưa hỏi. Hiện mọi commit chỉ nằm trên máy.
- Tải file về máy cần anh đồng ý rõ, kèm tên file, nguồn và dung lượng.
- Trả lời anh bằng tiếng Việt, gọi "anh", xưng "em".

## Chạy

- **Cách dễ nhất:** chạy `C:\Users\ADMIN\Desktop\Calude\CHAY-XOM-TRADE.cmd`. Nó mở cửa sổ "XOM TRADE SERVER" ở cổng 3001, dữ liệu nằm ở `output\qa-v2\data`.
  - Đừng dùng `start.cmd`, vì file này tự chạy `npm ci` và làm hỏng thư viện (thư viện cài bằng pnpm).
- **Chạy tay bằng PowerShell:** tắt tiến trình đang nghe cổng 3001, rồi chạy:

```powershell
$d = "C:\Users\ADMIN\Desktop\Calude\TIKTOK LIVE XOM TRADE"
Start-Process cmd.exe -ArgumentList "/k", "chcp 65001 >nul & cd /d `"$d`" & set PORT=3001& set HOST=127.0.0.1& set TILITA_DATA_DIR=$d\output\qa-v2\data& title XOM TRADE SERVER - dong cua so nay de tat& `"C:\Program Files\nodejs\node.exe`" server.js"
```

- **Các trang:**
  - Admin: http://127.0.0.1:3001/admin
  - Overlay: http://127.0.0.1:3001/overlay
  - Khách và admin chung một trang: http://127.0.0.1:3001/live-test
- **Node:** dùng `C:\Program Files\nodejs\node.exe` (bản 25). Lệnh `node` trong Git Bash là bản 20, thiếu WebSocket.
- **Thư viện:** nếu hỏng, cài lại bằng `pnpm install` (pnpm 11, theo pnpm-lock). Không dùng `npm ci`.
- **Test:** chạy `"C:\Program Files\nodejs\node.exe" --run test:ci`. Hiện đạt 85/85. Riêng `test/v2.test.js` lỗi vì thiếu gói `tiktok-live-proto` và không nằm trong bộ chính.
- **Muốn thử mà không đụng show thật:** chạy server thứ hai ở cổng 3011, với `TILITA_DATA_DIR` trỏ tới một bản sao dữ liệu.
- **Chụp màn hình bằng Chrome headless:** mỗi lần chụp dùng thư mục profile mới. Dùng lại profile thì Chrome lấy JS/CSS cũ trong cache, ảnh chụp sai.

## Sau mỗi lần sửa giao diện

- Tăng số phiên bản cache:
  - `public/overlay.html` có `overlay-v2.css?v=hang-rong-v5.39` và `overlay.js?v=hang-rong-v8.29`. Phiên bản overlay.js cũng nằm trong `public/live-test.html` và `test/voice-engine.test.js` (test kiểm tra con số này).
  - Các module JS import nhau có kèm `?v=`: overlay.js → hall.js `v5.20`, tea-stall.js `v1.1`, temple-art.js `v3.3` → experience.js `v5.13`; music-player `v1.2`; stage-lights `v1.3`; youtube-player `v1.0`.
- Báo anh bấm Ctrl+F5 ở overlay hoặc OBS.
- Sửa file nên dùng công cụ Edit hoặc script node. Đừng dùng heredoc Python có dấu `\`: cách này từng làm hỏng `admin.js`.

## Việc đã làm ngày 07/12/2026 (commit trên máy, chưa đẩy GitHub)

| Việc | File chính | Commit |
|---|---|---|
| Cài lại thư viện bằng pnpm, commit toàn bộ code lần đầu | — | d47a269 |
| Bố cục ghế: 3 hàng khách × 8 ghế và 4 ghế VIP (top quà) phía trước, có lối giữa | `public/js/experience.js` (HALL_LAYOUT), `public/js/hall.js`, `public/overlay-v2.css` | 2baced2 |
| Mượt 60fps; màn chào khách mới (giữ ghế 30 giây, đi bộ vào ghế, hiện tên và tag MỚI, giọng nữ chào) | `src/hall.js`, `public/js/hall.js`, `public/js/overlay.js` | 8d2a683 |
| Chart gọn: giá 2 số lẻ (nguồn FOREXCOM:XAUUSD), bỏ chip thừa | `public/js/overlay.js` (TV_EMBED_SYMBOLS), CSS | 8fcd1a3 |
| Bỏ viền TV, chart sát hai mép | `public/overlay-v2.css` | dbf1d9a |
| Nhạc nền dạng danh sách phát: xáo bài, chuyển bài đan nhau 4 giây, chọn thể loại, nút bài tiếp | `public/js/music-player.js`, `src/music.js`, `config/music.json` | e83119f, 8695d1e |
| Đèn sân khấu đổi theo thể loại; order nhạc bằng quà; show ca nhạc từ link YouTube (70% show, 30% nhạc nền) | `public/js/stage-lights.js`, `src/music-orders.js`, `public/js/youtube-player.js`, `server.js`, admin | fab64c4 |
| Bố cục mới: chart cao 850px, khách nhỏ lại và dồn lên, đáy màn hình chừa trống cho bình luận TikTok, bảng tên zoom ngược cho sắc nét, ô YouTube ở góc phải dưới trong khung sân khấu | `public/js/experience.js`, `public/js/hall.js`, CSS | fc22d9b |
| Chart kính gương: vành kính mờ, viền sáng mảnh, phản chiếu, vệt sáng lướt; ba nhãn đầu màn hình đổi sang kính tối | `public/overlay-v2.css` (khối cuối file), `public/overlay.html` (div `.chart-glass`) | a95256e |
| Nhân vật linh hoạt: mỗi ghế có nhịp riêng, lần lượt quay mặt ra khán giả (emoji mặt đổi theo không khí phố), ăn uống, lướt điện thoại, vươn vai, ngủ gật, vỗ tay, quạt; khi đang có bài show hoặc order thì cả xóm nhún theo nhạc (body có class `music-live`). Bảng tên và nhãn phố đổi sang kiểu kính hiện đại | `public/js/hall.js` (khối ACTIVITIES ở cuối file), `public/overlay-v2.css` (khối "Nhân vật linh hoạt"), `public/js/overlay.js` | 9c39514 |
| Tên hiện đủ, không cắt "...": hàm fitName trong hall.js co chữ từ 13,5px xuống 10,5px cho vừa; vẫn dài thì xuống 2 dòng 11px. Tách mỗi nhân vật ngồi thành 2 lớp đầu/thân (createPose trong temple-art.js, class .pose-head/.pose-body): luôn thở và ngó nghiêng; thêm động tác ngó, nói chuyện với người bên cạnh, cười rung, gật gù; ngủ gật, ăn, uống, xem điện thoại cử động bằng đầu | `public/js/hall.js`, `public/js/temple-art.js`, `public/overlay-v2.css` (2 khối cuối) | 064869a |
| 51 bài show YouTube | `config/show-songs.json` | 976ac27 |
| Người nhỏ hơn, 36 ghế (4 hàng, VISIBLE_HALL_CAPACITY=36); quán trà đá mini góc phải dưới: bình luận "đi uống trà đá", "sting", "cà phê", "bia"... thì nhân vật người đó đi ra quán, cô bán đưa đúng loại nước, uống rồi về ghế. Giới hạn 45 giây/người, 6 lượt/phút, hàng chờ 4. Ô YouTube dời xuống dưới quán | `src/tea-stall.js` (detectDrink, createTeaStallGate), `server.js` (gửi `tea_order`), `public/js/tea-stall.js`, `public/js/experience.js`, `src/hall.js` (xoay trang đủ người), CSS khối cuối | 7458674 |

## Cách các phần mới hoạt động

- **Nhạc:**
  - Thứ tự ưu tiên: bài order, rồi bài show (YouTube), rồi nhạc nền. Phần điều phối nằm trong `public/js/overlay.js`, xem `syncMusicDirector` và `nextShowSong`.
  - Khi một bài đang phát, nhạc nền và giọng đọc tự tắt; riêng lời cảm ơn quà vẫn đọc.
- **Show ca nhạc:**
  - Bật trong admin, mục "Show ca nhạc". Mỗi dòng nhập: `link YouTube | tên | ca sĩ | thể loại`.
  - Cấu hình nằm ở `config.show` (ratio 0.7, blockSize 3) và `config.showSongs`. Hiện có 51 bài (17 V-pop, 9 ballad/acoustic, 7 remix Việt, 9 pop US-UK, 6 EDM, 3 funk). Bản sao danh sách nằm ở `config/show-songs.json`; cấu hình đang chạy thì nằm trong dữ liệu `output/qa-v2/data`. Mọi link đều đã kiểm tra cho phép nhúng qua YouTube oEmbed. Bài nào YouTube chặn khi phát thì trình phát tự bỏ qua sang bài kế. Hai bài Bắc Bling và Cupid không có bản cho nhúng nên không đưa vào.
  - YouTube bắt buộc khung phát hiện ra, tối thiểu 200×200, nên ô này không được ẩn.
- **Order nhạc:**
  - Hiện đang **tắt**. Bật trong admin, mục "Order nhạc bằng quà".
  - Người xem gõ "order 5" rồi tặng quà từ 10 xu trở lên.
  - Mỗi người tối đa 2 bài, hàng chờ tối đa 10 bài. Tặng nhiều xu hơn được phát trước.
- **Quán trà đá:** server nhận bình luận, `detectDrink` bỏ dấu rồi dò từ khóa (trà sữa, trà chanh, sting, cà phê, nước mía, dừa, sinh tố, bia, coca/red bull, mặc định trà đá). Qua cổng giới hạn thì phát WebSocket `tea_order`. Overlay tìm ghế của người đó bằng `hall.findSeat`; có ghế thì nhân vật rời ghế đi ra quán, không có ghế thì một nhân vật ngẫu nhiên mang tên họ đi vào. Chưa thử với khách đang ngồi ghế thật (giả lập chỉ thử đường không có ghế).
- **Tiếng nhạc:** tiếng phát từ tab overlay trong trình duyệt hoặc OBS. Server không tự phát tiếng.

## Việc còn dở / chờ anh

0. Nhân vật hiện chỉ có hình ngồi quay lưng (`public/assets/hang_rong_traders/trader_*.png`, 108×148 px). "Quay mặt ra" đang làm bằng emoji mặt che lên đầu. Muốn thật hơn thì cần vẽ thêm bộ hình mặt trước và các tư thế (đứng, nhảy, ăn) cùng phong cách, rồi gắn vào createPose trong `public/js/temple-art.js`.

1. Tải kho nhạc nền 232 bài Kevin MacLeod (CC BY 4.0, 1,68 GB, nguồn incompetech.com). Danh sách ở `C:\Users\ADMIN\Desktop\Calude\DANH-SACH-NHAC-NEN-DE-XUAT.md` và `config/music-download-plan.json`. **Chưa tải**, đang chờ anh đồng ý. Hiện nhạc nền chỉ có 11 bài tự tạo.
2. Chưa đẩy GitHub. Muốn đẩy phải hỏi anh trước.
3. Sửa `start.cmd` để không tự chạy `npm ci`.
4. Gỡ cookie ra khỏi `scripts/open-tiktok-chrome-profiles.mjs`.
5. Chưa thử với TikTok Live thật: màn chào khách, order nhạc bằng quà thật. Phải hỏi anh trước khi nối.
6. Giọng đọc Edge có lúc báo lỗi 429 (máy chủ giới hạn số lượt). Chưa xử lý; nên thêm thời gian chờ và cache câu đọc.
7. Phần kiểu chữ trong `DE-XUAT-GIAO-DIEN-XOM-TRADE-2026-12-07.md` chưa làm.
8. Ý tưởng cho người xem vui hơn nằm trong `Y-TUONG-NIEM-VUI-XOM-TRADE-2026-12-07.md`, chờ anh chọn.

## Ảnh kiểm tra

Ảnh nằm trong `output\kiem-tra-2026-12-07\`, gồm các đợt dot1 đến dot6. Đợt mới nhất: `dot9-quan-tra-da-truoc-sau.png`, `dot9-quan-tra-da-1080x1920.png`.
