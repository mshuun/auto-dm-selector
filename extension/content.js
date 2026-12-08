(() => {
  "use strict";

  const shareIcon = [
    'svg[aria-label="공유하기"]', 'svg[aria-label="공유"]',
    'svg[aria-label="Share"]', 'svg[aria-label="Share post"]', 'svg[aria-label="Share reel"]'
  ].join(",");
  const shareDialog = '[role="dialog"][aria-modal="true"]:is([aria-label="공유"],[aria-label="Share"])';
  const modalSelector = 'dialog:modal, [aria-modal="true"]:is([role="dialog"], [role="alertdialog"])';
  const postActionIcon = 'svg:is([aria-label="저장"], [aria-label="Save"], [aria-label="좋아요"], [aria-label="Like"])';
  const tileSelector = 'div[role="button"][tabindex="0"]';
  const buttonSelector = 'button, [role="button"]';
  const searchSelector = 'input[name="queryBox"]';
  const checkSelection = "현재 체크된 수신자를 확인하세요.";
  const checkIcon = [
    'svg[aria-label="속이 채워진 체크 표시 아이콘"]',
    'svg[aria-label="Filled checkmark icon" i]', 'svg[aria-label="Filled check mark icon" i]'
  ].join(",");
  const triggers = new Map();
  const shareSlots = new Set();
  let busy = false;

  const visible = el => el.isConnected && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility === "visible";
  const normalize = text => text.trim().normalize("NFC");
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function waitFor(read, controller, isValid, timeout = 7000) {
    const until = performance.now() + timeout;
    while (!controller.signal.aborted && performance.now() < until) {
      if (!isValid()) {
        controller.abort(checkSelection);
        return null;
      }
      const result = read();
      if (result) return result;
      await sleep(80);
    }
    return null;
  }

  function isExposed(element) {
    return visible(element) && !element.closest('[inert], [hidden], [aria-hidden="true"]');
  }

  function hasVisibleArea(element) {
    const { width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0 && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }

  function canInteractWith(element, sourceDialogs = []) {
    if (!isExposed(element)) return false;
    for (const modal of document.querySelectorAll(modalSelector)) {
      if (modal.contains(element)) continue;
      if (modal.matches("dialog:modal")) return false;
      if (!sourceDialogs.includes(modal) && isExposed(modal)) return false;
    }
    return true;
  }

  function openDialogs() {
    return [...document.querySelectorAll(shareDialog)].filter(isExposed);
  }

  function emptySearch(dialog) {
    const inputs = dialog.querySelectorAll(searchSelector);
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

  function readGrid(parent) {
    const names = [];
    const tilesByName = new Map();
    for (const tile of parent.children) {
      if (!isExposed(tile)) continue;
      if (!tile.matches(tileSelector)) return null;
      if (!hasVisibleArea(tile)) continue;
      const name = nameInTile(tile);
      if (!name) return null;
      names.push(name);
      // A null tile marks a duplicate name. A missing key means the name was absent.
      tilesByName.set(name, tilesByName.has(name) ? null : tile);
    }
    return names.length ? { parent, names, tilesByName } : null;
  }

  function recipientsIn(dialog) {
    if (!visible(dialog) || !emptySearch(dialog) || dialog.querySelector('[aria-busy="true"],[role="progressbar"]')) return null;
    const parents = new Set(Array.from(dialog.querySelectorAll(tileSelector), tile => tile.parentElement));
    let grid = null;
    for (const parent of parents) {
      const candidate = readGrid(parent);
      if (!candidate) continue;
      if (grid) return null;
      grid = candidate;
    }
    return grid;
  }

  function selection(tile) {
    if (tile.matches('[aria-pressed="mixed"],[aria-checked="mixed"]')) return "unknown";
    const icons = [...tile.querySelectorAll("svg")].filter(hasVisibleArea);
    if (tile.matches('[aria-pressed="true"],[aria-selected="true"],[aria-checked="true"]') ||
        icons.some(icon => icon.matches(checkIcon))) {
      return tile.matches('[aria-pressed="false"],[aria-selected="false"],[aria-checked="false"]') ? "unknown" : "selected";
    }
    if (tile.matches('[aria-disabled="true"],[disabled]') || icons.length) return "unknown";
    return "clear";
  }

  let removeLastStatus;

  function createStatus(dialog) {
    const panel = document.createElement("div");
    panel.dataset.autoinstaStatus = "";
    const icon = document.createElement("span");
    icon.className = "autoinsta-state-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.append(recipientIcon());
    const copy = document.createElement("div");
    copy.setAttribute("role", "status");
    copy.setAttribute("aria-atomic", "true");
    const title = document.createElement("strong");
    title.className = "autoinsta-state-title";
    const detail = document.createElement("span");
    detail.className = "autoinsta-state-detail";
    copy.append(title, detail);
    const bar = document.createElement("div");
    bar.className = "autoinsta-progress";
    bar.setAttribute("aria-hidden", "true");
    bar.hidden = true;
    const fill = document.createElement("span");
    bar.append(fill);
    panel.append(icon, copy, bar);

    const url = location.href;
    const remove = () => {
      observer.disconnect();
      window.removeEventListener("popstate", checkLocation);
      window.removeEventListener("pagehide", remove);
      panel.remove();
      if (removeLastStatus === remove) removeLastStatus = null;
    };
    const checkLocation = () => {
      if (location.href !== url || !dialog.matches(shareDialog) || !isExposed(dialog)) remove();
    };
    const observer = new MutationObserver(checkLocation);
    for (let node = dialog; node; node = node.parentElement) {
      observer.observe(node, { childList: true,
        attributeFilter: ["style", "class", "role", "aria-hidden", "aria-label", "aria-modal", "hidden", "inert"] });
    }
    window.addEventListener("popstate", checkLocation);
    window.addEventListener("pagehide", remove);
    removeLastStatus = remove;

    function place(grid) {
      // The search row sits directly above Instagram's scrolling list.
      const input = dialog.querySelector(searchSelector);
      for (let row = input; row && row !== dialog; row = row.parentElement) {
        let next = row.nextElementSibling;
        if (next === panel) next = panel.nextElementSibling;
        if (next && (!grid || next.contains(grid)) && /^(auto|scroll|overlay)$/.test(getComputedStyle(next).overflowY)) {
          if (next.previousElementSibling !== panel) next.before(panel);
          return;
        }
      }
      if (grid?.isConnected && grid !== dialog && dialog.contains(grid)) {
        if (grid.previousElementSibling !== panel) grid.before(panel);
      } else if (!dialog.contains(panel)) dialog.append(panel);
    }

    function show(state, heading, text, { processed, total, skipped = [] } = {}) {
      panel.dataset.state = state;
      title.textContent = heading;
      detail.textContent = text;
      bar.hidden = state !== "working" || !total;
      if (!bar.hidden) fill.style.width = `${processed / total * 100}%`;
      if (skipped.length) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = `건너뛴 이유 (${skipped.length}명)`;
        const list = document.createElement("ul");
        for (const reason of skipped) {
          const item = document.createElement("li");
          item.textContent = reason;
          list.append(item);
        }
        details.append(summary, list);
        panel.append(details);
      }
    }
    return { place, show, remove };
  }

  function buttonMessage(message) {
    document.querySelector("[data-autoinsta-error]")?.remove();
    const hint = document.createElement("span");
    hint.dataset.autoinstaError = "";
    hint.setAttribute("role", "status");
    hint.textContent = message;
    document.body.append(hint);
    setTimeout(() => hint.remove(), 6500);
  }

  function setButtonLabel(button, label) {
    button.title = label;
    button.setAttribute("aria-label", label);
  }

  function isCurrentDialog(dialog, url, sourceDialogs) {
    if (location.href !== url || !canInteractWith(dialog, sourceDialogs)) return false;
    const dialogs = openDialogs();
    return dialogs.length === 1 && dialogs[0] === dialog;
  }

  function waitForStableGrid(dialog, view, current, controller) {
    let previousSignature;
    let stableSince;
    const validSearch = () => current() && (!dialog.querySelector(searchSelector) || emptySearch(dialog));
    return waitFor(() => {
      const grid = recipientsIn(dialog);
      view.place(grid?.parent);
      if (!grid) {
        previousSignature = undefined;
        return null;
      }
      // Wait for the same names in the same order for at least 400 ms.
      const signature = JSON.stringify(grid.names);
      if (signature !== previousSignature) {
        previousSignature = signature;
        stableSince = performance.now();
      }
      return performance.now() - stableSince >= 400 && grid;
    }, controller, validSearch);
  }

  function isCheckedIn(grid, name) {
    const tile = grid?.tilesByName.get(name);
    return tile && selection(tile) === "selected";
  }

  function showResult(view, grid, attempted, skipped) {
    let confirmed = 0;
    for (const name of attempted) {
      if (isCheckedIn(grid, name)) confirmed++;
      else skipped.push(`${name} · 선택 확인 필요`);
    }

    view.place(grid.parent);
    const text = `미리 선택 ${confirmed}명 · 건너뜀 ${skipped.length}명`;
    if (!confirmed) view.show("empty", "미리 선택한 수신자가 없어요", text, { skipped });
    else if (skipped.length) view.show("partial", "일부 수신자를 선택했어요", text, { skipped });
    else view.show("success", "수신자 선택 완료", text);
  }

  async function selectRecipients(dialog, names, controller, controlsConnected, current) {
    const view = createStatus(dialog);
    const { signal } = controller;
    const available = () => !signal.aborted && current() && emptySearch(dialog) && controlsConnected();
    const total = names.length;
    const attempted = [];
    const skipped = [];
    const listChanged = "목록이 바뀌었습니다. 체크된 수신자를 확인하세요.";

    function progress() {
      const processed = attempted.length + skipped.length;
      const text = `전체 ${total}명 중 ${processed}명 확인 · 선택 ${attempted.length}명 · 건너뜀 ${skipped.length}명`;
      view.show("working", "수신자 선택 중", text, { processed, total });
    }

    function stop(reason = checkSelection) {
      if (!current()) {
        view.remove();
        return;
      }
      const grid = attempted.length ? recipientsIn(dialog) : null;
      const confirmed = attempted.filter(name => isCheckedIn(grid, name)).length;
      const count = attempted.length && !grid ? "현재 선택 수 확인 불가" : `확인된 선택 ${confirmed}명`;
      const remaining = total - confirmed - skipped.length;
      const text = `${count} · 건너뜀 ${skipped.length}명 · 미확인 ${remaining}명. ${signal.reason ?? reason}`;
      view.place();
      view.show("stopped", "미리 선택 중단", text, { skipped });
    }

    try {
      view.place();
      if (!total) {
        view.show("empty", "저장된 수신자가 없어요", "확장 팝업에서 수신자 이름을 먼저 저장하세요.");
        return;
      }
      view.show("working", "수신자 목록 확인 중", `저장한 ${total}명과 공유창의 후보를 대조하고 있어요.`);
      const initial = await waitForStableGrid(dialog, view, current, controller);
      if (!initial) return stop("수신자 목록을 읽지 못했습니다. 공유창에서 직접 선택하세요.");

      progress();
      for (const name of names) {
        if (!available()) return stop();
        let grid = initial;
        if (initial.tilesByName.get(name)) {
          // Instagram can replace or reorder cards after each click.
          grid = recipientsIn(dialog);
          if (!grid) return stop(listChanged);
          view.place(grid.parent);
        }

        const tile = grid.tilesByName.get(name);
        const state = tile && selection(tile);
        if (tile === null) {
          skipped.push(`${name} · 같은 이름이 여러 개`);
        } else if (!tile) {
          const reason = grid === initial ? "처음 확인한 목록에 없음" : "공유창에 없음";
          skipped.push(`${name} · ${reason}`);
        } else if (state === "unknown") {
          skipped.push(`${name} · 선택 확인 필요`);
        } else {
          attempted.push(name);
          if (state === "clear") {
            tile.click();
            const checked = await waitFor(() => isCheckedIn(recipientsIn(dialog), name), controller, available, 1800);
            if (!checked) return stop(`${name} · 선택 확인 필요. 현재 체크 상태를 확인하세요.`);
          }
        }
        progress();
      }
      if (!available()) return stop();
      const finalGrid = recipientsIn(dialog);
      if (!finalGrid) return stop(listChanged);
      showResult(view, finalGrid, attempted, skipped);
    } catch {
      stop("수신자를 확인하고 필요하면 인스타그램 탭을 새로고침하세요.");
    }
  }

  async function prepare(native, button) {
    const canOpen = () => canInteractWith(native) && !openDialogs().length;
    if (busy || !canOpen()) return;
    removeLastStatus?.();
    busy = true;
    const oldTitle = button.title;
    setButtonLabel(button, "수신자 미리 선택 준비 중");
    button.setAttribute("aria-busy", "true");

    const controller = new AbortController();
    const { signal } = controller;
    const url = location.href;
    const controlsConnected = () => button.isConnected && native.isConnected;
    const canShowHint = () => !signal.aborted && location.href === url && canInteractWith(button) && !openDialogs().length;
    function interrupt(event) {
      if (event.isTrusted) controller.abort(`사용자 입력으로 작업을 멈췄습니다. ${checkSelection}`);
    }
    for (const type of ["pointerdown", "keydown", "input"]) {
      document.addEventListener(type, interrupt, { capture: true, signal });
    }
    try {
      const { recipientNames } = await chrome.storage.local.get("recipientNames");
      const names = Array.isArray(recipientNames)
        ? [...new Set(recipientNames.filter(name => typeof name === "string").map(normalize).filter(Boolean))]
        : [];
      const anchor = placementAnchor(native);
      if (signal.aborted || location.href !== url || !canOpen() || triggers.get(native) !== button ||
          !anchor || button.previousElementSibling !== anchor ||
          native.querySelector(shareIcon)?.closest(buttonSelector) !== native) return;
      // The new share dialog may be a portal sibling of the post-detail dialog.
      const sourceDialogs = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')]
        .filter(modal => modal.contains(native));
      native.click();
      const dialog = await waitFor(() => {
        const dialogs = openDialogs();
        return dialogs.length === 1 && dialogs[0];
      }, controller, () => location.href === url && controlsConnected());
      if (dialog) {
        const current = () => isCurrentDialog(dialog, url, sourceDialogs);
        if (current()) await selectRecipients(dialog, names, controller, controlsConnected, current);
      } else if (canShowHint()) {
        buttonMessage("공유 창을 확인하지 못했어요.");
      }
    } catch {
      if (canShowHint()) buttonMessage("인스타그램 탭을 새로고침해 주세요.");
    } finally {
      controller.abort();
      busy = false;
      button.removeAttribute("aria-busy");
      setButtonLabel(button, oldTitle);
    }
  }

  function recipientIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const outline = document.createElementNS(ns, "path");
    outline.setAttribute("d", [
      "M13.2 9a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 1 1 8.4 0Z",
      "M2.1 19c0-3.1 3-5.3 6.9-5.3s6.9 2.2 6.9 5.3",
      "M14.1 5.4a4.15 4.15 0 1 1 1.4 7.9",
      "M17.4 14.9c2.5 0 4.5 1.8 4.5 4.1"
    ].join(" "));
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
    if (native.closest(`nav, header, [role="navigation"], a[href^="/direct/"], ${shareDialog}`)) return null;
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
    if (!postActions) return null;
    const inPost = native.closest("article") || (location.pathname.startsWith("/p/") &&
      postActions.closest('main, [role="main"], [role="dialog"]') &&
      postActions.querySelector(postActionIcon));
    return inPost ? shareCountAfter(native) ?? native : null;
  }

  function triggerFor(native) {
    const existing = triggers.get(native);
    if (existing) return existing;

    const button = document.createElement("button");
    button.type = "button";
    button.dataset.autoinstaTrigger = "";
    setButtonLabel(button, "저장한 수신자 미리 선택");
    button.append(recipientIcon());
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.isTrusted) void prepare(native, button);
    });
    triggers.set(native, button);
    return button;
  }

  function syncButtons() {
    const controls = new Map();
    for (const icon of document.querySelectorAll(shareIcon)) {
      const native = icon.closest(buttonSelector);
      const anchor = native && placementAnchor(native);
      if (anchor) controls.set(native, { anchor, icon });
    }
    for (const [native, button] of triggers) {
      if (controls.has(native)) continue;
      button.remove();
      triggers.delete(native);
    }
    shareSlots.clear();
    for (const [native, { anchor, icon }] of controls) {
      shareSlots.add(anchor.parentElement);
      const button = triggerFor(native);
      if (anchor.nextElementSibling !== button) anchor.after(button);
      const inReelRail = anchor === native.parentElement;
      button.toggleAttribute("data-autoinsta-reel", inReelRail);
      // Reel overlays and feed actions can use different ink even on the same page.
      const iconStyle = getComputedStyle(icon);
      button.style.color = icon.hasAttribute("fill") && iconStyle.fill !== "none"
        ? iconStyle.fill : iconStyle.color;
      const { width, height } = icon.getBoundingClientRect();
      if (width && height) {
        button.style.setProperty("--autoinsta-icon-width", `${width}px`);
        button.style.setProperty("--autoinsta-icon-height", `${height}px`);
      }
      if (inReelRail) {
        // Match the vertical spacing of the adjacent action, including rails with CSS gap.
        const peer = button.nextElementSibling ?? anchor;
        button.style.marginBlock = getComputedStyle(peer).marginBlock;
      } else {
        button.style.removeProperty("margin-block");
      }
    }
  }

  let syncTimer;
  function scheduleSync() {
    if (syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = null;
      syncButtons();
    }, 16);
  }
  const watchedElements = `${shareIcon},${postActionIcon},video,[data-autoinsta-trigger]`;
  const relevantNode = node => node.nodeType === Node.ELEMENT_NODE &&
    (node.matches(watchedElements) || node.querySelector(watchedElements));
  function insideShareSlot(node) {
    for (let el = node; el; el = el.parentElement) {
      if (shareSlots.has(el)) return true;
    }
    return false;
  }
  new MutationObserver(records => {
    if (records.some(record => record.type === "attributes" || insideShareSlot(record.target) ||
      [...record.addedNodes, ...record.removedNodes].some(relevantNode))) scheduleSync();
  }).observe(document.documentElement, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["aria-label"] });
  window.addEventListener("popstate", scheduleSync);
  window.addEventListener("resize", scheduleSync);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleSync);
  const themeObserver = new MutationObserver(scheduleSync);
  for (const root of [document.documentElement, document.body]) {
    if (root) themeObserver.observe(root, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  }
  syncButtons();
})();
