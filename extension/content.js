(() => {
  "use strict";

  const shareIcon = [
    'svg[aria-label="공유하기"]', 'svg[aria-label="공유"]',
    'svg[aria-label="Share"]', 'svg[aria-label="Share post"]', 'svg[aria-label="Share reel"]'
  ].join(",");
  const shareDialog = '[role="dialog"][aria-modal="true"]:is([aria-label="공유"],[aria-label="Share"])';
  const tileSelector = 'div[role="button"][tabindex="0"]';
  const checkIcon = [
    'svg[aria-label="속이 채워진 체크 표시 아이콘"]',
    'svg[aria-label="Filled checkmark icon" i]', 'svg[aria-label="Filled check mark icon" i]'
  ].join(",");
  const triggers = new Map();
  let shareSlots = new Set();
  let busy = false;

  const visible = el => el.isConnected && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility === "visible";
  const normalize = text => text.trim().normalize("NFC");
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function waitFor(read, signal, timeout = 7000) {
    const until = performance.now() + timeout;
    while (!signal.aborted && performance.now() < until) {
      const result = read();
      if (result) return result;
      await sleep(80);
    }
    return null;
  }

  function openDialogs() {
    return [...document.querySelectorAll(shareDialog)].filter(visible);
  }

  function emptySearch(dialog) {
    const inputs = dialog.querySelectorAll('input[name="queryBox"]');
    return inputs.length === 1 && inputs[0].value === "";
  }

  function nameInTile(tile) {
    const labels = tile.querySelectorAll('span[dir="auto"] > span:only-child');
    if (labels.length !== 1 || labels[0].closest(tileSelector) !== tile) return "";
    // A recipient has separate avatar and label regions in the first card wrapper.
    const card = tile.firstElementChild;
    if (card?.tagName !== "DIV" || !card.firstElementChild?.querySelector("img") ||
        !card.children[1]?.contains(labels[0])) return "";
    return normalize(labels[0].textContent);
  }

  function recipientsIn(dialog) {
    if (!visible(dialog) || !emptySearch(dialog) || dialog.querySelector('[aria-busy="true"],[role="progressbar"]')) return null;
    const parents = new Set();
    for (const tile of dialog.querySelectorAll(tileSelector)) {
      if (visible(tile) && nameInTile(tile)) parents.add(tile.parentElement);
    }
    const grids = [];
    for (const parent of parents) {
      const children = [...parent.children].filter(visible);
      if (!children.length || !children.every(el => el.matches(tileSelector))) continue;
      const entries = children.map(tile => ({ tile, name: nameInTile(tile) }));
      if (entries.every(entry => entry.name)) grids.push({ parent, entries });
    }
    return grids.length === 1 ? grids[0] : null;
  }

  function selection(tile) {
    if (tile.matches('[aria-pressed="true"],[aria-selected="true"],[aria-checked="true"]') ||
        tile.querySelector(checkIcon)) return "selected";
    if (tile.matches('[aria-disabled="true"],[disabled]') || tile.querySelector("svg")) return "unknown";
    return "clear";
  }

  function status(dialog, grid, message, skipped = []) {
    const previous = dialog.querySelector('[data-autoinsta-status]');
    if (previous) previous.remove();
    const notice = document.createElement("div");
    notice.dataset.autoinstaStatus = "";
    notice.setAttribute("role", "status");
    const title = document.createElement("strong");
    title.textContent = message;
    notice.append(title);
    if (skipped.length) {
      const list = document.createElement("ul");
      for (const reason of skipped) {
        const item = document.createElement("li");
        item.textContent = reason;
        list.append(item);
      }
      notice.append(list);
    }
    if (grid?.isConnected && dialog.contains(grid)) grid.before(notice);
    else dialog.prepend(notice);
  }

  function buttonMessage(button, message) {
    const previous = button.parentElement?.querySelector('[data-autoinsta-error]');
    previous?.remove();
    const hint = document.createElement("span");
    hint.dataset.autoinstaError = "";
    hint.setAttribute("role", "status");
    hint.textContent = message;
    button.after(hint);
    setTimeout(() => hint.remove(), 6500);
  }

  async function prepare(native, button) {
    if (busy || !visible(native) || openDialogs().length) return;
    busy = true;
    button.setAttribute("aria-busy", "true");
    const controller = new AbortController();
    const { signal } = controller;
    const interrupt = event => { if (event.isTrusted) controller.abort(); };
    for (const type of ["pointerdown", "keydown", "input"]) {
      document.addEventListener(type, interrupt, { capture: true, signal });
    }
    let dialog;
    try {
      const { recipientNames } = await chrome.storage.local.get("recipientNames");
      const names = Array.isArray(recipientNames)
        ? [...new Set(recipientNames.filter(name => typeof name === "string").map(normalize).filter(Boolean))]
        : [];
      const anchor = placementAnchor(native);
      if (signal.aborted || !visible(native) || triggers.get(native) !== button ||
          !anchor || button.previousElementSibling !== anchor ||
          native.querySelector(shareIcon)?.closest('button, [role="button"]') !== native || openDialogs().length) return;
      native.click();
      dialog = await waitFor(() => {
        const dialogs = openDialogs();
        return dialogs.length === 1 && dialogs[0];
      }, signal);
      if (!dialog) {
        if (!signal.aborted) buttonMessage(button, "공유창을 확인하지 못했습니다.");
        return;
      }
      if (!names.length) {
        status(dialog, null, "확장 팝업에 이름을 먼저 저장하세요.");
        return;
      }

      // Let Instagram finish mounting its initial suggestions before counting names.
      let lastSignature, stableSince;
      const initial = await waitFor(() => {
        if (!visible(dialog) || !emptySearch(dialog) && dialog.querySelector('input[name="queryBox"]')) {
          controller.abort();
          return null;
        }
        const grid = recipientsIn(dialog);
        if (!grid) { lastSignature = undefined; return null; }
        const signature = JSON.stringify(grid.entries.map(entry => entry.name));
        if (signature !== lastSignature) {
          lastSignature = signature;
          stableSince = performance.now();
        }
        return performance.now() - stableSince >= 400 && grid;
      }, signal);
      if (!initial) {
        if (!signal.aborted && visible(dialog)) status(dialog, null, "수신자 목록을 읽지 못했습니다.");
        return;
      }

      const skipped = [];
      let selected = 0;
      const available = () => !signal.aborted && visible(dialog) && emptySearch(dialog) &&
        openDialogs().length === 1 && button.isConnected && native.isConnected;
      for (const name of names) {
        if (!available()) return;
        const matches = initial.entries.filter(entry => entry.name === name);
        if (matches.length !== 1) {
          skipped.push(name + (matches.length ? " · 같은 이름이 여러 개" : " · 공유창에 없음"));
          continue;
        }
        // React can replace/reorder cards after every click. Resolve the live card each time.
        const live = recipientsIn(dialog);
        if (!live) { status(dialog, null, "목록이 바뀌었습니다. 선택을 확인하세요.", skipped); return; }
        const current = live.entries.filter(entry => entry.name === name);
        if (current.length !== 1) {
          skipped.push(name + (current.length ? " · 같은 이름이 여러 개" : " · 공유창에 없음"));
          continue;
        }
        const tile = current[0].tile;
        const state = selection(tile);
        if (state === "unknown") { skipped.push(name + " · 선택 확인 필요"); continue; }
        if (state === "clear") {
          tile.click();
          const checked = await waitFor(() => {
            if (!available()) { controller.abort(); return null; }
            const updated = recipientsIn(dialog)?.entries.filter(entry => entry.name === name);
            return updated?.length === 1 && selection(updated[0].tile) === "selected";
          }, signal, 1800);
          if (!checked) {
            if (available()) status(dialog, recipientsIn(dialog)?.parent, "선택 중단 · " + name + " 확인 필요", skipped);
            return;
          }
        }
        selected++;
      }
      if (available()) status(dialog, recipientsIn(dialog)?.parent, "미리 선택 " + selected + "개", skipped);
    } catch {
      if (!signal.aborted) {
        if (dialog && visible(dialog)) status(dialog, null, "선택이 중단됐습니다. 수신자를 확인하세요.");
        else buttonMessage(button, "인스타그램 탭을 새로고침해 주세요.");
      }
    } finally {
      controller.abort();
      busy = false;
      button.removeAttribute("aria-busy");
    }
  }

  function recipientIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const outline = document.createElementNS(ns, "path");
    outline.setAttribute("d", "M13 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM2.5 20v-1c0-3.2 3.1-5.4 7-5.4s7 2.2 7 5.4v1M16 4.3a3.4 3.4 0 0 1 0 6.5M18.3 14.1c2 .9 3.2 2.6 3.2 4.9v1");
    svg.append(outline);
    return svg;
  }

  function shareCountAfter(native) {
    let next = native.nextElementSibling;
    while (next?.matches("[data-autoinsta-trigger], [data-autoinsta-error]")) next = next.nextElementSibling;
    if (!next?.matches('[role="button"], button, span') || next.querySelector("svg")) return null;
    return /^\p{Nd}[\p{Nd}\s.,٫٬]*(?:[kmb천만억조])?\+?(?:\s*회)?$/iu.test(next.textContent.trim()) ? next : null;
  }

  function placementAnchor(native) {
    if (native.closest('nav, header, [role="navigation"], a[href^="/direct/"], ' + shareDialog)) return null;
    const slot = native.parentElement;
    const rail = slot?.parentElement;
    const row = rail?.parentElement;
    // Scope the controls to this video's row, including when several reels are preloaded.
    if (row && rail.closest('main, [role="main"]')) {
      const railLayout = getComputedStyle(rail);
      const rowLayout = getComputedStyle(row);
      if (railLayout.display.includes("flex") && railLayout.flexDirection === "column" &&
          rowLayout.display.includes("flex") && rowLayout.flexDirection.startsWith("row") &&
          [...row.children].some(sibling => sibling !== rail && (sibling.matches("video") || sibling.querySelector("video")))) {
        return slot;
      }
    }
    const postActions = native.closest('section, [role="toolbar"]');
    if (postActions && (native.closest("article") || (/^\/p\//.test(location.pathname) &&
        postActions.closest('main, [role="main"], [role="dialog"]') &&
        postActions.querySelector('svg:is([aria-label="저장"], [aria-label="Save"], [aria-label="좋아요"], [aria-label="Like"])')))) {
      return shareCountAfter(native) ?? native;
    }
    return null;
  }

  function syncButtons() {
    const controls = new Map();
    const slots = new Set();
    for (const icon of document.querySelectorAll(shareIcon)) {
      const native = icon.closest('button, [role="button"]');
      const anchor = native && placementAnchor(native);
      if (anchor) controls.set(native, anchor);
    }
    for (const [native, button] of triggers) {
      if (controls.has(native)) continue;
      button.remove();
      triggers.delete(native);
    }
    for (const [native, anchor] of controls) {
      slots.add(anchor.parentElement);
      let button = triggers.get(native);
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.dataset.autoinstaTrigger = "";
        button.append(recipientIcon());
        button.title = "저장한 수신자 미리 선택";
        button.setAttribute("aria-label", button.title);
        button.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          void prepare(native, button);
        });
        triggers.set(native, button);
      }
      if (anchor.nextElementSibling !== button) anchor.after(button);
      const inReelRail = anchor === native.parentElement;
      button.toggleAttribute("data-autoinsta-reel", inReelRail);
      if (inReelRail) {
        // Match the vertical spacing of the adjacent action, including rails with CSS gap.
        const peer = button.nextElementSibling ?? anchor;
        const style = getComputedStyle(peer);
        button.style.marginBlock = style.marginBlockStart + " " + style.marginBlockEnd;
      } else {
        button.style.removeProperty("margin-block");
      }
    }
    shareSlots = slots;
  }

  let syncTimer;
  function scheduleSync() {
    if (syncTimer) return;
    syncTimer = setTimeout(() => { syncTimer = null; syncButtons(); }, 16);
  }
  const watchedElements = shareIcon + ",video,[data-autoinsta-trigger]";
  const relevantNode = node => node.nodeType === Node.ELEMENT_NODE &&
    (node.matches(watchedElements) || node.querySelector(watchedElements));
  function insideShareSlot(node) {
    for (let el = node; el; el = el.parentElement) if (shareSlots.has(el)) return true;
    return false;
  }
  new MutationObserver(records => {
    if (records.some(record => record.type === "attributes" || insideShareSlot(record.target) ||
      [...record.addedNodes, ...record.removedNodes].some(relevantNode))) scheduleSync();
  }).observe(document.documentElement, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["aria-label"] });
  window.addEventListener("popstate", scheduleSync);
  window.addEventListener("resize", scheduleSync);
  syncButtons();
})();
