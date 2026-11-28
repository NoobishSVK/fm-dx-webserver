var audioPlayer = null;
var preferredAudioCodec = 'opus';
var audioCodecSupport = window.audioCodecFormats || { mp3: true, opus: false };
var codecMime = {
    mp3: 'audio/mpeg',
    opus: 'audio/webm; codecs=opus'
};

var mseFailed = false; // set when MSE playback failed at runtime; sticks for this page load

function getMediaSourceImpl() {
    return window.MediaSource || window.ManagedMediaSource || null;
}

function isMseSupported(codec) {
    var impl = getMediaSourceImpl();
    if (!impl || mseFailed)
        return false;
    if (forceMp3Codec && codec !== 'mp3')
        return false;
    var mime = codecMime[codec];
    if (!mime)
        return false;
    try {
        return impl.isTypeSupported(mime);
    }
    catch (_a) {
        return false;
    }
}

function canUseNativeMp3() {
    return !!audioCodecSupport.mp3 && AudioNativeMp3Player.CanPlay();
}

function isCodecPlayable(codec) {
    if (!audioCodecSupport[codec])
        return false;
    return isMseSupported(codec) || (codec === 'mp3' && canUseNativeMp3());
}

function getEnabledFormats() {
    var enabled = [];
    Object.keys(audioCodecSupport).forEach(function (codec) {
        if (isCodecPlayable(codec)) {
            enabled.push(codec);
        }
    });
    return enabled;
}

function getAudioCodecLabel(codec) {
    switch (codec) {
        case 'opus':
            return 'OPUS';
        case 'mp3':
        default:
            return 'MP3';
    }
}

function normalizePreferredAudioCodec() {
    var enabled = getEnabledFormats();
    if (enabled.length === 0) {
        preferredAudioCodec = 'mp3';
        return;
    }
    if (!enabled.includes(preferredAudioCodec)) {
        preferredAudioCodec = enabled[0];
    }
}

function ensureOption($dropdown, value, enabled) {
    var existing = $dropdown.find(".option[data-value=\"" + value + "\"]");
    if (enabled) {
        if (existing.length === 0) {
            var label = getAudioCodecLabel(value);
            $dropdown.find('ul.options').append("<li class=\"option\" tabindex=\"0\" data-value=\"" + value + "\">" + label + "</li>");
        }
    }
    else {
        existing.remove();
    }
}

function syncAudioCodecDropdowns() {
    var enabled = getEnabledFormats();
    $(".audio-codec-dropdown").each(function () {
        var $dropdown = $(this);
        ensureOption($dropdown, 'mp3', isCodecPlayable('mp3'));
        ensureOption($dropdown, 'opus', isCodecPlayable('opus'));
    });
    normalizePreferredAudioCodec();
    $(".audio-codec-dropdown input")
        .val(getAudioCodecLabel(preferredAudioCodec))
        .attr('data-value', preferredAudioCodec);
    $(".audio-codec-dropdown").toggle(enabled.length > 1);
}

function getBitrate(codec) {
    return (window.audioBitrates && window.audioBitrates[codec]) || '?';
}

function createNativeMp3Player() {
    console.log("[Audio] Playing MP3 @", getBitrate('mp3'), "(native <audio> fallback, no MSE)");
    audioPlayer = new AudioNativeMp3Player(console);
    audioPlayer.Volume = $('#volumeSlider').val();
    audioPlayer.Start();
}

function onMsePlaybackFailed(reason) {
    console.warn("[Audio] MSE playback failed (" + reason + ") — falling back to native MP3");
    mseFailed = true;
    destroyPlayer();
    syncAudioCodecDropdowns();
    if (canUseNativeMp3()) {
        createNativeMp3Player();
    } else {
        console.error("[Audio] No fallback available — server has MP3 disabled or browser cannot play MP3.");
        $('.playbutton').find('.fa-solid').removeClass('fa-stop').addClass('fa-play');
    }
}

function createPlayer() {
    if (isMseSupported(preferredAudioCodec)) {
        var mime = codecMime[preferredAudioCodec];
        console.log("[Audio] Playing", preferredAudioCodec.toUpperCase(), "@", getBitrate(preferredAudioCodec), "(" + mime + ")");
        audioPlayer = new AudioSsePlayer(preferredAudioCodec, mime, console);
        audioPlayer.OnFatal = onMsePlaybackFailed;
        audioPlayer.Volume = $('#volumeSlider').val();
        audioPlayer.Start();
        return true;
    }
    if (preferredAudioCodec === 'mp3' && canUseNativeMp3()) {
        createNativeMp3Player();
        return true;
    }
    console.warn("[Audio] Selected codec not playable in this browser:", preferredAudioCodec);
    return false;
}

function destroyPlayer() {
    if (audioPlayer) {
        audioPlayer.Reset();
        audioPlayer = null;
    }
}

function onPlayButtonClick() {
    var $playbutton = $('.playbutton');
    if (audioPlayer) {
        destroyPlayer();
        $playbutton.find('.fa-solid').toggleClass('fa-stop fa-play');
    }
    else {
        if (!createPlayer())
            return;
        $playbutton.find('.fa-solid').toggleClass('fa-play fa-stop');
    }
    $playbutton.addClass('bg-gray').prop('disabled', true);
    setTimeout(function () {
        $playbutton.removeClass('bg-gray').prop('disabled', false);
    }, 3000);
}

function updateVolume() {
    if (audioPlayer) {
        var newVolume = $(this).val();
        audioPlayer.Volume = newVolume;
    }
}

function onAudioCodecOptionClick(event) {
    var selectedCodec = $(event.currentTarget).data('value') || 'mp3';
    preferredAudioCodec = selectedCodec;
    normalizePreferredAudioCodec();
    $(".audio-codec-dropdown input")
        .val(getAudioCodecLabel(preferredAudioCodec))
        .attr('data-value', preferredAudioCodec);
    console.log("[Audio] Codec changed to", preferredAudioCodec.toUpperCase(), "@", getBitrate(preferredAudioCodec));
    if (audioPlayer) {
        destroyPlayer();
        createPlayer();
        $('.playbutton').find('.fa-solid').removeClass('fa-play').addClass('fa-stop');
    }
}

function logAudioCapabilities() {
    var enabled = getEnabledFormats();
    if (forceMp3Codec) {
        var reason = isIOS ? 'iOS' : isIPadOS ? 'iPadOS' : isSafari ? 'Safari' : 'WebKit';
        console.warn("[Audio] " + reason + " detected — forcing MP3 codec (Opus playback disabled for this browser)");
    }
    console.log("[Audio] Server-enabled codecs:", audioCodecSupport,
        "| Browser-MSE-supported:", { mp3: isMseSupported('mp3'), opus: isMseSupported('opus') },
        "| Native MP3 fallback:", canUseNativeMp3(),
        "| Effective:", enabled,
        "| Bitrates:", window.audioBitrates || {},
        "| Default:", preferredAudioCodec,
        "| ForceMP3:", forceMp3Codec);
    if (enabled.length === 0) {
        if (forceMp3Codec && !audioCodecSupport.mp3) {
            console.error("[Audio] No audio available — this browser requires MP3 but the server has MP3 disabled. Enable MP3 in admin setup and restart the server.");
        } else if (forceMp3Codec && !isCodecPlayable('mp3')) {
            console.error("[Audio] No audio available — this browser cannot play MP3.");
        } else if (!audioCodecSupport.mp3 && !audioCodecSupport.opus) {
            console.error("[Audio] No audio available — both MP3 and Opus are disabled on the server. Enable at least one in admin setup and restart.");
        } else {
            console.error("[Audio] No audio available — none of the server-enabled codecs are supported by this browser.");
        }
    }
}

function initAudioControls() {
    $(".playbutton").off('click').on('click', onPlayButtonClick);
    $("#volumeSlider").off("input").on("input", updateVolume);
    $(document).off('click', '.audio-codec-dropdown .option', onAudioCodecOptionClick)
        .on('click', '.audio-codec-dropdown .option', onAudioCodecOptionClick);
    syncAudioCodecDropdowns();
    logAudioCapabilities();
}

$(document).ready(initAudioControls);
