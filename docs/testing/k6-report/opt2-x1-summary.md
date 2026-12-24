# k6 NFR-07 (opt2-x1)

VUs tối đa: 200; tiến trình API: 1; giữ tải: 60s; tổng yêu cầu: 8063; throughput: 99.3 req/s; tỉ lệ lỗi: 0.00%

| Nhóm API | n | med (ms) | p95 (ms) | p99 (ms) | max (ms) |
|---|---|---|---|---|---|
| calendar | — | 663 | 1061 | 1221 | 1402 |
| notes | — | 897 | 1382 | 1567 | 1696 |
| dashboard | — | 747 | 1141 | 1318 | 1518 |
| Tất cả | 8063 | 761 | 1213 | 1471 | 1696 |

Ngưỡng: http_req_duration{api:notes} KHÔNG ĐẠT; http_req_duration{api:dashboard} KHÔNG ĐẠT; http_req_failed ĐẠT; http_req_duration{api:calendar} KHÔNG ĐẠT
