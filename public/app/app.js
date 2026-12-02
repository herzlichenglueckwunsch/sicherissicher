'use strict';
/* Oeffentliche Meldeseite.
   Kein Tracking, kein Storage, keine Cookies. Der einzige Zustand, der die
   Seite ueberlebt, ist - nichts. Absichtlich. */

(function () {
  var $ = function (id) { return document.getElementById(id); };
  var cfg = null;

  var el = {
    app: $('app'), title: $('title'), intro: $('intro'), footerNote: $('footerNote'),
    emergencyBox: $('emergencyBox'), emergencyBtn: $('emergencyBtn'),
    emergencyLabel: $('emergencyLabel'), emergencyHint: $('emergencyHint'),
    emergencyConfirm: $('emergencyConfirm'), emMessage: $('emMessage'),
    emLocation: $('emLocation'), emCancel: $('emCancel'), emSend: $('emSend'),
    form: $('form'), formToken: $('formToken'), message: $('message'),
    fieldLocation: $('fieldLocation'), locationId: $('locationId'),
    fieldLocationText: $('fieldLocationText'), locationText: $('locationText'),
    fieldWhen: $('fieldWhen'), whenText: $('whenText'),
    fieldPerson: $('fieldPerson'), personDescription: $('personDescription'),
    fieldPhoto: $('fieldPhoto'), photos: $('photos'), photoList: $('photoList'),
    fieldContact: $('fieldContact'), contact: $('contact'),
    error: $('error'), submit: $('submit'),
    done: $('done'), doneRef: $('doneRef'), thanks: $('thanks'),
    doneContactNote: $('doneContactNote'), again: $('again'),
    install: $('install')
  };

  function show(node, on) { if (node) node.hidden = !on; }

  function setError(msg) {
    if (!msg) { show(el.error, false); el.error.textContent = ''; return; }
    el.error.textContent = msg;
    show(el.error, true);
    el.error.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function fillSelect(select, locations, placeholder) {
    select.textContent = '';
    var opt = document.createElement('option');
    opt.value = '';
    opt.textContent = placeholder;
    select.appendChild(opt);
    locations.forEach(function (l) {
      var o = document.createElement('option');
      o.value = String(l.id);
      o.textContent = l.label;
      select.appendChild(o);
    });
  }

  function applyConfig(c) {
    cfg = c;
    document.title = c.texts.title || 'Melden';
    el.title.textContent = c.texts.title || 'Melden';
    el.intro.textContent = c.texts.intro || '';
    el.footerNote.textContent = c.texts.footerNote || '';
    el.thanks.textContent = c.texts.thanks || 'Danke.';
    el.formToken.value = c.formToken || '';

    show(el.emergencyBox, !!c.features.emergencyButton);
    el.emergencyLabel.textContent = c.texts.emergencyLabel || 'Ich brauche JETZT Hilfe';
    el.emergencyHint.textContent = c.texts.emergencyHint || '';

    show(el.fieldLocation, !!c.features.locationSelect && c.locations.length > 0);
    show(el.fieldLocationText, !!c.features.locationFreetext);
    show(el.fieldWhen, !!c.features.whenField);
    show(el.fieldPerson, !!c.features.personDescription);
    show(el.fieldPhoto, !!c.features.photoUpload);
    show(el.fieldContact, !!c.features.contactField);

    if (c.locations.length) {
      fillSelect(el.locationId, c.locations, '- keine Angabe -');
      fillSelect(el.emLocation, c.locations, '- keine Angabe -');
    }
    if (c.features.photoUpload && c.maxPhotos > 0) {
      el.photos.setAttribute('data-max', String(c.maxPhotos));
    }
    show(el.app, true);
  }

  function loadConfig() {
    return fetch('/api/public-config', { cache: 'no-store', credentials: 'omit' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(applyConfig)
      .catch(function () {
        show(el.app, true);
        setError('Die Seite konnte nicht vollstaendig geladen werden. Du kannst es trotzdem versuchen - oder sprich jemanden vom Team an.');
      });
  }

  // ------------------------------------------------------------- Fotoliste
  function renderPhotoList() {
    el.photoList.textContent = '';
    var max = parseInt(el.photos.getAttribute('data-max') || '3', 10);
    var files = Array.prototype.slice.call(el.photos.files || []);
    if (files.length > max) {
      setError('Es werden hoechstens ' + max + ' Bilder uebernommen.');
    }
    files.slice(0, max).forEach(function (f) {
      var li = document.createElement('li');
      var name = document.createElement('span');
      name.textContent = f.name.length > 30 ? f.name.slice(0, 27) + '...' : f.name;
      var size = document.createElement('span');
      size.textContent = Math.round(f.size / 1024) + ' KB';
      li.appendChild(name);
      li.appendChild(size);
      el.photoList.appendChild(li);
    });
  }

  // ------------------------------------------------------------ Absenden
  function submitReport(ev) {
    ev.preventDefault();
    setError('');

    var msg = el.message.value.trim();
    if (msg.length < 5) {
      setError('Bitte schreib kurz, worum es geht.');
      el.message.focus();
      return;
    }

    var fd = new FormData();
    fd.append('formToken', el.formToken.value);
    fd.append('website', $('website').value);
    fd.append('email_confirm', $('email_confirm').value);
    fd.append('message', msg);
    if (!el.fieldLocation.hidden) fd.append('locationId', el.locationId.value);
    if (!el.fieldLocationText.hidden) fd.append('locationText', el.locationText.value);
    if (!el.fieldWhen.hidden) fd.append('whenText', el.whenText.value);
    if (!el.fieldPerson.hidden) fd.append('personDescription', el.personDescription.value);
    if (!el.fieldContact.hidden) fd.append('contact', el.contact.value.trim());

    var hadContact = !el.fieldContact.hidden && el.contact.value.trim() !== '';

    if (!el.fieldPhoto.hidden && el.photos.files) {
      var max = parseInt(el.photos.getAttribute('data-max') || '3', 10);
      Array.prototype.slice.call(el.photos.files, 0, max).forEach(function (f) {
        fd.append('photos', f, f.name);
      });
    }

    el.submit.disabled = true;
    el.submit.textContent = 'Wird gesendet...';

    fetch('/api/report', { method: 'POST', body: fd, credentials: 'omit', cache: 'no-store' })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); })
      .then(function (res) {
        if (res.status !== 200 || !res.data.ok) {
          throw new Error(res.data.message || 'Senden fehlgeschlagen.');
        }
        el.doneRef.textContent = res.data.ref;
        show(el.doneContactNote, hadContact);
        show(el.form, false);
        show(el.emergencyBox, false);
        show(el.done, true);
        if (res.data.warnings && res.data.warnings.length) {
          setError(res.data.warnings.join(' '));
          el.done.appendChild(el.error);
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      })
      .catch(function (err) {
        setError(err.message || 'Senden fehlgeschlagen. Bitte noch einmal versuchen.');
      })
      .finally(function () {
        el.submit.disabled = false;
        el.submit.textContent = 'Meldung absenden';
      });
  }

  function resetForm() {
    el.form.reset();
    el.photoList.textContent = '';
    setError('');
    show(el.done, false);
    show(el.form, true);
    show(el.emergencyBox, !!(cfg && cfg.features.emergencyButton));
    loadConfig();
    window.scrollTo({ top: 0 });
  }

  // ------------------------------------------------------------- Notfall
  function openEmergency() {
    show(el.emergencyConfirm, true);
    show(el.form, false);
    el.emergencyConfirm.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function closeEmergency() {
    show(el.emergencyConfirm, false);
    show(el.form, true);
    el.emSend.disabled = false;
    el.emSend.textContent = 'Jetzt Alarm ausloesen';
  }

  function sendEmergency() {
    el.emSend.disabled = true;
    el.emSend.textContent = 'Alarm laeuft...';
    fetch('/api/emergency', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      body: JSON.stringify({
        message: el.emMessage.value,
        locationId: el.emLocation.value || null
      })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); })
      .then(function (res) {
        if (res.status !== 200 || !res.data.ok) throw new Error(res.data.message || 'Alarm fehlgeschlagen.');
        show(el.emergencyConfirm, false);
        show(el.emergencyBox, false);
        el.doneRef.textContent = res.data.ref;
        el.thanks.textContent = res.data.reached > 0
          ? 'Alarm ist raus. Das Team ist informiert.'
          : 'Alarm wurde gespeichert. Bitte sprich zusaetzlich jemanden vom Team an.';
        show(el.doneContactNote, false);
        show(el.done, true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      })
      .catch(function (err) {
        el.emSend.disabled = false;
        el.emSend.textContent = 'Jetzt Alarm ausloesen';
        setError(err.message + ' Bitte such direkt jemanden vom Awareness-Team.');
        el.emergencyConfirm.appendChild(el.error);
      });
  }

  // ----------------------------------------------------------------- Init
  el.form.addEventListener('submit', submitReport);
  el.again.addEventListener('click', resetForm);
  el.photos.addEventListener('change', renderPhotoList);
  el.emergencyBtn.addEventListener('click', openEmergency);
  el.emCancel.addEventListener('click', closeEmergency);
  el.emSend.addEventListener('click', sendEmergency);

  loadConfig();

  // Hinweis auf Installation nur zeigen, wenn die Seite im Browser laeuft.
  var standalone = window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  show(el.install, !standalone);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () { /* egal */ });
    });
  }
})();
