import { describe, expect, it } from 'vitest';
import { matchSuggestions } from './NoOutputReasonBox';

const ALL = [
  { text: 'Waiting material', count: 5 },
  { text: 'Mesin rusak, tunggu spare part', count: 3 },
  { text: 'Tunggu approval waiting list', count: 2 },
  { text: 'Ganti model', count: 1 },
];

describe('matchSuggestions', () => {
  it('belum menyarankan sebelum 2 karakter diketik', () => {
    expect(matchSuggestions(ALL, '')).toEqual([]);
    expect(matchSuggestions(ALL, 'w')).toEqual([]);
  });

  it('"wai" memunculkan "Waiting material" (awalan kalimat) lalu yang awalan kata, tanpa huruf besar-kecil', () => {
    expect(matchSuggestions(ALL, 'wai').map((s) => s.text)).toEqual(['Waiting material', 'Tunggu approval waiting list']);
    expect(matchSuggestions(ALL, 'WAI')[0]?.text).toBe('Waiting material');
  });

  it('mengandung teks di tengah juga cocok, tetapi di bawah awalan', () => {
    expect(matchSuggestions(ALL, 'odel').map((s) => s.text)).toEqual(['Ganti model']);
    expect(matchSuggestions(ALL, 'tun').map((s) => s.text)).toEqual(['Tunggu approval waiting list', 'Mesin rusak, tunggu spare part']);
  });

  it('tidak menyarankan yang sudah persis sama; tidak ada hasil bila tidak cocok', () => {
    expect(matchSuggestions(ALL, 'waiting material')).toEqual([]);
    expect(matchSuggestions(ALL, 'zzz')).toEqual([]);
  });
});
