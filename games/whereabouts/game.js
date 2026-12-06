/* Whereabouts — pin three photographs on the world map.
 * Classic script, no dependencies beyond the shared `Sunup` runtime.
 *
 * Map geometry: resources/whereabouts/world.svg is equirectangular, 100 units per degree,
 * so lon/lat <-> x/y is linear. "World" coordinates below are degrees measured from the
 * top-left corner of the map: wx = lon + 180 (0..360), wy = 90 - lat (0..180).
 * A view is { cx, cy, s }: the world point at the centre of the map box and the scale in
 * CSS pixels per degree.
 */
(function () {
  'use strict';

  var SLUG = 'whereabouts';
  var ROUND_MAX = 5000;      // points per photo
  var FULL_KM = 25;          // full marks inside this radius
  var FALLOFF_KM = 2000;     // score drops by a factor of e for every 2000 km beyond it
  var WIN_AT = 9000;         // out of 15000
  var EARTH_KM = 6371.0088;
  var UNITS = 100;           // world.svg units per degree
  var WORLD_W = 360, WORLD_H = 180;

  /* ================= pure helpers (no DOM) ================= */

  function rad(deg) { return deg * Math.PI / 180; }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  // Great-circle distance in km (haversine).
  function greatCircleKm(lat1, lon1, lat2, lon2) {
    var p1 = rad(lat1), p2 = rad(lat2);
    var a = Math.pow(Math.sin((p2 - p1) / 2), 2) +
            Math.cos(p1) * Math.cos(p2) * Math.pow(Math.sin(rad(lon2 - lon1) / 2), 2);
    return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function scoreFor(km) {
    if (!(km >= 0)) return 0;
    if (km <= FULL_KM) return ROUND_MAX;
    return Math.max(0, Math.round(ROUND_MAX * Math.exp(-(km - FULL_KM) / FALLOFF_KM)));
  }

  // Signed shortest longitude difference, in (-180, 180].
  function lonDelta(from, to) {
    var d = (to - from) % 360;
    if (d > 180) d -= 360;
    if (d <= -180) d += 360;
    return d;
  }

  function scaleLimits(w, h) {
    var min = Math.min(w / WORLD_W, h / WORLD_H);       // whole world visible
    return { min: min, max: Math.max(96, min * 16) };    // at least 16x, and ~1 km per pixel
  }

  // Keep a view inside the world and inside the zoom limits. Returns a new view.
  function clampView(v, w, h) {
    var lim = scaleLimits(w, h);
    var s = clamp(v.s, lim.min, lim.max);
    var vw = w / s, vh = h / s;
    return {
      s: s,
      cx: vw >= WORLD_W ? WORLD_W / 2 : clamp(v.cx, vw / 2, WORLD_W - vw / 2),
      cy: vh >= WORLD_H ? WORLD_H / 2 : clamp(v.cy, vh / 2, WORLD_H - vh / 2)
    };
  }

  function worldView(w, h) {
    return clampView({ cx: WORLD_W / 2, cy: WORLD_H / 2, s: 0 }, w, h);
  }

  // A view showing both points with some padding. If the short way between them crosses the
  // antimeridian the whole world is shown instead.
  function fitView(a, b, w, h, pad) {
    if (!a || !b) {
      var only = a || b;
      return clampView({ cx: only.lon + 180, cy: 90 - only.lat, s: Math.max(scaleLimits(w, h).min * 4, 6) }, w, h);
    }
    if (Math.abs(b.lon - a.lon) > 180) return worldView(w, h);
    var dx = Math.abs(b.lon - a.lon), dy = Math.abs(b.lat - a.lat);
    var s = Math.min((w - 2 * pad) / Math.max(dx, 1e-6), (h - 2 * pad) / Math.max(dy, 1e-6), 60);
    return clampView({ cx: (a.lon + b.lon) / 2 + 180, cy: 90 - (a.lat + b.lat) / 2, s: s }, w, h);
  }

  // The view after zooming `v` by `factor` while keeping screen point (px, py) fixed.
  function zoomedView(v, w, h, px, py, factor) {
    var lim = scaleLimits(w, h);
    var s = clamp(v.s * factor, lim.min, lim.max);
    var wx = v.cx + (px - w / 2) / v.s, wy = v.cy + (py - h / 2) / v.s;
    return clampView({ s: s, cx: wx - (px - w / 2) / s, cy: wy - (py - h / 2) / s }, w, h);
  }

  function toScreen(v, w, h, lon, lat) {
    return { x: (lon + 180 - v.cx) * v.s + w / 2, y: (90 - lat - v.cy) * v.s + h / 2 };
  }
  function toGeo(v, w, h, px, py) {
    return {
      lon: clamp((px - w / 2) / v.s + v.cx - 180, -180, 180),
      lat: clamp(90 - ((py - h / 2) / v.s + v.cy), -90, 90)
    };
  }

  function fmtInt(n) { return Math.round(n).toLocaleString('en-US'); }
  function fmtDist(km) {
    if (km < 1) return Math.max(1, Math.round(km * 1000)) + ' m';
    if (km < 10) return km.toFixed(1) + ' km';
    return fmtInt(km) + ' km';
  }
  function fmtCoord(lat, lon) {
    return Math.abs(lat).toFixed(2) + '°' + (lat >= 0 ? 'N' : 'S') + ', ' +
           Math.abs(lon).toFixed(2) + '°' + (lon >= 0 ? 'E' : 'W');
  }
  function meter(pts) {
    var n = clamp(Math.round(pts / 1000), 0, 5), out = '';
    for (var i = 0; i < 5; i++) out += i < n ? '●' : '○';
    return out;
  }
  function verdict(pts) {
    if (pts >= ROUND_MAX) return 'Spot on';
    if (pts >= 4500) return 'Very close';
    if (pts >= 3500) return 'Right neighbourhood of the world';
    if (pts >= 2000) return 'Right continent, more or less';
    if (pts >= 500) return 'A long way off';
    return 'Other side of the planet';
  }
  // results: [{ km, pts } | null, …]
  function buildShare(number, results) {
    var total = 0, lines = [];
    results.forEach(function (r, i) {
      if (!r) { lines.push((i + 1) + ' ○○○○○'); return; }
      total += r.pts;
      lines.push((i + 1) + ' ' + meter(r.pts) + ' ' + fmtDist(r.km));
    });
    return 'Whereabouts #' + number + ' — ' + fmtInt(total) + ' / ' + fmtInt(ROUND_MAX * results.length) + '\n' + lines.join('\n');
  }

  var core = {
    greatCircleKm: greatCircleKm, scoreFor: scoreFor, lonDelta: lonDelta, scaleLimits: scaleLimits,
    clampView: clampView, worldView: worldView, fitView: fitView, zoomedView: zoomedView,
    toScreen: toScreen, toGeo: toGeo, fmtDist: fmtDist, fmtCoord: fmtCoord, meter: meter, buildShare: buildShare
  };
  // Test hook: without a DOM (e.g. under jsc) only the pure helpers are exported.
  if (typeof document === 'undefined') { globalThis.WhereaboutsCore = core; return; }

  /* ================= the map ================= */

  var SVG_NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // createMap(worldSvgText, { onPin(pin|null), onEnter() }) -> controller
  function createMap(worldSvg, opts) {
    var h = Sunup.h;
    var src = new DOMParser().parseFromString(worldSvg, 'image/svg+xml');
    var srcPaths = src.querySelectorAll('path[data-n]');
    if (!srcPaths.length) throw new Error('world.svg contains no countries');

    var base = svgEl('svg', { 'class': 'wb-map-base', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' });
    base.appendChild(svgEl('rect', { 'class': 'wb-sea', x: 0, y: 0, width: WORLD_W * UNITS, height: WORLD_H * UNITS }));
    var land = svgEl('g', { 'class': 'wb-land' });
    var paths = [], names = [];
    Array.prototype.forEach.call(srcPaths, function (p) {
      var d = p.getAttribute('d');
      if (!d) return;
      var el = svgEl('path', { d: d });
      land.appendChild(el);
      paths.push(el);
      names.push(p.getAttribute('data-n') || '');
    });
    base.appendChild(land);
    var gd = '';
    for (var gx = 30; gx < 360; gx += 30) gd += 'M' + gx * UNITS + ' 0V' + WORLD_H * UNITS;
    for (var gy = 30; gy < 180; gy += 30) gd += 'M0 ' + gy * UNITS + 'H' + WORLD_W * UNITS;
    base.appendChild(svgEl('path', { 'class': 'wb-grat', d: gd }));

    var over = svgEl('svg', { 'class': 'wb-map-over', 'aria-hidden': 'true', focusable: 'false' });
    var lineA = svgEl('line', { 'class': 'wb-line' }), lineB = svgEl('line', { 'class': 'wb-line' });
    var truthG = svgEl('g', { 'class': 'wb-truth' });
    truthG.appendChild(svgEl('circle', { 'class': 'wb-truth-ring', r: 11 }));
    truthG.appendChild(svgEl('circle', { 'class': 'wb-truth-dot', r: 5 }));
    var pinG = svgEl('g', { 'class': 'wb-pin' });
    pinG.appendChild(svgEl('path', { d: 'M0 0C-3-9-11-14-11-22a11 11 0 1 1 22 0C11-14 3-9 0 0Z' }));
    pinG.appendChild(svgEl('circle', { cx: 0, cy: -22, r: 4 }));
    over.appendChild(lineA); over.appendChild(lineB); over.appendChild(truthG); over.appendChild(pinG);

    var btnIn = h('button', { 'class': 'su-icon-btn', type: 'button', 'aria-label': 'Zoom in', text: '+' });
    var btnOut = h('button', { 'class': 'su-icon-btn', type: 'button', 'aria-label': 'Zoom out', text: '−' });
    var btnHome = h('button', { 'class': 'su-icon-btn', type: 'button', 'aria-label': 'Show the whole world', text: '◎' });
    var controls = h('div', { 'class': 'wb-zoom' }, btnIn, btnOut, btnHome);

    var el = h('div', {
      'class': 'wb-map', tabindex: '0', role: 'application',
      'aria-label': 'World map. Arrow keys move the pin, plus and minus zoom, Enter confirms.'
    }, base, over, controls);

    var W = 0, H = 0;
    var view = { cx: WORLD_W / 2, cy: WORLD_H / 2, s: 1 };
    var atHome = true;                 // still showing the default whole-world view
    var pin = null, truth = null, truthOn = false, lineP = 0;
    var interactive = false;
    var anim = null, frame = 0;

    function measure() {
      var w = el.clientWidth, hh = el.clientHeight;
      if (!w || !hh) return false;
      if (w !== W || hh !== H) {
        W = w; H = hh;
        view = atHome ? worldView(W, H) : clampView(view, W, H);
      }
      return true;
    }

    function setShown(node, on) { node.style.display = on ? '' : 'none'; }

    function render() {
      frame = 0;
      if (!W || !H) return;
      var vw = W / view.s, vh = H / view.s;
      base.setAttribute('viewBox', ((view.cx - vw / 2) * UNITS).toFixed(2) + ' ' + ((view.cy - vh / 2) * UNITS).toFixed(2) +
        ' ' + (vw * UNITS).toFixed(2) + ' ' + (vh * UNITS).toFixed(2));
      var a = pin ? toScreen(view, W, H, pin.lon, pin.lat) : null;
      var b = truth ? toScreen(view, W, H, truth.lon, truth.lat) : null;
      setShown(pinG, !!a);
      if (a) pinG.setAttribute('transform', 'translate(' + a.x.toFixed(1) + ' ' + a.y.toFixed(1) + ')');
      setShown(truthG, !!b && truthOn);
      if (b) truthG.setAttribute('transform', 'translate(' + b.x.toFixed(1) + ' ' + b.y.toFixed(1) + ')');
      var drawLine = !!(a && b && lineP > 0);
      var crosses = drawLine && Math.abs(truth.lon - pin.lon) > 180;
      setShown(lineA, drawLine);
      setShown(lineB, crosses);
      if (drawLine) {
        // Draw along the short way round; when that crosses the antimeridian the line leaves one
        // edge of the map (lineA) and arrives from the other (lineB).
        var d = lonDelta(pin.lon, truth.lon);
        var end = toScreen(view, W, H, pin.lon + d, truth.lat);
        setLine(lineA, a.x, a.y, a.x + (end.x - a.x) * lineP, a.y + (end.y - a.y) * lineP);
        if (crosses) {
          var start = toScreen(view, W, H, truth.lon - d, pin.lat);
          setLine(lineB, start.x, start.y, start.x + (b.x - start.x) * lineP, start.y + (b.y - start.y) * lineP);
        }
      }
    }
    function setLine(line, x1, y1, x2, y2) {
      line.setAttribute('x1', x1.toFixed(1)); line.setAttribute('y1', y1.toFixed(1));
      line.setAttribute('x2', x2.toFixed(1)); line.setAttribute('y2', y2.toFixed(1));
    }
    function requestRender() { if (!frame) frame = requestAnimationFrame(render); }

    function setView(v) { view = clampView(v, W, H); atHome = false; requestRender(); }

    function stopAnim() {
      if (!anim) return;
      var a = anim; anim = null;
      cancelAnimationFrame(a.raf);
      if (a.done) a.done();
    }
    // Tween the view. `tick(t)` runs every frame with t in 0..1; `done` runs exactly once, also when
    // the animation is cut short by the player touching the map.
    function animateTo(target, ms, tick, done) {
      stopAnim();
      if (!measure()) { if (done) done(); return; }
      target = clampView(target, W, H);
      atHome = false;
      if (reduceMotion || ms <= 0) { view = target; if (tick) tick(1); render(); if (done) done(); return; }
      var from = { cx: view.cx, cy: view.cy, s: view.s }, t0 = null;
      var state = { raf: 0, done: done };
      function step(ts) {
        if (anim !== state) return;
        if (t0 === null) t0 = ts;
        var t = Math.min(1, (ts - t0) / ms);
        var e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        view = clampView({
          s: from.s * Math.pow(target.s / from.s, e),
          cx: from.cx + (target.cx - from.cx) * e,
          cy: from.cy + (target.cy - from.cy) * e
        }, W, H);
        if (tick) tick(t);
        render();
        if (t < 1) { state.raf = requestAnimationFrame(step); }
        else { anim = null; if (done) done(); }
      }
      anim = state;
      state.raf = requestAnimationFrame(step);
    }

    function zoomAround(px, py, factor, smooth) {
      if (!measure()) return;
      var target = zoomedView(view, W, H, px, py, factor);
      if (smooth) animateTo(target, 180); else { stopAnim(); setView(target); }
    }
    function zoomStep(factor) {
      if (!measure()) return;
      var p = pin && interactive ? toScreen(view, W, H, pin.lon, pin.lat) : null;
      if (!p || p.x < 0 || p.y < 0 || p.x > W || p.y > H) p = { x: W / 2, y: H / 2 };
      zoomAround(p.x, p.y, factor, true);
    }
    function goHome(smooth) {
      if (!measure()) return;
      if (smooth) animateTo(worldView(W, H), 260, null, function () { atHome = true; });
      else { stopAnim(); view = worldView(W, H); atHome = true; requestRender(); }
    }

    function emitPin() { if (opts.onPin) opts.onPin(pin ? { lat: pin.lat, lon: pin.lon } : null); }
    function placePin(geo) {
      pin = { lat: geo.lat, lon: geo.lon };
      requestRender();
      emitPin();
    }
    function keepPinVisible() {
      var p = toScreen(view, W, H, pin.lon, pin.lat), m = 30, v = { s: view.s, cx: view.cx, cy: view.cy };
      if (p.x < m) v.cx -= (m - p.x) / view.s;
      if (p.x > W - m) v.cx += (p.x - (W - m)) / view.s;
      if (p.y < m) v.cy -= (m - p.y) / view.s;
      if (p.y > H - m) v.cy += (p.y - (H - m)) / view.s;
      if (v.cx !== view.cx || v.cy !== view.cy) setView(v);
    }

    /* ----- pointer input: one finger pans or taps, two fingers pinch ----- */

    var pointers = {}, gesture = null, lastTap = null;
    function count() { return Object.keys(pointers).length; }
    // Position inside the map's drawing area (the SVG layers start inside the border).
    function localPos(e) {
      var r = el.getBoundingClientRect();
      return { x: e.clientX - r.left - el.clientLeft, y: e.clientY - r.top - el.clientTop };
    }
    function twoFingers() {
      var k = Object.keys(pointers), a = pointers[k[0]], b = pointers[k[1]];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
    }

    el.addEventListener('pointerdown', function (e) {
      if (e.target.closest && e.target.closest('.wb-zoom')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!measure()) return;
      stopAnim();
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
      var p = localPos(e);
      pointers[e.pointerId] = p;
      if (count() === 1) {
        gesture = { x0: p.x, y0: p.y, t0: Date.now(), moved: false, slop: e.pointerType === 'mouse' ? 4 : 9, pinch: null };
      } else if (gesture) {
        gesture.moved = true;
        gesture.pinch = count() === 2 ? twoFingers() : null;
      }
    });

    el.addEventListener('pointermove', function (e) {
      var prev = pointers[e.pointerId];
      if (!prev || !gesture) return;
      var p = localPos(e);
      pointers[e.pointerId] = p;
      var n = count();
      if (n === 1) {
        if (!gesture.moved) {
          if (Math.hypot(p.x - gesture.x0, p.y - gesture.y0) <= gesture.slop) return;
          gesture.moved = true;
          el.classList.add('is-dragging');
        }
        setView({ s: view.s, cx: view.cx - (p.x - prev.x) / view.s, cy: view.cy - (p.y - prev.y) / view.s });
      } else if (n === 2 && gesture.pinch) {
        var now = twoFingers(), was = gesture.pinch;
        var v = zoomedView(view, W, H, was.x, was.y, now.dist / was.dist);
        v.cx -= (now.x - was.x) / v.s;
        v.cy -= (now.y - was.y) / v.s;
        setView(v);
        gesture.pinch = now;
      }
    });

    function endPointer(e) {
      var p = pointers[e.pointerId];
      if (!p) return;
      delete pointers[e.pointerId];
      try { el.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
      var g = gesture;
      if (count() === 0) {
        gesture = null;
        el.classList.remove('is-dragging');
        if (g && !g.moved && e.type === 'pointerup' && Date.now() - g.t0 < 800) tap(p.x, p.y);
      } else if (g) {
        g.pinch = count() === 2 ? twoFingers() : null;   // the remaining finger carries on panning
      }
    }
    el.addEventListener('pointerup', endPointer);
    el.addEventListener('pointercancel', endPointer);

    function tap(x, y) {
      var now = Date.now();
      if (lastTap && now - lastTap.t < 330 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) {
        lastTap = null;                                   // double tap / double click: zoom in there
        zoomAround(x, y, 2.2, true);
        return;
      }
      lastTap = { t: now, x: x, y: y };
      if (interactive) placePin(toGeo(view, W, H, x, y));
    }

    el.addEventListener('wheel', function (e) {
      if (!measure()) return;
      e.preventDefault();
      var dy = e.deltaY * (e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? 240 : 1));
      var factor = clamp(Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0022)), 0.5, 2);
      var p = localPos(e);
      zoomAround(p.x, p.y, factor, false);
    }, { passive: false });

    /* ----- keyboard ----- */

    function nudge(dx, dy, px) {
      if (!measure()) return;
      stopAnim();
      if (!interactive) {
        setView({ s: view.s, cx: view.cx + dx * px * 3 / view.s, cy: view.cy + dy * px * 3 / view.s });
        return;
      }
      if (!pin) { placePin(toGeo(view, W, H, W / 2, H / 2)); return; }
      placePin({
        lon: clamp(pin.lon + dx * px / view.s, -180, 180),
        lat: clamp(pin.lat - dy * px / view.s, -90, 90)
      });
      keepPinVisible();
    }
    var ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    el.addEventListener('keydown', function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      var dir = ARROWS[e.key];
      if (dir) { e.preventDefault(); nudge(dir[0], dir[1], e.shiftKey ? 60 : 10); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomStep(1.7); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomStep(1 / 1.7); }
      else if (e.key === '0') { e.preventDefault(); goHome(true); }
      else if (e.key === 'Enter' && e.target === el) { e.preventDefault(); if (opts.onEnter) opts.onEnter(); }
    });

    btnIn.addEventListener('click', function () { zoomStep(1.9); });
    btnOut.addEventListener('click', function () { zoomStep(1 / 1.9); });
    btnHome.addEventListener('click', function () { goHome(true); });

    if (window.ResizeObserver) new ResizeObserver(function () { if (measure()) requestRender(); }).observe(el);
    else window.addEventListener('resize', function () { if (measure()) requestRender(); });

    /* ----- which country is under a point? (smallest countries are last in the file) ----- */

    var boxes = null;
    function countryAt(lon, lat) {
      try {
        if (!boxes) boxes = paths.map(function (p) { return p.getBBox(); });
        var pt = base.createSVGPoint();
        pt.x = (lon + 180) * UNITS; pt.y = (90 - lat) * UNITS;
        for (var i = paths.length - 1; i >= 0; i--) {
          var b = boxes[i];
          if (pt.x < b.x || pt.y < b.y || pt.x > b.x + b.width || pt.y > b.y + b.height) continue;
          if (paths[i].isPointInFill(pt)) return names[i];
        }
      } catch (err) { /* isPointInFill unsupported: no country read-out */ }
      return '';
    }

    return {
      el: el,
      countryAt: countryAt,
      getPin: function () { return pin ? { lat: pin.lat, lon: pin.lon } : null; },
      // Fresh round: whole world, no markers, optional restored pin.
      startRound: function (savedPin) {
        stopAnim();
        truth = null; truthOn = false; lineP = 0;
        pin = savedPin ? { lat: savedPin.lat, lon: savedPin.lon } : null;
        interactive = true;
        el.classList.remove('is-revealed');
        atHome = true;
        W = H = 0;                       // force a fresh whole-world view
        if (measure()) render();
      },
      // Show the answer: guess may be null (nothing recorded). `done` runs once the line is drawn.
      reveal: function (guess, answer, animate, done) {
        stopAnim();
        interactive = false;
        el.classList.add('is-revealed');
        pin = guess ? { lat: guess.lat, lon: guess.lon } : null;
        truth = { lat: answer.lat, lon: answer.lon };
        truthOn = false; lineP = 0;
        truthG.classList.remove('wb-pop');
        function finish() {
          lineP = 1; truthOn = true;
          if (animate) truthG.classList.add('wb-pop');
          render();
          if (done) done();
        }
        if (!measure()) { finish(); return; }
        var target = fitView(pin, truth, W, H, Math.min(70, W / 5, H / 4));
        if (!animate || !pin) { atHome = false; view = target; finish(); return; }
        animateTo(target, 1100, function (t) { lineP = clamp((t - 0.2) / 0.8, 0, 1); }, finish);
      }
    };
  }

  /* ================= the game ================= */

  var HELP =
    '<p>Three photographs, three places. Work out where each one was taken and pin it on the map.</p>' +
    '<ul>' +
    '<li><b>Drag</b> the map to move around. <b>Scroll, pinch</b> or use + / − to zoom; a double tap zooms in.</li>' +
    '<li><b>Tap</b> the map to drop your pin. Tap somewhere else to move it, then press <b>Confirm</b>.</li>' +
    '<li>Each photo is worth up to 5,000 points: full marks within 25 km, fewer the further away you are.</li>' +
    '<li>Tap the photo to see it larger.</li>' +
    '<li>Keyboard: focus the map, then arrow keys move the pin (hold Shift for bigger steps), + / − zoom, Enter confirms.</li>' +
    '</ul>' +
    '<p>Score 9,000 or more out of 15,000 to count the day as a win.</p>';

  var h = Sunup.h;
  var root = document.getElementById('game');
  Sunup.shell({ slug: SLUG, help: HELP });

  function safeUrl(u) { return /^https:\/\//.test(String(u)) ? String(u) : '#'; }
  function extLink(url, text) {
    return h('a', { href: safeUrl(url), target: '_blank', rel: 'noopener noreferrer', text: text });
  }
  // Nothing about the photo's origin is shown until the guess is in: a title, a photographer's
  // name or a link can all give the place away.
  function creditNodes(r, full) {
    if (!full) return ['Photographer, licence and source appear once you have guessed.'];
    return ['Photo: ', extLink(r.source_url, '“' + r.title + '”'), ' by ' + r.author + ' · ',
      extLink(r.license_url, r.license), ' · via Wikimedia Commons'];
  }

  function start(d, worldSvg) {
    var rounds = d.puzzle && d.puzzle.rounds;
    if (!Array.isArray(rounds) || !rounds.length) throw new Error('Puzzle has no rounds');
    var N = rounds.length;
    var store = Sunup.state(SLUG, d.day);
    var ids = rounds.map(function (r) { return r.id; }).join(',');
    var finishedBefore = !!Sunup.result(SLUG, d.day);

    // Saved state: { ids, guesses: [{lat, lon}], seen: how many reveals were dismissed, pin }
    var st = store.get(null);
    var usable = st && st.ids === ids && Array.isArray(st.guesses) && st.guesses.every(function (g) {
      return g && isFinite(g.lat) && isFinite(g.lon) && Math.abs(g.lat) <= 90 && Math.abs(g.lon) <= 180;
    });
    if (!usable) st = { ids: ids, guesses: [], seen: 0, pin: null };
    st.guesses = st.guesses.slice(0, N);
    st.seen = clamp(st.seen | 0, 0, st.guesses.length);
    // Finished according to the shared record but the guesses are gone (cleared storage, or the
    // puzzle changed): show the answers without per-photo scores.
    var detailLost = finishedBefore && st.guesses.length < N;

    function resultFor(i) {
      var g = st.guesses[i];
      if (!g) return null;
      var km = greatCircleKm(g.lat, g.lon, rounds[i].lat, rounds[i].lon);
      return { km: km, pts: scoreFor(km) };
    }
    function results() { return rounds.map(function (_, i) { return detailLost ? null : resultFor(i); }); }
    function total() { return results().reduce(function (sum, r) { return sum + (r ? r.pts : 0); }, 0); }
    function isFinished() { return detailLost || st.guesses.length >= N; }

    /* ----- skeleton ----- */

    var current = 0;             // round on screen
    var phase = 'guess';         // 'guess' | 'revealed' | 'review'
    var busy = false;            // reveal animation still running

    var chipsBox = h('div', { 'class': 'wb-chips' });
    var totalBox = h('div', { 'class': 'wb-total', 'aria-live': 'polite' });
    var img = h('img', { 'class': 'wb-img', alt: '', draggable: 'false' });
    var photoBtn = h('button', { 'class': 'wb-photo-btn', type: 'button', 'aria-label': 'Enlarge the photo', onclick: openLightbox },
      img, h('span', { 'class': 'wb-enlarge', 'aria-hidden': 'true', text: '⤢' }));
    var credit = h('p', { 'class': 'wb-credit' });
    var panel = h('div', { 'class': 'wb-panel' });
    var summary = h('section', { 'class': 'wb-summary', 'aria-label': 'Results' });
    var map = createMap(worldSvg, { onPin: onPin, onEnter: primaryAction });

    root.appendChild(h('div', { 'class': 'wb-top' }, chipsBox, totalBox));
    root.appendChild(h('div', { 'class': 'wb-stage' },
      h('div', { 'class': 'wb-photo' }, photoBtn, credit),
      h('div', { 'class': 'wb-side' }, map.el, panel)));
    root.appendChild(summary);

    img.addEventListener('load', function () { photoBtn.classList.remove('is-loading'); });
    img.addEventListener('error', function () {
      photoBtn.classList.remove('is-loading');
      photoBtn.classList.add('is-broken');
    });

    function setPhoto(i, revealed) {
      var r = rounds[i], url = Sunup.url(r.photo);
      if (img.getAttribute('src') !== url) {
        photoBtn.classList.remove('is-broken');
        photoBtn.classList.add('is-loading');
        img.setAttribute('src', url);
        if (img.complete && img.naturalWidth) photoBtn.classList.remove('is-loading');
      }
      img.alt = revealed ? r.title : 'Mystery photograph ' + (i + 1) + ' of ' + N;
      credit.textContent = '';
      creditNodes(r, revealed).forEach(function (n) { credit.appendChild(n.nodeType ? n : document.createTextNode(n)); });
    }
    function preload(i) { if (rounds[i]) { var pre = new Image(); pre.src = Sunup.url(rounds[i].photo); } }

    function renderTop() {
      var res = results(), fin = isFinished();
      chipsBox.textContent = '';
      rounds.forEach(function (_, i) {
        var r = res[i], answered = i < st.guesses.length || detailLost;
        var label = (i + 1) + (r ? ' · ' + fmtInt(r.pts) : '');
        var cls = 'wb-chip' + (i === current ? ' is-current' : '') + (answered ? ' is-done' : '');
        if (fin) {
          chipsBox.appendChild(h('button', { 'class': cls, type: 'button', text: label, 'aria-label': 'Photo ' + (i + 1) + (r ? ', ' + fmtInt(r.pts) + ' points' : ''),
            'aria-pressed': i === current ? 'true' : 'false', onclick: function () { review(i); } }));
        } else {
          chipsBox.appendChild(h('span', { 'class': cls, text: label }));
        }
      });
      totalBox.textContent = '';
      if (detailLost) { totalBox.appendChild(h('span', { text: 'Played' })); return; }
      totalBox.appendChild(h('b', { text: fmtInt(total()) }));
      totalBox.appendChild(h('span', { text: ' / ' + fmtInt(ROUND_MAX * N) }));
    }

    /* ----- guessing ----- */

    var readout, confirmBtn;
    function describePin(pin) {
      if (!pin) return 'Tap the map to drop a pin.';
      var where = map.countryAt(pin.lon, pin.lat);
      return 'Pin: ' + (where || 'open water') + ' · ' + fmtCoord(pin.lat, pin.lon);
    }
    function onPin(pin) {
      if (phase !== 'guess') return;
      st.pin = pin ? { lat: +pin.lat.toFixed(5), lon: +pin.lon.toFixed(5) } : null;
      store.set(st);
      if (readout) readout.textContent = describePin(pin);
      if (confirmBtn) confirmBtn.disabled = !pin;
    }

    function showGuess(i) {
      current = i; phase = 'guess';
      setPhoto(i, false);
      renderTop();
      map.startRound(st.pin);
      readout = h('p', { 'class': 'wb-readout', 'aria-live': 'polite', text: describePin(map.getPin()) });
      confirmBtn = h('button', { 'class': 'su-btn su-btn-primary', type: 'button', text: 'Confirm guess', onclick: confirmGuess });
      confirmBtn.disabled = !map.getPin();
      panel.textContent = '';
      panel.appendChild(h('div', { 'class': 'wb-panel-text' },
        h('p', { 'class': 'wb-prompt', text: 'Photo ' + (i + 1) + ' of ' + N + ': where was it taken?' }), readout));
      panel.appendChild(confirmBtn);
    }

    function confirmGuess() {
      if (phase !== 'guess') return;
      var pin = map.getPin();
      if (!pin) { Sunup.toast('Drop a pin on the map first'); return; }
      var keepFocus = document.activeElement === confirmBtn;
      st.guesses.push({ lat: +pin.lat.toFixed(5), lon: +pin.lon.toFixed(5) });
      st.pin = null;
      store.set(st);
      if (st.guesses.length >= N) recordFinish();
      showReveal(st.guesses.length - 1, true, keepFocus);
    }

    function recordFinish() {
      var t = total();
      Sunup.finish(SLUG, d.day, { won: t >= WIN_AT, score: t, summary: fmtInt(t) + ' pts' });
    }

    /* ----- reveal ----- */

    function resultBlock(i, animate) {
      var r = rounds[i], res = detailLost ? null : resultFor(i);
      var box = h('div', { 'class': 'wb-panel-text wb-result', 'aria-live': 'polite' });
      if (res) {
        var pts = h('b', { 'class': 'wb-pts', text: '+' + fmtInt(animate ? 0 : res.pts) });
        var fill = h('span', { style: { width: (animate ? 0 : 100 * res.pts / ROUND_MAX) + '%' } });
        box.appendChild(h('p', { 'class': 'wb-headline' }, h('b', { text: fmtDist(res.km) }), ' away ', pts));
        box.appendChild(h('div', { 'class': 'wb-bar', role: 'presentation' }, fill));
        box.appendChild(h('p', { 'class': 'wb-place' }, h('b', { text: r.place }), h('span', { text: ' — ' + verdict(res.pts) })));
        if (animate && !reduceMotion) {
          var t0 = null;
          var step = function (ts) {
            if (!pts.isConnected) return;
            if (t0 === null) t0 = ts;
            var t = Math.min(1, (ts - t0) / 900), e = 1 - Math.pow(1 - t, 3);
            pts.textContent = '+' + fmtInt(res.pts * e);
            fill.style.width = (100 * res.pts / ROUND_MAX * e) + '%';
            if (t < 1) requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        } else if (animate) {
          pts.textContent = '+' + fmtInt(res.pts);
          fill.style.width = (100 * res.pts / ROUND_MAX) + '%';
        }
      } else {
        box.appendChild(h('p', { 'class': 'wb-place' }, h('b', { text: r.place })));
        box.appendChild(h('p', { 'class': 'su-muted', text: 'Your pin for this photo was not saved on this device.' }));
      }
      return box;
    }

    var nextBtn = null;
    function showReveal(i, animate, focusNext) {
      current = i; phase = 'revealed';
      setPhoto(i, true);
      renderTop();
      preload(i + 1);
      var last = i >= N - 1;
      nextBtn = h('button', { 'class': 'su-btn su-btn-primary', type: 'button', text: last ? 'See results' : 'Next photo', onclick: nextRound });
      busy = true;
      nextBtn.disabled = true;
      panel.textContent = '';
      panel.appendChild(h('div', { 'class': 'wb-panel-text', 'aria-live': 'polite' }, h('p', { 'class': 'wb-prompt', text: 'Measuring…' })));
      panel.appendChild(nextBtn);
      map.reveal(st.guesses[i] || null, rounds[i], animate, function () {
        busy = false;
        if (phase !== 'revealed' || current !== i) return;
        panel.replaceChild(resultBlock(i, animate), panel.firstChild);
        nextBtn.disabled = false;
        if (focusNext) nextBtn.focus({ preventScroll: true });
      });
    }

    function nextRound() {
      if (phase !== 'revealed' || busy) return;
      var keepFocus = !!nextBtn && document.activeElement === nextBtn;
      st.seen = st.guesses.length;
      store.set(st);
      if (st.guesses.length >= N) { enterSummary(true); return; }
      showGuess(st.guesses.length);
      if (keepFocus) map.el.focus({ preventScroll: true });   // arrow keys work straight away
    }

    function primaryAction() {
      if (phase === 'guess') confirmGuess();
      else if (phase === 'revealed') nextRound();
    }

    /* ----- finished: summary + review ----- */

    function review(i) {
      current = i; phase = 'review';
      setPhoto(i, true);
      renderTop();
      panel.textContent = '';
      panel.appendChild(resultBlock(i, false));
      map.reveal(detailLost ? null : (st.guesses[i] || null), rounds[i], false);
      Array.prototype.forEach.call(summary.querySelectorAll('.wb-row'), function (row, n) {
        row.classList.toggle('is-current', n === i);
        row.setAttribute('aria-pressed', n === i ? 'true' : 'false');
      });
    }

    function headingFor(t) {
      if (t >= 14000) return 'Human compass!';
      if (t >= 12000) return 'Well travelled';
      if (t >= WIN_AT) return 'Good bearings';
      if (t >= 5000) return 'A bit lost';
      return 'Off the map';
    }

    function openEndCard() {
      var res = results(), t = total();
      var body = h('div', { 'class': 'whereabouts-end' });
      if (detailLost) {
        var rec = Sunup.result(SLUG, d.day);
        body.appendChild(h('p', { text: 'You have already played today' + (rec && rec.summary ? ': ' + rec.summary : '') + '.' }));
        Sunup.endCard({ heading: 'Whereabouts #' + d.number, body: body });
        return;
      }
      body.appendChild(h('p', { 'class': 'whereabouts-end-total' }, h('b', { text: fmtInt(t) }), ' / ' + fmtInt(ROUND_MAX * N)));
      var list = h('ul', { 'class': 'whereabouts-end-list' });
      rounds.forEach(function (r, i) {
        list.appendChild(h('li', null,
          h('span', { 'class': 'whereabouts-end-meter', 'aria-hidden': 'true', text: meter(res[i].pts) }),
          h('span', { 'class': 'whereabouts-end-place', text: r.place }),
          h('span', { 'class': 'whereabouts-end-pts', text: fmtDist(res[i].km) + ' · ' + fmtInt(res[i].pts) })));
      });
      body.appendChild(list);
      body.appendChild(h('p', { 'class': 'su-muted', text: t >= WIN_AT ? 'That counts as a win (9,000 or more).' : 'Reach 9,000 to count the day as a win.' }));
      Sunup.endCard({ heading: headingFor(t), body: body, shareText: buildShare(d.number, res) });
    }

    function showCredits() {
      var box = h('div', { 'class': 'whereabouts-credits' });
      var today = h('ul');
      rounds.forEach(function (r) {
        today.appendChild(h('li', null, extLink(r.source_url, r.title), ' — ' + r.author + ' · ', extLink(r.license_url, r.license)));
      });
      box.appendChild(h('h3', { text: 'Today’s photos' }));
      box.appendChild(today);
      var rest = h('div', null, h('p', { 'class': 'su-muted', text: 'Loading the full list…' }));
      box.appendChild(h('h3', { text: 'Every photo in the game' }));
      box.appendChild(rest);
      Sunup.modal({ title: 'Photo credits', body: box, actions: [{ label: 'Close', primary: true }] });
      Sunup.fetchJSON('resources/' + SLUG + '/credits.json').then(function (c) {
        var ul = h('ul');
        (c.photos || []).forEach(function (p) {
          ul.appendChild(h('li', null, extLink(p.source_url, p.title), ' — ' + p.author + ' · ', extLink(p.license_url, p.license)));
        });
        rest.textContent = '';
        rest.appendChild(h('p', { 'class': 'su-muted', text: 'All photographs come from Wikimedia Commons and are shown resized. Listed by author.' }));
        rest.appendChild(ul);
        if (c.map) rest.appendChild(h('p', { 'class': 'su-muted', text: c.map }));
      }).catch(function () {
        rest.textContent = '';
        rest.appendChild(h('p', { 'class': 'su-muted', text: 'The full list could not be loaded.' }));
      });
    }

    function buildSummary() {
      var res = results(), t = total();
      summary.textContent = '';
      summary.appendChild(h('h2', { text: detailLost ? 'Today’s places' : headingFor(t) }));
      if (!detailLost) {
        summary.appendChild(h('p', { 'class': 'wb-summary-total' }, h('b', { text: fmtInt(t) }), ' / ' + fmtInt(ROUND_MAX * N) + ' points'));
      }
      var list = h('div', { 'class': 'wb-rows' });
      rounds.forEach(function (r, i) {
        var x = res[i];
        list.appendChild(h('button', { 'class': 'wb-row', type: 'button', 'aria-pressed': 'false', onclick: function () { review(i); root.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' }); } },
          h('img', { 'class': 'wb-thumb', src: Sunup.url(r.photo), alt: '', loading: 'lazy' }),
          h('span', { 'class': 'wb-row-main' },
            h('b', { text: r.place }),
            h('span', { 'class': 'wb-row-sub', text: (x ? fmtDist(x.km) + ' away · ' : '') + 'photo by ' + r.author + ' (' + r.license + ')' })),
          h('span', { 'class': 'wb-row-pts' }, x ? [h('b', { text: fmtInt(x.pts) }), h('span', { 'aria-hidden': 'true', text: meter(x.pts) })] : null)));
      });
      summary.appendChild(list);
      var buttons = h('div', { 'class': 'su-row' });
      if (!detailLost) {
        buttons.appendChild(h('button', { 'class': 'su-btn su-btn-primary', type: 'button', text: 'Share', onclick: function () { Sunup.share(buildShare(d.number, results())); } }));
      }
      buttons.appendChild(h('button', { 'class': 'su-btn', type: 'button', text: 'Results', onclick: openEndCard }));
      buttons.appendChild(h('button', { 'class': 'su-btn', type: 'button', text: 'Photo credits', onclick: showCredits }));
      summary.appendChild(buttons);
      summary.appendChild(Sunup.countdownNode());
    }

    function enterSummary(celebrate) {
      if (!detailLost && !Sunup.result(SLUG, d.day)) recordFinish();
      root.classList.add('is-finished');
      buildSummary();
      review(celebrate ? N - 1 : 0);
      if (celebrate) openEndCard();
    }

    /* ----- photo lightbox ----- */

    function openLightbox() {
      if (document.querySelector('.whereabouts-lightbox')) return;
      var closeBtn = h('button', { 'class': 'su-icon-btn whereabouts-lightbox-x', type: 'button', 'aria-label': 'Close the photo', text: '✕' });
      var box = h('div', { 'class': 'whereabouts-lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo, enlarged' },
        h('img', { src: img.getAttribute('src'), alt: img.alt }), closeBtn);
      function close() {
        if (!box.isConnected) return;
        box.remove();
        document.removeEventListener('keydown', onKey, true);
        photoBtn.focus();
      }
      function onKey(e) {
        if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); close(); }
      }
      box.addEventListener('click', close);
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(box);
      closeBtn.focus();
    }

    // Enter with nothing focused acts like the main button.
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (document.querySelector('.su-overlay, .whereabouts-lightbox')) return;
      var a = document.activeElement;
      if (a && a !== document.body && a !== document.documentElement) return;
      primaryAction();
    });

    /* ----- where to resume ----- */

    if (isFinished()) enterSummary(false);
    else if (st.guesses.length > st.seen) showReveal(st.guesses.length - 1, false);
    else showGuess(st.guesses.length);
  }

  Promise.all([Sunup.loadDaily(SLUG), Sunup.fetchText('resources/' + SLUG + '/world.svg')]).then(function (res) {
    start(res[0], res[1]);
  }).catch(function (e) { Sunup.fail(root, e); });
})();
