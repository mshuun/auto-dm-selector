const form = document.querySelector("#recipients");
const controls = document.querySelector("#controls");
const groupSelect = document.querySelector("#group");
const optionTemplate = document.querySelector("#group-option");
const empty = document.querySelector("#empty");
const addButton = document.querySelector("#add-group");
const deleteButton = document.querySelector("#delete-group");
const editor = document.querySelector("#editor");
const groupName = document.querySelector("#group-name");
const field = document.querySelector("#names");
const count = document.querySelector("#count");
const statusLine = document.querySelector("#status");
const actions = document.querySelector(".actions");
const saveButton = form.querySelector('button[type="submit"]');
const { load, save, namesFrom } = globalThis.AutoDmGroups;
const initials = new Intl.Segmenter("ko", { granularity: "grapheme" });

let drafts = [];
let savedSnapshot;
let active;
let needsRepair = false;

function setStatus(message, error = false) {
  statusLine.textContent = message;
  statusLine.classList.toggle("error", error);
  actions.hidden = !active && saveButton.disabled && !message;
}

function showFeedback() {
  count.textContent = active ? `${namesFrom(active.text).length}명` : "";
  saveButton.disabled = !needsRepair && JSON.stringify(drafts) === savedSnapshot;
  setStatus(saveButton.disabled ? "" : "저장 전");
}

function labelGroup(option, name) {
  const label = name.trim() || "이름 없는 그룹";
  option.title = label;
  option.querySelector(".group-caption").textContent = label;
  option.querySelector(".avatar").textContent = initials.segment(label).containing(0).segment;
}

function groupOption(group) {
  const option = optionTemplate.content.firstElementChild.cloneNode(true);
  option.querySelector("input").value = group.id;
  labelGroup(option, group.name);
  return option;
}

function showGroup(group) {
  active = group;
  groupSelect.hidden = !group;
  empty.hidden = Boolean(group);
  editor.hidden = !group;
  if (group) {
    const option = groupSelect.children[drafts.indexOf(group)];
    option.querySelector("input").checked = true;
    option.scrollIntoView({ block: "nearest", inline: "nearest" });
    groupName.value = group.name;
    field.value = group.text;
  }
  showFeedback();
}

function renderGroups(selected) {
  groupSelect.replaceChildren(...drafts.map(groupOption));
  showGroup(selected);
}

function showSaved(groups) {
  const previousId = active?.id;
  drafts = groups.map(({ id, name, recipientNames }) => ({ id, name, text: recipientNames.join("\n") }));
  savedSnapshot = JSON.stringify(drafts);
  renderGroups(drafts.find(group => group.id === previousId) ?? drafts[0]);
}

async function loadGroups() {
  try {
    const result = await load();
    needsRepair = result.needsRepair;
    showSaved(result.groups);
    controls.disabled = false;
    if (needsRepair) setStatus("그룹을 복구하려면 내용을 확인하고 저장해 주세요.", true);
  } catch {
    setStatus("그룹을 열 수 없어요. 팝업을 다시 열어 주세요.", true);
  }
}

groupSelect.addEventListener("change", event => {
  showGroup(drafts.find(group => group.id === event.target.value));
});

addButton.addEventListener("click", () => {
  let name = "새 그룹";
  for (let number = 2; drafts.some(group => group.name.trim() === name); number++) {
    name = `새 그룹 ${number}`;
  }
  const draft = { id: crypto.randomUUID(), name, text: "" };
  drafts.push(draft);
  renderGroups(draft);
  groupName.focus();
  groupName.select();
});

deleteButton.addEventListener("click", () => {
  const index = drafts.indexOf(active);
  drafts.splice(index, 1);
  renderGroups(drafts[index] ?? drafts.at(-1));
  (groupSelect.querySelector("input:checked") ?? addButton).focus();
  if (!saveButton.disabled) setStatus("변경 사항을 저장하면 삭제됩니다.");
});

groupName.addEventListener("input", () => {
  active.name = groupName.value;
  labelGroup(groupSelect.querySelector("input:checked").parentElement, active.name);
  showFeedback();
});

field.addEventListener("input", () => {
  active.text = field.value;
  showFeedback();
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (controls.disabled || saveButton.disabled) return;

  const groups = [];
  const usedNames = new Set();
  for (const draft of drafts) {
    const name = draft.name.trim().normalize("NFC");
    if (!name || usedNames.has(name)) {
      showGroup(draft);
      setStatus(name ? "그룹마다 다른 이름을 입력해 주세요." : "그룹 이름을 입력해 주세요.", true);
      groupName.focus();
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
    showSaved(groups);
    setStatus("저장됨");
  } catch (error) {
    const message = error.name === "GroupConflictError" ? error.message : "저장 실패. 다시 시도해 주세요.";
    setStatus(message, true);
  } finally {
    controls.disabled = false;
  }
});

loadGroups();
