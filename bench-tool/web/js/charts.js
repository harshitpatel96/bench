// SVG chart toolkit
// All charts use viewBox for responsive scaling

const NS = 'http://www.w3.org/2000/svg';

// Color palette (8 series colors, referenced via CSS variables)
// Subject colors are stable by index

export function subjectColor(index) {
  const colors = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'];
  return colors[index % colors.length];
}

function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v != null) el.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null) continue;
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

function text(content, x, y, attrs = {}) {
  const textContent = content != null ? String(content) : '';
  return svg('text', { x, y, ...attrs }, textContent);
}

function title(el, textContent) {
  const t = svg('title', {}, textContent);
  el.appendChild(t);
  return el;
}

// Truncate label with ellipsis, adding title for full text
function truncateLabel(label, maxLen = 18) {
  if (!label || label.length <= maxLen) return { text: label || '', full: label || '' };
  return { text: label.slice(0, maxLen - 1) + '…', full: label };
}

// Grouped bar chart (horizontal or vertical)
// data: { groups: [{id, label}], series: [{id, label}], values: {seriesId: {groupId: value}} }
// opts.yDomain: [min, max] for fixed scale (e.g., [0, 100] for scores)
export function groupedBarChart(data, opts = {}) {
  const { horizontal = false, width = 600, height = 400, xLabel = '', yLabel = '', 
          valueFormat = v => v?.toFixed(1) ?? '-', yDomain = null } = opts;
  
  if (!data.groups.length || !data.series.length) {
    return emptyState('No data');
  }
  
  // Find max label length for margin
  const maxLabelLen = Math.max(...data.groups.map(g => g.label?.length || 0));
  const leftMargin = horizontal ? Math.min(180, Math.max(80, maxLabelLen * 7 + 20)) : 50;
  const bottomMargin = horizontal ? 40 : (data.groups.length > 4 ? 80 : 50);
  const margin = { top: 20, right: 20, bottom: bottomMargin, left: leftMargin };
  const chartW = width - margin.left - margin.right;
  const chartH = height - margin.top - margin.bottom;
  
  const svgEl = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart' });
  
  // Use fixed domain if provided, otherwise compute from data
  let minY = yDomain?.[0] ?? 0;
  let maxY = yDomain?.[1] ?? 0;
  
  if (!yDomain) {
    for (const g of data.groups) {
      for (const s of data.series) {
        const v = data.values[s.id]?.[g.id];
        if (v != null && isFinite(v)) {
          if (v > maxY) maxY = v;
        }
      }
    }
    maxY = Math.max(maxY, 1) * 1.1;
  }
  
  const rangeY = maxY - minY || 1;
  
  // Draw grid lines with proper ticks
  const gridGroup = svg('g', { class: 'chart-grid' });
  // Whole-number ticks on small fixed domains (1-5 rubric scores), else 5 steps (0, 20, ... 100).
  const span = maxY - minY;
  const tickCount = yDomain && Number.isInteger(span) && span <= 10 ? span : 5;
  const tickLabel = v => (Number.isInteger(v) ? String(v) : valueFormat(v));

  for (let i = 0; i <= tickCount; i++) {
    const val = minY + (rangeY * i / tickCount);
    if (horizontal) {
      const x = margin.left + (chartW * i / tickCount);
      gridGroup.appendChild(svg('line', { x1: x, y1: margin.top, x2: x, y2: margin.top + chartH, stroke: 'var(--grid-color)', 'stroke-dasharray': '2,2' }));
      gridGroup.appendChild(text(tickLabel(val), x, margin.top + chartH + 15, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '11' }));
    } else {
      const y = margin.top + chartH - (chartH * i / tickCount);
      gridGroup.appendChild(svg('line', { x1: margin.left, y1: y, x2: margin.left + chartW, y2: y, stroke: 'var(--grid-color)', 'stroke-dasharray': '2,2' }));
      gridGroup.appendChild(text(tickLabel(val), margin.left - 8, y + 4, { 'text-anchor': 'end', fill: 'var(--axis-color)', 'font-size': '11' }));
    }
  }
  svgEl.appendChild(gridGroup);
  
  // Draw bars
  const barsGroup = svg('g', { class: 'chart-bars' });
  const groupWidth = horizontal ? chartH / data.groups.length : chartW / data.groups.length;
  const barWidth = groupWidth * 0.8 / data.series.length;
  const groupPadding = groupWidth * 0.1;
  
  data.groups.forEach((group, gi) => {
    data.series.forEach((series, si) => {
      const val = data.values[series.id]?.[group.id];
      if (val == null || !isFinite(val)) return;
      
      const color = subjectColor(si);
      let bar;
      
      if (horizontal) {
        const barH = barWidth;
        const y = margin.top + gi * groupWidth + groupPadding + si * barWidth;
        const w = Math.max(0, ((val - minY) / rangeY) * chartW);
        bar = svg('rect', { x: margin.left, y, width: w, height: barH - 2, fill: color, rx: 2 });
        title(bar, `${group.label} / ${series.label}: ${valueFormat(val)}`);
      } else {
        const barW = barWidth;
        const x = margin.left + gi * groupWidth + groupPadding + si * barWidth;
        const h = Math.max(0, ((val - minY) / rangeY) * chartH);
        const y = margin.top + chartH - h;
        bar = svg('rect', { x, y, width: barW - 2, height: h, fill: color, rx: 2 });
        title(bar, `${group.label} / ${series.label}: ${valueFormat(val)}`);
      }
      barsGroup.appendChild(bar);
    });
    
    // Group label with truncation
    const { text: labelText, full: labelFull } = truncateLabel(group.label);
    if (horizontal) {
      const y = margin.top + gi * groupWidth + groupWidth / 2;
      const label = text(labelText, margin.left - 8, y + 4, { 'text-anchor': 'end', fill: 'var(--axis-color)', 'font-size': '12' });
      if (labelText !== labelFull) title(label, labelFull);
      barsGroup.appendChild(label);
    } else {
      const x = margin.left + gi * groupWidth + groupWidth / 2;
      const label = text(labelText, x, margin.top + chartH + 15, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '11' });
      if (labelText !== labelFull) title(label, labelFull);
      if (data.groups.length > 5) {
        label.setAttribute('transform', `rotate(-45 ${x} ${margin.top + chartH + 15})`);
        label.setAttribute('text-anchor', 'end');
      }
      barsGroup.appendChild(label);
    }
  });
  svgEl.appendChild(barsGroup);
  
  // Axis labels
  if (xLabel) {
    svgEl.appendChild(text(xLabel, width / 2, height - 3, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '12' }));
  }
  if (yLabel) {
    svgEl.appendChild(text(yLabel, 12, height / 2, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '12', transform: `rotate(-90 12 ${height / 2})` }));
  }
  
  return svgEl;
}

// Scatter plot with optional y=x line and click handler
// points: [{x, y, label, subjectId, taskId, runId, runTime}]
export function scatterPlot(points, opts = {}) {
  const { width = 500, height = 400, xLabel = 'X', yLabel = 'Y', xRange, yRange, showYX = false, 
          onClick, faintPoints = [], xFormat = v => v.toFixed(1), yFormat = v => v.toFixed(1) } = opts;
  
  if (!points.length) {
    return emptyState('No data');
  }
  
  const margin = { top: 20, right: 20, bottom: 50, left: 50 };
  const chartW = width - margin.left - margin.right;
  const chartH = height - margin.top - margin.bottom;
  
  // Calculate ranges (use fixed if provided)
  let minX = xRange?.[0] ?? Math.min(...points.map(p => p.x));
  let maxX = xRange?.[1] ?? Math.max(...points.map(p => p.x));
  let minY = yRange?.[0] ?? Math.min(...points.map(p => p.y));
  let maxY = yRange?.[1] ?? Math.max(...points.map(p => p.y));
  
  // Handle edge cases
  if (!isFinite(minX)) minX = 0;
  if (!isFinite(maxX)) maxX = 100;
  if (!isFinite(minY)) minY = 0;
  if (!isFinite(maxY)) maxY = 100;
  if (minX === maxX) { minX -= 1; maxX += 1; }
  if (minY === maxY) { minY -= 1; maxY += 1; }
  
  const rangeX = maxX - minX;
  const rangeY = maxY - minY;
  
  const svgEl = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart' });
  
  // Scale functions
  const sx = x => margin.left + ((x - minX) / rangeX) * chartW;
  const sy = y => margin.top + chartH - ((y - minY) / rangeY) * chartH;
  
  // Grid with 5 ticks
  const gridGroup = svg('g', { class: 'chart-grid' });
  for (let i = 0; i <= 5; i++) {
    const xv = minX + (rangeX * i / 5);
    const yv = minY + (rangeY * i / 5);
    gridGroup.appendChild(svg('line', { x1: sx(xv), y1: margin.top, x2: sx(xv), y2: margin.top + chartH, stroke: 'var(--grid-color)', 'stroke-dasharray': '2,2' }));
    gridGroup.appendChild(svg('line', { x1: margin.left, y1: sy(yv), x2: margin.left + chartW, y2: sy(yv), stroke: 'var(--grid-color)', 'stroke-dasharray': '2,2' }));
    gridGroup.appendChild(text(xFormat(xv), sx(xv), margin.top + chartH + 15, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '10' }));
    gridGroup.appendChild(text(yFormat(yv), margin.left - 8, sy(yv) + 4, { 'text-anchor': 'end', fill: 'var(--axis-color)', 'font-size': '10' }));
  }
  svgEl.appendChild(gridGroup);
  
  // y=x line
  if (showYX) {
    const lineMin = Math.max(minX, minY);
    const lineMax = Math.min(maxX, maxY);
    svgEl.appendChild(svg('line', { x1: sx(lineMin), y1: sy(lineMin), x2: sx(lineMax), y2: sy(lineMax), stroke: 'var(--grid-color)', 'stroke-width': 1.5, 'stroke-dasharray': '4,4' }));
  }
  
  // Faint per-run points, in the subject's color
  for (const p of faintPoints) {
    if (p.x == null || p.y == null || !isFinite(p.x) || !isFinite(p.y)) continue;
    const fill = p.colorIndex == null ? 'var(--grid-color)' : subjectColor(p.colorIndex);
    svgEl.appendChild(svg('circle', { cx: sx(p.x), cy: sy(p.y), r: 2.5, fill, opacity: 0.3 }));
  }
  
  // Points
  const pointsGroup = svg('g', { class: 'chart-points' });
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x == null || p.y == null || !isFinite(p.x) || !isFinite(p.y)) continue;
    const color = subjectColor(p.colorIndex ?? i);
    const circle = svg('circle', { cx: sx(p.x), cy: sy(p.y), r: 5, fill: color, stroke: 'var(--bg)', 'stroke-width': 1, style: 'cursor: pointer' });
    const tipText = p.label ? `${p.label}: (${p.x.toFixed(1)}, ${p.y.toFixed(1)})` : `(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`;
    if (p.runId) {
      title(circle, `${tipText}\nRun: ${p.runId}`);
    } else {
      title(circle, tipText);
    }
    if (onClick) {
      circle.addEventListener('click', () => onClick(p));
    }
    pointsGroup.appendChild(circle);
  }
  svgEl.appendChild(pointsGroup);
  
  // Axis labels
  svgEl.appendChild(text(xLabel, width / 2, height - 3, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '12' }));
  svgEl.appendChild(text(yLabel, 12, height / 2, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '12', transform: `rotate(-90 12 ${height / 2})` }));
  
  return svgEl;
}

// Line chart over time with per-day means
// series: [{id, label, points: [{x (timestamp in ms), y}]}]
export function lineChart(series, opts = {}) {
  const { width = 600, height = 350, xLabel = 'Time', yLabel = 'Value', yDomain = null,
          valueFormat = v => v?.toFixed(0) ?? '-' } = opts;
  
  if (!series.length || series.every(s => !s.points?.length)) {
    return emptyState('No data');
  }
  
  const margin = { top: 20, right: 20, bottom: 50, left: 50 };
  const chartW = width - margin.left - margin.right;
  const chartH = height - margin.top - margin.bottom;
  
  // Get all points
  const allPoints = series.flatMap(s => s.points);
  if (!allPoints.length) return emptyState('No data');
  
  let minX = Math.min(...allPoints.map(p => p.x));
  let maxX = Math.max(...allPoints.map(p => p.x));
  let minY = yDomain?.[0] ?? 0;
  let maxY = yDomain?.[1] ?? Math.max(...allPoints.map(p => p.y));
  
  if (!isFinite(minY)) minY = 0;
  if (!isFinite(maxY)) maxY = 100;
  
  // Handle single point or same timestamps
  const DAY = 86_400_000;
  if (minX === maxX) {
    minX -= DAY;
    maxX += DAY;
  }
  
  const rangeX = maxX - minX;
  const rangeY = maxY - minY || 1;
  
  const svgEl = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart' });
  
  const sx = x => margin.left + ((x - minX) / rangeX) * chartW;
  const sy = y => margin.top + chartH - ((y - minY) / rangeY) * chartH;
  
  // Grid with fixed Y ticks
  const gridGroup = svg('g', { class: 'chart-grid' });
  const yTickCount = yDomain && yDomain[1] === 100 ? 5 : 5;
  for (let i = 0; i <= yTickCount; i++) {
    const yv = minY + (rangeY * i / yTickCount);
    gridGroup.appendChild(svg('line', { x1: margin.left, y1: sy(yv), x2: margin.left + chartW, y2: sy(yv), stroke: 'var(--grid-color)', 'stroke-dasharray': '2,2' }));
    gridGroup.appendChild(text(valueFormat(yv), margin.left - 8, sy(yv) + 4, { 'text-anchor': 'end', fill: 'var(--axis-color)', 'font-size': '10' }));
  }
  
  // X axis dates: about 6 labels, on day boundaries
  const days = Math.ceil(rangeX / DAY);
  const step = Math.max(1, Math.ceil(days / 6));
  for (let d = 0; d <= days; d += step) {
    const ts = minX + d * DAY;
    const label = new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    gridGroup.appendChild(text(label, sx(ts), margin.top + chartH + 15, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '10' }));
  }
  svgEl.appendChild(gridGroup);
  
  // Draw series
  for (let si = 0; si < series.length; si++) {
    const s = series[si];
    if (!s.points?.length) continue;
    
    const color = subjectColor(si);
    const sorted = [...s.points].filter(p => isFinite(p.x) && isFinite(p.y)).sort((a, b) => a.x - b.x);
    if (!sorted.length) continue;
    
    // Per-day means line
    const dayMeans = [];
    const byDay = {};
    for (const p of sorted) {
      const day = Math.floor(p.x / DAY);
      if (!byDay[day]) byDay[day] = [];
      byDay[day].push(p.y);
    }
    for (const [day, vals] of Object.entries(byDay)) {
      dayMeans.push({ x: (parseInt(day) + 0.5) * DAY, y: vals.reduce((a, b) => a + b, 0) / vals.length });
    }
    dayMeans.sort((a, b) => a.x - b.x);
    
    // Line through per-day means (solid, clear)
    if (dayMeans.length > 1) {
      let pathD = `M ${sx(dayMeans[0].x)} ${sy(dayMeans[0].y)}`;
      for (let i = 1; i < dayMeans.length; i++) {
        pathD += ` L ${sx(dayMeans[i].x)} ${sy(dayMeans[i].y)}`;
      }
      svgEl.appendChild(svg('path', { d: pathD, fill: 'none', stroke: color, 'stroke-width': 2.5 }));
    }
    
    // Individual points (small and faint)
    for (const p of sorted) {
      const circle = svg('circle', { cx: sx(p.x), cy: sy(p.y), r: 2, fill: color, opacity: 0.4 });
      title(circle, `${s.label}: ${valueFormat(p.y)}\n${new Date(p.x).toLocaleString()}`);
      svgEl.appendChild(circle);
    }
  }
  
  // Axis labels
  svgEl.appendChild(text(xLabel, width / 2, height - 3, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '12' }));
  svgEl.appendChild(text(yLabel, 12, height / 2, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '12', transform: `rotate(-90 12 ${height / 2})` }));
  
  return svgEl;
}

// Strip plot: dots per group plus mean and min-max range
// groups: [{id, label, values: [{value, runId}]}]
export function stripPlot(groups, opts = {}) {
  const { width = 500, height = 300, xLabel = '', yLabel = 'Score', yDomain = [0, 100],
          valueFormat = v => v?.toFixed(0) ?? '-' } = opts;
  
  if (!groups.length || groups.every(g => !g.values?.length)) {
    return emptyState('No data');
  }
  
  // Labels are cut to 12 characters; rotated labels need more room than flat ones.
  const bottomMargin = groups.length > 4 ? 80 : 36;
  
  const margin = { top: 20, right: 20, bottom: bottomMargin, left: 50 };
  const chartW = width - margin.left - margin.right;
  const chartH = height - margin.top - margin.bottom;
  
  const [minY, maxY] = yDomain;
  const rangeY = maxY - minY;
  
  const svgEl = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart' });
  
  const sy = y => margin.top + chartH - ((y - minY) / rangeY) * chartH;
  
  // Grid with fixed 0-100 ticks
  const gridGroup = svg('g', { class: 'chart-grid' });
  for (let i = 0; i <= 5; i++) {
    const yv = minY + (rangeY * i / 5);
    gridGroup.appendChild(svg('line', { x1: margin.left, y1: sy(yv), x2: margin.left + chartW, y2: sy(yv), stroke: 'var(--grid-color)', 'stroke-dasharray': '2,2' }));
    gridGroup.appendChild(text(valueFormat(yv), margin.left - 8, sy(yv) + 4, { 'text-anchor': 'end', fill: 'var(--axis-color)', 'font-size': '10' }));
  }
  svgEl.appendChild(gridGroup);
  
  // Draw groups
  const groupWidth = chartW / groups.length;
  
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    const vals = (g.values || []).map(v => v.value).filter(v => v != null && isFinite(v));
    
    if (!vals.length) continue;
    
    const color = subjectColor(gi);
    const centerX = margin.left + gi * groupWidth + groupWidth / 2;
    
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    
    // Range line (min-max)
    svgEl.appendChild(svg('line', { x1: centerX, y1: sy(Math.min(maxV, maxY)), x2: centerX, y2: sy(Math.max(minV, minY)), stroke: color, 'stroke-width': 2 }));
    
    // Mean marker
    const meanCircle = svg('circle', { cx: centerX, cy: sy(mean), r: 5, fill: color, stroke: 'var(--bg)', 'stroke-width': 1.5 });
    title(meanCircle, `${g.label}: mean ${valueFormat(mean)}, range ${valueFormat(minV)}-${valueFormat(maxV)}`);
    svgEl.appendChild(meanCircle);
    
    // Individual dots (jittered)
    for (const v of g.values) {
      if (v.value == null || !isFinite(v.value)) continue;
      const jitter = (Math.random() - 0.5) * 16;
      const dot = svg('circle', { cx: centerX + jitter, cy: sy(v.value), r: 3, fill: color, opacity: 0.5 });
      title(dot, `${g.label}: ${valueFormat(v.value)}\nRun: ${v.runId}`);
      svgEl.appendChild(dot);
    }
    
    // Group label with truncation and rotation
    const { text: labelText, full: labelFull } = truncateLabel(g.label, 12);
    const label = text(labelText, centerX, margin.top + chartH + 15, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '10' });
    if (labelText !== labelFull) title(label, labelFull);
    // Rotate labels if many groups
    if (groups.length > 4) {
      label.setAttribute('transform', `rotate(-45 ${centerX} ${margin.top + chartH + 15})`);
      label.setAttribute('text-anchor', 'end');
    }
    svgEl.appendChild(label);
  }
  
  if (yLabel) {
    svgEl.appendChild(text(yLabel, 12, height / 2, { 'text-anchor': 'middle', fill: 'var(--axis-color)', 'font-size': '12', transform: `rotate(-90 12 ${height / 2})` }));
  }
  
  return svgEl;
}

// Stacked horizontal bar chart
// groups: [{id, label, segments: [{id, label, value}]}]
export function stackedBarChart(groups, opts = {}) {
  const { width = 500, height = 300, segmentColors = {}, valueFormat = v => String(v) } = opts;
  
  if (!groups.length || groups.every(g => !g.segments?.length)) {
    return emptyState('No data');
  }
  
  // Find max label length for margin
  const maxLabelLen = Math.max(...groups.map(g => g.label?.length || 0));
  const leftMargin = Math.min(160, Math.max(80, maxLabelLen * 7 + 20));
  
  const margin = { top: 15, right: 60, bottom: 15, left: leftMargin };
  const chartW = width - margin.left - margin.right;
  const chartH = height - margin.top - margin.bottom;
  
  // Calculate max total
  let maxTotal = 0;
  for (const g of groups) {
    const total = (g.segments || []).reduce((sum, s) => sum + (s.value || 0), 0);
    if (total > maxTotal) maxTotal = total;
  }
  maxTotal = maxTotal || 1;
  
  const svgEl = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart' });
  
  const barHeight = Math.min(24, (chartH - 8) / groups.length - 4);
  const barGap = (chartH - barHeight * groups.length) / (groups.length + 1);
  
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    if (!g.segments?.length) continue;
    
    const y = margin.top + barGap + gi * (barHeight + barGap);
    let x = margin.left;
    
    for (const seg of g.segments) {
      if (!seg.value) continue;
      const w = (seg.value / maxTotal) * chartW;
      const color = segmentColors[seg.id] || 'var(--border)';
      const rect = svg('rect', { x, y, width: Math.max(1, w), height: barHeight, fill: color, rx: 2 });
      title(rect, `${g.label} / ${seg.label}: ${valueFormat(seg.value)}`);
      svgEl.appendChild(rect);
      if (w >= 18) {
        svgEl.appendChild(text(valueFormat(seg.value), x + w / 2, y + barHeight / 2 + 4, { 'text-anchor': 'middle', fill: '#fff', 'font-size': '11', 'pointer-events': 'none' }));
      }
      x += w;
    }
    
    // Group label with truncation
    const { text: labelText, full: labelFull } = truncateLabel(g.label, 18);
    const label = text(labelText, margin.left - 8, y + barHeight / 2 + 4, { 'text-anchor': 'end', fill: 'var(--axis-color)', 'font-size': '11' });
    if (labelText !== labelFull) title(label, labelFull);
    svgEl.appendChild(label);
  }
  
  return svgEl;
}

// HTML legend (not SVG) - returns a DIV element
export function legend(items, opts = {}) {
  const div = document.createElement('div');
  div.className = 'chart-legend-html';
  
  for (const item of items) {
    const span = document.createElement('span');
    span.className = 'legend-item';
    
    const swatch = document.createElement('span');
    swatch.className = 'legend-swatch';
    swatch.style.background = item.color;
    
    const label = document.createElement('span');
    label.className = 'legend-label';
    label.textContent = item.label;
    
    span.appendChild(swatch);
    span.appendChild(label);
    div.appendChild(span);
  }
  
  return div;
}

// Empty state
function emptyState(message) {
  const div = document.createElement('div');
  div.className = 'chart-empty';
  div.textContent = message;
  return div;
}

// Calculate Pearson correlation
export function pearsonR(xVals, yVals) {
  const n = xVals.length;
  if (n < 2) return null;
  
  const sumX = xVals.reduce((a, b) => a + b, 0);
  const sumY = yVals.reduce((a, b) => a + b, 0);
  const sumXY = xVals.reduce((sum, x, i) => sum + x * yVals[i], 0);
  const sumX2 = xVals.reduce((sum, x) => sum + x * x, 0);
  const sumY2 = yVals.reduce((sum, y) => sum + y * y, 0);
  
  const num = n * sumXY - sumX * sumY;
  const den = Math.sqrt((n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY));
  
  return den === 0 ? null : num / den;
}
