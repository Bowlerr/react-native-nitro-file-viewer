#!/usr/bin/env python3
"""Generate the redistributable Writer/Word fidelity fixture."""

from __future__ import annotations

import argparse
from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor, Twips


def set_font(run, name: str, size: float, color: str = "000000", bold: bool = False) -> None:
    run.font.name = name
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = RGBColor.from_string(color)
    fonts = run._element.get_or_add_rPr().get_or_add_rFonts()
    fonts.set(qn("w:ascii"), name)
    fonts.set(qn("w:hAnsi"), name)
    fonts.set(qn("w:eastAsia"), name)
    fonts.set(qn("w:cs"), name)


def configure_style(style, *, size: float, color: str, before: float, after: float, line: float) -> None:
    style.font.name = "Calibri"
    style.font.size = Pt(size)
    style.font.color.rgb = RGBColor.from_string(color)
    style._element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:ascii"), "Calibri")
    style._element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:hAnsi"), "Calibri")
    style.paragraph_format.space_before = Pt(before)
    style.paragraph_format.space_after = Pt(after)
    style.paragraph_format.line_spacing = line


def add_page_field(paragraph) -> None:
    paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run = paragraph.add_run("Page ")
    set_font(run, "Calibri", 9, "666666")
    field = OxmlElement("w:fldSimple")
    field.set(qn("w:instr"), "PAGE")
    paragraph._p.append(field)


def ensure_child(parent, tag: str):
    child = parent.find(qn(tag))
    if child is None:
        child = OxmlElement(tag)
        parent.append(child)
    return child


def set_width(parent, tag: str, width: int) -> None:
    element = ensure_child(parent, tag)
    element.set(qn("w:type"), "dxa")
    element.set(qn("w:w"), str(width))


def apply_table_geometry(table, widths: list[int]) -> None:
    """Apply the compact-reference preset's exact 9360-DXA table geometry."""

    if sum(widths) != 9360:
        raise ValueError("fixture table widths must total 9360 DXA")
    table.autofit = False
    properties = table._tbl.tblPr
    set_width(properties, "w:tblW", 9360)
    indent = ensure_child(properties, "w:tblInd")
    indent.set(qn("w:type"), "dxa")
    indent.set(qn("w:w"), "120")
    layout = ensure_child(properties, "w:tblLayout")
    layout.set(qn("w:type"), "fixed")

    grid = table._tbl.tblGrid
    for child in list(grid):
        grid.remove(child)
    for width in widths:
        column = OxmlElement("w:gridCol")
        column.set(qn("w:w"), str(width))
        grid.append(column)

    for index, width in enumerate(widths):
        table.columns[index].width = Twips(width)
    for row in table.rows:
        row.height = None
        for index, cell in enumerate(row.cells):
            width = widths[index]
            cell.width = Twips(width)
            properties = cell._tc.get_or_add_tcPr()
            set_width(properties, "w:tcW", width)
            margins = ensure_child(properties, "w:tcMar")
            for side, value in (("top", 80), ("bottom", 80), ("start", 120), ("end", 120)):
                margin = ensure_child(margins, f"w:{side}")
                margin.set(qn("w:w"), str(value))
                margin.set(qn("w:type"), "dxa")


def build(output: Path) -> None:
    document = Document()
    section = document.sections[0]
    section.page_width = Inches(8.5)
    section.page_height = Inches(11)
    section.top_margin = Inches(1)
    section.right_margin = Inches(1)
    section.bottom_margin = Inches(1)
    section.left_margin = Inches(1)
    section.header_distance = Inches(0.492)
    section.footer_distance = Inches(0.492)

    configure_style(document.styles["Normal"], size=11, color="000000", before=0, after=6, line=1.25)
    configure_style(document.styles["Heading 1"], size=16, color="2E74B5", before=18, after=10, line=1.0)
    configure_style(document.styles["Heading 2"], size=13, color="2E74B5", before=14, after=7, line=1.0)
    configure_style(document.styles["Heading 3"], size=12, color="1F4D78", before=10, after=5, line=1.0)

    title = document.add_paragraph()
    title.paragraph_format.space_after = Pt(8)
    title_run = title.add_run("Nitro File Viewer document fixture")
    set_font(title_run, "Calibri", 26, "0B2545", True)

    subtitle = document.add_paragraph()
    subtitle.paragraph_format.space_after = Pt(16)
    subtitle_run = subtitle.add_run("Deterministic content for offline rendering, navigation, and password tests")
    set_font(subtitle_run, "Calibri", 11, "555555")

    document.add_paragraph("Typography and inline formatting", style="Heading 1")
    paragraph = document.add_paragraph()
    paragraph.add_run("This paragraph contains ")
    bold = paragraph.add_run("bold")
    bold.bold = True
    paragraph.add_run(", ")
    italic = paragraph.add_run("italic")
    italic.italic = True
    paragraph.add_run(", and ")
    underline = paragraph.add_run("underlined")
    underline.underline = True
    paragraph.add_run(" text. It must remain readable without changing the source file.")

    multilingual = document.add_paragraph()
    latin_greek = multilingual.add_run("Unicode coverage: café — Ελληνικά")
    set_font(latin_greek, "Calibri", 11)
    arabic = multilingual.add_run(" — العربية")
    set_font(arabic, "Geeza Pro", 11)
    devanagari = multilingual.add_run(" — हिन्दी.")
    set_font(devanagari, "Kohinoor Devanagari", 11)

    document.add_paragraph("Structured table", style="Heading 2")
    table = document.add_table(rows=1, cols=4)
    table.style = "Table Grid"
    values = [
        ["Item", "Quantity", "Unit price", "Total"],
        ["Alpha", "2", "$12.50", "$25.00"],
        ["Beta", "3", "$8.00", "$24.00"],
        ["Gamma", "1", "$51.00", "$51.00"],
    ]
    for row_index, values_row in enumerate(values):
        row = table.rows[0] if row_index == 0 else table.add_row()
        for column_index, value in enumerate(values_row):
            cell = row.cells[column_index]
            cell.text = value
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            cell.paragraphs[0].alignment = (
                WD_ALIGN_PARAGRAPH.LEFT if column_index == 0 else WD_ALIGN_PARAGRAPH.CENTER
            )
            for run in cell.paragraphs[0].runs:
                set_font(run, "Calibri", 10, "000000", row_index == 0)
            if row_index == 0:
                shading = OxmlElement("w:shd")
                shading.set(qn("w:fill"), "E8EEF5")
                cell._tc.get_or_add_tcPr().append(shading)
    apply_table_geometry(table, [2700, 1800, 2340, 2520])

    document.add_page_break()
    document.add_paragraph("Second page navigation target", style="Heading 1")
    document.add_paragraph(
        "Search marker: NFV-SECOND-PAGE. This page makes page-count and go-to-page "
        "behavior observable while keeping the fixture small."
    )
    document.add_paragraph("Read-only expectation", style="Heading 2")
    document.add_paragraph(
        "Opening and closing this fixture must never mutate its bytes. Editing, macros, "
        "external updates, and network access are outside the viewer contract."
    )

    add_page_field(section.footer.paragraphs[0])
    output.parent.mkdir(parents=True, exist_ok=True)
    document.save(output)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.output.resolve())


if __name__ == "__main__":
    main()
