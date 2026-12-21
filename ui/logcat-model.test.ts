import { describe, expect, test } from 'bun:test';
import { LIMITS } from '../shared/logcat-protocol';
import type { Batch, CaptureState, LogEntry } from '../shared/logcat-protocol';
import { isBatch, isSnapshot, LogModel } from './logcat-model';
import { compileQuery, querySuggestions, readFavorites } from './logcat-query';

const state = (runId: number, revision: number, clearedThroughSeq = 0): CaptureState => ({
  instanceId: 'instance', runId, revision, clearedThroughSeq, status: 'running',
  serial: 'device', sourceKind: 'app', packageName: 'app', pids: [], message: '', lastSeq: 100,
  dropped: { buffer: 0, delivery: 0, truncated: 0 },
});
const entry = (runId: number, seq: number): LogEntry => ({
  runId, seq, time: '', pid: 1, tid: 1, level: 'I', tag: '', text: '', truncated: false,
});

describe('метаданные и фильтр пакета', () => {
  const rows: LogEntry[] = [
    { ...entry(1, 1), packageName: 'com.example.app', processName: 'com.example.app', tag: 'main', text: 'started' },
    { ...entry(1, 2), packageName: 'com.example.app', processName: 'com.example.app:worker', tag: 'worker', text: 'started' },
    { ...entry(1, 3), packageName: 'com.example.app2', processName: 'com.example.app2', tag: 'com.example.app', text: 'com.example.app' },
    { ...entry(1, 4), processName: 'com.example.app:unknown', tag: 'com.example.app', text: 'com.example.app' },
  ];

  test('package сравнивается точно по metadata, независимо от процесса', () => {
    expect(rows.filter(compileQuery('package:com.example.app')).map((row) => row.seq)).toEqual([1, 2]);
    expect(rows.filter(compileQuery('package:com.example')).length).toBe(0);
    expect(rows.filter(compileQuery('package:COM.EXAMPLE.APP')).length).toBe(0);
    expect(rows.filter(compileQuery('-package:com.example.app')).map((row) => row.seq)).toEqual([3, 4]);
    expect(rows.filter(compileQuery('package:com.example.app package:com.example.app2')).map((row) => row.seq)).toEqual([1, 2, 3]);
    expect(rows.filter(compileQuery('package:com.example.app & process:worker')).map((row) => row.seq)).toEqual([2]);
    expect(rows.filter(compileQuery('package:"com.example.app" | tag:com.example.app')).map((row) => row.seq)).toEqual([1, 2, 3, 4]);
    expect(rows.filter(compileQuery('process:example.app')).map((row) => row.seq)).toEqual([1, 2, 3, 4]);
  });

  test('смена фильтра повторно использует буфер, в том числе Simulator без пакета', () => {
    const model = new LogModel();
    model.snapshot({ state: { ...state(1, 1), sourceKind: 'device', packageName: null }, entries: rows, firstSeq: 1, lastSeq: 4, omitted: 0 });
    expect(model.entries.filter(compileQuery('package:com.example.app')).map((row) => row.seq)).toEqual([1, 2]);
    expect(model.entries.filter(compileQuery('tag:com.example.app')).map((row) => row.seq)).toEqual([3, 4]);
    expect(model.entries).toHaveLength(4);
    const simulator = new LogModel();
    simulator.snapshot({ state: { ...state(1, 1), sourceKind: 'simulator', packageName: null }, entries: [rows[3]!], firstSeq: 4, lastSeq: 4, omitted: 0 });
    expect(simulator.entries.filter(compileQuery('package:com.example.app'))).toEqual([]);
    expect(simulator.entries.filter(compileQuery('process:example.app'))).toHaveLength(1);
  });

  test('подсказки используют только package metadata и favorites сохраняют строки', () => {
    expect(querySuggestions('package:com.example', 19, rows).map((item) => item.query)).toEqual([
      'package:com.example.app', 'package:com.example.app2',
    ]);
    expect(querySuggestions('-package:unknown', 16, rows)).toEqual([]);
    const caseVariants = [...rows, { ...entry(1, 5), packageName: 'com.example.App' }];
    expect(new Set(querySuggestions('package:com.example', 19, caseVariants).map((item) => item.query))).toEqual(new Set([
      'package:com.example.app', 'package:com.example.App', 'package:com.example.app2',
    ]));
    expect(readFavorites(['package:com.example.app', 'process:worker', 'package:com.example.app'])).toEqual([
      'package:com.example.app', 'process:worker',
    ]);
  });

  test('валидирует sourceKind и необязательный ограниченный packageName', () => {
    const valid = { state: state(1, 1), entries: rows };
    for (const sourceKind of [null, 'app', 'device', 'simulator']) {
      expect(isBatch({ ...valid, state: { ...valid.state, sourceKind } })).toBe(true);
    }
    expect(isBatch({ ...valid, state: { ...valid.state, sourceKind: 'other' } })).toBe(false);
    const { sourceKind: _, ...withoutSource } = valid.state;
    expect(isBatch({ ...valid, state: withoutSource })).toBe(false);
    expect(isBatch({ ...valid, entries: [{ ...rows[0], packageName: 'x'.repeat(LIMITS.packageNameChars) }] })).toBe(true);
    expect(isBatch({ ...valid, entries: [{ ...rows[0], packageName: 'x'.repeat(LIMITS.packageNameChars + 1) }] })).toBe(false);
    expect(isBatch({ ...valid, entries: [{ ...rows[0], packageName: null }] })).toBe(false);
    expect(isSnapshot({ ...valid, firstSeq: 1, lastSeq: 4, omitted: 0 })).toBe(true);
  });

  test('локальный лимит учитывает длину packageName и при удалении записей', () => {
    const model = new LogModel();
    const packageName = 'p'.repeat(LIMITS.packageNameChars);
    const size = 8_000;
    const count = Math.floor(LIMITS.bufferChars / (size + packageName.length)) + 1;
    const entries = Array.from({ length: count }, (_, i) => ({ ...entry(1, i + 1), text: 'x'.repeat(size), packageName }));
    model.snapshot({ state: state(1, 1), entries, firstSeq: 1, lastSeq: count, omitted: 0 });
    expect(model.localDropped).toBe(1);
    expect(model.entries[0]!.seq).toBe(2);
    expect(model.entries.length * (size + packageName.length)).toBeLessThanOrEqual(LIMITS.bufferChars);
  });
});
const batch = (runId: number, revision: number, seq: number, cleared = 0): Batch => ({
  state: state(runId, revision, cleared), entries: [entry(runId, seq)],
});

describe('границы последовательности Logcat', () => {
  test('пропуск в новом захвате запрашивает снимок независимо от предыдущего', () => {
    const model = new LogModel();
    model.snapshot({ ...batch(1, 1, 100), firstSeq: 100, lastSeq: 100, omitted: 0 });
    expect(model.batch(batch(2, 2, 4))).toBe(true);
    expect(model.entries.map((item) => [item.runId, item.seq])).toEqual([[2, 4]]);
  });

  test('очищенные записи не считаются пропуском', () => {
    const model = new LogModel();
    model.snapshot({ ...batch(1, 1, 100), firstSeq: 100, lastSeq: 100, omitted: 0 });
    expect(model.batch(batch(2, 2, 4, 3))).toBe(false);
  });

  test('устаревшее событие предыдущего захвата игнорируется', () => {
    const model = new LogModel();
    model.snapshot({ ...batch(2, 2, 1), firstSeq: 1, lastSeq: 1, omitted: 0 });
    expect(model.batch(batch(1, 1, 100))).toBe(false);
    expect(model.entries.map((item) => item.runId)).toEqual([2]);
  });
});
