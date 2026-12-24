# k6 NFR-07 (opt1)

VUs tối đa: 200; giữ tải: 60s; tổng yêu cầu: 7701; throughput: 94.9 req/s; tỉ lệ lỗi: 0.00%

| Nhóm API | n | med (ms) | p95 (ms) | p99 (ms) | max (ms) |
|---|---|---|---|---|---|
| calendar | — | 704 | 1399 | 1949 | 2276 |
| notes | — | 999 | 1796 | 2629 | 2843 |
| dashboard | — | 803 | 1409 | 2198 | 2496 |
| Tất cả | 7701 | 814 | 1588 | 2304 | 2843 |

Ngưỡng: http_req_duration{api:dashboard} KHÔNG ĐẠT; http_req_duration{api:calendar} KHÔNG ĐẠT; http_req_failed ĐẠT; http_req_duration{api:notes} KHÔNG ĐẠT
