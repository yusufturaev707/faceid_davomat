"""«Arizalarni biriktirish» — holat va natija (`services/applications_sync.py`)."""

from typing import Literal

from pydantic import BaseModel, Field


class ApplicationsSource(BaseModel):
    test_key: str
    test_name: str | None = None
    # Test turida arizalar API'si bormi (CEFR/MS/MS-PEDU)
    supported: bool
    # URL .env da bor va `/index` dan `/cancel-task-items` yasaldi
    configured: bool
    env_name: str | None = None
    # supported/configured bo'lmasa — sababi
    message: str = ""


class ApplicationsSyncDay(BaseModel):
    day: str
    status: Literal["pending", "processing", "completed", "error"] = "pending"
    message: str = ""
    pages_done: int = 0
    pages_total: int = 0
    api_total: int = Field(0, description="API `_meta.totalCount`")
    received: int = Field(0, description="API'dan kelgan qatorlar")
    applications: int = Field(0, description="Noyob task_id lar")
    applied_new: int = Field(0, description="Yangi arizali deb belgilangan nomzodlar")
    updated: int = Field(0, description="Arizali edi — matni (holati) yangilandi")
    unchanged: int = Field(0, description="Arizali edi — o'zgarish yo'q")
    entered: int = Field(0, description="Allaqachon kirgan — tegilmadi")
    not_found: int = Field(0, description="Sessiyaning shu kunida bunday task_id yo'q")


class ApplicationsSyncTotals(BaseModel):
    api_total: int = 0
    received: int = 0
    applications: int = 0
    applied_new: int = 0
    updated: int = 0
    unchanged: int = 0
    entered: int = 0
    not_found: int = 0


class ApplicationEnteredItem(BaseModel):
    student_id: int
    fio: str
    imei: str | None = None
    task_id: int
    day: str
    desc: str


class ApplicationNotFoundItem(BaseModel):
    task_id: int
    day: str
    desc: str


class ApplicationsSyncState(BaseModel):
    source: ApplicationsSource
    # Sessiyada talabgorlar bor (yuklab olingan) — biriktirish faqat shundan keyin
    students_loaded: bool = False
    # Talabgorlar hozir yuklanmoqda — tugaguncha biriktirib bo'lmaydi
    students_loading: bool = False
    # Tugma faol bo'lsinmi (sabab yo'q va jarayon ketmayapti)
    can_run: bool = False
    # Biriktirib bo'lmasa — foydalanuvchiga ko'rsatiladigan sabab
    blocked_reason: str = ""
    status: Literal["idle", "queued", "processing", "completed", "error"] = "idle"
    message: str = ""
    triggered_by: str | None = None
    queued_at: str | None = None
    started_at: str | None = None
    finished_at: str | None = None
    current_day: str | None = None
    days: list[ApplicationsSyncDay] = []
    totals: ApplicationsSyncTotals = ApplicationsSyncTotals()
    # Yakunda: sessiyadagi jami arizali nomzodlar (qo'lda belgilanganlar ham)
    applied_total: int | None = None
    entered_items: list[ApplicationEnteredItem] = []
    not_found_items: list[ApplicationNotFoundItem] = []
