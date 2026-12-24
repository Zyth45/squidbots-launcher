'use strict';
// Bot raids and dungeons (0.6.5, user 23/12: « avoir un endroit où on peut set justement les donjons et les raids et les
// donjons simulés »): what the bots do on their own, per realm, with what the realm will do said in a few sentences.
// Every row is a setting of the catalog: nothing is written before Save, and no default is changed here.
const RAID = name => `AiPlayerbot.CoaWorld.RaidSim.${name}`;
const DUNGEON = name => `AiPlayerbot.CoaWorld.DungeonSim.${name}`;
const STAGE_KEY = 'Ascension.CallboardCache.ReleaseStage';
// The raids: the stage of the released content that opens each (the module's own order), its bots and its evenings.
const RAIDS = [['MoltenCore', 4, 20, 80], ['ZulGurub', 3, 10, 40], ['Onyxia', 5, 80, 80], ['BlackwingLair', 6, 80, 80]].map(([id, stage, old, max]) => ({ id, stage, old, max, bots: RAID(`${id}Bots`), days: RAID(`${id}Days`) }));
// The bounds were raised with the raid evenings (3.7): an older CoA Bots would cut a higher number without a word.
const wideSims = () => !!settingOf(RAID('MoltenCoreDays'));
const RAID_NAMES = { MoltenCore: () => t('raids.moltenCore', 'Molten Core'), ZulGurub: () => t('raids.zulGurub', "Zul'Gurub"), Onyxia: () => t('raids.onyxia', "Onyxia's Lair"), BlackwingLair: () => t('raids.blackwing', 'Blackwing Lair') };
const BOT_RAIDS = [RAID('Enable'), RAID('Hour'), ...RAIDS.map(raid => raid.bots), RAID('MinItemLevel'), RAID('AwayMinutes'), RAID('Announce')];
const BOT_DUNGEONS = [DUNGEON('Enable'), DUNGEON('HeroicMinItemLevel'), DUNGEON('MythicMinItemLevel'), DUNGEON('MaxLevel'), DUNGEON('Level60RunsPerDay'), DUNGEON('GroupsPerFaction')];
// With Advanced settings: the item levels behind the difficulty, and the pace.
const BOT_DUNGEONS_FINE = [DUNGEON('Level60AwayPercent'), DUNGEON('MaxBossesPerRun'), DUNGEON('XpPct'), DUNGEON('FactionIntervalSeconds'), DUNGEON('BotCooldownMinutes'), DUNGEON('Reputation')];
const BOT_RAIDS_KEYS = [...BOT_RAIDS, ...RAIDS.map(raid => raid.days), RAID('ZulGurubWeekday'), ...BOT_DUNGEONS, ...BOT_DUNGEONS_FINE];
PAGE_KEYS['bot-raids'] = { keys: BOT_RAIDS_KEYS, shown: conf => conf.settings.some(setting => setting.key === DUNGEON('Enable') || setting.key === RAID('Enable')) };

const DAYS = [
  [() => t('raids.day0', 'Mon'), () => t('raids.on0', 'On Mondays')], [() => t('raids.day1', 'Tue'), () => t('raids.on1', 'On Tuesdays')],
  [() => t('raids.day2', 'Wed'), () => t('raids.on2', 'On Wednesdays')], [() => t('raids.day3', 'Thu'), () => t('raids.on3', 'On Thursdays')],
  [() => t('raids.day4', 'Fri'), () => t('raids.on4', 'On Fridays')], [() => t('raids.day5', 'Sat'), () => t('raids.on5', 'On Saturdays')],
  [() => t('raids.day6', 'Sun'), () => t('raids.on6', 'On Sundays')],
];
const TIERS = [() => t('raids.normal', 'Normal'), () => t('raids.heroic', 'Heroic'), () => t('raids.mythic', 'Mythic')];
const DUNGEONS_SAID = [
  () => t('raids.sayNormal', 'All day, groups of bots run normal dungeons.'),
  () => t('raids.sayHeroic', 'All day, groups of bots run dungeons, up to heroic at level 60.'),
  () => t('raids.sayMythic', 'All day, groups of bots run dungeons, up to mythic at level 60.'),
];

// The number a setting holds, saved or being changed; null when the installed CoA Bots does not have it.
function botRaidNumber(key) {
  const setting = settingOf(key);
  if (!setting) return null;
  const number = Number(pendingOr(setting));
  return pendingOr(setting) !== '' && Number.isFinite(number) ? number : null;
}
// The difficulty the two item levels give, as the module reads them: heroic 0 = neither heroic nor mythic.
const botTier = () => (!botRaidNumber(DUNGEON('HeroicMinItemLevel')) ? 0 : !botRaidNumber(DUNGEON('MythicMinItemLevel')) ? 1 : 2);
// The content released on the realm: it closes raids and difficulties to the bots as to the players (3 Zul'Gurub,
// 4 Molten Core; 1 heroic, 2 mythic). Unknown: nothing is said closed.
const releasedStage = () => botRaidNumber(STAGE_KEY) ?? 8;
const stageName = stage => {
  const choice = settingOf(STAGE_KEY)?.choices?.find(item => Number(item.value) === stage);
  return choice ? loc(choice.label).replace(/^\d+ - /, '') : String(stage);
};

// The evenings of a raid (0 Monday): its list, else (a list left empty, or a CoA Bots without it) the Zul'Gurub day for
// Zul'Gurub, every evening for the others.
function raidDays(raid) {
  const list = settingOf(raid.days) ? pendingOr(settingOf(raid.days)).split(',').map(item => item.trim()).filter(item => /^[0-6]$/.test(item)).map(Number) : [];
  if (list.length) return [...new Set(list)].sort();
  return raid.id === 'ZulGurub' ? [Math.min(6, Math.max(0, botRaidNumber(RAID('ZulGurubWeekday')) ?? 5))] : [0, 1, 2, 3, 4, 5, 6];
}
const daysSaid = days => (days.length === 7 ? t('raids.everyEvening', 'Every evening') : days.length === 1 ? DAYS[days[0]][1]() : days.map(day => DAYS[day][0]()).join(', '));

// What the realm will do, from the values on the page: { lines, closed }.
function botRaidsPlan() {
  const lines = [], closed = [];
  if (botRaidNumber('AiPlayerbot.MaxRandomBots') === 0) return { lines: [t('raids.sayNoBots', 'This realm has no bots: no raid and no dungeon.')], closed };
  const stage = releasedStage();
  if (botRaidNumber(RAID('Enable')) !== null) {
    const time = `${String(botRaidNumber(RAID('Hour')) ?? 21).padStart(2, '0')}:00`;
    const before = lines.length;
    if (botRaidNumber(RAID('Enable')) === 1) for (const raid of RAIDS) {
      const n = botRaidNumber(raid.bots);
      if (!n) continue;
      if (stage < raid.stage) closed.push(raid.id);
      else lines.push(t('raids.sayRaid', '{day} from {time}, up to {n} bots of each side raid {raid}.', { day: daysSaid(raidDays(raid)), time, n, raid: RAID_NAMES[raid.id]() }));
    }
    if (lines.length === before) lines.push(t('raids.sayNoRaid', 'No evening raids.'));
  }
  if (botRaidNumber(DUNGEON('Enable')) === 1) {
    const wanted = botTier(), tier = Math.min(wanted, stage < 1 ? 0 : stage < 2 ? 1 : 2);
    const runs = botRaidNumber(DUNGEON('Level60RunsPerDay')), top = botRaidNumber(DUNGEON('MaxLevel'));
    if (tier < wanted && !(top && top < 60)) closed.push('tier');
    if (top && top < 60) lines.push(t('raids.sayMaxLevel', 'All day, groups of bots run dungeons, up to level {n}.', { n: top }));
    else lines.push(`${DUNGEONS_SAID[tier]()}${runs ? ` ${t('raids.sayRuns', 'A level 60 bot does {n} a day at most.', { n: runs })}` : ''}`);
  } else lines.push(t('raids.sayNoDungeon', 'Bots run no dungeons on their own.'));
  return { lines, closed };
}
// The default of the installed CoA Bots (its .conf.dist), else the catalog's.
const moduleDefault = setting => setting.dist ?? (setting.default === undefined ? undefined : String(setting.default));
// The keys of the page that are not at their default (on a realm: that the realm keeps for itself).
function movedOf(keys) {
  const realm = !!App.state.conf?.realm?.key;
  return keys.map(settingOf).filter(setting => setting && setting.origin !== 'mode' && (realm ? setting.origin === 'own' : moduleDefault(setting) !== undefined && pendingOr(setting) !== moduleDefault(setting)));
}
const botRaidsMoved = () => movedOf(BOT_RAIDS_KEYS);
// The line under the sentences: when a change applies, and the way back.
function saidFoot(page, moved, when) {
  const realm = !!App.state.conf?.realm?.key;
  return `<div class="raids-foot"><span class="muted">${esc(when)}</span><button class="button ghost small" data-action="raids-reset" data-page="${page}" ${moved.length ? '' : 'disabled'}>${icon('refresh')}${esc(realm ? t('raids.follow', 'Follow Conquest of Azeroth') : t('raids.defaults', 'Back to the defaults'))}</button></div>`;
}
function botRaidsSaid() {
  const { lines, closed } = botRaidsPlan();
  const stage = settingOf(STAGE_KEY);
  const warn = closed.length && stage ? `<p class="raids-closed">${icon('info')}<span>${esc(t('raids.closed', 'Part of this is closed on this realm: its released content stops at « {stage} ».', { stage: stageName(releasedStage()) }))}</span><button class="button ghost small" data-action="since-goto" data-group="${esc(stage.group)}" data-row="${esc(`${stage.file}|${stage.key}`)}">${esc(t('raids.openStage', 'Change the released content'))}</button></p>` : '';
  return `<h4>${esc(t('raids.onRealm', 'On this realm'))}</h4>${lines.map(line => `<p>${esc(line)}</p>`).join('')}${warn}
${saidFoot('bot-raids', botRaidsMoved(), t('raids.applied', 'A running world applies a change as soon as you save.'))}`;
}
// A bar being moved changes its sentence, never the page under the mouse.
function patchBotRaids() {
  const box = document.querySelector('#raids-said');
  if (box) box.innerHTML = box.dataset.page === 'bot-battlegrounds' ? botBattlesSaid() : botRaidsSaid();
}

const raidLocked = setting => (setting.origin === 'mode' ? ' disabled' : '');
// A bar from min to max; a value written by hand outside it stays a number field.
// step: a setting in seconds moved by whole minutes.
function raidBar(setting, min, max, say = String, step = 1) {
  const number = botRaidNumber(setting.key);
  if (!Number.isInteger(number) || number < min || number > max || (number - min) % step) return control(setting);
  const attrs = `data-raid-bar="${esc(setting.key)}" data-conf-file="${esc(setting.file)}" data-conf-key="${esc(setting.key)}" data-conf-kind="${esc(setting.kind)}" aria-label="${esc(loc(setting.label))}"${raidLocked(setting)}`;
  const said = say(number), typed = step === 1 && setting.key !== RAID('Hour');
  return `<span class="raid-bar"><input type="range" min="${min}" max="${max}" step="${step}" value="${number}" ${attrs} aria-valuetext="${esc(said)}">${typed ? `<input class="num-input" type="number" min="${min}" max="${setting.max ?? max}" step="1" value="${number}" ${attrs}>` : ''}<b data-raid-value${typed && said === String(number) ? ' hidden' : ''}>${esc(said)}</b></span>`;
}
const raidPick = (action, names, on, setting) => `<span class="raid-pick" role="group">${names.map((name, i) => `<button type="button" aria-pressed="${i === on}" class="${i === on ? 'on' : ''}" data-action="${action}" data-value="${i}"${raidLocked(setting)}>${esc(name)}</button>`).join('')}</span>`;
const RAID_SAYS = {
  [RAID('Hour')]: n => `${String(n).padStart(2, '0')}:00`,
  [DUNGEON('GroupsPerFaction')]: n => (n ? String(n) : t('raids.auto', 'Automatic')),
  [DUNGEON('MaxLevel')]: n => (n ? String(n) : t('raids.noLimit', 'No limit')),
};
const RAID_BARS = { [RAID('Hour')]: [0, 23], [RAID('MinItemLevel')]: [50, 66], [DUNGEON('Level60RunsPerDay')]: () => [0, wideSims() ? 12 : 6], [DUNGEON('GroupsPerFaction')]: () => [0, wideSims() ? 40 : 10], [RAID('AwayMinutes')]: [0, 180], [DUNGEON('MaxLevel')]: [0, 60] };

const barOf = (bars, key) => (typeof bars[key] === 'function' ? bars[key]() : bars[key]);
function botRaidRow(key) {
  const setting = settingOf(key);
  if (!setting) { const later = (App.state.conf.upcoming || []).find(item => item.key === key); return later ? upcomingRow(later) : ''; }
  if (key === DUNGEON('MythicMinItemLevel')) return '';
  if (key === DUNGEON('HeroicMinItemLevel')) {
    const mythic = settingOf(DUNGEON('MythicMinItemLevel'));
    if (!mythic) return settingRow(setting);
    const changed = [setting, mythic].some(item => App.state.pending[pendingKey(item.file, item.key)] !== undefined);
    return settingRow(setting, { changed, label: t('raids.tier', 'Highest difficulty'), help: t('raids.tierHelp', 'Only for level 60 groups with the gear for it, and once the realm has released it.'), control: raidPick('raids-tier', TIERS.map(name => name()), botTier(), setting) });
  }
  const raid = RAIDS.find(item => item.bots === key);
  if (raid) {
    const list = settingOf(raid.days), day = raid.id === 'ZulGurub' && settingOf(RAID('ZulGurubWeekday')), from = list || day;
    const on = raidDays(raid);
    const pick = from ? `<span class="raid-pick" role="group" aria-label="${esc(t('raids.evenings', 'Evenings'))}">${DAYS.map(([name], i) => `<button type="button" aria-pressed="${on.includes(i)}" class="${on.includes(i) ? 'on' : ''}" data-action="raids-day" data-raid="${raid.id}" data-value="${i}"${raidLocked(from)}>${esc(name())}</button>`).join('')}</span>` : '';
    const changed = [setting, from].some(item => item && App.state.pending[pendingKey(item.file, item.key)] !== undefined);
    return settingRow(setting, { changed, label: RAID_NAMES[raid.id](), help: raid.id === 'Onyxia' ? loc(setting.help) : raid.id === 'MoltenCore' && wideSims() ? t('raids.botsHelp40', 'Bots of each side. 40: two groups of 20. 0: no raid.') : t('raids.botsHelp', 'Bots of each side. 0: no raid.'), control: `<span class="raid-both">${raidBar(setting, 0, wideSims() ? raid.max : raid.old)}${pick}</span>` });
  }
  if (key === DUNGEON('GroupsPerFaction')) return settingRow(setting, { label: t('raids.groups', 'Groups at the same time, per side'), help: t('raids.groupsHelp', 'Automatic: one group for 250 bots online.'), control: raidBar(setting, ...barOf(RAID_BARS, key), RAID_SAYS[key]) });
  const bar = barOf(RAID_BARS, key);
  return settingRow(setting, bar ? { control: raidBar(setting, ...bar, RAID_SAYS[key]) } : {});
}

// Asked of the module (user, 23/12): said greyed until the installed CoA Bots has the key, never written before.
const BOT_RAIDS_LATER = [
  [RAID('MoltenCoreDays'), () => t('raids.laterDays', 'Raid evenings'), () => t('raids.laterDaysHelp', 'Choose the days, for each raid.')],
  [RAID('OnyxiaBots'), () => t('raids.laterRaids', 'More raids'), () => t('raids.laterRaidsHelp', "Onyxia's Lair and Blackwing Lair.")],
  [DUNGEON('MaxLevel'), () => t('raids.laterLevel', 'Highest dungeon level'), () => t('raids.laterLevelHelp', 'Above it, bots stop running dungeons on their own.')],
];
function laterRows(list) {
  const rows = list.filter(([key]) => !settingOf(key)).map(([, name, help]) => `<div class="conf-row conf-off conf-upcoming"><div class="conf-label"><strong>${esc(name())}</strong><p>${esc(help())}</p></div></div>`).join('');
  return rows ? `<h4 class="preset-head">${esc(t('raids.later', 'Not in your CoA Bots version yet'))}</h4>${rows}` : '';
}
const pageBlock = (title, keys, row, note = '') => { const rows = keys.map(row).join(''); return rows ? `<h4 class="preset-head">${esc(title)}</h4>${note ? `<p class="muted small">${esc(note)}</p>` : ''}${rows}` : ''; };
const plainRow = key => (settingOf(key) ? settingRow(settingOf(key)) : '');

VIRTUAL_TABS['bot-raids'] = {
  icon: 'swords', label: () => t('raids.title2', 'Raids & dungeons'),
  view() {
    const advanced = !!App.state.settings?.advancedSettings;
    return `<p class="muted">${esc(t('raids.lead', 'What bots do when nobody plays with them: they come back with loot, wear it and sell it.'))}</p>
      <div class="raids-said" id="raids-said" data-page="bot-raids" aria-live="polite">${botRaidsSaid()}</div>
      ${pageBlock(t('raids.evening', 'Evening raids'), BOT_RAIDS, botRaidRow)}
      ${pageBlock(t('raids.dungeons', 'Dungeons the bots run on their own'), BOT_DUNGEONS, botRaidRow)}
      ${advanced ? pageBlock(t('raids.fine', 'Fine tuning of the dungeons'), [DUNGEON('HeroicMinItemLevel'), DUNGEON('MythicMinItemLevel'), ...BOT_DUNGEONS_FINE], plainRow) : ''}
      ${laterRows(BOT_RAIDS_LATER)}`;
  },
};

// The player's own item levels, kept when a difficulty is switched off (0), so switching it on again gives them back.
const tierMemory = () => { try { return JSON.parse(localStorage.getItem('botTierLevels') || '{}') || {}; } catch { return {}; } };
function rememberTier(setting) {
  const number = botRaidNumber(setting.key);
  if (!number) return;
  try { localStorage.setItem('botTierLevels', JSON.stringify({ ...tierMemory(), [`${confRealm()}|${setting.key}`]: number })); } catch {}
}
Object.assign(App.actions, {
  // One evening on or off; with a CoA Bots that has only the Zul'Gurub day, the day. The last evening stays: no raid is
  // 0 bots, an empty list means something else to the module.
  'raids-day': button => {
    const raid = RAIDS.find(item => item.id === button.dataset.raid), list = raid && settingOf(raid.days), day = Number(button.dataset.value);
    if (list) {
      const on = raidDays(raid), next = on.includes(day) ? on.filter(item => item !== day) : [...on, day].sort();
      if (next.length) prepareValue(list, next.join(','));
    } else if (settingOf(RAID('ZulGurubWeekday'))) prepareValue(settingOf(RAID('ZulGurubWeekday')), day);
    App.refresh('server');
  },
  'raids-tier': button => {
    const heroic = settingOf(DUNGEON('HeroicMinItemLevel')), mythic = settingOf(DUNGEON('MythicMinItemLevel'));
    if (!heroic || !mythic) return;
    const tier = Number(button.dataset.value);
    [heroic, mythic].forEach(rememberTier);
    const level = setting => botRaidNumber(setting.key) || Number(setting.value) || tierMemory()[`${confRealm()}|${setting.key}`] || Number(setting.coaValue) || Number(moduleDefault(setting));
    prepareValue(heroic, tier >= 1 ? level(heroic) : 0);
    // Normal leaves the mythic level as it is: the module reads heroic 0 as « neither ».
    if (tier >= 1) prepareValue(mythic, tier === 2 ? level(mythic) : 0);
    App.refresh('server');
  },
  // CoA: the defaults are prepared, written at Save. A realm: its own values of this page go, it follows CoA again.
  'raids-reset': button => guard(async () => {
    const moved = movedOf(button.dataset.page === 'bot-battlegrounds' ? BOT_BATTLES_KEYS : BOT_RAIDS_KEYS);
    if (!moved.length) return;
    if (!confRealm()) { for (const setting of moved) prepareValue(setting, moduleDefault(setting)); App.refresh('server'); return; }
    await App.api.saveServerSettings(moved.map(({ file, key }) => ({ file, key, reset: true })), confRealm());
    for (const setting of moved) delete App.state.pending[pendingKey(setting.file, setting.key)];
    toast(t('raids.followDone', 'This page follows Conquest of Azeroth again.'), 'success');
    await loadConf();
  }, button),
});
document.addEventListener('input', event => {
  const key = event.target.dataset?.raidBar;
  if (!key) return;
  const said = (RAID_SAYS[key] || BATTLE_SAYS[key] || String)(Number(event.target.value));
  const box = event.target.parentElement;
  for (const twin of box?.querySelectorAll('[data-raid-bar]') || []) { if (twin !== event.target) twin.value = event.target.value; if (twin.type === 'range') twin.setAttribute('aria-valuetext', said); }
  const value = box?.querySelector('[data-raid-value]');
  if (value) { value.textContent = said; value.hidden = !!box.querySelector('input[type="number"]') && said === event.target.value; }
});

// ---------------------------------------------------------------- Bot battlegrounds
// User, 24/12: « définir que les bots simulent d'autres types de BG […] ça peut même mériter un espace dédié ».
const SIM = name => `AiPlayerbot.CoaWorld.BgSim.${name}`;
const JOIN = 'AiPlayerbot.RandomBotJoinBG', AUTO = 'AiPlayerbot.RandomBotAutoJoinBG', EXTRA = 'DungeonClear.BgQueueFill.Enable';
const BATTLES = [
  [SIM('WarsongWeight'), () => t('battles.warsong', 'Warsong Gulch')], [SIM('ArathiWeight'), () => t('battles.arathi', 'Arathi Basin')], [SIM('AlteracWeight'), () => t('battles.alterac', 'Alterac Valley')],
  [SIM('EyeOfTheStormWeight'), () => t('battles.eye', 'Eye of the Storm')], [SIM('AkhenWeight'), () => t('battles.akhen', 'Akhen City Ruins')],
];
const BATTLES_SIM = [SIM('Enable'), SIM('WarsongWeight'), SIM('Matches'), SIM('IntervalSeconds'), SIM('MatchesPerDay'), SIM('MinLevel'), SIM('MaxLevel')];
const PVP = name => `AiPlayerbot.CoaWorld.Pvp.${name}`;
const TEAM = 'AiPlayerbot.RandomBotArenaTeam';
// Real battles the bots keep going: [key, name, bots of one battle].
const REAL = [
  [`${AUTO}WSCount`, BATTLES[0][1], 20], [`${AUTO}ABCount`, BATTLES[1][1], 30], [`${AUTO}AVCount`, BATTLES[2][1], 80], [`${AUTO}EYCount`, BATTLES[3][1], 30], [`${AUTO}AkhenCount`, BATTLES[4][1], 10],
];
const ARENAS = [[`${AUTO}RatedArena2v2Count`, () => t('battles.arena2', '2v2 arena'), 4], [`${AUTO}RatedArena3v3Count`, () => t('battles.arena3', '3v3 arena'), 6]];
const ARENA_PCT = 'AiPlayerbot.RandomBotArenaPct', TEAMS = [`${TEAM}2v2Count`, `${TEAM}3v3Count`];
const BATTLES_ARENAS = [ARENA_PCT, ...ARENAS.map(([key]) => key), ...TEAMS, PVP('RegularsPct')];
// User, 24/12: arena bots are a share of the realm (4 % of 1500: 60). The two team counts replace it for their format:
// fine tuning, still shown once one is changed, as the share alone would then say something false.
const arenaKeys = () => (settingOf(ARENA_PCT) ? BATTLES_ARENAS.filter(key => !TEAMS.includes(key)) : BATTLES_ARENAS);
const teamsApart = () => !!settingOf(ARENA_PCT) && (App.state.settings?.advancedSettings || movedOf(TEAMS).length > 0);
const botsSaid = n => t('battles.botsSaid', '{n} bots', { n });
// -1: the team count follows the share (Squidbot, 24/12), offered only by a module that ships it as its default.
const teamSaid = size => n => (n < 0 ? t('battles.teamAuto', 'Auto (follows the share)') : botsSaid(n * size));
const teamBar = key => [moduleDefault(settingOf(key)) === '-1' || botRaidNumber(key) === -1 ? -1 : 0, 100];
const BATTLES_REAL = REAL.map(([key]) => key);
const BATTLES_LOOT = [SIM('Shop'), PVP('ArenaShopPiecesPerWeek'), SIM('RepShop')];
const BATTLES_FINE = [`${AUTO}MaxSharePct`, 'AiPlayerbot.RandomBotAutoJoinAkhenBrackets', 'AiPlayerbot.RandomBotArenaPairing', `${TEAM}MinRating`, `${TEAM}MaxRating`, SIM('BotCooldownMinutes'), SIM('Announce'), SIM('ReplaceAutoJoin'), EXTRA, SIM('ShopEveryMinutes'), SIM('ShopPieces')];
const BOT_BATTLES_KEYS = [...new Set([...BATTLES_SIM, ...BATTLES.map(([key]) => key), JOIN, AUTO, ...BATTLES_ARENAS, ...BATTLES_REAL, ...BATTLES_LOOT, ...BATTLES_FINE])];
PAGE_KEYS['bot-battlegrounds'] = { keys: BOT_BATTLES_KEYS, shown: conf => conf.settings.some(setting => setting.key === SIM('Enable') || setting.key === JOIN) };
const BATTLE_SAYS = {
  [SIM('IntervalSeconds')]: n => t('battles.minutes', '{n} min', { n: n / 60 }),
  [SIM('MatchesPerDay')]: n => (n ? String(n) : t('raids.noLimit', 'No limit')),
  // « up to »: the module also holds them to a part of the level 60 bots online.
  [ARENA_PCT]: n => t('battles.upToBots', 'up to {n} bots', { n: Math.round((botRaidNumber('AiPlayerbot.MaxRandomBots') || 0) * n / 100) }),
  [TEAMS[0]]: teamSaid(2), [TEAMS[1]]: teamSaid(3),
};
const BATTLE_BARS = { [SIM('Matches')]: () => (hasBattleTypes() ? [0, 20] : [1, 10]), [SIM('IntervalSeconds')]: [60, 3600, 60], [SIM('MinLevel')]: [10, 60], [SIM('MaxLevel')]: [10, 60], [ARENA_PCT]: [0, 10], [TEAMS[0]]: () => teamBar(TEAMS[0]), [TEAMS[1]]: () => teamBar(TEAMS[1]), [PVP('RegularsPct')]: [0, 100], [PVP('ArenaShopPiecesPerWeek')]: [0, 17], ...Object.fromEntries([...REAL.map(([key]) => [key, [0, 5]]), ...ARENAS.map(([key]) => [key, [0, 10]])]) };
const hasBattleTypes = () => !!settingOf(SIM('WarsongWeight'));
const drawnBattles = () => (hasBattleTypes() ? BATTLES.filter(([key]) => botRaidNumber(key) > 0) : BATTLES.slice(0, 2)).map(([, name]) => name());

function botBattlesPlan() {
  if (botRaidNumber('AiPlayerbot.MaxRandomBots') === 0) return [t('battles.sayNoBots', 'This realm has no bots: no battleground without players.')];
  const lines = [], joins = botRaidNumber(JOIN) !== 0;
  // The module: real battles of bots need « Bots join battlegrounds », and stop with « No battlegrounds of bots only ».
  const real = joins && botRaidNumber(AUTO) === 1 && botRaidNumber(SIM('ReplaceAutoJoin')) !== 1;
  const kept = list => (real ? list.map(([key, name, bots]) => ({ n: botRaidNumber(key) || 0, name: name(), bots })).filter(item => item.n > 0) : []);
  const fields = kept(REAL), arenas = kept(ARENAS), bots = list => list.reduce((sum, item) => sum + item.n * item.bots, 0), said = list => list.map(item => `${item.n}\u00a0×\u00a0${item.name}`).join(', ');
  if (fields.length || arenas.length) lines.push(t('battles.sayAbout', 'About {n} bots in battlegrounds and {m} in arenas at any time, when enough level 60 bots are online.', { n: bots(fields), m: bots(arenas) }));
  lines.push(joins ? t('battles.sayJoin', 'When you queue, bots of your level join both sides.')
    : botRaidNumber(EXTRA) === 1 ? t('battles.sayExtra', 'When you queue, the server logs in extra bots for both sides.')
      : t('battles.sayAlone', 'Bots do not join your battlegrounds: you wait for other players.'));
  if (fields.length || arenas.length) lines.push(t('battles.sayReal2', 'Bots play these among themselves, and you can join: {list}.', { list: said([...arenas, ...fields]) }));
  if (!fields.length && !arenas.length) lines.push(t('battles.sayNoReal', 'Bots play no battleground and no arena among themselves.'));
  const names = drawnBattles(), matches = botRaidNumber(SIM('Matches')) ?? 2;
  if (botRaidNumber(SIM('Enable')) === 1 && names.length && matches) {
    const low = botRaidNumber(SIM('MinLevel')) ?? 10, high = botRaidNumber(SIM('MaxLevel')) ?? 60, day = botRaidNumber(SIM('MatchesPerDay'));
    lines.push(t('battles.saySim', 'While no player is queued, bots also play simulated battlegrounds: {list}. Up to {n} at the same time.', { list: names.join(', '), n: matches })
      + (day ? ` ${t('battles.sayDay', 'At most {n} a day.', { n: day })}` : '') + (low > 10 || high < 60 ? ` ${t('battles.sayLevels', 'Levels {low} to {high}.', { low, high })}` : ''));
  } else lines.push(t('battles.sayNoSim', 'No simulated battlegrounds.'));
  return lines;
}
// The older switches of this page are read by the world at its start only: said as soon as one of them is among the changes.
function botBattlesSaid() {
  return `<h4>${esc(t('raids.onRealm', 'On this realm'))}</h4>${botBattlesPlan().map(line => `<p>${esc(line)}</p>`).join('')}
    ${saidFoot('bot-battlegrounds', movedOf(BOT_BATTLES_KEYS), t('battles.applied', 'Each setting says when a change applies.'))}`;
}
function battleRow(key) {
  const setting = settingOf(key);
  if (!setting) return '';
  if (key === SIM('WarsongWeight')) {
    const changed = BATTLES.some(([name]) => App.state.pending[pendingKey('playerbots.conf', name)] !== undefined);
    const boxes = BATTLES.filter(([name]) => settingOf(name)).map(([name, say]) => `<button type="button" class="${botRaidNumber(name) > 0 ? 'on' : ''}" aria-pressed="${botRaidNumber(name) > 0}" data-action="battle-type" data-key="${esc(name)}"${raidLocked(settingOf(name))}>${esc(say())}</button>`).join('');
    return settingRow(setting, { changed, label: t('battles.types', 'Battlegrounds they simulate'), help: t('battles.typesHelp', 'Pick one or more. Alterac Valley: level 60 bots only.'), control: `<span class="raid-pick battle-pick" role="group">${boxes}</span>` });
  }
  // The catalog's help names two battlegrounds: with the types below, they are said there.
  if (key === SIM('Enable') && hasBattleTypes()) return settingRow(setting, { help: t('battles.simHelp', 'While no real player is queued, bots of one level bracket leave for a battleground, Alliance against Horde, and come back 10 to 25 minutes later with a win or a loss and the honor it gives.') });
  if (key === SIM('MatchesPerDay')) return settingRow(setting);
  const bar = barOf(BATTLE_BARS, key);
  const one = [...REAL, ...ARENAS].find(([name]) => name === key), team = key === `${TEAM}2v2Count` ? 2 : key === `${TEAM}3v3Count` ? 3 : 0;
  if (one) {
    const arena = ARENAS.includes(one);
    // At 40 %, the share as shipped (Squidbot, 24/12); a count above 1 is never held back.
    const waits = settingOf(`${AUTO}AkhenCount`) && botRaidNumber(`${AUTO}MaxSharePct`) === 40 ? { [`${AUTO}AkhenCount`]: 430, [`${AUTO}EYCount`]: 650 }[key] : 0;
    return settingRow(setting, { label: one[1](), help: `${arena ? t('battles.arenaHelp', 'Rated matches at the same time, among bots; you can queue against them.') : t('battles.fieldHelp', 'Battles at the same time, among bots; you can join them.')} ${t('battles.oneTakes', 'Each takes about {n} level 60 bots. 0: only when you queue.', { n: one[2] })}${waits ? ` ${t('battles.fieldWaits', 'At 1, it waits until about {n} level 60 bots are online.', { n: waits })}` : ''}`, control: raidBar(setting, ...bar) });
  }
  if (team) return settingRow(setting, { help: `${t('battles.teamHelp', '{n} bots in each team. More teams: more different opponents.', { n: team })}${settingOf(ARENA_PCT) ? ` ${t('battles.teamReplaces', 'A number here replaces the share of arena bots for this format. 0: no team.')}` : ''}`, control: raidBar(setting, ...bar, BATTLE_SAYS[key]) });
  if (key === SIM('IntervalSeconds')) return settingRow(setting, { label: t('battles.every', 'A new one every'), help: t('battles.everyHelp', 'Time between two starts.'), control: raidBar(setting, bar[0], bar[1], BATTLE_SAYS[key], bar[2]) });
  return settingRow(setting, bar ? { control: raidBar(setting, bar[0], bar[1], BATTLE_SAYS[key]) } : {});
}
const BATTLES_LATER = [
  [`${AUTO}AkhenCount`, () => t('battles.akhen', 'Akhen City Ruins'), () => t('battles.laterAkhen', 'Real battles among bots, that you can join.')],
  [SIM('WarsongWeight'), () => t('battles.types', 'Battlegrounds they simulate'), () => t('battles.laterTypes', 'Today Warsong Gulch and Arathi Basin. Later: Alterac Valley, Eye of the Storm and Akhen City Ruins too.')],
  [SIM('MatchesPerDay'), () => t('battles.laterPace', 'How many a day, and for which levels'), () => t('battles.laterPaceHelp', 'A daily limit, a lowest and a highest level.')],
];
VIRTUAL_TABS['bot-battlegrounds'] = {
  icon: 'trophy', label: () => t('battles.title2', 'PvP'),
  view() {
    return `<p class="muted">${esc(t('battles.lead2', 'Who you meet in battlegrounds and arenas, and what bots play when you are elsewhere.'))}</p>
      <div class="raids-said each-when" id="raids-said" data-page="bot-battlegrounds" aria-live="polite">${botBattlesSaid()}</div>
      ${pageBlock(t('battles.queues', 'Your queues'), [JOIN, AUTO], plainRow)}
      ${pageBlock(t('battles.arenas', 'Arenas'), arenaKeys(), battleRow, settingOf(`${AUTO}AkhenCount`) ? t('battles.arenaNeeds', 'Arenas need about 20 level 60 bots online; on a small realm matches come with pauses.') : '')}
      ${teamsApart() ? pageBlock(t('battles.teams', 'Arena teams'), TEAMS, battleRow) : ''}
      ${pageBlock(t('battles.fields', 'Battlegrounds bots play for real'), BATTLES_REAL, battleRow)}
      ${pageBlock(t('battles.sim', 'Simulated battlegrounds'), BATTLES_SIM, battleRow)}
      ${pageBlock(t('battles.loot', 'What bots do with what they win'), BATTLES_LOOT, battleRow)}
      ${App.state.settings?.advancedSettings ? pageBlock(t('battles.fine', 'Fine tuning'), BATTLES_FINE, plainRow) : ''}
      ${laterRows(BATTLES_LATER)}`;
  },
};
Object.assign(App.actions, {
  // On: the share it had, else 1. The last one stays: no simulated battleground is the switch above.
  'battle-type': button => {
    const setting = settingOf(button.dataset.key);
    if (!setting) return;
    const on = botRaidNumber(setting.key) > 0;
    if (on && drawnBattles().length < 2) return;
    prepareValue(setting, on ? 0 : Number(setting.value) || Number(setting.coaValue) || Number(moduleDefault(setting)) || 1);
    App.refresh('server');
  },
});
