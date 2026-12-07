/**
 * FRIDAY Audio Synthesizer Engine
 * Zero-dependency Web Audio API sound designer for FRIDAY AI Desktop.
 * Provides subtle, tactile feedback for messaging, mode switching, and reactions.
 */
(function(root) {
  'use strict';

  var audioCtx = null;
  var isMuted = false;

  function getAudioContext() {
    if (audioCtx) return audioCtx;
    var AudioContextClass = root.AudioContext || root.webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      audioCtx = new AudioContextClass();
    } catch (e) {
      return null;
    }
    return audioCtx;
  }

  function ensureContextActive(ctx) {
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try {
        var p = ctx.resume();
        if (p && typeof p.catch === 'function') {
          p.catch(function() {});
        }
      } catch (e) {}
    }
  }

  var FridayAudioEffects = {
    /**
     * Set mute state
     * @param {boolean} muted
     */
    setMuted: function(muted) {
      isMuted = !!muted;
    },

    /**
     * Check current mute state
     * @returns {boolean}
     */
    isMuted: function() {
      return isMuted;
    },

    /**
     * playSend: Subtle whoosh click
     * Combines an exponential pitch-dropping snap with a fast whoosh transient.
     */
    playSend: function() {
      if (isMuted) return;
      var ctx = getAudioContext();
      if (!ctx) return;
      ensureContextActive(ctx);

      try {
        var now = ctx.currentTime;

        // Snappy click
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.exponentialRampToValueAtTime(140, now + 0.08);

        gain.gain.setValueAtTime(0.28, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.08);

        // Whoosh transient
        var osc2 = ctx.createOscillator();
        var gain2 = ctx.createGain();
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(180, now);
        osc2.frequency.linearRampToValueAtTime(620, now + 0.06);

        gain2.gain.setValueAtTime(0.12, now);
        gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

        osc2.connect(gain2);
        gain2.connect(ctx.destination);

        osc2.start(now);
        osc2.stop(now + 0.07);
      } catch (err) {
        // Silently tolerate audio failure
      }
    },

    /**
     * playReceive: Warm dual-tone chime
     * Harmonious dual tone (E5 659.25Hz -> B5 987.77Hz) with gentle exponential decay.
     */
    playReceive: function() {
      if (isMuted) return;
      var ctx = getAudioContext();
      if (!ctx) return;
      ensureContextActive(ctx);

      try {
        var now = ctx.currentTime;

        // Note 1: E5
        var osc1 = ctx.createOscillator();
        var gain1 = ctx.createGain();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(659.25, now);

        gain1.gain.setValueAtTime(0.001, now);
        gain1.gain.linearRampToValueAtTime(0.25, now + 0.02);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.35);

        // Note 2: B5 (staggered by 35ms)
        var osc2 = ctx.createOscillator();
        var gain2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(987.77, now + 0.035);

        gain2.gain.setValueAtTime(0.001, now + 0.035);
        gain2.gain.linearRampToValueAtTime(0.20, now + 0.055);
        gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.40);

        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start(now + 0.035);
        osc2.stop(now + 0.40);
      } catch (err) {
        // Silently tolerate audio failure
      }
    },

    /**
     * playReaction: Bubble pop
     * Rapid frequency sweep from 280Hz to 880Hz with a crisp, rounded envelope.
     */
    playReaction: function() {
      if (isMuted) return;
      var ctx = getAudioContext();
      if (!ctx) return;
      ensureContextActive(ctx);

      try {
        var now = ctx.currentTime;
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(280, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.05);
        osc.frequency.exponentialRampToValueAtTime(640, now + 0.09);

        gain.gain.setValueAtTime(0.01, now);
        gain.gain.linearRampToValueAtTime(0.30, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.10);
      } catch (err) {
        // Silently tolerate audio failure
      }
    },

    /**
     * playModeSwitch: Smooth swoosh
     * Gentle fluid frequency swoop for switching between Voice and Chat modes.
     */
    playModeSwitch: function() {
      if (isMuted) return;
      var ctx = getAudioContext();
      if (!ctx) return;
      ensureContextActive(ctx);

      try {
        var now = ctx.currentTime;
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.exponentialRampToValueAtTime(587.33, now + 0.12);
        osc.frequency.exponentialRampToValueAtTime(440, now + 0.22);

        gain.gain.setValueAtTime(0.01, now);
        gain.gain.linearRampToValueAtTime(0.22, now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.22);
      } catch (err) {
        // Silently tolerate audio failure
      }
    }
  };

  root.FridayAudioEffects = FridayAudioEffects;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FridayAudioEffects;
  }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
