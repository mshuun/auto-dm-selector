const form = document.querySelector("#recipients");
const field = document.querySelector("#names");
const count = document.querySelector("#count");
const statusLine = document.querySelector("#status");
const saveButton = form.querySelector("button");
let needsRepair = false;

function namesFrom(text) {
  const names = text.split(/\r\n?|\n/).map(line => line.trim().normalize("NFC"));
  return [...new Set(names.filter(Boolean))];
}

function setStatus(message, error = false) {
  statusLine.textContent = message;
  statusLine.classList.toggle("error", error);
}

function showCount(names) {
  count.textContent = `수신자 ${names.length}명`;
}

function showNames(names) {
  field.defaultValue = names.join("\n");
  field.value = field.defaultValue;
  showCount(names);
}

async function loadList() {
  try {
    const { recipientNames = [] } = await chrome.storage.local.get("recipientNames");
    const isList = Array.isArray(recipientNames);
    const strings = isList ? recipientNames.filter(name => typeof name === "string") : [];
    needsRepair = !isList || strings.length !== recipientNames.length;
    showNames(namesFrom(strings.join("\n")));
    field.disabled = false;
    saveButton.disabled = !needsRepair;
    setStatus(needsRepair ? "목록을 복구하려면 이름을 확인한 뒤 저장해 주세요." : "", needsRepair);
  } catch {
    setStatus("목록을 열 수 없어요. 팝업을 다시 열어 주세요.", true);
  }
}

field.addEventListener("input", () => {
  const names = namesFrom(field.value);
  showCount(names);
  saveButton.disabled = !needsRepair && names.join("\n") === field.defaultValue;
  setStatus(saveButton.disabled ? "" : "저장 전");
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (saveButton.disabled) return;

  const recipientNames = namesFrom(field.value);
  field.disabled = true;
  saveButton.disabled = true;
  setStatus("저장 중…");

  try {
    await chrome.storage.local.set({ recipientNames });
    needsRepair = false;
    showNames(recipientNames);
    setStatus("저장됨");
  } catch {
    saveButton.disabled = false;
    setStatus("저장 실패. 다시 시도해 주세요.", true);
  } finally {
    field.disabled = false;
  }
});

loadList();
