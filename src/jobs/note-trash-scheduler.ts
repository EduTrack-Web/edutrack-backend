import { notesService } from '@/modules/notes/services/notes.service.js'

const DEFAULT_NOTE_TRASH_PURGE_INTERVAL_MS = 12 * 60 * 60 * 1000

const runPurgeTick = async (): Promise<void> => {
  try {
    const result = await notesService.purgeExpiredNotes()
    if (result.deleted > 0 || result.failed > 0) {
      console.info(
        `[NoteTrashScheduler] Expired note cleanup completed: ${result.deleted} deleted, ${result.failed} failed`,
      )
    }
  } catch (error: unknown) {
    console.error(
      '[NoteTrashScheduler] Failed to purge expired notes:',
      error instanceof Error ? error.message : 'Unknown error',
    )
  }
}

/**
 * Chạy dọn dẹp ghi chú quá hạn 30 ngày trong thùng rác theo chu kỳ.
 */
export const startNoteTrashPurgeScheduler = (
  intervalMs = DEFAULT_NOTE_TRASH_PURGE_INTERVAL_MS,
): NodeJS.Timeout => {
  void runPurgeTick()
  return setInterval(() => {
    void runPurgeTick()
  }, intervalMs)
}
