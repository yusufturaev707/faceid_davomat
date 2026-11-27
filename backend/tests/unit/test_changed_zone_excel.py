"""«Hududi o'zgarganlar» Excel: ustunlar, qiymatlar va formula-injection himoyasi."""

from io import BytesIO

from openpyxl import load_workbook

from app.services.changed_zone_excel import COLUMNS, render_changed_zone_xlsx

HEADER_ROW = 6


def _row(**kw):
    base = dict(
        last_name="Aliyev", first_name="Vali", middle_name="G'ani o'g'li",
        imei="12345678901234", is_changed_zone=True,
        last_zone="Samarqand — 1-bino", changed_zone="Toshkent — 3-bino",
        is_entered=True, is_cheating=False, last_time="2026-11-27 09:15",
    )
    base.update(kw)
    return base


def _sheet(rows):
    content = render_changed_zone_xlsx(
        rows, title="HUDUDI O'ZGARGANLAR — Test", date_line="Test sanasi: 2026-11-27",
        smena_line="Smena: #1 • Ertalab",
    )
    return load_workbook(BytesIO(content)).active


def test_requested_columns_in_order():
    ws = _sheet([_row()])
    headers = [ws.cell(row=HEADER_ROW, column=i).value for i in range(1, len(COLUMNS) + 1)]
    assert headers == [
        "№", "Familiya", "Ism", "Sharif", "JShShIR", "Hududi o'zgargan",
        "Oldingi hudud", "Yangi hudud", "Kelgan", "Chetlatilgan", "Kelgan vaqti",
    ]


def test_values_and_booleans():
    ws = _sheet([_row(), _row(imei="00000000000001", is_entered=False, last_time="")])
    first = [ws.cell(row=HEADER_ROW + 1, column=i).value for i in range(1, len(COLUMNS) + 1)]
    assert first == [
        1, "Aliyev", "Vali", "G'ani o'g'li", "12345678901234", "Ha",
        "Samarqand — 1-bino", "Toshkent — 3-bino", "Ha", "Yo'q", "2026-11-27 09:15",
    ]
    # Bosh nolli JShShIR son bo'lib qolmaydi.
    assert ws.cell(row=HEADER_ROW + 2, column=5).value == "00000000000001"
    assert ws.cell(row=HEADER_ROW + 2, column=9).value == "Yo'q"
    assert "Jami: 2 • Kelgan: 1 • Chetlatilgan: 0 • Kelmagan: 1" == ws["A4"].value


def test_formula_like_names_are_not_formulas():
    ws = _sheet([_row(last_name="=HYPERLINK(\"x\")")])
    cell = ws.cell(row=HEADER_ROW + 1, column=2)
    assert cell.data_type == "s"


def test_empty_context_has_hint_row():
    ws = _sheet([])
    assert "hududi o'zgargan talabgor yo'q" in ws.cell(row=HEADER_ROW + 1, column=1).value
