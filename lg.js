(function(w,d){
'use strict';
if(w.VDotsSmartPick)return;
var module,version='0.5.0',initialized=false,video=null,box,timer,waits=0,waiting=false,last='',lastWarn=0;
w.VDotsSmartPick={version:version,report:function(){return last;},test:selfTest};


/*
 * SmartPick ranking core 0.1.0, compatible with ES5 / webOS Chrome 68.
 * Pure metadata in, recommendations out; never contacts any tracker, downloads,
 * opens a file, or claims antivirus protection.
 */
(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.VSmartPickRanker = api;
}(this, function () {
    'use strict';
    var VIDEO = /\.(mkv|mp4|m4v|webm|mov|ts|m2ts|avi|mpg|mpeg)$/i;
    var DANGEROUS = /\.(exe|com|bat|cmd|scr|pif|msi|msp|dll|sys|ps1|psm1|psd1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|reg|apk|jar|sh|app|dmg|iso|img|one|docm|xlsm|pptm|cpl|msc|deb|rpm|pkg|desktop|py|rb|pl|php|asa|asp|aspx|cgi|elf|bin|zip|rar|7z|tar|gz|bz2|xz|tgz|cab|arj|ace|z[0-9]+|r[0-9]+|[0-9]{3})$/i;
    var SAFE_SIDECAR = /\.(txt|nfo|srt|ass|ssa|vtt|sub|idx|jpg|jpeg|png|webp|gif|sfv|md5|sha1|sha256|cue|flac|mp3|m4a|aac|ogg|opus)$/i;
    var SPOOF = /\.(mkv|mp4|m4v|webm|mov|ts|m2ts|avi|mpg|mpeg)\.[^/\\]+$/i;
    var CONTROL = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\u200e\u200f]/;
    var EXTRA = /(?:^|[\/\\\s._\-\[])\b(?:sample|trailer|preview|extras?|ncop\d*|nced\d*|op\d*|ed\d*)\b(?:$|[\/\\\s._\-\]])/i;
    var MIB = 1024 * 1024;
    function positive(n) { return typeof n === 'number' && isFinite(n) && n > 0 ? n : null; }
    function nonnegative(n) { return typeof n === 'number' && isFinite(n) && n >= 0 ? n : null; }
    function str(v) { return typeof v === 'string' ? v : ''; }
    function array(v) { return Array.isArray(v) ? v : []; }
    function uniq(a, v) { if (a.indexOf(v) < 0) a.push(v); }
    function close(n) { return Math.round(n * 10) / 10; }
    function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }
    function pathOf(f) { return str(f && f.path); }
    function riskyPath(path) {
        if (!path || CONTROL.test(path)) return true;
        var normalized = path.replace(/\\/g, '/'), pieces = normalized.split('/'), p;
        if (/^(\/|[a-z]:)/i.test(normalized) || normalized.indexOf(':') !== -1) return true;
        for (var i = 0; i < pieces.length; i++) {
            p = pieces[i];
            if (!p || p === '.' || p === '..' || /[.\s]$/.test(p)) return true;
        }
        var file = pieces[pieces.length - 1];
        // Treat any hidden executable/archive suffix before another extension as suspect.
        for (var k = file.indexOf('.'); k !== -1; k = file.indexOf('.', k + 1)) {
            var end = file.indexOf('.', k + 1);
            if (end !== -1 && DANGEROUS.test(file.slice(k, end))) return true;
        }
        return DANGEROUS.test(file) || SPOOF.test(file);
    }
    function manifest(t) {
        var files = array(t.files), video = [], unknown = t.manifestComplete !== true, i, f, path;
        if (!files.length) return { state: 'unknown', videos: [], reason: 'manifest_missing' };
        for (i = 0; i < files.length; i++) {
            f = files[i]; path = pathOf(f);
            if (riskyPath(path)) return { state: 'blocked', videos: [], reason: 'risky_manifest_path' };
            if (VIDEO.test(path)) {
                if (!EXTRA.test(path)) video.push(f);
            } else if (!SAFE_SIDECAR.test(path)) unknown = true;
        }
        if (!video.length) return { state: 'blocked', videos: [], reason: 'video_missing' };
        return { state: unknown ? 'unknown' : 'listed', videos: video, reason: unknown ? (t.manifestComplete !== true ? 'manifest_incomplete' : 'unknown_manifest_filetype') : null };
    }
    function explicitEpisode(f) {
        var e = f && f.episode;
        if (!e || e.multi === true) return null;
        var n = positive(e.number), s = positive(e.season), a = positive(e.absolute);
        if (n && Math.floor(n) !== n) return null;
        if (s && Math.floor(s) !== s) return null;
        if (a && Math.floor(a) !== a) return null;
        return n || a ? { season: s, number: n, absolute: a } : null;
    }
    function folderSeason(path) {
        var parts=path.split(/[\/\\]/), found=null, conflict=false;
        for(var i=0;i<parts.length-1;i++){
            var p=parts[i].replace(/[._]/g,' ').trim();
            var m=/^(?:season|сезон|s)\s*0*(\d{1,2})$/i.exec(p) || /^0*(\d{1,2})\s*(?:сезон|season)$/i.exec(p);
            if(m){var s=Number(m[1]);if(!s||found!==null&&found!==s)conflict=true;found=s;}
        }
        return {season:found,conflict:conflict};
    }
    function ambiguousEpisode(path) {
        var name=path.split(/[\/\\]/).pop().replace(VIDEO,'');
        return EXTRA.test(path) || /(?:^|[\/\\\s._\-\[])(?:specials?|ova|oad|bonus|спецвыпуск|бонус)(?=$|[\/\\\s._\-\]])/i.test(path) ||
          /(?:s\d{1,2}e\d{1,4}|\d{1,2}x\d{1,4})\s*(?:-|~|&|to|e)\s*(?:e|s\d{1,2}e)?\d+/i.test(name) ||
          /(?:^|[\s._-])\d{1,4}\s*[-~&]\s*\d{1,4}(?=$|[ ._\[(])/i.test(name) ||
          /(?:s\d{1,2}e\d{1,4})[ ._+-]*s\d{1,2}e\d{1,4}/i.test(name) ||
          /(?:^|[ ._\-])(?:part|часть)\s*\d+(?=$|[ ._\-])/i.test(name);
    }
    function inferredEpisode(f) {
        var path=pathOf(f), name=path.split(/[\/\\]/).pop().replace(VIDEO,'');
        var folder=folderSeason(path);
        if(ambiguousEpisode(path)||folder.conflict)return null;
        var m=/(?:^|[^a-z0-9])s(\d{1,2})e(\d{1,4})(?!\d)/i.exec(name) ||
          /(?:^|[^a-z0-9])(\d{1,2})x(\d{1,4})(?!\d)/i.exec(name);
        if(m){
            var s=Number(m[1]),n=Number(m[2]);
            if(!s||!n||folder.season!==null&&folder.season!==s)return null;
            return {season:s,number:n,absolute:null};
        }
        m=/(?:^|[\s._-])(?:сезон\s*0*(\d{1,2})[\s._-]+(?:серия|эпизод)\s*0*(\d{1,4}))(?!\d)/i.exec(name);
        if(m){
            var sn=Number(m[1]),nn=Number(m[2]);
            if(!sn||!nn||folder.season!==null&&folder.season!==sn)return null;
            return {season:sn,number:nn,absolute:null};
        }
        if(folder.season!==null&&f.numbering==='season-relative'){
            m=/^(?:episode|ep\.?|серия|эпизод)?\s*0*(\d{1,3})(?:v\d+)?(?=$|[ ._\[(\-])/i.exec(name);
            if(!m)m=/(?:^|\s)(?:-\s+|episode\s+|ep\.?\s*|серия\s+|эпизод\s+)(\d{1,3})(?:v\d+)?(?=$|[ ._\[(])/i.exec(name);
            if(m&&Number(m[1])>0)return {season:folder.season,number:Number(m[1]),absolute:null};
        }
        m=/(?:^|\s)(?:-\s+|episode\s+|ep\.?\s*)(\d{1,3})(?:v\d+)?(?=$|[ ._\[(])/i.exec(name);
        if(m&&folder.season===null&&Number(m[1])>0)return {season:null,number:Number(m[1]),absolute:Number(m[1])};
        return null;
    }
    function episodeMatches(f,wanted){
        if(!f||f.episode&&f.episode.multi===true||ambiguousEpisode(pathOf(f)))return false;
        var folder=folderSeason(pathOf(f));if(folder.conflict)return false;
        var explicit=explicitEpisode(f), inferred=inferredEpisode(f);
        if(explicit&&folder.season!==null&&explicit.season!==null&&explicit.season!==folder.season)return false;
        if(explicit&&inferred&&((explicit.season&&inferred.season&&explicit.season!==inferred.season)||(explicit.number&&inferred.number&&explicit.number!==inferred.number)||(explicit.absolute&&inferred.absolute&&explicit.absolute!==inferred.absolute)))return false;
        var e=explicit||inferred,s=positive(wanted.season),n=positive(wanted.number),a=positive(wanted.absolute);
        if(!e)return false;
        if(a&&e.absolute!==a)return false;
        if(s&&e.season!==s)return false;
        if(n&&e.number!==n)return false;
        return !!(a||n);
    }
    function relativeEvidence(list){
        var groups=Object.create(null), evidence=Object.create(null);
        list.forEach(function(f){
            var path=pathOf(f),folder=folderSeason(path);
            if(f.numbering==='season-relative'||folder.conflict||folder.season===null||ambiguousEpisode(path))return;
            var parts=path.replace(/\\/g,'/').split('/'),name=parts.pop().replace(VIDEO,''),id=parts.join('/');
            var g=groups[id]||(groups[id]={files:[],nums:[],bad:false});
            var m=/^(?:episode|ep\.?|серия|эпизод)?\s*0*(\d{1,3})(?:v\d+)?(?:\s*(?:серия|эпизод))?(?=$|[ ._\[(\-])/i.exec(name);
            if(!m)m=/(?:^|\s)(?:-\s+|episode\s+|ep\.?\s*|серия\s+|эпизод\s+)(\d{1,3})(?:v\d+)?(?=$|[ ._\[(])/i.exec(name);
            if(!m||Number(m[1])<1){g.bad=true;return;}
            g.files.push(f);g.nums.push(Number(m[1]));
        });
        Object.keys(groups).forEach(function(id){
            var g=groups[id],s=g.nums.slice().sort(function(a,b){return a-b;});
            if(g.bad||s.length<2)return;
            for(var i=0;i<s.length;i++)if(s[i]!==i+1)return;
            g.files.forEach(function(f){evidence[pathOf(f)]=true;});
        });
        return evidence;
    }
    function chooseFile(t, m, wanted) {
        var list = m.videos, candidates = [], i, exact = false;
        if (wanted && (positive(wanted.number) || positive(wanted.absolute))) {
                        var relative=m.state==='listed'?relativeEvidence(list):Object.create(null);
            for (i=0;i<list.length;i++){
                var original=list[i],candidate=original;
                if(relative[pathOf(original)]&&original.numbering!=='season-relative'){
                    candidate={};Object.keys(original).forEach(function(k){candidate[k]=original[k];});candidate.numbering='season-relative';
                }
                if(episodeMatches(candidate,wanted))candidates.push(original);
            }
            if (candidates.length === 1) return { file: candidates[0], exact: true };
            return { file: null, exact: false, reason: candidates.length > 1 ? 'episode_ambiguous' : 'episode_not_found' };
        }
        if (list.length === 1) return { file: list[0], exact: exact };
        if (list.length > 1) return { file: null, exact: false, reason: 'multiple_main_files' };
        return { file: null, exact: false, reason: 'manifest_missing' };
    }
    function properties(media) {
        media = media || {};
        var codec = str(media.codec).toLowerCase().replace(/[^a-z0-9]/g, '');
        var h264 = /^(h264|avc|avc1|x264)$/.test(codec);
        var hevc = /^(h265|hevc|hev1|hvc1|x265)$/.test(codec);
        var hdr = str(media.hdr).toLowerCase().replace(/[^a-z0-9]/g, '');
        var audio = str(media.audioCodec).toLowerCase().replace(/[^a-z0-9]/g, '');
        var height = positive(media.height), width = positive(media.width), depth = positive(media.bitDepth);
        var format = str(media.container).toLowerCase();
        var videoKnown = !!(height && width && depth && (
            (h264 && width <= 1920 && height <= 1080 && depth === 8 && hdr === 'sdr') ||
            (hevc && width === 3840 && height === 2160 && (depth === 8 || depth === 10) &&
                (hdr === 'sdr' || (hdr === 'hdr10' && depth === 10)))
        ) && /^(mp4|mkv)$/.test(format));
        var audioKnown = /^(aac|mp4a|aaclc)$/.test(audio);
        return { height: height, width: width, h264: h264, hevc: hevc, hdr: hdr, videoKnown: videoKnown, audioKnown: audioKnown };
    }
    function speedOf(t, f, opt) {
        var media = f && f.media || {}, size = positive(f && f.sizeBytes), duration = positive(media.durationSec);
        // Prefer useful conservative bitrate information. Never use whole pack size for an episode.
        var average = positive(media.averageMbps), calculated = size && duration ? size * 8 / duration / 1000000 : null;
        if (calculated && (!average || calculated > average)) average = calculated;
        var peak = positive(media.peakMbps);
        var needed = average ? Math.max(average * 1.5, peak ? peak * 1.15 : 0) : null;
        var p = t.sample || {}, lan = positive(opt.lanMbps) || 21,
            now = opt.nowMs, measured = nonnegative(p.measuredAtMs),
            total = nonnegative(p.downloadMbps), peers = positive(p.activePeers),
            fresh = typeof now === 'number' && isFinite(now) && measured !== null &&
                now >= measured && now - measured <= (positive(opt.maxSampleAgeMs) || 120000) &&
                positive(p.sampleSeconds) >= 5 && p.userInitiated === true &&
                f && p.filePath === f.path;
        var effective = fresh && total !== null ? Math.min(lan, total) : null;
        var state = 'unknown';
        if (needed && needed > lan) state = 'over_lan_budget';
        else if (needed && effective !== null && effective < needed) state = 'sample_insufficient';
        else if (needed && effective !== null && peers && effective >= needed) state = 'sample_sufficient';
        var buffer = positive(p.contiguousBytes), secs = null;
        // Only a contiguous read-ahead, not total pieces downloaded, estimates play time.
        if (fresh && buffer && average) secs = (Math.min(buffer, 1024 * MIB) * 8) / (average * 1000000);
        return { averageMbps: average === null ? null : close(average),
            requiredMbps: needed === null ? null : close(needed),
            effectiveMbps: effective === null ? null : close(effective),
            bufferSeconds: secs === null ? null : Math.floor(secs), state: state, fresh: !!fresh };
    }
    function preferredAudio(f, opt) {
        var req = str(opt.audioLanguage).toLowerCase(), media = f && f.media || {};
        if (!req) return 'any';
        var langs = array(media.audioLanguages), i, lang;
        if (!langs.length) return 'unknown';
        for (i = 0; i < langs.length; i++) {
            lang = str(langs[i]).toLowerCase();
            if (lang === req || (/^(ru|rus|russian)$/.test(req) && /^(ru|rus|russian)$/.test(lang)) ||
                (/^(ja|jpn|japanese)$/.test(req) && /^(ja|jpn|japanese)$/.test(lang))) return 'match';
        }
        return 'missing';
    }
    function evaluate(t, opt) {
        var hash = str(t && t.infohash).toLowerCase();
        if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) hash = null;
        var result = { id: t && t.id, infohash: hash, title: str(t && t.title), status: 'blocked', score: -10000,
            filePath: null, warnings: [], reasons: [] };
        if (!t || t.authorized !== true) { result.reasons.push('authorization_unverified'); return result; }
        var m = manifest(t);
        if (m.state === 'blocked') { result.reasons.push(m.reason); return result; }
        var chosen = chooseFile(t, m, opt.episode), f = chosen.file;
        if (!f && m.state !== 'unknown') { result.reasons.push(chosen.reason); return result; }
        if (m.reason) uniq(result.warnings, m.reason);
        if (!f) uniq(result.warnings, chosen.reason);
        if (m.state !== 'listed') uniq(result.warnings, 'manifest_unverified');
        result.filePath = f ? f.path : null;
        var p = properties(f && f.media), s = speedOf(t, f, opt), audio = preferredAudio(f, opt);
        if (!p.videoKnown) uniq(result.warnings, 'video_format_unverified');
        if (!p.audioKnown) uniq(result.warnings, 'audio_codec_unverified');
        if (audio === 'missing') uniq(result.warnings, 'requested_audio_missing');
        if (audio === 'unknown') uniq(result.warnings, 'requested_audio_unverified');
        if (s.state !== 'sample_sufficient') uniq(result.warnings, s.state === 'unknown' ? 'speed_unverified' : s.state);
        if (s.bufferSeconds === null || s.bufferSeconds < 15) uniq(result.warnings, 'buffer_unverified_or_short');
        // Positive seed counts are only a weak metadata ranking hint, never a green flag.
        var seed = nonnegative(t.seeders), score = 0;
        if (seed !== null) score += Math.min(20, Math.log(1 + seed) / Math.log(2) * 3);
        if (m.state === 'listed') score += 12;
        if (f) score += 10;
        if (chosen.exact) score += 8;
        if (p.videoKnown) score += 20;
        if (p.audioKnown) score += 8;
        if (audio === 'match') score += 12;
        if (audio === 'missing') score -= 20;
        // Prefer sensible image quality only after speed/compatibility gates.
        if (p.videoKnown) score += p.height >= 2160 ? 8 : p.height >= 1080 ? 5 : 2;
        if (p.videoKnown && p.hdr === 'hdr10') score += 2;
        if (s.state === 'sample_sufficient') score += 36;
        if (s.state === 'sample_insufficient') score -= 45;
        if (s.state === 'over_lan_budget') score -= 55;
        if (s.bufferSeconds >= 15) score += 8;
        if (!f) score -= 30;
        result.score = close(score);
        result.status = result.warnings.length === 0 ? 'verified_candidate' : 'review';
        result.speed = s;
        result.manifest = m.state;
        result.audio = audio;
        result.seeders = seed;
        return result;
    }
    function rank(items, options) {
        var opt = options || {}, results = array(items).map(function (item, index) {
            var r = evaluate(item, opt); r.inputIndex = index; return r;
        });
        var order = { verified_candidate: 2, review: 1, blocked: 0 };
        results.sort(function (a, b) { return order[b.status] - order[a.status] || b.score - a.score || a.inputIndex - b.inputIndex; });
        // Distinct indexers can expose the same exact infohash. Preserve individual
        // rows for inspection, but recommend a given file once; never merge
        // metadata or deduplicate by title resemblance.
        var seen = Object.create(null), top = [];
        results.forEach(function (r) {
            if (r.status !== 'verified_candidate' || top.length >= 3) return;
            var key = r.infohash && r.filePath ? r.infohash + '\n' + r.filePath : null;
            if (key && seen[key]) { r.duplicateOfInputIndex = seen[key] - 1; return; }
            if (key) seen[key] = r.inputIndex + 1;
            top.push(r);
        });
        return { results: results, recommended: top, requiresUserSelection: true,
            notice: 'Metadata and sample checks are not antivirus or a playback guarantee.' };
    }
    return { version: '0.1.0', rank: rank, inspectSelection:function(files,wanted) {
        var m=manifest({files:files,manifestComplete:true});
        if(m.state==='blocked')return {file:null,reason:m.reason};
        if(m.state!=='listed')return {file:null,reason:m.reason||'manifest_unverified'};
        return chooseFile({},m,wanted);
    } };
}));



(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.VSmartPickFailover=api;}(this,function(){
'use strict';
var MIB=1048576;
function n(x){return typeof x==='number'&&isFinite(x)&&x>=0;}
function pos(x){return n(x)&&x>0;}
function hash(x){return typeof x==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(x);}
function kind(x){return x&&(x.sourceKind==='local'?'local':x.sourceKind==='online'?'online':(!x.sourceKind||x.sourceKind==='torrent'?'torrent':null));}
function key(x){
  if(kind(x)==='local')return typeof x.assetId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x.assetId)?'local:'+x.assetId:null;
  if(kind(x)==='torrent')return hash(x.infohash)&&typeof x.filePath==='string'&&x.filePath?x.infohash.toLowerCase()+'\n'+x.filePath:null;
  // Only an opaque local adapter identity; not a URL, cookie, account or token.
  if(kind(x)==='online')return typeof x.sourceKey==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x.sourceKey)?'online:'+x.sourceKey:null;
  return null;
}
function different(c,a){return key(c)!==key(a)&&!(kind(c)==='torrent'&&kind(a)==='torrent'&&c.infohash.toLowerCase()===a.infohash.toLowerCase());}
function localReady(x){return !!(x&&x.authorized===true&&x.localAuthorizationVerified===true&&x.localReady===true&&x.localAssetVerified===true);}
function ordinal(x){return n(x)&&x%1===0&&x<=9007199254740991;}
function subtitlesMatch(a,b,e){
  var sub=e.subtitle_evidence;
  if(e.selected_subtitle!==a.selectedSubtitle)return false;
  if(a.selectedSubtitle==='off')return b.selectedSubtitle==='off'&&(!sub||sub.mode==='explicit_off_only');
  return !!(ordinal(a.selectedSubtitle)&&ordinal(b.selectedSubtitle)&&sub&&
    sub.status==='local_subtitle_match_candidate'&&sub.a===a.selectedSubtitle&&sub.b===b.selectedSubtitle&&
    ordinal(sub.cues)&&sub.cues>0&&typeof sub.proof_sha256==='string'&&/^[a-f0-9]{64}$/i.test(sub.proof_sha256));
}
function identity(x){
  return JSON.stringify([key(x),x.localFileSha256,x.episodeId,x.cutId,x.durationSec,x.selectedAudioIndex,
    x.selectedSubtitle,x.audio,x.subtitle,x.width,x.height,x.hdr,x.qualityTier]);
}
function verifiedFrameAudio(a,b){
  var e=b&&b.localFrameAudioEvidence,p=e&&e.proof;
  return !!(localReady(a)&&localReady(b)&&e&&e.status==='local_content_match_candidate'&&e.scope==='authorized_local_files_only'&&
    p&&typeof p.a==='string'&&/^[a-f0-9]{64}$/i.test(p.a)&&typeof p.b==='string'&&/^[a-f0-9]{64}$/i.test(p.b)&&
    p.a===a.localFileSha256&&p.b===b.localFileSha256&&
    ordinal(e.selected_audio_a)&&ordinal(e.selected_audio_b)&&e.selected_audio_a===a.selectedAudioIndex&&e.selected_audio_b===b.selectedAudioIndex&&
    subtitlesMatch(a,b,e)&&pos(a.durationSec)&&pos(b.durationSec)&&
    pos(e.duration_a)&&pos(e.duration_b)&&Math.abs(e.duration_a-a.durationSec)<.15&&Math.abs(e.duration_b-b.durationSec)<.15&&
    n(e.audio_minimum_correlation)&&e.audio_minimum_correlation>=.96&&e.audio_minimum_correlation<=1&&
    e.video&&e.video.match===true&&ordinal(e.video.frames)&&e.video.frames>=25&&n(e.video.max_frame_error)&&e.video.max_frame_error<=8);
}
function validTracks(a,b){return !!(a&&b&&typeof a.audio==='string'&&a.audio&&a.audio===b.audio&&typeof a.subtitle==='string'&&a.subtitle===b.subtitle&&a.tracksVerified===true&&b.tracksVerified===true);}
function validQuality(a,b){return !!(a&&b&&pos(a.height)&&pos(b.height)&&b.height>=a.height&&pos(a.width)&&pos(b.width)&&b.width>=a.width&&pos(a.qualityTier)&&pos(b.qualityTier)&&b.qualityTier>=a.qualityTier&&typeof a.hdr==='string'&&a.hdr===b.hdr);}
function timeMap(a,b,t){
  var m=b&&b.timeline;
  // A verified, time-aligned identical cut only. Explicit offset supported;
  // no proportional mapping of different cuts or unverified titles.
  if(!m||m.verified!==true||m.fromKey!==key(a)||m.toKey!==key(b)||
     typeof m.cutId!=='string'||!m.cutId||a.cutId!==m.cutId||b.cutId!==m.cutId||
     !pos(a.durationSec)||!pos(b.durationSec)||!n(t)||!n(m.coverageStartSec)||
     !n(m.coverageEndSec)||t<m.coverageStartSec||t>m.coverageEndSec||
     typeof m.offsetSec!=='number'||!isFinite(m.offsetSec)||
     Math.abs(a.durationSec-b.durationSec)>2||Math.abs(m.offsetSec)>2||
     !n(m.maxErrorSec)||m.maxErrorSec>0.25)return null;
  var target=t+m.offsetSec;
  return target>=0&&target<b.durationSec?target:null;
}
function create(options){
  var opts=options||{},active=null,watch=null,upgradeWatch=null,cooldown=0,attempt=0,used=Object.create(null),lastUserEpoch=null,lastTick=null,lastAdvice=-Infinity;
  var serial=0;
  function resetWatch(){watch=null;upgradeWatch=null;}
  function action(type,fields){var x={type:type};Object.keys(fields||{}).forEach(function(k){x[k]=fields[k];});return x;}
  function finish(now,reason,failed){
    var old=active;active=null;resetWatch();
    if(failed)attempt++;
    cooldown=now+Math.min(600000,60000*Math.pow(2,Math.max(0,attempt-1)));
    return action(old&&old.phase==='switch'?'restore_original':'cancel_preload',{id:old&&old.id,reason:reason,originalKey:old&&old.originalKey,positionSec:old&&old.originalPosition});
  }
  function advice(now,why){if(now-lastAdvice<60000)return action('none');lastAdvice=now;return action('recommend_manual',{reason:why});}
  function eligible(c,current,frame,pending){
    var k=key(c),p=key(current);
    return !!(k&&p&&different(c,current)&&(pending||!used[k])&&kind(c)==='local'&&kind(current)==='local'&&
      animeProviderOK(c,current)&&localReady(current)&&localReady(c)&&c.manifestComplete===true&&c.compatibilityVerified===true&&
      c.rankStatus==='verified_candidate'&&c.episodeId===current.episodeId&&
      typeof c.episodeId==='string'&&c.episodeId&&verifiedFrameAudio(current,c)&&validTracks(current,c)&&validQuality(current,c)&&
      timeMap(current,c,frame.positionSec)!==null&&pos(c.requiredMbps)&&pos(c.measuredMbps)&&
      c.measuredMbps>=1.5*c.requiredMbps&&c.measuredMbps<=21&&n(c.measurementAtMs)&&
      frame.nowMs>=c.measurementAtMs&&frame.nowMs-c.measurementAtMs<=120000);
  }
  function animeProviderOK(c,a){return !c||(c.mediaScope!=='anime-only'&&c.providerKey!=='yummy')||!!(c.isAnime===true&&a&&a.isAnime===true);}
  function upgradeBetter(c,a,f){
    if(!eligible(c,a,f)||!pos(f.requiredMbps)||!n(f.downloadMbps)||f.nowMs-c.measurementAtMs>15000)return false;
    var oldRatio=f.downloadMbps/f.requiredMbps,newRatio=c.measuredMbps/c.requiredMbps;
    // Strict quality improvement is permitted only with sufficient real speed; equal quality needs a substantial speed gain.
    return c.qualityTier>a.qualityTier||c.height>a.height||c.width>a.width||newRatio>=Math.max(1.5,oldRatio*1.5,oldRatio+0.5);
  }
  function compare(a,b){return b.qualityTier-a.qualityTier||b.height-a.height||b.width-a.width||b.measuredMbps/b.requiredMbps-a.measuredMbps/a.requiredMbps;}
  function beginCandidate(c,cur,f,mode){
    var bytes=memoryOK(f,c);if(!bytes)return advice(f.nowMs,'insufficient_memory_headroom');
    used[key(c)]=true;used[key(cur)]=true;serial++;
    active={id:'failover-'+serial,phase:'preload',mode:mode,originalKey:key(cur),originalPosition:f.positionSec,candidate:{sourceKind:c.sourceKind,assetId:c.assetId,episodeId:c.episodeId},original:Object.assign({},cur),originalIdentity:identity(cur),
      targetIdentity:identity(c),offset:c.timeline.offsetSec,deadline:f.nowMs+15000};
    return action('preload_one',{id:active.id,targetKey:key(c),positionSec:timeMap(cur,c,f.positionSec),maxBytes:bytes,retainOriginal:true,reason:mode});
  }
  function memoryOK(frame,c){
    // one candidate, bounded RAM cache, never borrow current playback reserve
    var needed=Math.ceil(c.requiredMbps*1000000*20/8);
    return pos(frame.freeRamBytes)&&pos(frame.cacheHeadroomBytes)&&
      needed<=128*MIB&&frame.cacheHeadroomBytes>=needed&&frame.freeRamBytes>=needed+256*MIB?needed:0;
  }
  function step(f){
    if(!f||!n(f.nowMs))return action('none');
    var now=f.nowMs,cur=f.current;
    if(lastTick!==null&&now<lastTick){resetWatch();if(active)return finish(lastTick,'clock_reset',false);return action('none');}
    lastTick=now;
    var consent=opts.autoSwitchConsent===true&&f.autoSwitchConsent===true&&opts.sessionId&&opts.sessionId===f.sessionId;
    var manual=(lastUserEpoch!==null&&f.userEpoch!==lastUserEpoch);
    lastUserEpoch=f.userEpoch;
    // Explicit user actions take precedence over a pending handoff. The adapter
    // must not resume a paused/stopped player or undo a user's seek.
    if(!consent||(active&&active.mode==='upgrade'&&(opts.autoUpgradeConsent!==true||f.autoUpgradeConsent!==true))||f.playing!==true||f.paused||f.seeking||f.stopped||manual||!key(cur)||!n(f.positionSec)){
      resetWatch();
      if(active){
      if(!cur||cur.episodeId!==active.candidate.episodeId||
         (key(cur)!==active.originalKey&&key(cur)!==key(active.candidate))){
        var changed=active;active=null;resetWatch();cooldown=now+60000;
        return action('abort_user_action',{id:changed.id,phase:changed.phase,preserveUserIntent:true});
      }var old=active;active=null;cooldown=now+60000;return action('abort_user_action',{id:old.id,phase:old.phase,preserveUserIntent:true});}
      return action('none');
    }
    if(active){
      if(!cur||cur.episodeId!==active.candidate.episodeId||
         (key(cur)!==active.originalKey&&key(cur)!==key(active.candidate))){
        var changed=active;active=null;resetWatch();cooldown=now+60000;
        return action('abort_user_action',{id:changed.id,phase:changed.phase,preserveUserIntent:true});
      }
      if(now>active.deadline)return finish(now,'timeout',true);
      if(f.failedId===active.id)return finish(now,'adapter_failed',true);
      // The local-library adapter must present a fresh authorization/availability
      // record on every tick; a removed or revoked asset cannot be committed.
      var latest=(Array.isArray(f.candidates)?f.candidates:[]).filter(function(c){return key(c)===key(active.candidate)&&localReady(c)&&c.manifestComplete===true&&c.compatibilityVerified===true;})[0];
      if(!latest||!localReady(cur))return finish(now,'local_authorization_or_availability_changed',false);
      var original=key(cur)===active.originalKey?cur:active.original;
      var expected=key(cur)===active.originalKey?active.originalIdentity:active.targetIdentity;
      var position=active.phase==='preload'?f.positionSec:active.originalPosition;
      if(identity(cur)!==expected||cur.tracksVerified!==true||identity(latest)!==active.targetIdentity||
         !eligible(latest,original,{nowMs:now,positionSec:position},true)||latest.timeline.offsetSec!==active.offset)
        return finish(now,'conditions_changed',false);
      if(active.phase==='preload'){

        if(key(cur)!==active.originalKey||!memoryOK(f,latest))
          return finish(now,'conditions_changed',false);
        if(active.mode!=='upgrade'&&n(f.downloadMbps)&&pos(f.requiredMbps)&&n(f.bufferSeconds)&&f.downloadMbps>=f.requiredMbps&&f.bufferSeconds>=20)
          return finish(now,'original_recovered',false);
        var p=f.preload;
        var target=timeMap(cur,latest,f.positionSec);
        if(p&&p.id===active.id&&p.key===key(active.candidate)&&p.tracksConfirmed===true&&p.compatibilityConfirmed===true&&
           p.rangeConfirmed===true&&(f.dualDecoderConfirmed!==true||p.decodedReady===true)&&n(p.rangeStartSec)&&n(p.rangeEndSec)&&target!==null&&
           p.rangeStartSec<=target&&p.rangeEndSec-target>=15&&pos(p.measuredMbps)&&p.measuredMbps>=1.5*latest.requiredMbps&&
           n(p.atMs)&&now>=p.atMs&&now-p.atMs<=3000){
          active.phase='switch';active.deadline=now+12000;active.originalPosition=f.positionSec;
          active.targetPosition=target;active.switchAt=now;active.dual=f.dualDecoderConfirmed===true;
          return action('prepare_handoff',{id:active.id,targetKey:key(active.candidate),targetPositionSec:target,retainOriginal:true,mode:active.dual?'dual_decoder':'buffered_single_decoder',mayHaveVisibleGap:!active.dual});
        }
        return action('none');
      }
      var result=f.handoff;
      if(result&&result.id===active.id&&result.started===true&&result.key===key(active.candidate)&&
         result.videoConfirmed===true&&result.audioConfirmed===true&&result.subtitlesConfirmed===true&&
         n(result.positionSec)&&n(result.atMs)&&result.atMs>=active.switchAt&&result.atMs<=now&&now-result.atMs<=3000&&
         Math.abs(result.positionSec-(active.dual&&n(result.originalPositionSec)?result.originalPositionSec+active.offset:active.targetPosition))<=2){
        var success=active;active=null;attempt=0;cooldown=now+120000;resetWatch();
        return action('commit_handoff',{id:success.id,releaseOriginalKey:success.originalKey,positionSec:result.positionSec});
      }
      return action('none');
    }
    if(now<cooldown||attempt>=3){resetWatch();return action('none');}
    if(!n(f.downloadMbps)||!pos(f.requiredMbps)||!n(f.bufferSeconds)||!n(f.sampleAtMs)||now-f.sampleAtMs>3000||f.sampleAtMs>now){resetWatch();return action('none');}
    if(f.downloadMbps>=f.requiredMbps||f.bufferSeconds>18){
      watch=null;
      if(opts.autoUpgradeConsent!==true||f.autoUpgradeConsent!==true||f.downloadMbps<f.requiredMbps||f.bufferSeconds<20){upgradeWatch=null;return action('none');}
      var upgrades=(Array.isArray(f.candidates)?f.candidates:[]).filter(function(c){return upgradeBetter(c,cur,f)&&memoryOK(f,c)>0;}).sort(compare);
      if(!upgrades.length){upgradeWatch=null;return action('none');}
      var better=upgrades[0], k=key(better);
      if(!upgradeWatch||upgradeWatch.current!==key(cur)||upgradeWatch.key!==k||now-upgradeWatch.lastNow>7000||f.sampleAtMs<=upgradeWatch.sampleAt||better.measurementAtMs<=upgradeWatch.candidateAt){
        upgradeWatch={current:key(cur),key:k,since:now,lastNow:now,sampleAt:f.sampleAtMs,candidateAt:better.measurementAtMs,count:1};return action('none');
      }
      upgradeWatch.count++;upgradeWatch.lastNow=now;upgradeWatch.sampleAt=f.sampleAtMs;upgradeWatch.candidateAt=better.measurementAtMs;
      if(upgradeWatch.count<4||now-upgradeWatch.since<18000)return action('none');
      return beginCandidate(better,cur,f,'upgrade');
    }
    upgradeWatch=null;
    // Require sustained degradation, strictly newer samples and falling buffer.
    // Seed counts are deliberately ignored.
    if(!watch||watch.key!==key(cur)||now-watch.lastNow>7000||f.sampleAtMs<=watch.sampleAt||f.bufferSeconds>watch.lastBuffer+1){
      watch={key:key(cur),since:now,lastNow:now,sampleAt:f.sampleAtMs,startBuffer:f.bufferSeconds,lastBuffer:f.bufferSeconds,count:1};return action('none');
    }
    watch.count++;watch.lastNow=now;watch.sampleAt=f.sampleAtMs;watch.lastBuffer=f.bufferSeconds;
    if(watch.count<3||now-watch.since<12000||watch.startBuffer-f.bufferSeconds<4||f.bufferSeconds>12)return action('none');
    var candidates=(Array.isArray(f.candidates)?f.candidates:[]).filter(function(c){return eligible(c,cur,f);});
    candidates.sort(function(a,b){return compare(a,b)||(kind(a)===kind(cur)?0:1)-(kind(b)===kind(cur)?0:1);});
    if(!candidates.length)return advice(now,'no_equal_verified_alternative');
    var fitting=candidates.filter(function(c){return memoryOK(f,c)>0;});
    if(!fitting.length)return advice(now,'insufficient_memory_headroom');
    return beginCandidate(fitting[0],cur,f,'recovery');
  }
  return {step:step};
}
return {version:'0.3.3-local-frame-audio',create:create,verifiedFrameAudio:verifiedFrameAudio};
}));


function installSwitch(button){
  var P=w.Lampa.Player,V=w.Lampa.PlayerVideo,history=[],queue=[],main=null,job=null,stall=0,trial=false,session=null;
  if(!P||!P.playdata||!V||!V.video||!V.url||!V.destroy||!V.to||!P.listener){
    button('vd_missing','Смена недоступна в этой версии Lampa',function(){show('Нет PlayerVideo или playdata');});return;
  }
  function info(v,data){
    if(!data||data.tv||data.iptv||data.headers||data.subtitles&&data.subtitles.length||
       typeof data.url!=='string'||!/^https?:\/\//i.test(data.url)||!v||!isFinite(v.duration)||v.duration<60||
       !v.videoWidth||!v.videoHeight)return null;
    var a=v.webos_tracks&&v.webos_tracks.length?v.webos_tracks:v.audioTracks;
    if(!a||a.length!==1||!a[0]||a[0].enabled===false&&!a[0].selected)return null;
    var lists=[v.webos_subs,v.textTracks,v.customSubs];
    for(var j=0;j<lists.length;j++)if(lists[j])for(var i=0;i<lists[j].length;i++){
      var t=lists[j][i];if(t.mode==='showing'||t.enabled||t.selected&&t.index!==-1)return null;
    }
    return {url:data.url,time:v.duration,width:v.videoWidth,height:v.videoHeight,
      lang:String(a[0].language||a[0].lang||'').toLowerCase(),label:String(a[0].label||a[0].title||''),
      title:String(data.title||'Видео').slice(0,66)};
  }
  function fits(a,b){
    return a&&b&&Math.abs(a.time-b.time)<0.15&&a.width===b.width&&a.height===b.height&&
      a.lang===b.lang&&a.label===b.label;
  }
  function same(a,b){return fits(a,b)&&a.url===b.url;}
  function clear(){clearTimeout(stall);stall=0;}
  function disarm(){queue=[];main=null;trial=false;clear();}
  function remember(v){
    if(job||!P.opened()||v!==V.video()||!session||session!==P.playdata())return;
    var a=info(v,session);
    if(!a)return false;
    if(history.length&&history[0].url===a.url){history[0]=a;return true;}
    history=history.filter(function(x){return x.url!==a.url;});
    history.unshift(a);history.length=Math.min(history.length,3);return true;
  }
  function arm(count,test){
    disarm();
    if(history.length<count||history[0]!==recent){show('Нужны '+count+' разных видео с одной аудиодорожкой и без активных субтитров');return;}
    var a=history[0],list=history.slice(1,count);
    if(list.some(function(b){return !fits(a,b);})){show('Различаются длительность, разрешение или звук. Переход запрещён');return;}
    main=a;queue=list;trial=test;
    show((trial?'Проба через 10 с':'Автопереход при зависании')+' · резервов '+queue.length+'\nСнова откройте последний источник с тем же URL');
  }
  var recent=null;
  function stop(){
    clear();
    if(job){clearTimeout(job.timeout);if(job.v)job.v.muted=job.muted;job=null;switching=false;}
    session=null;
  }
  P.listener.follow('destroy',stop);
  P.listener.follow('start',function(data){stop();session=data;recent=null;});
  function cancel(){
    if(job){clearTimeout(job.timeout);if(job.v)job.v.muted=job.muted;job=null;switching=false;}
    disarm();
  }
  function valid(j){
    return job===j&&P.opened()&&P.playdata()===j.data&&j.data.url===j.dest.url&&V.video()===j.v;
  }
  function fail(j){
    if(job!==j)return;
    if(!valid(j)){cancel();return;}
    clearTimeout(j.timeout);
    if(j.back){cancel();show('Возврат не удался. Откройте исходный поток вручную');return;}
    disarm();load(j,j.from,true);
  }
  function load(j,dest,back){
    switching=true;job=j;j.dest=dest;j.back=back;j.seek=false;j.v=null;
    try{
      V.destroy(true);j.data.url=dest.url;V.url(dest.url,true);
      j.v=V.video();if(!j.v)throw Error();
      j.v.muted=true;
      j.timeout=setTimeout(function(){fail(j);},15000);
      show(back?'Возвращаю исходный поток':'Открываю резерв');
    }catch(err){
      if(job!==j)return;
      if(!back){disarm();load(j,j.from,true);}
      else{cancel();show('Плеер не смог восстановить поток');}
    }
  }
  function begin(v,forced){
    clear();
    var data=P.playdata(),a=info(v,data);
    if(job||!queue.length||!P.opened()||session!==data||v!==V.video()||!same(a,main)||
       v.seeking||v.ended||v.paused&&!v.error||!(v.currentTime>0&&v.currentTime<a.time-15))return;
    if(!forced&&!v.error&&v.readyState>=3)return;
    if(data.error||data.url_reserve){show('Резервом управляет сам источник');disarm();return;}
    trial=false;
    load({from:a,data:data,pos:v.currentTime,muted:v.muted},queue.shift(),false);
  }
  function observe(e){
    var v=e.target,type=e.type,j=job;
    if(!v||v.tagName!=='VIDEO'||!session||!P.opened()||v!==V.video())return;
    if(j){
      if(!j.v||v!==j.v)return;
      if(!valid(j)){cancel();return;}
      if(type==='error'){fail(j);return;}
      if(type==='pause'&&v.paused&&!v.error||type==='seeking'&&j.seek&&Math.abs(v.currentTime-j.pos)>2){cancel();return;}
      if(type==='loadedmetadata'||type==='playing'||type==='timeupdate'){
        if(!j.seek&&isFinite(v.duration)&&v.duration>0){
          if(Math.abs(v.duration-j.dest.time)>=0.15){fail(j);return;}
          j.seek=true;V.to(j.pos);return;
        }
        if(!j.seek||v.seeking||v.paused||v.readyState<2||Math.abs(v.currentTime-j.pos)>2)return;
        var found=info(v,j.data);
        if(!found)return;
        if(!same(found,j.dest)){fail(j);return;}
        clearTimeout(j.timeout);job=null;switching=false;v.muted=j.muted;
        main=queue.length?found:null;
        setTimeout(function(){if(!job&&P.playdata()===j.data)show(j.back?'Исходный поток восстановлен':'Резерв запущен · '+Math.floor(v.currentTime)+' с');},100);
      }
      return;
    }
    if(type==='timeupdate'&&(recent&&recent.url===session.url||v.paused||v.readyState<2))return;
    if(type==='pause'||type==='seeking'||type==='ended'||type==='emptied'){clear();return;}
    if(type==='playing'||type==='timeupdate'){
      if(type==='playing')clear();
      recent=remember(v)&&history.length&&history[0].url===session.url?history[0]:null;
      if(main&&recent&&same(recent,main)&&trial&&!stall)stall=setTimeout(function(){begin(v,true);},10000);
      else if(main&&type==='playing'&&session.url!==main.url)show('Другой URL · автопереход не активен');
    }
    if(!main||!queue.length||session.url!==main.url)return;
    if(type==='waiting'&&!stall&&!v.paused&&!v.seeking){
      var position=v.currentTime;
      stall=setTimeout(function(){clear();if(Math.abs(v.currentTime-position)<0.5)begin(v,false);},12000);
    }
    if(type==='error'&&v.error)begin(v,true);
  }
  ['loadedmetadata','playing','timeupdate','waiting','error','pause','seeking','ended','emptied'].forEach(function(k){
    d.addEventListener(k,observe,true);
  });
  button('vd_list','Последние источники · от основного к резервам',function(){
    show(history.map(function(a,i){return (i+1)+'. '+a.title+' · '+Math.round(a.time)+' с · '+a.height+'p';}).join('\n')||'Нет подходящих видео. Нужна одна видимая аудиодорожка и выключенные субтитры');
  });
  button('vd_pair','Подтверждаю одинаковую серию, монтаж и озвучку последних 2 · включить',function(){arm(2,false);});
  button('vd_three','Подтверждаю совпадение всех 3 · включить два резерва',function(){arm(3,false);});
  button('vd_trial','Подтверждаю совпадение двух · пробный переход через 10 с',function(){arm(2,true);});
  button('vd_stop','Отключить и забыть источники',function(){disarm();history=[];recent=null;show('Резервы очищены');});
}

function selfTest(){
  var a={sourceKind:'local',assetId:'a',localFileSha256:Array(65).join('a'),authorized:true,
    localAuthorizationVerified:true,localReady:true,localAssetVerified:true,episodeId:'1',cutId:'1',
    durationSec:600,selectedAudioIndex:0,selectedSubtitle:'off',audio:'dub',subtitle:'off',
    tracksVerified:true,height:720,width:1280,qualityTier:1,hdr:'SDR'};
  var b=JSON.parse(JSON.stringify(a));
  b.assetId='b';b.localFileSha256=Array(65).join('b');b.manifestComplete=b.compatibilityVerified=true;
  b.rankStatus='verified_candidate';b.requiredMbps=4;b.measuredMbps=8;b.measurementAtMs=12000;
  b.timeline={verified:true,fromKey:'local:a',toKey:'local:b',cutId:'1',coverageStartSec:0,coverageEndSec:600,offsetSec:1,maxErrorSec:0};
  var e=b.localFrameAudioEvidence={status:'local_content_match_candidate',scope:'authorized_local_files_only',
    proof:{a:a.localFileSha256,b:b.localFileSha256},selected_audio_a:0,selected_audio_b:0,selected_subtitle:'off',
    duration_a:600,duration_b:600,audio_minimum_correlation:0.99,video:{match:true,frames:15000,max_frame_error:1}};
  function run(bad){
    e.audio_minimum_correlation=0.99;
    var engine=w.VSmartPickFailover.create({sessionId:'demo',autoSwitchConsent:true});
    var f={sessionId:'demo',autoSwitchConsent:true,playing:true,positionSec:100,current:a,candidates:[b],
      downloadMbps:1,requiredMbps:4,freeRamBytes:1e9,cacheHeadroomBytes:1e8};
    function step(t){f.sampleAtMs=f.nowMs=t;f.bufferSeconds=18-t/2000;return engine.step(f);}
    step(0);step(6000);var start=step(12000);
    if(start.type!=='preload_one')return false;
    f.preload={id:start.id,key:start.targetKey,tracksConfirmed:true,compatibilityConfirmed:true,
      rangeConfirmed:true,rangeStartSec:100,rangeEndSec:130,measuredMbps:8,atMs:13000};
    var prep=step(13000);
    if(prep.type!=='prepare_handoff'||prep.targetPositionSec!==101)return false;
    f.handoff={id:start.id,key:start.targetKey,started:true,videoConfirmed:true,audioConfirmed:true,
      subtitlesConfirmed:true,positionSec:101,atMs:14000};
    if(bad)e.audio_minimum_correlation=0.5;
    return step(14000).type===(bad?'restore_original':'commit_handoff');
  }
  return run(false)&&run(true);
}
function show(message){
  if(!d.body)return;
  if(!box){
    box=d.createElement('div');
    box.style.cssText='position:fixed;top:5%;left:4%;max-width:85%;z-index:2147483647;background:rgba(10,22,32,.94);border-left:5px solid #49dfba;border-radius:8px;color:white;padding:14px 22px;font:1.6vw/1.45 sans-serif;white-space:pre-line;pointer-events:none';
  }
  box.textContent='SmartPick  '+version+'   ·   LG\n'+message;
  d.body.appendChild(box);clearTimeout(timer);
  timer=setTimeout(function(){if(box.parentNode)box.parentNode.removeChild(box);},6500);
}
function stats(v){
  var buffer='—',audio='—',sub='—',i;
  try{
    for(i=0;i<v.buffered.length;i++)if(v.buffered.start(i)<=v.currentTime&&v.buffered.end(i)>=v.currentTime)
      buffer=(v.buffered.end(i)-v.currentTime).toFixed(1)+' с';
    if(v.audioTracks)for(i=0;i<v.audioTracks.length;i++)if(v.audioTracks[i].enabled)
      audio='#'+(i+1)+' '+String(v.audioTracks[i].language||'').slice(0,12);
    if(v.textTracks&&v.textTracks.length){
      sub='выкл';
      for(i=0;i<v.textTracks.length;i++)if(v.textTracks[i].mode==='showing')sub='#'+(i+1);
    }
  }catch(ignore){}
  return (v.videoWidth?v.videoWidth+'×'+v.videoHeight:'Видео')+'   ·   Буфер '+buffer+'   ·   Ожиданий '+waits+
    '\nАудио '+audio+'   ·   Субтитры '+sub;
}
function onVideo(event){
  var v=event.target,t=event.type;
  if(!v||v.tagName!=='VIDEO'||(v.closest&&v.closest('.screensaver,.screensaver-layer')))return;
  try{if(!w.Lampa.Player.opened())return;}catch(ignore){return;}
  if(t==='emptied'||t==='ended'){if(video===v)video=null;return;}
  if(t==='playing'&&v.videoWidth){
    var first=video!==v;
    if(first){video=v;waits=0;lastWarn=0;}
    waiting=false;last=stats(v);if(first&&!switching)show(last);
  }else if(t==='error'){
    last='Ошибка видео '+(v.error?v.error.code:'—');show(last);
  }else if(v===video&&t==='waiting'&&!v.paused&&!v.seeking&&!waiting){
    waits++;waiting=true;last=stats(v);
    if(Date.now()-lastWarn>15000){lastWarn=Date.now();show(last);}
  }else if(v===video&&t==='pause')last=stats(v);
}
function testMessage(){
  try{if(selfTest())return 'Самотест 2/2 пройден · переход и откат';}catch(ignore){}
  return 'Ошибка самотеста';
}
var switching=false;
function start(){
  if(initialized)return;
  initialized=true;
  ['playing','pause','waiting','ended','error','emptied'].forEach(function(t){d.addEventListener(t,onVideo,true);});
  show(testMessage()+'\nАвтосмена выключена. Откройте видео во встроенном плеере.');
  try{
    var api=w.Lampa.SettingsApi;
    api.addComponent({component:'v_dots',name:'SmartPick',icon:'<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4 3v18l16-9z"/></svg>'});
    function button(name,title,click){
      api.addParam({component:'v_dots',param:{name:name,type:'button'},field:{name:title},onChange:click});
    }
    button('v_dots_test','Проверить переход и откат на тестовых данных',function(){show(testMessage());});
    button('v_dots_stats','Последнее видео',function(){show(last||'Нет данных встроенного плеера');});
    installSwitch(button);
  }catch(ignore){}
}
function boot(){
  if(!w.Lampa||!w.Lampa.Listener){setTimeout(boot,500);return;}
  if(w.appready)start();
  else w.Lampa.Listener.follow('app',function(e){if(e.type==='ready')start();});
}
boot();
}).call(window,window,document);

