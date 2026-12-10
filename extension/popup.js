const form = document.querySelector("#recipients");
const controls = document.querySelector("#controls");
const groupOptions = document.querySelector("#group");
const optionTemplate = document.querySelector("#group-option");
const empty = document.querySelector("#empty");
const addButton = document.querySelector("#add-group");
const deleteButton = document.querySelector("#delete-group");
const editor = document.querySelector("#editor");
const groupNameInput = document.querySelector("#group-name");
const recipientNamesInput = document.querySelector("#names");
const recipientCount = document.querySelector("#count");
const statusLine = document.querySelector("#status");
const actions = document.querySelector(".actions");
const saveButton = form.querySelector('button[type="submit"]');
const autoSendCheckbox = document.querySelector("#auto-send");
const settingsStatus = document.querySelector("#settings-status");
const { load, save, namesFrom } = globalThis.AutoDmGroups;
const initials = new Intl.Segmenter("ko", { granularity: "grapheme" });

let drafts = [];
let savedSnapshot;
let activeDraft;
let needsRepair = false;

function setStatus(message, error = false) {
  statusLine.textContent = message;
  statusLine.classList.toggle("error", error);
  actions.hidden = !activeDraft && saveButton.disabled && !message;
}

function updateDraftFeedback() {
  recipientCount.textContent = activeDraft ? `${namesFrom(activeDraft.text).length}명` : "";
  saveButton.disabled = !needsRepair && JSON.stringify(drafts) === savedSnapshot;
  setStatus(saveButton.disabled ? "" : "저장 전");
}

function labelGroup(option, name) {
  const label = name.trim() || "이름 없는 그룹";
  option.title = label;
  option.querySelector(".group-caption").textContent = label;
  option.querySelector(".avatar").textContent = initials.segment(label).containing(0).segment;
}

function createGroupOption(draft) {
  const option = optionTemplate.content.firstElementChild.cloneNode(true);
  option.querySelector("input").value = draft.id;
  labelGroup(option, draft.name);
  return option;
}

function optionFor(draft) {
  return groupOptions.children[drafts.indexOf(draft)];
}

function showGroup(draft) {
  activeDraft = draft;
  const hasDraft = Boolean(draft);
  groupOptions.hidden = !hasDraft;
  empty.hidden = hasDraft;
  editor.hidden = !hasDraft;
  if (draft) {
    const option = optionFor(draft);
    option.querySelector("input").checked = true;
    option.scrollIntoView({ block: "nearest", inline: "nearest" });
    groupNameInput.value = draft.name;
    recipientNamesInput.value = draft.text;
  }
  updateDraftFeedback();
}

function renderGroups(selected) {
  groupOptions.replaceChildren(...drafts.map(createGroupOption));
  showGroup(selected);
}

function applySavedGroups(groups) {
  const previousId = activeDraft?.id;
  drafts = groups.map(({ id, name, recipientNames }) => ({ id, name, text: recipientNames.join("\n") }));
  savedSnapshot = JSON.stringify(drafts);
  renderGroups(drafts.find(draft => draft.id === previousId) ?? drafts[0]);
}

async function loadGroups() {
  try {
    const stored = await load();
    needsRepair = stored.needsRepair;
    autoSendCheckbox.checked = stored.autoSend;
    applySavedGroups(stored.groups);
    controls.disabled = false;
    if (needsRepair) setStatus("그룹을 복구하려면 내용을 확인하고 저장해 주세요.", true);
  } catch {
    setStatus("그룹을 열 수 없어요. 팝업을 다시 열어 주세요.", true);
  }
}

async function updateAutoSend() {
  const checked = autoSendCheckbox.checked;
  autoSendCheckbox.disabled = true;
  settingsStatus.textContent = "";
  try {
    await chrome.storage.local.set({ autoSend: checked });
  } catch {
    autoSendCheckbox.checked = !checked;
    settingsStatus.textContent = "설정을 저장하지 못했어요. 다시 시도해 주세요.";
  } finally {
    autoSendCheckbox.disabled = false;
  }
}

function addGroup() {
  const namesInUse = new Set(drafts.map(draft => draft.name.trim()));
  let name = "새 그룹";
  for (let number = 2; namesInUse.has(name); number++) {
    name = `새 그룹 ${number}`;
  }
  const draft = { id: crypto.randomUUID(), name, text: "" };
  drafts.push(draft);
  renderGroups(draft);
  groupNameInput.focus();
  groupNameInput.select();
}

function deleteGroup() {
  const index = drafts.indexOf(activeDraft);
  drafts.splice(index, 1);
  renderGroups(drafts[index] ?? drafts.at(-1));
  (groupOptions.querySelector("input:checked") ?? addButton).focus();
  if (!saveButton.disabled) setStatus("변경 사항을 저장하면 삭제됩니다.");
}

async function saveGroups(event) {
  event.preventDefault();
  if (controls.disabled || saveButton.disabled) return;

  const groups = [];
  const usedNames = new Set();
  for (const draft of drafts) {
    const name = draft.name.trim().normalize("NFC");
    if (!name || usedNames.has(name)) {
      showGroup(draft);
      setStatus(name ? "그룹마다 다른 이름을 입력해 주세요." : "그룹 이름을 입력해 주세요.", true);
      groupNameInput.focus();
      return;
    }
    usedNames.add(name);
    groups.push({ id: draft.id, name, recipientNames: namesFrom(draft.text) });
  }

  controls.disabled = true;
  setStatus("저장 중…");
  try {
    await save(groups);
    needsRepair = false;
    applySavedGroups(groups);
    setStatus("저장됨");
  } catch (error) {
    const message = error.name === "GroupConflictError" ? error.message : "저장 실패. 다시 시도해 주세요.";
    setStatus(message, true);
  } finally {
    controls.disabled = false;
  }
}

autoSendCheckbox.addEventListener("change", updateAutoSend);
addButton.addEventListener("click", addGroup);
deleteButton.addEventListener("click", deleteGroup);
form.addEventListener("submit", saveGroups);

groupOptions.addEventListener("change", event => {
  showGroup(drafts.find(draft => draft.id === event.target.value));
});

groupNameInput.addEventListener("input", () => {
  activeDraft.name = groupNameInput.value;
  labelGroup(optionFor(activeDraft), activeDraft.name);
  updateDraftFeedback();
});

recipientNamesInput.addEventListener("input", () => {
  activeDraft.text = recipientNamesInput.value;
  updateDraftFeedback();
});

loadGroups();
