'use strict';
// IA MIND+ out of the Modules tab (user, 01/12): a home tile that says at a glance whether Ollama answers and which
// model is there, and a page of its own, simple and easy to read: what works in the order it breaks, a Test, the
// settings, a short how-to, the model's last answers (answers only by default; the players' lines on request) and the
// share of answers the model wrote against the ones the banks had to give.
// The model left video memory after KeepAliveMinutes without a conversation: normal, grey, never red.

// ---------------------------------------------------------------- polling
// The tile: Ollama probed every 30 s. The page: every 5 s (status + probe) and squidbot/watch.json kept asking for
// "mind", so that the running world writes its mind.json.
let mindPolledAt = 0;
let mindPolling = false;
async function mindPoll(force = false) {
  const s = App.state;
  if (mindPolling || !s.server?.path || App.state.config?.edition !== 'server') return;
  const onPage = s.tab === 'mind';
  if (!force && Date.now() - mindPolledAt < (onPage ? 4500 : 29500)) return;
  if (!onPage && s.tab !== 'home') return;
  mindPolling = true;
  mindPolledAt = Date.now();
  try {
    if (s.mind?.known) App.api.mindWatch().catch(() => {});
    const state = await App.api.mindStatus();
    s.mind = state;
    if (!s.mindForm) s.mindForm = { url: state.url, model: state.model, keepAlive: String(state.keepAlive ?? 10) };
    if (state.known) {
      s.mindProbe = await App.api.mindProbe({ url: state.url, model: state.model }).catch(error => ({ ok: false, error: error.message }));
      if (s.mindExe === undefined) s.mindExe = await App.api.mindOllamaExe().catch(() => false);
    }
  } catch {} finally { mindPolling = false; }
  mindRefresh();
}
// The page has fields: no render while one of them has the focus (it would lose what is being typed).
function mindRefresh() {
  if (App.state.tab === 'mind' && document.activeElement?.closest?.('#view input, #view select, #view textarea')) return;
  if (App.state.tab === 'mind' || App.state.tab === 'home') App.render();
}
setInterval(() => { if (App.state.tab === 'mind' || App.state.tab === 'home') mindPoll(); }, 2500);

// ---------------------------------------------------------------- state in words
const mindWorldOn = () => !!App.state.server?.services?.find(service => /world/i.test(service.id) && service.state === 'running');
// off | checking | ready | problem, with the line to say.
function mindSummary() {
  const s = App.state.mind;
  const p = App.state.mindProbe;
  if (!s?.known) return null;
  if (!mindEnable()) return { state: 'off', line: t('mind.tileOff', 'Not enabled · set it up') };
  if (!p) return { state: 'checking', line: t('mind.tileChecking', 'Checking Ollama…') };
  if (!p.ok) return { state: 'problem', line: t('mind.tileNoOllamaShort', 'Ollama does not answer'), hint: t('mind.tileNoOllama', 'On, but Ollama does not answer') };
  if (!p.installed) return { state: 'problem', line: t('mind.tileNoModelShort', 'Model not installed'), hint: t('mind.tileNoModel', 'On, but the model {model} is not installed', { model: s.model }) };
  if (s.live && mindWorldOn() && !s.live.reachable) return { state: 'problem', line: t('mind.tileServerBad', 'The server cannot reach Ollama') };
  return p.loaded ? { state: 'ready', line: t('mind.tileLoadedShort', '{model} · loaded', { model: s.model }), hint: t('mind.tileLoaded', '{model} · in video memory', { model: s.model }) }
    : { state: 'ready', line: t('mind.tileAsleepShort', '{model} · asleep', { model: s.model }), hint: t('mind.tileAsleep', '{model} · asleep, loads on the first message', { model: s.model }) };
}

// The home tile (in the free slot under « Bots dashboard »). Shown with CoA Bots 3.4 or later only.
function mindTile() {
  if (!App.state.mind) { mindPoll(true); return ''; }
  const sum = mindSummary();
  if (!sum) return '';
  const cls = { ready: 'ok', problem: 'warn', off: '', checking: '' }[sum.state];
  return `<button class="side-card verify-card mind-tile ${cls}" data-action="mind-page" title="${esc(sum.hint || sum.line)}">${icon('chat')}<span><strong>IA MIND+</strong><small>${esc(sum.line)}</small></span><i class="light ${sum.state === 'ready' ? 'on' : sum.state === 'problem' ? 'busy' : ''}"></i></button>`;
}

// ---------------------------------------------------------------- page
const mb = bytes => (bytes / 1073741824).toFixed(1);
const clock = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
const secs = ms => (ms / 1000).toFixed(ms < 10000 ? 1 : 0);

function mindStep(state, title, text, action = '') {
  const light = { ok: 'on', bad: 'off', wait: '', warn: 'busy' }[state];
  return `<li class="mind-step ${state}"><span class="light ${light}"></span><div><strong>${esc(title)}</strong>${text ? `<small>${esc(text)}</small>` : ''}${action ? `<div class="mind-step-actions">${action}</div>` : ''}</div></li>`;
}

function mindChecklist() {
  const s = App.state.mind, p = App.state.mindProbe, on = mindEnable(), world = mindWorldOn();
  const steps = [];
  // 1. Ollama answers.
  if (!p) steps.push(mindStep('wait', t('mind.stepOllama', 'Ollama answers'), t('mind.tileChecking', 'Checking Ollama…')));
  else if (p.ok) steps.push(mindStep('ok', t('mind.stepOllama', 'Ollama answers'), t('mind.stepOllamaOk', '{url} · {ms} ms', { url: s.url, ms: p.ms })));
  else {
    const start = p.local && App.state.mindExe ? `<button class="button small" data-action="mind-start-ollama">${icon('play')}${esc(t('mind.startOllama', 'Start Ollama'))}</button>` : '';
    const get = `<button class="button ghost small" data-action="mind-ollama">${icon('external')}${esc(t('mind.getOllama', 'Get Ollama (ollama.com)'))}</button>`;
    steps.push(mindStep('bad', t('mind.stepOllama', 'Ollama answers'), `${s.url} · ${translateError(p.error || '')}`, start + (p.local && App.state.mindExe ? '' : get)));
  }
  // 2. The model is installed (and in video memory, or asleep).
  if (!p?.ok) steps.push(mindStep('wait', t('mind.stepModel', 'The model is installed'), s.model));
  else if (!p.installed) steps.push(mindStep('bad', t('mind.stepModel', 'The model is installed'), t('mind.stepModelMissing', '{model} is not on that PC yet. In a terminal there: ollama pull {model}', { model: s.model }),
    `<button class="button ghost small" data-action="mind-copy" data-text="ollama pull ${esc(s.model)}">${icon('copy')}${esc(t('mind.copyPull', 'Copy the command'))}</button>`));
  else steps.push(mindStep('ok', t('mind.stepModel', 'The model is installed'), p.loaded
    ? t('mind.stepLoaded', '{model} · in video memory ({gb} GB) until {time}', { model: p.installedAs, gb: mb(p.loaded.vram || p.loaded.size), time: clock(p.loaded.expiresAt) })
    : t('mind.stepAsleep', '{model} · asleep: it loads on the first message (normal about {n} minutes after the last conversation)', { model: p.installedAs || s.model, n: 2 * (Number(s.keepAlive) || 10) })));
  // 3. The option is on.
  steps.push(on ? mindStep('ok', t('mind.stepOn', 'IA MIND+ is on'), '')
    : mindStep('bad', t('mind.stepOn', 'IA MIND+ is on'), t('mind.stepOff', 'Off: the bots answer from their message banks.'), `<button class="button small" data-action="mind-switch">${icon('check')}${esc(t('mind.turnOn', 'Turn it on'))}</button>`));
  // 4. The server took these settings.
  const same = s.live && s.live.enable === on && s.live.url.replace(/\/+$/, '') === s.url && (!on || s.live.model === s.model || `${s.live.model}:latest` === s.model || s.live.model === `${s.model}:latest`);
  if (!world) steps.push(mindStep('wait', t('mind.stepServer', 'The server uses these settings'), t('mind.stepServerOff', 'The server is stopped: it takes them at its next start.')));
  else if (!s.live) steps.push(mindStep('wait', t('mind.stepServer', 'The server uses these settings'), t('mind.stepServerWait', 'Waiting for the server to say what it uses (a few seconds)…')));
  else if (!same) steps.push(mindStep('warn', t('mind.stepServer', 'The server uses these settings'), t('mind.stepServerOld', 'The running server still uses older settings.'), `<button class="button small" data-action="mind-save">${icon('refresh')}${esc(t('mind.reload', 'Make it read them again'))}</button>`));
  else if (on && !s.live.reachable) steps.push(mindStep('bad', t('mind.stepServer', 'The server uses these settings'), t('mind.liveBad', 'The server cannot reach Ollama: the bots answer from their banks. {error}', { error: s.live.lastError })));
  else steps.push(mindStep('ok', t('mind.stepServer', 'The server uses these settings'), on ? t('mind.liveOk', 'The server reaches Ollama ({answers} answers since it started).', { answers: s.live.answers }) : ''));
  return `<section class="panel mind-check"><header><h2>${icon('shield')}${esc(t('mind.checkTitle', 'Is it working?'))}</h2></header><ol class="mind-steps">${steps.join('')}</ol></section>`;
}

function mindTry() {
  const a = App.state.mindAsk, p = App.state.mindProbe;
  const body = !a ? `<p class="muted small">${esc(t('mind.tryText', 'Sends one sentence to the model and shows its answer, as a bot would say it. The first answer takes longer when the model is asleep: it loads first.'))}</p>`
    : a.busy ? `<div class="progress indeterminate"><span></span></div><p class="muted small">${esc(t('mind.tryBusy', 'The model is answering… (up to a minute when it has to load)'))}</p>`
      : a.ok ? `<blockquote class="mind-bubble">${esc(a.text || '…')}</blockquote><p class="small ${a.ms > 6000 ? 'warn-text' : 'muted'}">${esc(t('mind.tryTime', 'Answered in {s} s', { s: secs(a.ms) }))}${a.loadMs > 500 ? esc(t('mind.tryLoad', ' (of which {s} s to load the model)', { s: secs(a.loadMs) })) : ''}${a.ms - (a.loadMs || 0) > 6000 ? ` · ${esc(t('mind.trySlow', 'slower than the 6 s a bot waits: try a lighter model'))}` : ''}</p>`
        : `<p class="module-note warn">${icon('warning')}${esc(translateError(a.error || ''))}</p>`;
  return `<section class="panel mind-try"><header><h2>${icon('chat')}${esc(t('mind.tryTitle', 'Try it'))}</h2><button class="button small" data-action="mind-ask" ${p?.ok && p.installed && !a?.busy ? '' : 'disabled'}>${icon('play')}${esc(t('mind.tryButton', 'Test'))}</button></header>${body}</section>`;
}

function mindSettings() {
  const s = App.state.mind;
  const form = App.state.mindForm || { url: s.url, model: s.model, keepAlive: String(s.keepAlive ?? 10) };
  const models = App.state.mindProbe?.ok ? App.state.mindProbe.models : [];
  let local = true; try { local = /^http:\/\/(127\.|localhost|\[::1\])/i.test(form.url.trim()); } catch {}
  const test = App.state.mindTest;
  const result = !test ? '' : test.busy ? `<p class="module-note">${icon('info')}${esc(t('mind.testing', 'Asking Ollama…'))}</p>`
    : test.ok ? `<p class="module-note">${icon('info')}${esc(test.models.length ? t('mind.testOk', 'Ollama answers ({ms} ms): {n} model(s). Pick one below.', { ms: test.ms, n: test.models.length }) : t('mind.testNoModel', 'Ollama answers, but has no model yet: run « ollama pull <model> » on that PC first.'))}</p>`
      : `<p class="module-note warn">${icon('warning')}${esc(translateError(test.error))}</p>`;
  return `<section class="panel mind-settings"><header><h2>${icon('settings')}${esc(t('mind.settingsTitle', 'Settings'))}</h2></header>
      <label class="field"><span>${esc(t('mind.url', 'Address of Ollama'))}</span><input class="text-input" id="mind-url" type="text" maxlength="300" spellcheck="false" value="${esc(form.url)}" placeholder="http://127.0.0.1:11434"></label>
      ${local ? '' : `<p class="module-note warn">${icon('warning')}${esc(t('mind.notLocal', 'This address is not on this PC: the Ollama there must accept your network (OLLAMA_HOST=0.0.0.0 on that PC), and what the players say goes over your network.'))}</p>`}
      <label class="field"><span>${esc(t('mind.model', 'Model'))}</span><input class="text-input" id="mind-model" type="text" maxlength="120" spellcheck="false" list="mind-models" value="${esc(form.model)}"><datalist id="mind-models">${models.map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist></label>
      <label class="field"><span>${esc(t('mind.keep', 'Free the video card after (minutes without a conversation)'))}</span><input class="text-input" id="mind-keep" type="number" min="1" max="60" step="1" value="${esc(form.keepAlive ?? '10')}"></label>
      ${result}
      <div class="button-row module-actions"><button class="button ghost small" data-action="mind-test">${icon('refresh')}${esc(t('mind.test', 'Test connection'))}</button><button class="button small" data-action="mind-save">${icon('check')}${esc(t('mind.save', 'Save'))}</button></div>
      <p class="muted small">${esc(t('mind.modelsAdvice', 'Pick the model by the video memory of the PC running Ollama (the game shares it): 8 or 12 GB gemma3n:e4b (the default), 16 GB or more gemma3:12b, 6 GB or a weaker PC gemma3:4b.'))}</p>
    </section>`;
}

// The model's answers against the banks' ones (timeout: past the 6 s a bot waits).
function mindShare() {
  const live = App.state.mind?.live;
  if (!live || !mindWorldOn()) return `<section class="panel mind-share"><header><h2>${icon('chart')}${esc(t('mind.shareTitle', 'Model or message bank'))}</h2></header><p class="muted small">${esc(t('mind.shareOff', 'Counted while the server runs.'))}</p></section>`;
  const f = live.fallback, bank = f.timeout + f.http + f.filter + f.queue, total = live.answers + bank;
  // The filter's refusals by reason: what gave the cause of the « bots » word refused in 3.4.1 (Pilote, 01/12).
  const why = { interdit: t('mind.whyForbidden', 'forbidden word'), insulte: t('mind.whyInsult', 'insult'), repete: t('mind.whyRepeat', 'repeated'), long: t('mind.whyLong', 'too long'), length: t('mind.whyLong', 'too long'), vide: t('mind.whyEmpty', 'empty'), markdown: t('mind.whyMarkdown', 'formatting'), json: t('mind.whyMarkdown', 'formatting'), abrev: t('mind.whyAbbrev', 'abbreviations only') };
  const filters = f.filter ? `<p class="muted small">${esc(t('mind.shareFilter', '{n} refused by the filter', { n: f.filter }))}${(f.filters || []).length ? ` : ${esc(f.filters.map(x => `${why[x.reason] || x.reason} ${x.count}`).join(' · '))}` : ''}</p>` : '';
  const pct = total ? Math.round(live.answers * 100 / total) : 0;
  const advice = f.timeout > live.answers && f.timeout >= 3 ? `<p class="module-note warn">${icon('warning')}${esc(t('mind.shareSlow', 'The banks answer more often than the model: it is too slow for this PC (more than 6 s). Try a lighter model, gemma3:4b for example.'))}</p>` : '';
  return `<section class="panel mind-share"><header><h2>${icon('chart')}${esc(t('mind.shareTitle', 'Model or message bank'))}</h2></header>
      <div class="mind-bar" title="${esc(`${pct}%`)}"><span data-pct="${total ? pct : 0}"></span></div>
      <p class="small"><strong class="ok-text">${esc(t('mind.shareModel', '{n} by the model', { n: live.answers }))}</strong> · <span class="muted">${esc(t('mind.shareBank', '{n} by the banks', { n: bank }))}${f.timeout ? esc(t('mind.shareTimeout', ' ({n} too slow)', { n: f.timeout })) : ''}</span></p>
      ${live.p50 ? `<p class="muted small">${esc(t('mind.shareTimes', 'Usual answer time {p50} s, slowest {p95} s', { p50: secs(live.p50), p95: secs(live.p95) }))}</p>` : ''}${filters}${advice}
    </section>`;
}

function mindLog() {
  const s = App.state.mind, live = s.live;
  const full = s.logMode === 1;
  const entries = (live?.log || []).slice().reverse().slice(0, 20);
  const where = { whisper: t('mind.chWhisper', 'whisper'), party: t('mind.chParty', 'party'), raid: t('mind.chRaid', 'raid'), bg: t('mind.chBg', 'battleground'), say: t('mind.chSay', 'say'), channel: t('mind.chChannel', 'channel') };
  const list = entries.length ? `<ul class="mind-log">${entries.map(entry => `<li>${entry.line ? `<p class="mind-line"><span>${esc(entry.player || '?')}</span> ${esc(entry.line)}</p>` : ''}<p><strong>${esc(entry.bot)}</strong>${entry.ch ? ` <span class="muted small">· ${esc(where[entry.ch] || entry.ch)}</span>` : ''} ${esc(entry.say)}</p><small class="muted">${esc(new Date(entry.at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}${entry.ms ? ` · ${esc(secs(entry.ms))} s` : ''}</small></li>`).join('')}</ul>`
    : `<p class="muted small">${esc(!mindWorldOn() ? t('mind.logOff', 'The last answers show here while the server runs.')
      : t('mind.logEmpty', 'No answer yet: whisper to a bot in game.'))}</p>`;
  return `<section class="panel mind-logs"><header><h2>${icon('book')}${esc(t('mind.logTitle', 'The model\'s last answers'))}</h2>
      <label class="check small"><input type="checkbox" data-action="mind-logfull" ${full ? 'checked' : ''}><span>${esc(t('mind.logFull', 'Record the players\' lines too'))}</span></label></header>
      <p class="muted small">${esc(!full && !s.answersOnly ? t('mind.logNone', 'Nothing is recorded: this version of CoA Bots records the answers alone from 3.5 on. Tick the box to record everything.') : full ? t('mind.logFullText', 'Everything is recorded: the players\' lines with the answers (the last 50, on this PC). Other players of your realm are recorded too.') : t('mind.logAnswersText', 'Recorded: the bot\'s answer, its name and the time it took. Never what the players say, unless you tick the box.'))}</p>
      ${list}
    </section>`;
}

function mindHowTo() {
  const steps = [
    t('mind.how1', 'Install Ollama on this PC (or on another PC of your network): ollama.com.'),
    t('mind.how2', 'Get the model there, in a terminal: ollama pull gemma3n:e4b. To check: « ollama list » shows it, and http://127.0.0.1:11434 says « Ollama is running ».'),
    t('mind.how3', 'Turn IA MIND+ on, above. A running server takes it at once.'),
    t('mind.how4', 'In game, whisper to a bot, or talk to your party: the bot answers with the model. When the model is slow or Ollama is off, it answers from its message bank, as before.'),
  ];
  return `<section class="panel mind-how"><header><h2>${icon('info')}${esc(t('mind.howTitle', 'How it works'))}</h2></header><ol class="mind-howto">${steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol>
      <p class="muted small">${esc(t('mind.howNote', 'About {n} minutes after the last conversation, Ollama frees the video card for the game. The first message after that loads the model again and gets a usual sentence from the bank; try again 10 s later.', { n: 2 * (Number(App.state.mind?.keepAlive) || 10) }))}</p></section>`;
}

function mindView() {
  const s = App.state.mind;
  if (!s) { mindPoll(true); return `<div class="page classic"><div class="progress indeterminate"><span></span></div></div>`; }
  const back = `<button class="link-button" data-tab="home">${icon('arrow')}${esc(t('mind.back', 'Home'))}</button>`;
  if (!s.known) return `<div class="page classic">${back}${emptyState('chat', 'IA MIND+', t('mind.needs', 'Comes with CoA Bots 3.4.'))}</div>`;
  const sum = mindSummary();
  const pill = { ready: ['ok', t('mind.pillReady', 'Ready')], problem: ['warn', t('mind.pillProblem', 'Something to fix')], off: ['', t('mind.pillOff', 'Off')], checking: ['', t('mind.pillChecking', 'Checking…')] }[sum.state];
  return `<div class="page classic mind-page">${back}
    <div class="page-head mind-head"><div><p class="eyebrow">${esc(t('mind.eyebrow', 'Bots that talk'))}</p><h1>IA MIND+ <span class="pill ${pill[0]}">${esc(pill[1])}</span></h1>
      <p class="muted">${esc(t('mind.text', 'The bots chat with a language model you run with Ollama, on this PC or another one of your network. Off, or while Ollama does not answer, they answer from their message banks as before.'))}</p></div>
      <label class="mind-master"><span>${esc(mindEnable() ? t('mind.on', 'On') : t('mind.off', 'Off'))}</span>${moduleSwitch('mind-switch', mindEnable(), false)}</label></div>
    <div class="mind-grid">
      <div class="mind-col">${mindChecklist()}${mindLog()}</div>
      <div class="mind-col">${mindTry()}${mindShare()}${mindSettings()}${typeof botLangControl === 'function' ? botLangControl('mind') : ''}${mindHowTo()}</div>
    </div></div>`;
}

App.pages.mind = { render: mindView, mount() { mindPoll(); } };

// The short card left on Modules: the switch, the state in one line, the way to the page.
function mindModuleCard() {
  const s = App.state.mind;
  if (!s) { mindPoll(true); return ''; }
  const head = `${moduleArt('squidbots')}<header><h2>${icon('chat')}IA MIND+</h2>${moduleSwitch('mind-switch', mindEnable(), !s.known)}</header>
      <p class="muted">${esc(t('mind.text', 'The bots chat with a language model you run with Ollama, on this PC or another one of your network. Off, or while Ollama does not answer, they answer from their message banks as before.'))}</p>`;
  if (!s.known) return `<section class="panel module-card soon">${head}<p class="module-note">${icon('info')}${esc(t('mind.needs', 'Comes with CoA Bots 3.4.'))}</p></section>`;
  const sum = mindSummary();
  return `<section class="panel module-card mind-card">${head}
      <p class="small"><span class="pill ${{ ready: 'ok', problem: 'warn' }[sum.state] || ''}">${esc(sum.line)}</span></p>
      <div class="button-row module-actions"><button class="button small" data-action="mind-page">${icon('next')}${esc(t('mind.openPage', 'Open the IA MIND+ page'))}</button></div>
      ${moduleCredit('squidbots', 'SquidBots (Zyth45)')}
    </section>`;
}

Object.assign(App.actions, {
  'mind-page': () => { App.go('mind'); mindPoll(true); },
  'mind-start-ollama': button => guard(async () => {
    const result = await App.api.mindStartOllama();
    toast(result.started ? t('mind.ollamaStarting', 'Ollama is starting…') : t('mind.ollamaMissing', 'Ollama is not installed on this PC.'), result.started ? 'success' : 'info');
    setTimeout(() => mindPoll(true), 4000);
  }, button),
  'mind-copy': button => navigator.clipboard.writeText(button.dataset.text || '').then(() => toast(t('mind.copied', 'Copied.'), 'success')).catch(() => {}),
  'mind-ask': button => guard(async () => {
    const s = App.state.mind;
    App.state.mindAsk = { busy: true }; App.render();
    try { App.state.mindAsk = await App.api.mindAsk({ url: s.url, model: s.model, keepAlive: s.keepAlive }); } catch (error) { App.state.mindAsk = { ok: false, error: error.message }; }
    App.render();
    mindPoll(true);
  }, button),
  'mind-logfull': button => guard(async () => {
    const full = button.checked === true;
    if (full && !await confirmDialog({ title: t('mind.logFullAsk', 'Record the players\' lines too?'), body: esc(t('mind.logFullAskText', 'What the players whisper or say to the bots is then written on this PC (the last 50 lines), with the answers. Other players of your realm too: tell them.')), confirm: t('mind.logFullYes', 'Yes, record everything'), cancel: t('modules.later', 'Later') })) { button.checked = false; return; }
    App.state.mind = await App.api.mindLog(full);
    App.render();
  }, button),
});
