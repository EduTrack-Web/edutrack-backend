import { NoteFileModel } from '@/modules/notes/models/note-file.model.js'

export interface NoteFileRecord {
  noteId: string
  ownerId: string
  publicId: string
  resourceType: 'raw' | 'video'
  url: string
  originalName: string
  mimeType: string
  sizeBytes: number
}

export const noteFilesRepository = {
  create: (file: NoteFileRecord) => NoteFileModel.create(file),

  createMany: (files: readonly (NoteFileRecord & { _id: string })[]) => NoteFileModel.insertMany(files),

  countByNote: (noteId: string) => NoteFileModel.countDocuments({ noteId }),

  findOne: (noteId: string, fileId: string) => NoteFileModel.findOne({ _id: fileId, noteId }).lean(),

  findMany: (noteId: string, fileIds: readonly string[]) =>
    NoteFileModel.find({ _id: { $in: fileIds }, noteId }).lean(),

  findByNote: (noteId: string) => NoteFileModel.find({ noteId }).select('publicId resourceType').lean(),

  deleteByNote: (noteId: string) => NoteFileModel.deleteMany({ noteId }),

  findUsedPublicIds: (publicIds: readonly string[]): Promise<string[]> =>
    NoteFileModel.distinct('publicId', { publicId: { $in: publicIds } }),
}
