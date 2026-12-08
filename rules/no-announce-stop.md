---
name: no-announce-stop
description: Continue the named work instead of ending the turn with an announcement
scope: text
# Mặc định toàn cục là once/session; ca này xảy ra nhiều lần mỗi phiên.
repeatMode: always
condition: (?m)^\s*(?:(?:Xong|Done|OK|Rồi)[^.\n]{0,20}[.:]\s*)?(?:Now |Giờ |Next,? )?(?:I(?:'ll| will) |Let me |Verif(?:y|ying)|Check(?:ing)?|Running|Chạy|Kiểm tra)\b[^\n]{0,80}[.:]?\s*$
---

You ended the turn by announcing the next step instead of doing it. Do that work now in this same turn — never end a turn with an announcement.
