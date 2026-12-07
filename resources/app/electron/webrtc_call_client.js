/**
 * FRIDAY Desktop WebRTC Audio Engine (Chromium Native - Studio Grade)
 * Connects laptop microphone and speaker directly to Mom's phone via P2P WebRTC.
 * Uses Opus 48kHz codec with full-band audio for WhatsApp/Telegram/Google Meet grade quality.
 * Bypasses AI model completely for direct, private real-time audio.
 */

class FridayWebRTCAudioClient {
  constructor(signalSender) {
    this.signalSender = signalSender; // function(signal)
    this.peerConnection = null;
    this.localStream = null;
    this.remoteAudioEl = null;
    this.currentCallId = null;
    this.pendingCandidates = [];
    this._initPromise = null;
    this.iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:openrelay.metered.ca:80' },
      {
        urls: 'turn:openrelay.metered.ca:80',
        username: 'openrelay',
        credential: 'openrelay'
      },
      {
        urls: 'turn:openrelay.metered.ca:443',
        username: 'openrelay',
        credential: 'openrelay'
      },
      {
        urls: 'turn:openrelay.metered.ca:443?transport=tcp',
        username: 'openrelay',
        credential: 'openrelay'
      }
    ];
  }

  /**
   * Reorder SDP to prefer Opus 48kHz full-band codec.
   * Moves Opus to the front of the codec list so it wins negotiation.
   */
  _preferOpusCodec(sdp) {
    try {
      const lines = sdp.split('\r\n');
      let opusPayload = null;

      // Find Opus payload type
      for (const line of lines) {
        const match = line.match(/^a=rtpmap:(\d+) opus\/48000\/2/i);
        if (match) {
          opusPayload = match[1];
          break;
        }
      }

      if (!opusPayload) return sdp;

      // Find m=audio line and reorder payload list to put Opus first
      const result = lines.map((line) => {
        if (line.startsWith('m=audio')) {
          const parts = line.split(' ');
          const payloads = parts.slice(3);
          const idx = payloads.indexOf(opusPayload);
          if (idx > 0) {
            payloads.splice(idx, 1);
            payloads.unshift(opusPayload);
          }
          return [...parts.slice(0, 3), ...payloads].join(' ');
        }
        return line;
      });

      // Add fmtp line for Opus maxaveragebitrate and cbr if not present
      const sdpResult = result.join('\r\n');
      const hasFmtp = sdpResult.includes(`a=fmtp:${opusPayload}`);
      if (!hasFmtp) {
        const rtpmapLine = `a=rtpmap:${opusPayload} opus/48000/2`;
        return sdpResult.replace(
          rtpmapLine,
          `${rtpmapLine}\r\na=fmtp:${opusPayload} minptime=10;useinbandfec=1;stereo=0;maxaveragebitrate=128000`
        );
      } else {
        return sdpResult.replace(
          new RegExp(`a=fmtp:${opusPayload} ([^\r\n]+)`),
          (match, params) => {
            if (!params.includes('maxaveragebitrate')) {
              return `a=fmtp:${opusPayload} ${params};maxaveragebitrate=128000`;
            }
            return match;
          }
        );
      }
    } catch (e) {
      console.warn('[WebRTC] SDP Opus preference failed (non-critical):', e);
      return sdp;
    }
  }

  async _initPeerConnection(callId) {
    if (this._initPromise) {
      return this._initPromise;
    }

    this._initPromise = (async () => {
      this.currentCallId = callId;
      this.pendingCandidates = [];

      if (this.peerConnection) {
        this.close();
      }

      console.log('[WebRTC] Initializing RTCPeerConnection for callId:', callId);
      this.peerConnection = new RTCPeerConnection({
        iceServers: this.iceServers,
        iceTransportPolicy: 'all',
        bundlePolicy: 'max-bundle'
      });

      // Capture laptop microphone with full-band audio constraints
      try {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          this.localStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: { ideal: true },
              noiseSuppression: { ideal: true },
              autoGainControl: { ideal: true },
              channelCount: { ideal: 1 },
              sampleRate: { ideal: 48000 },
              sampleSize: { ideal: 16 },
              latency: { ideal: 0 }
            },
            video: false
          });
          const tracks = this.localStream.getAudioTracks();
          console.log('[WebRTC] 🎤 Laptop microphone acquired. Adding tracks:', tracks.length);
          tracks.forEach((track) => {
            this.peerConnection.addTrack(track, this.localStream);
          });
        } else {
          console.error('[WebRTC] navigator.mediaDevices.getUserMedia is NOT supported in this context!');
        }
      } catch (err) {
        console.error('[WebRTC] Error acquiring laptop microphone:', err.name, err.message);
        // Add recvonly transceiver so caller voice can still be heard
        try {
          this.peerConnection.addTransceiver('audio', { direction: 'recvonly' });
        } catch (e) {}
      }

      // Play incoming audio from Mom's phone through laptop speakers
      this.peerConnection.ontrack = (event) => {
        console.log('[WebRTC] 🔊 Received remote audio track from Mom. Track ID:', event.track.id);
        let audioEl = document.getElementById('friday-remote-audio');
        if (!audioEl) {
          audioEl = document.createElement('audio');
          audioEl.id = 'friday-remote-audio';
          audioEl.autoplay = true;
          audioEl.playsInline = true;
          audioEl.volume = 1.0;
          document.body.appendChild(audioEl);
        }
        this.remoteAudioEl = audioEl;
        const stream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
        audioEl.srcObject = stream;
        // Ensure AudioContext is resumed after user gesture
        audioEl.play().then(() => {
          console.log('[WebRTC] Remote audio playback active.');
        }).catch((e) => {
          console.warn('[WebRTC] Remote audio play warning:', e.name, e.message);
          // Retry on next user interaction
          const resume = () => {
            audioEl.play().catch(() => {});
            document.removeEventListener('click', resume);
            document.removeEventListener('keydown', resume);
          };
          document.addEventListener('click', resume, { once: true });
          document.addEventListener('keydown', resume, { once: true });
        });
      };

      // Send local ICE candidates to Mom's phone via signaling
      this.peerConnection.onicecandidate = (event) => {
        if (event.candidate && this.signalSender) {
          console.log('[WebRTC] ❄️ Local ICE candidate generated:', event.candidate.candidate);
          const candObj = event.candidate.toJSON ? event.candidate.toJSON() : {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex
          };
          this.signalSender({
            type: 'webrtc_ice',
            callId: this.currentCallId,
            candidate: candObj
          });
        } else if (!event.candidate) {
          console.log('[WebRTC] ❄️ End of local ICE candidates.');
        }
      };

      this.peerConnection.oniceconnectionstatechange = () => {
        console.log('[WebRTC] ICE connection state changed:', this.peerConnection.iceConnectionState);
        // If ICE disconnected, attempt restart
        if (this.peerConnection.iceConnectionState === 'disconnected') {
          console.warn('[WebRTC] ICE disconnected — attempting ICE restart...');
          setTimeout(() => {
            if (this.peerConnection && this.peerConnection.iceConnectionState !== 'connected') {
              this.peerConnection.restartIce();
            }
          }, 2000);
        }
      };

      this.peerConnection.onconnectionstatechange = () => {
        console.log('[WebRTC] PeerConnection state changed:', this.peerConnection.connectionState);
      };

      this.peerConnection.onicegatheringstatechange = () => {
        console.log('[WebRTC] ICE gathering state:', this.peerConnection.iceGatheringState);
      };
    })();

    try {
      await this._initPromise;
    } finally {
      this._initPromise = null;
    }
  }

  async acceptCall(callId) {
    if (this.currentCallId === callId && this.peerConnection) {
      const pcState = this.peerConnection.connectionState;
      const iceState = this.peerConnection.iceConnectionState;
      if (pcState === 'connected' || pcState === 'connecting' || iceState === 'checking' || iceState === 'connected') {
        console.log('[WebRTC] acceptCall: already connecting or connected for callId:', callId);
        return;
      }
    }
    await this._initPeerConnection(callId);
  }

  async handleSignal(signal) {
    if (!signal) return;
    const { type, callId, sdp, candidate } = signal;
    console.log('[WebRTC] handleSignal:', type, 'callId:', callId);

    if (type === 'webrtc_offer') {
      if (callId) this.currentCallId = callId;
      if (this._initPromise) {
        await this._initPromise;
      } else if (!this.peerConnection) {
        await this._initPeerConnection(callId);
      }

      if (!this.peerConnection) {
        console.warn('[WebRTC] handleSignal: peerConnection unavailable after init.');
        return;
      }

      console.log('[WebRTC] Applying remote offer...');
      await this.peerConnection.setRemoteDescription(new RTCSessionDescription(sdp));
      console.log('[WebRTC] Remote offer set. Flushing queued ICE candidates:', this.pendingCandidates.length);

      while (this.pendingCandidates.length > 0) {
        const c = this.pendingCandidates.shift();
        try {
          await this.peerConnection.addIceCandidate(new RTCIceCandidate(c));
          console.log('[WebRTC] Applied queued ICE candidate.');
        } catch (e) {
          console.warn('[WebRTC] Error applying queued candidate:', e);
        }
      }

      console.log('[WebRTC] Creating SDP answer...');
      const answer = await this.peerConnection.createAnswer();

      // Prefer Opus 48kHz in the SDP answer
      const optimizedSdp = this._preferOpusCodec(answer.sdp);
      const optimizedAnswer = new RTCSessionDescription({ type: answer.type, sdp: optimizedSdp });

      if (this.peerConnection.signalingState === 'have-remote-offer') {
        await this.peerConnection.setLocalDescription(optimizedAnswer);
        console.log('[WebRTC] Local answer created and set (Opus preferred). Sending to caller.');
      } else {
        console.warn('[WebRTC] Skipping setLocalDescription because signalingState is:', this.peerConnection.signalingState);
      }

      if (this.signalSender) {
        this.signalSender({
          type: 'webrtc_answer',
          callId: callId || this.currentCallId,
          sdp: {
            type: optimizedAnswer.type,
            sdp: optimizedAnswer.sdp
          }
        });
      }
    } else if (type === 'webrtc_answer') {
      if (this.peerConnection && (this.peerConnection.signalingState === 'have-local-offer' || this.peerConnection.signalingState === 'have-remote-offer')) {
        await this.peerConnection.setRemoteDescription(new RTCSessionDescription(sdp));
        console.log('[WebRTC] Remote answer set. Flushing queued ICE candidates:', this.pendingCandidates.length);
        while (this.pendingCandidates.length > 0) {
          const c = this.pendingCandidates.shift();
          try {
            await this.peerConnection.addIceCandidate(new RTCIceCandidate(c));
            console.log('[WebRTC] Applied queued ICE candidate.');
          } catch (e) {
            console.warn('[WebRTC] Error applying queued candidate:', e);
          }
        }
      }
    } else if (type === 'webrtc_ice') {
      if (candidate) {
        if (!this.peerConnection || !this.peerConnection.remoteDescription) {
          console.log('[WebRTC] Queuing ICE candidate (remoteDescription not ready yet).');
          this.pendingCandidates.push(candidate);
        } else {
          try {
            await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
            console.log('[WebRTC] Added remote ICE candidate successfully.');
          } catch (err) {
            console.warn('[WebRTC] Error adding ICE candidate:', err);
          }
        }
      }
    }
  }

  close() {
    this._initPromise = null;
    this.pendingCandidates = [];
    if (this.localStream) {
      try {
        this.localStream.getTracks().forEach((track) => track.stop());
      } catch (e) {}
      this.localStream = null;
    }
    if (this.peerConnection) {
      try {
        this.peerConnection.close();
      } catch (e) {}
      this.peerConnection = null;
    }
    if (this.remoteAudioEl) {
      try {
        this.remoteAudioEl.pause();
        this.remoteAudioEl.srcObject = null;
        this.remoteAudioEl.remove();
      } catch (e) {}
      this.remoteAudioEl = null;
    }
    const residualEl = document.getElementById('friday-remote-audio');
    if (residualEl) {
      try {
        residualEl.pause();
        residualEl.srcObject = null;
        residualEl.remove();
      } catch (e) {}
    }
    this.currentCallId = null;
    console.log('[WebRTC] Audio connection closed and resources released.');
  }
}

if (typeof window !== 'undefined') {
  window.FridayWebRTCAudioClient = FridayWebRTCAudioClient;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = FridayWebRTCAudioClient;
}
