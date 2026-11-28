/*
    SSE + MSE audio player for low-latency streaming
*/
var AudioSsePlayer = /** @class */ (function () {
    function AudioSsePlayer(codec, mimeType, logger) {
        this.Codec = codec;
        this.MimeType = mimeType;
        this.Logger = logger || console;
        this.Queue = [];
        this.SourceBuffer = null;
        this.EventSource = null;
        this.OnFatal = null;
        this.Failed = false;
        // Jitter buffer: the server delivers audio in bursts (and the network adds
        // jitter), so keep a small lead before playing instead of running dry.
        this.TargetLead = 0.3;   // seconds buffered before (re)starting playback
        this.MaxLead = 1.5;      // seconds; beyond this, skip ahead to bound latency
        this.KeepBehind = 10;    // seconds of played audio kept before trimming
        this.Buffering = true;
        this.Timer = null;
        var MediaSourceImpl = window.MediaSource || window.ManagedMediaSource;
        this.MediaSource = new MediaSourceImpl();
        this.AudioElement = new Audio();
        this.AudioElement.autoplay = false;
        this.AudioElement.playsInline = true;
        // Required for ManagedMediaSource (iOS 17.1+) to open.
        this.AudioElement.disableRemotePlayback = true;
        this.AudioElement.addEventListener('error', this.Fail.bind(this, "audio element error"));
        this.ObjectUrl = URL.createObjectURL(this.MediaSource);
        this.AudioElement.src = this.ObjectUrl;
        this.MediaSource.addEventListener('sourceopen', this.OnSourceOpen.bind(this));
    }
    AudioSsePlayer.prototype.OnSourceOpen = function () {
        if (this.SourceBuffer)
            return;
        try {
            this.SourceBuffer = this.MediaSource.addSourceBuffer(this.MimeType);
            this.SourceBuffer.mode = 'sequence';
            this.SourceBuffer.addEventListener('updateend', this.ProcessQueue.bind(this));
            this.ProcessQueue();
        }
        catch (err) {
            this.Logger.error("MSE source open failed:", err);
            this.Fail(err);
        }
    };
    AudioSsePlayer.prototype.Fail = function (reason) {
        if (this.Failed)
            return;
        this.Failed = true;
        if (typeof this.OnFatal === 'function')
            this.OnFatal(reason);
    };
    AudioSsePlayer.prototype.Start = function () {
        var _this = this;
        if (this.EventSource)
            return;
        this.EventSource = new EventSource("/audio/stream?codec=" + encodeURIComponent(this.Codec));
        this.EventSource.onmessage = function (event) {
            if (!event.data)
                return;
            var chunk = AudioSsePlayer.DecodeBase64(event.data);
            if (!chunk)
                return;
            _this.Queue.push(chunk);
            _this.ProcessQueue();
        };
        this.EventSource.onerror = function (err) {
            _this.Logger.warn("SSE error:", err);
        };
        // play()+pause() inside the click handler unlocks the element for later
        // programmatic play() (autoplay policy); Tick() starts playback once the
        // jitter buffer holds TargetLead seconds.
        var unlock = this.AudioElement.play();
        this.AudioElement.pause();
        if (unlock && unlock.catch) {
            unlock.catch(function (err) {
                if (err && err.name !== 'AbortError')
                    _this.Logger.warn("Audio play failed:", err);
            });
        }
        this.AudioElement.addEventListener('waiting', function () {
            if (!_this.Buffering) {
                _this.Buffering = true;
                _this.Logger.log("[Audio] Buffer underrun, rebuffering");
            }
        });
        this.Timer = setInterval(this.Tick.bind(this), 100);
    };
    AudioSsePlayer.prototype.GetLead = function () {
        var el = this.AudioElement;
        if (!el || !this.SourceBuffer)
            return 0;
        var ranges;
        try {
            ranges = this.SourceBuffer.buffered;
        }
        catch (_a) {
            return 0;
        }
        if (!ranges || ranges.length === 0)
            return 0;
        return ranges.end(ranges.length - 1) - el.currentTime;
    };
    AudioSsePlayer.prototype.Tick = function () {
        var el = this.AudioElement;
        if (!el || !this.SourceBuffer)
            return;
        var lead = this.GetLead();
        if (this.Buffering) {
            if (!el.paused)
                el.pause();
            if (lead >= this.TargetLead) {
                this.Buffering = false;
                var _this = this;
                el.play().catch(function (err) {
                    _this.Logger.warn("Audio play failed:", err);
                });
            }
            return;
        }
        // Bound latency: if we fell far behind live (e.g. tab was throttled), skip ahead.
        if (lead > this.MaxLead) {
            var ranges = this.SourceBuffer.buffered;
            el.currentTime = ranges.end(ranges.length - 1) - this.TargetLead;
        }
        // Trim played audio so long sessions don't hit the SourceBuffer quota.
        if (!this.SourceBuffer.updating && this.SourceBuffer.buffered.length > 0) {
            var start = this.SourceBuffer.buffered.start(0);
            if (el.currentTime - start > this.KeepBehind * 2) {
                try {
                    this.SourceBuffer.remove(start, el.currentTime - this.KeepBehind);
                }
                catch (_a) {
                }
            }
        }
    };
    AudioSsePlayer.prototype.ProcessQueue = function () {
        if (!this.SourceBuffer || this.SourceBuffer.updating)
            return;
        if (this.Queue.length === 0)
            return;
        var chunk = this.Queue.shift();
        if (!chunk)
            return;
        try {
            this.SourceBuffer.appendBuffer(chunk);
        }
        catch (err) {
            if (err && err.name === 'QuotaExceededError' && this.AudioElement) {
                // Buffer full: free played audio and retry this chunk on updateend.
                this.Queue.unshift(chunk);
                try {
                    var start = this.SourceBuffer.buffered.start(0);
                    this.SourceBuffer.remove(start, Math.max(start + 0.1, this.AudioElement.currentTime - 1));
                }
                catch (_a) {
                }
                return;
            }
            this.Logger.warn("MSE append failed:", err);
        }
    };
    Object.defineProperty(AudioSsePlayer.prototype, "Volume", {
        get: function () {
            return this.AudioElement ? this.AudioElement.volume : 1.0;
        },
        set: function (value) {
            if (this.AudioElement) {
                this.AudioElement.volume = value;
            }
        },
        enumerable: false,
        configurable: true
    });
    AudioSsePlayer.prototype.Reset = function () {
        this.OnFatal = null;
        this.Failed = true;
        if (this.Timer) {
            clearInterval(this.Timer);
            this.Timer = null;
        }
        if (this.EventSource) {
            this.EventSource.close();
            this.EventSource = null;
        }
        this.Queue = [];
        if (this.SourceBuffer && this.MediaSource.readyState === 'open') {
            try {
                this.MediaSource.endOfStream();
            }
            catch (_a) {
            }
        }
        if (this.AudioElement) {
            this.AudioElement.pause();
        }
        if (this.ObjectUrl) {
            URL.revokeObjectURL(this.ObjectUrl);
        }
        this.SourceBuffer = null;
        this.MediaSource = null;
        this.AudioElement = null;
    };
    AudioSsePlayer.DecodeBase64 = function (payload) {
        try {
            var binary = atob(payload);
            var len = binary.length;
            var bytes = new Uint8Array(len);
            for (var i = 0; i < len; i++) {
                bytes[i] = binary.charCodeAt(i);
            }
            return bytes;
        }
        catch (_a) {
            return null;
        }
    };
    return AudioSsePlayer;
}());

/*
    Fallback player: plain progressive MP3 over HTTP via <audio src>.
    Used when the browser has no usable MSE. Higher latency, but works everywhere.
*/
var AudioNativeMp3Player = /** @class */ (function () {
    function AudioNativeMp3Player(logger) {
        this.Codec = 'mp3';
        this.Logger = logger || console;
        this.AudioElement = new Audio();
        this.AudioElement.preload = 'none';
        this.AudioElement.playsInline = true;
    }
    AudioNativeMp3Player.CanPlay = function () {
        try {
            return new Audio().canPlayType('audio/mpeg') !== '';
        }
        catch (_a) {
            return false;
        }
    };
    AudioNativeMp3Player.prototype.Start = function () {
        var _this = this;
        // Cache-buster so the browser never resumes a stale buffered stream.
        this.AudioElement.src = "/audio/mp3?t=" + Date.now();
        this.AudioElement.play().catch(function (err) {
            _this.Logger.warn("Audio play failed:", err);
        });
    };
    Object.defineProperty(AudioNativeMp3Player.prototype, "Volume", {
        get: function () {
            return this.AudioElement ? this.AudioElement.volume : 1.0;
        },
        set: function (value) {
            if (this.AudioElement) {
                this.AudioElement.volume = value;
            }
        },
        enumerable: false,
        configurable: true
    });
    AudioNativeMp3Player.prototype.Reset = function () {
        if (this.AudioElement) {
            this.AudioElement.pause();
            this.AudioElement.removeAttribute('src');
            this.AudioElement.load(); // closes the HTTP connection
        }
        this.AudioElement = null;
    };
    return AudioNativeMp3Player;
}());
