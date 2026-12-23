# k6 NFR-07 (baseline)

VUs tối đa: 200; giữ tải: 60s; tổng yêu cầu: 5721; throughput: 70.8 req/s; tỉ lệ lỗi: 0.00%

| Nhóm API | n | med (ms) | p95 (ms) | p99 (ms) | max (ms) |
|---|---|---|---|---|---|
| calendar | — | 1249 | 2172 | 2693 | 2825 |
| notes | — | 1755 | 3075 | 3546 | 3768 |
| dashboard | — | 1596 | 2946 | 3302 | 3449 |
| Tất cả | 5721 | 1528 | 2706 | 3398 | 3768 |

Ngưỡng: http_req_failed ĐẠT; http_req_duration{api:calendar} KHÔNG ĐẠT; http_req_duration{api:dashboard} KHÔNG ĐẠT; http_req_duration{api:notes} KHÔNG ĐẠT
