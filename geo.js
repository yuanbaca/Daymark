// Local grouping by great-circle distances. No address or network access.
(() => {
  'use strict';
  const rad = Math.PI / 180;
  const radius = 3958.7613; // mean Earth radius in miles

  function validate(p) {
    if (!p || !Number.isFinite(p.lat) || Math.abs(p.lat) > 90 ||
        !Number.isFinite(p.lon) || Math.abs(p.lon) > 180)
      throw new RangeError('Enter valid latitude and longitude for each visit.');
  }

  function check({mode, value, cap}) {
    if (cap !== undefined && (mode !== 'distance' || !Number.isSafeInteger(cap) || cap < 1))
      throw new RangeError('A combined area plan needs a positive whole-number visit limit.');
    if (mode === 'distance' && Number.isFinite(value) && value >= 0) return;
    if (mode === 'count' && Number.isSafeInteger(value)) return;
    if (mode === 'capacity' && Number.isSafeInteger(value) && value > 0) return;
    throw new RangeError('Choose a valid area size or visit limit.');
  }

  function distance(a, b) {
    if (a.lat === b.lat && Math.abs(a.lat) === 90) return 0;
    let d = Math.abs(b.lon - a.lon);
    if (d > 180) d = 360 - d;
    const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(d * rad / 2) ** 2;
    return 2 * radius * Math.asin(Math.sqrt(Math.min(1, h)));
  }

  function miles(a, b) {
    validate(a);
    validate(b);
    return distance(a, b);
  }

  // A map covering the Aleutians can cross the date line.
  function inRegion(p, region) {
    if (!p || !region) return false;
    const {south, west, north, east} = region;
    if (![p.lat,p.lon,south,west,north,east].every(Number.isFinite) ||
        Math.abs(p.lat)>90 || Math.abs(p.lon)>180 || p.lat<south || p.lat>north) return false;
    return west<=east ? p.lon>=west && p.lon<=east : p.lon>=west || p.lon<=east;
  }

  function center(points) {
    if (!points.length) return null;
    let x = 0, y = 0, z = 0;
    for (const p of points) {
      validate(p);
      const r = Math.cos(p.lat * rad);
      x += r * Math.cos(p.lon * rad);
      y += r * Math.sin(p.lon * rad);
      z += Math.sin(p.lat * rad);
    }
    // An exactly antipodal pair has no unique midpoint.
    if (Math.hypot(x, y, z) < 1e-12) return {lat: points[0].lat, lon: points[0].lon};
    return {lat: Math.atan2(z, Math.hypot(x, y)) / rad, lon: Math.atan2(y, x) / rad};
  }

  function span(points) {
    let max = 0;
    for (let i = 0; i < points.length; i++) {
      validate(points[i]);
      for (let j = 0; j < i; j++) max = Math.max(max, distance(points[i], points[j]));
    }
    return max;
  }

  function order(a, b) {
    return a.lon - b.lon || a.lat - b.lat ||
      (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
  }

  // Complete linkage via a nearest-neighbor chain. The distance between
  // two branches is their farthest cross-pair. A chain of nearby stops
  // therefore cannot make a group wider than the specified distance.
  function cluster(points, mode, value) {
    const n = points.length;
    const nodes = points.map(p => ({points: [p], width: 0}));
    const matrix = points.map(() => new Float64Array(n));
    for (let i = 1; i < n; i++)
      for (let j = 0; j < i; j++)
        matrix[i][j] = matrix[j][i] = distance(points[i], points[j]);
    const active = new Set(nodes.keys()), chain = [];
    while (active.size > 1) {
      // Prefer small branches on ties so repeated coordinates do not
      // produce a single large group and many singletons in count mode.
      if (!chain.length) {
        let seed = active.values().next().value;
        for (const j of active) if (nodes[j].points.length < nodes[seed].points.length) seed = j;
        chain.push(seed);
      }
      const a = chain[chain.length - 1], prev = chain[chain.length - 2];
      let b = prev, width = prev === undefined ? Infinity : matrix[a][prev];
      for (const j of active) {
        if (j !== a && (matrix[a][j] < width ||
            (prev === undefined && matrix[a][j] === width && nodes[j].points.length < nodes[b].points.length))) {
          b = j;
          width = matrix[a][b];
        }
      }
      if (b !== prev) {
        chain.push(b);
        continue;
      }
      chain.length -= 2;
      const left = nodes[b], right = nodes[a];
      nodes[b] = {left, right, width, points: left.points.concat(right.points)};
      active.delete(a);
      for (const j of active) if (j !== b)
        matrix[j][b] = matrix[b][j] = Math.max(matrix[a][j], matrix[b][j]);
    }

    const groups = [nodes[active.values().next().value]];
    const target = mode === 'count' ? Math.max(1, Math.min(value, n)) : n;
    while (groups.length < target) {
      let largest = 0;
      for (let j = 1; j < groups.length; j++) {
        const a = groups[largest], b = groups[j];
        if (b.width > a.width || (b.width === a.width && b.points.length > a.points.length))
          largest = j;
      }
      const node = groups[largest];
      if (mode === 'distance' && node.width <= value) break;
      groups[largest] = node.left;
      groups.push(node.right);
    }
    return groups.map(g => g.points);
  }

  // For a hard visit cap, split along a long geographic axis at the
  // largest gap that still fits the minimum number of days.
  function byCapacity(points, cap) {
    const days = Math.ceil(points.length / cap);
    if (days === 1) return [points];
    function farthest(from) {
      return points.reduce((a, b) => distance(from, a) >= distance(from, b) ? a : b);
    }
    const a = farthest(points[0]), b = farthest(a);
    const ranked = points.map(p => ({p, v: distance(a, p) ** 2 - distance(b, p) ** 2}))
      .sort((x, y) => x.v - y.v);
    let cut = 0, best = -1;
    for (let i = 1; i < points.length; i++) {
      const l = Math.ceil(i / cap), r = Math.ceil((points.length - i) / cap);
      if (l + r !== days || Math.abs(l - r) > 1) continue;
      const gap = ranked[i].v - ranked[i - 1].v;
      if (gap > best || (gap === best && Math.abs(2*i - points.length) < Math.abs(2*cut - points.length))) {
        cut = i;
        best = gap;
      }
    }
    const sorted = ranked.map(item => item.p);
    return byCapacity(sorted.slice(0, cut), cap).concat(byCapacity(sorted.slice(cut), cap));
  }

  function split(points, settings) {
    check(settings);
    points.forEach(validate);
    if (!points.length) return [];
    const sorted = points.slice().sort(order);
    const {mode, value} = settings;
    let groups = mode === 'capacity' ? byCapacity(sorted, value) : cluster(sorted, mode, value);
    // Each compact area is cut independently so a visit cap cannot cause
    // far-apart stops to be combined in an attempt to fill the last day.
    if (settings.cap !== undefined)
      groups = groups.flatMap(group => byCapacity(group, settings.cap));
    return groups.map(group => ({group, middle: center(group)}))
      .sort((a, b) => order(a.middle, b.middle)).map(item => item.group);
  }

  function nearestArea(point, areas, settings) {
    validate(point);
    check(settings);
    const {mode, value} = settings;
    let best = Infinity, index = -1;
    areas.forEach((group, i) => {
      if (!group.length || (mode === 'capacity' && group.length >= value) ||
          (settings.cap !== undefined && group.length >= settings.cap)) return;
      const middle = center(group);
      if (mode === 'distance' && group.some(p => distance(p, point) > value)) return;
      const d = distance(point, middle);
      if (d < best) {
        index = i;
        best = d;
      }
    });
    return index;
  }

  const api = {miles, center, inRegion, span, split, nearestArea};
  globalThis.Geo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
