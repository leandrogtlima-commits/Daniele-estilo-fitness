// Persistence adapter for the current browser demo. This interface can later
// be replaced by a server-backed repository without coupling the UI to storage.
(() => {
  const storageKey = "store-settings.v1";

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function merge(base, changes) {
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) return clone(base);
    const result = clone(base);
    Object.entries(changes).forEach(([key, value]) => {
      if (value && typeof value === "object" && !Array.isArray(value) && result[key] && typeof result[key] === "object") {
        result[key] = merge(result[key], value);
      } else if (Object.prototype.hasOwnProperty.call(result, key)) {
        result[key] = value;
      }
    });
    return result;
  }

  function load() {
    const defaults = window.STORE_CONFIG;
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? merge(defaults, JSON.parse(saved)) : clone(defaults);
    } catch (error) {
      return clone(defaults);
    }
  }

  function save(configuration) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(configuration));
      return { ok: true, configuration: load() };
    } catch (error) {
      return { ok: false, error };
    }
  }

  function reset() {
    try {
      localStorage.removeItem(storageKey);
      return { ok: true, configuration: clone(window.STORE_CONFIG) };
    } catch (error) {
      return { ok: false, error };
    }
  }

  window.StoreSettingsRepository = { load, save, reset, clone };
})();
