'use strict';
/* Login-Seite der Admin-PWA. */

(function () {
  var form = document.getElementById('loginForm');
  var errorBox = document.getElementById('loginError');
  var btn = document.getElementById('loginBtn');
  var modeHint = document.getElementById('modeHint');

  var standalone = window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  var isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  if (standalone) {
    modeHint.textContent = 'Status: als App gestartet. Push kann hier funktionieren.';
  } else if (isIos) {
    modeHint.textContent = 'Status: im Safari-Tab. Fuer Push bitte erst ueber "Zum Home-Bildschirm" installieren und von dort starten.';
  } else {
    modeHint.textContent = 'Status: im Browser-Tab. Push funktioniert hier meist auch, im installierten Modus aber zuverlaessiger.';
  }

  function setError(msg) {
    errorBox.textContent = msg || '';
    errorBox.hidden = !msg;
  }

  // Bereits eingeloggt? Direkt weiter.
  fetch('/admin/api/me', { credentials: 'same-origin', cache: 'no-store' })
    .then(function (r) { if (r.ok) location.replace('/admin/dashboard.html'); })
    .catch(function () { /* nicht eingeloggt, alles gut */ });

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    setError('');
    btn.disabled = true;
    btn.textContent = 'Anmelden...';

    fetch('/admin/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({
        username: document.getElementById('username').value,
        password: document.getElementById('password').value
      })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); })
      .then(function (res) {
        if (res.status !== 200 || !res.data.ok) throw new Error(res.data.message || 'Anmeldung fehlgeschlagen.');
        location.replace('/admin/dashboard.html');
      })
      .catch(function (err) {
        setError(err.message);
        btn.disabled = false;
        btn.textContent = 'Anmelden';
        document.getElementById('password').value = '';
      });
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' }).catch(function () { /* egal */ });
  }
})();
