import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  StudentListResponse,
  StudentResponse,
  StudentCreate,
  StudentUpdate,
  TestResponse,
  TestSessionResponse,
  LookupRegionResponse,
  LookupZoneResponse,
  LookupGenderResponse,
  SmenaResponse,
} from "../interfaces";
import {
  getStudentsApi,
  getStudentApi,
  createStudentApi,
  updateStudentApi,
  deleteStudentApi,
  fetchGtspImageApi,
  fetchGtspBulkApi,
  reassignZoneBulkApi,
  exportStudentsApi,
  getTestsLookupApi,
  getTestSessionsApi,
  getRegionsListApi,
  getZonesByRegionApi,
  getZonesListApi,
  getGendersListApi,
  getSmenasLookupApi,
} from "../api";
import PageLoader from "../components/PageLoader";
import Pagination from "../components/Pagination";
import PermissionGate from "../components/PermissionGate";
import Md3Select from "../components/Md3Select";
import GenderReportModal from "../components/GenderReportModal";
import ApplyDescView from "../components/ApplyDescView";
import { PERM } from "../permissions";
import { useAuth } from "../contexts/AuthContext";
import { extractErrorMessage } from "../utils/errorMessage";

// role.key=4 — foydalanuvchi faqat o'z region'i ma'lumotini ko'radi. Backend
// region'ni majburan qo'llaydi; UI'da esa viloyat filtri yashiriladi.
const REGION_SCOPE_ROLE_KEY = 4;

const emptyForm: Record<string, any> = {
  session_smena_id: 0,
  zone_id: 0,
  last_name: "",
  first_name: "",
  middle_name: "",
  imei: "",
  gr_n: 0,
  sp_n: 0,
  s_code: 0,
  e_date: new Date().toISOString().slice(0, 10),
  subject_id: 0,
  subject_name: "",
  lang_id: 0,
  level_id: 0,
};

export default function StudentsPage() {
  const { user } = useAuth();
  const isRegionScoped = user?.role_key === REGION_SCOPE_ROLE_KEY;
  const [data, setData] = useState<StudentListResponse | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [error, setError] = useState("");

  // Filters
  const [filterTestId, setFilterTestId] = useState<string>("");
  const [filterRegionId, setFilterRegionId] = useState<string>("");
  const [filterZoneId, setFilterZoneId] = useState<string>("");
  const [filterGenderId, setFilterGenderId] = useState<string>("");
  const [filterSmenaId, setFilterSmenaId] = useState<string>("");
  const [filterGrN, setFilterGrN] = useState<string>("");
  // Guruh kesmasi (range) — ikkala chegara ham inklyuziv: "1-34" => 1..34
  const [filterGrFrom, setFilterGrFrom] = useState<string>("");
  const [filterGrTo, setFilterGrTo] = useState<string>("");
  const [filterDateFrom, setFilterDateFrom] = useState<string>("");
  const [filterDateTo, setFilterDateTo] = useState<string>("");
  const [filterEntered, setFilterEntered] = useState<string>("");
  const [filterCheating, setFilterCheating] = useState<string>("");
  const [filterBlacklist, setFilterBlacklist] = useState<string>("");
  const [filterFace, setFilterFace] = useState<string>("");
  const [filterImage, setFilterImage] = useState<string>("");
  const [filterReady, setFilterReady] = useState<string>("");
  const [filterApplied, setFilterApplied] = useState<string>("");
  // Desktop 1x1 «Hududni o'zgartirish» bilan boshqa binoga ko'chirilganlar
  const [filterChangedZone, setFilterChangedZone] = useState<string>("");
  // Yuz tekshiruvisiz, JShShIR bo'yicha davomatga qo'shilganlar (is_cert)
  const [filterCert, setFilterCert] = useState<string>("");
  const [showFilters, setShowFilters] = useState(false);

  // Lookup data
  const [tests, setTests] = useState<TestResponse[]>([]);
  const [regions, setRegions] = useState<LookupRegionResponse[]>([]);
  const [smenas, setSmenas] = useState<SmenaResponse[]>([]);
  const [zones, setZones] = useState<LookupZoneResponse[]>([]);
  const [genders, setGenders] = useState<LookupGenderResponse[]>([]);

  // Detail panel
  const [selected, setSelected] = useState<StudentResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [fetchingGtsp, setFetchingGtsp] = useState(false);

  // Bulk GTSP (filtrlangan studentlar uchun)
  const [bulkGtspLoading, setBulkGtspLoading] = useState(false);
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [bulkMsg, setBulkMsg] = useState("");

  // Bulk bino o'zgartirish (filtrlangan studentlarni boshqa binoga biriktirish)
  const [showReassignModal, setShowReassignModal] = useState(false);
  const [reassignRegionId, setReassignRegionId] = useState<string>("");
  const [reassignZones, setReassignZones] = useState<LookupZoneResponse[]>([]);
  const [reassignZonesLoading, setReassignZonesLoading] = useState(false);
  const [reassignZoneId, setReassignZoneId] = useState<string>("");
  const [reassigning, setReassigning] = useState(false);
  const [reassignError, setReassignError] = useState("");

  // «Gender info» — ochilgan paytdagi filtrlar nusxasi (modal shu bilan ishlaydi)
  const [genderReport, setGenderReport] = useState<{
    params: Record<string, string | number | boolean>;
    extraFilterCount: number;
  } | null>(null);
  const closeGenderReport = useCallback(() => setGenderReport(null), []);

  // Modal
  const [showModal, setShowModal] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState<Record<string, any>>({ ...emptyForm });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  // Modal: region → zone cascade
  const [modalRegionId, setModalRegionId] = useState<string>("");
  const [modalZones, setModalZones] = useState<LookupZoneResponse[]>([]);
  const [modalZonesLoading, setModalZonesLoading] = useState(false);

  // Modal: test session → session smena cascade
  const [testSessions, setTestSessions] = useState<TestSessionResponse[]>([]);
  const [modalTestSessionId, setModalTestSessionId] = useState<string>("");

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Load lookup data
  useEffect(() => {
    getTestsLookupApi()
      .then(setTests)
      .catch(() => {});
    getRegionsListApi()
      .then(setRegions)
      .catch(() => {});
    getSmenasLookupApi()
      .then(setSmenas)
      .catch(() => {});
    getZonesListApi()
      .then(setZones)
      .catch(() => {});
    getGendersListApi()
      .then(setGenders)
      .catch(() => {});
    getTestSessionsApi({ per_page: 100 })
      .then((r) => setTestSessions(r.items))
      .catch(() => {});
  }, []);

  // Load zones when modal region changes
  useEffect(() => {
    if (!modalRegionId) {
      setModalZones([]);
      return;
    }
    setModalZonesLoading(true);
    getZonesByRegionApi(Number(modalRegionId))
      .then(setModalZones)
      .catch(() => setModalZones([]))
      .finally(() => setModalZonesLoading(false));
  }, [modalRegionId]);

  // Bino o'zgartirish modalidagi viloyat o'zgarganda binolarni yuklash
  useEffect(() => {
    if (!reassignRegionId) {
      setReassignZones([]);
      return;
    }
    setReassignZonesLoading(true);
    getZonesByRegionApi(Number(reassignRegionId))
      .then(setReassignZones)
      .catch(() => setReassignZones([]))
      .finally(() => setReassignZonesLoading(false));
  }, [reassignRegionId]);

  // Guruh kesmasi teskari kiritilgan (boshlanish > tugash) — bunda kesma
  // so'rovga qo'shilmaydi, foydalanuvchiga filtr ostida ogohlantirish chiqadi.
  const grRangeInvalid =
    !!filterGrFrom && !!filterGrTo && Number(filterGrFrom) > Number(filterGrTo);

  // Joriy qidiruv + filtrlardan so'rov parametrlarini yig'adi (sahifalashsiz).
  // Ham ro'yxat (getStudentsApi), ham GTSP bulk uchun ishlatiladi.
  const buildFilterParams = useCallback(() => {
    const params: Record<string, string | number | boolean> = {};
    if (search) params.search = search;
    if (filterTestId) params.test_id = Number(filterTestId);
    if (filterRegionId) params.region_id = Number(filterRegionId);
    if (filterZoneId) params.zone_id = Number(filterZoneId);
    if (filterGenderId) params.gender_id = Number(filterGenderId);
    if (filterSmenaId) params.smena_id = Number(filterSmenaId);
    if (filterGrN) params.gr_n = Number(filterGrN);
    if (!grRangeInvalid) {
      if (filterGrFrom) params.gr_n_from = Number(filterGrFrom);
      if (filterGrTo) params.gr_n_to = Number(filterGrTo);
    }
    if (filterDateFrom) params.e_date_from = filterDateFrom;
    if (filterDateTo) params.e_date_to = filterDateTo;
    if (filterEntered === "true") params.is_entered = true;
    if (filterEntered === "false") params.is_entered = false;
    if (filterCheating === "true") params.is_cheating = true;
    if (filterCheating === "false") params.is_cheating = false;
    if (filterBlacklist === "true") params.is_blacklist = true;
    if (filterBlacklist === "false") params.is_blacklist = false;
    if (filterFace === "true") params.is_face = true;
    if (filterFace === "false") params.is_face = false;
    if (filterImage === "true") params.is_image = true;
    if (filterImage === "false") params.is_image = false;
    if (filterReady === "true") params.is_ready = true;
    if (filterReady === "false") params.is_ready = false;
    if (filterApplied === "true") params.is_applied = true;
    if (filterApplied === "false") params.is_applied = false;
    if (filterChangedZone === "true") params.is_changed_zone = true;
    if (filterChangedZone === "false") params.is_changed_zone = false;
    if (filterCert === "true") params.is_cert = true;
    if (filterCert === "false") params.is_cert = false;
    return params;
  }, [
    search,
    filterTestId,
    filterRegionId,
    filterZoneId,
    filterGenderId,
    filterSmenaId,
    filterGrN,
    filterGrFrom,
    filterGrTo,
    grRangeInvalid,
    filterDateFrom,
    filterDateTo,
    filterEntered,
    filterCheating,
    filterBlacklist,
    filterFace,
    filterImage,
    filterReady,
    filterApplied,
    filterChangedZone,
    filterCert,
  ]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getStudentsApi({
        ...buildFilterParams(),
        page,
        per_page: 20,
      });
      setData(result);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, buildFilterParams]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleSearch = () => {
    setPage(1);
    setSearch(searchInput);
  };

  // Joriy filtr/qidiruvga mos BARCHA studentlar rasmini GTSP'dan yuklash.
  const handleBulkGtsp = async () => {
    if (!testSelected) return;
    const count = data?.total ?? 0;
    if (count === 0) return;
    const ok = window.confirm(
      `Filtrlangan ${count} ta talabgorning rasmi GTSP'dan yuklab olinadi. ` +
        `Bu biroz vaqt olishi mumkin. Davom etilsinmi?`,
    );
    if (!ok) return;
    setBulkGtspLoading(true);
    setBulkMsg("");
    setError("");
    try {
      const res = await fetchGtspBulkApi(buildFilterParams());
      setBulkMsg(
        `GTSP yakunlandi: ${res.succeeded} ta muvaffaqiyatli, ` +
          `${res.failed} ta xato, ${res.skipped} ta o'tkazib yuborildi ` +
          `(jami ${res.total}).`,
      );
      await fetchData();
      // Ochiq detail panelni ham yangilash
      if (selected) {
        try {
          setSelected(await getStudentApi(selected.id));
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBulkGtspLoading(false);
    }
  };

  // Bino o'zgartirish modalini ochish (holatni tozalab)
  const openReassign = () => {
    if (!testSelected) return;
    // Viloyat foydalanuvchisi faqat o'z viloyatidagi binoga ko'chira oladi
    // (backend ham tekshiradi) — viloyat oldindan tanlanadi.
    setReassignRegionId(
      isRegionScoped && user?.region_id ? String(user.region_id) : "",
    );
    setReassignZones([]);
    setReassignZoneId("");
    setReassignError("");
    setShowReassignModal(true);
  };

  // Filtrlangan barcha talabalarni tanlangan binoga biriktirish
  const handleReassignZone = async () => {
    if (!reassignZoneId) {
      setReassignError("Yangi binoni tanlang");
      return;
    }
    setReassigning(true);
    setReassignError("");
    try {
      const res = await reassignZoneBulkApi(
        buildFilterParams(),
        Number(reassignZoneId),
      );
      setShowReassignModal(false);
      setBulkMsg(
        `${res.updated} ta talabgor "${res.zone_name}" binosiga biriktirildi ` +
          `(jami ${res.total}).`,
      );
      setError("");
      await fetchData();
      // Ochiq detail panelni ham yangilash
      if (selected) {
        try {
          setSelected(await getStudentApi(selected.id));
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      setReassignError(extractErrorMessage(err));
    } finally {
      setReassigning(false);
    }
  };

  const handleExport = async (fmt: "xlsx" | "pdf") => {
    if (exporting) return;
    if (!data || data.total === 0) return;
    setExporting(fmt);
    setError("");
    try {
      await exportStudentsApi(buildFilterParams(), fmt);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setExporting(null);
    }
  };

  const resetFilters = () => {
    setSearchInput("");
    setSearch("");
    setFilterTestId("");
    setFilterRegionId("");
    setFilterSmenaId("");
    setFilterGrN("");
    setFilterGrFrom("");
    setFilterGrTo("");
    setFilterDateFrom("");
    setFilterDateTo("");
    setFilterZoneId("");
    setFilterGenderId("");
    setFilterEntered("");
    setFilterCheating("");
    setFilterBlacklist("");
    setFilterFace("");
    setFilterImage("");
    setFilterReady("");
    setFilterApplied("");
    setFilterChangedZone("");
    setFilterCert("");
    setPage(1);
  };

  const hasFilters =
    search ||
    filterTestId ||
    filterRegionId ||
    filterZoneId ||
    filterGenderId ||
    filterSmenaId ||
    filterGrN ||
    filterGrFrom ||
    filterGrTo ||
    filterDateFrom ||
    filterDateTo ||
    filterEntered ||
    filterCheating ||
    filterBlacklist ||
    filterFace ||
    filterImage ||
    filterReady ||
    filterApplied ||
    filterChangedZone ||
    filterCert;

  const activeFilterCount = [
    filterTestId,
    filterRegionId,
    filterZoneId,
    filterGenderId,
    filterSmenaId,
    filterGrN,
    filterGrFrom || filterGrTo,
    filterDateFrom,
    filterDateTo,
    filterEntered,
    filterCheating,
    filterBlacklist,
    filterFace,
    filterImage,
    filterReady,
    filterApplied,
    filterChangedZone,
    filterCert,
  ].filter(Boolean).length;

  // Bulk amallar va «Gender info» faqat test tanlanganda (majburiy filtr).
  const testSelected = !!filterTestId;
  const hasResults = !!data && data.total > 0;
  const dateRangeInvalid =
    !!filterDateFrom && !!filterDateTo && filterDateFrom > filterDateTo;
  const dateRangeReady =
    testSelected && !!filterDateFrom && !!filterDateTo && !dateRangeInvalid;

  const openGenderReport = () => {
    if (!dateRangeReady) return;
    setGenderReport({
      params: buildFilterParams(),
      // Test va sana (dan/gacha) — hisobotning o'z parametrlari
      extraFilterCount: activeFilterCount - 3 + (search ? 1 : 0),
    });
  };

  const handleRowClick = async (s: StudentResponse) => {
    if (selected?.id === s.id) {
      setSelected(null);
      return;
    }
    setSelected(s);
    setDetailLoading(true);
    try {
      setSelected(await getStudentApi(s.id));
    } catch {
      /* keep list version */
    } finally {
      setDetailLoading(false);
    }
  };

  // «Oldingi / yangi bino» tanlovi: asl bino boshqa viloyatda bo'lishi tabiiy,
  // shuning uchun viloyat → bino kaskadi emas — barcha binolar viloyati bilan.
  const allZoneOptions = useMemo(() => {
    const regionName = new Map(regions.map((r) => [r.id, r.name]));
    return [...zones]
      .sort(
        (a, b) =>
          (regionName.get(a.region_id) ?? "").localeCompare(
            regionName.get(b.region_id) ?? "",
          ) || a.number - b.number,
      )
      .map((z) => ({
        value: String(z.id),
        label: z.name,
        sublabel:
          (regionName.get(z.region_id) ?? "") + (z.is_active ? "" : " · nofaol"),
      }));
  }, [zones, regions]);

  // Bayroq yoqilsa yangi bino bo'sh bo'lsa — joriy bino; o'chirilsa ikkalasi
  // tozalanadi (server ham shunday qiladi).
  const setChangedZoneFlag = (on: boolean) =>
    setForm((prev) =>
      on
        ? {
            ...prev,
            is_changed_zone: true,
            changed_zone: prev.changed_zone || prev.zone_id || 0,
          }
        : { ...prev, is_changed_zone: false, last_zone: 0, changed_zone: 0 },
    );

  const openCreate = () => {
    setEditId(null);
    setForm({ ...emptyForm });
    setModalRegionId("");
    setModalZones([]);
    setModalTestSessionId("");
    setFormError("");
    setShowModal(true);
  };

  const openEdit = async (s: StudentResponse) => {
    setEditId(s.id);
    // Fetch full detail to get ps_data
    let full = s;
    try {
      full = await getStudentApi(s.id);
    } catch {
      /* use what we have */
    }
    setForm({
      session_smena_id: full.session_smena_id,
      zone_id: full.zone_id,
      last_name: full.last_name,
      first_name: full.first_name,
      middle_name: full.middle_name || "",
      imei: full.imei || "",
      gr_n: full.gr_n,
      sp_n: full.sp_n,
      s_code: full.s_code,
      e_date: full.e_date ? full.e_date.slice(0, 10) : "",
      subject_id: full.subject_id,
      subject_name: full.subject_name || "",
      lang_id: full.lang_id,
      level_id: full.level_id,
      is_ready: full.is_ready,
      is_face: full.is_face,
      is_image: full.is_image,
      is_cheating: full.is_cheating,
      is_blacklist: full.is_blacklist,
      is_entered: full.is_entered,
      is_applied: full.is_applied,
      desc_apply: full.desc_apply || "",
      is_changed_zone: full.is_changed_zone,
      last_zone: full.last_zone || 0,
      changed_zone: full.changed_zone || 0,
      // ps_data fields
      ps_ser: full.ps_data?.ps_ser || "",
      ps_num: full.ps_data?.ps_num || "",
      ps_phone: full.ps_data?.phone || "",
      ps_img: full.ps_data?.ps_img || "",
      ps_embedding: full.ps_data?.embedding || "",
    });
    // Find region for this zone to prefill cascade select
    const matchedRegion = regions.find((r) => r.name === full.region_name);
    if (matchedRegion) {
      setModalRegionId(String(matchedRegion.id));
    } else {
      setModalRegionId("");
    }
    // Find test session for this session_smena_id
    const matchedSession = testSessions.find((ts) =>
      ts.smenas.some((sm) => sm.id === full.session_smena_id),
    );
    setModalTestSessionId(matchedSession ? String(matchedSession.id) : "");
    setFormError("");
    setShowModal(true);
  };

  const handleSave = async () => {
    if (!form.last_name || !form.first_name) {
      setFormError("Familiya va ism majburiy");
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      if (editId) {
        const updateData: StudentUpdate = {
          session_smena_id: form.session_smena_id,
          zone_id: form.zone_id,
          last_name: form.last_name,
          first_name: form.first_name,
          middle_name: form.middle_name || null,
          imei: form.imei || null,
          gr_n: form.gr_n,
          sp_n: form.sp_n,
          s_code: form.s_code,
          e_date: form.e_date,
          subject_id: form.subject_id,
          subject_name: form.subject_name || null,
          lang_id: form.lang_id,
          level_id: form.level_id,
          is_ready: form.is_ready,
          is_face: form.is_face,
          is_image: form.is_image,
          is_cheating: form.is_cheating,
          is_blacklist: form.is_blacklist,
          is_entered: form.is_entered,
          is_applied: form.is_applied,
          desc_apply: form.desc_apply || null,
          is_changed_zone: !!form.is_changed_zone,
          last_zone: form.is_changed_zone ? form.last_zone || null : null,
          changed_zone: form.is_changed_zone ? form.changed_zone || null : null,
        };
        // Include ps_data if any field was filled
        if (
          form.ps_ser ||
          form.ps_num ||
          form.ps_phone ||
          form.ps_img ||
          form.ps_embedding
        ) {
          updateData.ps_data = {
            ps_ser: form.ps_ser || null,
            ps_num: form.ps_num || null,
            phone: form.ps_phone || null,
            ps_img: form.ps_img || null,
            embedding: form.ps_embedding || null,
          };
        }
        await updateStudentApi(editId, updateData);
        if (selected?.id === editId) {
          setSelected(await getStudentApi(editId));
        }
      } else {
        const createData: StudentCreate = {
          session_smena_id: form.session_smena_id,
          zone_id: form.zone_id,
          last_name: form.last_name,
          first_name: form.first_name,
          middle_name: form.middle_name || null,
          imei: form.imei || null,
          gr_n: form.gr_n,
          sp_n: form.sp_n,
          s_code: form.s_code,
          e_date: form.e_date,
          subject_id: form.subject_id,
          subject_name: form.subject_name || null,
          lang_id: form.lang_id,
          level_id: form.level_id,
        };
        await createStudentApi(createData);
      }
      setShowModal(false);
      await fetchData();
    } catch (err: any) {
      setFormError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = (id: number, name: string) => {
    setDeleteTarget({ id, name });
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteStudentApi(deleteTarget.id);
      if (selected?.id === deleteTarget.id) setSelected(null);
      setDeleteTarget(null);
      await fetchData();
    } catch (err: any) {
      setError(extractErrorMessage(err));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const setField = (key: string, value: any) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const formatDate = (d: string) => {
    try {
      return new Date(d).toLocaleDateString("uz-UZ", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    } catch {
      return d || "—";
    }
  };

  return (
    <div className="flex flex-col lg:flex-row gap-0">
      {/* Main content */}
      <div
        className={`transition-all duration-300 ${selected ? "flex-1 min-w-0" : "w-full"}`}
      >
        {/* Header */}
        <div className="page-header">
          <div className="min-w-0">
            <h2 className="section-title">Talabgorlar</h2>
            <p className="section-subtitle">
              Talabgorlar ro'yxati va pasport ma'lumotlari
            </p>
          </div>
          <PermissionGate permission={PERM.STUDENT_CREATE}>
            <button
              onClick={openCreate}
              className="btn-primary flex items-center gap-2"
            >
              <svg
                className="w-4 h-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 6v6m0 0v6m0-6h6m-6 0H6"
                />
              </svg>
              Yangi talabgor
            </button>
          </PermissionGate>
        </div>

        {error && (
          <div className="mb-4 flex items-center gap-2 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 px-4 py-3 rounded-xl text-sm">
            {error}
            <button
              onClick={() => setError("")}
              className="ml-auto underline text-xs"
            >
              Yopish
            </button>
          </div>
        )}

        {bulkMsg && (
          <div className="mb-4 flex items-center gap-2 bg-teal-50 dark:bg-teal-900/20 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-400 px-4 py-3 rounded-xl text-sm">
            {bulkMsg}
            <button
              onClick={() => setBulkMsg("")}
              className="ml-auto underline text-xs"
            >
              Yopish
            </button>
          </div>
        )}

        {/* Search + Filters */}
        <div className="glass-card p-4 mb-4">
          <div className="flex flex-wrap gap-3 items-end">
            <div className="flex-1 min-w-[13.75rem]">
              <label className="block text-[0.625rem] uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1 font-semibold">
                Qidirish
              </label>
              <div className="relative">
                <svg
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                  placeholder="Familiya, ism yoki PINFL..."
                  className="input-field !py-2 !pl-9 !text-sm w-full"
                />
              </div>
            </div>
            <button
              onClick={handleSearch}
              className="btn-primary !py-2 text-sm"
            >
              Qidirish
            </button>
            <button
              onClick={() => setShowFilters(!showFilters)}
              className={`btn-secondary !py-2 text-sm flex items-center gap-1.5 ${showFilters ? "ring-2 ring-primary-300 dark:ring-primary-600" : ""}`}
            >
              <svg
                className="w-4 h-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
                />
              </svg>
              Filterlar
              {activeFilterCount > 0 && (
                <span className="inline-flex items-center justify-center w-5 h-5 text-[0.625rem] font-bold bg-primary-500 text-white rounded-full">
                  {activeFilterCount}
                </span>
              )}
            </button>
            {hasFilters && (
              <button
                onClick={resetFilters}
                className="btn-secondary !py-2 text-sm"
              >
                Tozalash
              </button>
            )}
            {/* Bulk amallar va hisobot — faqat test tanlanganda ko'rinadi */}
            {testSelected && (
              <div className="flex flex-wrap items-center gap-2">
                <PermissionGate permission={PERM.STUDENT_FETCH_GTSP}>
                  <TonalButton
                    tone="teal"
                    onClick={handleBulkGtsp}
                    disabled={bulkGtspLoading || loading || !hasResults}
                    title={
                      hasResults
                        ? `Filtrlangan ${data?.total ?? 0} ta talabgorning rasmini GTSP'dan qayta yuklash`
                        : "Filtr bo'yicha talabgor topilmadi"
                    }
                    icon={bulkGtspLoading ? <Spinner /> : <UpdateIcon />}
                  >
                    {bulkGtspLoading ? "Yuklanmoqda..." : "Rasm"}
                  </TonalButton>
                </PermissionGate>
                <PermissionGate permission={PERM.STUDENT_UPDATE}>
                  <TonalButton
                    tone="indigo"
                    onClick={openReassign}
                    disabled={loading || !hasResults}
                    title={
                      hasResults
                        ? `Filtrlangan ${data?.total ?? 0} ta talabgorni boshqa binoga biriktirish`
                        : "Filtr bo'yicha talabgor topilmadi"
                    }
                    icon={<UpdateIcon />}
                  >
                    Bino
                  </TonalButton>
                </PermissionGate>
                <TonalButton
                  tone="primary"
                  onClick={openGenderReport}
                  disabled={!dateRangeReady}
                  title={
                    dateRangeReady
                      ? "Viloyatlar bo'yicha erkak/ayol soni (sana va smena kesimida)"
                      : dateRangeInvalid
                        ? "Sana oralig'i noto'g'ri: «Sana (dan)» «Sana (gacha)» dan katta"
                        : "Filterlarda «Sana (dan)» va «Sana (gacha)» ni tanlang"
                  }
                  icon={<GenderIcon />}
                >
                  Gender info
                </TonalButton>
              </div>
            )}
            <div className="flex items-center gap-2">
              <PermissionGate permission={PERM.STUDENT_EXPORT_EXCEL}>
                <button
                  onClick={() => handleExport("xlsx")}
                  disabled={!!exporting || !data || data.total === 0}
                  title="Filtrlangan ro'yxatni Excel (.xlsx) qilib yuklab olish"
                  className="inline-flex items-center gap-1.5 px-4 h-11 text-sm font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 hover:bg-emerald-100 dark:hover:bg-emerald-900/30 rounded-full transition-colors disabled:opacity-50 disabled:pointer-events-none"
                >
                  {exporting === "xlsx" ? (
                    <Spinner />
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 13h6m-6 4h6m2 4H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                  )}
                  Excel
                </button>
              </PermissionGate>
              <PermissionGate permission={PERM.STUDENT_EXPORT_PDF}>
                <button
                  onClick={() => handleExport("pdf")}
                  disabled={!!exporting || !data || data.total === 0}
                  title="Filtrlangan ro'yxatni PDF qilib yuklab olish"
                  className="inline-flex items-center gap-1.5 px-4 h-11 text-sm font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-900/20 hover:bg-rose-100 dark:hover:bg-rose-900/30 rounded-full transition-colors disabled:opacity-50 disabled:pointer-events-none"
                >
                  {exporting === "pdf" ? (
                    <Spinner />
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 13h6m-6 3h4" />
                    </svg>
                  )}
                  PDF
                </button>
              </PermissionGate>
            </div>
            {data && (
              <span className="text-xs text-gray-400 dark:text-slate-500 ml-auto self-center">
                Jami:{" "}
                <span className="font-semibold text-gray-600 dark:text-slate-300">
                  {data.total}
                </span>{" "}
                ta
              </span>
            )}
          </div>

          {showFilters && (
            <div className="mt-4 pt-4 border-t border-gray-100 dark:border-slate-700">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                <FilterSelect
                  label="Test"
                  value={filterTestId}
                  onChange={(v) => {
                    setFilterTestId(v);
                    setPage(1);
                  }}
                  options={tests.map((t) => ({
                    value: String(t.id),
                    label: t.name,
                  }))}
                />
                {!isRegionScoped && (
                  <FilterSelect
                    label="Viloyat"
                    value={filterRegionId}
                    onChange={(v) => {
                      setFilterRegionId(v);
                      // Viloyat o'zgardi — eski bino tanlovi unga tegishli bo'lmasligi mumkin
                      setFilterZoneId("");
                      setPage(1);
                    }}
                    options={regions
                      .filter((r) => r.is_active)
                      .map((r) => ({
                        value: String(r.id),
                        label: r.name,
                      }))}
                  />
                )}
                <FilterSelect
                  label="Bino"
                  value={filterZoneId}
                  onChange={(v) => {
                    setFilterZoneId(v);
                    setPage(1);
                  }}
                  options={zones
                    .filter((z) =>
                      z.is_active &&
                      (isRegionScoped
                        ? z.region_id === user?.region_id
                        : !filterRegionId ||
                          z.region_id === Number(filterRegionId)),
                    )
                    .map((z) => ({
                      value: String(z.id),
                      label: z.name,
                    }))}
                />
                <FilterSelect
                  label="Smena"
                  value={filterSmenaId}
                  onChange={(v) => {
                    setFilterSmenaId(v);
                    setPage(1);
                  }}
                  options={smenas.map((s) => ({
                    value: String(s.id),
                    label: s.name,
                  }))}
                />
                <FilterSelect
                  label="Jinsi"
                  value={filterGenderId}
                  onChange={(v) => {
                    setFilterGenderId(v);
                    setPage(1);
                  }}
                  options={genders
                    .filter((g) => g.is_active)
                    .map((g) => ({
                      value: String(g.id),
                      label: g.name,
                    }))}
                />
                <div>
                  <label className="block text-[0.625rem] uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1 font-semibold">
                    Guruh
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={filterGrN}
                    onChange={(e) => {
                      setFilterGrN(e.target.value);
                      // Aniq guruh va kesma birga ishlatilmaydi — kesmani tozalaymiz
                      if (e.target.value) {
                        setFilterGrFrom("");
                        setFilterGrTo("");
                      }
                      setPage(1);
                    }}
                    placeholder="Raqam"
                    className="input-field !py-1.5 !text-sm w-full"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[0.625rem] uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1 font-semibold">
                    Range guruh
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      value={filterGrFrom}
                      onChange={(e) => {
                        setFilterGrFrom(e.target.value);
                        // Kesma tanlandi — aniq guruh filtri bekor qilinadi
                        if (e.target.value) setFilterGrN("");
                        setPage(1);
                      }}
                      placeholder="dan"
                      aria-label="Range guruh: boshlang'ich guruh"
                      className="input-field !py-1.5 !text-sm w-full"
                    />
                    <span className="text-gray-400 dark:text-slate-500 select-none">
                      &ndash;
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={filterGrTo}
                      onChange={(e) => {
                        setFilterGrTo(e.target.value);
                        if (e.target.value) setFilterGrN("");
                        setPage(1);
                      }}
                      placeholder="gacha"
                      aria-label="Range guruh: oxirgi guruh"
                      className="input-field !py-1.5 !text-sm w-full"
                    />
                  </div>
                  {grRangeInvalid ? (
                    <p className="mt-1 text-[0.625rem] text-red-500 dark:text-red-400">
                      Boshlang'ich guruh oxirgisidan katta &mdash; kesma
                      qo'llanmadi
                    </p>
                  ) : (
                    <p className="mt-1 text-[0.625rem] text-gray-400 dark:text-slate-500">
                      Ikkala chegara ham kiradi (masalan 1&ndash;34)
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-[0.625rem] uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1 font-semibold">
                    Sana (dan)
                  </label>
                  <input
                    type="date"
                    value={filterDateFrom}
                    onChange={(e) => {
                      setFilterDateFrom(e.target.value);
                      setPage(1);
                    }}
                    className="input-field !py-1.5 !text-sm w-full"
                  />
                </div>
                <div>
                  <label className="block text-[0.625rem] uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1 font-semibold">
                    Sana (gacha)
                  </label>
                  <input
                    type="date"
                    value={filterDateTo}
                    onChange={(e) => {
                      setFilterDateTo(e.target.value);
                      setPage(1);
                    }}
                    className="input-field !py-1.5 !text-sm w-full"
                  />
                </div>
                <FilterSelect
                  label="Kirgan"
                  value={filterEntered}
                  onChange={(v) => {
                    setFilterEntered(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "true", label: "Ha" },
                    { value: "false", label: "Yo'q" },
                  ]}
                />
                <FilterSelect
                  label="Cheating"
                  value={filterCheating}
                  onChange={(v) => {
                    setFilterCheating(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "true", label: "Ha" },
                    { value: "false", label: "Yo'q" },
                  ]}
                />
                <FilterSelect
                  label="Qora ro'yxat"
                  value={filterBlacklist}
                  onChange={(v) => {
                    setFilterBlacklist(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "true", label: "Ha" },
                    { value: "false", label: "Yo'q" },
                  ]}
                />
                <FilterSelect
                  label="Yuz (Face)"
                  value={filterFace}
                  onChange={(v) => {
                    setFilterFace(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "true", label: "Ha" },
                    { value: "false", label: "Yo'q" },
                  ]}
                />
                <FilterSelect
                  label="Rasm (Image)"
                  value={filterImage}
                  onChange={(v) => {
                    setFilterImage(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "true", label: "Ha" },
                    { value: "false", label: "Yo'q" },
                  ]}
                />
                <FilterSelect
                  label="Tayyor (Ready)"
                  value={filterReady}
                  onChange={(v) => {
                    setFilterReady(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "true", label: "Ha" },
                    { value: "false", label: "Yo'q" },
                  ]}
                />
                <FilterSelect
                  label="Ariza (Applied)"
                  value={filterApplied}
                  onChange={(v) => {
                    setFilterApplied(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "true", label: "Ha" },
                    { value: "false", label: "Yo'q" },
                  ]}
                />
                <FilterSelect
                  label="Hududi o'zgargan"
                  value={filterChangedZone}
                  onChange={(v) => {
                    setFilterChangedZone(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "true", label: "Ha" },
                    { value: "false", label: "Yo'q" },
                  ]}
                />
                <FilterSelect
                  label="JShShIR bilan kirgan"
                  value={filterCert}
                  onChange={(v) => {
                    setFilterCert(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "true", label: "Ha" },
                    { value: "false", label: "Yo'q" },
                  ]}
                />
              </div>
            </div>
          )}
        </div>

        {/* Table */}
        <div className="glass-card overflow-hidden">
          {loading ? (
            <PageLoader />
          ) : !data || data.items.length === 0 ? (
            <div className="text-center py-16">
              <svg
                className="w-12 h-12 mx-auto mb-3 text-gray-300 dark:text-slate-600"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"
                />
              </svg>
              <p className="text-gray-400 dark:text-slate-500 text-sm">
                Ma'lumot topilmadi
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50/80 dark:bg-slate-800/80 border-b border-gray-200 dark:border-slate-700">
                    <TH>ID</TH>
                    <TH>Test</TH>
                    <TH compact>Sessiya</TH>
                    <TH>Viloyat</TH>
                    <TH>Familiya</TH>
                    <TH>Ism</TH>
                    <TH>Sharif</TH>
                    <TH>JShShIR</TH>
                    <TH>Sana</TH>
                    <TH>Smena</TH>
                    <TH compact>Guruh</TH>
                    {/* Belgi ustunlari ixcham: qisqa sarlavha, to'liq nomi tooltip'da —
                        jadval Full HD'da gorizontal skrollsiz sig'adi. */}
                    <TH align="center" compact title="To'lovni qaytarish arizasi — davomatga kiritilmaydi">Ariza</TH>
                    <TH align="center" compact title="Hududi o'zgargan (desktop 1x1)">Hudud</TH>
                    <TH align="center" compact title="JShShIR bilan kirgan (yuz tekshiruvisiz)">JShShIR</TH>
                    <TH align="center" compact title="Chetlatilgan">Chetl.</TH>
                    <TH align="center" compact title="Binoga kirgan">Keldi</TH>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => handleRowClick(s)}
                      className={`border-b border-gray-50 dark:border-slate-700/40 cursor-pointer transition-all duration-150 ${
                        selected?.id === s.id
                          ? "bg-primary-50/70 dark:bg-primary-900/15 shadow-[inset_3px_0_0_0] shadow-primary-500"
                          : "hover:bg-gray-50/70 dark:hover:bg-slate-800/40"
                      }`}
                    >
                      <TD className="text-gray-400 dark:text-slate-500 font-mono">
                        {s.id}
                      </TD>
                      <TD className="text-gray-600 dark:text-slate-400">
                        <span className="block max-w-[9rem] truncate 4xl:max-w-[14rem]" title={s.test_name || undefined}>
                          {s.test_name || "—"}
                        </span>
                      </TD>
                      <TD className="font-mono text-gray-500 dark:text-slate-400">
                        {s.test_session_id ?? "—"}
                      </TD>
                      <TD className="text-gray-600 dark:text-slate-400">
                        {s.region_name || "—"}
                      </TD>
                      <TD className="font-semibold text-gray-800 dark:text-slate-200">
                        {s.last_name}
                      </TD>
                      <TD className="font-medium text-gray-700 dark:text-slate-300">
                        {s.first_name}
                      </TD>
                      <TD className="text-gray-500 dark:text-slate-400">
                        {s.middle_name || "—"}
                      </TD>
                      <TD className="font-mono text-gray-500 dark:text-slate-400">
                        {s.imei || "—"}
                      </TD>
                      <TD className="text-gray-500 dark:text-slate-400 whitespace-nowrap">
                        {formatDate(s.e_date)}
                      </TD>
                      <TD className="text-gray-600 dark:text-slate-400">
                        {s.smena_name || "—"}
                      </TD>
                      <TD className="font-mono text-gray-600 dark:text-slate-400">
                        {s.gr_n || "—"}
                      </TD>
                      <TD align="center">
                        <StatusDot
                          active={s.is_applied}
                          color="amber"
                          title="Ariza"
                          hint={
                            s.is_applied
                              ? `To'lovni qaytarish arizasi — davomatga kiritilmaydi${s.desc_apply ? `\n${s.desc_apply}` : ""}`
                              : undefined
                          }
                        />
                      </TD>
                      <TD align="center">
                        <StatusDot
                          active={s.is_changed_zone}
                          color="indigo"
                          title="Hududi o'zgargan"
                          hint={
                            s.is_changed_zone
                              ? `Hududi o'zgargan: ${s.last_zone_name || "—"} → ${s.changed_zone_name || "—"}`
                              : undefined
                          }
                        />
                      </TD>
                      <TD align="center">
                        <StatusDot
                          active={s.is_cert}
                          color="teal"
                          title="JShShIR bilan kirgan"
                          hint={s.is_cert ? CERT_HINT : undefined}
                        />
                      </TD>
                      <TD align="center">
                        <StatusDot
                          active={s.is_cheating}
                          color="orange"
                          title="Cheating"
                        />
                      </TD>
                      <TD align="center">
                        <StatusDot
                          active={s.is_entered}
                          color="green"
                          title="Kirgan"
                        />
                      </TD>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {data && (
          <Pagination
            page={data.page}
            pages={data.pages}
            onPageChange={setPage}
          />
        )}
      </div>

      {/* ===== Detail slide-out panel ===== */}
      <div
        className={`detail-panel-wrapper flex-shrink-0 ${selected ? "open" : "closed"}`}
      >
        {selected && (
          <div className="w-full lg:w-[28.75rem] animate-slide-in-right" key={selected.id}>
            {/* lg+: sticky — uzun karta viewport'dan oshsa ichida skroll bo'ladi */}
            <div className="glass-card overflow-hidden lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto">
              {/* Header with photo */}
              <div className="relative bg-gradient-to-br from-primary-600 to-primary-700 dark:from-primary-700 dark:to-primary-800 px-6 pt-5 pb-5">
                <div className="flex items-start gap-4">
                  <div className="flex-shrink-0 detail-photo-animate">
                    {selected.ps_data?.ps_img ? (
                      <img
                        src={
                          selected.ps_data.ps_img.startsWith("data:")
                            ? selected.ps_data.ps_img
                            : `data:image/jpeg;base64,${selected.ps_data.ps_img}`
                        }
                        alt="Pasport rasmi"
                        className="w-20 h-24 rounded-xl object-cover border-2 border-white/30 shadow-lg"
                      />
                    ) : (
                      <div className="w-20 h-24 rounded-xl bg-white/10 border-2 border-white/20 flex items-center justify-center">
                        <svg
                          className="w-8 h-8 text-white/40"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={1.5}
                            d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                          />
                        </svg>
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0 detail-header-text">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono text-primary-200">
                        ID: {selected.id}
                      </span>
                      <button
                        onClick={() => setSelected(null)}
                        className="text-primary-200 hover:text-white transition-colors p-0.5"
                      >
                        <svg
                          className="w-4 h-4"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M6 18L18 6M6 6l12 12"
                          />
                        </svg>
                      </button>
                    </div>
                    <h3 className="text-lg font-bold text-white leading-tight mt-1">
                      {selected.last_name} {selected.first_name}
                    </h3>
                    {selected.middle_name && (
                      <p className="text-sm text-primary-100 mt-0.5">
                        {selected.middle_name}
                      </p>
                    )}
                    {selected.subject_name && (
                      <p
                        className="text-sm text-primary-200 mt-2 truncate"
                        title={selected.subject_name}
                      >
                        {selected.subject_name}
                      </p>
                    )}
                  </div>
                </div>
                {detailLoading && (
                  <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white/10 overflow-hidden">
                    <div className="h-full w-1/3 bg-white/50 animate-pulse rounded" />
                  </div>
                )}
              </div>

              <div className="max-h-[calc(100vh-16rem)] overflow-y-auto">
                {/* Status badges */}
                <div className="detail-section px-5 py-4 border-b border-gray-100 dark:border-slate-700">
                  <SectionLabel>Holat</SectionLabel>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <Badge
                      label="Qora ro'yxat"
                      active={selected.is_blacklist}
                      on="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                    />
                    <Badge
                      label="Cheating"
                      active={selected.is_cheating}
                      on="bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400"
                    />
                    <Badge
                      label="Kirgan"
                      active={selected.is_entered}
                      on="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400"
                    />
                    <Badge
                      label="Tayyor"
                      active={selected.is_ready}
                      on="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400"
                    />
                    <Badge
                      label="Yuz"
                      active={selected.is_face}
                      on="bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400"
                    />
                    <Badge
                      label="Rasm"
                      active={selected.is_image}
                      on="bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-400"
                    />
                    <Badge
                      label="Ariza"
                      active={selected.is_applied}
                      on="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
                    />
                    <Badge
                      label="Hududi o'zgargan"
                      active={selected.is_changed_zone}
                      on="bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300"
                    />
                    <Badge
                      label="JShShIR bilan kirgan"
                      active={selected.is_cert}
                      on="bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300"
                    />
                  </div>
                  {selected.is_cert && (
                    <div className="mt-3 px-3 py-2 bg-teal-50 dark:bg-teal-900/15 border border-teal-200 dark:border-teal-800/40 rounded-lg">
                      <p className="text-[0.625rem] uppercase tracking-wider text-teal-600 dark:text-teal-400 font-semibold mb-1">
                        JShShIR bilan kirgan
                      </p>
                      <p className="text-xs text-teal-900 dark:text-teal-200 break-words">
                        {CERT_HINT}
                      </p>
                    </div>
                  )}
                  {selected.is_changed_zone && (
                    <div className="mt-3 px-3 py-2 bg-indigo-50 dark:bg-indigo-900/15 border border-indigo-200 dark:border-indigo-800/40 rounded-lg space-y-1">
                      <p className="text-[0.625rem] uppercase tracking-wider text-indigo-600 dark:text-indigo-400 font-semibold">
                        Hudud o'zgarishi (desktop 1x1)
                      </p>
                      <p className="text-xs text-indigo-900 dark:text-indigo-200 break-words">
                        <span className="text-indigo-500 dark:text-indigo-400">
                          Oldingi:
                        </span>{" "}
                        {selected.last_zone_name || "—"}
                      </p>
                      <p className="text-xs text-indigo-900 dark:text-indigo-200 break-words">
                        <span className="text-indigo-500 dark:text-indigo-400">
                          Yangi:
                        </span>{" "}
                        {selected.changed_zone_name || "—"}
                      </p>
                    </div>
                  )}
                  {selected.is_applied && (
                    <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 dark:border-amber-800/40 dark:bg-amber-900/15">
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <p className="text-[0.625rem] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                          To'lovni qaytarish arizasi
                        </p>
                        <span className="shrink-0 rounded-md bg-amber-200/70 px-1.5 py-0.5 text-[0.625rem] font-semibold text-amber-900 dark:bg-amber-800/50 dark:text-amber-200">
                          Davomatga kiritilmaydi
                        </span>
                      </div>
                      <ApplyDescView desc={selected.desc_apply} />
                    </div>
                  )}
                </div>

                {/* Personal */}
                <div className="detail-section px-5 py-4 border-b border-gray-100 dark:border-slate-700">
                  <SectionLabel>Shaxsiy ma'lumotlar</SectionLabel>
                  <div className="mt-2.5 space-y-2">
                    <DetailRow label="Familiya" value={selected.last_name} />
                    <DetailRow label="Ism" value={selected.first_name} />
                    <DetailRow
                      label="Otasining ismi"
                      value={selected.middle_name}
                    />
                    <DetailRow
                      label="PINFL (IMEI)"
                      value={selected.imei}
                      mono
                    />
                  </div>
                </div>

                {/* Test info */}
                <div className="detail-section px-5 py-4 border-b border-gray-100 dark:border-slate-700">
                  <SectionLabel>Test ma'lumotlari</SectionLabel>
                  <div className="mt-2.5 space-y-2">
                    <DetailRow label="Test" value={selected.test_name} />
                    <DetailRow
                      label="Sessiya ID"
                      value={
                        selected.test_session_id
                          ? String(selected.test_session_id)
                          : null
                      }
                      mono
                    />
                    <DetailRow label="Smena" value={selected.smena_name} />
                    <DetailRow label="Viloyat" value={selected.region_name} />
                    <DetailRow label="Bino" value={selected.zone_name} />
                    <DetailRow
                      label="Test sanasi"
                      value={formatDate(selected.e_date)}
                    />
                    <DetailRow
                      label="Guruh / Joy"
                      value={`${selected.gr_n || "—"} / ${selected.sp_n || "—"}`}
                      mono
                    />
                    <DetailRow
                      label="S-kod"
                      value={selected.s_code ? String(selected.s_code) : null}
                      mono
                    />
                    <DetailRow label="Fan" value={selected.subject_name} />
                    {selected.lang_id > 0 && (
                      <DetailRow
                        label="Til / Daraja"
                        value={`${selected.lang_id} / ${selected.level_id}`}
                        mono
                      />
                    )}
                  </div>
                </div>

                {/* Passport data */}
                <div className="detail-section px-5 py-4 border-b border-gray-100 dark:border-slate-700">
                  <SectionLabel>Pasport ma'lumotlari</SectionLabel>
                  {selected.ps_data ? (
                    <div className="mt-2.5 space-y-2">
                      <DetailRow
                        label="Seriya"
                        value={selected.ps_data.ps_ser}
                        mono
                        bold
                      />
                      <DetailRow
                        label="Raqam"
                        value={selected.ps_data.ps_num}
                        mono
                        bold
                      />
                      <DetailRow
                        label="Telefon"
                        value={selected.ps_data.phone}
                      />
                      <DetailRow
                        label="Jinsi"
                        value={selected.ps_data.gender_name}
                      />
                      <div className="mt-2.5">
                        <p className="text-xs text-gray-400 dark:text-slate-500 mb-1">
                          Embedding
                        </p>
                        {selected.ps_data.embedding ? (
                          <>
                            <div className="bg-gray-50 dark:bg-slate-800 rounded-lg px-3 py-2 max-h-16 overflow-hidden relative">
                              <p className="text-[0.625rem] font-mono text-gray-500 dark:text-slate-400 leading-tight break-all line-clamp-3">
                                [
                                {selected.ps_data.embedding.length > 200
                                  ? selected.ps_data.embedding.slice(0, 200) +
                                    "..."
                                  : selected.ps_data.embedding}
                                ]
                              </p>
                              <div className="absolute bottom-0 left-0 right-0 h-4 bg-gradient-to-t from-gray-50 dark:from-slate-800 to-transparent" />
                            </div>
                            <p className="text-[0.625rem] text-gray-400 dark:text-slate-500 mt-1">
                              {selected.ps_data.embedding.split(",").length}{" "}
                              o'lcham
                            </p>
                          </>
                        ) : (
                          <span className="text-sm text-gray-400 dark:text-slate-500 italic">
                            Yo'q
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-400 dark:text-slate-500 italic mt-2.5">
                      Pasport ma'lumotlari mavjud emas
                    </p>
                  )}
                </div>

                {/* Actions */}
                <div className="detail-section px-5 py-4 flex gap-2">
                  <PermissionGate permission={PERM.STUDENT_FETCH_GTSP}>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        setFetchingGtsp(true);
                        try {
                          const updated = await fetchGtspImageApi(selected.id);
                          setSelected(updated);
                          // Ro'yxatni ham yangilash
                          setData((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  items: prev.items.map((s) =>
                                    s.id === updated.id
                                      ? { ...s, ...updated }
                                      : s,
                                  ),
                                }
                              : prev,
                          );
                        } catch (err) {
                          alert(extractErrorMessage(err));
                        } finally {
                          setFetchingGtsp(false);
                        }
                      }}
                      disabled={fetchingGtsp}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-medium text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-900/20 hover:bg-teal-100 dark:hover:bg-teal-900/30 rounded-lg transition-colors disabled:opacity-50"
                    >
                      <svg
                        className="w-4 h-4"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                        />
                      </svg>
                      {fetchingGtsp ? "Yuklanmoqda..." : "GTSP rasm"}
                    </button>
                  </PermissionGate>
                  <PermissionGate permission={PERM.STUDENT_UPDATE}>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openEdit(selected);
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-medium text-primary-700 dark:text-primary-400 bg-primary-50 dark:bg-primary-900/20 hover:bg-primary-100 dark:hover:bg-primary-900/30 rounded-lg transition-colors"
                    >
                      <svg
                        className="w-4 h-4"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                        />
                      </svg>
                      Tahrirlash
                    </button>
                  </PermissionGate>
                  <PermissionGate permission={PERM.STUDENT_DELETE}>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        confirmDelete(
                          selected.id,
                          `${selected.last_name} ${selected.first_name}`,
                        );
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 hover:bg-red-100 dark:hover:bg-red-900/30 rounded-lg transition-colors"
                    >
                      <svg
                        className="w-4 h-4"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                        />
                      </svg>
                      O'chirish
                    </button>
                  </PermissionGate>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ===== Delete Confirmation Modal ===== */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-black/40 dark:bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="p-6 text-center">
              <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center">
                <svg
                  className="w-7 h-7 text-red-600 dark:text-red-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                  />
                </svg>
              </div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
                Talabgorni o'chirish
              </h3>
              <p className="text-sm text-gray-500 dark:text-slate-400">
                <span className="font-semibold text-gray-700 dark:text-slate-300">
                  {deleteTarget.name}
                </span>{" "}
                talabgorini va unga tegishli barcha ma'lumotlarni (pasport,
                loglar) o'chirmoqchimisiz?
              </p>
              <p className="text-xs text-red-500 dark:text-red-400 mt-2">
                Bu amalni qaytarib bo'lmaydi!
              </p>
            </div>
            <div className="px-6 py-4 bg-gray-50 dark:bg-slate-700/50 flex justify-end gap-3">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-4 py-2 text-sm font-medium text-gray-600 dark:text-slate-400 hover:text-gray-800 dark:hover:text-white transition-colors"
              >
                Bekor qilish
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors disabled:opacity-50"
              >
                {deleting ? "O'chirilmoqda..." : "Ha, o'chirish"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== Bino o'zgartirish (bulk reassign) Modal ===== */}
      {showReassignModal && (
        <div className="fixed inset-0 bg-black/40 dark:bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-5 border-b border-gray-200 dark:border-slate-700 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                Binoni o'zgartirish
              </h3>
              <button
                onClick={() => setShowReassignModal(false)}
                disabled={reassigning}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-slate-300 disabled:opacity-50"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>
            <div className="px-6 py-5">
              <p className="text-sm text-gray-500 dark:text-slate-400 mb-4">
                Filtrlangan{" "}
                <span className="font-semibold text-gray-700 dark:text-slate-300">
                  {data?.total ?? 0}
                </span>{" "}
                ta talabgor tanlangan binoga biriktiriladi.
              </p>

              {reassignError && (
                <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-xl text-sm">
                  {reassignError}
                </div>
              )}

              <div className="space-y-4">
                <ModalField label="Viloyat (Region)">
                  <Md3Select
                    value={reassignRegionId}
                    onChange={(v) => {
                      setReassignRegionId(v);
                      setReassignZoneId("");
                    }}
                    options={regions
                      .filter(
                        (r) =>
                          r.is_active &&
                          (!isRegionScoped || r.id === user?.region_id),
                      )
                      .map((r) => ({
                        value: String(r.id),
                        label: r.name,
                      }))}
                    placeholder="Tanlang..."
                    ariaLabel="Viloyat (Region)"
                    disabled={isRegionScoped}
                  />
                </ModalField>
                <ModalField label="Yangi bino (Zone) *">
                  <Md3Select
                    value={reassignZoneId}
                    onChange={setReassignZoneId}
                    options={reassignZones
                      .filter((z) => z.is_active)
                      .map((z) => ({
                        value: String(z.id),
                        label: z.name,
                      }))}
                    placeholder={
                      reassignZonesLoading
                        ? "Yuklanmoqda..."
                        : reassignRegionId
                          ? "Tanlang..."
                          : "Avval viloyatni tanlang"
                    }
                    disabled={!reassignRegionId || reassignZonesLoading}
                    ariaLabel="Yangi bino (Zone)"
                  />
                </ModalField>
              </div>

              <p className="text-xs text-amber-600 dark:text-amber-400 mt-4">
                Diqqat: bu amal filtrlangan barcha talabgorlarning binosini
                o'zgartiradi.
              </p>
            </div>
            <div className="px-6 py-4 bg-gray-50 dark:bg-slate-700/50 flex justify-end gap-3">
              <button
                onClick={() => setShowReassignModal(false)}
                disabled={reassigning}
                className="px-4 py-2 text-sm font-medium text-gray-600 dark:text-slate-400 hover:text-gray-800 dark:hover:text-white transition-colors disabled:opacity-50"
              >
                Bekor qilish
              </button>
              <button
                onClick={handleReassignZone}
                disabled={reassigning || !reassignZoneId}
                className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors disabled:opacity-50"
              >
                {reassigning ? "Biriktirilmoqda..." : "Biriktirish"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== Gender info (jins bo'yicha hisobot) ===== */}
      {genderReport && (
        <GenderReportModal
          params={genderReport.params}
          extraFilterCount={genderReport.extraFilterCount}
          onClose={closeGenderReport}
        />
      )}

      {/* ===== Create/Edit Modal ===== */}
      {showModal && (
        <div className="fixed inset-0 bg-black/40 dark:bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
            <div className="px-6 py-5 border-b border-gray-200 dark:border-slate-700 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                {editId ? "Studentni tahrirlash" : "Yangi student"}
              </h3>
              <button
                onClick={() => setShowModal(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-slate-300"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>
            <div className="px-6 py-5 overflow-y-auto">
              {formError && (
                <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-xl text-sm">
                  {formError}
                </div>
              )}

              {/* Basic fields */}
              <p className="text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider mb-3">
                Asosiy ma'lumotlar
              </p>
              <div className="grid grid-cols-2 gap-4">
                <ModalField label="Familiya *">
                  <input
                    type="text"
                    value={form.last_name}
                    onChange={(e) => setField("last_name", e.target.value)}
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="Ism *">
                  <input
                    type="text"
                    value={form.first_name}
                    onChange={(e) => setField("first_name", e.target.value)}
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="Otasining ismi">
                  <input
                    type="text"
                    value={form.middle_name || ""}
                    onChange={(e) => setField("middle_name", e.target.value)}
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="IMEI (PINFL)">
                  <input
                    type="text"
                    value={form.imei || ""}
                    onChange={(e) => setField("imei", e.target.value)}
                    className="input-field w-full"
                  />
                </ModalField>

                {/* Region → Zone cascade */}
                <ModalField label="Viloyat (Region)">
                  <Md3Select
                    value={modalRegionId}
                    onChange={(v) => {
                      setModalRegionId(v);
                      setField("zone_id", 0);
                    }}
                    options={regions.map((r) => ({
                      value: String(r.id),
                      label: r.name,
                    }))}
                    placeholder="Tanlang..."
                    ariaLabel="Viloyat (Region)"
                  />
                </ModalField>
                <ModalField label="Bino (Zone)">
                  <Md3Select
                    value={form.zone_id ? String(form.zone_id) : ""}
                    onChange={(v) => setField("zone_id", Number(v))}
                    options={modalZones.map((z) => ({
                      value: String(z.id),
                      label: z.name,
                    }))}
                    placeholder={
                      modalZonesLoading
                        ? "Yuklanmoqda..."
                        : modalRegionId
                          ? "Tanlang..."
                          : "Avval viloyatni tanlang"
                    }
                    disabled={!modalRegionId || modalZonesLoading}
                    ariaLabel="Bino (Zone)"
                  />
                </ModalField>

                <ModalField label="Test sessiya">
                  <Md3Select
                    value={modalTestSessionId}
                    onChange={(v) => {
                      setModalTestSessionId(v);
                      setField("session_smena_id", 0);
                    }}
                    options={testSessions.map((ts) => ({
                      value: String(ts.id),
                      label: `${ts.name} (${ts.test?.name || "—"})`,
                    }))}
                    placeholder="Tanlang..."
                    ariaLabel="Test sessiya"
                  />
                </ModalField>
                <ModalField label="Sessiya smena">
                  <Md3Select
                    value={
                      form.session_smena_id ? String(form.session_smena_id) : ""
                    }
                    onChange={(v) =>
                      setField("session_smena_id", Number(v))
                    }
                    options={
                      modalTestSessionId
                        ? (testSessions
                            .find((ts) => ts.id === Number(modalTestSessionId))
                            ?.smenas.map((sm) => ({
                              value: String(sm.id),
                              label: `${sm.smena?.name || `Smena #${sm.number}`} — ${sm.day}`,
                            })) ?? [])
                        : []
                    }
                    placeholder={
                      modalTestSessionId
                        ? "Tanlang..."
                        : "Avval sessiyani tanlang"
                    }
                    disabled={!modalTestSessionId}
                    ariaLabel="Sessiya smena"
                  />
                </ModalField>
                <ModalField label="Test sanasi">
                  <input
                    type="date"
                    value={form.e_date}
                    onChange={(e) => setField("e_date", e.target.value)}
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="Fan nomi">
                  <input
                    type="text"
                    value={form.subject_name || ""}
                    onChange={(e) => setField("subject_name", e.target.value)}
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="Guruh raqami">
                  <input
                    type="number"
                    value={form.gr_n}
                    onChange={(e) => setField("gr_n", Number(e.target.value))}
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="Joy raqami">
                  <input
                    type="number"
                    value={form.sp_n}
                    onChange={(e) => setField("sp_n", Number(e.target.value))}
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="S-kod">
                  <input
                    type="number"
                    value={form.s_code}
                    onChange={(e) => setField("s_code", Number(e.target.value))}
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="Fan ID">
                  <input
                    type="number"
                    value={form.subject_id}
                    onChange={(e) =>
                      setField("subject_id", Number(e.target.value))
                    }
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="Til ID">
                  <input
                    type="number"
                    value={form.lang_id}
                    onChange={(e) =>
                      setField("lang_id", Number(e.target.value))
                    }
                    className="input-field w-full"
                  />
                </ModalField>
                <ModalField label="Daraja ID">
                  <input
                    type="number"
                    value={form.level_id}
                    onChange={(e) =>
                      setField("level_id", Number(e.target.value))
                    }
                    className="input-field w-full"
                  />
                </ModalField>
              </div>

              {/* Boolean flags — only for edit mode */}
              {editId && (
                <>
                  <p className="text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider mt-6 mb-3">
                    Holat bayroqlari
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <ToggleField
                      label="Tayyor (Ready)"
                      checked={!!form.is_ready}
                      onChange={(v) => setField("is_ready", v)}
                    />
                    <ToggleField
                      label="Yuz (Face)"
                      checked={!!form.is_face}
                      onChange={(v) => setField("is_face", v)}
                    />
                    <ToggleField
                      label="Rasm (Image)"
                      checked={!!form.is_image}
                      onChange={(v) => setField("is_image", v)}
                    />
                    <ToggleField
                      label="Cheating"
                      checked={!!form.is_cheating}
                      onChange={(v) => setField("is_cheating", v)}
                      color="orange"
                    />
                    <ToggleField
                      label="Qora ro'yxat"
                      checked={!!form.is_blacklist}
                      onChange={(v) => setField("is_blacklist", v)}
                      color="red"
                    />
                    <ToggleField
                      label="Kirgan (Entered)"
                      checked={!!form.is_entered}
                      onChange={(v) => setField("is_entered", v)}
                      color="green"
                    />
                    <ToggleField
                      label="Ariza (Applied)"
                      checked={!!form.is_applied}
                      onChange={(v) => setField("is_applied", v)}
                      color="orange"
                    />
                  </div>
                  <div className="mt-3">
                    <ModalField label="Ariza izohi (Desc apply)">
                      <textarea
                        value={form.desc_apply || ""}
                        onChange={(e) => setField("desc_apply", e.target.value)}
                        placeholder="Arizaga oid izoh kiriting..."
                        rows={2}
                        maxLength={255}
                        className="input-field w-full resize-y"
                      />
                      <p className="text-[0.625rem] text-gray-400 dark:text-slate-500 mt-1">
                        {(form.desc_apply || "").length}/255
                      </p>
                    </ModalField>
                  </div>

                  <p className="text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider mt-6 mb-3">
                    Hudud o'zgarishi
                  </p>
                  <ToggleField
                    label="Hududi o'zgargan (desktop 1x1)"
                    checked={!!form.is_changed_zone}
                    onChange={setChangedZoneFlag}
                    color="indigo"
                  />
                  <div className="grid grid-cols-2 gap-4 mt-3">
                    <ModalField label="Oldingi (asl) bino">
                      <Md3Select
                        value={form.last_zone ? String(form.last_zone) : ""}
                        onChange={(v) => setField("last_zone", Number(v) || 0)}
                        options={allZoneOptions}
                        placeholder={
                          form.is_changed_zone ? "Tanlang..." : "—"
                        }
                        disabled={!form.is_changed_zone}
                        clearable
                        ariaLabel="Oldingi (asl) bino"
                      />
                    </ModalField>
                    <ModalField label="Yangi (ko'chirilgan) bino">
                      <Md3Select
                        value={form.changed_zone ? String(form.changed_zone) : ""}
                        onChange={(v) =>
                          setField("changed_zone", Number(v) || 0)
                        }
                        options={allZoneOptions}
                        placeholder={
                          form.is_changed_zone ? "Tanlang..." : "—"
                        }
                        disabled={!form.is_changed_zone}
                        clearable
                        ariaLabel="Yangi (ko'chirilgan) bino"
                      />
                    </ModalField>
                  </div>
                  <p className="text-[0.6875rem] text-gray-400 dark:text-slate-500 mt-2">
                    Desktop'dagi «Hududni o'zgartirish» bu maydonlarni o'zi
                    yozadi. Bayroq o'chirilsa oldingi va yangi bino
                    tozalanadi; joriy bino, smena va guruh esa yuqoridagi
                    maydonlarda alohida o'zgartiriladi.
                  </p>
                </>
              )}

              {/* PS Data — only for edit mode */}
              {editId && (
                <>
                  <p className="text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider mt-6 mb-3">
                    Pasport ma'lumotlari
                  </p>
                  <div className="grid grid-cols-2 gap-4">
                    <ModalField label="Pasport seriyasi">
                      <input
                        type="text"
                        value={form.ps_ser || ""}
                        onChange={(e) => setField("ps_ser", e.target.value)}
                        placeholder="AA"
                        maxLength={5}
                        className="input-field w-full"
                      />
                    </ModalField>
                    <ModalField label="Pasport raqami">
                      <input
                        type="text"
                        value={form.ps_num || ""}
                        onChange={(e) => setField("ps_num", e.target.value)}
                        placeholder="1234567"
                        maxLength={10}
                        className="input-field w-full"
                      />
                    </ModalField>
                    <ModalField label="Telefon raqami">
                      <input
                        type="text"
                        value={form.ps_phone || ""}
                        onChange={(e) => setField("ps_phone", e.target.value)}
                        placeholder="+998901234567"
                        maxLength={13}
                        className="input-field w-full"
                      />
                    </ModalField>
                  </div>
                  <div className="mt-4 space-y-4">
                    <ModalField label="Rasm (Base64)">
                      <textarea
                        value={form.ps_img || ""}
                        onChange={(e) => setField("ps_img", e.target.value)}
                        placeholder="data:image/jpeg;base64,..."
                        rows={3}
                        className="input-field w-full font-mono text-[0.6875rem] resize-y"
                      />
                      {form.ps_img && (
                        <div className="mt-2 flex items-center gap-3">
                          <img
                            src={
                              form.ps_img.startsWith("data:")
                                ? form.ps_img
                                : `data:image/jpeg;base64,${form.ps_img}`
                            }
                            alt="Preview"
                            className="w-12 h-14 rounded-lg object-cover border border-gray-200 dark:border-slate-600"
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display =
                                "none";
                            }}
                          />
                          <span className="text-[0.625rem] text-gray-400 dark:text-slate-500">
                            {(form.ps_img.length / 1024).toFixed(1)} KB
                          </span>
                        </div>
                      )}
                    </ModalField>
                    <ModalField label="Embedding">
                      <textarea
                        value={form.ps_embedding || ""}
                        onChange={(e) =>
                          setField("ps_embedding", e.target.value)
                        }
                        placeholder="0.0123, -0.0456, ..."
                        rows={3}
                        className="input-field w-full font-mono text-[0.6875rem] resize-y"
                      />
                      {form.ps_embedding && (
                        <p className="text-[0.625rem] text-gray-400 dark:text-slate-500 mt-1">
                          {form.ps_embedding.split(",").length} o'lcham
                        </p>
                      )}
                    </ModalField>
                  </div>
                </>
              )}
            </div>
            <div className="px-6 py-4 border-t border-gray-200 dark:border-slate-700 flex justify-end gap-3">
              <button
                onClick={() => setShowModal(false)}
                className="px-4 py-2 text-sm font-medium text-gray-600 dark:text-slate-400 hover:text-gray-800 dark:hover:text-white transition-colors"
              >
                Bekor qilish
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="btn-primary"
              >
                {saving ? "Saqlanmoqda..." : "Saqlash"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---- Reusable components ---- */

function Spinner() {
  return (
    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

function UpdateIcon() {
  return (
    <svg className="w-[1.125rem] h-[1.125rem]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
      />
    </svg>
  );
}

function GenderIcon() {
  return (
    <svg className="w-[1.125rem] h-[1.125rem]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"
      />
    </svg>
  );
}

// Material 3 "filled tonal" tugma: konteyner rangi + mos matn, 40px balandlik.
const TONAL_TONES = {
  primary:
    "bg-primary-100 text-primary-800 hover:bg-primary-200/80 dark:bg-primary-900/40 dark:text-primary-200 dark:hover:bg-primary-900/60 focus-visible:ring-primary-400",
  teal:
    "bg-teal-100 text-teal-800 hover:bg-teal-200/80 dark:bg-teal-900/40 dark:text-teal-200 dark:hover:bg-teal-900/60 focus-visible:ring-teal-400",
  indigo:
    "bg-indigo-100 text-indigo-800 hover:bg-indigo-200/80 dark:bg-indigo-900/40 dark:text-indigo-200 dark:hover:bg-indigo-900/60 focus-visible:ring-indigo-400",
} as const;

function TonalButton({
  tone,
  icon,
  children,
  ...rest
}: {
  tone: keyof typeof TONAL_TONES;
  icon: React.ReactNode;
  children: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center gap-2 h-10 pl-4 pr-5 rounded-full text-sm font-medium tracking-[0.01em] transition-colors duration-200 hover:shadow-sm active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900 disabled:opacity-[0.38] disabled:shadow-none disabled:cursor-not-allowed disabled:active:scale-100 ${TONAL_TONES[tone]}`}
    >
      {icon}
      {children}
    </button>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div>
      <label className="block text-[0.625rem] uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1 font-semibold">
        {label}
      </label>
      <Md3Select
        value={value}
        onChange={onChange}
        options={options}
        placeholder="Barchasi"
        clearable={!!value}
        ariaLabel={label}
      />
    </div>
  );
}

function TH({
  children,
  align = "left",
  compact = false,
  title,
}: {
  children: React.ReactNode;
  align?: "left" | "center";
  /** Tor ustun (holat nuqtalari) — kichik ichki chekinish */
  compact?: boolean;
  title?: string;
}) {
  return (
    <th
      title={title}
      className={`${compact ? "px-1.5 tracking-normal 3xl:px-2" : "px-3 tracking-wider 3xl:px-4"} py-3 font-semibold text-[0.6875rem] uppercase text-gray-500 dark:text-slate-400 whitespace-nowrap ${align === "center" ? "text-center" : "text-left"} ${title ? "cursor-help" : ""}`}
    >
      {children}
    </th>
  );
}

function TD({
  children,
  className = "",
  align = "left",
}: {
  children: React.ReactNode;
  className?: string;
  align?: "left" | "center";
}) {
  return (
    <td
      className={`px-3 3xl:px-4 py-2.5 whitespace-nowrap ${align === "center" ? "text-center" : "text-left"} ${className}`}
    >
      {children}
    </td>
  );
}

// `is_cert` izohi — jadval tooltip'i va detail kartasi uchun bitta matn.
const CERT_HINT =
  "Davomatga yuz tekshiruvisiz, JShShIR bo'yicha qo'shilgan: bazadagi rasm nomzodniki emas " +
  "(ota-onasi yoki boshqa odamning rasmi). Operator nomzodni suratga olgan — surat davomat logida.";

function StatusDot({
  active,
  color,
  title,
  hint,
}: {
  active: boolean;
  color: string;
  title?: string;
  /** To'liq tooltip matni — berilsa "title: Ha/Yo'q" o'rniga ko'rsatiladi. */
  hint?: string;
}) {
  const colors: Record<string, string> = {
    orange: "bg-orange-500",
    green: "bg-emerald-500",
    indigo: "bg-indigo-500",
    teal: "bg-teal-500",
    amber: "bg-amber-500",
  };
  return (
    <span
      className={`inline-block w-2.5 h-2.5 rounded-full transition-colors ${active ? colors[color] || "bg-gray-500" : "bg-gray-200 dark:bg-slate-700"}`}
      title={hint ?? (title ? `${title}: ${active ? "Ha" : "Yo'q"}` : undefined)}
    />
  );
}

function Badge({
  label,
  active,
  on,
}: {
  label: string;
  active: boolean;
  on: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium ${active ? on : "bg-gray-50 text-gray-400 dark:bg-slate-700/50 dark:text-slate-500"}`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${active ? "bg-current" : "bg-gray-300 dark:bg-slate-500"}`}
      />
      {label}
    </span>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs uppercase tracking-wider font-semibold text-gray-400 dark:text-slate-500">
      {children}
    </p>
  );
}

function DetailRow({
  label,
  value,
  mono,
  bold,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
  bold?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <span className="text-xs text-gray-400 dark:text-slate-500 flex-shrink-0">
        {label}
      </span>
      <span
        className={`text-sm text-right truncate max-w-[13.75rem] ${bold ? "font-bold text-gray-900 dark:text-white" : "font-medium text-gray-700 dark:text-slate-300"} ${mono ? "font-mono" : ""}`}
        title={value || undefined}
      >
        {value || "—"}
      </span>
    </div>
  );
}

function ModalField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-gray-700 dark:text-slate-300 mb-1">
        {label}
      </label>
      {children}
    </div>
  );
}

function ToggleField({
  label,
  checked,
  onChange,
  color = "primary",
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  color?: "primary" | "red" | "orange" | "green" | "indigo";
}) {
  const colorMap: Record<string, string> = {
    primary: "bg-primary-500",
    red: "bg-red-500",
    orange: "bg-orange-500",
    green: "bg-emerald-500",
    indigo: "bg-indigo-500",
  };
  return (
    <label className="flex items-center gap-2.5 cursor-pointer p-2 rounded-lg hover:bg-gray-50 dark:hover:bg-slate-700/30 transition-colors">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ${checked ? colorMap[color] : "bg-gray-200 dark:bg-slate-600"}`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform duration-200 ${checked ? "translate-x-4" : "translate-x-0"}`}
        />
      </button>
      <span className="text-xs font-medium text-gray-700 dark:text-slate-300">
        {label}
      </span>
    </label>
  );
}
