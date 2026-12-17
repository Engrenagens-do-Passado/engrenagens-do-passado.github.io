'use strict';

// The readable HTML is the only data source, including when scripts are off.
const byId = id => document.getElementById(id);
const stream = new URLSearchParams(location.search).has('stream');
const guide = {
  previewSeconds: stream ? 2 : 5,
  gameplaySeconds: 30,
  coverage: [...document.querySelectorAll('#coverage .metric')],
  checkpoints: [...document.querySelectorAll('#progress ol li')],
  templates: new Map([...document.querySelectorAll('#templates article')].map(el => [el.id, el])),
  platforms: [...document.querySelectorAll('#specs article')].map(panel => {
    const title = panel.querySelector('h3');
    return {
      panel, reached: panel.dataset.reached, hardware: panel.dataset.hardware,
      build: panel.querySelector('.build'), lastTest: latestTest(panel),
      mark: title.querySelector('img'), name: title.textContent,
      label: title.dataset.tab || title.textContent,
      template: panel.dataset.template, clip: panel.dataset.clip, replay: panel.dataset.replay,
      alternates: panel.dataset.rotation?.split(' ') || []
    };
  })
};

const entries = [...byId('indice').querySelectorAll('details')];
const toggle = document.querySelector('button[aria-controls="indice"]');
function updateToggle() {
  const expanded = entries.every(entry => entry.open);
  toggle.textContent = expanded ? 'Collapse all' : 'Expand all';
  toggle.setAttribute('aria-expanded', String(expanded));
}
toggle.onclick = () => {
  const show = entries.some(entry => !entry.open);
  for (const entry of entries) entry.open = show;
  updateToggle();
};
for (const entry of entries) entry.addEventListener('toggle', updateToggle);
updateToggle();
toggle.hidden = false;

const tabs = byId('platforms');
const play = byId('play');
const notice = byId('notice');
const bar = document.querySelector('progress');
const platforms = guide.platforms;
let previewTimer;
let previewStart;
let [player, standby] = document.querySelectorAll('video:not(#chapter)');
const chapters = byId('chapters');
const chapter = byId('chapter');
const note = byId('chapter-note');
const transport = document.querySelector('.transport');
let view = 'clip';
let current;
let onConsole = false;
let advancing = stream || !matchMedia('(prefers-reduced-motion: reduce)').matches;

function latestTest(panel) {
  return [...panel.querySelectorAll('.proofs time')].map(time => time.dateTime)
    .filter(date => Number.isFinite(Date.parse(date))).sort().at(-1);
}

// Sort by verified checkpoint only. A missing video does not affect placement.
function renderStandings() {
  const board = byId('standings');
  board.querySelectorAll('.standing').forEach(row => row.remove());
  const count = id => guide.checkpoints.findIndex(step => step.id === id) + 1;
  const scores = platforms.map(item => ({
    item, steps: count(item.reached), physical: count(item.hardware)
  })).sort((a, b) => b.steps - a.steps);
  const leader = scores[0].steps;
  function percent(value, label) {
    const cell = document.createElement('b');
    cell.textContent = (leader ? Math.round(100 * value / leader) : 0) + '%';
    cell.classList.toggle('verified', value > 0);
    cell.setAttribute('aria-label', label + ' ' + cell.textContent);
    return cell;
  }
  for (const {item, steps, physical} of scores) {
    const row = document.createElement('div');
    row.className = 'standing';
    const name = document.createElement('span');
    name.append(item.mark.cloneNode(), item.label);
    row.title = steps ? guide.checkpoints[steps - 1].querySelector('h3').textContent : 'No verified checkpoints yet';
    const hardwareCell = percent(physical, 'Real hardware');
    row.append(name, percent(steps, 'Progress'), hardwareCell);
    item.hardwarePercent = hardwareCell.textContent;
    const score = item.panel.querySelector('[data-hardware-score]');
    if (score) score.textContent = item.hardwarePercent + ' (' + physical + ' of ' + leader + ')';
    row.classList.toggle('no-result', steps === 0);
    if (current === item) row.setAttribute('aria-current', 'true');
    board.append(row);
    item.row = row;
  }
  board.hidden = false;
}

function showCheckpoint(item) {
  if (onConsole) byId('profile').textContent = 'Real hardware · ' + item.hardwarePercent;
  for (const step of guide.checkpoints) {
    if (step.id === (onConsole ? item.hardware : item.reached)) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
  }
}

function updateBuild() {
  if (onConsole) {
    byId('stamp').textContent = current.panel.querySelector('.recordings').textContent;
    return;
  }
  const build = current.build.cloneNode(true);
  const time = build.querySelector('time');
  if (time) {
    const minutes = Math.floor((Date.now() - Date.parse(time.dateTime)) / 60000);
    if (minutes >= 0) {
      const [count, unit] = minutes < 60 ? [minutes, 'minute']
        : minutes < 1440 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day'];
      const age = document.createElement('strong');
      age.textContent = count ? new Intl.RelativeTimeFormat('en').format(-count, unit) : 'just now';
      build.append(age);
    }
  }
  byId('stamp').replaceChildren(build);
}

function showLastProof(item) {
  const label = byId('last-proof');
  label.hidden = onConsole || !item.lastTest;
  if (item.lastTest) {
    const stamp = new Date(item.lastTest);
    const date = stamp.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    label.textContent = 'Test · ' + date + ' ' + item.lastTest.slice(11, 16) + ' UTC';
  }
}

// Count unique checklist items, independently of replay and platform totals.
function updateCoverage(page) {
  for (const metric of guide.coverage) {
    const list = page.getElementById(metric.dataset.checklist);
    if (!list) continue;
    const total = list.querySelectorAll('[role="listitem"]').length;
    const passed = list.querySelectorAll('[aria-label="Verified"]').length;
    if (!total || passed > total) continue;
    const meter = metric.querySelector('meter');
    const percent = (100 * passed / total).toFixed(1) + '%';
    meter.max = total;
    meter.value = passed;
    meter.textContent = percent;
    metric.querySelector('strong').textContent = percent;
    metric.querySelector('small span').textContent = passed + ' of ' + total;
  }
}

// Keep the encoder on the current clip when the public replay history changes.
async function refreshProofs() {
  try {
    const response = await fetch('index.html?minute=' + Math.floor(Date.now() / 60000), {cache: 'no-cache', signal: AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const page = new DOMParser().parseFromString(await response.text(), 'text/html');
    let standingsChanged = false;
    for (const item of platforms) {
      const panel = page.getElementById(item.panel.id);
      if (!panel) continue;
      // A console capture has its own checkpoint, independent of the replay log.
      const { reached, hardware, clip, rotation, replay } = panel.dataset;
      const verified = guide.checkpoints.some(step => step.id === hardware) ? hardware : undefined;
      if (verified !== item.hardware) {
        item.hardware = verified;
        standingsChanged = true;
      }
      const date = latestTest(panel);
      if (!date || (item.lastTest && date < item.lastTest)) continue;
      item.lastTest = date;
      if (reached !== item.reached && guide.checkpoints.some(step => step.id === reached)) {
        item.reached = reached;
        standingsChanged = true;
      }
      // Adopt only local, versioned excerpts. The active video finishes its turn.
      if (!clip || (clip === item.clip && replay === item.replay)) continue;
      const sources = [clip, ...(rotation?.split(' ') || [])];
      const names = ['', '-cell', '-choice'];
      if (sources.length !== names.length || !sources.every((src, i) =>
        src.split('?')[0] === 'media/' + item.panel.id + names[i] + '.mp4' && /\?v=\d{14}$/.test(src))) continue;
      if (replay && !/^media\/n64-replay\.mp4\?v=\d{14}$/.test(replay)) continue;
      if (replay && item.clip !== clip) turns.set(item, 0);
      item.replay = replay;
      item.clip = clip;
      item.alternates = sources.slice(1);
      if (!turns.has(item)) turns.set(item, 0);
      item.tab.classList.remove('no-footage');
      item.tab.removeAttribute('aria-description');
      const build = panel.querySelector('.build');
      if (build) item.build = build;
    }
    if (standingsChanged) renderStandings();
    updateCoverage(page);
    showCheckpoint(current);
    if (stream) showLastProof(current);
  } catch (error) {
    console.warn('Replay history unavailable. Keeping the previous results.', error);
  } finally {
    setTimeout(refreshProofs, 60000);
  }
}

function neighbor(step) {
  return platforms[(platforms.indexOf(current) + step + platforms.length) % platforms.length];
}

function showClock(seconds) {
  bar.value = seconds;
  const format = value => Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0');
  byId('clock').textContent = format(bar.value) + ' / ' + format(bar.max);
}

function startPreview() {
  previewStart = performance.now() - bar.value * 1000;
  playbackState(true);
  previewTimer = setInterval(() => {
    showClock((performance.now() - previewStart) / 1000);
    if (bar.value >= bar.max) select(neighbor(1));
  }, 50);
}

function showPreview(message) {
  player.hidden = true;
  notice.replaceChildren(current.mark.cloneNode(), message);
  notice.hidden = false;
  bar.max = guide.previewSeconds;
  showClock(0);
  if (advancing) startPreview();
}

function playbackState(playing) {
  play.setAttribute('aria-label', playing ? 'Pause sequence' : 'Play sequence');
  play.querySelector('path').setAttribute('d', playing ? 'M5 4h5v16H5zM14 4h5v16h-5z' : 'M6 4l14 8-14 8z');
}

// Each console advances independently. Preloading must not consume a turn.
const turns = new Map();
let phase = 0;
for (const item of platforms) {
  if (!item.clip) continue;
  let turn = phase++;
  if (stream) {
    try {
      const saved = sessionStorage.getItem('turn-' + item.panel.id);
      if (saved !== null && /^\d+$/.test(saved)) turn = Number(saved);
    } catch { /* Storage can be unavailable in private browsing. */ }
  }
  turns.set(item, item.replay ? 0 : turn);
}

function sourceFor(item) {
  if (view === 'replay' && item.replay) return item.replay;
  if (!stream || !item.alternates.length) return item.clip;
  const sources = [item.clip, item.replay, ...item.alternates].filter(Boolean);
  return sources[turns.get(item) % sources.length];
}

function prepare(video, source) {
  if (video.getAttribute('src') !== source || video.error) {
    video.src = source;
    video.muted = true;
  }
}

function resume() {
  advancing = true;
  if (player.hidden) return startPreview();
  const video = player;
  video.play().catch(error => {
    if (video !== player || error.name === 'AbortError' || video.error) return;
    advancing = false;
    playbackState(false);
    notice.textContent = 'Press Play to start the sequence.';
    notice.hidden = false;
  });
}

// Longer chapters play on demand and never advance the platform carousel.
function showChapter(item) {
  player.hidden = standby.hidden = notice.hidden = true;
  const menu = view === 'menu';
  const title = menu ? 'Main menu' : 'Full gameplay';
  const file = item.panel.querySelector('[data-part="' + view + '"]');
  const heading = document.createElement('h3');
  heading.textContent = title;
  const description = menu
    ? 'Campaign → Single Player → New Game → Difficulty'
    : item.reached === 'passage'
      ? 'The Combat route takes Marcus through the doorway in 2,212 inputs.'
      : 'The Combat route follows Marcus from his cell to the jammed door in 2,064 inputs.';
  note.replaceChildren(heading, item.reached ? description : 'No verified run for this platform yet.');
  if (item.reached) {
    const status = document.createElement('p');
    status.textContent = 'Video not available yet.';
    note.append(status);
  }
  if (!file) {
    note.hidden = false;
    return;
  }
  chapter.setAttribute('aria-label', item.name + ' · ' + title);
  chapter.hidden = false;
  chapter.src = file.href;
  chapter.play().catch(error => {
    if (error.name !== 'AbortError' && chapter.error) {
      chapter.hidden = true;
      note.hidden = false;
    }
  });
}

if (!stream) {
  chapters.hidden = false;
  for (const button of chapters.children) {
    button.onclick = () => {
      if (view === button.dataset.view) return;
      view = button.dataset.view;
      for (const option of chapters.children) option.setAttribute('aria-pressed', String(option === button));
      select(current);
    };
  }
}

function select(item) {
  clearInterval(previewTimer);
  player.pause();
  if (chapter.hasAttribute('src')) {
    chapter.pause();
    chapter.removeAttribute('src');
    chapter.load();
  }
  note.hidden = chapter.hidden = true;
  const replay = chapters.querySelector('[data-view="replay"]');
  replay.hidden = !item.replay;
  chapters.querySelector('[data-view="clip"]').textContent = item.replay ? 'Real N64' : 'Last 30 seconds';
  if (view === 'replay' && !item.replay) {
    view = 'clip';
    for (const button of chapters.children) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  }
  transport.hidden = view !== 'clip' && view !== 'replay';
  const source = sourceFor(item);
  onConsole = Boolean(item.replay && source === item.clip && !transport.hidden);
  item.panel.classList.toggle('on-console', onConsole);
  byId('progress').querySelector('.legenda').hidden = onConsole;
  current = item;
  for (const platform of platforms) {
    const selected = platform === item;
    platform.tab.setAttribute('aria-selected', String(selected));
    platform.tab.tabIndex = selected ? 0 : -1;
    platform.panel.hidden = !selected;
    if (selected) platform.row.setAttribute('aria-current', 'true');
    else platform.row.removeAttribute('aria-current');
  }
  updateBuild();
  if (stream) showLastProof(item);
  for (const [id, template] of guide.templates) template.hidden = id !== item.template;
  const profile = byId('profile');
  profile.textContent = guide.templates.get(item.template).querySelector('h3').textContent;
  showCheckpoint(item);
  profile.href = stream ? '?' : '#' + item.template;
  const name = document.createElement('span');
  name.textContent = item.name;
  byId('console').replaceChildren(item.mark.cloneNode(), name);
  if (transport.hidden) return showChapter(item);
  playbackState(false);
  const next = neighbor(1);
  byId('queue').textContent = 'Next · ' + next.label;
  if (!item.clip) {
    showPreview('No gameplay footage yet.');
    if (next.clip) prepare(standby, sourceFor(next));
    return;
  }

  notice.hidden = true;
  bar.max = onConsole ? 175.813 : guide.gameplaySeconds;
  if (stream && item.alternates.length) {
    const turn = turns.get(item) + 1;
    turns.set(item, turn);
    try { sessionStorage.setItem('turn-' + item.panel.id, String(turn)); }
    catch { /* The in-memory rotation still works. */ }
  }
  if (standby.getAttribute('src') === source) {
    player.hidden = true;
    [player, standby] = [standby, player];
  }
  player.hidden = false;
  player.removeAttribute('aria-hidden');
  player.setAttribute('aria-label', onConsole ? 'Nintendo 64 on real hardware' : item.name + (stream ? ' · 30 seconds of campaign gameplay' : ' · Last 30 seconds of the Combat route'));
  standby.hidden = true;
  standby.setAttribute('aria-hidden', 'true');
  prepare(player, source);
  if (player.currentTime) player.currentTime = 0;
  showClock(0);
  if (advancing) resume();
  if (next.clip) prepare(standby, sourceFor(next));
}

for (const video of [player, standby]) {
  video.addEventListener('timeupdate', () => {
    if (video !== player || video.hidden) return;
    if (Number.isFinite(video.duration) && video.duration > 0) bar.max = video.duration;
    showClock(video.currentTime);
  });
  video.addEventListener('playing', () => {
    if (video !== player || video.hidden || video.paused) return;
    notice.hidden = true;
    playbackState(true);
  });
  video.addEventListener('ended', () => {
    if (video === player && !video.hidden && advancing && video.ended) select(neighbor(1));
  });
  video.addEventListener('error', () => {
    if (video === player && !video.hidden && video.error) showPreview('Gameplay clip unavailable.');
  });
}

play.onclick = () => {
  if (!advancing) return resume();
  advancing = false;
  clearInterval(previewTimer);
  player.pause();
  playbackState(false);
};
byId('prev').onclick = () => select(neighbor(-1));
byId('next').onclick = () => select(neighbor(1));

tabs.setAttribute('role', 'tablist');
platforms.forEach((item, i) => {
  const tab = document.createElement('button');
  item.tab = tab;
  tab.id = 'tab-' + item.panel.id;
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', item.panel.id);
  if (!item.clip) {
    tab.classList.add('no-footage');
    tab.setAttribute('aria-description', 'No gameplay footage yet.');
  }
  tab.append(item.mark.cloneNode(), item.label);
  item.panel.setAttribute('role', 'tabpanel');
  item.panel.setAttribute('aria-labelledby', tab.id);
  item.panel.tabIndex = 0;
  tab.onclick = () => select(item);
  tab.onkeydown = event => {
    const columns = getComputedStyle(tabs).gridTemplateColumns.split(' ').length;
    const positions = {
      ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - columns, ArrowDown: i + columns,
      Home: 0, End: platforms.length - 1
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    const next = platforms[(positions[event.key] + platforms.length) % platforms.length];
    next.tab.focus();
    next.tab.click();
  };
  tabs.append(tab);
});
tabs.hidden = byId('reel').hidden = byId('broadcast').hidden = false;
if (location.protocol.startsWith('http')) setTimeout(refreshProofs, 60000);
if (stream) {
  byId('profile').setAttribute('aria-label', 'Return to the full guide');
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') location.search = '';
  });
  const wide = matchMedia('(min-width: 57rem) and (min-aspect-ratio: 4/3)');
  function fit() { document.documentElement.classList.toggle('broadcast', wide.matches); }
  wide.addEventListener('change', fit);
  fit();
}
updateCoverage(document);
renderStandings();
setInterval(updateBuild, 60000);
const featured = stream && platforms.find(item => item.replay);
select(platforms.find(item => '#' + item.panel.id === location.hash) || featured || platforms[0]);
