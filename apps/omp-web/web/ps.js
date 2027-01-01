/* Pure helpers for the Background Processes page. No DOM or server deps. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OmpPs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ACTIVE = new Set(['ready', 'running', 'starting', 'restarting', 'pending', 'waiting', 'stopping']);
  const LABELS = {
    ready: 'Ready',
    running: 'Running',
    starting: 'Starting',
    restarting: 'Restarting',
    pending: 'Pending',
    waiting: 'Waiting',
    stopping: 'Stopping',
    exited: 'Exited',
    failed: 'Failed',
    stopped: 'Stopped',
  };

  function stateOf(unit) {
    return String((unit && unit.state) || '').toLowerCase();
  }

  function isActive(unit) {
    if (!unit || typeof unit !== 'object') return false;
    const s = stateOf(unit);
    if (ACTIVE.has(s)) return true;
    return !s && Array.isArray(unit.pids) && unit.pids.length > 0;
  }

  function stateTone(unit) {
    const s = stateOf(unit);
    if (s === 'ready' || s === 'running') return 'ok';
    if (s === 'failed') return 'bad';
    if (s === 'exited' || s === 'stopped') return 'off';
    return isActive(unit) ? 'warn' : 'off';
  }

  function stateLabel(unit) {
    const s = stateOf(unit);
    return LABELS[s] || (s ? s[0].toUpperCase() + s.slice(1) : 'Unknown');
  }

  function unitLabel(unit) {
    if (!unit || typeof unit !== 'object') return '';
    return String(unit.label || unit.key || unit.id || unit.kind || '');
  }

  function groups(payload) {
    const reports = payload && Array.isArray(payload.reports) ? payload.reports : [];
    return reports
      .filter((r) => r && Array.isArray(r.units) && r.units.length)
      .map((r) => ({ scope: r.scope && typeof r.scope === 'object' ? r.scope : {}, units: r.units }));
  }

  function flatten(payload) {
    return groups(payload).flatMap((g) => g.units);
  }

  function countActive(payload) {
    return flatten(payload).filter(isActive).length;
  }

  function countTotal(payload) {
    return flatten(payload).length;
  }

  function scopeKey(scope) {
    const s = scope && typeof scope === 'object' ? scope : {};
    return `${s.kind || 'other'}:${s.dir || s.id || s.path || ''}`;
  }

  function scopeKind(scope) {
    const kind = String((scope && scope.kind) || '').toLowerCase();
    return ['global', 'project', 'session'].includes(kind) ? kind : 'other';
  }

  function scopeDetail(scope) {
    const s = scope && typeof scope === 'object' ? scope : {};
    return String(s.dir || s.path || s.id || '');
  }

  function duration(ms) {
    let seconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const days = Math.floor(seconds / 86400);
    seconds -= days * 86400;
    const hours = Math.floor(seconds / 3600);
    seconds -= hours * 3600;
    const minutes = Math.floor(seconds / 60);
    seconds -= minutes * 60;
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m ${seconds}s`;
    return `${seconds}s`;
  }

  function bytes(n) {
    const v = Number(n) || 0;
    if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB`;
    if (v >= 1024) return `${(v / 1024).toFixed(1)} KB`;
    return `${Math.max(0, Math.round(v))} B`;
  }

  function normalizeLogs(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\u0000/g, '').replace(/\s+$/, '');
  }

  function unitMeta(unit, now) {
    const u = unit && typeof unit === 'object' ? unit : {};
    const out = [];
    const pids = Array.isArray(u.pids) ? u.pids.filter((p) => typeof p === 'number' || typeof p === 'string') : [];
    if (pids.length) out.push(`PID ${pids.join(', ')}`);
    const started = Number(u.startedAt || 0);
    if (isActive(u) && started > 0 && now > started) out.push(duration(Math.min(now - started, now)));
    if (u.exitCode != null) out.push(`exit ${u.exitCode}`);
    if (Number(u.restartCount) > 0) out.push(`restarts ${u.restartCount}`);
    if (Number(u.leases) > 0) out.push(`leases ${u.leases}`);
    if (u.policy && typeof u.policy === 'object') {
      const hold = String(u.policy.hold || '');
      const survive = String(u.policy.survive || '');
      if (hold === 'persist' || survive === 'detached') out.push(hold === 'persist' ? 'persist' : survive);
    }
    if (Number(u.outputBytes) > 0) out.push(`output ${bytes(u.outputBytes)}`);
    return out;
  }

  function actionAvailable(unit, action) {
    if (!unit || typeof unit !== 'object') return false;
    if (action === 'logs' || action === 'restart') return true;
    if (action === 'stop' || action === 'kill') return isActive(unit);
    if (action === 'send') return isActive(unit);
    return false;
  }

  function modalTitleFor(action, label) {
    if (action === 'kill') return `Kill ${label}?`;
    return `${action} ${label}`;
  }

  return {
    ACTIVE, LABELS, stateOf, isActive, stateTone, stateLabel, unitLabel,
    groups, flatten, countActive, countTotal, scopeKey, scopeKind, scopeDetail,
    duration, bytes, normalizeLogs, unitMeta, actionAvailable, modalTitleFor,
  };
});
