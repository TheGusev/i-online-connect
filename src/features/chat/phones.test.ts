import { test } from "node:test";
import assert from "node:assert/strict";

import { splitLinks } from "./linkify";
import { findPhones } from "./phones";

const values = (text: string) => findPhones(text).map((match) => text.slice(match.start, match.end));
const tels = (text: string) => findPhones(text).map((match) => match.tel);

test("российские форматы с +7 и 8", () => {
  assert.deepEqual(values("+7 999 123-45-67"), ["+7 999 123-45-67"]);
  assert.deepEqual(tels("+7 999 123-45-67"), ["+79991234567"]);
  assert.deepEqual(tels("8 (999) 123-45-67"), ["+79991234567"]);
  assert.deepEqual(tels("89991234567"), ["+79991234567"]);
  assert.deepEqual(tels("+7(999)123-45-67"), ["+79991234567"]);
  assert.deepEqual(tels("8-800-555-35-35"), ["+78005553535"]);
});

test("цифры перед пробелом не захватываются в номер", () => {
  assert.deepEqual(values("123 +7 999 123 45 67"), ["+7 999 123 45 67"]);
  assert.deepEqual(values("123 8 999 123 45 67"), ["8 999 123 45 67"]);
  assert.deepEqual(values("дом 15 кв 7 89991234567"), ["89991234567"]);
});

test("номер в середине числа или слова не считается", () => {
  assert.deepEqual(values("28 999 123 45 67"), []);
  assert.deepEqual(values("88 999 123 45 67"), []);
  assert.deepEqual(values("тел89991234567"), []);
  assert.deepEqual(values("12.08.2024 в 18:30"), []);
});

test("лишние группы цифр после номера остаются текстом", () => {
  assert.deepEqual(values("+7 999 123 45 67 89"), ["+7 999 123 45 67"]);
  assert.deepEqual(values("8 999 123 45 67 в 15:00"), ["8 999 123 45 67"]);
});

test("заключительная пунктуация и скобки вокруг не входят в номер", () => {
  assert.deepEqual(values("позвони 8 999 123 45 67."), ["8 999 123 45 67"]);
  assert.deepEqual(values("(+7 999 123 45 67)"), ["+7 999 123 45 67"]);
  assert.deepEqual(values("+7(999)123-45-67, пока"), ["+7(999)123-45-67"]);
});

test("международные номера любых стран", () => {
  assert.deepEqual(tels("+1 (555) 123-4567"), ["+15551234567"]);
  assert.deepEqual(tels("+44 20 7946 0958"), ["+442079460958"]);
  assert.deepEqual(tels("+380 44 123 45 67"), ["+380441234567"]);
  assert.deepEqual(tels("+33 1 23 45 67 89"), ["+33123456789"]);
  assert.deepEqual(tels("+49 30 123456"), ["+4930123456"]);
});

test("непохожее на телефон не выделяется", () => {
  assert.deepEqual(values("+7 999"), []);
  assert.deepEqual(values("+7 099 123 45 67"), []);
  assert.deepEqual(values("+1 123 456 7890"), []);
  assert.deepEqual(values("8600 1234 5678 9012"), []);
  assert.deepEqual(values("2 + 2 = 4"), []);
  assert.deepEqual(values("ivan.89991234567@mail.ru"), []);
});

test("в ссылках номера не выделяются, рядом с ссылкой — выделяются", () => {
  const parts = splitLinks("https://a.ru/79991234567 и 8 999 123 45 67");
  assert.deepEqual(parts.filter((part) => part.type === "link").length, 1);
  const phones = parts.filter((part) => part.type === "phone");
  assert.equal(phones.length, 1);
  assert.equal((phones[0] as { href: string }).href, "tel:+79991234567");
  assert.equal((phones[0] as { value: string }).value, "8 999 123 45 67");
});
