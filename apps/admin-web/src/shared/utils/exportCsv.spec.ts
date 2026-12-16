import assert from 'node:assert/strict';
import test from 'node:test';
import {
  csvCell,
  csvFilename,
  protectCsvFormula,
  serializeCsv,
} from './exportCsv';

test('CSV serialization escapes commas, quotes, and line breaks', () => {
  const csv = serializeCsv(
    [
      {
        name: 'ACME, "North"',
        note: 'line one\nline two',
      },
    ],
    [
      { key: 'name', label: '名称' },
      { key: 'note', label: '备注' },
    ],
  );

  assert.equal(
    csv,
    '"名称","备注"\r\n"ACME, ""North""","line one\nline two"',
  );
});

test('CSV protects formula-like text while preserving negative numbers', () => {
  assert.equal(protectCsvFormula('=SUM(1,1)'), "'=SUM(1,1)");
  assert.equal(protectCsvFormula('  +cmd'), "'  +cmd");
  assert.equal(protectCsvFormula('@external'), "'@external");
  assert.equal(csvCell('-10'), `"'-10"`);
  assert.equal(csvCell(-10), '"-10"');
  assert.equal(csvCell(null), '""');
});

test('CSV columns support computed values and download filenames', () => {
  const csv = serializeCsv(
    [{ id: 'u-1', status: 'active' }],
    [
      { key: 'id', label: 'ID' },
      {
        key: 'status',
        label: '状态',
        value: (row) => (row.status === 'active' ? '正常' : row.status),
      },
    ],
  );
  assert.equal(csv, '"ID","状态"\r\n"u-1","正常"');
  assert.equal(
    csvFilename('orders', 'selected', new Date('2026-12-14T00:00:00.000Z')),
    'orders-selected-2026-12-14.csv',
  );
  assert.equal(
    csvFilename('../ 订单 ', 'page', new Date('2026-12-14T00:00:00.000Z')),
    'export-2026-12-14.csv',
  );
});
