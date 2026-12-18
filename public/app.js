(() => {
  // Cache elements up front: once the panel moves into the floating window, document.getElementById can't find them.
  const E = {}; document.querySelectorAll('[id]').forEach(e => { E[e.id] = e; });
  const $ = id => E[id];
  const AUTO_MAX = 60;            // safety cap on auto-scans per page load
  const AUTO_EVERY = 2000;        // ms between screen checks
  const MIN_GAP = 8000;           // ms between automatic API calls

  let stream = null, track = null, pipWin = null, busy = false;
  let auto = false, autoTimer = null, autoCount = 0, lastSig = null, lastAnswered = null, stable = 0, lastAsk = 0;
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true;

  try {
    $('code').value = localStorage.getItem('sa_code') || '';
    $('mode').value = localStorage.getItem('sa_mode') || 'abcd';
    $('links').value = localStorage.getItem('sa_links') || '';
  } catch {}
  $('code').addEventListener('input', () => { try { localStorage.setItem('sa_code', $('code').value); } catch {} });
  $('links').addEventListener('input', () => { try { localStorage.setItem('sa_links', $('links').value); } catch {} });
  fetch('/api/config').then(r => r.json()).then(c => { $('codeCard').hidden = !c.needsCode; if (c.models) setStatus('Models: ' + c.models.join(' + ')); }).catch(() => {});
  $('mode').addEventListener('change', () => {
    try { localStorage.setItem('sa_mode', $('mode').value); } catch {}
    $('customWrap').style.display = $('mode').value === 'custom' ? 'block' : 'none';
  });
  $('customWrap').style.display = $('mode').value === 'custom' ? 'block' : 'none';

  function refresh() {
    const ready = !!track && track.readyState === 'live';
    $('askBtn').disabled = !ready || busy;
    $('pipBtn').disabled = !track;
    $('vidBtn').disabled = !track;
    $('dotShare').classList.toggle('on', ready);
    $('dotPip').classList.toggle('on', !!pipWin);
    $('autoBtn').setAttribute('aria-pressed', String(auto));
  }
  const setStatus = s => { $('status').textContent = s || ''; };

  // 1. Share screen
  $('shareBtn').addEventListener('click', async () => {
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
      track = stream.getVideoTracks()[0];
      video.srcObject = stream;
      await video.play();
      track.addEventListener('ended', () => { track = null; stream = null; setAuto(false); setStatus('Screen sharing stopped.'); refresh(); });
      setStatus('Screen shared.');
    } catch (e) { setStatus('Could not share screen: ' + e.message); }
    refresh();
  });

  // 2. Pop out into a small floating window
  const SIZES = { compact: [240, 170], full: [340, 520] };
  function applySize() {
    const compact = $('panel').classList.contains('compact');
    if (pipWin) { try { pipWin.resizeTo(...SIZES[compact ? 'compact' : 'full']); } catch {} }
  }
  $('sizeBtn').addEventListener('click', () => { $('panel').classList.toggle('compact'); applySize(); });

  $('pipBtn').addEventListener('click', async () => {
    const panel = $('panel');
    if ('documentPictureInPicture' in window) {
      try {
        panel.classList.add('compact');
        pipWin = await documentPictureInPicture.requestWindow({ width: SIZES.compact[0], height: SIZES.compact[1] });
        for (const el of document.querySelectorAll('link[rel=stylesheet], style')) {
          const c = el.cloneNode(true);
          if (el.tagName === 'LINK') c.href = el.href; // absolute URL for the PiP document
          pipWin.document.head.appendChild(c);
        }
        pipWin.document.title = 'Answer';
        pipWin.document.body.className = 'pip';
        pipWin.document.body.appendChild(panel);
        pipWin.addEventListener('keydown', onKey);
        pipWin.addEventListener('pagehide', () => { $('dock').appendChild(panel); pipWin = null; refresh(); });
      } catch (e) { setStatus('Pop-out failed: ' + e.message); }
    } else {
      panel.classList.remove('compact');
      setStatus('Floating window needs Chrome/Edge 116+. The panel stays on this page instead.');
    }
    refresh();
  });

  // Current frame as something drawable
  async function source() {
    let bmp;
    if ('ImageCapture' in window) { try { bmp = await new ImageCapture(track).grabFrame(); } catch {} }
    const w = bmp ? bmp.width : video.videoWidth, h = bmp ? bmp.height : video.videoHeight;
    if (!w) throw new Error('No video frame yet');
    return { src: bmp || video, w, h, done: () => bmp && bmp.close && bmp.close() };
  }

  // Full-size JPEG for the models
  async function grab() {
    const f = await source();
    const scale = Math.min(1, 1600 / Math.max(f.w, f.h));
    const c = document.createElement('canvas');
    c.width = Math.round(f.w * scale); c.height = Math.round(f.h * scale);
    c.getContext('2d').drawImage(f.src, 0, 0, c.width, c.height);
    f.done();
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  }

  // Tiny grayscale signature, used to notice when the screen changes
  const sc = document.createElement('canvas'); sc.width = 64; sc.height = 36;
  const sctx = sc.getContext('2d', { willReadFrequently: true });
  async function signature() {
    const f = await source();
    sctx.drawImage(f.src, 0, 0, 64, 36); f.done();
    const d = sctx.getImageData(0, 0, 64, 36).data, out = new Uint8Array(64 * 36);
    for (let i = 0; i < out.length; i++) out[i] = d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11;
    return out;
  }
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length / 255; };

  // Auto-scan: wait for the screen to change, then settle, then ask once
  function setAuto(on) {
    auto = on && !!track;
    clearInterval(autoTimer);
    lastSig = lastAnswered = null; stable = 0;
    if (auto) { autoTimer = setInterval(tick, AUTO_EVERY); setStatus('Auto: watching for new questions'); }
    refresh();
  }
  let ticking = false;
  async function tick() {
    if (!auto || !track || busy || ticking) return;
    ticking = true;
    try {
      const s = await signature();
      if (lastSig) stable = diff(s, lastSig) > 0.01 ? 0 : stable + 1;
      lastSig = s;
      if (!lastAnswered) lastAnswered = s;           // first look = baseline, don't ask yet
      else if (stable >= 1 && diff(s, lastAnswered) > 0.04 && Date.now() - lastAsk > MIN_GAP) {
        if (autoCount >= AUTO_MAX) { setAuto(false); setStatus('Auto-scan limit reached. Press Scan.'); }
        else { autoCount++; await ask(); }
      }
    } catch {} finally { ticking = false; }
  }
  $('autoBtn').addEventListener('click', () => setAuto(!auto));

  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const BADGES = {
    agree: n => 'All ' + n + ' models agree',
    resolved: () => 'Disagreed, then agreed',
    majority: () => 'Majority (still split)',
    split: () => 'Models disagree'
  };

  function render(j, mode) {
    const r1 = j.rounds[0], r2 = j.rounds[1], last = j.rounds.at(-1), v = j.verdict || {};
    const badge = $('badge'); badge.className = ''; badge.textContent = '';
    if (mode === 'abcd') {
      $('big').textContent = v.letter || '?';
      $('text').textContent = '';
      if (BADGES[v.status]) { badge.className = v.status; badge.textContent = BADGES[v.status](last.filter(r => r.ok).length); }
    } else {
      $('big').textContent = '';
      $('text').textContent = v.status === 'compare' ? last.filter(r => r.ok).map(r => r.name + ': ' + r.text).join('\n') : (last.find(r => r.ok)?.text || 'No answer.');
    }
    $('models').innerHTML = last.map((r, i) => {
      if (!r.ok) return '<div class="m"><b>' + esc(r.name) + '</b> <span class="err">' + esc(r.error) + '</span></div>';
      if (mode !== 'abcd') return '<div class="m"><b>' + esc(r.name) + '</b><br>' + esc(r.text) + '</div>';
      const first = r2 && r1[i].ok && r1[i].letter !== r.letter ? ' <span class="chg">(was ' + esc(r1[i].letter) + ')</span>' : '';
      return '<div class="m"><span class="l">' + esc(r.letter) + '</span><b>' + esc(r.name) + '</b>' + first + ' ' + esc(r.reason || '') + '</div>';
    }).join('');
    const bad = (j.links || []).filter(l => !l.ok).length;
    return bad ? bad + ' link' + (bad > 1 ? 's' : '') + ' could not be read' : '';
  }

  async function ask() {
    if (busy || $('askBtn').disabled) return;
    busy = true; lastAsk = Date.now(); refresh();
    $('big').textContent = ''; $('badge').className = ''; $('badge').textContent = ''; $('models').innerHTML = '';
    $('text').textContent = 'Reading…';
    try {
      const data = await grab();
      try { lastAnswered = await signature(); stable = 0; } catch {}
      const mode = $('mode').value;
      const links = $('links').value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 3);
      setStatus('Asking the models…');
      const res = await fetch('/api/answer', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ image: data, mode, custom: $('custom').value.trim(), links, code: $('code').value })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || res.statusText);
      const note = render(j, mode);
      setStatus((note ? note + ' · ' : '') + 'Done ' + new Date().toLocaleTimeString());
    } catch (e) {
      $('big').textContent = '!';
      $('text').textContent = e.message;
      setStatus('Error');
    }
    busy = false; lastAsk = Date.now(); refresh();
  }


  // Video-style floating window: the answer is drawn on a canvas and shown in a normal video Picture-in-Picture.
  // Video PiP has no real buttons, so its play/pause and next/previous controls are wired to Scan / Auto.
  let vcanvas = null, vvideo = null, vtimer = null;
  function wrapText(g, text, maxW, maxLines) {
    const words = String(text).split(/\s+/), lines = []; let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (g.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
    if (cur) lines.push(cur);
    return lines.slice(0, maxLines);
  }
  function drawPip() {
    const g = vcanvas.getContext('2d'), W = vcanvas.width, H = vcanvas.height;
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#20254a'); bg.addColorStop(1, '#0a0c14');
    g.fillStyle = bg; g.fillRect(0, 0, W, H); g.textAlign = 'center';
    const big = $('big').textContent, badge = $('badge').textContent, text = $('text').textContent || $('status').textContent;
    if (big) {
      g.fillStyle = '#fff'; g.font = '800 92px -apple-system, system-ui, sans-serif'; g.fillText(big, W / 2, 112);
      g.font = '600 13px -apple-system, system-ui, sans-serif'; g.fillStyle = '#9fb0ff'; g.fillText(badge, W / 2, 148);
    } else {
      g.fillStyle = 'rgba(255,255,255,.8)'; g.font = '15px -apple-system, system-ui, sans-serif';
      wrapText(g, text, W - 40, 5).forEach((l, i) => g.fillText(l, W / 2, 70 + i * 22));
    }
    g.fillStyle = auto ? '#5eead4' : 'rgba(255,255,255,.35)'; g.font = '11px -apple-system, system-ui, sans-serif';
    g.fillText(busy ? 'working…' : (auto ? 'auto on · play = scan' : 'play = scan'), W / 2, H - 10);
  }
  $('vidBtn').addEventListener('click', async () => {
    try {
      if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return; }
      vcanvas = vcanvas || Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
      drawPip();
      if (!vvideo) { vvideo = document.createElement('video'); vvideo.muted = true; vvideo.srcObject = vcanvas.captureStream(5); }
      await vvideo.play();
      clearInterval(vtimer); vtimer = setInterval(drawPip, 250);
      const ms = navigator.mediaSession;
      if (ms) {
        try { ms.metadata = new MediaMetadata({ title: 'Screen Answer', artist: 'Play = scan' }); } catch {}
        const scan = () => { ask(); vvideo.play().catch(() => {}); };
        for (const a of ['play', 'pause', 'nexttrack']) { try { ms.setActionHandler(a, scan); } catch {} }
        try { ms.setActionHandler('previoustrack', () => setAuto(!auto)); } catch {}
      }
      vvideo.addEventListener('leavepictureinpicture', () => clearInterval(vtimer), { once: true });
      await vvideo.requestPictureInPicture();
    } catch (e) { setStatus('Video pop-out failed: ' + e.message); }
  });

  $('askBtn').addEventListener('click', ask);
  const onKey = e => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); ask(); }
    else if (e.key === '6') { $('panel').hidden = !$('panel').hidden; }   // 6 = hide / show the panel
  };
  addEventListener('keydown', onKey);
  refresh();
})();
