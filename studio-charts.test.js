const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function setup() {
  let plugin;
  const Chart = { defaults: { font: {}, plugins: { tooltip: {} }, elements: { bar: {} } }, register(value) { plugin = value; } };
  vm.runInNewContext(fs.readFileSync('studio-charts.js', 'utf8'), { Chart });
  const tracks = [], ctx = { save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, fill() {}, roundRect(...args) { tracks.push(args); } };
  const meta = { type: 'bar', vScale: { axis: 'y', min: 0, options: {}, getPixelForValue: () => 200 },
    data: [0, 25, 50].map((value, i) => ({ getProps: () => ({ x: 40 + i * 50, width: 30, y: 200 - value }) })) };
  const chart = { ctx, chartArea: { left: 0, top: 0, width: 200, height: 200 }, getSortedVisibleDatasetMetas: () => [meta] };
  return { Chart, plugin, tracks, meta, chart };
}
test('chart skin paints equal pale tracks behind all daily bars, including zero days', () => {
  const { plugin, tracks, chart, Chart } = setup();
  plugin.beforeDatasetsDraw(chart);
  assert.equal(tracks.length, 3);
  assert.ok(tracks.every(track => track[3] === 200));
  assert.match(Chart.defaults.font.family, /DM Sans/);
  assert.equal(Chart.defaults.elements.bar.borderSkipped, false);
});
test('chart skin does not misrepresent negative, stacked, horizontal or line datasets', () => {
  for (const change of [m => { m.type = 'line'; }, m => { m.vScale.min = -1; }, m => { m.vScale.options.stacked = true; }, m => { m.vScale.axis = 'x'; }]) {
    const { plugin, tracks, chart, meta } = setup(); change(meta);
    plugin.beforeDatasetsDraw(chart); assert.equal(tracks.length, 0);
  }
});
test('theme assets are served explicitly and included in the shell without exposing local data', () => {
  const server = fs.readFileSync('server.js', 'utf8'), preview = fs.readFileSync('scripts/preview-cp-notebook.js', 'utf8');
  const index = fs.readFileSync('index.html', 'utf8'), sw = fs.readFileSync('sw.js', 'utf8');
  for (const asset of ['studio-theme.css', 'studio-charts.js']) for (const source of [server, preview, index, sw]) assert.ok(source.includes(asset));
  assert.ok(index.indexOf('/studio-theme.css') > index.indexOf('/style.css'));
  assert.ok(index.indexOf('/studio-charts.js') > index.indexOf('chart.umd.min.js'));
  assert.doesNotMatch(preview, /require\(['"](?:dotenv|\.\.?\/db)['"]\)/);
});
