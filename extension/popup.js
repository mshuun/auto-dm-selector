"use strict";

const form = document.querySelector("#recipients");
const field = document.querySelector("#names");
const count = document.querySelector("#count");
const statusLine = document.querySelector("#status");
const saveButton = form.querySelector("button");
let savedText = "";

function namesFrom(text) {
  const names = text.split(/\r\n?|\n/).map(line => line.trim().normalize("NFC"));
  return [...new Set(names.filter(Boolean))];
}

function setStatus(message, error = false) {
  statusLine.textContent = message;
  statusLine.classList.toggle("error", error);
}

function refresh() {
  const names = namesFrom(field.value);
  count.textContent = names.length + "개";
  saveButton.disabled = field.disabled || names.join("\n") === savedText;
}

async function loadList() {
  try {
    const { recipientNames = [] } = await chrome.storage.local.get("recipientNames");
    if (!Array.isArray(recipientNames) || !recipientNames.every(name => typeof name === "string")) {
      throw new TypeError("Unexpected saved recipient list");
    }
    savedText = namesFrom(recipientNames.join("\n")).join("\n");
    field.value = savedText;
    field.disabled = false;
    refresh();
    setStatus("");
  } catch {
    setStatus("목록을 열 수 없어요. 팝업을 다시 열어 주세요.", true);
  }
}

field.addEventListener("input", () => {
  refresh();
  setStatus(saveButton.disabled ? "" : "저장 전");
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (field.disabled || saveButton.disabled) return;

  const recipientNames = namesFrom(field.value);
  field.disabled = true;
  saveButton.disabled = true;
  setStatus("저장 중…");

  try {
    await chrome.storage.local.set({ recipientNames });
    savedText = recipientNames.join("\n");
    field.value = savedText;
    setStatus("저장됨");
  } catch {
    setStatus("저장 실패. 다시 시도해 주세요.", true);
  } finally {
    field.disabled = false;
    refresh();
  }
});

loadList();
