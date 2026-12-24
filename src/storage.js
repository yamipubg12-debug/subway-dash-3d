import { CHARACTERS, HOVERBOARDS, UPGRADE_DEFS } from './config.js';

const STORAGE_KEY = 'subway_dash_3d_save_v1';

const VALID_CHARACTER_IDS = new Set(CHARACTERS.map((c) => c.id));
const VALID_BOARD_IDS = new Set(HOVERBOARDS.map((b) => b.id));

function safeInt(value, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function sanitizeIdList(list, validSet, defaultId) {
  const result = [];
  const seen = new Set();
  if (Array.isArray(list)) {
    for (const item of list) {
      if (typeof item === 'string' && validSet.has(item) && !seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  }
  if (!seen.has(defaultId)) {
    result.unshift(defaultId);
  }
  return result;
}

function createDefaultSave() {
  const upgrades = {};
  for (const def of UPGRADE_DEFS) {
    upgrades[def.id] = 0;
  }
  return {
    highScore: 0,
    coins: 0,
    hoverboardCount: 3,
    unlockedCharacters: ['jake'],
    equippedCharacter: 'jake',
    unlockedBoards: ['classic'],
    equippedBoard: 'classic',
    upgrades,
    muted: false,
    totalRuns: 0,
  };
}

export class SaveManager {
  constructor() {
    this.data = this.load();
  }

  load() {
    const fallback = createDefaultSave();
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return fallback;
      }

      const unlockedCharacters = sanitizeIdList(parsed.unlockedCharacters, VALID_CHARACTER_IDS, 'jake');
      const equippedCharacter =
        typeof parsed.equippedCharacter === 'string' && unlockedCharacters.includes(parsed.equippedCharacter)
          ? parsed.equippedCharacter
          : 'jake';

      const unlockedBoards = sanitizeIdList(parsed.unlockedBoards, VALID_BOARD_IDS, 'classic');
      const equippedBoard =
        typeof parsed.equippedBoard === 'string' && unlockedBoards.includes(parsed.equippedBoard)
          ? parsed.equippedBoard
          : 'classic';

      const rawUpgrades =
        parsed.upgrades && typeof parsed.upgrades === 'object' && !Array.isArray(parsed.upgrades)
          ? parsed.upgrades
          : {};
      const upgrades = {};
      for (const def of UPGRADE_DEFS) {
        upgrades[def.id] = safeInt(rawUpgrades[def.id], 0, 0, def.maxLevel);
      }

      return {
        highScore: safeInt(parsed.highScore, fallback.highScore, 0),
        coins: safeInt(parsed.coins, fallback.coins, 0),
        hoverboardCount: safeInt(parsed.hoverboardCount, fallback.hoverboardCount, 0, 9999),
        unlockedCharacters,
        equippedCharacter,
        unlockedBoards,
        equippedBoard,
        upgrades,
        muted: Boolean(parsed.muted),
        totalRuns: safeInt(parsed.totalRuns, fallback.totalRuns, 0),
      };
    } catch {
      return fallback;
    }
  }

  save() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  getPowerupDuration(id) {
    const def = UPGRADE_DEFS.find((u) => u.id === id);
    if (!def) return 10;
    const lvl = safeInt(this.data.upgrades[id], 0, 0, def.maxLevel);
    return def.baseDuration + lvl * def.stepSeconds;
  }

  recordRun(score, runCoins) {
    const cleanScore = safeInt(score, 0, 0);
    const cleanCoins = safeInt(runCoins, 0, 0);
    this.data.totalRuns += 1;
    this.data.coins += cleanCoins;
    const isNewBest = cleanScore > this.data.highScore;
    if (isNewBest) {
      this.data.highScore = cleanScore;
    }
    this.save();
    return isNewBest;
  }

  spendCoins(amount) {
    const cost = safeInt(amount, -1, 0);
    if (cost < 0 || this.data.coins < cost) return false;
    this.data.coins -= cost;
    this.save();
    return true;
  }

  useHoverboard() {
    if (this.data.hoverboardCount <= 0) return false;
    this.data.hoverboardCount -= 1;
    this.save();
    return true;
  }

  addHoverboards(n) {
    const add = safeInt(n, 0, 0, 9999);
    if (add <= 0) return;
    this.data.hoverboardCount = Math.min(9999, this.data.hoverboardCount + add);
    this.save();
  }

  unlockCharacter(id) {
    const char = CHARACTERS.find((c) => c.id === id);
    if (!char) return false;
    if (this.data.unlockedCharacters.includes(id)) {
      return this.equipCharacter(id);
    }
    if (!this.spendCoins(char.price)) return false;
    this.data.unlockedCharacters.push(id);
    this.data.equippedCharacter = id;
    this.save();
    return true;
  }

  equipCharacter(id) {
    if (!this.data.unlockedCharacters.includes(id)) return false;
    this.data.equippedCharacter = id;
    this.save();
    return true;
  }

  unlockBoard(id) {
    const board = HOVERBOARDS.find((b) => b.id === id);
    if (!board) return false;
    if (this.data.unlockedBoards.includes(id)) {
      return this.equipBoard(id);
    }
    if (!this.spendCoins(board.price)) return false;
    this.data.unlockedBoards.push(id);
    this.data.equippedBoard = id;
    this.save();
    return true;
  }

  equipBoard(id) {
    if (!this.data.unlockedBoards.includes(id)) return false;
    this.data.equippedBoard = id;
    this.save();
    return true;
  }

  upgradePowerup(id) {
    const def = UPGRADE_DEFS.find((u) => u.id === id);
    if (!def) return false;
    const lvl = safeInt(this.data.upgrades[id], 0, 0, def.maxLevel);
    if (lvl >= def.maxLevel) return false;
    const cost = def.costs[lvl];
    if (typeof cost !== 'number' || !Number.isFinite(cost)) return false;
    if (!this.spendCoins(cost)) return false;
    this.data.upgrades[id] = lvl + 1;
    this.save();
    return true;
  }

  toggleMute() {
    this.data.muted = !this.data.muted;
    this.save();
    return this.data.muted;
  }
}
