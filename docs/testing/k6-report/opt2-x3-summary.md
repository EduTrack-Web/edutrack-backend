# k6 NFR-07 (opt2-x3)

VUs tối đa: 200; tiến trình API: 3; giữ tải: 60s; tổng yêu cầu: 13272; throughput: 163.6 req/s; tỉ lệ lỗi: 0.00%

| Nhóm API | n | med (ms) | p95 (ms) | p99 (ms) | max (ms) |
|---|---|---|---|---|---|
| calendar | — | 38 | 141 | 213 | 301 |
| notes | — | 49 | 185 | 278 | 359 |
| dashboard | — | 52 | 165 | 236 | 319 |
| Tất cả | 13272 | 46 | 168 | 252 | 359 |

Ngưỡng: http_req_failed ĐẠT; http_req_duration{api:dashboard} ĐẠT; http_req_duration{api:calendar} ĐẠT; http_req_duration{api:notes} ĐẠT
