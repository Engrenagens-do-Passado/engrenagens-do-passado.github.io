'use strict';

// The readable HTML is the only data source, including when scripts are off.
const byId = id => document.getElementById(id);
const guide = {
  previewSeconds: 5,
  gameplaySeconds: 30,
  checkpoints: [...document.querySelectorAll('#progress ol li')],
  templates: new Map([...document.querySelectorAll('#templates article')].map(el => [el.id, el])),
  platforms: [...document.querySelectorAll('#specs article')].map(panel => {
    const title = panel.querySelector('h3');
    return {
      panel, reached: panel.dataset.reached, build: panel.querySelector('.build'),
      mark: title.querySelector('img'), name: title.textContent,
      label: title.dataset.tab || title.textContent,
      template: panel.dataset.template, clip: panel.dataset.clip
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

const stream = new URLSearchParams(location.search).has('stream');
const tabs = byId('platforms');
const play = byId('play');
const notice = byId('notice');
const bar = document.querySelector('progress');
const platforms = guide.platforms;
let previewTimer;
let previewStart;
let [player, standby] = document.querySelectorAll('video');
let current;
let advancing = stream || !matchMedia('(prefers-reduced-motion: reduce)').matches;

// Sort by verified checkpoint only. A missing video does not affect placement.
function renderStandings() {
  const board = byId('standings');
  let place = 1;
  for (const step of [...guide.checkpoints].reverse().concat(null)) {
    const members = platforms.filter(item => item.reached === step?.id);
    if (!members.length) continue;
    const heading = document.createElement('h3');
    heading.textContent = step
      ? '#' + place + (members.length > 1 ? ' tie' : '') + ' · ' + step.querySelector('h3').textContent
      : 'Unranked';
    board.append(heading);
    for (const item of members) {
      const row = document.createElement('span');
      row.append(item.mark.cloneNode(), item.label);
      row.classList.toggle('unranked', !step);
      board.append(row);
      item.row = row;
    }
    place += members.length;
  }
  board.hidden = false;
}

function updateBuild() {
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

function neighbor(step) {
  return platforms[(platforms.indexOf(current) + step + platforms.length) % platforms.length];
}

function showClock(seconds) {
  bar.value = seconds;
  const format = value => '0:' + String(Math.floor(value)).padStart(2, '0');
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

function prepare(video, item) {
  if (video.getAttribute('src') !== item.clip || video.error) {
    video.src = item.clip;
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

function select(item) {
  clearInterval(previewTimer);
  player.pause();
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
  for (const [id, template] of guide.templates) template.hidden = id !== item.template;
  const profile = byId('profile');
  profile.textContent = guide.templates.get(item.template).querySelector('h3').textContent;
  profile.href = stream ? '?' : '#' + item.template;
  const name = document.createElement('span');
  name.textContent = item.name;
  byId('console').replaceChildren(item.mark.cloneNode(), name);
  playbackState(false);
  const next = neighbor(1);
  byId('queue').textContent = 'Next · ' + next.label;
  if (!item.clip) {
    showPreview('No gameplay footage yet.');
    if (next.clip) prepare(standby, next);
    return;
  }

  notice.hidden = true;
  bar.max = guide.gameplaySeconds;
  if (standby.getAttribute('src') === item.clip) {
    player.hidden = true;
    [player, standby] = [standby, player];
  }
  player.hidden = false;
  player.removeAttribute('aria-hidden');
  player.setAttribute('aria-label', item.name + ' gameplay, the last 30 seconds of the Combat route');
  standby.hidden = true;
  standby.setAttribute('aria-hidden', 'true');
  prepare(player, item);
  if (player.currentTime) player.currentTime = 0;
  showClock(0);
  if (advancing) resume();
  if (next.clip) prepare(standby, next);
}

for (const video of [player, standby]) {
  video.addEventListener('timeupdate', () => {
    if (video === player && !video.hidden) showClock(video.currentTime);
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
if (stream) {
  document.documentElement.classList.add('stream');
  byId('profile').setAttribute('aria-label', 'Return to the full guide');
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') location.search = '';
  });
  const wide = matchMedia('(min-width: 57rem) and (min-aspect-ratio: 4/3)');
  function fit() { document.documentElement.classList.toggle('broadcast', wide.matches); }
  wide.addEventListener('change', fit);
  fit();
}
renderStandings();
setInterval(updateBuild, 60000);
select(platforms.find(item => '#' + item.panel.id === location.hash) || platforms[0]);
