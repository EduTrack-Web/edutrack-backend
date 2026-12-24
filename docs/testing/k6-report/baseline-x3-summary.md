# k6 NFR-07 (baseline-x3)

VUs tối đa: 200; tiến trình API: 3; giữ tải: 60s; tổng yêu cầu: 10054; throughput: 123.8 req/s; tỉ lệ lỗi: 0.00%

| Nhóm API | n | med (ms) | p95 (ms) | p99 (ms) | max (ms) |
|---|---|---|---|---|---|
| calendar | — | 314 | 675 | 910 | 1309 |
| notes | — | 431 | 928 | 1241 | 1710 |
| dashboard | — | 414 | 878 | 1183 | 1521 |
| Tất cả | 10054 | 374 | 849 | 1147 | 1710 |

Ngưỡng: http_req_duration{api:calendar} KHÔNG ĐẠT; http_req_duration{api:dashboard} KHÔNG ĐẠT; http_req_duration{api:notes} KHÔNG ĐẠT; http_req_failed ĐẠT
