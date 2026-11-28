/*
    Minimal platform flags for UI logic
*/
var isAndroid;
var isIOS;
var isIPadOS;
var isSafari;
var preferMp3Codec;
{
    var ua = navigator.userAgent.toLowerCase();
    isAndroid = (ua.indexOf('android') !== -1);
    isIOS = (/iphone|ipod/.test(ua));
    isIPadOS = (ua.indexOf('ipad') !== -1) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    isSafari = /safari/.test(ua) && !/chrome|chromium|crios|fxios|edg/.test(ua);
    // WebKit's Opus-in-WebM MSE playback has a history of bugs (WebKit #238546, #245428).
    // On WebKit we still offer Opus when MSE reports support, but default to MP3.
    // On iOS/iPadOS all browsers are WebKit; on desktop only Safari is.
    preferMp3Codec = isIOS || isIPadOS || isSafari;
}
