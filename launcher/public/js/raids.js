'use strict';
// Bot raids and dungeons (0.6.5, user 23/12: « avoir un endroit où on peut set justement les donjons et les raids et les
// donjons simulés »): what the bots do on their own, per realm, with what the realm will do said in a few sentences.
// Every row is a setting of the catalog: nothing is written before Save, and no default is changed here.
const RAID = name => `AiPlayerbot.CoaWorld.RaidSim.${name}`;
const DUNGEON = name => `AiPlayerbot.CoaWorld.DungeonSim.${name}`;
const STAGE_KEY = 'Ascension.CallboardCache.ReleaseStage';
const BOT_RAIDS = [RAID('Enable'), RAID('Hour'), RAID('MoltenCoreBots'), RAID('ZulGurubBots'), RAID('ZulGurubWeekday'), RAID('MinItemLevel')];
const BOT_DUNGEONS = [DUNGEON('Enable'), DUNGEON('HeroicMinItemLevel'), DUNGEON('MythicMinItemLevel'), DUNGEON('Level60RunsPerDay'), DUNGEON('GroupsPerFaction')];
// With Advanced settings: the item levels behind the difficulty, and the pace.
const BOT_DUNGEONS_FINE = [DUNGEON('Level60AwayPercent'), DUNGEON('MaxBossesPerRun'), DUNGEON('XpPct'), DUNGEON('FactionIntervalSeconds'), DUNGEON('BotCooldownMinutes'), DUNGEON('Reputation')];
const BOT_RAIDS_KEYS = [...BOT_RAIDS, ...BOT_DUNGEONS, ...BOT_DUNGEONS_FINE];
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

// What the realm will do, from the values on the page: { lines, closed }.
function botRaidsPlan() {
  const lines = [], closed = [];
  if (botRaidNumber('AiPlayerbot.MaxRandomBots') === 0) return { lines: [t('raids.sayNoBots', 'This realm has no bots: no raid and no dungeon.')], closed };
  const stage = releasedStage();
  if (botRaidNumber(RAID('Enable')) !== null) {
    const core = botRaidNumber(RAID('MoltenCoreBots')) || 0, gurub = botRaidNumber(RAID('ZulGurubBots')) || 0;
    const time = `${String(botRaidNumber(RAID('Hour')) ?? 21).padStart(2, '0')}:00`;
    const day = DAYS[Math.min(6, Math.max(0, botRaidNumber(RAID('ZulGurubWeekday')) ?? 5))][1]();
    const before = lines.length;
    if (botRaidNumber(RAID('Enable')) === 1) {
      if (core && stage >= 4) lines.push(t('raids.sayMolten', 'Every evening from {time}, up to {n} bots of each side raid Molten Core.', { time, n: core }));
      if (gurub && stage >= 3) lines.push(t('raids.sayGurub', "{day} from {time}, up to {n} bots of each side go to Zul'Gurub.", { day, time, n: gurub }));
      if (core && stage < 4) closed.push('Molten Core');
      if (gurub && stage < 3) closed.push("Zul'Gurub");
    }
    if (lines.length === before) lines.push(t('raids.sayNoRaid', 'No evening raids.'));
  }
  if (botRaidNumber(DUNGEON('Enable')) === 1) {
    const wanted = botTier(), tier = Math.min(wanted, stage < 1 ? 0 : stage < 2 ? 1 : 2);
    if (tier < wanted) closed.push('tier');
    const runs = botRaidNumber(DUNGEON('Level60RunsPerDay'));
    lines.push(`${DUNGEONS_SAID[tier]()}${runs ? ` ${t('raids.sayRuns', 'A level 60 bot does {n} a day at most.', { n: runs })}` : ''}`);
  } else lines.push(t('raids.sayNoDungeon', 'Bots run no dungeons on their own.'));
  return { lines, closed };
}
// The default of the installed CoA Bots (its .conf.dist), else the catalog's.
const moduleDefault = setting => setting.dist ?? (setting.default === undefined ? undefined : String(setting.default));
// The keys of the page that are not at their default (on a realm: that the realm keeps for itself).
function botRaidsMoved() {
  const realm = !!App.state.conf?.realm?.key;
  return BOT_RAIDS_KEYS.map(settingOf).filter(setting => setting && setting.origin !== 'mode' && (realm ? setting.origin === 'own' : moduleDefault(setting) !== undefined && pendingOr(setting) !== moduleDefault(setting)));
}
function botRaidsSaid() {
  const { lines, closed } = botRaidsPlan();
  const realm = !!App.state.conf?.realm?.key;
  const stage = settingOf(STAGE_KEY);
  const warn = closed.length && stage ? `<p class="raids-closed">${icon('info')}<span>${esc(t('raids.closed', 'Part of this is closed on this realm: its released content stops at « {stage} ».', { stage: stageName(releasedStage()) }))}</span><button class="button ghost small" data-action="since-goto" data-group="${esc(stage.group)}" data-row="${esc(`${stage.file}|${stage.key}`)}">${esc(t('raids.openStage', 'Change the released content'))}</button></p>` : '';
  return `<h4>${esc(t('raids.onRealm', 'On this realm'))}</h4>${lines.map(line => `<p>${esc(line)}</p>`).join('')}${warn}
    <div class="raids-foot"><span class="muted">${esc(t('raids.applied', 'A running world applies a change as soon as you save.'))}</span><button class="button ghost small" data-action="raids-reset" ${botRaidsMoved().length ? '' : 'disabled'}>${icon('refresh')}${esc(realm ? t('raids.follow', 'Follow Conquest of Azeroth') : t('raids.defaults', 'Back to the defaults'))}</button></div>`;
}
// A bar being moved changes its sentence, never the page under the mouse.
function patchBotRaids() {
  const box = document.querySelector('#raids-said');
  if (box) box.innerHTML = botRaidsSaid();
}

const raidLocked = setting => (setting.origin === 'mode' ? ' disabled' : '');
// A bar from min to max; a value written by hand outside it stays a number field.
function raidBar(setting, min, max, say = String) {
  const number = botRaidNumber(setting.key);
  if (!Number.isInteger(number) || number < min || number > max) return control(setting);
  return `<span class="raid-bar"><input type="range" min="${min}" max="${max}" step="1" value="${number}" data-raid-bar="${esc(setting.key)}" data-conf-file="${esc(setting.file)}" data-conf-key="${esc(setting.key)}" data-conf-kind="${esc(setting.kind)}" aria-label="${esc(loc(setting.label))}" aria-valuetext="${esc(say(number))}"${raidLocked(setting)}><b data-raid-value>${esc(say(number))}</b></span>`;
}
const raidPick = (action, names, on, setting) => `<span class="raid-pick" role="group">${names.map((name, i) => `<button type="button" aria-pressed="${i === on}" class="${i === on ? 'on' : ''}" data-action="${action}" data-value="${i}"${raidLocked(setting)}>${esc(name)}</button>`).join('')}</span>`;
const RAID_SAYS = {
  [RAID('Hour')]: n => `${String(n).padStart(2, '0')}:00`,
  [DUNGEON('GroupsPerFaction')]: n => (n ? String(n) : t('raids.auto', 'Automatic')),
};
const RAID_BARS = { [RAID('Hour')]: [0, 23], [RAID('MoltenCoreBots')]: [0, 20], [RAID('ZulGurubBots')]: [0, 10], [RAID('MinItemLevel')]: [50, 66], [DUNGEON('Level60RunsPerDay')]: [0, 6], [DUNGEON('GroupsPerFaction')]: [0, 10] };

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
  if (key === RAID('ZulGurubWeekday')) return settingRow(setting, { help: t('raids.dayHelp', "The evening of the week the bots go to Zul'Gurub."), control: raidPick('raids-day', DAYS.map(([name]) => name()), botRaidNumber(key), setting) });
  if (key === DUNGEON('GroupsPerFaction')) return settingRow(setting, { label: t('raids.groups', 'Groups at the same time, per side'), help: t('raids.groupsHelp', 'Automatic: one group for 250 bots online.'), control: raidBar(setting, 0, 10, RAID_SAYS[key]) });
  const bar = RAID_BARS[key];
  return settingRow(setting, bar ? { control: raidBar(setting, ...bar, RAID_SAYS[key]) } : {});
}

// Asked of the module (Pilote, 23/12): shown greyed, no key yet, nothing to write.
const BOT_RAIDS_LATER = [
  [() => t('raids.laterDays', 'Raid evenings'), () => t('raids.laterDaysHelp', 'Choose the days, for each raid.')],
  [() => t('raids.laterRaids', 'Raids the bots do'), () => t('raids.laterRaidsHelp', "Onyxia's Lair and Blackwing Lair.")],
  [() => t('raids.laterLevel', 'Highest dungeon level'), () => t('raids.laterLevelHelp', 'Above it, bots stop running dungeons on their own.')],
];

VIRTUAL_TABS['bot-raids'] = {
  icon: 'swords', label: () => t('raids.title', 'Bot raids and dungeons'),
  view() {
    const advanced = !!App.state.settings?.advancedSettings;
    const block = (title, keys, row = botRaidRow) => { const rows = keys.map(row).join(''); return rows ? `<h4 class="preset-head">${esc(title)}</h4>${rows}` : ''; };
    const plain = key => (settingOf(key) ? settingRow(settingOf(key)) : '');
    return `<p class="muted">${esc(t('raids.lead', 'What bots do when nobody plays with them: they come back with loot, wear it and sell it.'))}</p>
      <div class="raids-said" id="raids-said" aria-live="polite">${botRaidsSaid()}</div>
      ${block(t('raids.evening', 'Evening raids'), BOT_RAIDS)}
      ${block(t('raids.dungeons', 'Dungeons the bots run on their own'), BOT_DUNGEONS)}
      ${advanced ? block(t('raids.fine', 'Fine tuning of the dungeons'), [DUNGEON('HeroicMinItemLevel'), DUNGEON('MythicMinItemLevel'), ...BOT_DUNGEONS_FINE], plain) : ''}
      <h4 class="preset-head">${esc(t('raids.later', 'Not in your CoA Bots version yet'))}</h4>
      ${BOT_RAIDS_LATER.map(([name, help]) => `<div class="conf-row conf-off conf-upcoming"><div class="conf-label"><strong>${esc(name())}</strong><p>${esc(help())}</p></div></div>`).join('')}`;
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
  'raids-day': button => { const setting = settingOf(RAID('ZulGurubWeekday')); if (setting) prepareValue(setting, button.dataset.value); App.refresh('server'); },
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
    const moved = botRaidsMoved();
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
  const said = (RAID_SAYS[key] || String)(Number(event.target.value));
  event.target.setAttribute('aria-valuetext', said);
  const value = event.target.parentElement?.querySelector('[data-raid-value]');
  if (value) value.textContent = said;
});
