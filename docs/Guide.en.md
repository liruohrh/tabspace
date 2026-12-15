# tabspace User Guide

tabspace takes over Chrome tab management with a side panel. Once installed, you mostly only need the side panel and can stop worrying about Chrome's top tab strip.

## 1. Core concepts

| Concept | Description |
|---|---|
| **Entry** | Each row in the side panel. It is the real thing — like a bookmark of a page you are using. |
| **Open / closed** | When an entry is open, it has a real tab in Chrome; **closing** only releases that tab while the entry remains (dimmed) and reopens with one click. |
| **Remove** | Deletes the entry itself. Removed entries go to Recently removed, where they can be undone or restored. |
| **Sleep** | The tab still exists but uses no memory (moon icon, translucent). Click it to reload. |
| **Space** | An independent work context, such as Work, Personal, or Study. Each Space has its own groups and entries. |
| **Group** | A folder inside a Space for organizing entries (groups cannot nest). |
| **Temp** | Every Space has one. New tabs go here first; closing a tab keeps its entry by default (this can be changed to remove on close in Settings), which suits one-off search pages. |
| **Default** | Every Space has one. A temp page clicked 📌 **Keep** moves into a group, so its entry remains after closing. |

In one sentence: **closing only releases the tab; entries stay.** Temp can be set to remove on close; click 📌 to move a temp page into a group.

## 2. Interface

The interface can live in two places (Settings → Interface → Where the interface lives):

- **Side panel** (default): docked to the window side, always visible while browsing. Chrome sets the minimum width (about 378 px); the extension cannot change it.
- **Pinned tab**: pinned to the left edge of every window's tab strip like OneTab, showing only a small icon and taking no page width. Click the toolbar icon or press `Alt+T` to switch to it; clicking an entry jumps to that page. The UI tab itself is not an entry and is never slept or closed.
- **Use both**: the toolbar icon opens the side panel, and the pinned tab is also present.

The ≡ menu can also switch temporarily: Open as pinned tab or Open in side panel.

```
┌──────────────────────────────┐
│ [💼] 🏠Home 📚Books 🎮Games +  │  ← Space bar: current Space shows only its icon, others show names (hidden with only one Space)
│ Work         ≡120 ●35 🌙12  ≡ │  ← Current Space: name, stats, main menu (with one Space, an icon precedes the name)
│ 🔍 Search all entries…    👁  │  ← Search / only open
│ ▾ Temp  ≡3 ●3 ⧉7              │  ← Temp
│    ● Some search page  📌 ✕   │
│ ▾ Default  ≡12 ●3 🌙1        │
│    ● GitHub PR         ⏻ 🗑   │
│    ● Docs         ◔ 12s       │  ← auto-sleep in 12 seconds
│    ○ Design doc (closed, dimmed) │
│    ◐ Jira board (sleeping)    │
│ ▸ Project A  ≡30 ●2           │
└──────────────────────────────┘
```

- The stats on the Space header belong to this Space: ≡ total entries, green dot ● running (using memory), 🌙 sleeping (tab still exists but uses no memory); hover to see totals across all Spaces.
- Group header counts use icons; hover shows descriptions: ≡ total entries, green dot ● running, 🌙 sleeping; Temp's ⧉ is the total Temp count across all Spaces (shown only with multiple Spaces).
- The active tab is highlighted with an accent bar on the left.
- Tabs **about to sleep automatically** (within 30 s) show a shrinking ring and remaining seconds on the right; the last 5 seconds flash.
- Small marks on entries: ⚡ kept alive, 🌙 sleeping, 🔊 playing audio, "Other window" = open in another Chrome window.
- Hovering an entry reveals buttons: 📌 Keep (Temp), ⏻ Close, 🗑 / ✕ Remove. Whether closing a Temp tab keeps its entry is decided by Settings → Tab behavior → Close Temp tabs (kept by default).
- Hovering a group header shows common actions as icons, with descriptions on hover, without opening More:
  - All groups: + new tab in this group, ⚡ keep alive;
  - All groups: ▶ open all, ⏻ close whole group;
  - Temp also has: move all to Default, move all to new group, 🗑 clear Temp;
  - Regular groups: ✎ edit group, 🗑 delete group.
  Right-clicking a group header shows the same full menu.
- The ⇕ button to the right of the search box expands/collapses everything. Groups are expanded by default. The crosshair button next to it is Locate current tab (also in the ≡ menu); it switches to the Space of the current tab, expands its group, and scrolls to it. A normal Space switch returns the list to the top and does not auto-scroll to the target Space's current tab; use Locate to find the current tab.
- Context submenus (sleep time, appearance, etc.) open up/down and never squeeze sideways in a narrow side panel; submenu items highlight on hover and do not close early while the pointer travels into them.
- An entry's right-click Move… opens a searchable picker: Spaces and groups are listed by Space, and you can search Space or group names; choosing another Space row moves the entry to that Space, choosing a group moves it into that group. Moving within a Space asks no confirmation; moving across Spaces confirms first, and the resulting toast has Undo (plus Go there when the current view is not the target Space). The entry edit dialog only changes title and URL; Edit group… on a group still changes its name, icon, color, and Space (full width in the side panel, wider in a pinned tab or wide window).
- Toasts (undo, success, errors), duplicate-URL prompts, and first-ask dialogs all have a close button (or Esc); toasts also disappear on their own after a few seconds.

### Appearance

There are four color themes, each with light and dark variants: **Indigo** (default), **Graphite** (pure neutral gray), **Aurora** (teal), and **Sunset** (warm orange). Light/dark can be Follow system (default), Light, or Dark.

- Switch directly from the side panel ≡ → Appearance, or pick with previews in Settings → Appearance.
- Changes apply immediately to every open tabspace page (side panel, settings, logs, help, web overlay) and sync through your Chrome account.
- **Interface language**: follows your browser language automatically (Chinese or English), or pin it in Settings → Appearance → Interface language. Changes apply immediately to the side panel, settings, logs, help, and the web overlay.
- If the system enables Reduce motion, interface animations are turned off.

## 3. Everyday actions

| What you want | How |
|---|---|
| Switch to a page | Click the entry. Closed entries reopen. |
| Locate the current tab | Click the crosshair right of the search box, or ≡ menu → Locate current tab: if the current tab is in another Space or its group is collapsed, it switches to that Space, expands the group, and scrolls the entry into view. When sitting on the pinned-tab UI tab, it switches back to the most recently used page tab and locates its entry. A normal Space switch only returns to the top of the list and does not auto-scroll to the current tab. |
| New blank tab | + on the Temp header (or Ctrl+T) opens in Temp; + on another group header opens directly in that group. |
| New tab below an entry | Right-click entry → New tab (below); the new tab goes into the entry's group right below it. |
| New tab opened from a link | New tabs always go into **Temp in the Space currently shown in the window**; tabspace does not guess a source group or Space from Chrome's opener (Chrome's opener metadata is unreliable for new tabs). Keeping it moves it to the current Space's Default group. |
| Reload page | Right-click an open entry → Reload; a closed entry must be opened before reloading. |
| Edit entry | Right-click entry → Edit entry…: change title and URL. Use Move… or drag to move entries. |
| Edit / move group | Right-click group → Edit group… (or ✎ on hover): change name, icon, color; regular groups can also choose another Space under Space, moving the whole group and its entries (saving the dialog confirms it), and the move can be undone. Temp and Default are fixed in the current Space and cannot move. You can also drag a group to another group / Space (see below). |
| Tidy the whole Temp | Move all to Default on the Temp header, or Move all to new group… (enter a name; creates a group and places all temp pages in it). |
| Keep a temp page | Click 📌, or press `Alt+Shift+K` to keep the current tab; it goes to the current Space’s Default group. |
| Close (keep entry) | Click ⏻, or middle-click an entry; Temp entries are kept by default too and can be set to remove instead. |
| Remove | Click 🗑 / ✕, or select and press `Delete`. An Undo toast appears at the bottom. |
| Undo move / merge / convert / sort | Moving entries, merging groups, moving groups, converting a Space, tidying Temp (move all to Default / new group), and reordering groups / entries / Spaces all show Undo in the toast; cross-Space actions also show Go there when the current view is not in the target Space. Undoing a conversion deletes groups / Spaces created by it (including a newly created target Space) and restores the source Space, its groups / entries, and window views. |
| Recover removed entries | ≡ menu → Recently removed → Restore. |
| Group icon and color | New groups are prefilled with an icon and color distinct from other groups in the Space; the icon follows the name as you type (e.g. Docs → 📄), and you can pick your own. Later, right-click the group (or ✎ on hover) → Edit group…. Choose emoji, built-in icons, a custom image, or no icon (color dot only). Temp and Default names are fixed, but their icons and colors can be changed. |
| Sort / move between groups | Drag entries directly; other rows animate out of the way. You can also focus an entry, press Space to pick it up, move with arrow keys, and press Space to drop. Dropping on the top/bottom half of an entry = before/after it; on the top/bottom half of a group title = first/last in that group; on an empty group = into that group; on a top Space icon = into that Space. Moving / sorting within a Space asks no confirmation; moving across Spaces confirms first, and cancelling switches back to the source Space if hover had already switched to the target Space. Groups can be dragged to reorder too. |
| Drag a group | With custom sorting in the same Space: drop on the **top/bottom half of the target group's title row** = before/after it (the whole row is for sorting, no confirmation); drop on the target group's **entry rows / empty row**, on Default / Temp, or with automatic sorting / across Spaces = merge into the target group (confirms first and explains that the source group will be deleted; undoable afterwards). Dropping a group on a top Space icon moves it into that Space as a standalone group (confirms across Spaces; undoable). |
| Drag a Space | Drop a Space in the middle of another Space icon = open Convert to group… with the target preselected; drop near the left/right edges = reorder Spaces (with custom sorting; undoable). Hovering over a Space icon for about half a second while dragging opens that Space so you can continue dragging entries / groups into its groups. |
| Move entry to another group / Space | Right-click entry → Move…: pick another Space (move to that Space) or any group in the searchable picker; you can also drag an entry to a top Space icon, or hover a Space icon until it opens and drag into the target group. Moving within a Space asks no confirmation; cross-Space drag and picker moves confirm first. After confirming, the toast has Undo, plus Go there when the current view is not in the target Space. |
| Multi-select | `Ctrl`/`Cmd` + click to select one by one, `Shift` + click for a range. A bar appears at the top: Keep, Move…, Close, Remove. |
| Context menus | Entry: open, keep, edit entry…, new tab (below), reload, move…, keep alive, keep this domain alive, sleep now, reset to original page, copy link, close, remove. Group: new tab, open all / close whole group, keep alive, sleep time, edit group…, delete, etc. Space: edit Space, show in Space bar, keep alive, convert to group…, delete. |
| Reset to original page | Entries follow your browsing; right-click Reset to original page to return to the URL it started with (or had when kept). |
| Only open | The 👁 right of the search box. |

If thousands of entries feel slow, turn on Virtual scrolling for long lists in Settings → Interface: only visible rows render, making it smoother; dragging switches to native browser drag and drop, with no shift animation and no keyboard dragging.

Chrome's native tab order automatically follows the side panel, so `Ctrl+Tab` cycles in the same order as the side panel.

## 4. Spaces

- **Create**: + on the Space bar, or ≡ menu → New Space. Choose an emoji, built-in icon, or upload a custom image (cropped to a square and scaled down), plus a color. Icon search works in Chinese and English (e.g. "game", "notes", "code").
- **Automatic icons and colors**: for prefilled suggestions in the new-Space dialog, imports (OneTab, etc.), and on first install, icons and colors are auto-picked: distinct across Spaces and across groups within a Space, and related to the name when possible. Icons and colors you pick yourself can repeat freely.
- **Space bar labels**: Settings → Interface → Space bar labels: Icon + name (default), Icon + first character of name, or Icon only. The current Space always shows only its icon, since its name is in the title row below.
- **Space bar layout**: Settings → Interface → Space bar layout:
  - **Horizontal scroll** (default): all Spaces in a row; use the wheel or trackpad to scroll horizontally when they do not fit;
  - **Fixed grid**: pinned Spaces in a multi-row grid (default max 5, laid out in 3-4 columns depending on labels), with the rest in More.
- **Pinned Spaces**: right-click a Space icon → Show in the Space bar, or open More on the right of the Space bar and click the pin on each row; Settings → Interface → Pinned Spaces works too. Maximum pinned count comes from Maximum pinned Spaces.
- **More panel**: both layouts have ⋯ on the right. It can search Spaces, switch, create, and toggle pinning.
- **Edit**: double-click the Space title row (or the current Space icon), or right-click a Space icon → Edit Space.
- **Switch**: click the icon; `Alt+1` to `Alt+9` (when the side panel has focus, in the same order as the Space bar); search in More and click; or swipe left/right on the trackpad on the list below. After switching, the list returns to the top and does not auto-scroll to the target Space's current tab (switching tabs within the same Space still scrolls the current entry into view; use the crosshair next to the search box to locate the current tab). Whether Chrome's current tab follows depends on the setting below; explicit actions such as clicking an entry, locating the current tab, or clicking a search result still switch to that tab.
- **Scrolling**: in the horizontal layout, when there are more Spaces than fit, scroll the Space bar horizontally with the mouse wheel (vertical also works) or trackpad; left/right swipes then scroll the bar without switching Spaces.
- **What happens to old Space tabs on switch**: asked on the first switch, changeable later in Settings → Tab behavior → When switching Spaces:
  - **Close them and restore when switching back**: the Chrome tab strip keeps only the current Space's tabs (least memory); after switching, Chrome activates the target Space's most recently used tab (opening one for an empty Space); switching back restores tabs asleep. In-page state (scroll position, unsaved forms) is lost.
  - **Keep them open and only switch the side panel**: switching Spaces only changes which Space the side panel shows and **does not close or activate any tabs**; the current Chrome tab stays where it is (possibly still in the previous Space); tabs stay open (and may be auto-slept) with page state intact. A tabspace UI tab pinned to the tab strip is never switched away in either mode.
- **Multiple windows**: each Chrome window's side panel can show a different Space, or the same one. Clicking an entry open in another window moves it to the current window (changeable to jump instead).
- **Delete**: right-click a Space icon → Delete Space; its entries go to Recently removed. At least one Space must remain.
- **Convert to group**: right-click a Space icon → Convert to group… (dropping a Space in the middle of another Space icon opens the same dialog with the target preselected); the toast offers Undo afterwards. The whole Space becomes a group in another Space: the new group's name, icon, and color default to the original Space's but are editable in the dialog; the target Space can be existing or new. Temp and Default entries go directly into the new group; regular groups can all be merged into the new group, or Create separate groups, where each group appears as an editable card with its own name, icon, color, and destination Space (defaults to the main group's target Space). Same-name groups in the target Space merge directly. Conversion does not close open tabs; windows showing the original Space switch to the main target Space.
- **Sorting**: besides custom drag order, Space bar, groups, and entries can be sorted by name (Chinese by pinyin) or recent use in Settings → Sorting. The side panel and Chrome tab strip order change together. With automatic sorting, dragging no longer changes order, but dropping entries into another group / Space still works.

## 5. Search

| Entry point | Description |
|---|---|
| Side panel search box | Searches Spaces, groups, and open / closed entries across all Spaces (fuzzy on title and URL). Results are ordered Space > group > tab: clicking a Space switches to it, clicking a group switches to its Space and scrolls to it, clicking a tab opens it. ↑↓ to select, Enter to confirm, Esc to clear. Press `/` in the side panel to focus. |
| `Alt+T` | Opens the side panel and focuses the search box on any page. |
| Address bar | Type `t` plus a space, then keywords; the dropdown shows matching entries. |
| Web overlay (optional) | Enable in Settings (requires web access permission) to open a search overlay on web pages with a shortcut. Off by default. |

Entries in the current Space, open entries, and recently used entries appear first.

## 6. Memory: sleep, auto-close, keep alive

- **Auto-sleep**: tabs idle longer than the set time (default 30 minutes) sleep, freeing memory; entries and tabs remain. In Settings → When auto-sleep is due, you can switch to **Close tab (keep entry)**; by default it only sleeps. Set the time to 0 to turn off auto-sleep.
- **Close tab when auto-sleep is due**: applies only to auto-sleep (global, group, or per-entry times); Sleep now and Open all / restore-asleep still only sleep the tab.
- **Auto-close**: after longer idle time (default 12 hours), tabs really close: group entries become Closed, Temp entries are removed (restorable from Recently removed). Set the time to 0 to turn off auto-close.
- **Never reclaimed**: the active tab, tabs playing audio, Chrome-pinned tabs, and anything **kept alive**. Non-web tabs such as about: and chrome:// never sleep.
- **Keep alive** can be set at four levels, any of which suffices: entry (right-click → Keep alive), domain (right-click → Keep this domain alive, or a rule in Settings), group (group ⋯ → Keep alive), Space (right-click Space icon → Keep alive).
- **Custom sleep time**: right-click an entry or group → Sleep time, choose 5 minutes to 2 hours or a custom value, or revert to Follow parent. Precedence is entry → group → global; an explicit time still applies even if global auto-sleep is off (kept-alive items still do not sleep). Entries and groups with a custom time show a small alarm icon; hover for the exact time. Right-click a multi-selection to set several entries at once.
- **Sleep now**: right-click entry → Sleep now.
- **Open all (sleep after loading)**: reopens all closed entries in a group without using memory. Chrome does not allow creating tabs already asleep, so each page loads once and is put to sleep immediately after loading.

The background checks every minute, so a tab sleeps at most about one minute after becoming eligible; the countdown in the list uses the actual sleep time.

To see why a tab is not sleeping and when it will: ≡ menu → Logs & debug → Sleep status.

## 7. Chrome actions outside the extension

| What you did | Result (changeable in Settings) |
|---|---|
| `Ctrl+W` / native tab × / page closes itself | Group entry → closed (kept); Temp entry → closed (kept by default; can be set to remove) |
| Close the whole window | Same as above |
| `Ctrl+Shift+T` reopen a just-closed tab (within 10 minutes) | Matches back to the original entry; no duplicate is created |
| Restart Chrome | Group entries that were open before closing can be restored automatically (see "When reopening the browser" below); tabs restored by Chrome are matched back to entries by URL, and unmatched ones go to Temp |
| Drag tabs in the native tab strip | Order within the same group syncs to the side panel; cross-group drags are reverted |

### When reopening the browser

When you close Chrome and reopen it, you can choose whether to restore tabs that were open last time. The first time this happens, the side panel asks; afterwards change it in Settings → Tab behavior → When reopening the browser (or clear it to be asked again):

- **Restore previously open tabs**: entries open before closing reopen (loaded then auto-slept, click to use) and each window's previous Space is restored; tabs restored by Chrome itself match back directly, with no duplication.
- **Do not restore automatically**: open no extra tabs; only match Chrome-restored tabs back to entries.

If you do not want to configure it on the first restart, just dismiss the prompt; tabspace will not restore extra tabs this time (Chrome's own restored tabs are unaffected), and it will ask again next restart. You can also set it ahead of time in Settings.

## 8. Duplicate URLs

By default, duplicate URLs are compared only within the **current Space**. To check across Spaces, change Settings → Tab behavior → Duplicate URL scope to All Spaces. Duplicate detection, merging when using Go to existing, and Merge duplicate entries from the ≡ menu all use this scope.

When opening a URL that already exists:

- The first time, a prompt appears below the list with **Go to existing** or **Keep both**; hover the buttons for details. After you choose, tabspace asks whether to handle duplicates this way from now on: **Set as default** saves that choice, while **Ask every time** saves **Ask** so future duplicates only show the bottom prompt.
- **Go to existing**: merges all entries with the same URL in the chosen scope into one — including earlier duplicates — closes the new tab and the other duplicate tabs, and jumps to the kept entry. With All Spaces, this may remove entries in other Spaces and close their tabs.
- **Keep both**: does not merge; keeps the new entry and all existing duplicates (including multiple earlier duplicates).
- Change it in Settings → Tab behavior → When opening a URL that already exists: **Ask** / **Go to existing** / **Keep both**. Hovering the dropdown options shows explanations too.

≡ menu → Merge duplicate entries cleans duplicates using the same scope (undoable).

## 9. Settings, first asks, import / export

- Behaviors with room for disagreement are settings. Three **first-ask** settings **have no default**: Space switching, duplicate URL handling, and whether to restore previously open tabs when reopening the browser. The first time each matters, tabspace asks (for duplicate URLs it first shows the Go to existing / Keep both bottom prompt, then asks whether to set that as the default) and saves your choice; change it in Settings → Tab behavior at any time, or clear it to be asked again.
- **Sync**: settings sync automatically with your Chrome account; synced or imported settings are not asked again.
- **Import / export**: Settings → Import / export can export settings only, data only, or everything. Importing data offers Merge or Replace.
- **Import from OneTab**: choose a OneTab HTML export at the same place. Each top-level record becomes a Space, nested groups in a record become groups, and links directly under a record go into that Space's Default group; same-name Spaces / groups are reused, and the same URL (ignoring `#hash`) keeps only the first occurrence. You can also import simple JSON like `{"format":"tabspace-links","spaces":[{"name":"Work","links":["https://…"],"groups":[{"name":"Docs","links":[{"url":"https://…","title":"…"}]}]}]}`.

## 10. Logs & debug

≡ menu → Logs & debug:

- **Sleep status**: how long each open tab has been idle, when it will sleep or close, and why it is not reclaimed; sleep immediately or run a cleanup check now.
- **Logs**: sleep successes and failures, closes outside the extension, Space switches, restore matching, errors, etc. Turn on **Debug mode** in the top right for more detail.
- **Local debug bridge** (off by default): lets local tools (such as Claude Code) read state and logs and run tabspace commands. It only connects to 127.0.0.1, requires a token, and cannot run arbitrary code. See the project README for usage.

## 11. Shortcuts

| Shortcut | Action | Scope |
|---|---|---|
| `Alt+T` | Open the side panel and search | Global |
| `Alt+Shift+K` | Keep current tab | Global |
| Address bar `t` + space | Search entries | Global |
| `Alt+1` to `Alt+9` | Switch to the N-th Space | Side panel |
| `/` | Focus search | Side panel |
| `↑` `↓` `Enter` `Esc` | Select / open / clear search results | Side panel |
| `Delete` | Remove selected entries | Side panel |
| `Esc` | Clear selection | Side panel |
| Middle-click an entry | Close (Temp entries follow the keep/remove setting; kept by default) | Side panel |

Global shortcuts can be changed at `chrome://extensions/shortcuts`.

## 12. FAQ

**Chrome's top tab strip is still there?** The extension cannot hide it; just ignore it. With "Close old tabs when switching Spaces" on, it only contains the current Space's tabs.

**Where did a page I closed go?** If its entry was kept, it stays in place, dimmed, and reopens on click. Temp entries that were set to remove on close, removed manually, or auto-closed can be found in ≡ → Recently removed (kept 30 days by default).

**Why is a tab not sleeping?** See Logs & debug → Sleep status; it states the reason (active, playing audio, kept alive, non-web…) and remaining time.

**How do I open the side panel?** Click the tabspace icon in the toolbar, or press `Alt+T`.

**Is the side panel too wide?** Chrome sets the minimum side panel width; the extension cannot change it. Switch Where the interface lives to Pinned tab to take no page width.

**Can the side panel go on the left?** Yes, but only in Chrome; the extension cannot change it: open `chrome://settings/appearance` and change Side panel position to left. The Side panel section of tabspace Settings shows the current position and has a button to jump there.
