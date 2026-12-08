# Repository Guidelines

## Project Structure

Auto DM Selector is a Manifest V3 Chrome extension that preselects recipients in Instagram’s share dialog. Chrome loads the files in `extension/` directly.

- `manifest.json` declares the popup, Instagram URL matches, content scripts, and storage permission.
- `popup.html`, `popup.css`, and `popup.js` form the recipient-list editor. It stores display names under `recipientNames` in `chrome.storage.local`, shared across Instagram accounts in the same Chrome profile.
- `content.js` finds feed and Reels share controls, matches recipients, and updates selection status. `content.css` styles the injected controls. Toolbar icons live in `extension/icons/`.

## Local Development and Checks

Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `extension/`. After editing, reload the extension card and refresh the Instagram tab.

From the repository root, check both scripts for syntax errors and the unstaged diff for whitespace problems.

```sh
node --check extension/content.js
node --check extension/popup.js
git diff --check
```

## Coding Style

Follow the existing two-space indentation and camelCase JavaScript names, such as `recipientsIn` and `namesFrom`. Scope injected CSS to extension-owned elements using markers such as `[data-autoinsta-trigger]`. Keep user-facing copy in Korean and preserve the Korean and English Instagram labels used by the selectors. When styling progress indicators, use an extension-specific class. `recipientsIn` treats a dialog containing `[role="progressbar"]` as still loading.

## Testing Changes

Behavioral testing is manual. Save a list in the popup, reopen it, and verify that blank lines and repeated names are removed. Try the two-person button on both a feed post and a Reel. Verify that a unique visible match is checked and that missing or duplicate display names are skipped. For status changes, check progress, completion, and interruption by keyboard input. Compare the reported count with the checked recipients and close the dialog before sending.

## Commits and Pull Requests

Use a short imperative subject, following the existing commit `Add Auto DM Selector Chrome extension`. In a pull request, describe the user-visible change and the Chrome checks you ran. Link a related issue when applicable. For popup or share-dialog changes, include a screenshot with sample recipient names.
