"use strict";

// Keys live only in this document. The encrypted record carries its salt and IV.
const Vault = (() => {
  const encoder = new TextEncoder();
  const limit = 16 * 1024 * 1024;
  let storage, sessionKey, salt, revision;

  function requireValid(ok) {
    if (!ok) throw Error("Invalid or damaged workspace. Nothing was replaced.");
  }
  const text = (x, n = 10000) =>
    typeof x === "string" && [...x].length <= n && !x.includes("\0");
  const id = (x) => text(x, 36) && /^[0-9a-f-]{36}$/.test(x);
  const day = (x) => {
    if (typeof x !== "string" || !/^\d{4}-\d\d-\d\d$/.test(x) || x.startsWith("0000")) return false;
    const date = new Date(x + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === x;
  };
  const object = (x) => x && typeof x === "object" && !Array.isArray(x);
  function fields(x, names) {
    const keys = names.split(" ");
    requireValid(object(x) && Object.keys(x).length === keys.length &&
      keys.every(k => Object.hasOwn(x, k)));
  }

  function validate(data) {
    fields(data, "version tasks events notes days name dark");
    requireValid(data.version === 1 && text(data.name, 60) && typeof data.dark === "boolean");
    requireValid(Array.isArray(data.days) && data.days.length && data.days.length <= 7 &&
      new Set(data.days).size === data.days.length &&
      data.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6));
    requireValid(object(data.notes) && Array.isArray(data.tasks) &&
      Array.isArray(data.events) && data.events.length <= 120002);
    for (const [d, note] of Object.entries(data.notes)) requireValid(day(d) && text(note));
    const ids = new Set();
    for (const t of data.tasks) {
      fields(t, "id title description notes category priority created scheduled original done count carried");
      requireValid(id(t.id) && !ids.has(t.id) && text(t.title, 240) && t.title.trim() &&
        text(t.description) && text(t.notes) && text(t.category, 60) &&
        ["Normal", "High", "Low"].includes(t.priority) &&
        day(t.created) && day(t.scheduled) && day(t.original) && (t.done === null || day(t.done)) &&
        Number.isInteger(t.count) && t.count >= 0 && t.count <= 4000000 && typeof t.carried === "boolean");
      ids.add(t.id);
    }
    for (const e of data.events) {
      fields(e, "id title kind day");
      requireValid(id(e.id) && day(e.day) && text(e.title, 240) &&
        ["created", "planned", "completed", "reopened", "carried", "forwarded", "removed"].includes(e.kind));
    }
    requireValid(encoder.encode(JSON.stringify(data)).length <= limit);
    return data;
  }

  function encode(bytes) {
    let str = "";
    for (let i = 0; i < bytes.length; i += 8192)
      str += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(str);
  }
  function decode(str) {
    requireValid(typeof str === "string" && str.length <= 23 * 1024 * 1024);
    const raw = atob(str);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }
  function newPassphrase(value, confirm) {
    if ([...value.trim()].length < 14 || value.length > 256)
      throw Error("Use a passphrase of 14 to 256 characters.");
    if (value !== confirm) throw Error("Passphrases do not match.");
  }
  async function derive(value, salt) {
    const bytes = decode(salt);
    requireValid(bytes.length === 16);
    const base = await crypto.subtle.importKey("raw", encoder.encode(value), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: bytes },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
    );
  }
  const randomSalt = () => encode(crypto.getRandomValues(new Uint8Array(16)));
  const params = (iv, rev) => ({
    name: "AES-GCM", iv,
    additionalData: encoder.encode("DAYFLOW/v2/" + (rev === 0 ? "export" : "browser/" + rev)),
  });
  async function seal(key, salt, rev, data) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = encoder.encode(JSON.stringify(validate(data)));
    const ciphertext = await crypto.subtle.encrypt(params(iv, rev), key, bytes);
    return { format: "DAYFLOW-2", rev, salt, iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
  }
  async function unseal(key, record) {
    fields(record, "format rev salt iv ciphertext");
    requireValid(record.format === "DAYFLOW-2" && Number.isSafeInteger(record.rev) && record.rev >= 0);
    const iv = decode(record.iv), bytes = decode(record.ciphertext);
    requireValid(iv.length === 12 && bytes.length >= 16 && bytes.length <= limit + 16);
    let plain;
    try {
      plain = await crypto.subtle.decrypt(params(iv, record.rev), key, bytes);
    } catch {
      throw Error("Incorrect passphrase or damaged data.");
    }
    return validate(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain)));
  }

  // Complete Web Crypto before starting the short read/compare/write transaction.
  function transaction(next, expected) {
    return new Promise((resolve, reject) => {
      const tx = storage.transaction("workspace", next ? "readwrite" : "readonly");
      const store = tx.objectStore("workspace");
      const get = store.get("daily");
      tx.onabort = () => reject(Error("Workspace changed or storage unavailable. Reload before editing."));
      tx.oncomplete = () => resolve(get.result);
      get.onsuccess = () => {
        if (!next) return;
        const old = get.result;
        if (old?.rev !== expected?.rev || old?.salt !== expected?.salt ||
            old?.format !== expected?.format || (old === undefined) !== (expected === undefined))
          return tx.abort();
        store.put(next, "daily");
      };
    });
  }
  function mode(record) {
    if (record === undefined) return "new";
    requireValid(object(record) && Number.isSafeInteger(record.rev) && record.rev >= 0);
    if (record.format === "DAYFLOW-2" && record.rev > 0) return "unlock";
    fields(record, "rev data");
    return "migrate";
  }
  async function prepare() {
    if (!globalThis.crypto?.subtle) throw Error("Open DAYFLOW over HTTPS or loopback.");
    storage = await new Promise((resolve, reject) => {
      const req = indexedDB.open("DAYFLOW-APP", 2);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("workspace"))
          req.result.createObjectStore("workspace");
      };
      req.onsuccess = () => resolve(req.result);
      req.onblocked = () => reject(Error("Close older DAYFLOW tabs and reload."));
      req.onerror = () => reject(Error("Browser storage unavailable. Do not clear site data."));
    });
    storage.onversionchange = () => storage.close();
    return mode(await transaction());
  }
  async function unlock(value, expectedMode, empty) {
    const record = await transaction();
    if (mode(record) !== expectedMode) throw Error("Workspace changed. Reload DAYFLOW.");
    const creating = expectedMode !== "unlock";
    const nextSalt = creating ? randomSalt() : record.salt;
    const key = await derive(value, nextSalt);
    const data = creating ? validate(record ? record.data : empty()) : await unseal(key, record);
    const rev = creating ? (record?.rev ?? 0) + 1 : record.rev;
    if (creating) {
      const encrypted = await seal(key, nextSalt, rev, data);
      await unseal(key, encrypted);
      await transaction(encrypted, record);
    }
    sessionKey = key;
    salt = nextSalt;
    revision = rev;
    return data;
  }
  async function save(data) {
    const old = { format: "DAYFLOW-2", salt, rev: revision };
    const next = await seal(sessionKey, salt, revision + 1, data);
    await transaction(next, old);
    revision = next.rev;
    return data;
  }
  function lock() {
    sessionKey = salt = revision = undefined;
  }
  async function pack(value, data) {
    const salt = randomSalt();
    return seal(await derive(value, salt), salt, 0, data);
  }
  async function unpack(value, record) {
    requireValid(record.rev === 0 && record.format === "DAYFLOW-2");
    return unseal(await derive(value, record.salt), record);
  }
  return { prepare, unlock, save, lock, validate, newPassphrase, pack, unpack };
})();
