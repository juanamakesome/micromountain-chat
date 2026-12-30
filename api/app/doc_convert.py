"""Document import/export converters (Word, Excel, CSV, PDF, Markdown, text)."""

from __future__ import annotations

import csv
import io
import re
import zipfile
from collections.abc import Callable
from datetime import date, datetime
from pathlib import Path
from typing import Literal

DocKind = Literal["doc", "sheet", "design"]
ExportFormat = Literal["docx", "pdf", "xlsx", "csv", "md", "txt", "json"]
ImageResolver = Callable[[str], Path | None]
ImageSaver = Callable[[bytes, str], str | None]

DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

MAX_DOC_IMPORT_CHARS = 250_000
MAX_SHEET_ROWS = 5_000
MAX_SHEET_COLS = 100
MAX_OFFICE_UNCOMPRESSED_BYTES = 100 * 1024 * 1024  # 100 MB decompression bomb guard


def validate_zip_uncompressed_size(
    data: bytes, max_bytes: int = MAX_OFFICE_UNCOMPRESSED_BYTES
) -> None:
    """Reject ZIP-based archives (.docx, .xlsx, .zip) whose uncompressed size exceeds max_bytes."""
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        total = 0
        for info in zf.infolist():
            total += max(0, info.file_size)
            if total > max_bytes:
                raise ValueError(
                    f"Archive uncompressed size exceeds {max_bytes // (1024 * 1024)} MB limit"
                )

# Replace common typographic Unicode punctuation so core PDF fonts render crisply everywhere
_PDF_CHAR_MAP = str.maketrans(
    {
        "\u2018": "'",
        "\u2019": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2013": "-",
        "\u2014": "--",
        "\u2026": "...",
        "\u2022": "*",
        "\u00a0": " ",
        "\u200b": "",
        "\u2192": "->",
        "\u2190": "<-",
        "\u2713": "[x]",
        "\u2714": "[x]",
        "\u2610": "[ ]",
        "\u2611": "[x]",
    }
)


def _pdf_safe(text: str) -> str:
    cleaned = text.translate(_PDF_CHAR_MAP)
    return cleaned.encode("latin-1", errors="replace").decode("latin-1")


def detect_document_kind(filename: str, content_type: str = "") -> DocKind:
    ext = Path(filename).suffix.lower()
    ct = content_type.lower()
    sheet_mimes = {XLSX_MIME, "text/csv", "text/tab-separated-values"}
    if ext in {".xlsx", ".csv", ".tsv"} or ct in sheet_mimes:
        return "sheet"
    return "doc"


def parse_csv_rows(content: str) -> list[list[str]]:
    if not content.strip():
        return []
    reader = csv.reader(io.StringIO(content))
    rows = [list(r) for r in reader]
    return rows[:MAX_SHEET_ROWS]


def rows_to_csv(rows: list[list[str]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    for row in rows[:MAX_SHEET_ROWS]:
        writer.writerow(row[:MAX_SHEET_COLS])
    return buf.getvalue().rstrip("\n")


def _format_cell_value(val: object) -> str:
    if val is None:
        return ""
    if isinstance(val, datetime):
        if val.hour == 0 and val.minute == 0 and val.second == 0:
            return val.strftime("%Y-%m-%d")
        return val.strftime("%Y-%m-%d %H:%M")
    if isinstance(val, date):
        return val.strftime("%Y-%m-%d")
    if isinstance(val, bool):
        return "TRUE" if val else "FALSE"
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    return str(val)


def _trim_empty_grid(rows: list[list[str]]) -> list[list[str]]:
    while rows and all(c.strip() == "" for c in rows[-1]):
        rows.pop()
    if not rows:
        return []
    max_col = 0
    for row in rows:
        for idx, cell in enumerate(row):
            if cell.strip() != "":
                max_col = max(max_col, idx + 1)
    if max_col == 0:
        return []
    return [row[:max_col] + [""] * max(0, max_col - len(row)) for row in rows]


def parse_xlsx_to_csv(data: bytes) -> str:
    from openpyxl import load_workbook

    validate_zip_uncompressed_size(data)
    wb = load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    try:
        chosen = None
        for ws in wb.worksheets:
            for row in ws.iter_rows(max_row=25, max_col=MAX_SHEET_COLS, values_only=True):
                if any(v is not None and str(v).strip() != "" for v in row):
                    chosen = ws
                    break
            if chosen is not None:
                break
        if chosen is None and wb.worksheets:
            chosen = wb.worksheets[0]
        if chosen is None:
            return ""

        rows: list[list[str]] = []
        for idx, raw_row in enumerate(
            chosen.iter_rows(max_row=MAX_SHEET_ROWS, max_col=MAX_SHEET_COLS, values_only=True)
        ):
            if idx >= MAX_SHEET_ROWS:
                break
            rows.append([_format_cell_value(v) for v in raw_row])
        cleaned = _trim_empty_grid(rows)
        return rows_to_csv(cleaned)[:MAX_DOC_IMPORT_CHARS]
    finally:
        wb.close()


def parse_xlsx_to_markdown(data: bytes, max_chars: int = 50_000) -> str:
    """Extract all non-empty sheets of an Excel workbook as readable text for chat context."""
    from openpyxl import load_workbook

    validate_zip_uncompressed_size(data)
    wb = load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    parts: list[str] = []
    try:
        for ws in wb.worksheets:
            rows: list[list[str]] = []
            for raw_row in ws.iter_rows(max_row=500, max_col=50, values_only=True):
                rows.append([_format_cell_value(v) for v in raw_row])
            cleaned = _trim_empty_grid(rows)
            if not cleaned:
                continue
            csv_text = rows_to_csv(cleaned)
            parts.append(f"## Sheet: {ws.title}\n```csv\n{csv_text}\n```")
    finally:
        wb.close()

    return "\n\n".join(parts).strip()[:max_chars]


def _docx_paragraph_to_markdown(paragraph) -> str:
    style_name = (paragraph.style.name if paragraph.style else "") or ""
    style_lower = style_name.lower()

    # Build inline markdown from runs
    pieces: list[str] = []
    for run in paragraph.runs:
        text = run.text or ""
        if not text:
            continue
        if run.bold and run.italic:
            pieces.append(f"***{text}***")
        elif run.bold:
            pieces.append(f"**{text}**")
        elif run.italic:
            pieces.append(f"*{text}*")
        else:
            pieces.append(text)
    line = "".join(pieces).strip()
    if not line:
        line = (paragraph.text or "").strip()
    if not line:
        return ""

    if style_lower == "title":
        return f"# {line}"
    heading_match = re.match(r"heading\s*(\d)", style_lower)
    if heading_match:
        level = min(4, max(1, int(heading_match.group(1))))
        clean = re.sub(r"^\*+|\*+$", "", line).strip()
        return f"{'#' * level} {clean}"
    if "list bullet" in style_lower or "bullet" in style_lower:
        return f"- {line}"
    if "list number" in style_lower:
        return f"1. {line}"
    if "quote" in style_lower:
        return f"> {line}"
    return line


def _docx_table_to_markdown(table) -> str:
    rows: list[list[str]] = []
    for row in table.rows:
        cells = [re.sub(r"\s+", " ", (c.text or "").strip()).replace("|", "\\|") for c in row.cells]
        rows.append(cells)
    if not rows:
        return ""
    col_count = max(len(r) for r in rows)
    if col_count == 0:
        return ""
    padded = [r + [""] * (col_count - len(r)) for r in rows]
    header = "| " + " | ".join(padded[0]) + " |"
    sep = "| " + " | ".join("---" for _ in range(col_count)) + " |"
    body = ["| " + " | ".join(r) + " |" for r in padded[1:]]
    return "\n".join([header, sep, *body])


def _docx_paragraph_images(doc, paragraph, image_saver: ImageSaver | None) -> list[str]:
    if not image_saver:
        return []
    out: list[str] = []
    blips = paragraph._element.xpath(".//*[local-name()='blip']")
    for blip in blips:
        rid = None
        for k, v in blip.attrib.items():
            if k.endswith("}embed") or k == "embed":
                rid = v
                break
        if not rid or rid not in doc.part.related_parts:
            continue
        part = doc.part.related_parts[rid]
        blob = getattr(part, "blob", None)
        if not blob:
            continue
        ct = getattr(part, "content_type", "image/png") or "image/png"
        ext = "jpg" if "jpeg" in ct or "jpg" in ct else ("webp" if "webp" in ct else "png")
        file_id = image_saver(blob, ext)
        if file_id:
            out.append(f"![Embedded image](/api/files/{file_id})")
    return out


def parse_docx_to_markdown(
    data: bytes,
    max_chars: int = MAX_DOC_IMPORT_CHARS,
    image_saver: ImageSaver | None = None,
) -> str:
    from docx import Document
    from docx.oxml.table import CT_Tbl

    validate_zip_uncompressed_size(data)
    from docx.oxml.text.paragraph import CT_P
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    doc = Document(io.BytesIO(data))
    blocks: list[str] = []

    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            para = Paragraph(child, doc)
            md = _docx_paragraph_to_markdown(para)
            if md:
                blocks.append(md)
            for img_md in _docx_paragraph_images(doc, para, image_saver):
                blocks.append(img_md)
        elif isinstance(child, CT_Tbl):
            md = _docx_table_to_markdown(Table(child, doc))
            if md:
                blocks.append(md)

    return "\n\n".join(blocks).strip()[:max_chars]


def parse_pdf_to_markdown(data: bytes, max_chars: int = MAX_DOC_IMPORT_CHARS) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    parts = [page.extract_text() or "" for page in reader.pages]
    text = "\n\n".join(p.strip() for p in parts if p.strip()).strip()
    return text[:max_chars]


def parse_tsv_to_csv(text: str) -> str:
    reader = csv.reader(io.StringIO(text), delimiter="\t")
    rows = [list(r) for r in reader][:MAX_SHEET_ROWS]
    return rows_to_csv(_trim_empty_grid(rows))


def import_bytes_to_document(
    filename: str,
    content_type: str,
    data: bytes,
    image_saver: ImageSaver | None = None,
) -> tuple[DocKind, str]:
    ext = Path(filename).suffix.lower()
    ct = (content_type or "").lower()

    if ext == ".docx" or ct == DOCX_MIME:
        return "doc", parse_docx_to_markdown(data, image_saver=image_saver)
    if ext == ".xlsx" or ct == XLSX_MIME:
        return "sheet", parse_xlsx_to_csv(data)
    if ext == ".pdf" or ct == "application/pdf":
        return "doc", parse_pdf_to_markdown(data)
    if ext == ".tsv" or ct == "text/tab-separated-values":
        return "sheet", parse_tsv_to_csv(data.decode("utf-8", errors="replace"))
    if ext == ".csv" or ct == "text/csv":
        text = data.decode("utf-8", errors="replace").strip()
        rows = _trim_empty_grid(parse_csv_rows(text))
        return "sheet", rows_to_csv(rows)[:MAX_DOC_IMPORT_CHARS]

    text = data.decode("utf-8", errors="replace").strip()
    return "doc", text[:MAX_DOC_IMPORT_CHARS]


# ---------------------------------------------------------------------------
# Markdown block & inline parser for crisp DOCX and PDF generation
# ---------------------------------------------------------------------------

_INLINE_RE = re.compile(
    r"(\*\*\*[^*\n]+?\*\*\*|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|`[^`\n]+?`|\[[^\]]+\]\([^)]+\))"
)


def _split_inline_tokens(text: str) -> list[tuple[str, str]]:
    """Return list of (style, text) where style is plain|bold|italic|bold_italic|code."""
    tokens: list[tuple[str, str]] = []
    pos = 0
    for m in _INLINE_RE.finditer(text):
        if m.start() > pos:
            tokens.append(("plain", text[pos : m.start()]))
        tok = m.group(0)
        if tok.startswith("***") and tok.endswith("***"):
            tokens.append(("bold_italic", tok[3:-3]))
        elif tok.startswith("**") and tok.endswith("**"):
            tokens.append(("bold", tok[2:-2]))
        elif tok.startswith("*") and tok.endswith("*"):
            tokens.append(("italic", tok[1:-1]))
        elif tok.startswith("`") and tok.endswith("`"):
            tokens.append(("code", tok[1:-1]))
        elif tok.startswith("["):
            label_end = tok.find("]")
            tokens.append(("plain", tok[1:label_end]))
        pos = m.end()
    if pos < len(text):
        tokens.append(("plain", text[pos:]))
    return tokens or [("plain", text)]


def _parse_md_table_row(line: str) -> list[str]:
    stripped = line.strip()
    if stripped.startswith("|"):
        stripped = stripped[1:]
    if stripped.endswith("|"):
        stripped = stripped[:-1]
    return [c.strip() for c in stripped.split("|")]


def _is_md_table_sep(line: str) -> bool:
    stripped = line.strip()
    if "|" not in stripped:
        return False
    cells = _parse_md_table_row(stripped)
    return bool(cells) and all(re.match(r"^:?-{2,}:?$", c.strip()) for c in cells)


def _parse_markdown_blocks(content: str) -> list[dict]:
    """Parse Markdown into structured blocks (heading, paragraph, list, quote, code, hr, table)."""
    lines = content.splitlines()
    blocks: list[dict] = []
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i]
        stripped = line.strip()

        if not stripped:
            i += 1
            continue

        # Fenced code block
        if stripped.startswith("```"):
            code_lines: list[str] = []
            i += 1
            while i < n and not lines[i].strip().startswith("```"):
                code_lines.append(lines[i])
                i += 1
            if i < n:
                i += 1
            blocks.append({"type": "code", "text": "\n".join(code_lines)})
            continue

        # Horizontal rule
        if re.match(r"^([-*_])\1{2,}$", stripped):
            blocks.append({"type": "hr"})
            i += 1
            continue

        # Standalone Markdown image: ![alt](/api/files/{id})
        img_match = re.match(r"^!\[([^\]]*)\]\(([^)\s]+)\)\s*$", stripped)
        if img_match:
            alt = img_match.group(1).strip()
            url = img_match.group(2).strip()
            fid_match = re.search(r"/api/files/([a-f0-9-]{8,64})", url, re.IGNORECASE)
            blocks.append(
                {
                    "type": "image",
                    "alt": alt,
                    "url": url,
                    "file_id": fid_match.group(1) if fid_match else None,
                }
            )
            i += 1
            continue

        # Heading
        h_match = re.match(r"^(#{1,4})\s+(.*)$", stripped)
        if h_match:
            blocks.append(
                {
                    "type": "heading",
                    "level": len(h_match.group(1)),
                    "text": h_match.group(2).strip(),
                }
            )
            i += 1
            continue

        # Markdown pipe table
        if "|" in stripped and i + 1 < n and _is_md_table_sep(lines[i + 1]):
            header = _parse_md_table_row(stripped)
            i += 2
            rows = [header]
            while i < n and "|" in lines[i].strip() and lines[i].strip():
                rows.append(_parse_md_table_row(lines[i]))
                i += 1
            col_count = max(len(r) for r in rows)
            norm = [r + [""] * (col_count - len(r)) for r in rows]
            blocks.append({"type": "table", "rows": norm})
            continue

        # Bullet list item
        b_match = re.match(r"^[-*+]\s+(.*)$", stripped)
        if b_match:
            blocks.append({"type": "bullet", "text": b_match.group(1).strip()})
            i += 1
            continue

        # Numbered list item
        n_match = re.match(r"^(\d+)[.)]\s+(.*)$", stripped)
        if n_match:
            blocks.append(
                {"type": "numbered", "num": n_match.group(1), "text": n_match.group(2).strip()}
            )
            i += 1
            continue

        # Blockquote
        if stripped.startswith(">"):
            q_lines: list[str] = []
            while i < n and lines[i].strip().startswith(">"):
                q_lines.append(lines[i].strip().lstrip(">").strip())
                i += 1
            blocks.append({"type": "quote", "text": " ".join(q_lines)})
            continue

        # Paragraph (join contiguous plain lines)
        p_lines = [stripped]
        i += 1
        while i < n:
            nxt = lines[i].strip()
            if (
                not nxt
                or nxt.startswith("#")
                or nxt.startswith("```")
                or nxt.startswith(">")
                or re.match(r"^!\[[^\]]*\]\([^)\s]+\)\s*$", nxt)
                or re.match(r"^[-*+]\s+", nxt)
                or re.match(r"^\d+[.)]\s+", nxt)
                or re.match(r"^([-*_])\1{2,}$", nxt)
                or ("|" in nxt and i + 1 < n and _is_md_table_sep(lines[i + 1]))
            ):
                break
            p_lines.append(nxt)
            i += 1
        blocks.append({"type": "paragraph", "text": " ".join(p_lines)})

    return blocks


def _add_docx_inline_runs(paragraph, text: str) -> None:
    from docx.shared import Pt

    for style, chunk in _split_inline_tokens(text):
        run = paragraph.add_run(chunk)
        if style == "bold":
            run.bold = True
        elif style == "italic":
            run.italic = True
        elif style == "bold_italic":
            run.bold = True
            run.italic = True
        elif style == "code":
            run.font.name = "Courier New"
            run.font.size = Pt(9.5)


def _add_docx_table(doc, rows: list[list[str]]) -> None:
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Pt

    if not rows:
        return
    col_count = max(len(r) for r in rows)
    if col_count == 0:
        return

    table = doc.add_table(rows=len(rows), cols=col_count)
    table.style = "Table Grid"
    for r_idx, row_vals in enumerate(rows):
        for c_idx in range(col_count):
            val = row_vals[c_idx] if c_idx < len(row_vals) else ""
            cell = table.cell(r_idx, c_idx)
            cell.text = ""
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            if r_idx == 0:
                run = p.add_run(val)
                run.bold = True
                run.font.size = Pt(10)
                tcPr = cell._tc.get_or_add_tcPr()
                shd = OxmlElement("w:shd")
                shd.set(qn("w:fill"), "EDEAE6")
                tcPr.append(shd)
            else:
                _add_docx_inline_runs(p, val)
                for run in p.runs:
                    run.font.size = Pt(10)


def _fit_image_inches(img_path: Path, max_w: float = 5.6, max_h: float = 5.8) -> float:
    try:
        from PIL import Image

        with Image.open(img_path) as im:
            w, h = im.size
        if w <= 0 or h <= 0:
            return max_w
        dpi = 96.0
        nat_w = w / dpi
        nat_h = h / dpi
        scale = min(1.0, max_w / nat_w, max_h / nat_h)
        # Don't render tiny thumbnails too small; aim at least 2.8" if source >= 300px
        out_w = nat_w * scale
        if w >= 300:
            out_w = max(min(max_w, 3.6), out_w)
            if out_w * (h / w) > max_h:
                out_w = max_h * (w / h)
        return max(1.2, min(max_w, out_w))
    except Exception:
        return min(max_w, 4.5)


def export_to_docx(
    title: str,
    content: str,
    kind: DocKind,
    image_resolver: ImageResolver | None = None,
) -> bytes:
    from docx import Document
    from docx.shared import Inches, Pt, RGBColor

    doc = Document()
    for section in doc.sections:
        section.top_margin = Inches(0.85)
        section.bottom_margin = Inches(0.85)
        section.left_margin = Inches(0.9)
        section.right_margin = Inches(0.9)

    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)
    normal.font.color.rgb = RGBColor(0x22, 0x22, 0x26)

    if kind == "sheet":
        doc.add_heading(title or "Spreadsheet", level=1)
        rows = parse_csv_rows(content)
        if rows:
            _add_docx_table(doc, rows)
        else:
            doc.add_paragraph("(Empty spreadsheet)")
    else:
        blocks = _parse_markdown_blocks(content)
        has_h1 = any(b["type"] == "heading" and b["level"] == 1 for b in blocks[:2])
        if title and not has_h1:
            doc.add_heading(title, level=1)

        for block in blocks:
            btype = block["type"]
            if btype == "heading":
                doc.add_heading(block["text"], level=min(4, block["level"]))
            elif btype == "paragraph":
                p = doc.add_paragraph()
                _add_docx_inline_runs(p, block["text"])
            elif btype == "bullet":
                p = doc.add_paragraph(style="List Bullet")
                _add_docx_inline_runs(p, block["text"])
            elif btype == "numbered":
                p = doc.add_paragraph(style="List Number")
                _add_docx_inline_runs(p, block["text"])
            elif btype == "quote":
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Inches(0.35)
                run = p.add_run(block["text"])
                run.italic = True
                run.font.color.rgb = RGBColor(0x55, 0x55, 0x60)
            elif btype == "code":
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Inches(0.25)
                run = p.add_run(block["text"])
                run.font.name = "Courier New"
                run.font.size = Pt(9.5)
            elif btype == "hr":
                p = doc.add_paragraph("─" * 48)
                p.runs[0].font.color.rgb = RGBColor(0xBB, 0xBB, 0xC2)
            elif btype == "table":
                _add_docx_table(doc, block["rows"])
                doc.add_paragraph()
            elif btype == "image":
                fid = block.get("file_id")
                img_path = image_resolver(fid) if (fid and image_resolver) else None
                if img_path and img_path.is_file():
                    try:
                        width_in = _fit_image_inches(img_path)
                        doc.add_picture(str(img_path), width=Inches(width_in))
                        if block.get("alt") and block["alt"].lower() != "embedded image":
                            cap = doc.add_paragraph(block["alt"])
                            cap.runs[0].italic = True
                            cap.runs[0].font.size = Pt(9.5)
                            cap.runs[0].font.color.rgb = RGBColor(0x66, 0x66, 0x70)
                    except Exception:
                        pass
                elif block.get("alt"):
                    doc.add_paragraph(f"[Image: {block['alt']}]")

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _coerce_excel_value(raw: str) -> object:
    stripped = raw.strip()
    if not stripped:
        return ""
    if stripped.startswith("="):
        return stripped
    if re.fullmatch(r"-?\d+", stripped):
        try:
            return int(stripped)
        except ValueError:
            return raw
    if re.fullmatch(r"-?\d+\.\d+", stripped):
        try:
            return float(stripped)
        except ValueError:
            return raw
    return raw


def export_to_xlsx(title: str, content: str, kind: DocKind) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    sheet_title = re.sub(r"[\\/*?:\[\]]+", "", title or "Sheet1").strip()[:31] or "Sheet1"
    ws.title = sheet_title

    rows: list[list[str]]
    if kind == "sheet":
        rows = parse_csv_rows(content)
    else:
        blocks = _parse_markdown_blocks(content)
        tables = [b["rows"] for b in blocks if b["type"] == "table"]
        if tables:
            rows = tables[0]
        else:
            rows = [["Content"], *[[line] for line in content.splitlines() if line.strip()]]

    header_fill = PatternFill(start_color="EDE4E0", end_color="EDE4E0", fill_type="solid")
    header_font = Font(bold=True, size=11, color="2B1E24")
    body_font = Font(size=10, color="222226")
    thin = Side(border_style="thin", color="D4C8C4")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    col_widths: dict[int, int] = {}
    for r_idx, row_vals in enumerate(rows, start=1):
        for c_idx, raw_val in enumerate(row_vals, start=1):
            val = raw_val if r_idx == 1 else _coerce_excel_value(raw_val)
            cell = ws.cell(row=r_idx, column=c_idx, value=val)
            cell.border = border
            if r_idx == 1:
                cell.fill = header_fill
                cell.font = header_font
                cell.alignment = Alignment(vertical="center")
            else:
                cell.font = body_font
                cell.alignment = Alignment(vertical="center", wrap_text=True)
            col_widths[c_idx] = max(col_widths.get(c_idx, 8), min(46, len(str(raw_val)) + 4))

    for c_idx, width in col_widths.items():
        ws.column_dimensions[get_column_letter(c_idx)].width = width

    if rows:
        ws.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _strip_inline_markdown(text: str) -> str:
    return "".join(chunk for _, chunk in _split_inline_tokens(text))


def export_to_pdf(
    title: str,
    content: str,
    kind: DocKind,
    image_resolver: ImageResolver | None = None,
) -> bytes:
    from fpdf import FPDF

    rows_for_sheet = parse_csv_rows(content) if kind == "sheet" else []
    max_cols = max((len(r) for r in rows_for_sheet), default=0)
    orientation = "L" if kind == "sheet" and max_cols >= 6 else "P"

    class DocPDF(FPDF):
        def footer(self) -> None:
            self.set_y(-14)
            self.set_font("Helvetica", "", 8)
            self.set_text_color(130, 130, 140)
            self.cell(0, 8, f"Page {self.page_no()}", align="R")

    pdf = DocPDF(orientation=orientation, unit="mm", format="Letter")
    pdf.set_auto_page_break(auto=True, margin=16)
    pdf.set_margins(18, 18, 18)
    pdf.add_page()

    def write_table(rows: list[list[str]]) -> None:
        if not rows:
            return
        col_count = max(len(r) for r in rows)
        if col_count == 0:
            return
        usable_w = pdf.w - pdf.l_margin - pdf.r_margin
        # Compute proportional column widths capped cleanly
        max_lens = [4] * col_count
        for row in rows[:80]:
            for idx in range(col_count):
                val = row[idx] if idx < len(row) else ""
                max_lens[idx] = max(max_lens[idx], min(32, len(val) + 2))
        total_len = sum(max_lens) or col_count
        col_widths = [max(14.0, usable_w * (ln / total_len)) for ln in max_lens]
        scale = usable_w / sum(col_widths)
        col_widths = [w * scale for w in col_widths]

        font_size = 9 if col_count <= 6 else (8 if col_count <= 9 else 7)
        pdf.set_draw_color(205, 200, 198)
        for r_idx, row in enumerate(rows):
            is_header = r_idx == 0
            pdf.set_font("Helvetica", "B" if is_header else "", font_size)
            pdf.set_text_color(34, 34, 38)
            if is_header:
                pdf.set_fill_color(237, 231, 226)
            elif r_idx % 2 == 0:
                pdf.set_fill_color(249, 247, 245)
            else:
                pdf.set_fill_color(255, 255, 255)

            cells = [
                _pdf_safe(_strip_inline_markdown(row[c] if c < len(row) else ""))
                for c in range(col_count)
            ]
            line_h = 5.5
            # Estimate row height based on longest wrapped cell
            max_lines = 1
            for c_idx, cell_text in enumerate(cells):
                eff_w = max(6.0, col_widths[c_idx] - 2.5)
                wrapped = pdf.multi_cell(eff_w, line_h, cell_text, dry_run=True, output="LINES")
                est_lines = max(1, len(wrapped))
                max_lines = max(max_lines, est_lines)
            row_h = max_lines * line_h + 2.0

            if pdf.get_y() + row_h > pdf.h - pdf.b_margin:
                pdf.add_page()

            y_start = pdf.get_y()
            x_cur = pdf.l_margin
            for c_idx, cell_text in enumerate(cells):
                w = col_widths[c_idx]
                pdf.rect(x_cur, y_start, w, row_h, style="DF")
                pdf.set_xy(x_cur + 1.2, y_start + 1.0)
                pdf.multi_cell(w - 2.4, line_h, cell_text, border=0, align="L")
                x_cur += w
            pdf.set_xy(pdf.l_margin, y_start + row_h)
        pdf.ln(3)

    if kind == "sheet":
        pdf.set_font("Helvetica", "B", 16)
        pdf.set_text_color(34, 34, 38)
        pdf.multi_cell(0, 9, _pdf_safe(title or "Spreadsheet"))
        pdf.ln(2)
        if rows_for_sheet:
            write_table(rows_for_sheet)
        else:
            pdf.set_font("Helvetica", "I", 10)
            pdf.multi_cell(0, 6, "(Empty spreadsheet)")
    else:
        blocks = _parse_markdown_blocks(content)
        has_h1 = any(b["type"] == "heading" and b["level"] == 1 for b in blocks[:2])
        if title and not has_h1:
            pdf.set_font("Helvetica", "B", 18)
            pdf.set_text_color(34, 34, 38)
            pdf.multi_cell(0, 10, _pdf_safe(title))
            pdf.ln(2)

        heading_sizes = {1: 16, 2: 13.5, 3: 11.5, 4: 10.5}
        for block in blocks:
            btype = block["type"]
            pdf.set_x(pdf.l_margin)
            if btype == "heading":
                lvl = min(4, block["level"])
                pdf.ln(2)
                pdf.set_font("Helvetica", "B", heading_sizes[lvl])
                pdf.set_text_color(30, 30, 36)
                pdf.multi_cell(0, 7.5, _pdf_safe(_strip_inline_markdown(block["text"])))
                pdf.ln(1.5)
            elif btype == "paragraph":
                pdf.set_font("Helvetica", "", 10.5)
                pdf.set_text_color(38, 38, 44)
                pdf.multi_cell(0, 5.8, _pdf_safe(_strip_inline_markdown(block["text"])))
                pdf.ln(2.5)
            elif btype == "bullet":
                pdf.set_font("Helvetica", "", 10.5)
                pdf.set_text_color(38, 38, 44)
                pdf.set_x(pdf.l_margin + 5)
                pdf.multi_cell(
                    pdf.w - pdf.l_margin - pdf.r_margin - 5,
                    5.6,
                    _pdf_safe(f"- {_strip_inline_markdown(block['text'])}"),
                )
                pdf.ln(1)
            elif btype == "numbered":
                pdf.set_font("Helvetica", "", 10.5)
                pdf.set_text_color(38, 38, 44)
                pdf.set_x(pdf.l_margin + 5)
                pdf.multi_cell(
                    pdf.w - pdf.l_margin - pdf.r_margin - 5,
                    5.6,
                    _pdf_safe(f"{block['num']}. {_strip_inline_markdown(block['text'])}"),
                )
                pdf.ln(1)
            elif btype == "quote":
                pdf.set_font("Helvetica", "I", 10)
                pdf.set_text_color(95, 90, 98)
                pdf.set_x(pdf.l_margin + 7)
                pdf.multi_cell(
                    pdf.w - pdf.l_margin - pdf.r_margin - 7,
                    5.5,
                    _pdf_safe(_strip_inline_markdown(block["text"])),
                )
                pdf.ln(2)
            elif btype == "code":
                pdf.set_font("Courier", "", 9)
                pdf.set_text_color(45, 45, 52)
                pdf.set_fill_color(244, 243, 241)
                pdf.multi_cell(0, 4.8, _pdf_safe(block["text"]), fill=True)
                pdf.ln(2.5)
            elif btype == "hr":
                y = pdf.get_y() + 2
                pdf.set_draw_color(210, 206, 204)
                pdf.line(pdf.l_margin, y, pdf.w - pdf.r_margin, y)
                pdf.ln(5)
            elif btype == "table":
                write_table(block["rows"])
            elif btype == "image":
                fid = block.get("file_id")
                img_path = image_resolver(fid) if (fid and image_resolver) else None
                if img_path and img_path.is_file():
                    try:
                        from PIL import Image

                        with Image.open(img_path) as im:
                            iw, ih = im.size
                        usable_w = pdf.w - pdf.l_margin - pdf.r_margin
                        max_h = 115.0
                        ratio = ih / max(1, iw)
                        draw_w = min(usable_w, 130.0)
                        draw_h = draw_w * ratio
                        if draw_h > max_h:
                            draw_h = max_h
                            draw_w = draw_h / max(0.01, ratio)
                        if pdf.get_y() + draw_h + 8 > pdf.h - pdf.b_margin:
                            pdf.add_page()
                        y_pos = pdf.get_y() + 1
                        pdf.image(str(img_path), x=pdf.l_margin, y=y_pos, w=draw_w, h=draw_h)
                        pdf.set_y(y_pos + draw_h + 2.5)
                        if block.get("alt") and block["alt"].lower() != "embedded image":
                            pdf.set_font("Helvetica", "I", 8.5)
                            pdf.set_text_color(110, 105, 112)
                            pdf.multi_cell(0, 4.5, _pdf_safe(block["alt"]))
                            pdf.ln(1.5)
                    except Exception:
                        pass

    return bytes(pdf.output())


def export_document(
    *,
    title: str,
    content: str,
    kind: DocKind,
    fmt: ExportFormat,
    image_resolver: ImageResolver | None = None,
) -> tuple[bytes, str, str]:
    """Return (bytes, media_type, file_extension)."""
    if fmt == "json":
        return content.encode("utf-8"), "application/json; charset=utf-8", "json"
    if fmt == "docx":
        return (
            export_to_docx(title, content, kind, image_resolver=image_resolver),
            DOCX_MIME,
            "docx",
        )
    if fmt == "xlsx":
        return export_to_xlsx(title, content, kind), XLSX_MIME, "xlsx"
    if fmt == "pdf":
        return (
            export_to_pdf(title, content, kind, image_resolver=image_resolver),
            "application/pdf",
            "pdf",
        )
    if fmt == "csv":
        if kind == "sheet":
            out = content
        else:
            blocks = _parse_markdown_blocks(content)
            tables = [b["rows"] for b in blocks if b["type"] == "table"]
            out = rows_to_csv(tables[0]) if tables else content
        return out.encode("utf-8"), "text/csv; charset=utf-8", "csv"
    if fmt == "txt":
        plain = _strip_inline_markdown(content) if kind == "doc" else content
        return plain.encode("utf-8"), "text/plain; charset=utf-8", "txt"
    # Default: md
    if kind == "sheet":
        rows = parse_csv_rows(content)
        if rows:
            col_count = max(len(r) for r in rows)
            padded = [r + [""] * (col_count - len(r)) for r in rows]
            md_lines = [
                f"# {title}\n" if title else "",
                "| " + " | ".join(padded[0]) + " |",
                "| " + " | ".join("---" for _ in range(col_count)) + " |",
                *["| " + " | ".join(r) + " |" for r in padded[1:]],
            ]
            out = "\n".join(line for line in md_lines if line)
        else:
            out = f"# {title}\n"
        return out.encode("utf-8"), "text/markdown; charset=utf-8", "md"
    return content.encode("utf-8"), "text/markdown; charset=utf-8", "md"
