(() => {
  "use strict";

  const groupKeys = ["recipientGroups", "recipientNames"];
  let loadedVersion;

  function namesFrom(text) {
    const names = text.split(/\r\n?|\n/).map(line => line.trim().normalize("NFC"));
    return [...new Set(names.filter(Boolean))];
  }

  function versionOf({ recipientGroups, recipientNames }) {
    return JSON.stringify(recipientGroups === undefined ? { recipientNames } : { recipientGroups });
  }

  function decodeGroups({ recipientGroups, recipientNames: legacyNames }) {
    let entries = recipientGroups;
    // Read the old list as a group until the first explicit save.
    if (entries === undefined && legacyNames !== undefined) {
      entries = [{ id: "default", name: "기본 그룹", recipientNames: legacyNames }];
    }
    if (!Array.isArray(entries)) return { groups: [], needsRepair: entries !== undefined };

    const groups = [];
    const ids = new Set();
    let needsRepair = false;
    for (const entry of entries) {
      const { id, name, recipientNames } = entry ?? {};
      const label = typeof name === "string" ? name.trim().normalize("NFC") : "";
      if (typeof id !== "string" || !id || ids.has(id) || !label) {
        needsRepair = true;
        continue;
      }
      ids.add(id);
      const storedNames = Array.isArray(recipientNames) ? recipientNames : [];
      const names = namesFrom(storedNames.filter(value => typeof value === "string").join("\n"));
      if (JSON.stringify(names) !== JSON.stringify(recipientNames)) needsRepair = true;
      groups.push({ id, name: label, recipientNames: names });
    }
    return { groups, needsRepair };
  }

  async function load() {
    const stored = await chrome.storage.local.get([...groupKeys, "autoSend"]);
    loadedVersion = versionOf(stored);
    return { ...decodeGroups(stored), autoSend: stored.autoSend === true };
  }

  async function save(groups) {
    // Popup windows share one list. Compare and write under the same extension-origin lock.
    await navigator.locks.request("auto-dm-selector-groups", async () => {
      const current = await chrome.storage.local.get(groupKeys);
      if (versionOf(current) !== loadedVersion) {
        const error = new Error("다른 창에서 그룹을 변경했어요. 팝업을 다시 열어 주세요.");
        error.name = "GroupConflictError";
        throw error;
      }
      const updated = { recipientGroups: groups };
      // Clear the old list in the same write so deleting a group leaves no legacy copy.
      if (current.recipientNames !== undefined) updated.recipientNames = [];
      await chrome.storage.local.set(updated);
      loadedVersion = versionOf(updated);
    });
  }

  globalThis.AutoDmGroups = { load, save, namesFrom };
})();
