/** Backend Pydantic sxemalariga mos TypeScript interfeyslari */

// === Photo ===
export interface PhotoVerifyRequest {
  age: number;
  img_b64: string;
}

export interface ImageSize {
  height: number;
  width: number;
}

export interface PalitraRGB {
  min_palitra: number[];
  max_palitra: number[];
}

export interface PhotoVerifyResponse {
  success: boolean;
  back_color: number[];
  size: ImageSize;
  palitra_rgb: PalitraRGB;
  detection: boolean;
  file_size_byte: number;
  error_messages: string[];
}

// === Auth ===
export interface LoginRequest {
  username: string;
  password: string;
}

export interface TokenPairResponse {
  access_token: string;
  token_type: string;
  user?: UserResponse;
}

export interface UserResponse {
  id: number;
  username: string;
  full_name: string | null;
  role: string;
  role_key: number;
  // region_id — foydalanuvchiga bevosita biriktirilgan viloyat (asosiy
  // bog'lanish). zone_id ixtiyoriy "uy zonasi".
  region_id: number | null;
  region_name: string;
  zone_id: number | null;
  zone_name: string;
  telegram_id: string | null;
  is_active: boolean;
  // Superadmin (id=1, admin roli) — server monitoringi faqat unga ochiq.
  // Faqat ko'rsatish uchun; haqiqiy tekshiruv backendda.
  is_super_admin?: boolean;
  permissions: string[];
}

// === Failed login audit ===
export interface FailedLoginAttemptResponse {
  id: number;
  username: string;
  ip_address: string;
  user_agent: string | null;
  reason: "no_user" | "wrong_password" | "inactive" | "locked" | string;
  attempted_at: string;
}

export interface FailedLoginCount {
  count: number;
}

// === Permissions (RBAC) ===

export interface PermissionResponse {
  id: number;
  codename: string;
  name: string;
  group: string;
}

export interface PermissionCreate {
  codename: string;
  name: string;
  group: string;
}

export interface PermissionUpdate {
  codename?: string;
  name?: string;
  group?: string;
}

export interface RolePermissionsResponse {
  id: number;
  name: string;
  key: number;
  is_active: boolean;
  permissions: PermissionResponse[];
}

export interface AssignPermissionsRequest {
  permission_ids: number[];
}

// === Admin ===
export interface VerificationLogResponse {
  id: number;
  user_id: number;
  username: string;
  timestamp: string;
  success: boolean;
  detection: boolean;
  image_width: number;
  image_height: number;
  file_size_bytes: number;
  input_age: number;
  back_color: string | null;
  error_message: string | null;
  image_path: string | null;
}

export interface PaginatedLogs {
  items: VerificationLogResponse[];
  total: number;
  page: number;
  per_page: number;
  pages: number;
}

export interface DailyChartItem {
  date: string;
  count: number;
}

export interface DashboardStats {
  total_verifications: number;
  today_verifications: number;
  week_verifications: number;
  success_rate: number;
  unique_users: number;
  daily_chart: DailyChartItem[];
}

export interface CreateUserRequest {
  username: string;
  password: string;
  full_name?: string;
  role_id?: number | null;
  region_id?: number | null;
  zone_id?: number | null;
  telegram_id?: string | null;
}

export interface UpdateUserRequest {
  username?: string;
  password?: string;
  full_name?: string;
  role_id?: number | null;
  region_id?: number | null;
  zone_id?: number | null;
  telegram_id?: string | null;
  is_active?: boolean;
}

export interface ErrorResponse {
  detail: string;
}

export interface TaskSubmitResponse {
  task_id: string;
}

export interface TaskStatusResponse {
  task_id: string;
  status: "PENDING" | "STARTED" | "SUCCESS" | "FAILURE";
  result?: PhotoVerifyResponse;
  error?: string;
}

// === Ikki yuzni solishtirish ===
export interface TwoFaceVerifyRequest {
  ps_img: string;
  lv_img: string;
}

export interface TwoFaceVerifyResponse {
  score: number;
  thresh_score: number;
  verified: boolean;
  message: string;
  ps_detection: boolean;
  lv_detection: boolean;
  ps_file_size: number;
  lv_file_size: number;
  ps_width: number;
  ps_height: number;
  lv_width: number;
  lv_height: number;
  error_messages: string[];
}

export interface TwoFaceTaskStatusResponse {
  task_id: string;
  status: "PENDING" | "STARTED" | "SUCCESS" | "FAILURE";
  result?: TwoFaceVerifyResponse;
  error?: string;
}

// === Admin: Yuz solishtirish loglari ===
export interface FaceLogResponse {
  id: number;
  user_id: number;
  username: string;
  timestamp: string;
  ps_img: string | null;
  lv_img: string | null;
  ps_file_size: number;
  lv_file_size: number;
  ps_width: number;
  ps_height: number;
  lv_width: number;
  lv_height: number;
  ps_detection: boolean;
  lv_detection: boolean;
  detection: boolean;
  response_time: number;
  score: number;
  thresh_score: number;
  verified: boolean;
  error_message: string | null;
}

export interface PaginatedFaceLogs {
  items: FaceLogResponse[];
  total: number;
  page: number;
  per_page: number;
  pages: number;
}

// === Embedding ===
export interface EmbeddingRequest {
  img_b64: string;
}

export interface EmbeddingResponse {
  detection: boolean;
  embedding: number[];
  embedding_size: number;
  embedding_b64: string | null;
  embedding_bytes_size: number;
  file_size_byte: number;
  image_width: number;
  image_height: number;
  error_messages: string[];
}

// === API Key ===
export interface ApiKeyCreateRequest {
  name: string;
}

export interface ApiKeyCreateResponse {
  id: number;
  name: string;
  prefix: string;
  raw_key: string;
  created_at: string;
}

export interface ApiKeyResponse {
  id: number;
  user_id: number;
  name: string;
  prefix: string;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
}

// === Test Session ===
export interface SessionStateResponse {
  id: number;
  name: string;
  key: number;
  is_active: boolean;
}

export interface TestResponse {
  id: number;
  name: string;
  key: string;
  is_active: boolean;
}

export interface SmenaResponse {
  id: number;
  name: string;
  number: number;
  is_active: boolean;
}

export interface TestSessionSmenaResponse {
  id: number;
  test_session_id: number;
  test_smena_id: number;
  number: number;
  day: string;
  is_active: boolean;
  smena: SmenaResponse | null;
  created_at: string;
}

export interface TestSessionResponse {
  id: number;
  hash_key: string;
  test_state_id: number;
  test_id: number;
  name: string;
  number: number;
  count_sm_per_day: number;
  count_total_student: number;
  start_date: string;
  finish_date: string;
  is_active: boolean;
  test_state: SessionStateResponse | null;
  test: TestResponse | null;
  smenas: TestSessionSmenaResponse[];
  created_at: string;
}

// === Dashboard Statistics (test session) ===

export interface GenderStat {
  total: number;
  male: number;
  female: number;
  unknown: number;
}

export interface CheatingStat {
  total: number;
  at_entry: number;
  during_test: number;
  other: number;
  male: number;
  female: number;
  unknown: number;
}

export interface StatGroup {
  total: GenderStat;
  attended: GenderStat;
  not_attended: GenderStat;
  cheating: CheatingStat;
}

export interface ZoneStatItem {
  zone_id: number;
  zone_number: number;
  zone_name: string;
  /** Bino bo'limga (qismga) tegishlimi — region.is_have_part bo'lsa guruhlash. */
  is_part: boolean;
  stats: StatGroup;
}

export interface RegionStatItem {
  region_id: number;
  region_number: number;
  region_name: string;
  // Muqobil tartiblash identifikatorlari (DTM=number, VM=k_number, IIV=s_number)
  region_s_number: number;
  region_k_number: number;
  /** Viloyat bo'limlarga bo'linganmi — true bo'lsa zonalar is_part bo'yicha ajraladi. */
  is_have_part: boolean;
  stats: StatGroup;
  zones: ZoneStatItem[];
}

/** Statistika ko'lami: bitta smena, bitta kun yoki butun sessiya. */
export type StatsScope = "smena" | "day" | "overall";

export interface DashboardStatsResponse {
  session_id: number;
  scope: StatsScope;
  session_smena_id: number | null;
  day: string | null;
  smena_number: number | null;
  smena_name: string | null;
  /** Nechta smena agregatsiya qilindi (smena=1, day/overall=ko'p). */
  smena_count: number;
  session_state_key: number;
  is_realtime: boolean;
  summary: StatGroup;
  regions: RegionStatItem[];
}

/** 100% kelgan guruh — undagi hamma talabgor kelgan (chetlatilganlar ham). */
export interface FullGroupItem {
  gr_n: number;
  session_smena_id: number;
  /** Guruhdagi talabgorlar soni */
  total: number;
  /** Shulardan chetlatilganlar */
  cheating: number;
}

export interface ZoneFullGroups {
  zone_id: number;
  /** Binodagi barcha guruhlar soni (tanlangan ko'lamda) */
  total_groups: number;
  /** Tartib: smena (kun → raqam), so'ng gr_n */
  full_groups: FullGroupItem[];
}

export interface FullGroupSmena {
  session_smena_id: number;
  day: string;
  smena_number: number | null;
  smena_name: string | null;
}

export interface RegionFullGroupsResponse {
  session_id: number;
  region_id: number;
  scope: StatsScope;
  smenas: FullGroupSmena[];
  zones: ZoneFullGroups[];
}

// === Test Dashboard ko'rsatkichlari (viloyat qamrovida) ===

export interface DailyEnteredItem {
  /** YYYY-MM-DD */
  date: string;
  count: number;
}

export interface DailyEnteredResponse {
  /** YYYY-MM */
  month: string;
  days: DailyEnteredItem[];
  total: number;
  /** Kirish qayd etilgan eng eski oy; undan orqaga o'tilmaydi */
  min_month: string | null;
  /** Joriy oy; undan oldinga o'tilmaydi */
  max_month: string;
}

export interface TestDashboardOverviewResponse {
  total_students: number;
  total_rejected: number;
  active_sessions: number;
  active_session_students: number;
  region_id: number | null;
  /** null bo'lsa — barcha viloyatlar qamrovi */
  region_name: string | null;
}

export interface TestSessionListResponse {
  items: TestSessionResponse[];
  total: number;
  page: number;
  per_page: number;
  pages: number;
}

// === Online foydalanuvchilar (aktiv login sessiyalari / qurilmalar) ===

export interface OnlineDevice {
  family_id: string;
  first_login: string;
  last_active: string;
  expires_at: string;
  is_online: boolean;
}

export interface OnlineUser {
  user_id: number;
  username: string;
  full_name: string | null;
  role: string;
  role_key: number;
  device_count: number;
  online_device_count: number;
  last_active: string;
  is_online: boolean;
  devices: OnlineDevice[];
}

export interface OnlineUsersResponse {
  online_users: number;
  total_users_with_sessions: number;
  online_devices: number;
  total_devices: number;
  window_minutes: number;
  users: OnlineUser[];
}

// --- Passport (ps_ser/ps_num) ommaviy yangilash ---
export interface PassportUpdateRow {
  jshshir: string;
  ps_ser: string;
  ps_num: string;
}

/** Passport rasmini (ps_img) base64 orqali yangilash uchun bitta qator. */
export interface PassportImageRow {
  jshshir: string;
  image: string;
}

export interface PassportInvalidItem {
  row: number;
  jshshir: string;
  error: string;
}

/** PSN (e-gov) so'rovi muvaffaqiyatsiz tugagan bitta PINFL. */
export interface PassportPsnFailedItem {
  pinfl: string;
  error: string;
}

export interface PassportUpdateResult {
  total: number;
  updated: number;
  not_found: string[];
  invalid: PassportInvalidItem[];
  /** Faqat PSN orqali yangilashda keladi — tashqi API javob bermagan PINFLlar. */
  failed?: PassportPsnFailedItem[];
}

export interface TestSessionCreateRequest {
  test_id: number;
  name: string;
  start_date: string;
  finish_date: string;
  count_sm_per_day: number;
  smenas: { test_smena_id: number; day: string }[];
}

export interface TestSessionUpdateRequest {
  test_id?: number;
  name?: string;
  start_date?: string;
  finish_date?: string;
  count_sm_per_day?: number;
  is_active?: boolean;
}

// === Lookup tables (CRUD) ===

export interface LookupTestCreate {
  name: string;
  key: string;
  is_active?: boolean;
}
export interface LookupTestUpdate {
  name?: string;
  key?: string;
  is_active?: boolean;
}
export interface LookupTestResponse {
  id: number;
  name: string;
  key: string;
  is_active: boolean;
  created_at: string;
}

export interface LookupSmenaCreate {
  name: string;
  number: number;
  is_active?: boolean;
}
export interface LookupSmenaUpdate {
  name?: string;
  number?: number;
  is_active?: boolean;
}
export interface LookupSmenaResponse {
  id: number;
  name: string;
  number: number;
  is_active: boolean;
  created_at: string;
}

export interface LookupSessionStateCreate {
  name: string;
  key: number;
  is_active?: boolean;
}
export interface LookupSessionStateUpdate {
  name?: string;
  key?: number;
  is_active?: boolean;
}
export interface LookupSessionStateResponse {
  id: number;
  name: string;
  key: number;
  is_active: boolean;
  created_at: string;
}

export interface LookupRegionCreate {
  name: string;
  number: number;
  s_number: number;
  k_number: number;
  is_have_part?: boolean;
  is_active?: boolean;
}
export interface LookupRegionUpdate {
  name?: string;
  number?: number;
  s_number?: number;
  k_number?: number;
  is_have_part?: boolean;
  is_active?: boolean;
}
export interface LookupRegionResponse {
  id: number;
  name: string;
  number: number;
  s_number: number;
  k_number: number;
  is_have_part: boolean;
  is_active: boolean;
  created_at: string;
}

export interface LookupZoneCreate {
  region_id: number;
  name: string;
  number: number;
  is_part?: boolean;
  is_active?: boolean;
  // Tashqi OTM API'dagi bino "id" qiymati (ixtiyoriy).
  building_id?: number | null;
}
export interface LookupZoneUpdate {
  region_id?: number;
  name?: string;
  number?: number;
  is_part?: boolean;
  is_active?: boolean;
  building_id?: number | null;
}
export interface LookupZoneResponse {
  id: number;
  region_id: number;
  name: string;
  number: number;
  is_part: boolean;
  is_active: boolean;
  building_id: number | null;
  created_at: string;
}

export interface LookupRoleCreate {
  name: string;
  key: number;
  is_active?: boolean;
}
export interface LookupRoleUpdate {
  name?: string;
  key?: number;
  is_active?: boolean;
}
export interface LookupRoleResponse {
  id: number;
  name: string;
  key: number;
  is_active: boolean;
  created_at: string;
}

// === Davomat bot (Telegram bot foydalanuvchilari) ===

export interface DavomatBotAdminRegion {
  id: number;
  name: string;
  number: number;
}

export interface DavomatBotAdminResponse {
  id: number;
  fio: string;
  telegram_id: number;
  role_id: number | null;
  role: string;
  role_key: number;
  is_active: boolean;
  regions: DavomatBotAdminRegion[];
  region_ids: number[];
  created_at: string | null;
  updated_at: string | null;
}

export interface DavomatBotCreateRequest {
  fio: string;
  telegram_id: number;
  role_id: number | null;
  is_active: boolean;
  region_ids: number[];
}

export interface DavomatBotUpdateRequest {
  fio?: string;
  telegram_id?: number;
  role_id?: number | null;
  is_active?: boolean;
  region_ids?: number[];
}

// === Statistika bot (Telegram bot foydalanuvchilari) ===
// role: 1=Admin, 2=Rahbar, 3=Xodim

export interface StatisticBotAdminResponse {
  id: number;
  fio: string;
  telegram_id: number;
  role: number;
  role_name: string;
  status: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export interface StatisticBotCreateRequest {
  fio: string;
  telegram_id: number;
  role: number;
  status: boolean;
}

export interface StatisticBotUpdateRequest {
  fio?: string;
  telegram_id?: number;
  role?: number;
  status?: boolean;
}

// === Qabul realtime statistika (yil dinamik) ===

export interface QabulRegionStat {
  region_name: string;
  count: number;
  male: number;
  female: number;
  paid: number;
  share: number;
}

export interface QabulStats {
  year: number;
  prev_year: number;
  total: number;
  male: number;
  female: number;
  graduated: number;
  graduated_not: number;
  paid: number;
  unpaid: number;
  uz: number;
  ru: number;
  qq: number;
  lang_other: number;
  total_prev: number;
  paid_prev: number;
  male_prev: number;
  female_prev: number;
  regions: QabulRegionStat[];
  fetched_at: string | null;
}

export interface LookupReasonCreate {
  reason_type_id?: number | null;
  name: string;
  key: number;
  is_active?: boolean;
}
export interface LookupReasonUpdate {
  reason_type_id?: number | null;
  name?: string;
  key?: number;
  is_active?: boolean;
}
export interface LookupReasonResponse {
  id: number;
  reason_type_id: number | null;
  name: string;
  key: number;
  is_active: boolean;
  created_at: string;
}

export interface LookupReasonTypeCreate {
  name: string;
  key: number;
  is_active?: boolean;
}
export interface LookupReasonTypeUpdate {
  name?: string;
  key?: number;
  is_active?: boolean;
}
export interface LookupReasonTypeResponse {
  id: number;
  name: string;
  key: number;
  is_active: boolean;
  created_at: string;
}

export interface LookupBlacklistCreate {
  imei?: string | null;
  description?: string | null;
}
export interface LookupBlacklistUpdate {
  imei?: string | null;
  description?: string | null;
}
export interface LookupBlacklistResponse {
  id: number;
  imei: string | null;
  description: string | null;
  created_at: string;
}

// === Gender ===
export interface LookupGenderCreate {
  name: string;
  key: number;
  is_active?: boolean;
}
export interface LookupGenderUpdate {
  name?: string;
  key?: number;
  is_active?: boolean;
}
export interface LookupGenderResponse {
  id: number;
  name: string;
  key: number;
  is_active: boolean;
}

// === Student ===
export interface StudentCreate {
  session_smena_id: number;
  zone_id: number;
  last_name: string;
  first_name: string;
  middle_name?: string | null;
  imei?: string | null;
  gr_n?: number;
  sp_n?: number;
  s_code?: number;
  e_date: string;
  subject_id?: number;
  subject_name?: string | null;
  lang_id?: number;
  level_id?: number;
}

export interface StudentPsDataUpdate {
  ps_ser?: string | null;
  ps_num?: string | null;
  phone?: string | null;
  ps_img?: string | null;
  embedding?: string | null;
}

export interface StudentUpdate {
  session_smena_id?: number;
  zone_id?: number;
  last_name?: string;
  first_name?: string;
  middle_name?: string | null;
  imei?: string | null;
  gr_n?: number;
  sp_n?: number;
  s_code?: number;
  e_date?: string;
  subject_id?: number;
  subject_name?: string | null;
  lang_id?: number;
  level_id?: number;
  is_ready?: boolean;
  is_face?: boolean;
  is_image?: boolean;
  is_cheating?: boolean;
  is_blacklist?: boolean;
  is_entered?: boolean;
  is_applied?: boolean;
  desc_apply?: string | null;
  // «Hududni o'zgartirish» (desktop 1x1). Bayroq o'chsa server ikkala binoni tozalaydi.
  is_changed_zone?: boolean;
  last_zone?: number | null;
  changed_zone?: number | null;
  ps_data?: StudentPsDataUpdate;
}

export interface StudentPsDataResponse {
  id: number;
  student_id: number;
  ps_ser: string;
  ps_num: string;
  phone: string | null;
  ps_img: string | null;
  embedding: string | null;
  gender_id: number | null;
  gender_name: string | null;
}

export interface StudentResponse {
  id: number;
  session_smena_id: number;
  test_session_id: number | null;
  test_name: string | null;
  zone_id: number;
  zone_name: string | null;
  region_name: string | null;
  smena_name: string | null;
  last_name: string;
  first_name: string;
  middle_name: string | null;
  imei: string | null;
  gr_n: number;
  sp_n: number;
  s_code: number;
  e_date: string;
  subject_id: number;
  subject_name: string | null;
  lang_id: number;
  level_id: number;
  is_ready: boolean;
  is_face: boolean;
  is_image: boolean;
  is_cheating: boolean;
  is_blacklist: boolean;
  is_entered: boolean;
  is_applied: boolean;
  desc_apply: string | null;
  // «Hududni o'zgartirish»: last_zone — asl bino, changed_zone — ko'chirilgan bino.
  // *_name — "Viloyat — Bino" (ro'yxat va detail javobida).
  is_changed_zone: boolean;
  last_zone: number | null;
  changed_zone: number | null;
  last_zone_name: string | null;
  changed_zone_name: string | null;
  // Yuz tekshiruvisiz, JShShIR bo'yicha davomatga qo'shilgan (bazadagi rasm nomzodniki
  // emas): desktop «JShShIR» oynasi yoki Mini App «JShShIR + rasm». Davomatdan olinsa tushadi.
  is_cert: boolean;
  ps_data: StudentPsDataResponse | null;
}

export interface StudentListResponse {
  items: StudentResponse[];
  total: number;
  page: number;
  per_page: number;
  pages: number;
}

// Filtrlangan studentlar uchun GTSP bulk rasm yuklash natijasi
export interface GtspBulkResult {
  total: number;
  succeeded: number;
  failed: number;
  skipped: number;
}

export interface ReassignZoneResult {
  total: number;
  updated: number;
  zone_id: number;
  zone_name: string;
}

// === Jins bo'yicha hisobot (GET /students/gender-report) ===
export interface GenderReportColumn {
  day: string; // YYYY-MM-DD
  smena_number: number;
  smena_name: string;
  label: string; // "12-oktabr 1-smena"
}

export interface GenderReportZoneRow {
  zone_id: number;
  zone_name: string;
  zone_number: number;
  cells: [number, number][]; // columns tartibida [erkak, ayol]
  male: number;
  female: number;
  unknown: number;
}

export interface GenderReportRow {
  region_id: number;
  region_name: string;
  cells: [number, number][]; // columns tartibida [erkak, ayol]
  male: number;
  female: number;
  unknown: number;
  zone_count: number; // filtr natijasida talabgori bor binolar soni
  /** Binolar kesimi — faqat 2 va undan ko'p binoli viloyatda, aks holda []. */
  zones: GenderReportZoneRow[];
}

export interface GenderReport {
  test_id: number;
  test_name: string | null;
  date_from: string;
  date_to: string;
  columns: GenderReportColumn[];
  rows: GenderReportRow[];
  totals: [number, number][];
  male: number;
  female: number;
  unknown: number; // jinsi aniqlanmaganlar — ustunlarga kirmaydi
}

// === StudentLog ===
export interface StudentLogCreate {
  student_id: number;
  first_captured?: string | null;
  last_captured?: string | null;
  first_enter_time?: string | null;
  last_enter_time?: string | null;
  score?: number;
  max_score?: number;
  is_check_hand?: boolean;
  ip_address?: string | null;
  mac_address?: string | null;
}

export interface StudentLogUpdate {
  student_id?: number;
  first_captured?: string | null;
  last_captured?: string | null;
  first_enter_time?: string | null;
  last_enter_time?: string | null;
  score?: number;
  max_score?: number;
  is_check_hand?: boolean;
  ip_address?: string | null;
  mac_address?: string | null;
}

export interface StudentLogResponse {
  id: number;
  student_id: number;
  first_enter_time: string | null;
  last_enter_time: string | null;
  score: number;
  max_score: number;
  is_check_hand: boolean;
  ip_address: string | null;
  mac_address: string | null;
  has_first_captured: boolean;
  has_last_captured: boolean;
  student_full_name: string | null;
  last_name: string | null;
  first_name: string | null;
  middle_name: string | null;
  imei: string | null;
  gr_n: number | null;
  is_cheating: boolean | null;
  is_blacklist: boolean | null;
  e_date: string | null;
  zone_id: number | null;
  zone_name: string | null;
  region_id: number | null;
  region_name: string | null;
  smena_id: number | null;
  smena_name: string | null;
  test_id: number | null;
  test_name: string | null;
  test_session_id: number | null;
}

export interface StudentLogDetailResponse extends StudentLogResponse {
  first_captured: string | null;
  last_captured: string | null;
}

export interface StudentLogListResponse {
  items: StudentLogResponse[];
  total: number;
  page: number;
  per_page: number;
  pages: number;
}

// === CheatingLog ===
export interface CheatingLogCreate {
  student_id: number;
  reason_id: number;
  user_id: number;
  image_path?: string | null;
}

export interface CheatingLogUpdate {
  student_id?: number;
  reason_id?: number;
  user_id?: number;
  image_path?: string | null;
}

export interface CheatingLogResponse {
  id: number;
  student_id: number;
  reason_id: number;
  user_id: number;
  image_path: string | null;
  student_full_name: string | null;
  reason_name: string | null;
  username: string | null;
  imei: string | null;
  rejection_type: string | null;
  rejection_reason: string | null;
  test_name: string | null;
  region_name: string | null;
  zone_name: string | null;
  smena_date: string | null;
  smena_name: string | null;
  rejected_at: string | null;
}

export interface CheatingLogListResponse {
  items: CheatingLogResponse[];
  total: number;
  page: number;
  per_page: number;
  pages: number;
}

// ============================================================
// Server monitoringi (`/admin/server-monitor`, faqat superadmin)
// ============================================================

/** Har bo'lim alohida yig'iladi: `ok=false` bo'lsa faqat `error` keladi. */
export type MonitorSection<T> = ({ ok: true } & T) | { ok: false; error: string };

export interface MonitorProcess {
  pid: number;
  name: string;
  user: string | null;
  /** 100% = bitta yadro to'liq band. */
  cpu_percent: number;
  rss: number;
  mem_percent: number;
  threads: number;
  started_at: string | null;
  group: string | null;
}

export interface MonitorProcessGroup {
  key: string;
  label: string;
  processes: number;
  cpu_percent: number;
  rss: number;
  started_at: string | null;
}

export interface MonitorPressureWindow {
  avg10: number;
  avg60: number;
  avg300: number;
}

/** `/proc/pressure/memory`: `some` — kamida bitta jarayon kutgan, `full` — hammasi. */
export interface MonitorPressure {
  some: MonitorPressureWindow;
  full?: MonitorPressureWindow;
}

export interface MonitorDisk {
  device: string;
  mountpoint: string;
  fstype: string;
  total: number;
  used: number;
  free: number;
  percent: number;
  contains_app: boolean;
}

export interface MonitorSystem {
  host: {
    hostname: string;
    os: string;
    kernel: string;
    arch: string;
    python: string;
    boot_time: string | null;
    uptime_seconds: number;
    server_time: string;
  };
  cpu: {
    percent: number;
    per_cpu: number[];
    cores_logical: number;
    cores_physical: number;
    load_1: number;
    load_5: number;
    load_15: number;
    freq_mhz: number | null;
    temperature_c: number | null;
  };
  memory: {
    total: number;
    available: number;
    used: number;
    percent: number;
    cached: number;
    buffers: number;
    swap_total: number;
    swap_used: number;
    swap_percent: number;
    /** Swap'dan o'qish / unga yozish tezligi (bayt/s); Linux'dan boshqa tizimda 0. */
    swap_in_per_sec: number | null;
    swap_out_per_sec: number | null;
    /** Linux PSI: jarayonlar RAM kutib to'xtagan vaqt ulushi (%); yo'q bo'lsa null. */
    pressure: MonitorPressure | null;
  };
  disks: MonitorDisk[];
  network: {
    bytes_sent: number;
    bytes_recv: number;
    sent_per_sec: number | null;
    recv_per_sec: number | null;
    errin: number;
    errout: number;
    dropin: number;
    dropout: number;
    connections: Record<string, number> | null;
  };
  disk_io: { read_per_sec: number | null; write_per_sec: number | null };
  process_count: number;
  groups: MonitorProcessGroup[];
  top_cpu: MonitorProcess[];
  top_memory: MonitorProcess[];
}

export interface MonitorUnit {
  unit: string;
  description: string;
  load_state: string;
  active_state: string;
  sub_state: string;
  enabled: string;
  main_pid: number;
  since: string | null;
  restarts: number | null;
  memory: number | null;
}

export interface MonitorDatabase {
  dialect: string;
  latency_ms: number;
  pool: { size: number; checked_out: number; overflow: number; max_overflow: number } | null;
  version?: string;
  size_bytes?: number;
  max_connections?: number;
  connections_total?: number;
  connections_by_state?: Record<string, number>;
  waiting_locks?: number;
  stats?: {
    commits: number;
    rollbacks: number;
    deadlocks: number;
    temp_bytes: number;
    conflicts: number;
    cache_hit_percent: number | null;
  };
  long_queries?: {
    pid: number;
    duration_seconds: number;
    state: string;
    wait: string | null;
    application: string | null;
    query: string;
  }[];
  tables?: {
    name: string;
    rows: number;
    dead_rows: number;
    size_bytes: number;
    last_autovacuum: string | null;
  }[];
}

export interface MonitorRedis {
  latency_ms: number;
  version: string;
  uptime_seconds: number;
  used_memory: number;
  used_memory_peak: number;
  maxmemory: number | null;
  connected_clients: number;
  blocked_clients: number;
  ops_per_sec: number;
  hit_percent: number | null;
  evicted_keys: number;
  rejected_connections: number;
  keys: number;
  queues: Record<string, number>;
  unacked: number;
  queue_limit: number;
}

export interface MonitorCeleryWorker {
  hostname: string;
  pid: number | null;
  uptime_seconds: number | null;
  pool: string | null;
  concurrency: number | null;
  queues: string[];
  processed: number;
  processed_by_task: Record<string, number>;
  active: { name: string; running_seconds: number | null }[];
}

export interface MonitorActivity {
  face_id_15m: number | null;
  face_id_1h: number | null;
  verify_15m: number | null;
  verify_1h: number | null;
  verify_24h: number | null;
  failed_logins_1h: number | null;
  online_users: number | null;
  active_sessions: number | null;
  computed_at: string;
}

export interface MonitorAppInfo {
  name: string;
  pid: number;
  worker_started_at: string | null;
  face_model_ready: boolean;
  queue_max_size: number;
  embedding_workers: number;
}

export interface MonitorAlert {
  level: "critical" | "warning" | "info";
  source: string;
  message: string;
}

export interface ServerOverview {
  system: MonitorSection<MonitorSystem>;
  services: MonitorSection<{ available: boolean; units: MonitorUnit[] }>;
  database: MonitorSection<MonitorDatabase>;
  redis: MonitorSection<MonitorRedis>;
  celery: MonitorSection<{ workers: MonitorCeleryWorker[] }>;
  app: MonitorSection<MonitorAppInfo>;
  activity: MonitorSection<MonitorActivity>;
  history_last_sample: string | null;
  alerts: MonitorAlert[];
  generated_at: string;
  collect_ms: number;
}

export interface MonitorHistoryPoint {
  t: string;
  cpu: number | null;
  mem: number | null;
  swap: number | null;
  load1: number | null;
  disk: number | null;
  q_verify: number | null;
  q_storage: number | null;
  db_conn: number | null;
  /** Bayt/soniya. */
  net_tx: number | null;
  net_rx: number | null;
  disk_r: number | null;
  disk_w: number | null;
}

export interface MonitorHistoryResponse {
  minutes: number;
  interval_seconds: number;
  points: MonitorHistoryPoint[];
}

export interface MonitorLogFile {
  key: string;
  group: string;
  name: string;
  size: number;
  modified_at: string | null;
  readable: boolean;
}

export interface MonitorLogSources {
  files: MonitorLogFile[];
  units: string[];
}

export interface MonitorLogTail {
  lines: string[];
  /** Faqat fayl uchun. */
  size?: number;
  modified_at?: string | null;
  scan_limited?: boolean;
  /** Faqat journal uchun. */
  available?: boolean;
  error?: string | null;
}

export type MonitorLogLevel = "" | "warning" | "error";
