#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { SpreadsheetFile, Workbook } from "@oai/artifact-tool";

const output = path.resolve(process.argv[2]);
const previewDirectory = path.resolve(process.argv[3]);
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.mkdir(previewDirectory, { recursive: true });

const workbook = Workbook.create();
const summary = workbook.worksheets.add("Summary");
const data = workbook.worksheets.add("Data 2026");

data.showGridLines = false;
data.freezePanes.freezeRows(1);
data.getRange("A1:E6").values = [
  ["Date", "Category", "Units", "Unit price", "Revenue"],
  [new Date("2026-01-05T00:00:00Z"), "Alpha", 2, 12.5, null],
  [new Date("2026-01-12T00:00:00Z"), "Beta", 3, 8, null],
  [new Date("2026-02-03T00:00:00Z"), "Gamma", 1, 51, null],
  [new Date("2026-02-17T00:00:00Z"), "Alpha", 4, 12.5, null],
  [new Date("2026-03-09T00:00:00Z"), "Beta", 5, 8, null],
];
data.getRange("E2").formulas = [["=C2*D2"]];
data.getRange("E2:E6").fillDown();
data.getRange("A1:E1").format = {
  fill: "#0B2545",
  font: { bold: true, color: "#FFFFFF" },
  verticalAlignment: "center",
};
data.getRange("A2:A6").format.numberFormat = "yyyy-mm-dd";
data.getRange("C2:C6").format.numberFormat = "#,##0";
data.getRange("D2:E6").format.numberFormat = '"$"#,##0.00';
data.getRange("A1:E6").format.borders = {
  preset: "inside",
  style: "thin",
  color: "#D8DEE8",
};
data.getRange("A1:E6").format.rowHeight = 24;
data.getRange("A:A").format.columnWidth = 16;
data.getRange("B:B").format.columnWidth = 18;
data.getRange("C:C").format.columnWidth = 11;
data.getRange("D:E").format.columnWidth = 15;
data.tables.add("A1:E6", true, "FixtureDataTable");

summary.showGridLines = false;
summary.getRange("A1:D1").merge();
summary.getRange("A1").values = [["Nitro File Viewer spreadsheet fixture"]];
summary.getRange("A1:D1").format = {
  fill: "#0B2545",
  font: { bold: true, color: "#FFFFFF", size: 16 },
  rowHeight: 34,
  verticalAlignment: "center",
};
summary.getRange("A3:B6").values = [
  ["Metric", "Value"],
  ["Total revenue", null],
  ["Average order", null],
  ["Alpha rows", null],
];
summary.getRange("B4:B6").formulas = [
  ["=SUM('Data 2026'!E2:E6)"],
  ["=AVERAGE('Data 2026'!E2:E6)"],
  ["=COUNTIF('Data 2026'!B2:B6,\"Alpha\")"],
];
summary.getRange("A3:B3").format = {
  fill: "#E8EEF5",
  font: { bold: true, color: "#0B2545" },
};
summary.getRange("A3:B6").format.borders = {
  preset: "outside",
  style: "thin",
  color: "#AEB9C8",
};
summary.getRange("B4:B5").format.numberFormat = '"$"#,##0.00';
summary.getRange("B6").format.numberFormat = "#,##0";
summary.getRange("A:A").format.columnWidth = 24;
summary.getRange("B:B").format.columnWidth = 18;
summary.getRange("A8:D8").merge();
summary.getRange("A8").values = [["Search marker: NFV-SHEET-SUMMARY"]];
summary.getRange("A8:D8").format = { font: { italic: true, color: "#555555" } };

const inspection = await workbook.inspect({
  kind: "table,formula",
  maxChars: 5000,
  tableMaxRows: 10,
  tableMaxCols: 8,
});
console.log(inspection.ndjson);

const errors = await workbook.inspect({
  kind: "match",
  searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A",
  options: { useRegex: true, maxResults: 50 },
  maxChars: 3000,
});
console.log(errors.ndjson);

for (const sheetName of ["Summary", "Data 2026"]) {
  const preview = await workbook.render({
    sheetName,
    autoCrop: "all",
    scale: 2,
    format: "png",
  });
  const filename = sheetName.toLowerCase().replaceAll(" ", "-") + ".png";
  await fs.writeFile(path.join(previewDirectory, filename), new Uint8Array(await preview.arrayBuffer()));
}

const xlsx = await SpreadsheetFile.exportXlsx(workbook);
await xlsx.save(output);
