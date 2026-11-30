// @ts-check
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  HUNGER_THRESHOLD,
  HUNGER_ALERT_LEVELS,
  HUNGER_PER_HOUR,
  hungryAt,
  hungerAlerts,
  liveStats,
  withLiveStats,
  persistableStats,
} = require('../src/lib/petStats');

const HORA = 3600000;
const base = new Date('2026-11-01T10:00:00.000Z');

test('hungryAt es el momento en que el hambre llega al umbral', () => {
  const pet = { hunger: 100, happiness: 100, health: 100, updatedAt: base };
  const horas = (100 - HUNGER_THRESHOLD) / HUNGER_PER_HOUR;
  assert.equal(hungryAt(pet), new Date(base.getTime() + horas * HORA).toISOString());
  assert.equal(liveStats(pet, new Date(hungryAt(pet))).hunger, HUNGER_THRESHOLD);
});

test('si ya tiene hambre, hungryAt no queda en el futuro', () => {
  const pet = { hunger: HUNGER_THRESHOLD - 5, updatedAt: base };
  assert.equal(hungryAt(pet), base.toISOString());
});

test('withLiveStats aplica el decaimiento e incluye hungryAt', () => {
  const pet = { id: 1, hunger: 80, happiness: 90, health: 50, updatedAt: base };
  const ahora = new Date(base.getTime() + 10 * HORA);
  const vivo = withLiveStats(pet, ahora);
  assert.equal(vivo.hunger, 80 - 10 * HUNGER_PER_HOUR);
  assert.equal(vivo.id, 1);
  assert.equal(vivo.hungryAt, hungryAt(pet));
});

test('persistableStats guarda el hambre ya decaída y la felicidad entre 0 y 100', () => {
  const pet = { hunger: 100, happiness: 100, health: 100, updatedAt: base };
  const ahora = new Date(base.getTime() + 20 * HORA);
  const guardar = persistableStats(pet, ahora);
  assert.equal(guardar.hunger, 100 - 20 * HUNGER_PER_HOUR);
  assert.ok(guardar.happiness >= 0 && guardar.happiness <= 100);
  // Tras guardar, el nuevo updatedAt es `ahora`: el decaimiento sigue desde ahí y no se reinicia.
  const despues = liveStats({ ...pet, ...guardar, updatedAt: ahora }, new Date(ahora.getTime() + HORA));
  assert.equal(despues.hunger, guardar.hunger - HUNGER_PER_HOUR);
});

test('hungerAlerts da un momento por nivel, de leve a urgente', () => {
  const pet = { hunger: 100, updatedAt: base };
  const alertas = hungerAlerts(pet);
  assert.deepEqual(
    alertas.map((a) => a.level),
    HUNGER_ALERT_LEVELS
  );
  for (const { level, at } of alertas) {
    assert.equal(at, new Date(base.getTime() + ((100 - level) / HUNGER_PER_HOUR) * HORA).toISOString());
    assert.equal(liveStats(pet, new Date(at)).hunger, level);
  }
  assert.equal(alertas.find((a) => a.level === HUNGER_THRESHOLD)?.at, hungryAt(pet));
});

test('hungerAlerts deja en el pasado los niveles ya cruzados', () => {
  const pet = { hunger: 45, updatedAt: base };
  const [leve, media, urgente] = hungerAlerts(pet);
  assert.equal(leve.at, base.toISOString());
  assert.ok(new Date(media.at) > base);
  assert.ok(new Date(urgente.at) > new Date(media.at));
});

test('withLiveStats incluye hungerAlerts', () => {
  const pet = { hunger: 70, updatedAt: base };
  assert.deepEqual(withLiveStats(pet).hungerAlerts, hungerAlerts(pet));
});
