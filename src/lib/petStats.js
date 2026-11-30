const HUNGER_PER_HOUR = 2;
const HAPPINESS_DECAY_PER_HOUR = 1.5;
const HEALTH_HEAL_PER_HOUR = 0.4;
// hunger goes from 100 (full) to 0; at or below this value the pet "is hungry".
const HUNGER_THRESHOLD = 30;
// Levels that trigger a reminder in the app, from mild to urgent.
const HUNGER_ALERT_LEVELS = [60, HUNGER_THRESHOLD, 10];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function toTime(value) {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function elapsedHours(since, now = new Date()) {
  return Math.max(0, (toTime(now) - toTime(since)) / 3600000);
}

function toInt(value) {
  return Math.max(0, Math.round(value));
}

/** Moment the stored stats refer to: decay is counted from here. */
function statsBase(pet, now) {
  return pet.updatedAt ? new Date(pet.updatedAt) : pet.createdAt ? new Date(pet.createdAt) : now;
}

function liveStats(pet, now = new Date()) {
  const hours = elapsedHours(statsBase(pet, now), now);
  return {
    hunger: clamp(toInt((pet.hunger ?? 100) - HUNGER_PER_HOUR * hours), 0, 100),
    happiness: toInt((pet.happiness ?? 100) - HAPPINESS_DECAY_PER_HOUR * hours),
    health: clamp(toInt((pet.health ?? 100) + HEALTH_HEAL_PER_HOUR * hours), 0, 100),
  };
}

/** ISO date when hunger reaches `level` (in the past if it is already at or below it). */
function hungerReachesAt(pet, level, now = new Date()) {
  const hoursLeft = Math.max(0, ((pet.hunger ?? 100) - level) / HUNGER_PER_HOUR);
  return new Date(statsBase(pet, now).getTime() + hoursLeft * 3600000).toISOString();
}

/** When hunger reaches HUNGER_THRESHOLD. Kept for clients that only read one date. */
function hungryAt(pet, now = new Date()) {
  return hungerReachesAt(pet, HUNGER_THRESHOLD, now);
}

/**
 * One entry per HUNGER_ALERT_LEVELS level with the moment hunger crosses it. The app
 * schedules a local reminder for each one still in the future.
 */
function hungerAlerts(pet, now = new Date()) {
  return HUNGER_ALERT_LEVELS.map((level) => ({
    level,
    at: hungerReachesAt(pet, level, now),
  }));
}

function withLiveStats(pet, now = new Date()) {
  const stats = liveStats(pet, now);
  return {
    ...pet,
    ...stats,
    hungryAt: hungryAt(pet, now),
    hungerAlerts: hungerAlerts(pet, now),
  };
}

/**
 * Current stats ready to be saved. Any pet.update moves updatedAt (the decay base),
 * so updates that don't touch stats must save these to keep the decay going.
 */
function persistableStats(pet, now = new Date()) {
  const current = liveStats(pet, now);
  return { ...current, happiness: clamp(current.happiness, 0, 100) };
}

function feedChanges(pet, now = new Date(), hungerRestore = 30) {
  const current = liveStats(pet, now);
  return {
    health: clamp(current.health + 2, 0, 100),
    hunger: clamp(current.hunger + hungerRestore, 0, 100),
    happiness: current.happiness + 8,
    createdAt: pet.createdAt,
    updatedAt: now,
  };
}

function commitChanges(pet, delta, now = new Date()) {
  const current = liveStats(pet, now);
  return {
    health: clamp(current.health + (delta.health ?? 0), 0, 100),
    hunger: clamp(current.hunger + (delta.hunger ?? 0), 0, 100),
    happiness: current.happiness + (delta.happiness ?? 0),
    updatedAt: now,
  };
}

module.exports = {
  HUNGER_THRESHOLD,
  HUNGER_ALERT_LEVELS,
  HUNGER_PER_HOUR,
  clamp,
  liveStats,
  hungryAt,
  hungerAlerts,
  withLiveStats,
  persistableStats,
  feedChanges,
  commitChanges,
  elapsedHours,
};
