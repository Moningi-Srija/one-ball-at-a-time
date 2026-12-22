/* A single Chart.js skin for all analytics. Data, scales and tooltips remain
   owned by their feature; the plugin only paints behind vertical, unstacked bars. */
(function (root) {
  'use strict';
  const Chart = root.Chart;
  if (!Chart) return;
  Chart.defaults.font.family = "'DM Sans', system-ui, sans-serif";
  Chart.defaults.font.size = 11;
  Chart.defaults.color = '#78667f';
  Chart.defaults.borderColor = '#ecdfef';
  Chart.defaults.plugins.tooltip.backgroundColor = '#fffefe';
  Chart.defaults.plugins.tooltip.titleColor = '#382b43';
  Chart.defaults.plugins.tooltip.bodyColor = '#78667f';
  Chart.defaults.plugins.tooltip.borderColor = '#dfc6e5';
  Chart.defaults.plugins.tooltip.borderWidth = 1;
  Chart.defaults.plugins.tooltip.cornerRadius = 12;
  Chart.defaults.plugins.tooltip.padding = 12;
  Chart.defaults.elements.bar.borderSkipped = false;
  Chart.defaults.elements.bar.borderRadius = 12;
  Chart.register({
    id: 'studioBarTracks',
    beforeDatasetsDraw(chart) {
      const { ctx, chartArea } = chart;
      if (!chartArea) return;
      ctx.save();
      ctx.beginPath(); ctx.rect(chartArea.left, chartArea.top, chartArea.width, chartArea.height); ctx.clip();
      for (const meta of chart.getSortedVisibleDatasetMetas()) {
        if (meta.type !== 'bar' || meta.vScale.axis !== 'y' || meta.vScale.min < 0 || meta.vScale.options.stacked) continue;
        const base = meta.vScale.getPixelForValue(0);
        for (const bar of meta.data) {
          const { x, width } = bar.getProps(['x', 'width'], true);
          if (!Number.isFinite(x) || !(width > 0)) continue;
          const w = Math.max(2, width - 1), h = base - chartArea.top;
          if (h <= 0) continue;
          ctx.fillStyle = '#f5eaf9'; ctx.beginPath();
          ctx.roundRect(x - w / 2, chartArea.top, w, h, Math.min(w / 2, 16)); ctx.fill();
        }
      }
      ctx.restore();
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
