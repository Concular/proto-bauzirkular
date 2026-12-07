/**
 * CSV for spreadsheets: German Excel reads ";" with a decimal comma, English Excel "," with a
 * decimal point, so the separator follows the UI locale. A byte order mark keeps umlauts intact.
 */
export function toCsv(rows: string[][], locale: string): string {
  const separator = locale === 'en' ? ',' : ';';
  const cell = (value: string) => (/[",;\n\r]/.test(value) || value !== value.trim() ? `"${value.replaceAll('"', '""')}"` : value);
  return `﻿${rows.map((row) => row.map(cell).join(separator)).join('\r\n')}\r\n`;
}

/** Hand a text to the browser as a file to save. Client side only. */
export function downloadText(text: string, fileName: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
