/** Yêu cầu stack tự dừng và xóa database kiểm thử; trên Windows tiến trình webServer bị dừng cứng nên không kịp dọn. */
export default async function globalTeardown(): Promise<void> {
  await fetch('http://127.0.0.1:5194/shutdown', { method: 'POST' }).catch(() => undefined)
  await new Promise((resolve) => setTimeout(resolve, 1_500))
}
