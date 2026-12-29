// Easyvisor spike: proves the script loads inside the stock Proxmox UI and can
// call the API with the logged-in user's own session.
(function () {
  'use strict';

  function badge(text) {
    var el = document.getElementById('easyvisor-badge');
    if (!el) {
      el = document.createElement('a');
      el.id = 'easyvisor-badge';
      el.href = '/easyvisor/app/';
      el.title = 'Open Easyvisor';
      document.body.appendChild(el);
    }
    el.textContent = text;
  }

  async function check() {
    try {
      var r = await fetch('/api2/json/version', { credentials: 'same-origin' });
      if (r.status === 401) {
        badge('Easyvisor loaded · not signed in');
        return;
      }
      var v = (await r.json()).data;
      badge('Easyvisor loaded · PVE ' + v.version);
    } catch (e) {
      badge('Easyvisor loaded · API error');
    }
  }

  // Start as soon as the page body exists, whether or not 'load' has fired yet,
  // and re-check every few seconds (that also re-adds the badge if the UI redraws the body).
  function start() {
    check();
    setInterval(check, 5000);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();

// Faster task updates in the stock UI. Proxmox re-reads the cluster task list
// and the resource tree (guest status) every 3 s plus twice the load time,
// even right after you start something. Proxmox itself broadcasts a node's
// task list the moment a task starts or ends, so the lag is only polling.
// Here both stores poll every second while any task is running or for 15 s
// after any change request, reload at once when a change finishes, and go
// back to Proxmox's own 3 s when nothing is happening.
(function () {
  'use strict';
  var FAST = 1000, NORMAL = 3000, AFTER_CHANGE = 15000;
  var busyUntil = 0, hooked = false;

  function stores() {
    var out = [];
    try {
      var t = window.Ext && Ext.getStore && Ext.getStore('pve-cluster-tasks');
      if (t && t.setInterval) out.push(t);
      if (window.PVE && PVE.data && PVE.data.ResourceStore && PVE.data.ResourceStore.setInterval) out.push(PVE.data.ResourceStore);
    } catch (e) { /* UI not ready */ }
    return out;
  }

  function running() {
    try {
      var t = Ext.getStore('pve-cluster-tasks');
      return !!(t && t.findBy(function (r) { return !r.get('endtime'); }) >= 0);
    } catch (e) { return false; }
  }

  function kick() {
    stores().forEach(function (s) {
      if (s.load_task && !s.getIsStopped()) s.load_task.delay(150);
    });
  }

  function tune() {
    if (!hooked && window.Ext && Ext.Ajax && Ext.Ajax.on) {
      hooked = true;
      Ext.Ajax.on('requestcomplete', function (conn, resp, opts) {
        var m = String((opts && opts.method) || '').toUpperCase();
        if (m === 'POST' || m === 'PUT' || m === 'DELETE') {
          busyUntil = Date.now() + AFTER_CHANGE;
          kick();
        }
      });
    }
    var fast = running() || Date.now() < busyUntil;
    stores().forEach(function (s) {
      var want = fast ? FAST : NORMAL;
      if (s.getInterval() !== want) s.setInterval(want);
    });
  }

  setInterval(tune, 500);
})();
