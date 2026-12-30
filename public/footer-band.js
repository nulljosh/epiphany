// Footer scene: a globe in dots that you can spin, with the icon's gold line and star over it. After the Joshua Tree
// landing: one canvas pixel is one dot, drawn 3 CSS px wide, so it stays cheap. A tap sends a ripple out.
(function () {
  var box = document.querySelector('.foot-globe'), canvas = box && box.querySelector('canvas');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  // ponytail: continents as ellipses [lon, lat, half width, half height] in degrees; a real land mask if it ever matters
  var LAND = [[-100, 50, 32, 18], [-92, 33, 17, 12], [-150, 64, 16, 8], [-88, 16, 9, 5], [-42, 73, 17, 10], [-60, -8, 20, 15],
    [-63, -28, 11, 17], [-70, -46, 5, 10], [17, 52, 24, 11], [18, 12, 29, 19], [25, -15, 14, 19], [46, 25, 11, 11], [85, 56, 60, 18],
    [105, 34, 24, 15], [78, 21, 10, 13], [103, 14, 8, 10], [115, -1, 15, 5], [134, -25, 19, 12], [138, 37, 4, 8], [-3, 55, 4, 5], [0, -86, 180, 12]];
  var mask = new Uint8Array(360 * 180); // one byte a degree, filled once
  for (var j = 0; j < 180; j++) for (var i = 0; i < 360; i++) {
    for (var k = 0; k < LAND.length; k++) {
      var e = LAND[k], dx = ((i - 180 - e[0] + 540) % 360 - 180) / e[2], dy = (90 - j - e[1]) / e[3];
      if (dx * dx + dy * dy < 1) { mask[j * 360 + i] = 1; break; }
    }
  }
  var BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  var LINE = [[-1.45, 0.62], [-0.72, 0.12], [-0.3, 0.34], [0.86, -0.66]]; // in globe radii, as on the icon
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var w = 0, h = 0, image, turn = 100, speed = 0.25, grab = null, ripples = [], raf = 0, last = 0, seen = false, blue, gold;

  function size() {
    var nw = Math.round(box.clientWidth / 3), nh = Math.round(box.clientHeight / 3);
    if (nw === w && nh === h) return;
    w = canvas.width = nw; h = canvas.height = nh;
    canvas.style.width = w * 3 + 'px'; canvas.style.height = h * 3 + 'px';
    image = ctx.createImageData(w, h);
  }
  function colours() {
    blue = (getComputedStyle(box).color.match(/\d+/g) || [20, 98, 224]).map(Number);
    gold = box.closest('.light') ? [214, 142, 0] : [255, 196, 46];
  }
  function dot(x, y, c) {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    var p = (y * w + x) * 4;
    image.data[p] = c[0]; image.data[p + 1] = c[1]; image.data[p + 2] = c[2]; image.data[p + 3] = 255;
  }
  function draw() {
    if (!w || !h) return;
    image.data.fill(0);
    var R = Math.min(h * 0.42, w * 0.36), cx = w / 2, cy = h / 2, tilt = 0.38, ct = Math.cos(tilt), st = Math.sin(tilt);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var nx = (x - cx) / R, ny = (cy - y) / R, d = nx * nx + ny * ny;
      var level = BAYER[(y & 3) * 4 + (x & 3)] / 16;
      if (d <= 1) {
        var nz = Math.sqrt(1 - d), lat = Math.asin(ny * ct + nz * st), lon = Math.atan2(nx, nz * ct - ny * st);
        var col = (Math.floor(lon * 57.2958 + turn) % 360 + 360) % 360, row = Math.min(179, Math.floor(90 - lat * 57.2958));
        var light = Math.max(0, -nx * 0.35 + ny * 0.45 + nz * 0.82); // from the top left
        var ink = mask[row * 360 + col] ? 0.55 + 0.45 * (1 - light) : 0.06 + 0.3 * (1 - light);
        if (ink > level || d > 0.97) dot(x, y, blue);
      } else if (!(x % 3) && !(y % 3)) {
        var r = Math.sqrt(d); // two faint rings around the world, then the ripples from taps
        var hit = Math.abs(r - 1.3) < 0.02 || Math.abs(r - 1.68) < 0.02;
        for (var n = 0; n < ripples.length; n++) if (Math.abs(r - ripples[n]) < 0.06) hit = true;
        if (hit) dot(x, y, blue);
      }
    }
    var thick = Math.max(2, Math.round(R / 26));
    for (var s = 1; s < LINE.length; s++) {
      var a = LINE[s - 1], b = LINE[s], steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * R);
      for (var q = 0; q <= steps; q++) {
        var px = Math.round(cx + (a[0] + (b[0] - a[0]) * q / steps) * R), py = Math.round(cy + (a[1] + (b[1] - a[1]) * q / steps) * R);
        for (var u = 0; u < thick; u++) for (var v = 0; v < thick; v++) dot(px + u, py + v, gold);
      }
    }
    var end = LINE[LINE.length - 1], sx = Math.round(cx + end[0] * R), sy = Math.round(cy + end[1] * R), arm = Math.round(R * 0.26);
    for (var oy = -arm; oy <= arm; oy++) for (var ox = -arm; ox <= arm; ox++) {
      if (Math.sqrt(Math.abs(ox)) + Math.sqrt(Math.abs(oy)) <= Math.sqrt(arm)) dot(sx + ox, sy + oy, gold);
    }
    ctx.putImageData(image, 0, 0);
  }
  // 30 frames a second, and only while the footer is on screen
  function step(t) {
    raf = seen && !still ? requestAnimationFrame(step) : 0;
    if (t - last < 32) return;
    last = t;
    if (!grab) { turn += speed; speed += (0.25 - speed) * 0.03; }
    ripples = ripples.map(function (r) { return r + 0.07; }).filter(function (r) { return r < 4; });
    draw();
  }
  function wake() { if (!raf && !still && seen) raf = requestAnimationFrame(step); }

  canvas.addEventListener('pointerdown', function (e) { grab = { x: e.clientX, moved: 0 }; speed = 0; try { canvas.setPointerCapture(e.pointerId); } catch (_) {} });
  canvas.addEventListener('pointermove', function (e) {
    if (!grab) return;
    var d = e.clientX - grab.x; grab.x = e.clientX; grab.moved += Math.abs(d); speed = -d * 0.35; turn += speed;
    if (still) draw();
  });
  function drop() { if (grab && grab.moved < 4) { speed = 0.25; ripples.push(1); } grab = null; }
  canvas.addEventListener('pointerup', drop);
  canvas.addEventListener('pointercancel', function () { grab = null; });

  colours(); size(); box.classList.add('live'); draw();
  new IntersectionObserver(function (es) { seen = es[0].isIntersecting; wake(); }).observe(box);
  new ResizeObserver(function () { size(); draw(); }).observe(box);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { setTimeout(function () { colours(); draw(); }, 50); });
})();
