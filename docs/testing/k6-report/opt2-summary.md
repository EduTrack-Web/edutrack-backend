# k6 NFR-07 (opt2)

VUs tối đa: 200; giữ tải: 60s; tổng yêu cầu: 8115; throughput: 100.3 req/s; tỉ lệ lỗi: 0.00%

| Nhóm API | n | med (ms) | p95 (ms) | p99 (ms) | max (ms) |
|---|---|---|---|---|---|
| calendar | — | 638 | 1095 | 1273 | 1459 |
| notes | — | 881 | 1491 | 1695 | 1865 |
| dashboard | — | 732 | 1241 | 1416 | 1582 |
| Tất cả | 8115 | 745 | 1302 | 1586 | 1865 |

Ngưỡng: http_req_duration{api:notes} KHÔNG ĐẠT; http_req_duration{api:calendar} KHÔNG ĐẠT; http_req_failed ĐẠT; http_req_duration{api:dashboard} KHÔNG ĐẠT
