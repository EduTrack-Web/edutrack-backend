import { isValidObjectId, Types } from 'mongoose'

import { NOTE_FILE_MAX_PER_NOTE } from '@/modules/notes/config/notes.config.js'
import { noteFilesRepository } from '@/modules/notes/repositories/note-files.repository.js'
import { noteFileStorageService, type UploadedNoteFile } from '@/modules/notes/services/note-file-storage.service.js'
import { noteSharesService } from '@/modules/notes/services/note-shares.service.js'
import type { NoteFilesContract } from '@/modules/notes/services/notes.service.js'
import type { NoteFileInfo } from '@/modules/notes/types/notes.types.js'
import { AppError } from '@/shared/errors/app-error.js'

const fileNotFound = (): AppError => new AppError(404, 'NOTE_FILE_NOT_FOUND', 'Tệp không tồn tại hoặc đã bị xóa.')

const requireNoteAccess = async (userId: string, noteId: string) => {
  const resolved = await noteSharesService.getNoteAccess(userId, noteId)
  if (!resolved) throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
  return resolved.access
}

export const noteFilesService = {
  async requireEditAccess(userId: string, noteId: string): Promise<void> {
    if (!(await requireNoteAccess(userId, noteId)).canEdit) {
      throw new AppError(403, 'NOTE_EDIT_FORBIDDEN', 'Bạn chỉ có quyền xem ghi chú này.')
    }
    if (await noteFilesRepository.countByNote(noteId) >= NOTE_FILE_MAX_PER_NOTE) {
      throw new AppError(422, 'NOTE_FILE_LIMIT_REACHED', `Mỗi ghi chú chỉ được tải lên tối đa ${NOTE_FILE_MAX_PER_NOTE} tệp.`)
    }
  },

  async upload(userId: string, noteId: string, file: UploadedNoteFile | undefined): Promise<NoteFileInfo> {
    const { resourceType, ...meta } = noteFileStorageService.validate(file)
    const uploaded = await noteFileStorageService.upload((file as UploadedNoteFile).buffer, resourceType)
    try {
      const created = await noteFilesRepository.create({ noteId, ownerId: userId, resourceType, ...meta, ...uploaded })
      return { id: String(created._id), name: meta.originalName, size: meta.sizeBytes, mimeType: meta.mimeType }
    } catch (error) {
      await noteFileStorageService.remove(uploaded.publicId, resourceType).catch(() => undefined)
      throw error
    }
  },

  async open(userId: string, noteId: string, fileId: string) {
    await requireNoteAccess(userId, noteId)
    const file = isValidObjectId(fileId) ? await noteFilesRepository.findOne(noteId, fileId) : null
    if (!file) throw fileNotFound()
    return {
      originalName: file.originalName,
      mimeType: file.mimeType,
      streamResponse: await noteFileStorageService.download(file.url),
    }
  },
}

export const noteFilesCleanup: NoteFilesContract = {
  async hasAll(noteId, fileIds) {
    return (await noteFilesRepository.findMany(noteId, fileIds)).length === fileIds.length
  },

  // Bản sao dùng chung tệp gốc; tệp chỉ bị xóa khi không còn ghi chú nào dùng
  async copy(sourceNoteId, targetNoteId, ownerId, ids) {
    const files = await noteFilesRepository.findMany(sourceNoteId, [...ids.keys()])
    await noteFilesRepository.createMany(files.map((file) => ({
      _id: String(ids.get(String(file._id))),
      noteId: targetNoteId,
      ownerId,
      publicId: file.publicId,
      resourceType: file.resourceType,
      url: file.url,
      originalName: file.originalName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
    })))
  },

  newId: () => String(new Types.ObjectId()),

  async deleteByNote(noteId) {
    const files = await noteFilesRepository.findByNote(noteId)
    if (files.length === 0) return
    await noteFilesRepository.deleteByNote(noteId)
    const used = new Set(await noteFilesRepository.findUsedPublicIds(files.map((file) => file.publicId)))
    await Promise.all(files.filter((file) => !used.has(file.publicId)).map((file) =>
      noteFileStorageService.remove(file.publicId, file.resourceType).catch(() => {
        console.error('[NoteFiles] Không xóa được tệp trên dịch vụ lưu trữ')
      })))
  },
}
