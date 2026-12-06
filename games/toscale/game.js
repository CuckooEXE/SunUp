/* To Scale — resize one silhouette until it is the right size beside another.
 *
 * A day is five rounds (resources/toscale/<n>.json, see tools/builders/toscale.py). Each round has a
 * REFERENCE object, drawn at a fixed size, and a TARGET the player resizes. Both stand on one baseline
 * and share one scale (pixels per metre), so the picture is right exactly when the guess is right.
 *
 * Artwork needs no image files: an object is either an emoji or a small SVG path written for this game.
 * Either way it is drawn once onto a canvas, cropped to its inked area and used as a CSS mask, which
 * gives a clean silhouette whose edges are the object's real extent (emoji fonts pad their glyphs).
 */
(function () {
  'use strict';

  /* ================= pure logic (no DOM) ================= */

  var SLUG = 'toscale';
  var WIN_AT = 350;                       // out of 500
  var RANGE = Math.log(10);               // the target can be anything from 1/10 to 10 times the reference
  var STEP = Math.log(1.02);              // one key press or button tap changes the size by 2%
  var FREE = Math.log(1.03) / Math.LN2;   // error, in doublings, that still earns 100 (within 3%)
  var ZERO = 2;                           // error, in doublings, that earns nothing (off by 4x)

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  // 0-100 from how far the guess is from the truth as a ratio: 3% off is still 100, 4x off is 0,
  // linear in between on a log scale (each doubling of the error costs about 51 points).
  function scoreFor(guess, truth) {
    if (!(guess > 0) || !(truth > 0)) return 0;
    var err = Math.abs(Math.log(guess / truth)) / Math.LN2;
    return Math.round(100 * clamp(1 - Math.max(0, err - FREE) / (ZERO - FREE), 0, 1));
  }

  function tier(score) { return score >= 90 ? 'good' : score >= 70 ? 'near' : score >= 40 ? 'far' : 'miss'; }

  // Real width and height in metres of an object drawn `size` metres along its measured dimension;
  // `aspect` is the silhouette's width / height.
  function extent(obj, size, aspect) {
    return obj.dimension === 'length' ? { w: size, h: size / aspect } : { w: size * aspect, h: size };
  }

  // Pixels per metre for the stage. The reference holds a fixed size until the pair would no longer
  // fit in `room`; from there on the whole scene zooms out instead.
  function fitScale(room, ref, tgt) {
    var base = Math.min(room.h * 0.6, room.w * 0.4) / Math.max(ref.w, ref.h);
    return Math.min(base, room.w / (ref.w + tgt.w), room.h / Math.max(ref.h, tgt.h));
  }

  function fmtSize(m, sig) {
    var unit = 'm', v = m;
    if (m < 0.01) { unit = 'mm'; v = m * 1000; }
    else if (m < 1) { unit = 'cm'; v = m * 100; }
    else if (m >= 1000) { unit = 'km'; v = m / 1000; }
    return String(Number(v.toPrecision(sig || 3))) + ' ' + unit;
  }

  function measureOf(obj) { return obj.measure || obj.dimension; }

  function sizePhrase(obj, m, sig) {
    var s = fmtSize(m, sig), k = measureOf(obj);
    return s + (k === 'length' ? ' long' : k === 'width' ? ' wide' : k === 'diameter' ? ' across' : k === 'wingspan' ? ' wingspan' : ' tall');
  }

  function missText(guess, truth) {
    var r = guess / truth;
    if (Math.abs(Math.log(r)) <= Math.log(1.03) + 1e-9) return 'spot on';
    var big = r > 1, f = big ? r : 1 / r;
    if (f >= 2) return (f >= 10 ? Math.round(f) : Number(f.toFixed(1))) + '× too ' + (big ? 'big' : 'small');
    return Math.max(1, Math.round(Math.abs(r - 1) * 100)) + '% too ' + (big ? 'big' : 'small');
  }

  // Where a round starts: a size (as ln of target/reference) that is clearly wrong but gives nothing away.
  function startT(rand, trueT) {
    var lim = Math.log(7), t = 0;
    for (var i = 0; i < 40; i++) {
      t = (rand() * 2 - 1) * lim;
      if (Math.abs(t - trueT) >= Math.log(1.4)) break;
    }
    return t;
  }

  // Bounding box and long-axis angle of the opaque pixels of a square RGBA buffer.
  function scan(data, size) {
    var x0 = size, y0 = size, x1 = -1, y1 = -1, n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        if (data[(y * size + x) * 4 + 3] > 40) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        }
      }
    }
    if (!n) return null;
    var mx = sx / n, my = sy / n;
    var angle = 0.5 * Math.atan2(2 * (sxy / n - mx * my), (sxx / n - mx * mx) - (syy / n - my * my));
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, angle: angle };
  }

  // Smallest rotation (radians) that lays an axis at `angle` flat, or stands it upright.
  function turnFor(angle, upright) {
    var d = (upright ? Math.PI / 2 : 0) - angle;
    while (d > Math.PI / 2) d -= Math.PI;
    while (d <= -Math.PI / 2) d += Math.PI;
    return d;
  }

  var core = {
    RANGE: RANGE, STEP: STEP, WIN_AT: WIN_AT,
    clamp: clamp, scoreFor: scoreFor, tier: tier, extent: extent, fitScale: fitScale, fmtSize: fmtSize,
    sizePhrase: sizePhrase, missText: missText, startT: startT, scan: scan, turnFor: turnFor
  };

  // No page (the jsc unit tests): hand out the pure functions and stop.
  if (typeof document === 'undefined') { globalThis.ToScaleCore = core; return; }

  /* ================= artwork ================= */

  var h = Sunup.h;
  var EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Segoe UI Symbol","Noto Color Emoji","Twemoji Mozilla",sans-serif';
  var GLYPH_PX = 256, CANVAS_PX = 400;   // room to spare so a rotated glyph is never clipped
  var CAN_MASK = !!(window.CSS && CSS.supports &&
    (CSS.supports('mask-image', 'none') || CSS.supports('-webkit-mask-image', 'none')));
  var artCache = {};

  function rasterise(obj, turn) {
    var c = document.createElement('canvas');
    c.width = c.height = CANVAS_PX;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.translate(CANVAS_PX / 2, CANVAS_PX / 2);
    if (turn) ctx.rotate(turn);
    ctx.fillStyle = '#000';
    if (obj.svg) {
      var bw = obj.svg.box[0], bh = obj.svg.box[1], k = GLYPH_PX / Math.max(bw, bh);
      ctx.scale(k, k);
      ctx.translate(-bw / 2, -bh / 2);
      ctx.fill(new Path2D(obj.svg.d));
    } else {
      ctx.font = GLYPH_PX + 'px ' + EMOJI_FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(obj.glyph, 0, 0);
    }
    return ctx.getImageData(0, 0, CANVAS_PX, CANVAS_PX);
  }

  // → { url, aspect }. url is a PNG whose alpha channel is the silhouette, cropped tight; it is null when
  // the canvas route is unavailable, in which case the object is shown as plain text / inline SVG instead.
  function makeArt(obj) {
    var plain = { url: null, aspect: obj.svg ? obj.svg.box[0] / obj.svg.box[1] : 1 };
    if (!CAN_MASK) return plain;
    try {
      var img = rasterise(obj, 0), box = scan(img.data, CANVAS_PX);
      if (box && obj.straighten) {
        var turn = turnFor(box.angle, obj.dimension === 'height');
        if (Math.abs(turn) > 0.04) { img = rasterise(obj, turn); box = scan(img.data, CANVAS_PX); }
      }
      // Nothing drawn, or ink right up to the edge (clipped, or a browser that scrambles canvas reads).
      if (!box || box.w < 2 || box.h < 2 || box.w > CANVAS_PX - 4 || box.h > CANVAS_PX - 4) return plain;
      var out = document.createElement('canvas');
      out.width = box.w; out.height = box.h;
      var octx = out.getContext('2d'), cut = octx.createImageData(box.w, box.h), src = img.data, dst = cut.data;
      for (var y = 0; y < box.h; y++) {
        for (var x = 0; x < box.w; x++) {
          var a = src[((box.y + y) * CANVAS_PX + box.x + x) * 4 + 3], o = (y * box.w + x) * 4;
          dst[o] = dst[o + 1] = dst[o + 2] = 255;
          dst[o + 3] = a <= 16 ? 0 : Math.min(255, (a - 16) * 3);   // glass, shadows and hairlines become solid
        }
      }
      octx.putImageData(cut, 0, 0);
      return { url: out.toDataURL('image/png'), aspect: box.w / box.h };
    } catch (e) {
      return plain;
    }
  }

  function artFor(obj) {
    if (!artCache[obj.id]) artCache[obj.id] = makeArt(obj);
    return artCache[obj.id];
  }

  function inlineShape(svg) {
    var NS = 'http://www.w3.org/2000/svg';
    var el = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    el.setAttribute('viewBox', '0 0 ' + svg.box[0] + ' ' + svg.box[1]);
    el.setAttribute('preserveAspectRatio', 'none');
    path.setAttribute('d', svg.d);
    el.appendChild(path);
    return el;
  }

  // Puts obj's silhouette on a .toscale-fig element and returns its art.
  function paint(el, obj) {
    var art = artFor(obj), image = art.url ? 'url("' + art.url + '")' : '';
    el.textContent = '';
    el.classList.toggle('toscale-plain', !art.url);
    el.style.setProperty('-webkit-mask-image', image);
    el.style.setProperty('mask-image', image);
    if (!art.url) el.appendChild(obj.svg ? inlineShape(obj.svg) : h('span', { text: obj.glyph }));
    return art;
  }

  /* ================= page ================= */

  var HELP =
    '<p>Two silhouettes stand on the same ground. One is the <b>reference</b>: it never changes. ' +
    'Resize the green one until the pair looks true to life, as if they really stood side by side.</p>' +
    '<ul>' +
    '<li>Resize it with the round handle on its corner, the slider, or <b>+</b> and <b>−</b>.</li>' +
    '<li>Drag the green shape itself to move it: stand it right beside the reference, in front of it, or on top. Double-tap it to send it back.</li>' +
    '<li>Only the bracketed dimension counts: a height, a length, a diameter. The silhouettes are simplified, so do not read much into the other direction.</li>' +
    '<li><b>Lock in</b> to score the round out of 100. Within 3% is a perfect 100, every doubling of your error costs about 50 points, and four times too big or too small scores nothing.</li>' +
    '<li>Five rounds a day, 500 points in all. 350 or more counts as a win.</li>' +
    '</ul>';

  var FLOOR = 22;       // height of the ground strip under the baseline (px)
  var PAD_TOP = 20;     // clear space above the tallest thing
  var PAD_X = 22;       // clear space left and right
  var SLIDER_MAX = 400; // slider steps across the whole range (about 1.2% each)
  var ARROW = { tall: '\u2195\uFE0E', flat: '\u2194\uFE0E' };   // up-down and left-right arrows, forced to text style

  var root = document.getElementById('game');
  Sunup.shell({ slug: SLUG, help: HELP });

  function verdict(score) {
    return score === 100 ? 'Dead on' : score >= 90 ? 'Sharp eye' : score >= 70 ? 'Close' :
      score >= 40 ? 'In the neighbourhood' : score > 0 ? 'Way off' : 'Not even close';
  }

  function validRound(r) {
    return !!r && typeof r.g === 'number' && r.g > 0 && typeof r.s === 'number' && r.s >= 0 && r.s <= 100;
  }

  function run(d) {
    var rounds = d.puzzle && d.puzzle.rounds;
    if (!Array.isArray(rounds) || !rounds.length) throw new Error('Today’s puzzle has no rounds.');
    var total = rounds.length, maxScore = total * 100;
    var store = Sunup.state(SLUG, d.day);
    var st = store.get(null);
    if (!st || !Array.isArray(st.done)) st = { done: [], live: null };
    st.done = st.done.filter(validRound).slice(0, total);

    var idx = 0, phase = 'play';          // 'play' | 'reveal' | 'over'
    var ref, tgt, refArt, tgtArt;
    var t = 0;                            // ln(target size / reference size) as currently set
    var guessM = 0;                       // locked-in guess, metres
    var px = { w: 1, h: 1 };              // the target's current size on screen
    var lockedAt = 0, drag = null;
    var off = { x: 0, y: 0 };             // where the player has carried the target, in px from its home spot
    var home = { x: 0, w: 0, h: 0 };      // that home spot and the stage size, from the last draw

    function sum() { return st.done.reduce(function (a, r) { return a + r.s; }, 0); }
    function finalScore() {
      var res = Sunup.result(SLUG, d.day);
      return st.done.length < total && res && typeof res.score === 'number' ? res.score : sum();
    }
    function recordDay() {
      var s = sum();
      Sunup.finish(SLUG, d.day, { won: s >= WIN_AT, score: s, summary: s + '/' + maxScore });
    }

    /* ----- elements ----- */

    var pips = h('div', { class: 'toscale-pips', 'aria-hidden': 'true' });
    var roundLabel = h('span', { class: 'toscale-round' });
    var scoreLabel = h('span', { class: 'toscale-score' });
    var grid = h('div', { class: 'toscale-grid' });
    var gridFine = h('div', { class: 'toscale-grid toscale-grid-fine' });
    var ground = h('div', { class: 'toscale-ground' });
    var refFig = h('div', { class: 'toscale-fig toscale-ref' });
    var tgtFig = h('div', { class: 'toscale-fig toscale-tgt' });
    var ghostFig = h('div', { class: 'toscale-fig toscale-ghost', hidden: true });
    var refRule = h('div', { class: 'toscale-rule toscale-rule-ref' });
    var tgtRule = h('div', { class: 'toscale-rule toscale-rule-tgt' });
    var grip = h('div', { class: 'toscale-grip' });
    var stage = h('div', { class: 'toscale-stage', role: 'img' },
      gridFine, grid, ground, refRule, tgtRule, refFig, tgtFig, ghostFig, grip);
    var refCap = h('div', { class: 'toscale-cap toscale-cap-ref' });
    var tgtCap = h('div', { class: 'toscale-cap toscale-cap-tgt' });
    var minus = h('button', { class: 'su-icon-btn toscale-step', type: 'button', 'aria-label': 'Smaller', text: '−' });
    var plus = h('button', { class: 'su-icon-btn toscale-step', type: 'button', 'aria-label': 'Bigger', text: '+' });
    var slider = h('input', { class: 'toscale-slider', type: 'range', min: '0', max: String(SLIDER_MAX), step: '1' });
    var controls = h('div', { class: 'toscale-controls' }, minus, slider, plus);
    var reveal = h('div', { class: 'toscale-reveal', 'aria-live': 'polite', hidden: true });
    var action = h('button', { class: 'su-btn su-btn-primary toscale-action', type: 'button' });

    ground.style.height = FLOOR + 'px';
    grid.style.bottom = gridFine.style.bottom = FLOOR + 'px';

    /* ----- drawing ----- */

    function place(el, x, w, hgt, lift) {
      el.style.left = x + 'px';
      el.style.bottom = (FLOOR + (lift || 0)) + 'px';
      el.style.width = Math.max(w, 3) + 'px';     // keep hairline shapes (a pencil seen side-on) visible
      el.style.height = Math.max(hgt, 3) + 'px';
      if (el.classList.contains('toscale-plain')) el.style.fontSize = Math.min(w, hgt) + 'px';
    }

    // The bracket that marks which dimension is being compared: beside the figure for a height,
    // under the baseline for a length.
    function placeRule(el, obj, x, w, hgt, lift) {
      var tall = obj.dimension === 'height';
      el.classList.toggle('is-tall', tall);
      el.style.left = (tall ? x - 9 : x) + 'px';
      el.style.bottom = ((tall ? FLOOR : FLOOR - 11) + (lift || 0)) + 'px';
      el.style.width = (tall ? 5 : Math.max(w, 1.5)) + 'px';
      el.style.height = (tall ? Math.max(hgt, 1.5) : 5) + 'px';
    }

    // mode: 'instant' (dragging), 'smooth' (key and button steps) or 'reveal' (the slow slide to the truth)
    function draw(mode) {
      var W = stage.clientWidth, H = stage.clientHeight;
      if (!W || !H || !ref) return;
      var gap = clamp(W * 0.07, 22, 40);
      var room = { w: W - 2 * PAD_X - gap, h: H - FLOOR - PAD_TOP };
      var r = extent(ref, ref.size, refArt.aspect);
      var g = extent(tgt, phase === 'play' ? ref.size * Math.exp(t) : tgt.size, tgtArt.aspect);
      var ghost = phase === 'play' ? null : extent(tgt, guessM, tgtArt.aspect);
      // After the reveal the true size and the guess share one slot, centred on each other.
      var slot = ghost ? { w: Math.max(g.w, ghost.w), h: Math.max(g.h, ghost.h) } : g;
      var s = fitScale(room, r, slot);
      var x0 = (W - (r.w + slot.w) * s - gap) / 2;
      var slotX = x0 + r.w * s + gap;
      var tx = slotX + (slot.w - g.w) * s / 2;

      stage.classList.toggle('is-smooth', mode === 'smooth');
      stage.classList.toggle('is-reveal', mode === 'reveal');
      px = { w: g.w * s, h: g.h * s };
      home = { x: tx, w: W, h: H };
      if (phase === 'play') clampOff(); else off = { x: 0, y: 0 };
      var lift = off.y;
      tx += off.x;
      stage.classList.toggle('is-moved', !!(off.x || off.y));
      place(refFig, x0, r.w * s, r.h * s);
      place(tgtFig, tx, px.w, px.h, lift);
      if (ghost) place(ghostFig, slotX + (slot.w - ghost.w) * s / 2, ghost.w * s, ghost.h * s);
      placeRule(refRule, ref, x0, r.w * s, r.h * s);
      placeRule(tgtRule, tgt, tx, px.w, px.h, lift);
      grip.style.left = (tx + px.w) + 'px';
      grip.style.bottom = (FLOOR + lift + px.h) + 'px';

      // One grid square is the reference's own measured size, so the grid tightens as the scene zooms out.
      var unit = ref.size * s, fine = unit / 4;
      grid.style.backgroundSize = unit + 'px ' + unit + 'px';
      gridFine.style.backgroundSize = fine + 'px ' + fine + 'px';
      gridFine.style.opacity = fine >= 9 ? '1' : '0';
    }

    // Keep a carried target on the stage: at least a strip of it in view, never below the ground,
    // and back on the ground when it is let go just above it.
    function clampOff() {
      var keep = Math.min(px.w, 28);
      off.x = clamp(off.x, keep - px.w - home.x, home.w - keep - home.x);
      off.y = clamp(off.y, 0, Math.max(0, home.h - FLOOR - Math.min(px.h, 28)));
    }

    function setT(v, mode, fromSlider) {
      t = clamp(v, -RANGE, RANGE);
      if (!fromSlider) slider.value = String(Math.round((t + RANGE) / (2 * RANGE) * SLIDER_MAX));
      slider.setAttribute('aria-valuetext', Number(Math.exp(t).toPrecision(2)) + ' times the reference');
      draw(mode);
    }

    function saveLive() {
      if (phase !== 'play') return;
      st.live = { r: idx, t: t, x: Math.round(off.x), y: Math.round(off.y) };
      store.set(st);
    }

    function stepBy(dir) {
      if (phase === 'play') setT(t + dir * STEP, 'smooth');
    }

    function header() {
      pips.textContent = '';
      for (var k = 0; k < total; k++) {
        var done = st.done[k];
        pips.appendChild(h('span', { class: 'toscale-pip' + (done ? ' is-' + tier(done.s) : k === idx ? ' is-now' : '') }));
      }
      roundLabel.textContent = 'Round ' + (idx + 1) + ' of ' + total;
      scoreLabel.textContent = 'Score ' + sum();
    }

    function caption(el, tag, obj, withSize) {
      var arrow = obj.dimension === 'height' ? ARROW.tall : ARROW.flat;
      el.textContent = '';
      el.appendChild(h('span', { class: 'toscale-tag', text: tag }));
      el.appendChild(h('b', { text: obj.name }));
      el.appendChild(h('span', { class: 'toscale-meas', text: withSize ? sizePhrase(obj, obj.size, 5) : arrow + ' ' + measureOf(obj) }));
    }

    /* ----- rounds ----- */

    function begin(i) {
      idx = i;
      phase = 'play';
      ref = rounds[i].reference;
      tgt = rounds[i].target;
      refArt = paint(refFig, ref);
      tgtArt = paint(tgtFig, tgt);
      paint(ghostFig, tgt);
      ghostFig.hidden = true;
      grip.hidden = false;
      stage.classList.remove('is-locked');
      stage.setAttribute('aria-label', 'Reference: ' + ref.name + '. To resize: ' + tgt.name + '.');
      caption(refCap, 'Reference', ref, false);
      caption(tgtCap, 'Resize this', tgt, false);
      slider.disabled = minus.disabled = plus.disabled = false;
      slider.setAttribute('aria-label', 'Size of ' + tgt.name);
      controls.hidden = false;
      reveal.hidden = true;
      reveal.textContent = '';
      action.textContent = 'Lock in';
      header();
      var saved = st.live && st.live.r === i && typeof st.live.t === 'number' && isFinite(st.live.t);
      off = { x: saved && isFinite(st.live.x) ? Number(st.live.x) || 0 : 0, y: saved && isFinite(st.live.y) ? Number(st.live.y) || 0 : 0 };
      setT(saved ? st.live.t : startT(Sunup.rng((d.day + 1) * 7919 + i * 104729), Math.log(tgt.size / ref.size)), 'instant');
    }

    function lockIn() {
      guessM = ref.size * Math.exp(t);
      var pts = scoreFor(guessM, tgt.size);
      st.done.push({ g: guessM, s: pts });
      st.live = null;
      store.set(st);
      if (st.done.length >= total) recordDay();
      lockedAt = Date.now();

      phase = 'reveal';
      drag = null;
      stage.classList.remove('is-dragging');
      stage.classList.add('is-locked');
      ghostFig.hidden = false;
      grip.hidden = true;
      slider.disabled = minus.disabled = plus.disabled = true;
      draw('reveal');
      caption(refCap, 'Reference', ref, true);
      caption(tgtCap, 'Actual size', tgt, true);

      controls.hidden = true;
      reveal.textContent = '';
      reveal.hidden = false;
      reveal.appendChild(h('div', { class: 'toscale-points is-' + tier(pts) }, h('b', { text: String(pts) }), h('span', { text: 'of 100' })));
      reveal.appendChild(h('div', { class: 'toscale-facts' },
        h('p', { class: 'toscale-verdict', text: verdict(pts) }),
        h('p', null, h('b', { text: tgt.name }), ': ' + sizePhrase(tgt, tgt.size, 5) + ' · You guessed ' + fmtSize(guessM, 3) +
          ' (' + missText(guessM, tgt.size) + ')'),
        h('p', null, h('b', { text: ref.name }), ': ' + sizePhrase(ref, ref.size, 5)),
        h('p', { class: 'toscale-note', text: tgt.note + ' ' + ref.note })));
      action.textContent = st.done.length >= total ? 'See results' : 'Next round';
      header();
      if (action.scrollIntoView) action.scrollIntoView({ block: 'nearest' });
    }

    /* ----- input ----- */

    // The round handle resizes; the shape itself is picked up and carried.
    function onDown(e) {
      if (phase !== 'play' || e.button > 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, move: e.currentTarget === tgtFig };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
      stage.classList.add('is-dragging');
      e.preventDefault();
    }
    function onMove(e) {
      if (!drag || e.pointerId !== drag.id || phase !== 'play') return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (drag.move) {
        off.x += dx;
        off.y -= dy;
        draw('instant');
        return;
      }
      // Follow the pointer along the figure's diagonal (out and up = bigger). Working in ratios keeps the
      // drag steady while the scene zooms, and a floor on each axis lets flat or thin shapes respond too.
      var diag = Math.sqrt(px.w * px.w + px.h * px.h) || 1;
      var along = dx * Math.max(px.w / diag, 0.3) - dy * Math.max(px.h / diag, 0.3);
      setT(t + along / Math.max(diag, 36), 'instant');
    }
    function onUp(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var moved = drag.move;
      drag = null;
      stage.classList.remove('is-dragging');
      if (moved && off.y < 10 && off.y !== 0) { off.y = 0; draw('smooth'); }   // settle onto the ground
      saveLive();
    }
    tgtFig.addEventListener('dblclick', function () {
      if (phase !== 'play') return;
      off = { x: 0, y: 0 };
      draw('smooth');
      saveLive();
    });
    [tgtFig, grip].forEach(function (el) {
      el.addEventListener('pointerdown', onDown);
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    });

    slider.addEventListener('input', function () {
      if (phase === 'play') setT(Number(slider.value) / SLIDER_MAX * 2 * RANGE - RANGE, 'instant', true);
    });
    slider.addEventListener('change', saveLive);

    // − and + step once per press and repeat while held down.
    function holdable(btn, dir) {
      var wait = null, repeat = null, pointerAt = 0;
      function stop() {
        if (wait === null && repeat === null) return;
        clearTimeout(wait);
        clearInterval(repeat);
        wait = repeat = null;
        pointerAt = Date.now();
        saveLive();
      }
      btn.addEventListener('pointerdown', function (e) {
        if (btn.disabled || e.button > 0) return;
        stop();
        stepBy(dir);
        pointerAt = Date.now();
        wait = setTimeout(function () { repeat = setInterval(function () { stepBy(dir); }, 55); }, 380);
      });
      ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach(function (ev) { btn.addEventListener(ev, stop); });
      // A click with no press just before it came from the keyboard or assistive technology.
      btn.addEventListener('click', function () {
        if (Date.now() - pointerAt > 700) { stepBy(dir); saveLive(); }
      });
    }
    holdable(minus, -1);
    holdable(plus, 1);

    document.addEventListener('keydown', function (e) {
      if (phase !== 'play' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('.su-overlay')) return;           // a dialog is open
      var el = e.target, tag = el && el.tagName;
      if ((tag === 'INPUT' && el !== slider) || tag === 'TEXTAREA' || tag === 'SELECT') return;
      var dir = (e.key === '+' || e.key === '=') ? 1 : (e.key === '-' || e.key === '_') ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      stepBy(dir);
      saveLive();
    });

    action.addEventListener('click', function () {
      if (phase === 'play') { lockIn(); return; }
      if (phase !== 'reveal' || Date.now() - lockedAt < 600) return;   // a double tap must not skip the reveal
      if (st.done.length >= total) showSummary(true);
      else begin(st.done.length);
    });

    window.addEventListener('resize', function () { if (phase !== 'over') draw('instant'); });

    /* ----- results ----- */

    function shareText(score) {
      var marks = st.done.map(function (r, k) {
        var square = { good: '🟩', near: '🟨', far: '🟧', miss: '🟥' }[tier(r.s)];
        return square + (r.s === 100 ? '' : r.g > rounds[k].target.size ? '↑' : '↓');
      });
      return 'To Scale #' + d.number + ' · ' + score + '/' + maxScore + (marks.length ? '\n' + marks.join(' ') : '');
    }

    function openCard() {
      var score = finalScore();
      var heading = score >= 450 ? 'Eagle-eyed' : score >= WIN_AT ? 'Well judged' : score >= 200 ? 'Rough sketch' : 'Out of proportion';
      var body = h('div', null,
        h('p', { class: 'toscale-end-total' }, h('b', { text: String(score) }), ' / ' + maxScore),
        h('p', { class: 'toscale-end-marks', text: shareText(score).split('\n')[1] || '' }));
      Sunup.endCard({ heading: heading, body: body, shareText: shareText(score) });
    }

    function showSummary(withCard) {
      phase = 'over';
      var score = finalScore();
      var list = h('ol', { class: 'toscale-rows' });
      st.done.forEach(function (r, k) {
        var a = rounds[k].target, b = rounds[k].reference;
        list.appendChild(h('li', { class: 'toscale-row' },
          h('span', { class: 'toscale-row-n', text: String(k + 1) }),
          h('div', { class: 'toscale-row-main' },
            h('b', { text: a.name }),
            h('span', { text: 'beside ' + b.name + ' (' + fmtSize(b.size, 5) + ')' }),
            h('span', { text: sizePhrase(a, a.size, 5) + ' · you said ' + fmtSize(r.g, 3) + ' (' + missText(r.g, a.size) + ')' })),
          h('span', { class: 'toscale-pill is-' + tier(r.s), text: String(r.s) })));
      });
      root.textContent = '';
      root.appendChild(h('section', { class: 'toscale-summary' },
        h('h2', { text: 'To Scale #' + d.number }),
        h('p', { class: 'toscale-total' }, h('b', { text: String(score) }), ' / ' + maxScore),
        h('p', { class: 'su-muted su-center', text: score >= WIN_AT ? 'That counts as a win (' + WIN_AT + ' or more).' : WIN_AT + ' or more counts as a win.' }),
        st.done.length ? list : null,
        h('div', { class: 'su-row' },
          h('button', { class: 'su-btn su-btn-primary', type: 'button', text: 'Share', onclick: function () { Sunup.share(shareText(score)); } }),
          h('button', { class: 'su-btn', type: 'button', text: 'Statistics', onclick: openCard })),
        Sunup.countdownNode()));
      if (withCard) openCard();
    }

    /* ----- go ----- */

    if (Sunup.result(SLUG, d.day) || st.done.length >= total) {
      if (st.done.length >= total) recordDay();   // no-op if already recorded
      showSummary(false);
      return;
    }
    root.appendChild(h('div', { class: 'toscale-top' }, pips, roundLabel, scoreLabel));
    root.appendChild(stage);
    root.appendChild(h('div', { class: 'toscale-caps' }, refCap, tgtCap));
    root.appendChild(controls);
    root.appendChild(reveal);
    root.appendChild(h('div', { class: 'toscale-actions' }, action));
    begin(st.done.length);
  }

  Sunup.loadDaily(SLUG).then(run).catch(function (e) { Sunup.fail(root, e); });
})();
