(() => {
  "use strict";

  const keys = ["recipientGroups", "recipientNames"];
  let loadedVersion;

  function namesFrom(text) {
    const names = text.split(/\r\n?|\n/).map(line => line.trim().normalize("NFC"));
    return [...new Set(names.filter(Boolean))];
  }

  function versionOf(stored) {
    return JSON.stringify(stored.recipientGroups === undefined
      ? { recipientNames: stored.recipientNames }
      : { recipientGroups: stored.recipientGroups });
  }

  async function load() {
    const stored = await chrome.storage.local.get(keys);
    loadedVersion = versionOf(stored);
    const { recipientGroups, recipientNames } = stored;
    // Read the old list as a group until the first explicit save.
    const list = recipientGroups === undefined && recipientNames !== undefined
      ? [{ id: "default", name: "기본 그룹", recipientNames }]
      : recipientGroups;
    if (!Array.isArray(list)) return { groups: [], needsRepair: list !== undefined };

    const groups = [];
    const ids = new Set();
    let needsRepair = false;
    for (const group of list) {
      if (!group || typeof group.id !== "string" || !group.id || ids.has(group.id) ||
          typeof group.name !== "string" || !group.name.trim()) {
        needsRepair = true;
        continue;
      }
      ids.add(group.id);
      const entries = Array.isArray(group.recipientNames) ? group.recipientNames : [];
      const names = namesFrom(entries.filter(name => typeof name === "string").join("\n"));
      if (JSON.stringify(names) !== JSON.stringify(group.recipientNames)) needsRepair = true;
      groups.push({ id: group.id, name: group.name.trim().normalize("NFC"), recipientNames: names });
    }
    return { groups, needsRepair };
  }

  async function save(groups) {
    // Popup windows share one list. Compare and write under the same extension-origin lock.
    await navigator.locks.request("auto-dm-selector-groups", async () => {
      const current = await chrome.storage.local.get(keys);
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
