(() => {
  "use strict";

  const shareIconSelector = [
    'svg[aria-label="공유하기"]', 'svg[aria-label="공유"]', 'svg[aria-label="게시물 공유"]',
    'svg[aria-label="Share"]', 'svg[aria-label="Share post"]', 'svg[aria-label="Share reel"]'
  ].join(",");
  const ariaModalDialogSelector = '[role="dialog"][aria-modal="true"]';
  const shareDialogSelector = `${ariaModalDialogSelector}:is([aria-label="공유"],[aria-label="Share"])`;
  const modalSelector = 'dialog:modal, [aria-modal="true"]:is([role="dialog"], [role="alertdialog"])';
  const postActionIconSelector = 'svg:is([aria-label="저장"], [aria-label="Save"], [aria-label="좋아요"], [aria-label="Like"])';
  const recipientTileSelector = 'div[role="button"][tabindex="0"]';
  const recipientListSelector = '[role="listbox"][aria-multiselectable="true"]';
  const recipientOptionSelector = '[role="option"]';
  const recipientCheckboxSelector = 'input[type="checkbox"][name="IGDRecipientContactSearchResultCheckbox"][aria-label]';
  const buttonSelector = 'button, [role="button"]';
  const searchSelector = 'input[name="queryBox"]';
  const shareCommentSelector = 'input[name="shareCommentText"]';
  const sendLabel = /^(?:(?:(?<koreanCount>\d+)\s*명에게\s*)?(?<koreanSeparate>따로\s*)?보내기|Send(?<englishSeparate>\s+separately)?(?:\s+to\s+(?<englishCount>\d+)\s+(?:person|people|recipients?))?)$/i;
  const checkSelection = "현재 체크된 수신자를 확인하세요.";
  const checkIconSelector = [
    'svg[aria-label="속이 채워진 체크 표시 아이콘"]',
    'svg[aria-label="Filled checkmark icon" i]', 'svg[aria-label="Filled check mark icon" i]'
  ].join(",");
  const selectedRecipientSelector = [
    checkIconSelector,
    `${recipientTileSelector}:is([aria-pressed="true"],[aria-selected="true"],[aria-checked="true"])`,
    `${recipientOptionSelector}[aria-selected="true"]`,
    `${recipientCheckboxSelector}:checked`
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
    return [...document.querySelectorAll(shareDialogSelector)].filter(isExposed);
  }

  function emptySearch(dialog) {
    const inputs = dialog.querySelectorAll(searchSelector);
    return inputs.length === 1 && inputs[0].value === "";
  }

  function nameInTile(tile) {
    const labels = tile.querySelectorAll('span[dir="auto"] > span:only-child');
    if (labels.length !== 1 || labels[0].closest(recipientTileSelector) !== tile) return "";
    // A recipient has separate avatar and label regions in the first card wrapper.
    const card = tile.firstElementChild;
    if (card?.tagName !== "DIV" || !card.firstElementChild?.querySelector("img") ||
        !card.children[1]?.contains(labels[0])) return "";
    return normalize(labels[0].textContent);
  }

  function checkboxInOption(option) {
    const checkboxes = option.querySelectorAll(recipientCheckboxSelector);
    if (checkboxes.length !== 1 || checkboxes[0].closest(recipientOptionSelector) !== option) return null;
    return checkboxes[0];
  }

  function readGrid(parent) {
    const isList = parent.matches(recipientListSelector);
    const rowSelector = isList ? recipientOptionSelector : recipientTileSelector;
    const names = [];
    const recipientsByName = new Map();
    for (const tile of parent.children) {
      if (!isExposed(tile)) continue;
      if (!tile.matches(rowSelector)) return null;
      if (!hasVisibleArea(tile)) continue;
      const checkbox = isList ? checkboxInOption(tile) : null;
      const name = isList ? normalize(checkbox?.getAttribute("aria-label") ?? "") : nameInTile(tile);
      if (!name) return null;
      names.push(name);
      // A null entry marks a duplicate. A missing key means the name was absent.
      if (recipientsByName.has(name)) {
        recipientsByName.set(name, null);
        continue;
      }
      const avatar = tile.querySelector("img");
      const accountMarkers = JSON.stringify([
        checkbox?.getAttribute("value"),
        avatar?.getAttribute("src"),
        avatar?.getAttribute("srcset"),
        tile.querySelector("a[href]")?.getAttribute("href")
      ]);
      recipientsByName.set(name, { name, tile, accountMarkers });
    }
    return names.length ? { parent, rowSelector, names, recipientsByName } : null;
  }

  function recipientsIn(dialog) {
    if (!visible(dialog) || !emptySearch(dialog) || dialog.querySelector('[aria-busy="true"],[role="progressbar"]')) return null;
    const parents = new Set(dialog.querySelectorAll(recipientListSelector));
    for (const tile of dialog.querySelectorAll(recipientTileSelector)) parents.add(tile.parentElement);
    let grid = null;
    for (const parent of parents) {
      const candidate = readGrid(parent);
      if (!candidate) continue;
      if (grid) return null;
      grid = candidate;
    }
    return grid;
  }

  function checkboxSelection(option, requireAppState) {
    const checkbox = checkboxInOption(option);
    if (!checkbox || checkbox.indeterminate || checkbox.matches(':disabled,[aria-disabled="true"]') ||
        option.matches('[aria-disabled="true"]')) return "unknown";

    const checked = String(checkbox.checked);
    const states = [checkbox.getAttribute("aria-checked"), option.getAttribute("aria-selected")]
      .filter(state => state !== null);
    // Native clicks can change checked without changing Instagram's selection.
    if ((requireAppState && !states.length) || states.some(state => state !== checked)) return "unknown";
    return checkbox.checked ? "selected" : "clear";
  }

  function selectionState(tile, requireAppState = false) {
    if (tile.matches(recipientOptionSelector)) return checkboxSelection(tile, requireAppState);
    if (tile.matches('[aria-pressed="mixed"],[aria-checked="mixed"]')) return "unknown";
    const icons = [...tile.querySelectorAll("svg")].filter(hasVisibleArea);
    if (tile.matches('[aria-pressed="true"],[aria-selected="true"],[aria-checked="true"]') ||
        icons.some(icon => icon.matches(checkIconSelector))) {
      return tile.matches('[aria-pressed="false"],[aria-selected="false"],[aria-checked="false"]') ? "unknown" : "selected";
    }
    if (tile.matches('[aria-disabled="true"],[disabled]') || icons.length) return "unknown";
    return "clear";
  }

  let removeLastStatus;

  function createStatus(dialog, groupName) {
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
      if (location.href !== url || !dialog.matches(shareDialogSelector) || !isExposed(dialog)) remove();
    };
    const observer = new MutationObserver(checkLocation);
    for (let node = dialog; node; node = node.parentElement) {
      observer.observe(node, {
        childList: true,
        attributes: true,
        attributeFilter: ["style", "class", "role", "aria-hidden", "aria-label", "aria-modal", "hidden", "inert"]
      });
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
      title.textContent = `${groupName} · ${heading}`;
      detail.textContent = text;
      bar.hidden = state !== "working" || !total;
      if (!bar.hidden) fill.style.width = `${processed / total * 100}%`;
      if (!skipped.length) return;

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

  function onlyOpenShareDialog() {
    const dialogs = openDialogs();
    return dialogs.length === 1 ? dialogs[0] : null;
  }

  function isCurrentDialog(dialog, url, sourceDialogs) {
    return location.href === url && canInteractWith(dialog, sourceDialogs) && onlyOpenShareDialog() === dialog;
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

  function sameRecipient(original, current) {
    return original && current && original.tile === current.tile && original.accountMarkers === current.accountMarkers;
  }

  function isCheckedIn(grid, original, requireAppState = false) {
    const current = grid?.recipientsByName.get(original.name);
    return sameRecipient(original, current) && selectionState(current.tile, requireAppState) === "selected";
  }

  function groupSelectionMatches(grid, attempted, requireAppState = true) {
    if (!grid || !attempted.every(original => isCheckedIn(grid, original, requireAppState))) return false;
    const expected = new Set(attempted.map(recipient => recipient.tile));
    return [...grid.parent.children].every(tile => !tile.matches(grid.rowSelector) ||
      expected.has(tile) || selectionState(tile) === "clear");
  }

  function sendActionsIn(dialog, grid) {
    const actions = [];
    for (const button of dialog.querySelectorAll(buttonSelector)) {
      if (button.closest('dialog, [role="dialog"], [role="alertdialog"]') !== dialog ||
          grid.parent.contains(button) || !isExposed(button) || !hasVisibleArea(button)) continue;
      const labels = [button.getAttribute("aria-label"), button.innerText]
        .map(label => normalize(label ?? "").match(sendLabel)?.groups).filter(Boolean);
      if (labels.length) actions.push({ button, labels });
    }
    return actions;
  }

  function hasSelectionOutsideGrid(dialog, grid) {
    return [...dialog.querySelectorAll(selectedRecipientSelector)].some(marker => !grid.parent.contains(marker));
  }

  function rosterSignature(grid) {
    return JSON.stringify([...grid.names].sort());
  }

  function plainSendBaseline(dialog, grid) {
    // Instagram's grid opens without a composer or Send action when nobody is selected.
    if (grid?.rowSelector !== recipientTileSelector || dialog.querySelector(shareCommentSelector) ||
        sendActionsIn(dialog, grid).length || !groupSelectionMatches(grid, []) ||
        hasSelectionOutsideGrid(dialog, grid)) return null;
    return { parent: grid.parent, roster: rosterSignature(grid) };
  }

  function chipName(chip) {
    if (!isExposed(chip) || chip.children.length !== 2) return "";
    const [label, removeSlot] = chip.children;
    const remove = removeSlot.firstElementChild;
    if (!label.matches(buttonSelector) || !isExposed(label) || removeSlot.children.length !== 1 ||
        !remove?.matches(buttonSelector) || !isExposed(remove)) return "";

    const name = normalize(label.innerText || label.getAttribute("aria-label") || "");
    const removeLabels = [remove.getAttribute("aria-label")];
    for (const icon of remove.querySelectorAll('svg[aria-label], img[alt]')) {
      removeLabels.push(icon.getAttribute("aria-label") ?? icon.getAttribute("alt"));
    }
    const matches = removeLabels
      .map(value => normalize(value ?? "").match(/^(?:(.+?)\s*님\s*삭제|Remove\s+(.+))$/i))
      .filter(Boolean);
    return name && matches.length && matches.every(([, korean, english]) => normalize(korean ?? english) === name)
      ? name : "";
  }

  function selectedChipsMatch(dialog, grid, attempted) {
    const search = dialog.querySelector(searchSelector);
    const header = search?.parentElement;
    if (!header || header.contains(grid.parent) || !isExposed(search)) return false;

    // Each selected recipient is a chip beside the search input in the expanded dialog.
    const chips = [...header.children].filter(child => child !== search);
    if (chips.length !== attempted.length) return false;
    const expected = new Set(attempted.map(recipient => recipient.name));
    return chips.every(chip => expected.delete(chipName(chip))) && expected.size === 0;
  }

  function plainSendMatches(dialog, grid, attempted, baseline, labels) {
    const composers = dialog.querySelectorAll(shareCommentSelector);
    if (composers.length !== 1 || !isExposed(composers[0]) || composers[0].value !== "" ||
        hasSelectionOutsideGrid(dialog, grid) ||
        !labels.every(label => Boolean(label.koreanSeparate || label.englishSeparate) === (attempted.length > 1))) return false;

    if (grid.rowSelector === recipientOptionSelector) {
      return selectedChipsMatch(dialog, grid, attempted) && groupSelectionMatches(grid, attempted, false);
    }
    return baseline?.parent === grid.parent && baseline.roster === rosterSignature(grid) &&
      groupSelectionMatches(grid, attempted);
  }

  function sendButtonIn(dialog, grid, attempted, baseline) {
    const actions = sendActionsIn(dialog, grid);
    if (actions.length !== 1) return null;
    const [{ button, labels }] = actions;
    if (button.closest(':disabled, [disabled], [aria-disabled="true"]')) return null;

    const counts = labels.map(label => label.koreanCount ?? label.englishCount).filter(Boolean);
    const matches = counts.length
      ? counts.every(count => Number(count) === attempted.length) && groupSelectionMatches(grid, attempted)
      : plainSendMatches(dialog, grid, attempted, baseline, labels);
    return matches ? button : null;
  }

  function sameSavedGroup(group, groups) {
    const saved = groups.find(candidate => candidate.id === group.id);
    if (!saved || saved.name !== group.name) return false;

    const names = group.recipientNames;
    return saved.recipientNames.length === names.length &&
      saved.recipientNames.every((name, index) => name === names[index]);
  }

  async function sendToGroup(dialog, group, attempted, { controller, available, baseline }) {
    if (attempted.length !== group.recipientNames.length) return false;
    const ready = await waitFor(() => {
      const grid = recipientsIn(dialog);
      return grid && sendButtonIn(dialog, grid, attempted, baseline);
    }, controller, available, 1800);
    if (!ready) return false;

    const { groups, needsRepair, autoSend } = await globalThis.AutoDmGroups.load();
    if (!autoSend || needsRepair || !sameSavedGroup(group, groups) || !available()) return false;
    const grid = recipientsIn(dialog);
    if (!grid) return false;
    const button = sendButtonIn(dialog, grid, attempted, baseline);
    if (!button) return false;
    button.click();
    return true;
  }

  function showResult(view, grid, attempted, skipped, autoSend) {
    let confirmed = 0;
    for (const recipient of attempted) {
      if (isCheckedIn(grid, recipient)) confirmed++;
      else skipped.push(`${recipient.name} · 선택 확인 필요`);
    }

    view.place(grid.parent);
    let text = `미리 선택 ${confirmed}명 · 건너뜀 ${skipped.length}명`;
    if (autoSend) text += ". 자동 보내기를 건너뛰었어요.";
    if (!confirmed) view.show("empty", "미리 선택한 수신자가 없어요", text, { skipped });
    else if (skipped.length) view.show("partial", "일부 수신자를 선택했어요", text, { skipped });
    else view.show("success", "수신자 선택 완료", text);
  }

  async function selectRecipients(dialog, group, { controller, controlsConnected, current, autoSend, clickRecipient }) {
    const names = group.recipientNames;
    const view = createStatus(dialog, group.name);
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

    function skip(name, reason) {
      skipped.push(`${name} · ${reason}`);
      progress();
    }

    function stop(reason = checkSelection) {
      if (!current()) {
        view.remove();
        return;
      }
      const grid = attempted.length ? recipientsIn(dialog) : null;
      const confirmed = attempted.filter(recipient => isCheckedIn(grid, recipient)).length;
      const count = attempted.length && !grid ? "현재 선택 수 확인 불가" : `확인된 선택 ${confirmed}명`;
      const remaining = total - confirmed - skipped.length;
      const text = `${count} · 건너뜀 ${skipped.length}명 · 미확인 ${remaining}명. ${signal.reason ?? reason}`;
      view.place();
      view.show("stopped", "미리 선택 중단", text, { skipped });
    }

    try {
      view.place();
      if (!total) {
        view.show("empty", "그룹에 수신자가 없어요", "확장 팝업에서 이 그룹에 수신자 이름을 추가하세요.");
        return;
      }
      view.show("working", "수신자 목록 확인 중", `저장한 ${total}명과 공유창의 후보를 대조하고 있어요.`);
      const initial = await waitForStableGrid(dialog, view, current, controller);
      if (!initial) return stop("수신자 목록을 읽지 못했습니다. 공유창에서 직접 선택하세요.");

      const latest = await globalThis.AutoDmGroups.load();
      if (!available()) return stop();
      if (!sameSavedGroup(group, latest.groups)) return stop("저장된 그룹이 바뀌었어요. 공유창을 닫고 다시 시작하세요.");
      const shouldAutoSend = autoSend && latest.autoSend && !latest.needsRepair;
      const baseline = shouldAutoSend ? plainSendBaseline(dialog, recipientsIn(dialog)) : null;

      progress();
      for (const name of names) {
        if (!available()) return stop();
        const original = initial.recipientsByName.get(name);
        if (!original) {
          skip(name, original === null ? "같은 이름이 여러 개" : "처음 확인한 목록에 없음");
          continue;
        }

        const grid = recipientsIn(dialog);
        if (!grid) return stop(listChanged);
        view.place(grid.parent);

        const recipient = grid.recipientsByName.get(name);
        if (recipient === null) {
          skip(name, "같은 이름이 여러 개");
          continue;
        }
        if (!recipient) {
          skip(name, "공유창에 없음");
          continue;
        }
        if (!sameRecipient(original, recipient)) {
          skip(name, "처음 확인한 후보가 바뀜");
          continue;
        }

        const state = selectionState(recipient.tile);
        if (state === "unknown") {
          skip(name, "선택 확인 필요");
          continue;
        }
        attempted.push(recipient);
        if (state === "clear") {
          clickRecipient(recipient.tile);
          const checked = await waitFor(() => isCheckedIn(recipientsIn(dialog), recipient), controller, available, 1800);
          if (!checked) return stop(`${name} · 선택 확인 필요. 현재 체크 상태를 확인하세요.`);
        }
        progress();
      }
      if (!available()) return stop();
      let finalGrid = recipientsIn(dialog);
      if (!finalGrid) return stop(listChanged);
      if (shouldAutoSend && !skipped.length && groupSelectionMatches(finalGrid, attempted, false)) {
        view.show("working", "자동 보내기 준비 중", `선택한 수신자 ${total}명`);
        if (await sendToGroup(dialog, group, attempted, { controller, available, baseline })) {
          if (current()) view.show("success", "자동 보내기", "보내기 버튼을 눌렀어요.");
          return;
        }
        if (!available()) return stop();
        finalGrid = recipientsIn(dialog);
        if (!finalGrid) return stop(listChanged);
      }
      showResult(view, finalGrid, attempted, skipped, autoSend);
    } catch {
      stop("수신자를 확인하고 필요하면 인스타그램 탭을 새로고침하세요.");
    }
  }

  async function chooseGroup(picker, groups, signal, sourcePresent) {
    picker.dataset.autoinstaPicker = "";
    const title = document.createElement("h2");
    title.textContent = "수신자 그룹 선택";
    picker.setAttribute("aria-label", title.textContent);
    const list = document.createElement("div");
    list.className = "autoinsta-group-list";
    let chosen = null;
    for (const group of groups) {
      const option = document.createElement("button");
      option.type = "button";
      const label = document.createElement("span");
      label.textContent = group.name;
      const count = document.createElement("span");
      count.textContent = `${group.recipientNames.length}명`;
      option.append(label, " ", count);
      option.addEventListener("click", event => {
        if (!event.isTrusted) return;
        chosen = group;
        picker.close();
      });
      list.append(option);
    }
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "취소";
    const close = () => picker.close();
    cancel.addEventListener("click", close);
    picker.append(title, list, cancel);
    // Keep the page's shortcuts from acting on keyboard choices inside the picker.
    for (const type of ["keydown", "keyup", "click"]) {
      picker.addEventListener(type, event => event.stopPropagation());
    }
    const closed = new Promise(resolve => picker.addEventListener("close", resolve, { once: true }));
    const observer = new MutationObserver(() => {
      if (!sourcePresent() || !picker.isConnected) close();
    });
    document.body.append(picker);
    try {
      picker.showModal();
      observer.observe(document.documentElement, { childList: true, subtree: true });
      signal.addEventListener("abort", close);
      window.addEventListener("pagehide", close);
      window.addEventListener("popstate", close);
      await closed;
      return chosen;
    } finally {
      observer.disconnect();
      signal.removeEventListener("abort", close);
      window.removeEventListener("pagehide", close);
      window.removeEventListener("popstate", close);
      picker.remove();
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
    const sourcePresent = () => location.href === url && controlsConnected();
    const canShowHint = () => !signal.aborted && location.href === url && canInteractWith(button) && !openDialogs().length;
    let picker;
    let clickingCheckbox;
    function clickRecipient(tile) {
      clickingCheckbox = checkboxInOption(tile);
      try {
        (clickingCheckbox ?? tile).click();
      } finally {
        clickingCheckbox = null;
      }
    }
    function interrupt(event) {
      // Native checkbox activation can synchronously update another input in the same event.
      if (event.type === "input" && clickingCheckbox) return;
      if (event.isTrusted && !picker?.contains(event.target)) {
        controller.abort(`사용자 입력으로 작업을 멈췄습니다. ${checkSelection}`);
      }
    }
    function readyToOpen() {
      const anchor = placementAnchor(native);
      return !signal.aborted && location.href === url && canOpen() && triggers.get(native) === button &&
        anchor && button.previousElementSibling === anchor &&
        native.querySelector(shareIconSelector)?.closest(buttonSelector) === native;
    }
    for (const type of ["pointerdown", "keydown", "input"]) {
      document.addEventListener(type, interrupt, { capture: true, signal });
    }
    try {
      const { groups, autoSend } = await globalThis.AutoDmGroups.load();
      if (!readyToOpen()) return;
      let group = groups[0];
      if (!group) {
        buttonMessage("저장된 수신자 그룹이 없어요. 확장 팝업에서 그룹을 추가하세요.");
        return;
      }
      if (groups.length > 1) {
        picker = document.createElement("dialog");
        group = await chooseGroup(picker, groups, signal, sourcePresent);
        if (!group || !readyToOpen()) return;
        const latest = await globalThis.AutoDmGroups.load();
        if (!readyToOpen()) return;
        if (!sameSavedGroup(group, latest.groups)) {
          buttonMessage("저장된 그룹이 바뀌었어요. 두 사람 아이콘을 다시 눌러 주세요.");
          return;
        }
      }
      // The new share dialog may be a portal sibling of the post-detail dialog.
      const sourceDialogs = [...document.querySelectorAll(ariaModalDialogSelector)]
        .filter(modal => modal.contains(native));
      native.click();
      const dialog = await waitFor(onlyOpenShareDialog, controller, sourcePresent);
      if (!dialog) {
        if (canShowHint()) buttonMessage("공유 창을 확인하지 못했어요.");
        return;
      }

      const current = () => isCurrentDialog(dialog, url, sourceDialogs);
      if (current()) {
        await selectRecipients(dialog, group, { controller, controlsConnected, current, autoSend, clickRecipient });
      }
    } catch {
      if (canShowHint()) buttonMessage("인스타그램 탭을 새로고침해 주세요.");
    } finally {
      controller.abort();
      busy = false;
      button.removeAttribute("aria-busy");
      setButtonLabel(button, oldTitle);
      scheduleSync();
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
      "M11.9 8.45a3.35 3.35 0 1 1-6.7 0 3.35 3.35 0 1 1 6.7 0Z",
      "M19.55 6.95a2.7 2.7 0 1 1-5.4 0 2.7 2.7 0 1 1 5.4 0Z",
      "M2 19.8v-.65c0-2.85 2.79-5.1 6.55-5.1s6.55 2.25 6.55 5.1v.65",
      "M15.45 12.25c.43-.08.9-.12 1.4-.12 2.99 0 5.15 1.96 5.15 4.55v.7"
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

  function isFlexRow(element) {
    const { display, flexDirection } = getComputedStyle(element);
    return display.includes("flex") && flexDirection.startsWith("row");
  }

  function reelShareSlot(slot) {
    const rail = slot?.parentElement;
    const row = rail?.parentElement;
    if (!row || !rail.closest('main, [role="main"]')) return null;

    const { display, flexDirection } = getComputedStyle(rail);
    if (!display.includes("flex") || flexDirection !== "column" || !isFlexRow(row)) return null;

    // Scope the controls to this video's row, including when several reels are preloaded.
    const hasVideo = [...row.children].some(sibling =>
      sibling !== rail && (sibling.matches("video") || sibling.querySelector("video")));
    return hasVideo ? slot : null;
  }

  function placementAnchor(native) {
    if (native.closest(`nav, header, [role="navigation"], a[href^="/direct/"], ${shareDialogSelector}`)) return null;
    const slot = native.parentElement;
    const reelSlot = reelShareSlot(slot);
    if (reelSlot) return reelSlot;

    const postActions = native.closest('section, [role="toolbar"]');
    if (!postActions) return null;
    const inPost = native.closest("article") || (location.pathname.startsWith("/p/") &&
      postActions.closest('main, [role="main"], [role="dialog"]') &&
      postActions.querySelector(postActionIconSelector));
    if (!inPost) return null;
    // Expanded posts wrap their share button in a fixed-width slot.
    if (slot.matches("span") && slot.parentElement === postActions && isFlexRow(postActions)) return slot;
    return shareCountAfter(native) ?? native;
  }

  function triggerFor(native) {
    const existing = triggers.get(native);
    if (existing) return existing;

    const button = document.createElement("button");
    button.type = "button";
    button.dataset.autoinstaTrigger = "";
    setButtonLabel(button, "그룹 수신자 미리 선택");
    button.append(recipientIcon());
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.isTrusted) void prepare(native, button);
    });
    triggers.set(native, button);
    return button;
  }

  function shareIconColor(icon) {
    const shapes = icon.querySelectorAll("path, polygon, polyline, line, circle, ellipse, rect, use");
    for (const shape of [...shapes, icon]) {
      if (shape.closest("defs, clipPath, mask")) continue;
      const style = getComputedStyle(shape);
      if (CSS.supports("color", style.stroke)) return style.stroke;
      if ((shape !== icon || icon.hasAttribute("fill")) && CSS.supports("color", style.fill)) return style.fill;
    }
    return getComputedStyle(icon).color;
  }

  function shareControlsByAnchor() {
    const controls = new Map();
    for (const icon of document.querySelectorAll(shareIconSelector)) {
      const native = icon.closest(buttonSelector);
      if (!native) continue;
      // Instagram can hide the background controls while the share dialog is open.
      const active = triggers.get(native)?.matches('[aria-busy="true"]');
      // The SVG label identifies the control even when the icon is painted separately.
      if (!active && (!isExposed(native) || !hasVisibleArea(native))) continue;
      const anchor = placementAnchor(native);
      if (anchor && (active || !controls.has(anchor))) controls.set(anchor, { native, icon });
    }
    return controls;
  }

  function styleTrigger(button, icon, native, anchor) {
    const inReelRail = anchor === native.parentElement &&
      getComputedStyle(anchor.parentElement).flexDirection === "column";
    const inExpandedPost = !inReelRail && (location.pathname.startsWith("/p/") || !!native.closest('[role="dialog"]'));
    button.toggleAttribute("data-autoinsta-reel", inReelRail);
    button.toggleAttribute("data-autoinsta-expanded", inExpandedPost);
    if (inExpandedPost) button.style.removeProperty("color");
    else button.style.color = shareIconColor(icon);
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

  function syncButtons() {
    const controls = shareControlsByAnchor();
    const retainedNatives = new Set([...controls.values()].map(({ native }) => native));
    for (const [native, button] of triggers) {
      if (retainedNatives.has(native)) continue;
      button.remove();
      triggers.delete(native);
    }
    shareSlots.clear();
    for (const [anchor, { native, icon }] of controls) {
      shareSlots.add(anchor.parentElement);
      const button = triggerFor(native);
      if (anchor.nextElementSibling !== button) anchor.after(button);
      styleTrigger(button, icon, native, anchor);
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
  const watchedElements = `${shareIconSelector},${postActionIconSelector},video,[data-autoinsta-trigger]`;
  const relevantNode = node => node.nodeType === Node.ELEMENT_NODE &&
    (node.matches(watchedElements) || node.querySelector(watchedElements));
  function insideShareSlot(node) {
    for (let el = node; el; el = el.parentElement) {
      if (shareSlots.has(el)) return true;
    }
    return false;
  }
  function affectsShareButtons(record) {
    if (record.type === "attributes") {
      const { target, attributeName } = record;
      if (attributeName === "aria-label") return target.matches("svg");
      // Layout and visibility can change after Instagram inserts its share control.
      return target.matches(shareIconSelector) || target.querySelector(shareIconSelector);
    }
    return insideShareSlot(record.target) ||
      [...record.addedNodes, ...record.removedNodes].some(relevantNode);
  }

  new MutationObserver(records => {
    if (records.some(affectsShareButtons)) scheduleSync();
  }).observe(document.documentElement, {
    childList: true, characterData: true, subtree: true, attributes: true,
    attributeFilter: ["aria-label", "aria-hidden", "class", "hidden", "inert", "style"]
  });
  window.addEventListener("popstate", scheduleSync);
  window.addEventListener("resize", scheduleSync);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleSync);
  const themeObserver = new MutationObserver(scheduleSync);
  for (const root of [document.documentElement, document.body]) {
    if (root) themeObserver.observe(root, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  }
  syncButtons();
})();
