import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNameList } from './nameList.ts';

test('one name per line, without blank lines or spaces at the ends', () => {
  assert.deepEqual(parseNameList('Algebra book'), ['Algebra book']);
  assert.deepEqual(parseNameList('  Chapter 1 \n\n Chapter 2\r\nChapter 3\r\n'), [
    'Chapter 1',
    'Chapter 2',
    'Chapter 3',
  ]);
  assert.deepEqual(parseNameList(' \n \n'), []);
});

test('bullets and numbers from a copied list are left out', () => {
  assert.deepEqual(parseNameList('- Intro video\n* Workbook\n• Lecture 3\n– Quiz'), [
    'Intro video',
    'Workbook',
    'Lecture 3',
    'Quiz',
  ]);
  assert.deepEqual(parseNameList('1. Limits\n2) Derivatives\n10. Integrals'), [
    'Limits',
    'Derivatives',
    'Integrals',
  ]);
});

test('names that only look like a list stay whole', () => {
  assert.deepEqual(parseNameList('3D graphics\n-1 to 1\n2.5 hours of drills\nC++ primer'), [
    '3D graphics',
    '-1 to 1',
    '2.5 hours of drills',
    'C++ primer',
  ]);
  // A line that is only a bullet is left out.
  assert.deepEqual(parseNameList('-\nReal name\n3.'), ['Real name']);
});
