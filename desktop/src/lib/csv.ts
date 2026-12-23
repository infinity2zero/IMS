import { invoke } from "@tauri-apps/api/core";
import * as XLSX from "xlsx";

const QTY = new Set(["Qty", "Left"]);

function workbook(sheetName: string, headers: string[], rows: (string | number)[][]) {
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const range = XLSX.utils.decode_range(sheet["!ref"] || "A1");
  for (let column = 0; column <= range.e.c; column += 1) {
    const format = QTY.has(headers[column] ?? "") ? "0.000" : "0.00";
    for (let row = 1; row <= range.e.r; row += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
      if (cell?.t === "n") cell.z = format;
    }
  }
  sheet["!cols"] = headers.map((header, index) => {
    const width = rows.reduce((max, row) => Math.max(max, String(row[index] ?? "").length), header.length);
    return { wch: Math.min(42, Math.max(10, width + 2)) };
  });
  if (sheet["!ref"]) sheet["!autofilter"] = { ref: sheet["!ref"] };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName.slice(0, 31));
  const output = XLSX.write(book, { bookType: "xlsx", type: "array" }) as ArrayBuffer | Uint8Array;
  return output instanceof Uint8Array ? new Uint8Array(output) : new Uint8Array(output);
}

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export async function downloadWorkbook(filename: string, sheetName: string, headers: string[], rows: (string | number)[][]) {
  const bytes = workbook(sheetName, headers, rows);
  const internals = (window as Window & { __TAURI_INTERNALS__?: { transformCallback?: unknown } }).__TAURI_INTERNALS__;
  if (internals?.transformCallback) return invoke<string>("save_export", { filename, contents: base64(bytes) });
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return filename;
}

export function stamp() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}
