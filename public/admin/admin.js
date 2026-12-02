'use strict';
/* Admin-Dashboard.
   Reines Vanilla-JS, kein Build-Schritt, kein CDN. Alles DOM-basiert
   aufgebaut (kein innerHTML mit Fremddaten), damit die strikte CSP haelt und
   Meldungstexte niemals als HTML interpretiert werden. */

(function () {
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    me: null,
    csrf: '',
    channels: {},
    vapidKey: null,
    reports: [],
    counts: {},
    locations: [],
    entities: [],
    persons: [],
    admins: [],
    settings: {},
    openReportId: null,
    pollTimer: null
  };

  var STATUS_LABEL = {
    new: 'Neu', in_progress: 'In Bearbeitung', done: 'Erledigt', escalated: 'Eskaliert'
  };

  // ------------------------------------------------------------ Hilfsmittel
  function h(tag, opts, children) {
    var node = document.createElement(tag);
    opts = opts || {};
    if (opts.class) node.className = opts.class;
    if (opts.text !== undefined) node.textContent = opts.text;
    if (opts.title) node.title = opts.title;
    if (opts.type) node.type = opts.type;
    if (opts.href) node.href = opts.href;
    if (opts.src) node.src = opts.src;
    if (opts.value !== undefined) node.value = opts.value;
    if (opts.hidden) node.hidden = true;
    if (opts.data) {
      Object.keys(opts.data).forEach(function (k) { node.setAttribute('data-' + k, opts.data[k]); });
    }
    if (opts.on) {
      Object.keys(opts.on).forEach(function (evt) { node.addEventListener(evt, opts.on[evt]); });
    }
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function toast(msg, bad) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.hidden = true; }, bad ? 5000 : 2600);
  }

  function fmtTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    var today = new Date();
    var sameDay = d.toDateString() === today.toDateString();
    var time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    if (sameDay) return 'heute ' + time;
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' ' + time;
  }

  function toLocalInput(d) {
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  // --------------------------------------------------------------- API-Layer
  function api(path, opts) {
    opts = opts || {};
    var init = {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {}
    };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    if (init.method !== 'GET') init.headers['X-CSRF-Token'] = state.csrf;

    return fetch('/admin/api' + path, init).then(function (r) {
      if (r.status === 401) { location.replace('/admin/'); throw new Error('nicht angemeldet'); }
      var ct = r.headers.get('content-type') || '';
      if (ct.indexOf('application/json') === -1) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r;
      }
      return r.json().then(function (d) {
        if (!r.ok || d.error) throw new Error(d.message || d.error || ('HTTP ' + r.status));
        return d;
      });
    });
  }

  function setLive(cls) { $('liveDot').className = 'dot ' + cls; }

  // ============================================================== MELDUNGEN
  function reportFilters() {
    var p = [];
    if ($('fStatus').value) p.push('status=' + encodeURIComponent($('fStatus').value));
    if ($('fLocation').value) p.push('locationId=' + encodeURIComponent($('fLocation').value));
    if ($('fEntity').value) p.push('entityId=' + encodeURIComponent($('fEntity').value));
    if ($('fUnread').checked) p.push('unread=1');
    return p.length ? '?' + p.join('&') : '';
  }

  function renderCounts() {
    var c = state.counts || {};
    var open = (c.new_count || 0) + (c.in_progress_count || 0) + (c.escalated_count || 0);
    $('counts').textContent = open + ' offen / ' + (c.total || 0) + ' gesamt';
    var badgeNum = (c.new_count || 0) + (c.unread_reply_count || 0);
    var badge = $('tabBadge');
    badge.textContent = String(badgeNum);
    badge.hidden = badgeNum === 0;
    if ('setAppBadge' in navigator) {
      if (badgeNum > 0) navigator.setAppBadge(badgeNum).catch(function () {});
      else navigator.clearAppBadge().catch(function () {});
    }
  }

  function reportItem(r) {
    var cls = 'item s-' + r.status + (r.kind === 'emergency' ? ' emergency' : '') +
      (!r.readAt || r.hasUnreadReply ? ' unread' : '');

    var top = h('div', { class: 'item-top' }, [
      h('span', { class: 'ref', text: r.ref }),
      h('span', { class: 'pill ' + (r.kind === 'emergency' ? 'emergency' : r.status),
        text: r.kind === 'emergency' ? 'NOTFALL' : STATUS_LABEL[r.status] }),
      h('span', { text: fmtTime(r.createdAt) })
    ]);
    if (r.hasUnreadReply) top.appendChild(h('span', { class: 'pill new', text: 'Antwort' }));

    var meta = h('div', { class: 'item-meta' }, [
      r.location ? h('span', { text: '\u{1F4CD} ' + r.location }) : null,
      r.photoCount ? h('span', { text: '\u{1F4F7} ' + r.photoCount }) : null,
      r.noteCount ? h('span', { text: '\u{1F4DD} ' + r.noteCount }) : null,
      r.messageCount ? h('span', { text: '✉ ' + r.messageCount }) : null,
      r.contactPresent ? h('span', { text: 'Kontakt hinterlegt' }) : null
    ]);
    (r.entities || []).forEach(function (e) {
      meta.appendChild(h('span', { class: 'pill tag', text: (e.type === 'person' ? '\u{1F464} ' : '\u{1F3E0} ') + e.label }));
    });

    return h('div', {
      class: cls,
      data: { id: r.id },
      on: { click: function () { openDetail(r.id); } }
    }, [top, h('div', { class: 'item-snippet', text: r.snippet || '(kein Text)' }), meta]);
  }

  function renderReports() {
    var box = $('reportList');
    clear(box);
    state.reports.forEach(function (r) { box.appendChild(reportItem(r)); });
    $('reportEmpty').hidden = state.reports.length > 0;
  }

  function loadReports() {
    return api('/reports' + reportFilters())
      .then(function (d) {
        state.reports = d.reports;
        state.counts = d.counts;
        renderReports();
        renderCounts();
        setLive('live');
        $('offlineBar').hidden = true;
      })
      .catch(function () {
        setLive('down');
        $('offlineBar').hidden = !!navigator.onLine;
      });
  }

  // --------------------------------------------------------- Detail-Ansicht
  function statusRow(report) {
    var row = h('div', { class: 'statusrow' });
    ['new', 'in_progress', 'escalated', 'done'].forEach(function (s) {
      row.appendChild(h('button', {
        type: 'button',
        class: report.status === s ? 'active' : '',
        text: STATUS_LABEL[s],
        data: { status: s },
        on: {
          click: function () {
            api('/reports/' + report.id + '/status', { method: 'POST', body: { status: s } })
              .then(function () { toast('Status: ' + STATUS_LABEL[s]); return loadReports(); })
              .then(function () { return openDetail(report.id, true); })
              .catch(function (e) { toast(e.message, true); });
          }
        }
      }));
    });
    return row;
  }

  function block(title, children) {
    return h('div', { class: 'block' }, [h('h3', { text: title })].concat(children));
  }

  function tagEditor(report) {
    var current = h('div', { class: 'row' });
    (report.entities || []).forEach(function (e) {
      current.appendChild(h('span', { class: 'rowline' }, [
        h('span', { class: 'grow', text: (e.type === 'person' ? '\u{1F464} ' : '\u{1F3E0} ') + e.label }),
        h('button', {
          type: 'button', class: 'btn-tiny', text: 'lösen',
          on: { click: function () {
            api('/reports/' + report.id + '/entities/' + e.id, { method: 'DELETE' })
              .then(function () { return openDetail(report.id, true); })
              .then(loadReports)
              .catch(function (err) { toast(err.message, true); });
          } }
        })
      ]));
    });

    var select = h('select', { class: 'mini' }, [h('option', { value: '', text: '- vorhandene Verknüpfung -' })]);
    state.entities.forEach(function (e) {
      select.appendChild(h('option', { value: String(e.id),
        text: (e.type === 'person' ? '\u{1F464} ' : '\u{1F3E0} ') + e.label + ' (' + e.report_count + ')' }));
    });
    select.addEventListener('change', function () {
      if (!select.value) return;
      api('/reports/' + report.id + '/entities', { method: 'POST', body: { entityId: parseInt(select.value, 10) } })
        .then(function () { toast('Verknüpft'); return openDetail(report.id, true); })
        .then(loadReports)
        .catch(function (e) { toast(e.message, true); });
    });

    var newLabel = h('input', { type: 'text' });
    newLabel.placeholder = 'Neue Verknüpfung, z.B. "Typ mit Cap"';
    newLabel.maxLength = 120;
    var typeSel = h('select', { class: 'mini' }, [
      h('option', { value: 'person', text: 'Person' }),
      h('option', { value: 'location', text: 'Ort' })
    ]);
    var addBtn = h('button', {
      type: 'button', class: 'btn-ghost', text: 'Anlegen + verknüpfen',
      on: { click: function () {
        var label = newLabel.value.trim();
        if (!label) return;
        api('/entities', { method: 'POST', body: { type: typeSel.value, label: label } })
          .then(function (d) {
            return api('/reports/' + report.id + '/entities', { method: 'POST', body: { entityId: d.entity.id } });
          })
          .then(function () { newLabel.value = ''; toast('Verknüpft'); return loadEntities(); })
          .then(function () { return openDetail(report.id, true); })
          .then(loadReports)
          .catch(function (e) { toast(e.message, true); });
      } }
    });

    return block('Verknüpfungen (manuell)', [
      current,
      select,
      h('div', { class: 'row' }, [typeSel, newLabel]),
      addBtn,
      h('p', { class: 'hint', text: 'Bewusst ohne Automatik: nur was du selbst zuordnest, wird verknüpft.' })
    ]);
  }

  function renderDetail(report) {
    var body = $('detailBody');
    clear(body);

    $('dRef').textContent = report.ref;
    var kindPill = $('dKind');
    kindPill.textContent = report.kind === 'emergency' ? 'NOTFALL' : STATUS_LABEL[report.status];
    kindPill.className = 'pill ' + (report.kind === 'emergency' ? 'emergency' : report.status);

    body.appendChild(statusRow(report));

    var metaList = h('dl', { class: 'kv' });
    var addKv = function (k, v) {
      if (!v) return;
      metaList.appendChild(h('dt', { text: k }));
      metaList.appendChild(h('dd', { text: v }));
    };
    addKv('Eingegangen', new Date(report.createdAt).toLocaleString('de-DE'));
    addKv('Ort', report.location);
    addKv('Zeitangabe', report.whenText);
    addKv('Kontakt', report.contactPresent
      ? 'hinterlegt - Adresse verschlüsselt, wird nicht angezeigt'
      : 'nicht hinterlegt');
    if (report.contactAlias) addKv('Relay-Adresse', report.contactAlias);
    body.appendChild(metaList);

    body.appendChild(block('Meldung', [h('div', { class: 'body', text: report.message || '(leer)' })]));

    if (report.personDescription) {
      body.appendChild(block('Personenbeschreibung', [h('div', { class: 'body', text: report.personDescription })]));
    }

    if (report.photos && report.photos.length) {
      var thumbs = h('div', { class: 'thumbs' });
      report.photos.forEach(function (p) {
        var img = h('img', { src: '/admin/api/photos/' + p.id, title: p.width + '×' + p.height });
        img.alt = 'Foto zur Meldung ' + report.ref;
        img.loading = 'lazy';
        img.addEventListener('click', function () { img.classList.toggle('zoom'); });
        thumbs.appendChild(img);
      });
      body.appendChild(block('Fotos (EXIF entfernt)', [thumbs]));
    }

    // ---- Thread
    var threadNodes = [];
    (report.messages || []).forEach(function (m) {
      var node = h('div', { class: 'msg ' + m.direction }, [
        h('div', { class: 'who', text: (m.direction === 'out' ? '→ ' : '← ') + m.author + ' · ' + fmtTime(m.createdAt) }),
        h('div', { class: 'txt', text: m.body })
      ]);
      if (m.delivery === 'failed') node.appendChild(h('div', { class: 'fail', text: 'Versand fehlgeschlagen: ' + (m.error || '') }));
      threadNodes.push(node);
    });

    if (report.canReply) {
      var replyBox = h('textarea');
      replyBox.rows = 3;
      replyBox.maxLength = 6000;
      replyBox.placeholder = 'Antwort an die meldende Person (geht über die Relay-Adresse raus)';
      var replyBtn = h('button', {
        type: 'button', class: 'btn-primary', text: 'Antwort senden',
        on: { click: function () {
          var txt = replyBox.value.trim();
          if (!txt) return;
          replyBtn.disabled = true;
          api('/reports/' + report.id + '/reply', { method: 'POST', body: { body: txt } })
            .then(function () { replyBox.value = ''; toast('Antwort verschickt'); return openDetail(report.id, true); })
            .catch(function (e) { toast(e.message, true); })
            .finally(function () { replyBtn.disabled = false; });
        } }
      });
      threadNodes.push(replyBox, replyBtn);
    } else if (report.contactPresent) {
      threadNodes.push(h('p', { class: 'hint', text: 'Antworten nicht möglich: SMTP ist nicht konfiguriert.' }));
    } else {
      threadNodes.push(h('p', { class: 'hint', text: 'Keine Kontaktadresse hinterlegt - diese Meldung ist einseitig.' }));
    }
    body.appendChild(block('Nachrichten mit der meldenden Person', threadNodes));

    // ---- Notizen
    var noteNodes = [];
    (report.notes || []).forEach(function (n) {
      noteNodes.push(h('div', { class: 'msg out' }, [
        h('div', { class: 'who', text: n.author + ' · ' + fmtTime(n.createdAt) }),
        h('div', { class: 'txt', text: n.body }),
        h('button', {
          type: 'button', class: 'btn-tiny', text: 'löschen',
          on: { click: function () {
            api('/notes/' + n.id, { method: 'DELETE' })
              .then(function () { return openDetail(report.id, true); })
              .catch(function (e) { toast(e.message, true); });
          } }
        })
      ]));
    });
    var noteBox = h('textarea');
    noteBox.rows = 2;
    noteBox.maxLength = 6000;
    noteBox.placeholder = 'Interne Notiz - sieht nur das Team, nie die meldende Person';
    noteNodes.push(noteBox, h('button', {
      type: 'button', class: 'btn-ghost', text: 'Notiz speichern',
      on: { click: function () {
        var txt = noteBox.value.trim();
        if (!txt) return;
        api('/reports/' + report.id + '/notes', { method: 'POST', body: { body: txt } })
          .then(function () { noteBox.value = ''; return openDetail(report.id, true); })
          .then(loadReports)
          .catch(function (e) { toast(e.message, true); });
      } }
    }));
    body.appendChild(block('Interne Notizen', noteNodes));

    body.appendChild(tagEditor(report));

    body.appendChild(h('button', {
      type: 'button', class: 'btn-tiny', text: 'Diese Meldung endgültig löschen',
      on: { click: function () {
        if (!window.confirm('Meldung ' + report.ref + ' unwiderruflich löschen? Fotos, Notizen und Thread sind danach weg.')) return;
        api('/reports/' + report.id, { method: 'DELETE' })
          .then(function () { toast('Gelöscht'); closeDetail(); return loadReports(); })
          .catch(function (e) { toast(e.message, true); });
      } }
    }));
  }

  function openDetail(id, silent) {
    state.openReportId = id;
    if (!silent) {
      $('detail').hidden = false;
      $('detailBackdrop').hidden = false;
      document.body.style.overflow = 'hidden';
    }
    return api('/reports/' + id)
      .then(function (d) {
        renderDetail(d.report);
        if (d.report.hasUnreadReply) {
          api('/reports/' + id + '/seen-reply', { method: 'POST' }).then(loadReports).catch(function () {});
        }
        if (!silent) loadReports();
      })
      .catch(function (e) { toast(e.message, true); });
  }

  function closeDetail() {
    state.openReportId = null;
    $('detail').hidden = true;
    $('detailBackdrop').hidden = true;
    document.body.style.overflow = '';
    if (location.hash) history.replaceState(null, '', location.pathname);
  }

  // =================================================================== TEAM
  function personRow(p) {
    var state_ = p.on_duty ? 'on' : 'off';
    var manual = p.manual_state === 'on' ? ' (manuell an)' : p.manual_state === 'off' ? ' (manuell aus)' : '';
    return h('div', { class: 'rowline' }, [
      h('span', { class: 'grow' }, [
        h('strong', { text: p.name }),
        h('span', { class: 'hint', text: ' ' + (p.has_phone ? p.phone_hint : 'keine Nummer') +
          (p.admin_id ? ' · Push verknüpft' : ' · kein Push-Konto') + manual })
      ]),
      h('span', { class: 'pill ' + state_, text: p.on_duty ? 'im Dienst' : 'frei' }),
      h('div', { class: 'actions' }, [
        h('button', { type: 'button', class: 'btn-tiny', text: 'an',
          on: { click: function () { patchPerson(p.id, { manualState: 'on' }); } } }),
        h('button', { type: 'button', class: 'btn-tiny', text: 'aus',
          on: { click: function () { patchPerson(p.id, { manualState: 'off' }); } } }),
        h('button', { type: 'button', class: 'btn-tiny', text: 'Plan',
          title: 'Zurück auf Schichtplan',
          on: { click: function () { patchPerson(p.id, { manualState: null }); } } }),
        h('button', { type: 'button', class: 'btn-tiny', text: '✕',
          on: { click: function () {
            if (!window.confirm(p.name + ' löschen?')) return;
            api('/persons/' + p.id, { method: 'DELETE' }).then(loadPersons).catch(function (e) { toast(e.message, true); });
          } } })
      ])
    ]);
  }

  function patchPerson(id, body) {
    api('/persons/' + id, { method: 'PATCH', body: body })
      .then(function () { toast('Gespeichert'); return loadPersons(); })
      .catch(function (e) { toast(e.message, true); });
  }

  function loadPersons() {
    return api('/persons').then(function (d) {
      state.persons = d.persons;
      var box = $('personList');
      clear(box);
      if (!d.persons.length) box.appendChild(h('p', { class: 'hint', text: 'Noch keine Personen angelegt.' }));
      d.persons.forEach(function (p) { box.appendChild(personRow(p)); });

      var sel = $('sPersons');
      clear(sel);
      d.persons.forEach(function (p) { sel.appendChild(h('option', { value: String(p.id), text: p.name })); });
    });
  }

  function loadShifts() {
    return api('/shifts').then(function (d) {
      var box = $('shiftList');
      clear(box);
      if (!d.shifts.length) { box.appendChild(h('p', { class: 'hint', text: 'Keine Schichten im Zeitraum.' })); return; }
      d.shifts.forEach(function (s) {
        box.appendChild(h('div', { class: 'rowline' }, [
          h('span', { class: 'grow', text: s.person_name + ' · ' + fmtTime(s.starts_at) + ' – ' + fmtTime(s.ends_at) + (s.label ? ' · ' + s.label : '') }),
          h('button', { type: 'button', class: 'btn-tiny', text: '✕',
            on: { click: function () {
              api('/shifts/' + s.id, { method: 'DELETE' }).then(loadShifts).then(loadPersons).catch(function (e) { toast(e.message, true); });
            } } })
        ]));
      });
    });
  }

  // =========================================================== EINSTELLUNGEN
  var FLAG_LABELS = {
    feature_emergency_button: 'Notfall-Button',
    feature_photo_upload: 'Foto-Upload',
    feature_location_select: 'Ortsauswahl (Dropdown)',
    feature_location_freetext: 'Ort als Freitext',
    feature_person_description: 'Personenbeschreibung',
    feature_when_field: 'Zeitangabe',
    feature_contact_field: 'Kontaktfeld (E-Mail)'
  };
  var TEXT_LABELS = {
    public_title: 'Überschrift',
    public_intro: 'Einleitung',
    public_emergency_label: 'Beschriftung Notfall-Button',
    public_emergency_hint: 'Hinweis unter dem Notfall-Button',
    public_thanks: 'Danke-Text',
    public_footer_note: 'Fußnote'
  };

  function renderFlags() {
    var box = $('flagList');
    clear(box);
    Object.keys(FLAG_LABELS).forEach(function (key) {
      var input = h('input', { type: 'checkbox' });
      input.checked = !!state.settings[key];
      input.addEventListener('change', function () {
        var body = {};
        body[key] = input.checked;
        api('/settings', { method: 'POST', body: body })
          .then(function (d) { state.settings = d.settings; toast('Sofort live'); })
          .catch(function (e) { input.checked = !input.checked; toast(e.message, true); });
      });
      box.appendChild(h('label', { class: 'check' }, [input, h('span', { text: FLAG_LABELS[key] })]));
    });
    if (!state.channels.emailRelay) {
      box.appendChild(h('p', { class: 'hint', text: 'Hinweis: SMTP ist nicht konfiguriert, das Kontaktfeld bleibt auf der öffentlichen Seite deshalb ausgeblendet.' }));
    }
  }

  function renderTexts() {
    var box = $('textList');
    clear(box);
    Object.keys(TEXT_LABELS).forEach(function (key) {
      var input = key === 'public_intro' || key === 'public_emergency_hint' ? h('textarea') : h('input', { type: 'text' });
      if (input.tagName === 'TEXTAREA') input.rows = 2;
      input.value = state.settings[key] || '';
      input.id = 'txt_' + key;
      box.appendChild(h('div', { class: 'field' }, [
        h('label', { text: TEXT_LABELS[key] }), input
      ]));
    });
  }

  function loadSettings() {
    return api('/settings').then(function (d) {
      state.settings = d.settings;
      renderFlags();
      renderTexts();
      $('retention').value = d.settings.retention_days;
      $('maxPhotos').value = d.settings.max_photos_per_report;
      $('smsDailyLimit').value = d.settings.sms_daily_limit;
    });
  }

  function loadLocations() {
    return api('/locations').then(function (d) {
      state.locations = d.locations;

      var box = $('locationList');
      clear(box);
      d.locations.forEach(function (l) {
        box.appendChild(h('div', { class: 'rowline' }, [
          h('span', { class: 'grow', text: l.label + (l.active ? '' : ' (ausgeblendet)') }),
          h('div', { class: 'actions' }, [
            h('button', { type: 'button', class: 'btn-tiny', text: l.active ? 'aus' : 'an',
              on: { click: function () {
                api('/locations/' + l.id, { method: 'PATCH', body: { active: !l.active } })
                  .then(loadLocations).catch(function (e) { toast(e.message, true); });
              } } }),
            h('button', { type: 'button', class: 'btn-tiny', text: '✕',
              on: { click: function () {
                api('/locations/' + l.id, { method: 'DELETE' })
                  .then(function (r) { if (r.deactivated) toast('Wird noch von Meldungen benutzt - nur ausgeblendet'); return loadLocations(); })
                  .catch(function (e) { toast(e.message, true); });
              } } })
          ])
        ]));
      });

      var f = $('fLocation');
      var prev = f.value;
      clear(f);
      f.appendChild(h('option', { value: '', text: 'Alle Orte' }));
      d.locations.forEach(function (l) { f.appendChild(h('option', { value: String(l.id), text: l.label })); });
      f.value = prev;
    });
  }

  function loadEntities() {
    return api('/entities').then(function (d) {
      state.entities = d.entities;
      var f = $('fEntity');
      var prev = f.value;
      clear(f);
      f.appendChild(h('option', { value: '', text: 'Alle Verknüpfungen' }));
      d.entities.forEach(function (e) {
        f.appendChild(h('option', { value: String(e.id),
          text: (e.type === 'person' ? '\u{1F464} ' : '\u{1F3E0} ') + e.label + ' (' + e.report_count + ')' }));
      });
      f.value = prev;
    });
  }

  function loadAdmins() {
    return api('/admins').then(function (d) {
      state.admins = d.admins;
      var box = $('adminList');
      clear(box);
      d.admins.forEach(function (a) {
        box.appendChild(h('div', { class: 'rowline' }, [
          h('span', { class: 'grow', text: a.display_name + ' (' + a.username + ') · ' + a.role +
            ' · ' + a.push_devices + ' Gerät(e)' + (a.active ? '' : ' · deaktiviert') }),
          d.isOwner ? h('button', { type: 'button', class: 'btn-tiny', text: a.active ? 'sperren' : 'aktivieren',
            on: { click: function () {
              api('/admins/' + a.id, { method: 'PATCH', body: { active: !a.active } })
                .then(loadAdmins).catch(function (e) { toast(e.message, true); });
            } } }) : null
        ]));
      });
      $('adminAddBox').hidden = !d.isOwner;

      var sel = $('pAdmin');
      clear(sel);
      sel.appendChild(h('option', { value: '', text: '- kein Konto -' }));
      d.admins.forEach(function (a) { sel.appendChild(h('option', { value: String(a.id), text: a.display_name })); });
    });
  }

  function loadStatus() {
    return api('/status').then(function (d) {
      var box = $('statusBox');
      clear(box);
      var add = function (k, v) {
        box.appendChild(h('dt', { text: k }));
        box.appendChild(h('dd', { text: v }));
      };
      add('Version', d.version);
      add('Meldeseite', d.publicUrl);
      add('Push (VAPID)', d.channels.push ? 'konfiguriert' : 'NICHT konfiguriert');
      add('SMS (Twilio)', d.channels.sms ? 'konfiguriert' : 'NICHT konfiguriert');
      add('E-Mail raus', d.channels.emailOut ? 'konfiguriert' : 'NICHT konfiguriert');
      add('E-Mail rein', d.channels.emailIn ? 'konfiguriert' : 'NICHT konfiguriert');
      add('Relay-Domain', d.relayDomain);
      add('Löschfrist', d.retentionDays ? d.retentionDays + ' Tage' : 'aus');
      add('SMS heute', d.smsBudget.unlimited
        ? d.smsBudget.used + ' (kein Limit)'
        : d.smsBudget.used + ' / ' + d.smsBudget.limit);
      add('Meldungen', String(d.counts.reports));
      add('Push-Geräte', String(d.counts.pushDevices));
      $('qrUrl').textContent = d.publicUrl;

      var usageBox = $('smsBudgetUsage');
      if (d.smsBudget.unlimited) {
        usageBox.textContent = 'Heute bereits ' + d.smsBudget.used + ' SMS verschickt. Kein Tageslimit gesetzt.';
      } else {
        usageBox.textContent = 'Heute bereits ' + d.smsBudget.used + ' von ' + d.smsBudget.limit +
          ' SMS verschickt' + (d.smsBudget.remaining === 0 ? ' - Limit erreicht, weitere SMS werden heute nicht mehr verschickt.' : '.');
      }
    });
  }

  function loadQr() {
    return fetch('/admin/api/qr?format=svg', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.text(); })
      .then(function (svg) {
        var box = $('qrBox');
        clear(box);
        // Der SVG kommt aus unserer eigenen QR-Bibliothek, kein Fremdinhalt.
        var parser = new DOMParser();
        var doc = parser.parseFromString(svg, 'image/svg+xml');
        if (doc.documentElement && doc.documentElement.nodeName === 'svg') {
          box.appendChild(document.importNode(doc.documentElement, true));
        }
      })
      .catch(function () { /* nicht kritisch */ });
  }

  function loadAudit() {
    return api('/audit?limit=300').then(function (d) {
      var box = $('auditList');
      clear(box);
      if (!d.entries.length) { box.appendChild(h('p', { class: 'hint', text: 'Noch nichts passiert.' })); return; }
      d.entries.forEach(function (e) {
        var meta = '';
        if (e.meta_json) { try { meta = ' ' + JSON.stringify(JSON.parse(e.meta_json)); } catch (_) { meta = ''; } }
        box.appendChild(h('div', { class: 'rowline' }, [
          h('span', { class: 'grow', text: fmtTime(e.created_at) + ' · ' + e.actor_label + ' · ' +
            e.action + (e.target_id ? ' #' + e.target_id : '') + meta })
        ]));
      });
    });
  }

  // =================================================================== PUSH
  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - base64String.length % 4) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = window.atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
    return out;
  }

  /* navigator.serviceWorker.ready loest NIE auf, wenn sich kein Service Worker
     registrieren laesst (privater Modus, blockierter Speicher, Browser-Policy).
     Ohne Timeout haengt dann die halbe Einstellungsseite stumm - und niemand
     merkt, dass Push kaputt ist. Also: harte Frist. */
  function swReady(timeoutMs) {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise(function (resolve) { setTimeout(function () { resolve(null); }, timeoutMs || 4000); })
    ]);
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function isIos() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function refreshPushState() {
    var box = $('pushState');
    var hint = $('pushIosHint');
    hint.textContent = '';

    if (!state.channels.push) {
      box.textContent = 'Push ist auf dem Server nicht konfiguriert (VAPID-Schlüssel fehlen). SMS-Alarm funktioniert trotzdem.';
      $('pushEnable').disabled = true;
      $('pushTest').disabled = true;
      return Promise.resolve();
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      box.textContent = 'Dieser Browser kann kein Web Push.';
      if (isIos() && !isStandalone()) {
        hint.textContent = 'Auf dem iPhone geht Push nur, wenn die Seite über "Zum Home-Bildschirm" installiert und von dort gestartet wurde.';
      }
      $('pushEnable').disabled = true;
      return Promise.resolve();
    }

    return swReady(4000).then(function (reg) {
      if (!reg) {
        box.textContent = 'Der Service Worker liess sich auf diesem Geraet nicht starten. ' +
          'Ohne ihn gibt es hier kein Push - verlasst euch auf diesem Geraet auf SMS.';
        $('pushEnable').disabled = true;
        $('pushTest').disabled = true;
        return null;
      }
      return reg.pushManager.getSubscription();
    }).then(function (sub) {
      if (sub === null && $('pushEnable').disabled) return;
      if (sub && Notification.permission === 'granted') {
        box.textContent = 'Push ist auf diesem Gerät aktiv.';
        $('pushEnable').textContent = 'Push erneut registrieren';
      } else if (Notification.permission === 'denied') {
        box.textContent = 'Benachrichtigungen sind für diese App blockiert. Bitte in den Systemeinstellungen wieder erlauben.';
      } else {
        box.textContent = 'Push ist auf diesem Gerät noch nicht aktiv.';
      }
      if (isIos() && !isStandalone()) {
        hint.textContent = 'Achtung iPhone: du bist im Safari-Tab. Push kommt erst an, wenn die App über "Zum Home-Bildschirm" installiert und von dort gestartet wird.';
      }
    }).catch(function () {});
  }

  function enablePush() {
    if (!state.vapidKey) { toast('Serverseitig keine VAPID-Schlüssel hinterlegt', true); return; }
    Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') { toast('Erlaubnis nicht erteilt', true); return refreshPushState(); }
      return swReady(6000).then(function (reg) {
        if (!reg) throw new Error('Service Worker startet auf diesem Geraet nicht');
        return reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(state.vapidKey)
        });
      }).then(function (sub) {
        return api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
      }).then(function () {
        toast('Push aktiviert');
        return refreshPushState().then(function () { return runPwaCheck(); });
      });
    }).catch(function (e) { toast('Push fehlgeschlagen: ' + e.message, true); });
  }

  // ======================================================= GERAETE-SELBSTCHECK
  /* Prueft genau die Dinge, die sich nur auf dem Geraet selbst pruefen lassen
     und die im Notfall darueber entscheiden, ob ein Alarm ankommt. Absicht:
     das soll VOR der Schicht auffallen, nicht mittendrin. */
  async function runPwaCheck() {
    const box = $('pwaCheck');
    clear(box);
    const items = [];
    const add = function (verdict, title, detail) { items.push({ verdict, title, detail }); };

    const ios = isIos();
    const standalone = isStandalone();

    // 1. Als App gestartet?
    if (standalone) {
      add('ok', 'Als App gestartet', 'Laeuft im Standalone-Modus vom Home-Bildschirm.');
    } else if (ios) {
      add('bad', 'Laeuft im Safari-Tab, nicht als App',
        'Auf dem iPhone kommt Push AUSSCHLIESSLICH in der installierten App an. Teilen-Symbol, "Zum Home-Bildschirm", dann von dort starten.');
    } else {
      add('warn', 'Laeuft im Browser-Tab',
        'Push geht hier meist trotzdem. Installiert (Menue, "App installieren") ist es zuverlaessiger.');
    }

    // 2. Service Worker
    if (!('serviceWorker' in navigator)) {
      add('bad', 'Kein Service Worker moeglich', 'Dieser Browser unterstuetzt das nicht. Ohne ihn gibt es kein Push.');
    } else {
      try {
        const reg = await navigator.serviceWorker.getRegistration('/admin/');
        if (reg && reg.active) add('ok', 'Service Worker aktiv', 'Scope ' + reg.scope);
        else if (reg) add('warn', 'Service Worker installiert, noch nicht aktiv', 'Seite einmal neu laden.');
        else add('bad', 'Kein Service Worker registriert', 'Seite neu laden. Bleibt es dabei, ist Push auf diesem Geraet nicht moeglich.');
      } catch (e) {
        add('bad', 'Service Worker nicht abfragbar', e.message);
      }
    }

    // 3. Manifest erreichbar
    try {
      const r = await fetch('/admin/manifest.webmanifest', { cache: 'no-store' });
      const m = await r.json();
      add(r.ok ? 'ok' : 'bad', 'Manifest geladen', m.name + ' · Scope ' + m.scope);
    } catch (e) {
      add('bad', 'Manifest nicht ladbar', 'Ohne Manifest laesst sich die App nicht installieren.');
    }

    // 4. Serverseitige Kanaele
    add(state.channels.push ? 'ok' : 'bad', 'Push auf dem Server konfiguriert',
      state.channels.push ? 'VAPID-Schluessel sind hinterlegt.' : 'VAPID_* fehlen in der .env. Push geht fuer niemanden.');
    add(state.channels.sms ? 'ok' : 'warn', 'SMS auf dem Server konfiguriert',
      state.channels.sms ? 'Twilio ist hinterlegt.' : 'Twilio fehlt. Faellt Push aus, gibt es keinen zweiten Kanal.');

    // 5. Benachrichtigungs-Erlaubnis
    if (typeof Notification === 'undefined') {
      add('bad', 'Benachrichtigungen nicht verfuegbar', 'Dieser Browser kennt die Notification-API nicht.');
    } else if (Notification.permission === 'granted') {
      add('ok', 'Benachrichtigungen erlaubt', '');
    } else if (Notification.permission === 'denied') {
      add('bad', 'Benachrichtigungen blockiert',
        'In den Systemeinstellungen fuer diese App wieder erlauben. Ein erneutes Nachfragen im Browser hilft nicht.');
    } else {
      add('warn', 'Benachrichtigungen noch nicht erlaubt', 'Oben auf "Push aktivieren" druecken.');
    }

    // 6. Push-Abo auf diesem Geraet + serverseitig bekannt
    try {
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/admin/') : null;
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        const admins = await api('/admins');
        const me = admins.admins.find((a) => a.id === state.me.id);
        const devices = me ? me.push_devices : 0;
        add(devices > 0 ? 'ok' : 'warn', 'Push-Abo vorhanden',
          devices > 0
            ? devices + ' Geraet(e) fuer dieses Konto beim Server registriert.'
            : 'Der Browser hat ein Abo, der Server kennt es aber nicht. Einmal "Push aktivieren" druecken.');
      } else {
        add('bad', 'Kein Push-Abo auf diesem Geraet', 'Oben "Push aktivieren" druecken, danach "Test-Push".');
      }
    } catch (e) {
      add('warn', 'Push-Abo nicht pruefbar', e.message);
    }

    // 7. SMS-Rueckfallebene fuer genau diese Person
    try {
      const d = await api('/persons');
      const mine = d.persons.filter((p) => p.admin_id === state.me.id);
      if (!mine.length) {
        add('warn', 'Keine Person mit diesem Konto verknuepft',
          'Im Reiter Team eine Person anlegen und dieses Konto zuordnen - sonst erreicht dich weder SMS noch der gezielte Push.');
      } else if (!mine.some((p) => p.has_phone)) {
        add('warn', 'Keine Telefonnummer hinterlegt',
          'Ohne Nummer gibt es fuer dich keinen SMS-Alarm, wenn Push ausfaellt.');
      } else {
        const onDuty = mine.some((p) => p.on_duty);
        add('ok', 'Als Person mit Nummer hinterlegt',
          mine.map((p) => p.name + ' ' + p.phone_hint).join(', ') +
          (onDuty ? ' · gerade im Dienst' : ' · gerade nicht im Dienst'));
      }
    } catch (e) {
      add('warn', 'Team-Daten nicht abrufbar', e.message);
    }

    // ---- Ausgabe
    const MARK = { ok: '✓', warn: '!', bad: '✗' };
    items.forEach(function (it) {
      box.appendChild(h('div', { class: 'checkitem ' + it.verdict }, [
        h('span', { class: 'mark', text: MARK[it.verdict] }),
        h('span', { class: 'what' }, [
          h('b', { text: it.title }),
          it.detail ? h('span', { text: it.detail }) : null
        ])
      ]));
    });

    const bad = items.filter((i) => i.verdict === 'bad').length;
    const warn = items.filter((i) => i.verdict === 'warn').length;
    box.appendChild(h('p', {
      class: 'hint',
      text: bad === 0 && warn === 0
        ? 'Alles gruen. Dieses Geraet ist einsatzbereit.'
        : bad === 0
          ? warn + ' Hinweis(e) - es geht, aber es gibt Luft nach oben.'
          : bad + ' Problem(e): so kommt im Notfall moeglicherweise nichts bei dir an.'
    }));
  }

  // ================================================================== SETUP
  function switchTab(name) {
    ['reports', 'team', 'settings', 'log'].forEach(function (t) {
      $('panel-' + t).hidden = t !== name;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === name);
    });
    if (name === 'team') { loadPersons(); loadShifts(); loadAdmins(); }
    if (name === 'settings') {
      loadSettings(); loadLocations(); loadAdmins(); loadStatus(); loadQr();
      refreshPushState();
      runPwaCheck();
    }
    if (name === 'log') loadAudit();
  }

  function wire() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });

    $('refreshBtn').addEventListener('click', function () { loadReports(); toast('Aktualisiert'); });
    $('logoutBtn').addEventListener('click', function () {
      api('/logout', { method: 'POST' }).finally(function () { location.replace('/admin/'); });
    });

    ['fStatus', 'fLocation', 'fEntity'].forEach(function (id) {
      $(id).addEventListener('change', loadReports);
    });
    $('fUnread').addEventListener('change', loadReports);

    $('dClose').addEventListener('click', closeDetail);
    $('detailBackdrop').addEventListener('click', closeDetail);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

    $('pAdd').addEventListener('click', function () {
      api('/persons', { method: 'POST', body: {
        name: $('pName').value, phone: $('pPhone').value, adminId: $('pAdmin').value || null
      } }).then(function () {
        $('pName').value = ''; $('pPhone').value = '';
        toast('Person angelegt');
        return loadPersons();
      }).catch(function (e) { toast(e.message, true); });
    });

    $('sAdd').addEventListener('click', function () {
      var ids = Array.prototype.filter.call($('sPersons').options, function (o) { return o.selected; })
        .map(function (o) { return parseInt(o.value, 10); });
      api('/shifts', { method: 'POST', body: {
        personIds: ids,
        startsAt: $('sStart').value ? new Date($('sStart').value).toISOString() : '',
        endsAt: $('sEnd').value ? new Date($('sEnd').value).toISOString() : '',
        label: $('sLabel').value
      } }).then(function () {
        toast('Schicht eingetragen');
        $('sLabel').value = '';
        return Promise.all([loadShifts(), loadPersons()]);
      }).catch(function (e) { toast(e.message, true); });
    });

    $('alarmTest').addEventListener('click', function () {
      if (!window.confirm('Test-Alarm an alle, die JETZT im Dienst sind? Das verschickt echte SMS.')) return;
      $('alarmTest').disabled = true;
      api('/alarm-test', { method: 'POST' })
        .then(function (d) {
          var out = $('alarmResult');
          out.hidden = false;
          out.textContent = JSON.stringify(d.summary, null, 2);
          toast('Test ausgelöst');
        })
        .catch(function (e) { toast(e.message, true); })
        .finally(function () { $('alarmTest').disabled = false; });
    });

    $('pushEnable').addEventListener('click', enablePush);
    $('pwaRecheck').addEventListener('click', function () {
      runPwaCheck().then(function () { toast('Selbstcheck aktualisiert'); });
    });
    $('pushTest').addEventListener('click', function () {
      api('/push/test', { method: 'POST' })
        .then(function (d) {
          toast(d.sent > 0 ? 'Test-Push raus (' + d.sent + ')' : 'Kein Gerät registriert', d.sent === 0);
        })
        .catch(function (e) { toast(e.message, true); });
    });

    $('saveTexts').addEventListener('click', function () {
      var body = {};
      Object.keys(TEXT_LABELS).forEach(function (k) { body[k] = $('txt_' + k).value; });
      api('/settings', { method: 'POST', body: body })
        .then(function (d) { state.settings = d.settings; toast('Texte gespeichert'); })
        .catch(function (e) { toast(e.message, true); });
    });

    $('saveOps').addEventListener('click', function () {
      api('/settings', { method: 'POST', body: {
        retention_days: $('retention').value, max_photos_per_report: $('maxPhotos').value
      } }).then(function (d) {
        state.settings = d.settings;
        $('retention').value = d.settings.retention_days;
        $('maxPhotos').value = d.settings.max_photos_per_report;
        toast('Gespeichert');
      }).catch(function (e) { toast(e.message, true); });
    });

    $('saveSmsLimit').addEventListener('click', function () {
      api('/settings', { method: 'POST', body: { sms_daily_limit: $('smsDailyLimit').value } })
        .then(function (d) {
          state.settings = d.settings;
          $('smsDailyLimit').value = d.settings.sms_daily_limit;
          toast('Gespeichert');
          return loadStatus();
        }).catch(function (e) { toast(e.message, true); });
    });

    $('addLocation').addEventListener('click', function () {
      var label = $('newLocation').value.trim();
      if (!label) return;
      api('/locations', { method: 'POST', body: { label: label } })
        .then(function () { $('newLocation').value = ''; return loadLocations(); })
        .catch(function (e) { toast(e.message, true); });
    });

    $('aAdd').addEventListener('click', function () {
      api('/admins', { method: 'POST', body: {
        username: $('aUser').value, displayName: $('aName').value,
        password: $('aPass').value, role: $('aRole').value
      } }).then(function () {
        $('aUser').value = ''; $('aName').value = ''; $('aPass').value = '';
        toast('Konto angelegt');
        return loadAdmins();
      }).catch(function (e) { toast(e.message, true); });
    });

    $('cpSave').addEventListener('click', function () {
      api('/password', { method: 'POST', body: { current: $('cpCurrent').value, next: $('cpNext').value } })
        .then(function () { alert('Passwort geändert. Bitte neu anmelden.'); location.replace('/admin/'); })
        .catch(function (e) { toast(e.message, true); });
    });

    function runCheck(btn, path, label) {
      var el = $(btn);
      el.addEventListener('click', function () {
        var out = $('checkResult');
        el.disabled = true;
        out.hidden = false;
        out.textContent = label + ' wird geprueft...';
        api(path, { method: 'POST' })
          .then(function (d) {
            var r = d.result || {};
            var lines = [(r.ok ? '✓ ' : '✗ ') + label + (r.ok ? ' in Ordnung' : ' klemmt')];
            Object.keys(r).forEach(function (k) {
              if (k === 'ok') return;
              lines.push('  ' + k + ': ' + (typeof r[k] === 'object' ? JSON.stringify(r[k]) : r[k]));
            });
            out.textContent = lines.join('\n');
            toast(r.ok ? label + ': ok' : label + ': ' + (r.error || 'Fehler'), !r.ok);
          })
          .catch(function (e) { out.textContent = e.message; toast(e.message, true); })
          .finally(function () { el.disabled = false; });
      });
    }
    runCheck('checkSmtp', '/check/smtp', 'E-Mail-Versand');
    runCheck('checkImap', '/check/imap', 'Postfach');
    runCheck('checkTwilio', '/check/twilio', 'Twilio');
    runCheck('fetchImap', '/check/imap-fetch', 'Abruf');

    window.addEventListener('online', function () { $('offlineBar').hidden = true; loadReports(); });
    window.addEventListener('offline', function () { $('offlineBar').hidden = false; setLive('down'); });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) loadReports();
    });

    // Push-Klick oeffnet die Meldung direkt
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', function (ev) {
        if (ev.data && ev.data.type === 'open-report' && ev.data.id) {
          switchTab('reports');
          loadReports().then(function () { openDetail(parseInt(ev.data.id, 10)); });
        } else {
          loadReports();
        }
      });
    }
  }

  function start() {
    var now = new Date();
    $('sStart').value = toLocalInput(now);
    $('sEnd').value = toLocalInput(new Date(now.getTime() + 6 * 3600e3));

    api('/me')
      .then(function (d) {
        state.me = d.admin;
        state.csrf = d.csrfToken;
        state.channels = d.channels;
        state.vapidKey = d.vapidPublicKey;
        wire();
        return Promise.all([loadLocations(), loadEntities(), loadReports()]);
      })
      .then(function () {
        if (state.me.mustChangePassword) {
          switchTab('settings');
          toast('Bitte zuerst das Startpasswort ändern', true);
        }
        var m = location.hash.match(/#report-(\d+)/);
        if (m) openDetail(parseInt(m[1], 10));

        state.pollTimer = setInterval(function () {
          if (!document.hidden) loadReports();
        }, 15000);

        // Push still nachregistrieren, wenn die Erlaubnis schon da ist.
        if (state.vapidKey && 'serviceWorker' in navigator && 'PushManager' in window &&
            window.Notification && Notification.permission === 'granted') {
          swReady(6000)
            .then(function (reg) { return reg ? reg.pushManager.getSubscription() : null; })
            .then(function (sub) {
              if (sub) return api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
            })
            .catch(function () {});
        }
      })
      .catch(function () { location.replace('/admin/'); });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' }).catch(function () {});
    }
  }

  start();
})();
