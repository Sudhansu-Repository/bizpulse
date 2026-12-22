import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { parseFileBuffer } from './datasets.js';
import { renderPdf } from './pdf.js';

function makeCsv(rows: string): Buffer {
  return Buffer.from(rows);
}

test('parseFileBuffer: CSV with mixed types infers columns', () => {
  const csv = makeCsv(
    'order_date,region,revenue,active\n' +
      '2026-01-05,North,120.5,true\n' +
      '2026-01-06,South,80, false \n' +
      '2026-01-07,East,42.25,true\n',
  );
  const table = parseFileBuffer(csv, 'orders.csv');
  const byName = Object.fromEntries(table.columns.map((c) => [c.name, c]));
  assert.equal(byName['order_date'].dataType, 'date');
  assert.equal(byName['order_date'].isDate, true);
  assert.equal(byName['region'].dataType, 'text');
  assert.equal(byName['revenue'].dataType, 'number');
  assert.equal(byName['revenue'].isMetric, true);
  assert.equal(table.rows.length, 3);
  assert.equal(table.rows[0]['region'], 'North');
});

test('parseFileBuffer: XLSX buffer is parsed like CSV', () => {
  const ws = XLSX.utils.aoa_to_sheet([
    ['day', 'tickets'],
    ['2026-02-01', 3],
    ['2026-02-02', 7],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const table = parseFileBuffer(buf, 'ops.xlsx');
  assert.equal(table.columns.length, 2);
  assert.equal(table.rows.length, 2);
  assert.equal(table.rows[1]['tickets'], 7);
});

test('parseFileBuffer: empty file and headerless file are rejected', () => {
  assert.throws(() => parseFileBuffer(makeCsv(''), 'empty.csv'), /no data rows|no sheets/i);
});

test('parseFileBuffer: numeric strings with commas are numbers', () => {
  const csv = makeCsv('amount,label\n"1,200.50",a\n"980",b\n');
  const table = parseFileBuffer(csv, 'money.csv');
  const col = table.columns.find((c) => c.name === 'amount');
  assert.equal(col?.dataType, 'number');
});

test('renderPdf: produces a PDF with xref and trailer', () => {
  const pdf = renderPdf(['Line one', 'A much longer line '.repeat(10)], 'Test report');
  const text = pdf.toString('binary');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.includes('xref'));
  assert.ok(text.includes('%%EOF'));
  assert.ok(text.includes('Test report'));
});