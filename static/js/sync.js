// Keeps the notes on the page in step with the server: loading, saving in
// order, and live changes from other devices. It knows nothing about the DOM.

import { ApiError, createApi } from './api.js';
import { applyPatch, clone, rid } from './notes.js';

// createSync calls onChange when this page changed a note, onSync when the
// server's version of any note may have changed, and onConnection(ok) when the
// event stream opens or breaks.
export function createSync({ retryDelay, toast, onChange, onSync, onConnection }) {
  const clientId = rid();
  const api = createApi(clientId);
  let events = null;

  // notes is what the page shows: the server's version of each note,
  // with the card changes that are still being sent applied on top.
  const notes = new Map();
  let loaded = false;          // the first list has arrived
  const confirmed = new Map(); // id -> newest version from the server
  const queued = new Map();    // id -> patches not yet confirmed, oldest first
  const deleted = new Set();   // ids of deleted notes; the server never reuses an id
  let changes = 0;             // counts changes to confirmed

  function refresh(id) {
    const n = confirmed.get(id);
    if (!n) notes.delete(id);
    else notes.set(id, (queued.get(id) ?? []).reduce(applyPatch, clone(n)));
  }

  // accept stores a version from the server, unless a newer one or the
  // deletion came first. Responses and events can arrive in any order.
  function accept(n) {
    if (deleted.has(n.id) || n.rev < confirmed.get(n.id)?.rev) return;
    changes++;
    confirmed.set(n.id, n);
    refresh(n.id);
  }

  function forget(id) {
    changes++;
    deleted.add(id);
    confirmed.delete(id);
    refresh(id);
  }

  // Changes are sent strictly one after another, so later ones always land
  // after earlier ones.
  let saveChain = Promise.resolve();
  function enqueue(job) {
    // One broken job must not stop every later save.
    saveChain = saveChain.then(job).catch((e) => {
      console.error(e);
      toast(`Something went wrong: ${e.message}`);
      return false;
    });
    return saveChain;
  }

  let loadStarted = 0;
  let loadShown = 0;

  // A request that got no answer may still have reached the server, and this
  // tab ignores the event for its own change. So ask what is stored now.
  function reloadIfUnsure(e) {
    if (!(e instanceof ApiError)) load({ quiet: true });
  }

  async function load({ quiet = false } = {}) {
    const seq = ++loadStarted;
    try {
      let list;
      let before;
      do { // a list requested before a change may lack it, so ask again
        before = changes;
        list = await api.request('GET', '/api/notes');
      } while (before !== changes);
      if (seq < loadShown) return; // a later request was faster
      loadShown = seq;
      for (const id of confirmed.keys()) deleted.add(id);
      confirmed.clear();
      notes.clear();
      for (const n of list) {
        deleted.delete(n.id);
        confirmed.set(n.id, n);
        refresh(n.id);
      }
      loaded = true;
      onSync();
    } catch (e) {
      if (!quiet) toast(`Could not load notes: ${e.message}`);
    }
  }

  let reconnectTimer = null;

  function connect() {
    clearTimeout(reconnectTimer);
    if (events) return;
    events = new EventSource('/api/events');
    events.onopen = () => {
      onConnection(true);
      load(); // (re)sync anything missed while disconnected
    };
    events.onerror = () => {
      onConnection(false);
      // The browser reconnects by itself after a lost connection, but not
      // after an error response, e.g. from a proxy while the server restarts.
      if (events?.readyState !== 2) return; // 2 is EventSource.CLOSED
      disconnect();
      reconnectTimer = setTimeout(connect, retryDelay);
    };
    events.onmessage = (e) => {
      const ev = JSON.parse(e.data);
      if (ev.origin === clientId) return;
      if (ev.type === 'upsert') {
        accept(ev.note);
      } else if (ev.type === 'delete') {
        ev.ids.forEach(forget);
      }
      onSync();
    };
  }

  function disconnect() {
    clearTimeout(reconnectTimer);
    events?.close();
    events = null;
  }

  // Apply a change to a note from outside the editor (card buttons, undo).
  async function patchNote(id, patch) {
    if (!notes.has(id)) return;
    queued.set(id, [...(queued.get(id) ?? []), patch]);
    refresh(id);
    onChange();
    await enqueue(async () => {
      try {
        accept(await api.request('PATCH', `/api/notes/${id}`, patch));
      } catch (e) {
        toast(`Could not update note: ${e.message}`);
        reloadIfUnsure(e);
      }
      const rest = queued.get(id).filter((p) => p !== patch);
      if (rest.length) queued.set(id, rest);
      else queued.delete(id);
      refresh(id);
      onSync();
    });
  }

  async function deleteForever(id) {
    try {
      await api.request('DELETE', `/api/notes/${id}`);
      forget(id);
      onChange();
    } catch (e) {
      toast(`Could not delete note: ${e.message}`);
      reloadIfUnsure(e);
    }
  }

  async function emptyTrash() {
    if (!confirm('Empty Trash? All notes in Trash will be permanently deleted.')) return;
    // Notes shown as restored whose change the server has not confirmed yet.
    const restored = [...confirmed.values()].filter((n) => n.trashed && !notes.get(n.id).trashed);
    // Wait for earlier changes, or the server would delete those notes too.
    await enqueue(async () => {
      if (restored.some((n) => confirmed.get(n.id)?.trashed)) {
        toast('Could not empty Trash: a restored note was not saved');
        return;
      }
      try {
        await api.request('DELETE', '/api/trash');
        for (const [id, n] of confirmed) if (n.trashed) forget(id);
        onChange();
      } catch (e) {
        toast(`Could not empty Trash: ${e.message}`);
        reloadIfUnsure(e);
      }
    });
  }

  return {
    api, notes, load, connect, disconnect, accept, enqueue, patchNote, deleteForever, emptyTrash,
    get loaded() { return loaded; },
    get busy() { return queued.size > 0; }, // card changes are still being sent
  };
}
