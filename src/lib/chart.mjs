import { money, signedMoney } from './cards.mjs';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attributes = {}, text) => { const element = document.createElementNS(NS, tag); for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value); if (text) element.textContent = text; return element; };
const day = date => Date.parse(`${date}T00:00:00Z`);
const label = date => new Intl.DateTimeFormat('en-SG', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(day(date));

/** A rounded axis from zero, with three to six steps. */
export function axisStep(max) {
  const rough = Math.max(max, 100) / 4, power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map(step => step * power).find(step => step >= rough);
}
export function drawChart(root, entries) {
  const width = root.clientWidth;
  if (!width) return;
  const height = 240, left = 58, right = 12, top = 12, bottom = 28;
  const step = axisStep(Math.max(...entries.flatMap(entry => [entry.value, entry.cost]))), max = Math.ceil(Math.max(step, ...entries.flatMap(entry => [entry.value, entry.cost])) / step) * step;
  const first = day(entries[0].date), span = day(entries.at(-1).date) - first;
  const x = entry => left + (day(entry.date) - first) / span * (width - left - right), y = amount => top + (1 - amount / max) * (height - top - bottom);
  const chart = svg('svg', { viewBox: `0 0 ${width} ${height}`, width, height, role: 'img', tabindex: 0, 'aria-label': `Collection value from ${entries[0].date} to ${entries.at(-1).date}, now ${money(entries.at(-1).value)} against a cost of ${money(entries.at(-1).cost)}. Use the arrow keys to read each day.` });
  const compact = new Intl.NumberFormat('en-SG', { notation: 'compact', maximumFractionDigits: 1 });
  for (let amount = 0; amount <= max; amount += step) chart.append(svg('line', { x1: left, x2: width - right, y1: y(amount), y2: y(amount), class: 'cc-grid' }), svg('text', { x: left - 8, y: y(amount) + 4, 'text-anchor': 'end' }, `S$${compact.format(amount / 100)}`));
  chart.append(svg('text', { x: left, y: height - 6 }, label(entries[0].date)), svg('text', { x: width - right, y: height - 6, 'text-anchor': 'end' }, label(entries.at(-1).date)));
  for (const key of ['cost', 'value']) {
    chart.append(svg('path', { class: `cc-line-${key}`, d: entries.map((entry, index) => `${index ? 'L' : 'M'}${x(entry).toFixed(1)} ${y(entry[key]).toFixed(1)}`).join('') }));
    chart.append(svg('circle', { class: `cc-dot-${key}`, cx: x(entries.at(-1)), cy: y(entries.at(-1)[key]), r: 4 }));
  }
  const cursor = svg('line', { class: 'cc-cursor', y1: top, y2: height - bottom, visibility: 'hidden' }), tip = document.createElement('div');
  chart.append(cursor); tip.className = 'cc-tip'; tip.hidden = true; tip.setAttribute('role', 'status');
  let selected = entries.length - 1;
  const show = index => {
    selected = index;
    const entry = entries[index], position = x(entry);
    cursor.setAttribute('x1', position); cursor.setAttribute('x2', position); cursor.setAttribute('visibility', 'visible');
    const line = (text, name) => { const row = document.createElement('div'), strong = document.createElement('strong'); strong.textContent = text; row.append(strong, ` ${name}`); return row; };
    tip.replaceChildren(entry.date, line(money(entry.value), 'est. value'), line(money(entry.cost), 'cost'), line(signedMoney(entry.value - entry.cost), 'gain'));
    tip.hidden = false; tip.style.left = `${Math.max(0, Math.min(width - tip.offsetWidth, position + (position > width / 2 ? -tip.offsetWidth - 12 : 12)))}px`;
  };
  const hide = () => { tip.hidden = true; cursor.setAttribute('visibility', 'hidden'); };
  chart.addEventListener('pointermove', event => { const position = event.clientX - chart.getBoundingClientRect().left; show(entries.reduce((best, entry, index) => Math.abs(x(entry) - position) < Math.abs(x(entries[best]) - position) ? index : best, 0)); });
  chart.addEventListener('pointerleave', hide); chart.addEventListener('focus', () => show(selected)); chart.addEventListener('blur', hide);
  chart.addEventListener('keydown', event => { const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key]; if (move) { event.preventDefault(); show(Math.max(0, Math.min(entries.length - 1, selected + move))); } });
  root.replaceChildren(chart, tip);
}
