"""Admin statistika — «Hududi o'zgarganlar» Excel.

Desktop 1x1 «Hududni o'zgartirish» bilan boshqa binoga ko'chirilgan nomzodlar
(`students.is_changed_zone`, `services/student_zone_change.py`). Kontekst
(smena / kun / umumiy) «Kelmaganlar» eksporti bilan bir xil aniqlanadi
(`davomat_bot_absentees._resolve_smenas`), qatorlar hozirgi (yangi) hudud
bo'yicha: viloyat → bino → sana → smena → familiya.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from app.models.region import Region
from app.models.smena import Smena
from app.models.student import Student
from app.models.student_log import StudentLog
from app.models.test_session_smena import TestSessionSmena
from app.models.zone import Zone
from app.services.davomat_bot_absentees import AbsenteesError, _resolve_smenas
from app.services.xlsx_safety import text_cell

UZ_TZ = timezone(timedelta(hours=5))

# Boshqa admin eksportlari bilan bir xil yashil palitra.
_TITLE_FILL = PatternFill("solid", fgColor="1B5E20")
_META_FILL = PatternFill("solid", fgColor="2E7D32")
_HEADER_FILL = PatternFill("solid", fgColor="2E7D32")
_ZEBRA_FILL = PatternFill("solid", fgColor="E8F5E9")
_THIN = Side(style="thin", color="A5D6A7")
_THICK = Side(style="medium", color="1B5E20")
_BORDER_CELL = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)
_BORDER_HEADER = Border(left=_THIN, right=_THIN, top=_THICK, bottom=_THICK)

_YES, _NO = "Ha", "Yo'q"
_GREEN, _RED, _DIM = "2E7D32", "C62828", "757575"

# (sarlavha, kenglik, kalit, tekislash)
COLUMNS: tuple[tuple[str, int, str, str], ...] = (
    ("№", 6, "_idx", "center"),
    ("Familiya", 20, "last_name", "left"),
    ("Ism", 18, "first_name", "left"),
    ("Sharif", 22, "middle_name", "left"),
    ("JShShIR", 18, "imei", "center"),
    ("Hududi o'zgargan", 12, "is_changed_zone", "center"),
    ("Oldingi hudud", 36, "last_zone", "left"),
    ("Yangi hudud", 36, "changed_zone", "left"),
    ("Kelgan", 10, "is_entered", "center"),
    ("Chetlatilgan", 13, "is_cheating", "center"),
    ("Kelgan vaqti", 18, "last_time", "center"),
)
_BOOL_KEYS = {"is_changed_zone", "is_entered", "is_cheating"}


def _zone_label(region_name: str | None, zone_name: str | None) -> str:
    parts = [p for p in (region_name, zone_name) if p]
    return " — ".join(parts)


def _fmt_time(value: datetime | None) -> str:
    """O'zbekiston vaqti; naive qiymat UTC deb olinadi (prod Postgres UTC)."""
    if value is None:
        return ""
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(UZ_TZ).strftime("%Y-%m-%d %H:%M")


def fetch_changed_zone_rows(
    db: Session, *, session_smena_ids: list[int], allowed_region_ids: set[int]
) -> list[dict]:
    """Ko'chirilgan nomzodlar (`ix_students_changed_zone` qisman indeksi bilan).

    `StudentLog` dan faqat `last_enter_time` — selfie BYTEA'lari o'qilmaydi.
    """
    last_zone = aliased(Zone)
    last_region = aliased(Region)
    new_zone = aliased(Zone)
    new_region = aliased(Region)
    rows = db.execute(
        select(
            Student.last_name,
            Student.first_name,
            Student.middle_name,
            Student.imei,
            Student.is_changed_zone,
            Student.is_entered,
            Student.is_cheating,
            last_zone.name.label("last_zone_name"),
            last_region.name.label("last_region_name"),
            new_zone.name.label("new_zone_name"),
            new_zone.number.label("new_zone_number"),
            new_region.name.label("new_region_name"),
            new_region.number.label("new_region_number"),
            TestSessionSmena.day.label("test_day"),
            Smena.number.label("smena_number"),
            StudentLog.last_enter_time,
        )
        .select_from(Student)
        .join(TestSessionSmena, TestSessionSmena.id == Student.session_smena_id)
        .join(Smena, Smena.id == TestSessionSmena.test_smena_id)
        # Hozirgi bino = `changed_zone`; u NULL bo'lib qolsa (bino o'chirilgan)
        # ham qator yo'qolmasin — viloyat qamrovi `zone_id` bo'yicha.
        .join(Zone, Zone.id == Student.zone_id)
        .outerjoin(new_zone, new_zone.id == Student.changed_zone)
        .outerjoin(new_region, new_region.id == new_zone.region_id)
        .outerjoin(last_zone, last_zone.id == Student.last_zone)
        .outerjoin(last_region, last_region.id == last_zone.region_id)
        .outerjoin(StudentLog, StudentLog.student_id == Student.id)
        .where(
            Student.is_changed_zone.is_(True),
            Student.session_smena_id.in_(session_smena_ids),
            Zone.region_id.in_(allowed_region_ids),
        )
    ).all()

    result: list[dict] = []
    for r in rows:
        attended = bool(r.is_entered) or bool(r.is_cheating)
        result.append(
            {
                "last_name": r.last_name or "",
                "first_name": r.first_name or "",
                "middle_name": r.middle_name or "",
                "imei": r.imei or "",
                "is_changed_zone": bool(r.is_changed_zone),
                "last_zone": _zone_label(r.last_region_name, r.last_zone_name),
                "changed_zone": _zone_label(r.new_region_name, r.new_zone_name),
                "is_entered": bool(r.is_entered),
                "is_cheating": bool(r.is_cheating),
                # Davomatdan olingan nomzodda log (eski vaqt) qoladi — u
                # "kelgan vaqti" emas, shuning uchun faqat kelgan/chetlatilganda.
                "last_time": _fmt_time(r.last_enter_time) if attended else "",
                "_sort": (
                    int(r.new_region_number or 0),
                    r.new_region_name or "",
                    int(r.new_zone_number or 0),
                    r.new_zone_name or "",
                    r.test_day or date.min,
                    int(r.smena_number or 0),
                    r.last_name or "",
                    r.first_name or "",
                ),
            }
        )
    result.sort(key=lambda d: d["_sort"])
    return result


def render_changed_zone_xlsx(
    rows: list[dict], *, title: str, date_line: str, smena_line: str
) -> bytes:
    """Qatorlarni .xlsx baytlariga aylantiradi (DB'siz — test qilinadi)."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Hududi o'zgarganlar"
    n_cols = len(COLUMNS)
    last_col = get_column_letter(n_cols)

    entered = sum(1 for r in rows if r["is_entered"])
    cheating = sum(1 for r in rows if r["is_cheating"])
    absent = sum(1 for r in rows if not (r["is_entered"] or r["is_cheating"]))
    meta = [
        (title, 14, _TITLE_FILL, "FFFFFF", 30),
        (date_line, 11, _META_FILL, "FFFFFF", 22),
        (smena_line, 11, _META_FILL, "FFFFFF", 22),
        (
            f"Jami: {len(rows)} • Kelgan: {entered} • Chetlatilgan: {cheating} • "
            f"Kelmagan: {absent}",
            11,
            None,
            "1B5E20",
            20,
        ),
    ]
    for row_idx, (text, size, fill, color, height) in enumerate(meta, start=1):
        ws.merge_cells(f"A{row_idx}:{last_col}{row_idx}")
        cell = text_cell(ws.cell(row=row_idx, column=1, value=text))
        cell.font = Font(name="Calibri", size=size, bold=True, color=color)
        if fill is not None:
            cell.fill = fill
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        ws.row_dimensions[row_idx].height = height
    ws.row_dimensions[5].height = 6

    header_row = 6
    for col_idx, (label, width, _key, _align) in enumerate(COLUMNS, start=1):
        cell = ws.cell(row=header_row, column=col_idx, value=label)
        cell.font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
        cell.fill = _HEADER_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = _BORDER_HEADER
        ws.column_dimensions[get_column_letter(col_idx)].width = width
    ws.row_dimensions[header_row].height = 30

    data_start = header_row + 1
    for i, r in enumerate(rows, start=1):
        row_idx = data_start + i - 1
        for col_idx, (_label, _width, key, align) in enumerate(COLUMNS, start=1):
            if key == "_idx":
                value: object = i
            elif key in _BOOL_KEYS:
                value = _YES if r[key] else _NO
            else:
                value = r[key]
            cell = text_cell(ws.cell(row=row_idx, column=col_idx, value=value))
            font_color = None
            if key in _BOOL_KEYS:
                if key == "is_cheating":
                    font_color = _RED if r[key] else _DIM
                else:
                    font_color = _GREEN if r[key] else _RED
            cell.font = Font(
                name="Calibri", size=11, bold=font_color is not None, color=font_color
            )
            cell.border = _BORDER_CELL
            cell.alignment = Alignment(horizontal=align, vertical="center", wrap_text=True)
            if key == "imei":
                cell.number_format = "@"
            if i % 2 == 0:
                cell.fill = _ZEBRA_FILL
        ws.row_dimensions[row_idx].height = 20

    if not rows:
        ws.merge_cells(
            start_row=data_start, start_column=1, end_row=data_start, end_column=n_cols
        )
        cell = ws.cell(
            row=data_start, column=1, value="Bu kontekstda hududi o'zgargan talabgor yo'q"
        )
        cell.font = Font(name="Calibri", size=12, italic=True, color="2E75B6")
        cell.alignment = Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[data_start].height = 28

    ws.freeze_panes = ws.cell(row=data_start, column=1)
    ws.sheet_view.showGridLines = False
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0

    buffer = BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def build_changed_zone_excel(
    db: Session,
    *,
    session_id: int,
    session_smena_id: int | None = None,
    test_day: date | None = None,
    allowed_region_ids: set[int],
) -> tuple[bytes, str, int]:
    """(bytes, filename, row_count). Kontekst «Kelmaganlar» eksporti kabi."""
    if not allowed_region_ids:
        raise AbsenteesError("Viloyatlar topilmadi")
    (
        test_session,
        smena_ids,
        resolved_day,
        smena_name,
        smena_number,
        scope,
    ) = _resolve_smenas(
        db,
        session_id=session_id,
        session_smena_id=session_smena_id,
        test_day=test_day,
    )
    test_name = (test_session.test.name if test_session.test else None) or test_session.name
    rows = fetch_changed_zone_rows(
        db, session_smena_ids=smena_ids, allowed_region_ids=allowed_region_ids
    )

    day_text = resolved_day.isoformat() if resolved_day else "—"
    if scope == "total":
        title = f"HUDUDI O'ZGARGANLAR (UMUMIY) — {test_name}"
        date_line = "Sana: Barcha kunlar"
        smena_line = "Smena: Barcha smenalar"
    elif scope == "day":
        title = f"HUDUDI O'ZGARGANLAR — {test_name} • {day_text}"
        date_line = f"Test sanasi: {day_text}"
        smena_line = "Smena: Shu sanadagi barcha smenalar"
    else:
        title = f"HUDUDI O'ZGARGANLAR — {test_name}"
        date_line = f"Test sanasi: {day_text}"
        label = smena_name or "—"
        smena_line = f"Smena: #{smena_number} • {label}" if smena_number else f"Smena: {label}"

    content = render_changed_zone_xlsx(
        rows, title=title, date_line=date_line, smena_line=smena_line
    )
    if scope == "total":
        filename = "hududi_ozgarganlar_umumiy.xlsx"
    elif scope == "day":
        filename = f"hududi_ozgarganlar_{day_text}.xlsx"
    else:
        filename = f"hududi_ozgarganlar_{day_text}_smena_{smena_number or 'x'}.xlsx"
    return content, filename, len(rows)
