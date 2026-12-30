// Roguelite level-up choices. Cards are rendered as DOM so text stays crisp.

import { G } from './state.js';
import { PLAYER, WEAPONS } from './const.js';
import { weightedPick } from './utils.js';

export const RARITY = {
  common: { label: 'COMMON', color: '#9fb4c7' },
  rare: { label: 'RARE', color: '#4fd1ff' },
  epic: { label: 'EPIC', color: '#c58bff' },
  legendary: { label: 'LEGENDARY', color: '#ffcb3d' },
};

export const UPGRADES = [
  {
    id: 'dmg', name: 'Hollow Points', icon: '💥', rarity: 'common',
    desc: '+18% bullet damage.', max: 8,
    apply: (p) => { p.stats.dmgMul *= 1.18; },
  },
  {
    id: 'rof', name: 'Trigger Job', icon: '🔫', rarity: 'common',
    desc: '+15% fire rate.', max: 7,
    apply: (p) => { p.stats.rofMul *= 1.15; },
  },
  {
    id: 'speed', name: 'Sprint Shoes', icon: '👟', rarity: 'common',
    desc: '+9% movement speed.', max: 6,
    apply: (p) => { p.stats.speedMul *= 1.09; },
  },
  {
    id: 'hp', name: 'Kevlar Weave', icon: '❤️', rarity: 'common',
    desc: '+25 max health, heal 25 now.', max: 8,
    apply: (p) => { p.stats.maxHpBonus += 25; p.maxHp += 25; p.hp = Math.min(p.maxHp, p.hp + 25); },
  },
  {
    id: 'crit', name: 'Headhunter', icon: '🎯', rarity: 'rare',
    desc: '+9% critical chance (crits deal 2x).', max: 6,
    apply: (p) => { p.stats.crit += 0.09; },
  },
  {
    id: 'pierce', name: 'Core Penetrator', icon: '🧨', rarity: 'rare',
    desc: 'Bullets pierce 1 more body.', max: 4,
    apply: (p) => { p.stats.pierce += 1; },
  },
  {
    id: 'multishot', name: 'Split Barrel', icon: '🔱', rarity: 'epic',
    desc: '+1 projectile per shot (-9% damage each).', max: 4,
    apply: (p) => { p.stats.extraShots += 1; },
  },
  {
    id: 'burn', name: 'Incendiary', icon: '🔥', rarity: 'rare',
    desc: 'Hits set the target ablaze for 2.2s.', max: 3,
    apply: (p) => { p.stats.burn += 1; },
  },
  {
    id: 'explosive', name: "Dragon's Breath", icon: '☄️', rarity: 'epic',
    desc: '+10% chance every hit detonates a grenade.', max: 4,
    apply: (p) => { p.stats.explosive = Math.min(0.7, p.stats.explosive + 0.10); },
  },
  {
    id: 'lifesteal', name: "Vampire's Bite", icon: '🩸', rarity: 'epic',
    desc: 'Heal 2 HP on every kill.', max: 5,
    apply: (p) => { p.stats.lifesteal += 2; },
  },
  {
    id: 'magnet', name: 'Scavenger', icon: '🧲', rarity: 'common',
    desc: '+60% pickup magnet, +25% ammo collected.', max: 4,
    apply: (p) => { p.stats.magnet += 0.6; p.stats.ammoMul += 0.25; },
  },
  {
    id: 'dash', name: 'Fleet Feet', icon: '💨', rarity: 'rare',
    desc: '-28% dash cooldown, longer dodge invulnerability.', max: 4,
    apply: (p) => {
      p.stats.dashCdMul *= 0.72;
      p.stats.dashIFrames += 0.05;
    },
  },
  {
    id: 'knock', name: 'Stopping Power', icon: '🥊', rarity: 'common',
    desc: '+50% knockback, +6% damage.', max: 5,
    apply: (p) => { p.stats.knockMul *= 1.5; p.stats.dmgMul *= 1.06; },
  },
  {
    id: 'nova', name: 'Nova Core', icon: '⚡', rarity: 'legendary',
    desc: 'Every 5s a shockwave damages everything near you.', max: 3,
    apply: (p) => {
      const n = p.stats.nova || { every: 5, r: 170, dmg: 40 };
      n.dmg += 34;
      n.r += 26;
      n.every = Math.max(2.2, n.every - 0.9);
      p.stats.nova = n;
    },
  },
  {
    id: 'regen', name: 'Adrenal Repair', icon: '🔋', rarity: 'rare',
    desc: 'Regenerate 1.3 HP per second.', max: 4,
    apply: (p) => { p.stats.regen += 1.3; },
  },
  {
    id: 'medic', name: 'Field Medic', icon: '✚', rarity: 'common',
    desc: 'Heal 22 HP whenever a wave is cleared.', max: 4,
    apply: (p) => { p.stats.waveHeal += 22; },
  },
  {
    id: 'bandolier', name: 'Bandolier', icon: '🎒', rarity: 'common',
    desc: 'Refill every magazine now, +35% ammo gains.', max: 5,
    apply: (p) => {
      p.stats.ammoMul += 0.35;
      for (const k of Object.keys(p.gear)) {
        const w = WEAPONS[k];
        if (!w) continue;
        const g = p.gear[k];
        const need = w.mag - g.mag;
        const take = g.reserve === Infinity ? need : Math.min(need, g.reserve);
        g.mag += take;
        if (g.reserve !== Infinity) g.reserve -= take;
      }
    },
  },
  {
    id: 'slow', name: 'Chem Trail', icon: '❄️', rarity: 'rare',
    desc: 'Zombies within 190 of you are slowed 40%.', max: 3,
    apply: (p) => { p.stats.slowAura += 1; },
  },
  {
    id: 'luck', name: 'Fortune', icon: '🍀', rarity: 'rare',
    desc: 'Better loot drops from kills.', max: 3,
    apply: (p) => { p.stats.pickupLuck += 0.6; },
  },
  {
    id: 'guns', name: 'Second Trigger', icon: '🖐️', rarity: 'legendary',
    desc: '+1 projectile, no damage penalty, tighter spread.', max: 2,
    apply: (p) => { p.stats.extraShots += 1; p.stats.spreadMul *= 0.7; },
  },
];

export function tierOf(id) {
  const p = G.player;
  return (p && p.upgrades[id]) || 0;
}

export function rollChoices(count = 3) {
  const p = G.player;
  if (!p) return [];
  const pool = UPGRADES.filter((u) => tierOf(u.id) < u.max);
  const out = [];
  const local = pool.slice();
  for (let i = 0; i < count && local.length; i++) {
    const weightFor = (u) => ({ common: 4, rare: 2.4, epic: 1.4, legendary: 0.7 })[u.rarity]
      * (1 + (p.upgrades[u.id] || 0) * 0.12);
    const chosen = weightedPick(local.map((u) => [u, weightFor(u)]));
    if (!chosen) break;
    out.push(chosen);
    local.splice(local.indexOf(chosen), 1);
  }
  return out;
}

export function applyUpgrade(id) {
  const p = G.player;
  const u = UPGRADES.find((x) => x.id === id);
  if (!p || !u) return;
  u.apply(p);
  p.upgrades[id] = (p.upgrades[id] || 0) + 1;
  p.hp = Math.min(p.hp, p.maxHp);
}

export function ownedList() {
  const p = G.player;
  if (!p) return [];
  return Object.keys(p.upgrades).map((id) => {
    const u = UPGRADES.find((x) => x.id === id);
    return u ? { ...u, tier: p.upgrades[id] } : null;
  }).filter(Boolean);
}
