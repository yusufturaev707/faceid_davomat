/**
 * Permission codename konstantalari. Backend `app/core/permissions.py`
 * dagi `P` sinfi bilan bir xil codename larga ega bo'lishi kerak.
 */
export const PERM = {
  // Dashboard
  DASHBOARD_READ: "dashboard:read",
  DASHBOARD_STATS: "dashboard:stats",

  // Rasm tekshirish / yuz solishtirish (xizmatlar)
  PHOTO_VERIFY: "photo:verify",
  PHOTO_VERIFY_TWO_FACE: "photo:verify_two_face",

  // Embedding xizmati
  EMBEDDING_EXTRACT: "embedding:extract",

  // Tekshiruv loglari
  LOG_READ: "log:read",
  LOG_DELETE: "log:delete",

  // Yuz solishtirish loglari
  FACE_LOG_READ: "face_log:read",
  FACE_LOG_DELETE: "face_log:delete",

  // API kalitlar
  API_KEY_READ: "api_key:read",
  API_KEY_CREATE: "api_key:create",
  API_KEY_DELETE: "api_key:delete",

  // Foydalanuvchilar
  USER_READ: "user:read",
  USER_CREATE: "user:create",
  USER_UPDATE: "user:update",
  USER_DELETE: "user:delete",

  // Online foydalanuvchilar (aktiv login sessiyalari)
  ONLINE_USERS_READ: "online_users:read",

  // Rollar
  ROLE_READ: "role:read",
  ROLE_CREATE: "role:create",
  ROLE_UPDATE: "role:update",
  ROLE_DELETE: "role:delete",

  // Permissionlar (meta)
  PERMISSION_READ: "permission:read",
  PERMISSION_CREATE: "permission:create",
  PERMISSION_UPDATE: "permission:update",
  PERMISSION_DELETE: "permission:delete",

  // Test sessiyalar
  TEST_SESSION_READ: "test_session:read",
  TEST_SESSION_CREATE: "test_session:create",
  TEST_SESSION_UPDATE: "test_session:update",
  TEST_SESSION_DELETE: "test_session:delete",
  // Og'ir fon jarayonlari — tahrirlashdan alohida boshqariladi
  TEST_SESSION_LOAD_STUDENTS: "test_session:load_students",
  TEST_SESSION_EMBEDDING: "test_session:embedding",
  TEST_SESSION_CANCEL_PROCESS: "test_session:cancel_process",
  // Proctoring kompyuterlarini nomzodlarga biriktirish (`sp_n`)
  TEST_SESSION_ASSIGN_SEATS: "test_session:assign_seats",
  // To'lovni qaytarish arizalarini tashqi API'dan olish (`is_applied`)
  TEST_SESSION_SYNC_APPLICATIONS: "test_session:sync_applications",

  // Studentlar
  STUDENT_READ: "student:read",
  STUDENT_CREATE: "student:create",
  STUDENT_UPDATE: "student:update",
  STUDENT_DELETE: "student:delete",
  // Qamrov: bu ruxsatsiz foydalanuvchi faqat o'z viloyati ma'lumotini ko'radi
  STUDENT_ALL_REGIONS: "student:all_regions",
  // GTSP tashqi xizmatidan rasm/FIO olish
  STUDENT_FETCH_GTSP: "student:fetch_gtsp",
  // Ro'yxatni faylga chiqarish — ko'rishdan alohida
  STUDENT_EXPORT_EXCEL: "student:export_excel",
  STUDENT_EXPORT_PDF: "student:export_pdf",
  // Desktop 1x1 «Hududni o'zgartirish» (admin panelda tugmasi yo'q — rollar uchun)
  STUDENT_CHANGE_ZONE: "student:change_zone",

  // Student loglari
  STUDENT_LOG_READ: "student_log:read",
  STUDENT_LOG_CREATE: "student_log:create",
  STUDENT_LOG_UPDATE: "student_log:update",
  STUDENT_LOG_DELETE: "student_log:delete",

  // Davomat holati — tashqi tizimlar API'si (X-API-Key)
  ATTENDANCE_READ: "attendance:read",

  // Qoidabuzarlik loglari
  CHEATING_LOG_READ: "cheating_log:read",
  CHEATING_LOG_CREATE: "cheating_log:create",
  CHEATING_LOG_UPDATE: "cheating_log:update",
  CHEATING_LOG_DELETE: "cheating_log:delete",
  // Ro'yxatni faylga chiqarish — ko'rishdan alohida
  CHEATING_LOG_EXPORT: "cheating_log:export",

  // Ma'lumotnomalar (Sozlamalar bo'limi) - har biri alohida
  REGION_READ: "region:read",
  REGION_CREATE: "region:create",
  REGION_UPDATE: "region:update",
  REGION_DELETE: "region:delete",
  ZONE_READ: "zone:read",
  ZONE_CREATE: "zone:create",
  ZONE_UPDATE: "zone:update",
  ZONE_DELETE: "zone:delete",
  TEST_READ: "test:read",
  TEST_CREATE: "test:create",
  TEST_UPDATE: "test:update",
  TEST_DELETE: "test:delete",
  SMENA_READ: "smena:read",
  SMENA_CREATE: "smena:create",
  SMENA_UPDATE: "smena:update",
  SMENA_DELETE: "smena:delete",
  SESSION_STATE_READ: "session_state:read",
  SESSION_STATE_CREATE: "session_state:create",
  SESSION_STATE_UPDATE: "session_state:update",
  SESSION_STATE_DELETE: "session_state:delete",
  REASON_READ: "reason:read",
  REASON_CREATE: "reason:create",
  REASON_UPDATE: "reason:update",
  REASON_DELETE: "reason:delete",
  REASON_TYPE_READ: "reason_type:read",
  REASON_TYPE_CREATE: "reason_type:create",
  REASON_TYPE_UPDATE: "reason_type:update",
  REASON_TYPE_DELETE: "reason_type:delete",
  GENDER_READ: "gender:read",
  GENDER_CREATE: "gender:create",
  GENDER_UPDATE: "gender:update",
  GENDER_DELETE: "gender:delete",
  BLACKLIST_READ: "blacklist:read",
  BLACKLIST_CREATE: "blacklist:create",
  BLACKLIST_UPDATE: "blacklist:update",
  BLACKLIST_DELETE: "blacklist:delete",

  // Xavfsizlik auditi
  FAILED_LOGIN_READ: "failed_login:read",

  // Test sessiya statistika dashboard
  STATISTICS_READ: "statistics:read",
  // Davomat bo'limidagi eksportlar
  STATISTICS_EXPORT: "statistics:export",
  STATISTICS_ABSENTEES: "statistics:absentees",
  STATISTICS_CHANGED_ZONE: "statistics:changed_zone",

  // Pasport ma'lumotlari (GTSP)
  PASPORT_INFO_READ: "pasport_info:read",

  // Davomat bot foydalanuvchilari (Telegram bot)
  DAVOMAT_BOT_READ: "davomat_bot:read",
  DAVOMAT_BOT_CREATE: "davomat_bot:create",
  DAVOMAT_BOT_UPDATE: "davomat_bot:update",
  DAVOMAT_BOT_DELETE: "davomat_bot:delete",

  // Statistika bot foydalanuvchilari (Telegram bot)
  STATISTIC_BOT_READ: "statistic_bot:read",
  STATISTIC_BOT_CREATE: "statistic_bot:create",
  STATISTIC_BOT_UPDATE: "statistic_bot:update",
  STATISTIC_BOT_DELETE: "statistic_bot:delete",

  // Qabul realtime statistika (yil dinamik)
  QABUL_READ: "qabul:read",

  // Natija uchun tahlil (tashqi natija tizimi vs FaceID DB, imei bo'yicha)
  RESULT_ANALYSIS_READ: "result_analysis:read",
} as const;

export type PermCode = (typeof PERM)[keyof typeof PERM];

// Alias'lar — kod bazada turli joylarda ikkala nom ishlatilgan bo'lishi mumkin.
export const P = PERM;
export type PermissionCode = PermCode;
