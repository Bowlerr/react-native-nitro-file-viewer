#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import {
  Presentation,
  PresentationFile,
  layers,
  text,
} from "@oai/artifact-tool";

const output = path.resolve(process.argv[2]);
const previewDirectory = path.resolve(process.argv[3]);
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.mkdir(previewDirectory, { recursive: true });

const presentation = Presentation.create({ slideSize: { width: 1280, height: 720 } });

const cover = presentation.slides.add();
cover.compose(
  layers({ name: "codex-grid-layout-library#slide-01", width: "fill", height: "fill" }, [
    text(["Nitro File Viewer"], {
      name: "fixture-title",
      position: { left: 41.33, top: 182.55 },
      width: 992,
      height: 261.57,
      style: {
        fontSize: "80px",
        typeface: "Helvetica Neue",
        color: "#000000",
        alignment: "left",
        verticalAlignment: "bottom",
        autoFit: "none",
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    }),
    text(["Presentation fixture — NFV-SLIDE-COVER"], {
      name: "fixture-subtitle",
      position: { left: 41.33, top: 497.87 },
      width: 598.67,
      height: 113.41,
      style: {
        fontSize: "32px",
        typeface: "Helvetica Neue",
        color: "#000000",
        alignment: "left",
        autoFit: "none",
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    }),
    text(["OFFLINE VIEWER QA"], {
      name: "fixture-eyebrow",
      position: { left: 41.33, top: 41.18 },
      width: 598.67,
      height: 68.15,
      style: {
        fontSize: "32px",
        typeface: "Helvetica Neue",
        color: "#000000",
        alignment: "left",
        autoFit: "none",
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    }),
  ]),
  { frame: { left: 0, top: 0, width: 1280, height: 720 }, baseUnit: 1 },
);

const evidence = presentation.slides.add();
evidence.compose(
  layers({ name: "codex-grid-layout-library#slide-14", width: "fill", height: "fill" }, [
    text(["2"], {
      name: "fixture-page-number",
      position: { left: 1184.18, top: 659.24 },
      width: 54.48,
      height: 25.33,
      style: {
        fontSize: "13.33px",
        typeface: "Helvetica Neue",
        color: "#000000",
        alignment: "right",
        verticalAlignment: "bottom",
        autoFit: "none",
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    }),
    text(["Table fidelity remains readable at presentation scale"], {
      name: "fixture-evidence-title",
      position: { left: 41.33, top: 36.12 },
      width: 1197.33,
      height: 109.97,
      style: {
        fontSize: "38.67px",
        typeface: "Helvetica Neue",
        color: "#000000",
        alignment: "left",
        verticalAlignment: "top",
        autoFit: "none",
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    }),
    text(["Search marker: NFV-SLIDE-TABLE\nValues, punctuation, and Unicode must remain inert and legible: café — 中文."], {
      name: "fixture-evidence-body",
      position: { left: 42.09, top: 111.02 },
      width: 1197.33,
      height: 106.27,
      style: {
        fontSize: "21.33px",
        typeface: "Helvetica Neue",
        color: "#000000",
        alignment: "left",
        autoFit: "none",
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    }),
  ]),
  { frame: { left: 0, top: 0, width: 1280, height: 720 }, baseUnit: 1 },
);

const evidenceTable = evidence.tables.add({
  rows: 6,
  columns: 5,
  left: 41.33,
  top: 236.33,
  width: 1197.33,
  height: 412.87,
  columnWidths: [410.09, 196.81, 196.81, 196.81, 196.81],
  values: [
    ["Format", "Pages", "Sheets", "Slides", "Password"],
    ["DOCX", "2", "—", "—", "Target"],
    ["XLSX", "—", "2", "—", "Target"],
    ["PPTX", "—", "—", "2", "Target"],
    ["ODF", "2", "2", "2", "Target"],
    ["PDF", "2", "—", "—", "Built-in"],
  ],
});
evidenceTable.styleOptions = { headerRow: true, bandedRows: false };
evidenceTable.borders.assign({ style: "solid", fill: "#000000", width: 1 });
for (let row = 0; row < 6; row += 1) {
  evidenceTable.rows[row].height = row === 0 ? 60 : 70;
  for (let column = 0; column < 5; column += 1) {
    const cell = evidenceTable.getCell(row, column);
    cell.text.style = {
      fontSize: 20,
      typeface: "Helvetica Neue",
      color: "#000000",
      bold: row === 0,
      alignment: column === 0 ? "left" : "center",
    };
    if (row === 0) cell.fill = "#EDEDED";
  }
}

for (const [index, slide] of presentation.slides.items.entries()) {
  const stem = `slide-${String(index + 1).padStart(2, "0")}`;
  const png = await presentation.export({ slide, format: "png", scale: 2 });
  await fs.writeFile(path.join(previewDirectory, `${stem}.png`), new Uint8Array(await png.arrayBuffer()));
  const layout = await slide.export({ format: "layout" });
  await fs.writeFile(path.join(previewDirectory, `${stem}.layout.json`), await layout.text());
}

const montage = await presentation.export({ format: "webp", montage: true, scale: 1 });
await fs.writeFile(path.join(previewDirectory, "montage.webp"), new Uint8Array(await montage.arrayBuffer()));
const inspection = await presentation.inspect({
  kind: "slide,textbox,table",
  maxChars: 6000,
});
console.log(inspection.ndjson);

const pptx = await PresentationFile.exportPptx(presentation);
await pptx.save(output);
