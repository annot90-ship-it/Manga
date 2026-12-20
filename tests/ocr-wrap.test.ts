import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { joinBrokenLinePair, joinHyphenatedWraps } from '../src/utils/voiceAi';

test('joins a word-wrap hyphen without inserting a space', () => {
  assert.equal(
    joinBrokenLinePair('ОСВОИЛИ ДОСТАТОЧНОЕ КО-', 'ЛИЧЕСТВО ТЕОРЕТИЧЕСКИХ'),
    'ОСВОИЛИ ДОСТАТОЧНОЕ КОЛИЧЕСТВО ТЕОРЕТИЧЕСКИХ'
  );
});

test('keeps the complete six-line bubble as one correctly joined sentence', () => {
  const lines = [
    'УВАЖАЕМЫЕ СТУДЕНТЫ',
    'ЗА ТРИ ГОДА ОБУЧЕНИЯ ВЫ',
    'ОСВОИЛИ ДОСТАТОЧНОЕ КО-',
    'ЛИЧЕСТВО ТЕОРЕТИЧЕСКИХ',
    'ЗНАНИЙ, ЧТОБЫ НАЗЫВАТЬ',
    'СЕБЯ ПРОФЕССИОНАЛАМИ!',
  ];
  const result = lines.reduce(
    (text, line) => (text ? joinBrokenLinePair(text, line) : line),
    ''
  );
  assert.equal(
    result,
    'УВАЖАЕМЫЕ СТУДЕНТЫ ЗА ТРИ ГОДА ОБУЧЕНИЯ ВЫ ОСВОИЛИ ДОСТАТОЧНОЕ КОЛИЧЕСТВО ТЕОРЕТИЧЕСКИХ ЗНАНИЙ, ЧТОБЫ НАЗЫВАТЬ СЕБЯ ПРОФЕССИОНАЛАМИ!'
  );
});

test('preserves genuine Russian hyphenated words and dialogue dashes', () => {
  assert.equal(joinBrokenLinePair('НАКОНЕЦ-', 'ТО СЛУЧИЛОСЬ'), 'НАКОНЕЦ-ТО СЛУЧИЛОСЬ');
  assert.equal(joinBrokenLinePair('ПО-', 'МОЕМУ'), 'ПО-МОЕМУ');
  assert.equal(joinBrokenLinePair('МИРЕ —', 'МНЕ'), 'МИРЕ — МНЕ');
});

test('joins a hyphenated word when OCR flattened the newline', () => {
  assert.equal(joinHyphenatedWraps('КО-\nЛИЧЕСТВО'), 'КОЛИЧЕСТВО');
});
