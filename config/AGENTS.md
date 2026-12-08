# Quy tắc dùng model (áp dụng cho mọi phiên omp trên máy này)

Mục tiêu: không có lượt gọi model tốn tiền nào mà người dùng không yêu cầu.

## Thứ tự bắt buộc khi cần gọi model

1. **Test/kiểm tra gì không cần model thật** → dùng `apps/omp-web/tests/fake-omp.js`
   qua `OMP_BIN`, hoặc stub/echo. Không gọi model nào.
2. **Cần model thật để kiểm chứng** → chỉ dùng model **free** của commandcode,
   ví dụ `commandcode/recursive/flint-v1.1:free`.
3. **Thật sự bắt buộc** (lỗi chỉ tái hiện với model mặc định) → dùng đúng model
   mặc định của phiên (`modelRoles.default`).
4. **Tuyệt đối không** dùng pro / claude / opus / sonnet / ultrafast / bất kỳ model
   nào khác model mặc định cho việc test không cần thiết.

## Không tự bật tính năng gọi model phụ

- Không bật advisor, auto-thinking, title/recap generator, judge "smart", hay
  subagent chỉ để thử. Nếu một tính năng đã bật sẵn gọi model khác mặc định
  (`modelRoles.task`, `modelRoles.smol`), hãy nói rõ khi nó chạy, không im lặng.
- Trước khi spawn `task`/subagent, hỏi: việc này có làm bằng đọc file/grep được không?
  Nếu có thì đừng spawn.
- Không đổi `modelRoles` hay chạy `omp --model …` để "thử xem" trên phiên của người dùng.

## Không dừng lượt bằng một câu thông báo

Luật hành vi (không tốn model phụ): **không kết thúc lượt bằng câu mô tả việc sắp
làm** ("Giờ thêm i18n keys:", "Rebuild belt + katana.", "Sửa cả hai rồi render").
Nếu còn việc thì gọi tool tiếp; chỉ dừng khi việc đã xong hoặc cần người dùng quyết.
Với `features.unexpectedStopDetection: mechanical` thì lượt dừng kiểu đó không được
tự tiếp tục, nên người dùng thấy chat "dừng đột ngột".

## Khi nghi ngờ

Kiểm tra bằng số liệu, đừng đoán:

```sh
sqlite3 ~/.omp/stats.db "select substr(datetime(timestamp/1000,'unixepoch','localtime'),1,10) d, model, agent_type, purpose, count(*) from messages group by d,model,agent_type,purpose order by d desc limit 30"
```
