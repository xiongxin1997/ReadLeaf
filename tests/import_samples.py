"""Create local Excel fixtures for tests/import.cjs using two common XLSX writers."""
from pathlib import Path
from zipfile import ZipFile
import openpyxl
import xlsxwriter

folder = Path("tmp/import")
folder.mkdir(exist_ok=True, parents=True)
(folder / "cn.csv").write_text("英文，中文释义，音标\r\nspeed，速度，/spiːd/", encoding="gb18030")

book = openpyxl.Workbook()
page = book.active
page.append(["音标", "释义", None, "英文术语"])
page.append([None, "深度学习", None, "Deep  Learning"])
page.append([None, "旧值", None, "TERM"])
page.append(["/tɜːm/", "术语", None, "term"])
page.append([None, "=3+8", None, "formula"])
page.append([None, "中文", None, "#bad"])
book.create_sheet("第二页").append(["term", "不应导入"])
book.save(folder / "inline.xlsx")

with xlsxwriter.Workbook(folder / "shared.xlsx") as book:
    other = book.add_worksheet("忽略")
    other.write_row(0, 0, ["ignore", "跳过"])
    page = book.add_worksheet("导入")
    page.write_row(0, 0, ["word", "phonetic", "definition", "translation"])
    page.write_row(1, 0, ["signal", "/sɪgnəl/", "English definition"])
    page.write_rich_string(1, 3, "信", book.add_format({"bold": True}), "号")
    page.write_row(2, 0, ["cached", "", "", "=10+2"])

# Swap only the order of workbook entries, preserving relationship targets.
with ZipFile(folder / "shared.xlsx") as src, ZipFile(folder / "ordered.xlsx", "w") as out:
    for part in src.namelist():
        data = src.read(part)
        if part == "xl/workbook.xml":
            import re
            a, b = re.findall(b"<sheet [^>]+/>", data)
            data = data.replace(a + b, b + a)
        out.writestr(part, data)

