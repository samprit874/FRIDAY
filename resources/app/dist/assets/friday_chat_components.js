/**
 * FRIDAY Chat Custom Components
 * ThoughtLine & PromptBar Components with SVG animations, canvas particles, and sound integration
 */

(function (global) {
  'use strict';

  // 1. Inject Component Styles
  function injectStyles() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('friday-chat-components-styles')) return;

    const style = document.createElement('style');
    style.id = 'friday-chat-components-styles';
    style.textContent = `
      /* ThoughtLine Animations */
      @keyframes thought-line-shimmer {
        0% { background-position: -200% 0; }
        100% { background-position: 200% 0; }
      }

      @keyframes thought-sparkle-pulse {
        0%, 100% { transform: scale(1) rotate(0deg); opacity: 0.85; filter: drop-shadow(0 0 2px var(--chat-accent, #6366f1)); }
        50% { transform: scale(1.22) rotate(15deg); opacity: 1; filter: drop-shadow(0 0 7px var(--chat-accent, #6366f1)); }
      }

      @keyframes thought-check-pop {
        0% { transform: scale(0.6); opacity: 0; }
        60% { transform: scale(1.25); opacity: 1; }
        100% { transform: scale(1); opacity: 1; }
      }

      /* PromptBar Animations */
      @keyframes prompt-bar-pop {
        0% { transform: scale(0.96) translateY(4px); opacity: 0.8; }
        60% { transform: scale(1.01) translateY(-1px); opacity: 1; }
        100% { transform: scale(1) translateY(0); opacity: 1; }
      }

      @keyframes pb-dictate-pulse {
        0%, 100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.4); transform: scale(1); }
        50% { box-shadow: 0 0 0 6px rgba(239, 68, 68, 0); transform: scale(1.08); }
      }

      /* --- ThoughtLine Component Styling --- */
      .friday-thoughtline {
        position: relative;
        margin: 8px 0 14px 0;
        padding: 9px 14px;
        background: var(--chat-surface, rgba(255, 255, 255, 0.03));
        border: 1px solid var(--chat-border, rgba(255, 255, 255, 0.08));
        border-radius: 12px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 13px;
        color: var(--chat-text, #f3f4f6);
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
        transition: border-color 0.3s ease, background 0.3s ease, box-shadow 0.3s ease;
        overflow: hidden;
      }

      .friday-thoughtline.settled {
        background: rgba(255, 255, 255, 0.015);
        border-color: rgba(255, 255, 255, 0.05);
        box-shadow: none;
      }

      .thoughtline-header {
        display: flex;
        align-items: center;
        gap: 9px;
        cursor: pointer;
        user-select: none;
      }

      .thoughtline-sparkle {
        width: 16px;
        height: 16px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--chat-accent, #6366f1);
        animation: thought-sparkle-pulse 2s ease-in-out infinite;
        transition: transform 0.3s ease;
      }

      .friday-thoughtline.settled .thoughtline-sparkle {
        animation: none;
        opacity: 0.7;
        color: #10b981;
      }

      .thoughtline-sparkle svg {
        width: 16px;
        height: 16px;
        fill: currentColor;
      }

      .thoughtline-label {
        font-weight: 500;
        letter-spacing: 0.2px;
        flex-grow: 1;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        background: linear-gradient(90deg, var(--chat-text, #f3f4f6) 0%, var(--chat-accent, #818cf8) 50%, var(--chat-text, #f3f4f6) 100%);
        background-size: 200% auto;
        -webkit-background-clip: text;
        -webkit-text-fill-color: transparent;
        animation: thought-line-shimmer 2.8s linear infinite;
      }

      .friday-thoughtline.settled .thoughtline-label {
        animation: none;
        background: none;
        -webkit-text-fill-color: initial;
        color: rgba(255, 255, 255, 0.65);
        font-weight: 400;
      }

      .thoughtline-timer {
        font-variant-numeric: tabular-nums;
        font-size: 11.5px;
        color: rgba(255, 255, 255, 0.45);
        margin-right: 4px;
        font-weight: 500;
      }

      .thoughtline-chevron {
        width: 14px;
        height: 14px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: rgba(255, 255, 255, 0.4);
        transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
      }

      .thoughtline-chevron.expanded {
        transform: rotate(180deg);
      }

      .thoughtline-chevron svg {
        width: 12px;
        height: 12px;
        stroke: currentColor;
        stroke-width: 2;
        fill: none;
      }

      .thoughtline-steps {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid rgba(255, 255, 255, 0.06);
        display: flex;
        flex-direction: column;
        gap: 6px;
        max-height: 240px;
        opacity: 1;
        filter: blur(0px);
        transition: max-height 0.3s ease, opacity 0.3s ease, filter 0.3s ease, margin 0.3s ease, padding 0.3s ease;
        overflow-y: auto;
      }

      .thoughtline-steps.collapsed {
        max-height: 0;
        opacity: 0;
        filter: blur(2px);
        margin-top: 0;
        padding-top: 0;
        border-top-color: transparent;
        pointer-events: none;
      }

      .thought-step-item {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        color: rgba(255, 255, 255, 0.7);
        padding: 2px 0;
      }

      .thought-step-icon {
        width: 14px;
        height: 14px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .thought-step-item.completed .thought-step-icon {
        color: #10b981;
        animation: thought-check-pop 0.25s ease-out;
      }

      .thought-step-item.active .thought-step-icon {
        color: var(--chat-accent, #6366f1);
      }

      .thought-step-dot {
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: currentColor;
      }

      .thought-step-text {
        flex-grow: 1;
      }

      /* --- PromptBar Component Styling --- */
      .friday-promptbar {
        position: relative;
        display: flex;
        flex-direction: column;
        background: var(--pb-bg, rgba(18, 18, 22, 0.95));
        border: 1px solid var(--chat-border, rgba(255, 255, 255, 0.1));
        border-radius: 16px;
        padding: 8px 12px;
        margin: 8px 0;
        color: var(--pb-ink, #ffffff);
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.25);
        animation: prompt-bar-pop 0.3s cubic-bezier(0.16, 1, 0.3, 1);
        backdrop-filter: blur(16px);
        transition: border-color 0.25s ease, box-shadow 0.25s ease;
      }

      .friday-promptbar:focus-within {
        border-color: var(--chat-accent, #6366f1);
        box-shadow: 0 6px 24px rgba(99, 102, 241, 0.15), 0 0 0 1px var(--chat-accent, #6366f1);
      }

      .friday-promptbar.effort-max {
        border-color: rgba(245, 158, 11, 0.4);
      }

      .friday-promptbar.effort-max:focus-within {
        border-color: rgba(245, 158, 11, 0.8);
        box-shadow: 0 6px 28px rgba(245, 158, 11, 0.2), 0 0 12px rgba(245, 158, 11, 0.25);
      }

      .pb-particle-canvas {
        position: absolute;
        top: -3px;
        left: -3px;
        right: -3px;
        bottom: -3px;
        width: calc(100% + 6px);
        height: calc(100% + 6px);
        pointer-events: none;
        border-radius: 18px;
        z-index: 0;
        opacity: 0;
        transition: opacity 0.4s ease;
      }

      .friday-promptbar.effort-max .pb-particle-canvas {
        opacity: 1;
      }

      .pb-inner-container {
        position: relative;
        z-index: 1;
        display: flex;
        flex-direction: column;
        width: 100%;
      }

      /* Attachments area */
      .pb-attachments {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 6px;
        padding-bottom: 4px;
      }

      .pb-attachments:empty {
        display: none;
      }

      .pb-attachment-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 8px;
        padding: 4px 8px;
        font-size: 11.5px;
        color: #e5e7eb;
        max-width: 220px;
        animation: prompt-bar-pop 0.2s ease-out;
      }

      .pb-attachment-name {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .pb-attachment-remove {
        background: none;
        border: none;
        color: rgba(255, 255, 255, 0.5);
        cursor: pointer;
        padding: 0 2px;
        font-size: 13px;
        line-height: 1;
        border-radius: 4px;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .pb-attachment-remove:hover {
        color: #ef4444;
        background: rgba(239, 68, 68, 0.15);
      }

      /* Input Row */
      .pb-input-row {
        display: flex;
        align-items: flex-end;
        gap: 8px;
        width: 100%;
      }

      .pb-attach-btn {
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 10px;
        width: 32px;
        height: 32px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: rgba(255, 255, 255, 0.65);
        cursor: pointer;
        flex-shrink: 0;
        margin-bottom: 2px;
        transition: all 0.2s ease;
      }

      .pb-attach-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        color: #ffffff;
        border-color: rgba(255, 255, 255, 0.2);
      }

      .pb-attach-btn svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        stroke-width: 2;
        fill: none;
      }

      .pb-textarea-wrapper {
        flex-grow: 1;
        position: relative;
        display: flex;
      }

      .pb-textarea {
        width: 100%;
        background: transparent;
        border: none;
        outline: none;
        color: var(--pb-ink, #ffffff);
        font-family: inherit;
        font-size: 13.5px;
        line-height: 1.5;
        resize: none;
        max-height: 180px;
        min-height: 32px;
        height: 32px;
        padding: 5px 2px;
        box-sizing: border-box;
      }

      .pb-textarea::placeholder {
        color: rgba(255, 255, 255, 0.35);
      }

      .pb-actions-right {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
        margin-bottom: 2px;
      }

      .pb-dictate-btn {
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 10px;
        width: 32px;
        height: 32px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: rgba(255, 255, 255, 0.65);
        cursor: pointer;
        transition: all 0.2s ease;
      }

      .pb-dictate-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        color: #ffffff;
      }

      .pb-dictate-btn.active {
        background: rgba(239, 68, 68, 0.2);
        border-color: #ef4444;
        color: #ef4444;
        animation: pb-dictate-pulse 1.5s infinite;
      }

      .pb-dictate-btn svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        stroke-width: 2;
        fill: none;
      }

      .pb-send-btn {
        background: var(--chat-accent, #6366f1);
        border: none;
        border-radius: 10px;
        width: 32px;
        height: 32px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #ffffff;
        cursor: pointer;
        transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
        box-shadow: 0 2px 6px rgba(99, 102, 241, 0.35);
      }

      .pb-send-btn:hover {
        transform: scale(1.05);
        filter: brightness(1.15);
      }

      .pb-send-btn:active {
        transform: scale(0.95);
      }

      .friday-promptbar.generating .pb-send-btn {
        background: #ef4444;
        box-shadow: 0 2px 8px rgba(239, 68, 68, 0.4);
      }

      .pb-send-glyph-svg {
        width: 18px;
        height: 18px;
        fill: currentColor;
      }

      .pb-send-path {
        transition: d 0.25s cubic-bezier(0.16, 1, 0.3, 1);
      }

      /* Controls Row (Model & Effort) */
      .pb-controls-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-top: 6px;
        padding-top: 6px;
        border-top: 1px solid rgba(255, 255, 255, 0.05);
        font-size: 11.5px;
        color: rgba(255, 255, 255, 0.55);
      }

      .pb-model-selector-container {
        position: relative;
      }

      .pb-model-btn {
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 6px;
        padding: 3px 8px;
        color: rgba(255, 255, 255, 0.8);
        font-size: 11.5px;
        font-family: inherit;
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 5px;
        transition: all 0.2s ease;
      }

      .pb-model-btn:hover {
        background: rgba(255, 255, 255, 0.08);
        color: #ffffff;
      }

      .pb-model-btn svg {
        width: 10px;
        height: 10px;
        stroke: currentColor;
        stroke-width: 2;
        fill: none;
      }

      .pb-model-menu {
        position: absolute;
        bottom: calc(100% + 6px);
        left: 0;
        background: var(--pb-menu, rgba(24, 24, 28, 0.95));
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 10px;
        padding: 4px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
        backdrop-filter: blur(12px);
        z-index: 50;
        min-width: 180px;
        display: none;
        flex-direction: column;
        gap: 2px;
      }

      .pb-model-menu.open {
        display: flex;
      }

      .pb-model-item {
        background: none;
        border: none;
        border-radius: 6px;
        padding: 6px 10px;
        text-align: left;
        color: rgba(255, 255, 255, 0.85);
        font-size: 12px;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        transition: background 0.15s ease;
      }

      .pb-model-item:hover {
        background: rgba(255, 255, 255, 0.1);
        color: #ffffff;
      }

      .pb-model-item.selected {
        color: var(--chat-accent, #818cf8);
        font-weight: 500;
        background: rgba(99, 102, 241, 0.12);
      }

      /* Effort Slider & Tooltip */
      .pb-effort-container {
        position: relative;
        display: flex;
        align-items: center;
        gap: 8px;
      }

      .pb-effort-label {
        font-size: 11px;
        color: rgba(255, 255, 255, 0.45);
        cursor: help;
        display: flex;
        align-items: center;
        gap: 4px;
      }

      .pb-effort-slider {
        display: flex;
        align-items: center;
        background: rgba(255, 255, 255, 0.05);
        border-radius: 12px;
        padding: 2px;
        gap: 2px;
      }

      .pb-effort-pip {
        padding: 2px 7px;
        border-radius: 9px;
        font-size: 10.5px;
        color: rgba(255, 255, 255, 0.5);
        cursor: pointer;
        transition: all 0.2s ease;
        user-select: none;
      }

      .pb-effort-pip:hover {
        color: #ffffff;
        background: rgba(255, 255, 255, 0.08);
      }

      .pb-effort-pip.active {
        color: #ffffff;
        background: var(--chat-accent, #6366f1);
        font-weight: 600;
      }

      .friday-promptbar.effort-max .pb-effort-pip.active {
        background: linear-gradient(135deg, #f59e0b, #ef4444);
        box-shadow: 0 0 8px rgba(245, 158, 11, 0.5);
      }

      .pb-effort-tooltip {
        position: absolute;
        bottom: calc(100% + 8px);
        right: 0;
        background: rgba(18, 18, 22, 0.95);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 8px;
        padding: 6px 10px;
        font-size: 11px;
        color: #d1d5db;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
        pointer-events: none;
        opacity: 0;
        transform: translateY(4px);
        transition: opacity 0.2s ease, transform 0.2s ease;
        white-space: nowrap;
        z-index: 60;
      }

      .pb-effort-container:hover .pb-effort-tooltip {
        opacity: 1;
        transform: translateY(0);
      }

      /* Sources popup menu (@) */
      .pb-sources-menu {
        position: absolute;
        bottom: calc(100% + 8px);
        left: 0;
        background: var(--pb-menu, rgba(24, 24, 28, 0.95));
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 12px;
        padding: 6px;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
        backdrop-filter: blur(14px);
        z-index: 55;
        min-width: 210px;
        display: none;
        flex-direction: column;
        gap: 3px;
      }

      .pb-sources-menu.open {
        display: flex;
      }

      .pb-sources-item {
        background: none;
        border: none;
        border-radius: 8px;
        padding: 7px 10px;
        text-align: left;
        color: rgba(255, 255, 255, 0.85);
        font-size: 12.5px;
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 8px;
        transition: background 0.15s ease;
      }

      .pb-sources-item:hover {
        background: rgba(255, 255, 255, 0.1);
        color: #ffffff;
      }
    `;

    if (document.head) {
      document.head.appendChild(style);
    }
  }

  injectStyles();

  // ----------------------------------------------------
  // SVG Icon Helpers
  // ----------------------------------------------------
  const SVG_SPARKLE = `<svg viewBox="0 0 24 24"><path d="M12 2L14.2 9.2L21.4 11.4L14.2 13.6L12 20.8L9.8 13.6L2.6 11.4L9.8 9.2Z"/></svg>`;
  const SVG_CHECK = `<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
  const SVG_CHEVRON_DOWN = `<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>`;
  const SVG_ATTACH_PLUS = `<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>`;
  const SVG_MIC = `<svg viewBox="0 0 24 24"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>`;

  // SVG Paths for SendGlyph morphing
  const PATH_ARROW_UP = 'M 12 3 L 4 11 L 8.5 11 L 8.5 21 L 15.5 21 L 15.5 11 L 20 11 Z';
  const PATH_SQUARE_STOP = 'M 6 6 L 6 6 L 6 18 L 6 18 L 18 18 L 18 18 L 18 6 Z';

  // ----------------------------------------------------
  // Component 1: ThoughtLine
  // ----------------------------------------------------
  function createThoughtLineElement(options) {
    injectStyles();

    const opts = options || {};
    const initialSteps = Array.isArray(opts.steps) ? [...opts.steps] : [];
    const initialLabel = opts.label || 'Thinking...';
    const doneLabel = opts.doneLabel || 'Thought for 0.0s';
    const onSettleCallback = typeof opts.onSettle === 'function' ? opts.onSettle : null;

    const root = document.createElement('div');
    root.className = 'friday-thoughtline';

    // Header container
    const header = document.createElement('div');
    header.className = 'thoughtline-header';

    // Sparkle Glyph
    const sparkle = document.createElement('div');
    sparkle.className = 'thoughtline-sparkle';
    sparkle.innerHTML = SVG_SPARKLE;

    // Label / Shimmer
    const label = document.createElement('div');
    label.className = 'thoughtline-label';
    label.textContent = initialLabel;

    // Timer
    const timer = document.createElement('div');
    timer.className = 'thoughtline-timer';
    timer.textContent = '0.0s';

    // Chevron
    const chevron = document.createElement('div');
    chevron.className = 'thoughtline-chevron';
    chevron.innerHTML = SVG_CHEVRON_DOWN;

    header.appendChild(sparkle);
    header.appendChild(label);
    header.appendChild(timer);
    header.appendChild(chevron);

    // Steps container
    const stepsContainer = document.createElement('div');
    stepsContainer.className = 'thoughtline-steps';

    root.appendChild(header);
    root.appendChild(stepsContainer);

    let steps = [];
    let isSettled = false;
    let isCollapsed = false;
    let startTime = Date.now();
    let timerInterval = null;

    // Timer loop
    timerInterval = setInterval(() => {
      if (isSettled) return;
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      timer.textContent = `${elapsed}s`;
    }, 100);
    if (timerInterval && typeof timerInterval.unref === 'function') {
      timerInterval.unref();
    }

    function renderStep(stepText, isDone) {
      const item = document.createElement('div');
      item.className = 'thought-step-item' + (isDone ? ' completed' : ' active');

      const icon = document.createElement('div');
      icon.className = 'thought-step-icon';
      if (isDone) {
        icon.innerHTML = SVG_CHECK;
      } else {
        const dot = document.createElement('div');
        dot.className = 'thought-step-dot';
        icon.appendChild(dot);
      }

      const text = document.createElement('div');
      text.className = 'thought-step-text';
      text.textContent = stepText;

      item.appendChild(icon);
      item.appendChild(text);
      return item;
    }

    function refreshSteps() {
      // Clear existing
      while (stepsContainer.firstChild) {
        stepsContainer.removeChild(stepsContainer.firstChild);
      }
      steps.forEach((s, idx) => {
        const isDone = isSettled || idx < steps.length - 1;
        const item = renderStep(s, isDone);
        stepsContainer.appendChild(item);
      });
    }

    // Populate initial steps
    if (initialSteps.length > 0) {
      steps = [...initialSteps];
      refreshSteps();
    }

    function toggleCollapse() {
      isCollapsed = !isCollapsed;
      if (isCollapsed) {
        stepsContainer.classList.add('collapsed');
        chevron.classList.remove('expanded');
      } else {
        stepsContainer.classList.remove('collapsed');
        chevron.classList.add('expanded');
      }
    }

    header.addEventListener('click', () => {
      toggleCollapse();
    });

    // Public methods on root element
    root.addStep = function (stepText) {
      if (!stepText) return;
      steps.push(String(stepText));
      label.textContent = String(stepText);
      refreshSteps();
    };

    root.setSteps = function (newSteps) {
      if (!Array.isArray(newSteps)) return;
      steps = [...newSteps];
      if (steps.length > 0) {
        label.textContent = steps[steps.length - 1];
      }
      refreshSteps();
    };

    root.settle = function (settleOpts) {
      if (isSettled) return;
      isSettled = true;

      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }

      const finalDuration = (settleOpts && settleOpts.duration) 
        ? settleOpts.duration 
        : `${((Date.now() - startTime) / 1000).toFixed(1)}s`;

      const finalLabel = (settleOpts && settleOpts.doneLabel)
        ? settleOpts.doneLabel
        : (opts.doneLabel || `Thought for ${finalDuration}`);

      label.textContent = finalLabel;
      root.classList.add('settled');

      // Refresh all step checkmarks to done
      refreshSteps();

      // Collapse steps trace by default on settle
      isCollapsed = true;
      stepsContainer.classList.add('collapsed');
      chevron.classList.remove('expanded');

      if (onSettleCallback) {
        try {
          onSettleCallback({ duration: finalDuration, steps: [...steps] });
        } catch (e) {
          console.error('[ThoughtLine] onSettle error:', e);
        }
      }
    };

    root.toggleCollapse = toggleCollapse;

    root.isSettled = function () {
      return isSettled;
    };

    root.destroy = function () {
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
    };

    return root;
  }

  // ----------------------------------------------------
  // Component 2: PromptBar with Particle Canvas
  // ----------------------------------------------------
  function createPromptBarElement(options) {
    injectStyles();

    const opts = options || {};
    const placeholder = opts.placeholder || 'Ask FRIDAY anything...';
    const models = Array.isArray(opts.models) && opts.models.length > 0
      ? opts.models
      : ['FRIDAY Nova (Default)', 'FRIDAY Pro', 'FRIDAY Ultra', 'Gemini Flash'];
    const efforts = Array.isArray(opts.efforts) && opts.efforts.length > 0
      ? opts.efforts
      : ['Low', 'Medium', 'High', 'Extra', 'Max'];

    const onSend = typeof opts.onSend === 'function' ? opts.onSend : () => {};
    const onStop = typeof opts.onStop === 'function' ? opts.onStop : () => {};
    const onAttach = typeof opts.onAttach === 'function' ? opts.onAttach : () => {};
    const onDictate = typeof opts.onDictate === 'function' ? opts.onDictate : () => {};

    const root = document.createElement('div');
    root.className = 'friday-promptbar';

    // Particle Canvas for "Max" effort
    const canvas = document.createElement('canvas');
    canvas.className = 'pb-particle-canvas';
    root.appendChild(canvas);

    const inner = document.createElement('div');
    inner.className = 'pb-inner-container';
    root.appendChild(inner);

    // Attachments container
    const attachmentsContainer = document.createElement('div');
    attachmentsContainer.className = 'pb-attachments';
    inner.appendChild(attachmentsContainer);

    // Input Row
    const inputRow = document.createElement('div');
    inputRow.className = 'pb-input-row';
    inner.appendChild(inputRow);

    // Attach / Sources (+) button
    const attachBtn = document.createElement('button');
    attachBtn.className = 'pb-attach-btn';
    attachBtn.setAttribute('title', 'Add sources or context (@)');
    attachBtn.innerHTML = SVG_ATTACH_PLUS;
    inputRow.appendChild(attachBtn);

    // Textarea wrapper
    const textareaWrapper = document.createElement('div');
    textareaWrapper.className = 'pb-textarea-wrapper';
    inputRow.appendChild(textareaWrapper);

    const textarea = document.createElement('textarea');
    textarea.className = 'pb-textarea';
    textarea.setAttribute('placeholder', placeholder);
    textarea.setAttribute('rows', '1');
    textareaWrapper.appendChild(textarea);

    // Actions Right (Send/Stop button, mic removed as requested)
    const actionsRight = document.createElement('div');
    actionsRight.className = 'pb-actions-right';
    inputRow.appendChild(actionsRight);

    // Optional Dictate button (disabled by default)
    let dictateBtn = null;
    if (opts.showDictate === true) {
      dictateBtn = document.createElement('button');
      dictateBtn.className = 'pb-dictate-btn';
      dictateBtn.setAttribute('title', 'Voice Dictation');
      dictateBtn.innerHTML = SVG_MIC;
      actionsRight.appendChild(dictateBtn);
    }

    // Send / Stop button with SVG Morphing Glyph
    const sendBtn = document.createElement('button');
    sendBtn.className = 'pb-send-btn';
    sendBtn.setAttribute('title', 'Send message');

    const sendSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    sendSvg.setAttribute('viewBox', '0 0 24 24');
    sendSvg.setAttribute('class', 'pb-send-glyph-svg');

    const sendPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    sendPath.setAttribute('class', 'pb-send-path');
    sendPath.setAttribute('d', PATH_ARROW_UP);
    sendSvg.appendChild(sendPath);
    sendBtn.appendChild(sendSvg);
    actionsRight.appendChild(sendBtn);

    // Controls Row (Effort only - model selection section removed as requested)
    const controlsRow = document.createElement('div');
    controlsRow.className = 'pb-controls-row';
    inner.appendChild(controlsRow);

    // Optional Model Selector Container (disabled by default)
    let selectedModel = models[0] || 'default';
    let modelMenu = null;
    if (opts.showModelSelector === true) {
      const modelContainer = document.createElement('div');
      modelContainer.className = 'pb-model-selector-container';
      controlsRow.appendChild(modelContainer);

      const modelBtn = document.createElement('button');
      modelBtn.className = 'pb-model-btn';
      modelBtn.innerHTML = `<span>${selectedModel}</span> ${SVG_CHEVRON_DOWN}`;
      modelContainer.appendChild(modelBtn);

      modelMenu = document.createElement('div');
      modelMenu.className = 'pb-model-menu';
      modelContainer.appendChild(modelMenu);

      models.forEach(m => {
        const item = document.createElement('button');
        item.className = 'pb-model-item' + (m === selectedModel ? ' selected' : '');
        item.textContent = m;
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          selectedModel = m;
          modelBtn.innerHTML = `<span>${m}</span> ${SVG_CHEVRON_DOWN}`;
          modelMenu.querySelectorAll('.pb-model-item').forEach(el => {
            el.classList.toggle('selected', el.textContent === m);
          });
          modelMenu.classList.remove('open');
        });
        modelMenu.appendChild(item);
      });

      modelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sourcesMenu.classList.remove('open');
        modelMenu.classList.toggle('open');
      });
    }

    // Effort Slider & Help Tooltip
    const effortContainer = document.createElement('div');
    effortContainer.className = 'pb-effort-container';
    controlsRow.appendChild(effortContainer);

    const effortLabel = document.createElement('span');
    effortLabel.className = 'pb-effort-label';
    effortLabel.innerHTML = '⚡ Effort:';
    effortContainer.appendChild(effortLabel);

    const effortSlider = document.createElement('div');
    effortSlider.className = 'pb-effort-slider';
    effortContainer.appendChild(effortSlider);

    let selectedEffort = 'Medium';
    if (!efforts.includes('Medium')) {
      selectedEffort = efforts[0];
    }

    const effortPips = [];
    efforts.forEach(eff => {
      const pip = document.createElement('span');
      pip.className = 'pb-effort-pip' + (eff === selectedEffort ? ' active' : '');
      pip.textContent = eff;
      pip.addEventListener('click', () => {
        setEffort(eff);
      });
      effortSlider.appendChild(pip);
      effortPips.push({ eff, el: pip });
    });

    const effortTooltip = document.createElement('div');
    effortTooltip.className = 'pb-effort-tooltip';
    effortTooltip.textContent = 'Effort controls reasoning tokens: Low (fast), Medium (balanced), High (deep), Extra (multi-step), Max (canvas sparks)';
    effortContainer.appendChild(effortTooltip);

    // Sources Popup Menu (@ / + button)
    const sourcesMenu = document.createElement('div');
    sourcesMenu.className = 'pb-sources-menu';
    inner.appendChild(sourcesMenu);

    const sourceOptions = [
      { id: 'file', label: '📄 Files & Documents', action: () => onAttach('file') },
      { id: 'screen', label: '🖥️ Screen Context', action: () => onAttach('screen') },
      { id: 'web', label: '🌐 Web Search', action: () => onAttach('web') },
      { id: 'memory', label: '🧠 Memory & Notes', action: () => onAttach('memory') }
    ];

    sourceOptions.forEach(opt => {
      const item = document.createElement('button');
      item.className = 'pb-sources-item';
      item.textContent = opt.label;
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        sourcesMenu.classList.remove('open');
        try { opt.action(); } catch (err) {}
      });
      sourcesMenu.appendChild(item);
    });

    attachBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (modelMenu) modelMenu.classList.remove('open');
      sourcesMenu.classList.toggle('open');
      try { onAttach(); } catch (err) {}
    });

    // Close popups on document click
    function handleDocumentClick() {
      if (modelMenu) modelMenu.classList.remove('open');
      sourcesMenu.classList.remove('open');
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('click', handleDocumentClick);
    }

    // State
    let isGenerating = false;
    let isDictating = false;
    let attachments = [];
    let particleAnimId = null;
    let particles = [];
    let typingEnergy = 0;

    // Auto-resizing textarea
    function autoResizeTextarea() {
      textarea.style.height = 'auto';
      const scrollH = textarea.scrollHeight || 32;
      const newHeight = Math.min(Math.max(scrollH, 32), 180);
      textarea.style.height = newHeight + 'px';
    }

    textarea.addEventListener('input', () => {
      autoResizeTextarea();
      // Add particle energy boost on typing when effort is Max
      if (selectedEffort === 'Max') {
        typingEnergy = Math.min(typingEnergy + 0.4, 2.0);
        if (particles.length < 50) {
          spawnSparks(6);
        }
      }
    });

    textarea.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
      if (e.key === '@') {
        sourcesMenu.classList.add('open');
      }
    });

    // Send / Stop handler
    function handleSend() {
      if (isGenerating) {
        onStop();
        return;
      }

      const text = (textarea.value || '').trim();
      if (!text && attachments.length === 0) return;

      const payload = {
        text,
        model: selectedModel,
        effort: selectedEffort,
        attachments: [...attachments]
      };

      onSend(payload);
      textarea.value = '';
      autoResizeTextarea();
    }

    sendBtn.addEventListener('click', () => {
      handleSend();
    });

    // Dictate button handler
    if (dictateBtn) {
      dictateBtn.addEventListener('click', () => {
        isDictating = !isDictating;
        dictateBtn.classList.toggle('active', isDictating);
        onDictate(isDictating);
      });
    }

    // Effort setter
    function setEffort(eff) {
      selectedEffort = eff;
      effortPips.forEach(p => {
        p.el.classList.toggle('active', p.eff === eff);
      });

      if (eff === 'Max') {
        root.classList.add('effort-max');
        startParticleSystem();
      } else {
        root.classList.remove('effort-max');
        stopParticleSystem();
      }
    }

    // ----------------------------------------------------
    // Particle Spark System (Active on 'Max' Effort)
    // ----------------------------------------------------
    function initCanvas() {
      if (!canvas || typeof canvas.getContext !== 'function') return null;
      const rect = root.getBoundingClientRect ? root.getBoundingClientRect() : { width: 400, height: 80 };
      canvas.width = rect.width + 12;
      canvas.height = rect.height + 12;
      return canvas.getContext('2d');
    }

    function spawnSparks(count) {
      const w = canvas.width || 400;
      const h = canvas.height || 80;
      for (let i = 0; i < count; i++) {
        // Spawn along perimeter of promptbar
        let x, y;
        const edge = Math.floor(Math.random() * 4);
        if (edge === 0) { x = Math.random() * w; y = 2; }
        else if (edge === 1) { x = w - 2; y = Math.random() * h; }
        else if (edge === 2) { x = Math.random() * w; y = h - 2; }
        else { x = 2; y = Math.random() * h; }

        particles.push({
          x,
          y,
          vx: (Math.random() - 0.5) * (1.5 + typingEnergy * 2),
          vy: (Math.random() - 0.5) * (1.5 + typingEnergy * 2),
          size: Math.random() * 2 + 1,
          alpha: 1,
          color: Math.random() > 0.4 ? '#f59e0b' : (Math.random() > 0.5 ? '#ef4444' : '#818cf8'),
          life: 0,
          maxLife: 35 + Math.random() * 25
        });
      }
    }

    function updateParticles() {
      if (selectedEffort !== 'Max' || !particleAnimId) return;

      const ctx = canvas.getContext ? canvas.getContext('2d') : null;
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (particles.length < 24 && Math.random() < 0.6) {
        spawnSparks(2);
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.life++;
        p.alpha = Math.max(0, 1 - (p.life / p.maxLife));

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.alpha;
        ctx.fill();

        if (p.life >= p.maxLife || p.alpha <= 0) {
          particles.splice(i, 1);
        }
      }

      ctx.globalAlpha = 1;
      typingEnergy = Math.max(0, typingEnergy - 0.02);

      if (selectedEffort === 'Max' && particleAnimId) {
        const raf = global.requestAnimationFrame || ((cb) => setTimeout(cb, 16));
        particleAnimId = raf(updateParticles);
      }
    }

    function startParticleSystem() {
      if (particleAnimId) return;
      initCanvas();
      particles = [];
      spawnSparks(12);
      const raf = global.requestAnimationFrame || ((cb) => setTimeout(cb, 16));
      particleAnimId = raf(updateParticles);
    }

    function stopParticleSystem() {
      if (particleAnimId) {
        const caf = global.cancelAnimationFrame || clearTimeout;
        caf(particleAnimId);
        particleAnimId = null;
      }
      particles = [];
      if (canvas && typeof canvas.getContext === 'function') {
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }

    // Attachments manager
    function renderAttachments() {
      while (attachmentsContainer.firstChild) {
        attachmentsContainer.removeChild(attachmentsContainer.firstChild);
      }
      attachments.forEach(att => {
        const chip = document.createElement('div');
        chip.className = 'pb-attachment-chip';
        chip.setAttribute('data-id', att.id);

        const nameSpan = document.createElement('span');
        nameSpan.className = 'pb-attachment-name';
        nameSpan.textContent = att.name || 'File';
        chip.appendChild(nameSpan);

        const removeBtn = document.createElement('button');
        removeBtn.className = 'pb-attachment-remove';
        removeBtn.setAttribute('title', 'Remove');
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          removeAttachment(att.id);
        });
        chip.appendChild(removeBtn);

        attachmentsContainer.appendChild(chip);
      });
    }

    function addAttachment(file) {
      if (!file) return;
      const att = {
        id: file.id || `att-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
        name: file.name || 'Attachment',
        size: file.size || 0,
        type: file.type || 'application/octet-stream',
        url: file.url || null
      };
      attachments.push(att);
      renderAttachments();
      return att;
    }

    function removeAttachment(id) {
      attachments = attachments.filter(a => a.id !== id);
      renderAttachments();
    }

    // Public methods on root element
    root.setGenerating = function (generating) {
      isGenerating = !!generating;
      if (isGenerating) {
        root.classList.add('generating');
        sendBtn.setAttribute('title', 'Stop response');
        sendPath.setAttribute('d', PATH_SQUARE_STOP);
      } else {
        root.classList.remove('generating');
        sendBtn.setAttribute('title', 'Send message');
        sendPath.setAttribute('d', PATH_ARROW_UP);
      }
    };

    root.isGenerating = function () {
      return isGenerating;
    };

    root.getValue = function () {
      return textarea.value;
    };

    root.setValue = function (val) {
      textarea.value = val || '';
      autoResizeTextarea();
    };

    root.clear = function () {
      textarea.value = '';
      attachments = [];
      renderAttachments();
      autoResizeTextarea();
    };

    root.focus = function () {
      textarea.focus();
    };

    root.getEffort = function () {
      return selectedEffort;
    };

    root.setEffort = setEffort;

    root.getModel = function () {
      return selectedModel;
    };

    root.setModel = function (m) {
      if (!m) return;
      selectedModel = m;
      modelBtn.innerHTML = `<span>${m}</span> ${SVG_CHEVRON_DOWN}`;
      modelMenu.querySelectorAll('.pb-model-item').forEach(el => {
        el.classList.toggle('selected', el.textContent === m);
      });
    };

    root.addAttachment = addAttachment;
    root.removeAttachment = removeAttachment;
    root.clearAttachments = function () {
      attachments = [];
      renderAttachments();
    };
    root.getAttachments = function () {
      return [...attachments];
    };

    root.setDictating = function (active) {
      isDictating = !!active;
      dictateBtn.classList.toggle('active', isDictating);
    };

    root.destroy = function () {
      stopParticleSystem();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('click', handleDocumentClick);
      }
    };

    return root;
  }

  // Export to global window object
  global.createThoughtLineElement = createThoughtLineElement;
  global.createPromptBarElement = createPromptBarElement;

})(typeof window !== 'undefined' ? window : globalThis);
