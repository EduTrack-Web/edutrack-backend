import 'dotenv/config'
import bcrypt from 'bcrypt'
import { Types } from 'mongoose'

import { connectDatabase, disconnectDatabase } from '@/config/database.js'
import { env } from '@/config/env.js'
import { ViolationReportModel } from '@/modules/admin/models/violation-report.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'

const DEMO_USERS: ReadonlyArray<{
  fullName: string
  username: string
  email: string
  status: 'active' | 'pending' | 'locked'
  role: 'user' | 'admin'
  userType: 'student' | 'pupil' | 'worker' | 'teacher' | 'other'
  authProvider: 'email' | 'google'
  daysAgo: number
  lockReason?: string
}> = [
  { fullName: 'Nguyễn Minh Anh', username: 'demo_user_01', email: 'demo01@edutrack.local', status: 'active', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 1 },
  { fullName: 'Trần Quốc Bảo', username: 'demo_user_02', email: 'demo02@edutrack.local', status: 'active', role: 'user', userType: 'student', authProvider: 'google', daysAgo: 2 },
  { fullName: 'Lê Thảo Vy', username: 'demo_user_03', email: 'demo03@edutrack.local', status: 'active', role: 'user', userType: 'pupil', authProvider: 'email', daysAgo: 2 },
  { fullName: 'Phạm Hoàng Nam', username: 'demo_user_04', email: 'demo04@edutrack.local', status: 'pending', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 3 },
  { fullName: 'Võ Ngọc Hân', username: 'demo_user_05', email: 'demo05@edutrack.local', status: 'active', role: 'user', userType: 'teacher', authProvider: 'google', daysAgo: 4 },
  { fullName: 'Đặng Gia Huy', username: 'demo_user_06', email: 'demo06@edutrack.local', status: 'locked', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 5, lockReason: 'Gửi tin nhắn quảng cáo lặp lại trong nhóm học tập.' },
  { fullName: 'Bùi Khánh Linh', username: 'demo_user_07', email: 'demo07@edutrack.local', status: 'active', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 6 },
  { fullName: 'Hoàng Đức Trọng', username: 'demo_user_08', email: 'demo08@edutrack.local', status: 'active', role: 'user', userType: 'worker', authProvider: 'google', daysAgo: 7 },
  { fullName: 'Đỗ Phương Nhi', username: 'demo_user_09', email: 'demo09@edutrack.local', status: 'pending', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 8 },
  { fullName: 'Ngô Tuấn Kiệt', username: 'demo_user_10', email: 'demo10@edutrack.local', status: 'active', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 9 },
  { fullName: 'Dương Mỹ Duyên', username: 'demo_user_11', email: 'demo11@edutrack.local', status: 'active', role: 'user', userType: 'pupil', authProvider: 'google', daysAgo: 10 },
  { fullName: 'Trịnh Quang Khải', username: 'demo_user_12', email: 'demo12@edutrack.local', status: 'locked', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 11, lockReason: 'Ngôn từ thiếu chuẩn mực khi trao đổi nhóm.' },
  { fullName: 'Phan Thanh Trúc', username: 'demo_user_13', email: 'demo13@edutrack.local', status: 'active', role: 'user', userType: 'teacher', authProvider: 'email', daysAgo: 12 },
  { fullName: 'Huỳnh Tấn Phát', username: 'demo_user_14', email: 'demo14@edutrack.local', status: 'active', role: 'user', userType: 'student', authProvider: 'google', daysAgo: 13 },
  { fullName: 'Lý Bảo Ngọc', username: 'demo_user_15', email: 'demo15@edutrack.local', status: 'pending', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 14 },
  { fullName: 'Mai Anh Tuấn', username: 'demo_user_16', email: 'demo16@edutrack.local', status: 'active', role: 'user', userType: 'worker', authProvider: 'email', daysAgo: 15 },
  { fullName: 'Vũ Yến Nhi', username: 'demo_user_17', email: 'demo17@edutrack.local', status: 'active', role: 'user', userType: 'student', authProvider: 'google', daysAgo: 16 },
  { fullName: 'Tạ Minh Quân', username: 'demo_user_18', email: 'demo18@edutrack.local', status: 'active', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 17 },
  { fullName: 'Lâm Thúy An', username: 'demo_user_19', email: 'demo19@edutrack.local', status: 'locked', role: 'user', userType: 'pupil', authProvider: 'email', daysAgo: 18, lockReason: 'Tài khoản vi phạm quy định cộng đồng nhiều lần.' },
  { fullName: 'Châu Hải Đăng', username: 'demo_user_20', email: 'demo20@edutrack.local', status: 'active', role: 'user', userType: 'student', authProvider: 'google', daysAgo: 19 },
  { fullName: 'Kiều Thu Hà', username: 'demo_user_21', email: 'demo21@edutrack.local', status: 'active', role: 'admin', userType: 'teacher', authProvider: 'email', daysAgo: 20 },
  { fullName: 'Tô Nhật Minh', username: 'demo_user_22', email: 'demo22@edutrack.local', status: 'active', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 21 },
  { fullName: 'Hà Gia Bảo', username: 'demo_user_23', email: 'demo23@edutrack.local', status: 'pending', role: 'user', userType: 'student', authProvider: 'email', daysAgo: 22 },
  { fullName: 'Đinh Lan Hương', username: 'demo_user_24', email: 'demo24@edutrack.local', status: 'active', role: 'user', userType: 'other', authProvider: 'google', daysAgo: 24 },
]

const REPORT_TEMPLATES: ReadonlyArray<{
  reasonCategory: 'spam' | 'harassment' | 'inappropriate' | 'other'
  status: 'pending' | 'resolved' | 'dismissed'
  actionTaken: 'none' | 'dismiss' | 'delete_content' | 'warn_user' | 'lock_user'
  targetType: 'group_message' | 'direct_message'
  contentSnapshot: string
  description: string
  reportCount: number
  daysAgo: number
}> = [
  { reasonCategory: 'spam', status: 'pending', actionTaken: 'none', targetType: 'group_message', contentSnapshot: 'Nhận tài liệu ôn thi miễn phí tại link rút gọn bất thường...', description: 'Gửi liên kết quảng cáo hàng loạt vào nhóm lớp.', reportCount: 4, daysAgo: 1 },
  { reasonCategory: 'harassment', status: 'pending', actionTaken: 'none', targetType: 'direct_message', contentSnapshot: 'Tin nhắn công kích cá nhân khi thảo luận bài tập nhóm.', description: 'Quấy rối thành viên khác qua tin nhắn riêng.', reportCount: 3, daysAgo: 1 },
  { reasonCategory: 'inappropriate', status: 'pending', actionTaken: 'none', targetType: 'group_message', contentSnapshot: 'Nội dung không phù hợp với môi trường học tập EduTrack.', description: 'Chia sẻ nội dung phản cảm trong phòng chat chung.', reportCount: 2, daysAgo: 2 },
  { reasonCategory: 'spam', status: 'pending', actionTaken: 'none', targetType: 'group_message', contentSnapshot: 'Mời tham gia nhóm mua bán tài khoản bên ngoài hệ thống.', description: 'Spam tin nhắn mời chào thương mại.', reportCount: 3, daysAgo: 2 },
  { reasonCategory: 'other', status: 'pending', actionTaken: 'none', targetType: 'direct_message', contentSnapshot: 'Giả mạo thông báo kiểm tra từ giảng viên bộ môn.', description: 'Thông tin gây hiểu lầm cho sinh viên.', reportCount: 2, daysAgo: 3 },
  { reasonCategory: 'harassment', status: 'pending', actionTaken: 'none', targetType: 'group_message', contentSnapshot: 'Bình luận xúc phạm liên tục trong kênh thảo luận đồ án.', description: 'Xúc phạm thành viên khác.', reportCount: 5, daysAgo: 4 },
  { reasonCategory: 'spam', status: 'pending', actionTaken: 'none', targetType: 'group_message', contentSnapshot: 'Lặp lại cùng một nội dung tuyển dụng hơn 10 lần liên tiếp.', description: 'Làm trôi tin nhắn quan trọng của nhóm.', reportCount: 2, daysAgo: 5 },
  { reasonCategory: 'inappropriate', status: 'resolved', actionTaken: 'delete_content', targetType: 'group_message', contentSnapshot: 'Tệp đính kèm chứa nội dung ngoài chủ đề học tập.', description: 'Cần gỡ nội dung khỏi nhóm.', reportCount: 2, daysAgo: 6 },
  { reasonCategory: 'harassment', status: 'resolved', actionTaken: 'warn_user', targetType: 'direct_message', contentSnapshot: 'Ngôn từ thiếu tôn trọng trong trao đổi trực tiếp.', description: 'Yêu cầu nhắc nhở tài khoản.', reportCount: 1, daysAgo: 7 },
  { reasonCategory: 'spam', status: 'resolved', actionTaken: 'lock_user', targetType: 'group_message', contentSnapshot: 'Phát tán liên kết lừa đảo trong nhiều nhóm học phần.', description: 'Tài khoản phát tán spam nghiêm trọng.', reportCount: 4, daysAgo: 8 },
  { reasonCategory: 'other', status: 'dismissed', actionTaken: 'dismiss', targetType: 'group_message', contentSnapshot: 'Trao đổi lịch họp nhóm bị báo cáo nhầm là spam.', description: 'Không phải vi phạm.', reportCount: 1, daysAgo: 9 },
  { reasonCategory: 'spam', status: 'dismissed', actionTaken: 'dismiss', targetType: 'direct_message', contentSnapshot: 'Nhắc deadline bài tập giữa hai thành viên cùng nhóm.', description: 'Báo cáo nhầm thao tác.', reportCount: 1, daysAgo: 10 },
  { reasonCategory: 'inappropriate', status: 'pending', actionTaken: 'none', targetType: 'group_message', contentSnapshot: 'Sử dụng từ ngữ thô tục khi phản hồi góp ý.', description: 'Ngôn từ không phù hợp.', reportCount: 2, daysAgo: 10 },
  { reasonCategory: 'spam', status: 'resolved', actionTaken: 'delete_content', targetType: 'group_message', contentSnapshot: 'Đăng lại đường dẫn quảng cáo khóa học bên ngoài.', description: 'Quảng cáo trái phép.', reportCount: 3, daysAgo: 11 },
  { reasonCategory: 'harassment', status: 'pending', actionTaken: 'none', targetType: 'direct_message', contentSnapshot: 'Nhắn tin làm phiền liên tục vào ban đêm.', description: 'Quấy rối qua chat riêng.', reportCount: 2, daysAgo: 12 },
  { reasonCategory: 'other', status: 'resolved', actionTaken: 'warn_user', targetType: 'group_message', contentSnapshot: 'Chia sẻ đáp án bài kiểm tra khi chưa hết giờ làm bài.', description: 'Vi phạm quy chế học tập.', reportCount: 3, daysAgo: 13 },
  { reasonCategory: 'spam', status: 'pending', actionTaken: 'none', targetType: 'group_message', contentSnapshot: 'Gửi hàng loạt tin nhắn rỗng gây nhiễu kênh chat.', description: 'Spam ký tự.', reportCount: 2, daysAgo: 14 },
  { reasonCategory: 'inappropriate', status: 'dismissed', actionTaken: 'dismiss', targetType: 'direct_message', contentSnapshot: 'Nội dung tranh luận học thuật gay gắt nhưng đúng quy định.', description: 'Đã xác minh không vi phạm.', reportCount: 1, daysAgo: 14 },
]

const deterministicObjectId = (prefix: string, index: number): Types.ObjectId => {
  const hex = `${prefix}${index.toString(16).padStart(4, '0')}`.padEnd(24, '0').slice(0, 24)
  return new Types.ObjectId(hex)
}

const run = async (): Promise<void> => {
  if (env.nodeEnv === 'production') {
    throw new Error('Khong duoc phep chay seed du lieu mau Admin o moi truong production.')
  }
  if (!env.mongoUri) {
    throw new Error('MONGODB_URI is required')
  }

  await connectDatabase(env.mongoUri)
  try {
    const passwordHash = await bcrypt.hash('Demo@1234', 12)
    const now = Date.now()
    const createdUserIds: Types.ObjectId[] = []

    for (const [index, account] of DEMO_USERS.entries()) {
      const createdAt = new Date(now - account.daysAgo * 24 * 60 * 60 * 1000)
      const isPending = account.status === 'pending'
      const isLocked = account.status === 'locked'

      const doc = await UserModel.findOneAndUpdate(
        { username: account.username },
        {
          $set: {
            fullName: account.fullName,
            email: account.email,
            passwordHash,
            role: account.role,
            userType: account.userType,
            organization: 'Trường Đại học Sư phạm Kỹ thuật TP.HCM (HCMUTE)',
            fieldOfStudy: 'Công nghệ Thông tin',
            profileCompleted: !isPending,
            status: account.status,
            emailVerified: !isPending,
            lastLoginAt: isPending ? undefined : new Date(createdAt.getTime() + 2 * 60 * 60 * 1000),
            lastActiveAt: isPending ? undefined : new Date(now - (index % 5) * 3 * 60 * 60 * 1000),
            lockReason: isLocked ? account.lockReason : undefined,
            lockedAt: isLocked ? new Date(createdAt.getTime() + 6 * 60 * 60 * 1000) : undefined,
            ...(account.authProvider === 'google' ? { googleId: `demo-google-${index + 1}` } : {}),
          },
          $setOnInsert: {
            username: account.username,
            twoFactorEnabled: false,
            createdAt,
          },
        },
        { upsert: true, returnDocument: 'after' },
      ).select('_id')

      if (doc?._id) {
        createdUserIds.push(doc._id)
      }
    }

    const adminUser = await UserModel.findOne({ role: 'admin' }).select('_id')

    for (const [index, tpl] of REPORT_TEMPLATES.entries()) {
      const targetId = deterministicObjectId('cafe0001', index + 1)
      const conversationId = deterministicObjectId('cafe0002', index + 1)
      const reportedUserId = createdUserIds[index % createdUserIds.length]
      const reporterUserId = createdUserIds[(index + 5) % createdUserIds.length]
      if (!reportedUserId || !reporterUserId) continue

      const createdAt = new Date(now - tpl.daysAgo * 24 * 60 * 60 * 1000)
      const isClosed = tpl.status !== 'pending'

      await ViolationReportModel.updateOne(
        { targetType: tpl.targetType, targetId },
        {
          $set: {
            conversationId,
            reportedUserId,
            contentSnapshot: tpl.contentSnapshot,
            messageCreatedAt: new Date(createdAt.getTime() - 30 * 60 * 1000),
            status: tpl.status,
            reporters: [
              {
                userId: reporterUserId,
                reasonCategory: tpl.reasonCategory,
                description: tpl.description,
                reportedAt: createdAt,
              },
            ],
            reportCount: tpl.reportCount,
            contentDeleted: tpl.actionTaken === 'delete_content' || tpl.actionTaken === 'lock_user',
            actionTaken: tpl.actionTaken,
            resolutionNote: isClosed ? 'Đã kiểm tra và xử lý theo quy định EduTrack.' : undefined,
            resolvedBy: isClosed && adminUser?._id ? adminUser._id : undefined,
            resolvedAt: isClosed ? new Date(createdAt.getTime() + 4 * 60 * 60 * 1000) : undefined,
          },
          $setOnInsert: {
            targetType: tpl.targetType,
            targetId,
            createdAt,
          },
        },
        { upsert: true },
      )
    }

    console.info(
      `Da seed thanh cong ${DEMO_USERS.length} tai khoan mau va ${REPORT_TEMPLATES.length} bao cao vi pham mau cho Admin.`,
    )
  } finally {
    await disconnectDatabase()
  }
}

void run().catch((error: unknown) => {
  console.error('Khong the seed du lieu mau Admin:', error instanceof Error ? error.message : 'Unknown error')
  process.exitCode = 1
})
