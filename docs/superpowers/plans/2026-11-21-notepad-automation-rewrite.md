# Clean Notepad Automation Rewrite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove all tangled, fragile, and conflicting Notepad hacks across FRIDAY and implement a fresh, dedicated, rock-solid Notepad service (`notepad_service.cjs`) that launches Notepad, focuses it reliably on Windows 11, types text accurately without closing, and cleanly integrates with Friday's voice, task sequence, and app execution systems.

**Architecture:**
1. Create a dedicated `resources/app/services/notepad_service.cjs` with clean methods: `launchNotepad()`, `focusNotepad()`, `typeText(text)`, and `openAndType(text)`.
2. Support two rock-solid typing strategies:
   - Live interactive typing: Reliable Windows 11 process activation via Win32 / WScript.Shell `AppActivate`, followed by reliable SendKeys / typing with zero UIPI permission crashes.
   - Direct text delivery: Writing text cleanly to a note file if desired, or interactive typing into the live Notepad buffer.
3. Eliminate duplicate execution races between Fast Compound Voice Path and Gemini tool dispatch in `server.cjs`.
4. Remove all hardcoded hacks, regex workarounds, and conflicting auto-closing logic across `app_launcher.cjs`, `task_sequence_engine.cjs`, `computer_use_agent.cjs`, and `server.cjs`.
5. Provide comprehensive unit and integration tests under `tests/notepad_automation.test.cjs`.

**Tech Stack:** Node.js (CommonJS), Windows 11 Win32 / WScript.Shell, PowerShell (STA compliant), Node child_process.

---

### Task 1: Create Dedicated `resources/app/services/notepad_service.cjs`

**Files:**
- Create: `resources/app/services/notepad_service.cjs`
- Test: `tests/notepad_service.test.cjs`

**Interfaces:**
- Produces:
  - `launchNotepad(): Promise<{ ok: boolean, pid?: number, error?: string }>`
  - `focusNotepad(): Promise<boolean>`
  - `typeTextIntoNotepad(text: string): Promise<{ success: boolean, error?: string }>`
  - `openAndType(text: string): Promise<{ success: boolean, message: string }>`

- [ ] **Step 1: Write unit test for `notepad_service.cjs`**
Create `tests/notepad_service.test.cjs` testing:
1. `launchNotepad()` successfully starts or detects running Notepad.
2. `focusNotepad()` activates the Notepad window.
3. `openAndType('Hello from Friday test')` executes without error and leaves Notepad running.

- [ ] **Step 2: Run test to verify it fails before implementation**
Run: `node --test tests/notepad_service.test.cjs`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `resources/app/services/notepad_service.cjs`**
Implement:
- Clean process launch with Windows 11 AppX and standard executable fallbacks.
- Reliable window focus using PID-based `AppActivate` and Windows HWND bring-to-top.
- Text input formatting avoiding special character crashes in `SendKeys`.
- Absolute safety guarantee: NEVER close Notepad after typing.

- [ ] **Step 4: Run test to verify it passes**
Run: `node --test tests/notepad_service.test.cjs`
Expected: PASS.

---

### Task 2: Clean `app_launcher.cjs` and Connect to `notepad_service.cjs`

**Files:**
- Modify: `resources/app/services/app_launcher.cjs`
- Test: `tests/app_launcher_notepad.test.cjs`

**Interfaces:**
- Consumes: `notepadService.launchNotepad()` from `resources/app/services/notepad_service.cjs`
- Produces: Clean `appLauncher.launchApplication('Notepad')` delegation.

- [ ] **Step 1: Remove fragile cmd/FastWindow hardcoded hacks in `app_launcher.cjs`**
Remove lines 745-756 in `resources/app/services/app_launcher.cjs`.
Delegate the Notepad special case cleanly to `notepadService.launchNotepad()`.

- [ ] **Step 2: Run tests to verify app launcher cleanly resolves and launches Notepad**
Run: `node --test tests/all_apps_launch.test.cjs`
Expected: PASS.

---

### Task 3: Upgrade `task_sequence_engine.cjs` to Use `notepad_service.cjs`

**Files:**
- Modify: `resources/app/services/task_sequence_engine.cjs`
- Test: `tests/task_sequence_engine.test.cjs`

**Interfaces:**
- Consumes: `notepadService.openAndType(text)`
- Produces: Atomic handling for compound open+type steps.

- [ ] **Step 1: Update `TaskSequenceEngine` step dispatch**
In `dispatchNativeStep`:
- When step is `open notepad` followed by or combined with `type [text]` or when `this.lastTargetApp === 'notepad'`:
  Use `notepadService.openAndType(text)` or `notepadService.typeTextIntoNotepad(text)`.
- Ensure focus is guaranteed on Notepad before typing.
- Remove redundant window focus fallbacks that fail on Windows 11.

- [ ] **Step 2: Add compound task deduplication**
Normalize tasks in `executeSequence` so that equivalent sequences (e.g. with leading filler words like 'Listen') share cooldown keys, preventing concurrent double-execution.

- [ ] **Step 3: Run task sequence tests**
Run: `node --test tests/task_sequence_engine.test.cjs`
Expected: PASS.

---

### Task 4: Clean `server.cjs` and Remove Old Fragile Hacks

**Files:**
- Modify: `resources/app/dist/server.cjs`
- Test: `tests/notepad_and_typing.test.cjs`

**Interfaces:**
- Clean tool calls for `openApplication`, `typeText`, and `executeTaskSequence`.

- [ ] **Step 1: Clean `server.cjs` Notepad handling**
- Remove fast-path regex workarounds that bypass error handling in `executeComputerTask`.
- Replace direct `typeText` targetApp routing with `notepadService` when targetApp is Notepad.
- Protect `closeWindow` and `closeApplication` so Notepad can never be closed without an explicit user command to close it.
- Fix the `ws` undefined reference in vision metrics at line 11451.

- [ ] **Step 2: Run all Notepad and typing tests**
Run: `node --test tests/notepad_and_typing.test.cjs`
Expected: PASS.

---

### Task 5: End-to-End Verification

**Files:**
- Test: `tests/e2e_notepad_suzi.test.cjs`

- [ ] **Step 1: Write E2E test for "open notepad and type hello from suzi"**
Verify that executing the full sequence:
1. Opens Notepad.
2. Focuses Notepad.
3. Types "hello from suzi".
4. Notepad remains open and running.
5. Zero crashes or unhandled exceptions occur.

- [ ] **Step 2: Execute E2E test and verify running process**
Run: `node --test tests/e2e_notepad_suzi.test.cjs`
Check running Notepad process and window.
Expected: PASS.
