/* UNWANTED LABS — RTX_REMUX engine
   Made by Bagus (Shifted) MIBR

   Replaces the DUAL_AUDIO patch (kept in boost-dual-audio.legacy.js), which
   TikTok has patched. Reconstructed from a byte-level comparison of the same
   export processed by the RTX tool (janji_rtx.mp4) vs raw Premiere (janji.mp4).
   Video stream was bit-identical in both — every difference lives in the
   container and the last 4 AAC audio packets.

   ── What the RTX file is ────────────────────────────────────────────────────
   A clean FFmpeg (Lavf60.16.100) stream-copy remux with +faststart, plus 4
   tail AAC frames switched to an LFE+LFE2 Program Config Element (PCE):

     ftyp  isom / minor 0x200 / isom iso2 avc1 mp41
     moov  mvhd v0, timescale 1000, real duration, nextTrackID = n + 1
           trak video: tkhd flags 3, alt_group 0, elst [dur, media_time, 1.0]
                       hdlr name copied + NUL, no minf/hdlr 'alis'
                       stsd avc1 = source header + avcC + pasp + btrt
                       stts, stss, (ctts), stsc, stsz, stco   — no sdtp
           trak audio: tkhd flags 3, alt_group 1, volume 1.0
                       stsd mp4a = source header + FFmpeg-style esds + btrt
                       stts, stsc, stsz, stco, sgpd/sbgp 'roll' (-1)
                       audio trimmed so it ends exactly with the video
                       last 4 AAC packets replaced with silent LFE+LFE2 PCE
           udta  meta/hdlr 'mdir''appl' + ilst ©too "Lavf60.16.100"
     free  8 bytes
     mdat  samples interleaved by DTS (video first on ties), chunks merged
           while contiguous and < 1 MiB  — FFmpeg's build_chunks()

   ── Being honest about it ──────────────────────────────────────────────────
   WHAT the RTX output looks like is fully mapped. WHY TikTok treats it
   differently from DUAL_AUDIO is server behaviour and can change at any time.
*/
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ULBOOST = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CONTAINERS = { moov: 1, trak: 1, mdia: 1, minf: 1, stbl: 1, edts: 1, dinf: 1 };

  var TOOL_TAG = 'Lavf60.16.100';
  var MOVIE_TIMESCALE = 1000;
  var CHUNK_LIMIT = 1 << 20;          // FFmpeg build_chunks(): chunk stays < 1 MiB
  var TRIM_AUDIO_TO_VIDEO = true;     // RTX output: audio ends exactly with video
  var LFE_TAIL_FRAMES = 4;            // tail AAC packets replaced with LFE+LFE2 PCE
  var U32_MAX = 4294967295;
  var I32_MAX = 2147483647;

  // ── byte helpers ───────────────────────────────────────────────────────────
  function type4(b, o) {
    return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  }
  function rd16(b, o) { return (b[o] << 8) | b[o + 1]; }
  function rd32(b, o) {
    return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  }
  function rd32s(b, o) {
    return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
  }
  function wr16(b, o, v) { b[o] = (v >>> 8) & 255; b[o + 1] = v & 255; }
  function wr32(b, o, v) {
    b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255;
    b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255;
  }
  function rd64(b, o) { return rd32(b, o) * 4294967296 + rd32(b, o + 4); }
  function rd64s(b, o) { return rd32s(b, o) * 4294967296 + rd32(b, o + 4); }
  function wr64(b, o, v) {
    if (v < 0) { // two's complement for small negatives (-1 media_time)
      var hi = Math.floor(v / 4294967296);
      wr32(b, o, hi >>> 0); wr32(b, o + 4, (v - hi * 4294967296) >>> 0);
      return;
    }
    wr32(b, o, Math.floor(v / 4294967296)); wr32(b, o + 4, v >>> 0);
  }
  function utf8(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var out = [], i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }
  function concat(list) {
    var n = 0, i;
    for (i = 0; i < list.length; i++) n += list[i].length;
    var out = new Uint8Array(n), p = 0;
    for (i = 0; i < list.length; i++) { out.set(list[i], p); p += list[i].length; }
    return out;
  }
  function bytes(arr) { return new Uint8Array(arr); }
  function fourcc(s) { return bytes([s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)]); }

  // ── box tree ───────────────────────────────────────────────────────────────
  /* node = { type, payload:Uint8Array }  or  { type, children:[node] } */
  function parseBoxes(buf, start, end) {
    var out = [], pos = start;
    while (pos + 8 <= end) {
      var size = rd32(buf, pos);
      var type = type4(buf, pos + 4);
      var hs = 8;
      if (size === 1) { size = rd64(buf, pos + 8); hs = 16; }
      else if (size === 0) { size = end - pos; }
      if (size < hs || pos + size > end) break;
      var node = { type: type };
      if (CONTAINERS[type]) node.children = parseBoxes(buf, pos + hs, pos + size);
      else node.payload = buf.subarray(pos + hs, pos + size);
      out.push(node);
      pos += size;
    }
    return out;
  }

  function nodeSize(n) {
    if (n.children) {
      var s = 8;
      for (var i = 0; i < n.children.length; i++) s += nodeSize(n.children[i]);
      return s;
    }
    return 8 + n.payload.length;
  }
  function writeNode(n, out, pos) {
    wr32(out, pos, nodeSize(n));
    for (var k = 0; k < 4; k++) out[pos + 4 + k] = n.type.charCodeAt(k) & 255;
    var p = pos + 8;
    if (n.children) {
      for (var i = 0; i < n.children.length; i++) p = writeNode(n.children[i], out, p);
    } else {
      out.set(n.payload, p);
      p += n.payload.length;
    }
    return p;
  }
  function serialize(n) {
    var out = new Uint8Array(nodeSize(n));
    writeNode(n, out, 0);
    return out;
  }
  function box(type, payload) { return { type: type, payload: payload }; }
  function cbox(type, children) { return { type: type, children: children }; }
  function rawBox(type, payload) { return serialize(box(type, payload)); }

  function kid(node, type) {
    if (!node || !node.children) return null;
    for (var i = 0; i < node.children.length; i++) {
      if (node.children[i].type === type) return node.children[i];
    }
    return null;
  }
  function kids(node, type) {
    var r = [];
    if (!node || !node.children) return r;
    for (var i = 0; i < node.children.length; i++) {
      if (node.children[i].type === type) r.push(node.children[i]);
    }
    return r;
  }

  /* raw sibling boxes inside a byte range → [{type, start, end, payload}] */
  function scanRaw(b, start, end) {
    var out = [], pos = start;
    while (pos + 8 <= end) {
      var size = rd32(b, pos), hs = 8;
      if (size === 1) { size = rd64(b, pos + 8); hs = 16; }
      else if (size === 0) size = end - pos;
      if (size < 8 || pos + size > end) break;
      out.push({ type: type4(b, pos + 4), start: pos, end: pos + size, payload: b.subarray(pos + hs, pos + size) });
      pos += size;
    }
    return out;
  }

  // ── full-box field layouts ─────────────────────────────────────────────────
  function headLayout(p) {
    if (p[0] === 1) return { ts: 20, dur: 24, durW: 8, rest: 32 };
    return { ts: 12, dur: 16, durW: 4, rest: 20 };
  }
  function tkhdLayout(p) {
    if (p[0] === 1) return { id: 20, dur: 28, durW: 8, matrix: 52, wh: 88 };
    return { id: 12, dur: 20, durW: 4, matrix: 40, wh: 76 };
  }

  function stblOf(trak) {
    var mdia = kid(trak, 'mdia'); if (!mdia) return null;
    var minf = kid(mdia, 'minf'); if (!minf) return null;
    return kid(minf, 'stbl');
  }
  function handlerOf(trak) {
    var hdlr = kid(kid(trak, 'mdia'), 'hdlr');
    return hdlr ? type4(hdlr.payload, 8) : null;
  }
  function chunkTableOf(stbl) {
    var n = kid(stbl, 'stco');
    if (n) return { node: n, big: false };
    n = kid(stbl, 'co64');
    if (n) return { node: n, big: true };
    return null;
  }

  // ── reading one track ──────────────────────────────────────────────────────
  function readTrack(trak, index, srcMovieTs) {
    var stbl = stblOf(trak);
    if (!stbl) throw new Error('Track ' + (index + 1) + ' has no sample table (stbl).');

    var stsz = kid(stbl, 'stsz'), stsc = kid(stbl, 'stsc'), stts = kid(stbl, 'stts');
    var chunk = chunkTableOf(stbl);
    if (!stsz || !stsc || !stts || !chunk) {
      throw new Error('Track ' + (index + 1) + ' has an incomplete sample table.');
    }
    var mdia = kid(trak, 'mdia');
    var mdhd = kid(mdia, 'mdhd');
    if (!mdhd) throw new Error('Track ' + (index + 1) + ' has no mdhd.');
    var mLay = headLayout(mdhd.payload);
    var timescale = rd32(mdhd.payload, mLay.ts);
    if (!timescale) throw new Error('Track ' + (index + 1) + ' has a zero timescale.');

    var fixed = rd32(stsz.payload, 4);
    var count = rd32(stsz.payload, 8);
    if (!count) throw new Error('Track ' + (index + 1) + ' has no samples.');

    var i, j;
    var sizes = new Float64Array(count);
    if (fixed) { for (i = 0; i < count; i++) sizes[i] = fixed; }
    else { for (i = 0; i < count; i++) sizes[i] = rd32(stsz.payload, 12 + i * 4); }

    var nChunks = rd32(chunk.node.payload, 4);
    var chunkOff = new Float64Array(nChunks);
    for (i = 0; i < nChunks; i++) {
      chunkOff[i] = chunk.big ? rd64(chunk.node.payload, 8 + i * 8) : rd32(chunk.node.payload, 8 + i * 4);
    }

    var spc = new Float64Array(nChunks), desc = new Float64Array(nChunks);
    var nSc = rd32(stsc.payload, 4);
    for (i = 0; i < nSc; i++) {
      var first = rd32(stsc.payload, 8 + i * 12);
      var per = rd32(stsc.payload, 12 + i * 12);
      var dIdx = rd32(stsc.payload, 16 + i * 12);
      var next = (i + 1 < nSc) ? rd32(stsc.payload, 8 + (i + 1) * 12) : nChunks + 1;
      for (j = first; j < next && j <= nChunks; j++) { spc[j - 1] = per; desc[j - 1] = dIdx; }
    }

    var sOff = new Float64Array(count), sDesc = new Float64Array(count);
    var s = 0;
    for (i = 0; i < nChunks && s < count; i++) {
      var o = chunkOff[i];
      for (j = 0; j < spc[i] && s < count; j++) { sOff[s] = o; sDesc[s] = desc[i]; o += sizes[s]; s++; }
    }
    if (s !== count) {
      throw new Error('Track ' + (index + 1) + ': stsc/stco describe ' + s + ' samples but stsz declares ' + count + '.');
    }

    /* per-sample duration and decode time */
    var dur = new Float64Array(count), dts = new Float64Array(count);
    var nTt = rd32(stts.payload, 4), t = 0;
    s = 0;
    for (i = 0; i < nTt; i++) {
      var c = rd32(stts.payload, 8 + i * 8), d = rd32(stts.payload, 12 + i * 8);
      for (j = 0; j < c && s < count; j++) { dts[s] = t; dur[s] = d; t += d; s++; }
    }
    while (s < count) { dts[s] = t; dur[s] = 0; s++; }

    /* composition offsets */
    var ctts = kid(stbl, 'ctts');
    var cto = null;
    if (ctts) {
      cto = new Float64Array(count);
      var nCt = rd32(ctts.payload, 4), sv = ctts.payload[0] === 1;
      s = 0;
      for (i = 0; i < nCt && s < count; i++) {
        var cc = rd32(ctts.payload, 8 + i * 8);
        var off = sv ? rd32s(ctts.payload, 12 + i * 8) : rd32(ctts.payload, 12 + i * 8);
        for (j = 0; j < cc && s < count; j++) cto[s++] = off;
      }
    }

    /* sync samples (null = every sample is sync) */
    var stssNode = kid(stbl, 'stss'), sync = null;
    if (stssNode) {
      sync = new Uint8Array(count);
      var nSs = rd32(stssNode.payload, 4);
      for (i = 0; i < nSs; i++) {
        var sn = rd32(stssNode.payload, 8 + i * 4);
        if (sn >= 1 && sn <= count) sync[sn - 1] = 1;
      }
    }

    /* disposable flags from sdtp (is_depended_on == 2) */
    var sdtpNode = kid(stbl, 'sdtp'), disposable = null;
    if (sdtpNode && sdtpNode.payload.length >= 4 + count) {
      for (i = 0; i < count; i++) {
        if ((sdtpNode.payload[4 + i] & 0x0c) === 0x08) {
          if (!disposable) disposable = new Uint8Array(count);
          disposable[i] = 1;
        }
      }
    }

    /* edit list: leading empty edits (delay) + first real edit's media_time */
    var delayMovie = 0, mediaTime = 0;
    var elst = kid(kid(trak, 'edts'), 'elst');
    if (elst) {
      var p = elst.payload, v1 = p[0] === 1, n = rd32(p, 4), stride = v1 ? 20 : 12;
      for (i = 0; i < n; i++) {
        var base = 8 + i * stride;
        var seg = v1 ? rd64(p, base) : rd32(p, base);
        var mt = v1 ? rd64s(p, base + 8) : rd32s(p, base + 4);
        if (mt === -1) { delayMovie += seg; continue; }
        mediaTime = mt;
        break;
      }
    }

    var tkhd = kid(trak, 'tkhd');
    return {
      trak: trak, stbl: stbl, index: index,
      handler: handlerOf(trak),
      tkhd: tkhd, mdhd: mdhd, mdia: mdia,
      timescale: timescale,
      count: count, sizes: sizes, sampleOffsets: sOff, sampleDesc: sDesc,
      dur: dur, dts: dts, cto: cto, sync: sync, disposable: disposable,
      mediaTime: mediaTime,
      delayMedia: srcMovieTs ? Math.round(delayMovie * timescale / srcMovieTs) : 0,
      srcBytes: sum(sizes, count),
      srcDuration: t
    };
  }

  function sum(arr, n) { var s = 0; for (var i = 0; i < n; i++) s += arr[i]; return s; }

  /* FFmpeg's demuxer timeline: dts shifted by the edit list. */
  function startDts(tr) { return tr.delayMedia - tr.mediaTime; }
  function startCts(tr) { return tr.cto ? tr.cto[0] : 0; }
  /* end_pts in the demuxed timeline */
  function endPts(tr) {
    var max = 0, i;
    for (i = 0; i < tr.count; i++) {
      var e = tr.dts[i] + (tr.cto ? tr.cto[i] : 0) + tr.dur[i];
      if (e > max) max = e;
    }
    return max + startDts(tr);
  }

  // ── audio trim (RTX: audio ends exactly where the video ends) ─────────────
  function trimToEnd(audio, endDemux, log) {
    var endSrc = endDemux - startDts(audio);          // back to source dts ticks
    if (endSrc <= 0) return;
    var total = audio.dts[audio.count - 1] + audio.dur[audio.count - 1];
    if (total <= endSrc) return;                      // audio not longer — leave it
    var keep = 0;
    while (keep < audio.count && audio.dts[keep] < endSrc) keep++;
    if (keep === 0) return;
    var before = audio.count;
    audio.count = keep;
    audio.dur[keep - 1] = endSrc - audio.dts[keep - 1];
    log.push('audio trimmed to video end: ' + before + ' -> ' + keep +
             ' samples, last sample ' + audio.dur[keep - 1] + ' ticks');
  }

  // ── LFE+LFE2 AAC tail frames (RTX bypass signature) ──────────────────────
  var AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

  function aacSfIndex(dsi, fallbackRate) {
    if (dsi && dsi.length >= 2) {
      var aot = dsi[0] >> 3;
      var idx = aot === 31
        ? ((dsi[1] >> 1) & 0x0f)
        : (((dsi[0] & 0x07) << 1) | (dsi[1] >> 7));
      if (idx >= 0 && idx <= 12) return idx;
    }
    for (var i = 0; i < AAC_RATES.length; i++) if (AAC_RATES[i] === fallbackRate) return i;
    return 3;
  }

  /* Valid 15-byte AAC raw_data_block: ID_PCE declaring 2 LFE channels (tags 2
     and 5 -> "LFE+LFE2"), two silent ID_LFE elements, and ID_END, zero-padded
     to `byteLen`. Causes FFmpeg's libswresample auto_aresample filter to fail
     with EINVAL on the tail frames while hardware/player decoders finish cleanly. */
  function makeLfeFrame(sfIdx, byteLen) {
    var out = new Uint8Array(Math.max(16, byteLen));
    var bit = 0;
    function wr(val, n) {
      for (var b = n - 1; b >= 0; b--) {
        if ((val >> b) & 1) out[bit >> 3] |= 1 << (7 - (bit & 7));
        bit++;
      }
    }
    wr(5, 3); wr(0, 4); wr(1, 2); wr(sfIdx & 15, 4);
    wr(0, 4); wr(0, 4); wr(0, 4); wr(2, 2);
    wr(0, 3); wr(0, 4); wr(0, 1); wr(0, 1); wr(0, 1);
    wr(2, 4); wr(5, 4);
    while (bit & 7) wr(0, 1);
    wr(0, 8);
    var tags = [2, 5];
    for (var t = 0; t < 2; t++) {
      wr(3, 3); wr(tags[t], 4); wr(0, 8);
      wr(0, 1); wr(0, 2); wr(0, 1); wr(0, 6); wr(0, 1);
      wr(0, 1); wr(0, 1); wr(0, 1);
    }
    wr(7, 3);
    return out;
  }

  function probeAudioAac(tr) {
    var src = kid(tr.stbl, 'stsd');
    if (!src) return null;
    var p = src.payload, n = rd32(p, 4);
    var entries = scanRaw(p, 8, p.length).slice(0, n);
    if (!entries.length || entries[0].type !== 'mp4a') return null;
    var b = entries[0].payload;
    if (b.length < 28) return null;
    var ver = rd16(b, 8);
    if (ver > 1) return null;
    var esdsP = findEsds(b, ver === 1 ? 44 : 28);
    var es = esdsP && parseEsds(esdsP);
    if (!es) return null;
    var isAac = es.oti === 0x40 || es.oti === 0x66 || es.oti === 0x67 || es.oti === 0x68;
    if (!isAac) return null;
    return { sfIdx: aacSfIndex(es.dsi, tr.timescale) };
  }

  // ── sample interleave (FFmpeg ff_interleave_packet_per_dts) ───────────────
  /* Global DTS order across tracks; equal timestamps go to the lower stream
     index (video first). Comparison is exact: a/ta vs b/tb → a*tb vs b*ta. */
  function interleave(tracks) {
    var idx = tracks.map(function () { return 0; });
    var order = [];
    for (;;) {
      var best = -1, bn = 0, bts = 1;
      for (var k = 0; k < tracks.length; k++) {
        var tr = tracks[k];
        if (idx[k] >= tr.count) continue;
        var n = tr.dts[idx[k]] + startDts(tr);
        if (best < 0 || n * bts < bn * tr.timescale) { best = k; bn = n; bts = tr.timescale; }
      }
      if (best < 0) break;
      order.push(best, idx[best]);
      idx[best]++;
    }
    return order;   // flat [trackIdx, sampleIdx, ...]
  }

  // ── table writers ──────────────────────────────────────────────────────────
  function fullHeader(len, version, flags) {
    var p = new Uint8Array(len);
    p[0] = version || 0;
    p[1] = (flags >>> 16) & 255; p[2] = (flags >>> 8) & 255; p[3] = flags & 255;
    return p;
  }

  function writeStts(dur, count) {
    var runs = [], i;
    for (i = 0; i < count; i++) {
      var last = runs.length ? runs[runs.length - 1] : null;
      if (last && last.d === dur[i]) last.n++;
      else runs.push({ n: 1, d: dur[i] });
    }
    var p = fullHeader(8 + runs.length * 8);
    wr32(p, 4, runs.length);
    for (i = 0; i < runs.length; i++) { wr32(p, 8 + i * 8, runs[i].n); wr32(p, 12 + i * 8, runs[i].d); }
    return p;
  }
  function writeCtts(cto, count) {
    var runs = [], i, neg = false;
    for (i = 0; i < count; i++) {
      if (cto[i] < 0) neg = true;
      var last = runs.length ? runs[runs.length - 1] : null;
      if (last && last.o === cto[i]) last.n++;
      else runs.push({ n: 1, o: cto[i] });
    }
    var p = fullHeader(8 + runs.length * 8, neg ? 1 : 0);
    wr32(p, 4, runs.length);
    for (i = 0; i < runs.length; i++) { wr32(p, 8 + i * 8, runs[i].n); wr32(p, 12 + i * 8, runs[i].o >>> 0); }
    return p;
  }
  function writeStss(sync, count) {
    var list = [], i;
    for (i = 0; i < count; i++) if (sync[i]) list.push(i + 1);
    var p = fullHeader(8 + list.length * 4);
    wr32(p, 4, list.length);
    for (i = 0; i < list.length; i++) wr32(p, 8 + i * 4, list[i]);
    return p;
  }
  function writeSdtp(tr) {
    var p = fullHeader(4 + tr.count);
    for (var i = 0; i < tr.count; i++) {
      var dependent = (!tr.sync || tr.sync[i]) ? 2 : 1;
      var reference = tr.disposable && tr.disposable[i] ? 2 : 0;
      p[4 + i] = (dependent << 4) | (reference << 2);
    }
    return p;
  }
  function writeStsz(sizes, count) {
    var same = true, i;
    for (i = 1; i < count; i++) if (sizes[i] !== sizes[0]) { same = false; break; }
    if (same) {
      var q = fullHeader(12);
      wr32(q, 4, sizes[0]); wr32(q, 8, count);
      return q;
    }
    var p = fullHeader(12 + count * 4);
    wr32(p, 8, count);
    for (i = 0; i < count; i++) wr32(p, 12 + i * 4, sizes[i]);
    return p;
  }
  function writeStsc(chunks) {
    var entries = [], i;
    for (i = 0; i < chunks.length; i++) {
      var last = entries.length ? entries[entries.length - 1] : null;
      if (!last || last.n !== chunks[i].n || last.d !== chunks[i].d) {
        entries.push({ first: i + 1, n: chunks[i].n, d: chunks[i].d });
      }
    }
    var p = fullHeader(8 + entries.length * 12);
    wr32(p, 4, entries.length);
    for (i = 0; i < entries.length; i++) {
      wr32(p, 8 + i * 12, entries[i].first);
      wr32(p, 12 + i * 12, entries[i].n);
      wr32(p, 16 + i * 12, entries[i].d || 1);
    }
    return p;
  }
  function writeStco(chunks, base, big) {
    var w = big ? 8 : 4;
    var p = fullHeader(8 + chunks.length * w);
    wr32(p, 4, chunks.length);
    for (var i = 0; i < chunks.length; i++) {
      if (big) wr64(p, 8 + i * 8, base + chunks[i].pos);
      else wr32(p, 8 + i * 4, base + chunks[i].pos);
    }
    return p;
  }
  /* AAC pre-roll: every sample has roll_distance -1 (FFmpeg
     mov_preroll_write_stbl_atoms) */
  function writeRoll(count) {
    var sgpd = fullHeader(18, 1);
    sgpd.set(fourcc('roll'), 4);
    wr32(sgpd, 8, 2);               // default_length
    wr32(sgpd, 12, 1);              // entry_count
    wr16(sgpd, 16, 0xffff);         // roll_distance = -1
    var sbgp = fullHeader(20, 0);
    sbgp.set(fourcc('roll'), 4);
    wr32(sbgp, 8, 1);
    wr32(sbgp, 12, count);
    wr32(sbgp, 16, 1);
    return [box('sgpd', sgpd), box('sbgp', sbgp)];
  }

  // ── bitrates (FFmpeg calculate_mpeg4_bit_rates) ───────────────────────────
  function bitRates(tr) {
    var bytesOut = sum(tr.sizes, tr.count);
    var duration = sum(tr.dur, tr.count);
    var avg = duration ? Math.floor(bytesOut * 8 * tr.timescale / duration) : 0;
    /* stream-copy: par->bit_rate is the demuxer's estimate of the source */
    var par = tr.srcDuration ? Math.floor(tr.srcBytes * 8 * tr.timescale / tr.srcDuration) : 0;
    return { avg: avg, max: Math.max(avg, par), buffer: 0 };
  }
  function btrtBox(br) {
    var p = new Uint8Array(12);
    wr32(p, 0, br.buffer); wr32(p, 4, br.max); wr32(p, 8, br.avg);
    return box('btrt', p);
  }

  // ── sample descriptions ────────────────────────────────────────────────────
  var VIDEO_ORDER = ['avcC', 'hvcC', 'av1C', 'vpcC', 'dvcC', 'dvvC', 'colr', 'clli', 'mdcv'];

  function rebuildVideoEntry(entry, br) {
    var b = entry.payload;               // starts at SampleEntry reserved
    if (b.length < 78) return entry;
    var head = new Uint8Array(b.subarray(0, 78));
    fill0(head, 8, 8);                   // version, revision, vendor
    fill0(head, 16, 8);                  // temporal / spatial quality
    var children = scanRaw(b, 78, b.length);
    var parts = [head], pasp = null, i, k;
    for (k = 0; k < VIDEO_ORDER.length; k++) {
      for (i = 0; i < children.length; i++) {
        if (children[i].type === VIDEO_ORDER[k]) parts.push(b.subarray(children[i].start, children[i].end));
      }
    }
    for (i = 0; i < children.length; i++) if (children[i].type === 'pasp') pasp = children[i].payload;
    if (!pasp || pasp.length < 8 || !rd32(pasp, 0) || !rd32(pasp, 4)) {
      pasp = new Uint8Array(8); wr32(pasp, 0, 1); wr32(pasp, 4, 1);
    }
    parts.push(rawBox('pasp', pasp.subarray(0, 8)));
    parts.push(serialize(btrtBox(br)));
    return { type: entry.type, payload: concat(parts) };
  }
  function fill0(b, o, n) { for (var i = 0; i < n; i++) b[o + i] = 0; }

  /* Descriptor reader for an esds payload → { oti, dsi } */
  function parseEsds(p) {
    var pos = 4;
    function descr() {
      if (pos >= p.length) return null;
      var tag = p[pos++], len = 0, k = 0, c;
      do {
        if (pos >= p.length) return null;
        c = p[pos++]; len = (len << 7) | (c & 0x7f); k++;
      } while ((c & 0x80) && k < 4);
      return { tag: tag, len: len, start: pos };
    }
    var es = descr();
    if (!es || es.tag !== 3 || pos + 3 > p.length) return null;
    pos += 2;
    var flags = p[pos++];
    if (flags & 0x80) pos += 2;
    if (flags & 0x40) { if (pos >= p.length) return null; pos += 1 + p[pos]; }
    if (flags & 0x20) pos += 2;
    if (pos > p.length) return null;
    var dc = descr();
    if (!dc || dc.tag !== 4 || dc.len < 13 || dc.start + dc.len > p.length) return null;
    var oti = p[dc.start];
    pos = dc.start + 13;
    var dsi = null;
    if (pos < dc.start + dc.len) {
      var ds = descr();
      if (ds && ds.tag === 5 && ds.start + ds.len <= p.length) dsi = p.subarray(ds.start, ds.start + ds.len);
    }
    return { oti: oti, dsi: dsi };
  }
  function putDescr(tag, body) {
    var size = body.length;
    var h = bytes([tag, ((size >> 21) & 0x7f) | 0x80, ((size >> 14) & 0x7f) | 0x80, ((size >> 7) & 0x7f) | 0x80, size & 0x7f]);
    return concat([h, body]);
  }
  /* FFmpeg mov_write_esds_tag */
  function buildEsds(trackId, oti, dsi, br) {
    var dcBody = new Uint8Array(13);
    dcBody[0] = oti;
    dcBody[1] = 0x15;                      // AudioStream << 2 | 1
    dcBody[2] = (br.buffer >> 16) & 255; dcBody[3] = (br.buffer >> 8) & 255; dcBody[4] = br.buffer & 255;
    wr32(dcBody, 5, br.max);
    wr32(dcBody, 9, br.avg);
    var dc = putDescr(0x04, dsi ? concat([dcBody, putDescr(0x05, dsi)]) : dcBody);
    var esHead = new Uint8Array(3);
    wr16(esHead, 0, trackId);
    var es = putDescr(0x03, concat([esHead, dc, putDescr(0x06, bytes([0x02]))]));
    return box('esds', concat([new Uint8Array(4), es]));
  }

  function findEsds(b, start) {
    var ch = scanRaw(b, start, b.length), i;
    for (i = 0; i < ch.length; i++) {
      if (ch[i].type === 'esds') return ch[i].payload;
      if (ch[i].type === 'wave') {
        var w = findEsds(ch[i].payload, 0);
        if (w) return w;
      }
    }
    return null;
  }

  function rebuildAudioEntry(entry, trackId, br, info) {
    var b = entry.payload;
    if (entry.type !== 'mp4a' || b.length < 28) return entry;
    var ver = rd16(b, 8);
    if (ver > 1) return entry;            // QuickTime v2 sound description — left alone
    var esdsP = findEsds(b, ver === 1 ? 44 : 28);
    var es = esdsP && parseEsds(esdsP);
    if (!es) return entry;
    info.aac = es.oti === 0x40 || es.oti === 0x66 || es.oti === 0x67 || es.oti === 0x68;
    var head = new Uint8Array(b.subarray(0, 28));
    fill0(head, 8, 8);                    // version 0, revision, vendor
    wr16(head, 20, 0); wr16(head, 22, 0); // compression id, packet size
    return {
      type: 'mp4a',
      payload: concat([head, serialize(buildEsds(trackId, es.oti, es.dsi, br)), serialize(btrtBox(br))])
    };
  }

  function rebuildStsd(tr, trackId, br, info) {
    var src = kid(tr.stbl, 'stsd');
    var p = src.payload, n = rd32(p, 4);
    var entries = scanRaw(p, 8, p.length).slice(0, n);
    var out = [fullHeader(8)];
    wr32(out[0], 4, entries.length);
    for (var i = 0; i < entries.length; i++) {
      var e = { type: entries[i].type, payload: entries[i].payload };
      if (tr.handler === 'vide') e = rebuildVideoEntry(e, br);
      else if (tr.handler === 'soun') e = rebuildAudioEntry(e, trackId, br, info);
      out.push(serialize(box(e.type, e.payload)));
    }
    return box('stsd', concat(out));
  }

  // ── fixed boxes FFmpeg always writes the same way ─────────────────────────
  var IDENTITY = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];

  function buildMvhd(duration, nextId) {
    var v1 = duration >= I32_MAX;
    var p = fullHeader(v1 ? 112 : 100, v1 ? 1 : 0);
    var o = v1 ? 20 : 12;
    wr32(p, o, MOVIE_TIMESCALE);
    if (v1) wr64(p, o + 4, duration); else wr32(p, o + 4, duration);
    o += v1 ? 12 : 8;
    wr32(p, o, 0x00010000);               // rate 1.0
    wr16(p, o + 4, 0x0100);               // volume 1.0
    o += 16;                              // + reserved 10
    for (var i = 0; i < 9; i++) wr32(p, o + i * 4, IDENTITY[i]);
    o += 36 + 24;                         // matrix + pre_defined
    wr32(p, o, nextId);
    return box('mvhd', p);
  }

  function buildTkhd(tr, id, duration) {
    var v1 = duration >= I32_MAX;
    var p = fullHeader(v1 ? 96 : 84, v1 ? 1 : 0, 3);    // enabled | in movie
    var o = v1 ? 20 : 12;
    wr32(p, o, id);
    if (v1) wr64(p, o + 8, duration); else wr32(p, o + 8, duration);
    o += v1 ? 16 : 12;
    o += 8;                               // reserved
    wr16(p, o + 2, tr.handler === 'soun' ? 1 : 0);      // alternate_group
    wr16(p, o + 4, tr.handler === 'soun' ? 0x0100 : 0); // volume
    o += 8;
    var src = tr.tkhd && tr.tkhd.payload, sl = src && tkhdLayout(src), i;
    for (i = 0; i < 9; i++) wr32(p, o + i * 4, src ? rd32(src, sl.matrix + i * 4) : IDENTITY[i]);
    o += 36;
    if (tr.handler === 'vide' && src) { wr32(p, o, rd32(src, sl.wh)); wr32(p, o + 4, rd32(src, sl.wh + 4)); }
    return box('tkhd', p);
  }

  /* FFmpeg mov_write_edts_tag + tkhd duration rules */
  function timing(tr) {
    var sd = startDts(tr), sc = startCts(tr);
    var ptsDur = endPts(tr) - (sd + sc);
    var dur = Math.ceil(ptsDur * MOVIE_TIMESCALE / tr.timescale);
    var delay = Math.floor((sd + sc) * MOVIE_TIMESCALE / tr.timescale);
    var edits;
    if (delay > 0) {
      edits = [[delay, -1], [dur, sc]];
    } else {
      edits = [[Math.max(0, dur + delay), -Math.min(sd, 0)]];
    }
    var trackDur = Math.max(0, Math.ceil(endPts(tr) * MOVIE_TIMESCALE / tr.timescale));
    return { duration: trackDur, edits: edits };
  }
  function buildEdts(edits) {
    var v1 = false, i;
    for (i = 0; i < edits.length; i++) if (edits[i][0] >= I32_MAX || edits[i][1] >= I32_MAX) v1 = true;
    var stride = v1 ? 20 : 12;
    var p = fullHeader(8 + edits.length * stride, v1 ? 1 : 0);
    wr32(p, 4, edits.length);
    for (i = 0; i < edits.length; i++) {
      var o = 8 + i * stride;
      if (v1) { wr64(p, o, edits[i][0]); wr64(p, o + 8, edits[i][1]); wr32(p, o + 16, 0x00010000); }
      else { wr32(p, o, edits[i][0]); wr32(p, o + 4, edits[i][1] >>> 0); wr32(p, o + 8, 0x00010000); }
    }
    return cbox('edts', [box('elst', p)]);
  }

  function buildMdhd(tr) {
    var duration = sum(tr.dur, tr.count);
    var v1 = duration > U32_MAX;
    var p = fullHeader(v1 ? 36 : 24, v1 ? 1 : 0);
    var o = v1 ? 20 : 12;
    wr32(p, o, tr.timescale);
    if (v1) wr64(p, o + 4, duration); else wr32(p, o + 4, duration);
    o += v1 ? 12 : 8;
    var src = tr.mdhd.payload;
    var lang = rd16(src, headLayout(src).rest);
    wr16(p, o, lang || 0x55c4);           // 'und' when missing
    return box('mdhd', p);
  }

  function buildHdlr(tr) {
    var src = kid(tr.mdia, 'hdlr').payload;
    var name = src.length > 24 ? src.subarray(24) : new Uint8Array(0);
    var end = name.length;
    while (end > 0 && name[end - 1] === 0) end--;
    name = name.subarray(0, end);
    if (!name.length) name = utf8(tr.handler === 'vide' ? 'VideoHandler' : 'SoundHandler');
    var p = new Uint8Array(24 + name.length + 1);
    p.set(fourcc(tr.handler), 8);
    p.set(name, 24);
    return box('hdlr', p);
  }

  function buildDinf() {
    var url = rawBox('url ', bytes([0, 0, 0, 1]));
    var dref = fullHeader(8); wr32(dref, 4, 1);
    return cbox('dinf', [box('dref', concat([dref, url]))]);
  }

  function buildUdta(tool) {
    var text = utf8(tool);
    var dataPayload = new Uint8Array(8 + text.length);
    wr32(dataPayload, 0, 1);             // well-known type 1 = UTF-8
    dataPayload.set(text, 8);
    var ilst = rawBox('ilst', rawBox('\u00a9too', rawBox('data', dataPayload)));
    var hdlr = new Uint8Array(25);
    hdlr.set(fourcc('mdir'), 8);
    hdlr.set(fourcc('appl'), 12);
    return cbox('udta', [box('meta', concat([new Uint8Array(4), rawBox('hdlr', hdlr), ilst]))]);
  }

  function buildFtyp(videoCodec) {
    var brands = ['isom', 'iso2'];
    if (videoCodec === 'avc1' || videoCodec === 'avc3') brands.push('avc1');
    brands.push('mp41');
    var p = new Uint8Array(8 + brands.length * 4);
    p.set(fourcc('isom'), 0);
    wr32(p, 4, 0x200);
    for (var i = 0; i < brands.length; i++) p.set(fourcc(brands[i]), 8 + i * 4);
    return rawBox('ftyp', p);
  }

  function buildTrak(tr, id, br, chunks, big) {
    var info = {};
    var tim = timing(tr);
    var stbl = [rebuildStsd(tr, id, br, info), box('stts', writeStts(tr.dur, tr.count))];
    if (tr.handler === 'vide') {
      if (tr.sync) {
        var all = true;
        for (var i = 0; i < tr.count; i++) if (!tr.sync[i]) { all = false; break; }
        if (!all) stbl.push(box('stss', writeStss(tr.sync, tr.count)));
      }
      if (tr.disposable) stbl.push(box('sdtp', writeSdtp(tr)));
      if (tr.cto) stbl.push(box('ctts', writeCtts(tr.cto, tr.count)));
    }
    stbl.push(box('stsc', writeStsc(chunks)));
    stbl.push(box('stsz', writeStsz(tr.sizes, tr.count)));
    stbl.push(box(big ? 'co64' : 'stco', writeStco(chunks, 0, big)));
    if (tr.handler === 'soun' && info.aac) stbl = stbl.concat(writeRoll(tr.count));

    var mh = tr.handler === 'vide'
      ? box('vmhd', bytes([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]))
      : box('smhd', new Uint8Array(8));
    var trak = cbox('trak', [
      buildTkhd(tr, id, tim.duration),
      buildEdts(tim.edits),
      cbox('mdia', [buildMdhd(tr), buildHdlr(tr), cbox('minf', [mh, buildDinf(), cbox('stbl', stbl)])])
    ]);
    return { trak: trak, duration: tim.duration, stco: stbl[stbl.length - (tr.handler === 'soun' && info.aac ? 3 : 1)], aac: !!info.aac };
  }

  function sampleFormat(tr) {
    var p = kid(tr.stbl, 'stsd').payload;
    return p.length >= 16 ? type4(p, 12) : null;
  }

  // ── main ───────────────────────────────────────────────────────────────────
  /**
   * layout : { ftyp:{start,end}, moov:{start,end}, mdat:{start,end,hs}, fileSize }
   * moovBuf: Uint8Array holding the whole moov box
   * return : { ftypBytes, moovBytes, freeBytes, mdatHeaderBytes, ranges, log, ... }
   */
  function build(layout, moovBuf) {
    var log = [];
    var tree = parseBoxes(moovBuf, 0, moovBuf.length);
    var moov = null, i, j;
    for (i = 0; i < tree.length; i++) if (tree[i].type === 'moov') moov = tree[i];
    if (!moov) throw new Error('The moov box could not be read.');

    var traks = kids(moov, 'trak');
    if (!traks.length) throw new Error('No tracks inside moov.');
    var mvhd = kid(moov, 'mvhd');
    if (!mvhd) throw new Error('The mvhd box could not be read.');
    var srcMovieTs = rd32(mvhd.payload, headLayout(mvhd.payload).ts) || 1000;

    /* FFmpeg default mapping: one video, one audio — in that order */
    var video = null, audio = null, dropped = 0;
    for (i = 0; i < traks.length; i++) {
      var h = handlerOf(traks[i]);
      if (h === 'vide' && !video) video = readTrack(traks[i], i, srcMovieTs);
      else if (h === 'soun' && !audio) audio = readTrack(traks[i], i, srcMovieTs);
      else dropped++;
    }
    if (!video) throw new Error('This file has no video track.');
    if (!audio) {
      throw new Error('No audio track. This method needs audio as the source for the second track.');
    }
    var aacInfo = probeAudioAac(audio);
    if (!aacInfo) throw new Error('Audio track must be AAC (mp4a).');
    if (dropped) log.push(dropped + ' extra track(s) dropped (only 1 video + 1 audio kept)');

    if (TRIM_AUDIO_TO_VIDEO) {
      trimToEnd(audio, Math.round(endPts(video) * audio.timescale / video.timescale), log);
    }

    var tailN = Math.min(LFE_TAIL_FRAMES, audio.count);
    audio.patched = {};
    for (i = audio.count - tailN; i < audio.count; i++) {
      if (audio.sizes[i] < 16) audio.sizes[i] = 16;
      audio.patched[i] = makeLfeFrame(aacInfo.sfIdx, audio.sizes[i]);
    }
    log.push('injected ' + tailN + ' LFE+LFE2 AAC tail frame(s) (sf_idx=' + aacInfo.sfIdx + ')');

    var tracks = [video, audio];

    /* interleave + FFmpeg chunking */
    var order = interleave(tracks);
    var chunks = tracks.map(function () { return []; });
    var ranges = [], pos = 0;
    var lastTrack = -1, cur = null;
    for (i = 0; i < order.length; i += 2) {
      var k = order[i], s = order[i + 1], tr = tracks[k], size = tr.sizes[s];
      var d = tr.sampleDesc[s];
      if (lastTrack === k && cur && cur.size + size < CHUNK_LIMIT && cur.d === d) {
        cur.n++; cur.size += size;
      } else {
        cur = { pos: pos, n: 1, size: size, d: d };
        chunks[k].push(cur);
      }
      lastTrack = k;
      if (tr.patched && tr.patched[s]) {
        ranges.push({ bytes: tr.patched[s] });
      } else {
        var src = tr.sampleOffsets[s];
        var last = ranges.length ? ranges[ranges.length - 1] : null;
        if (last && !last.bytes && last.end === src) last.end = src + size;
        else ranges.push({ start: src, end: src + size });
      }
      pos += size;
    }
    var payloadLen = pos;
    log.push('interleaved by DTS: ' + chunks.map(function (c, n) {
      return tracks[n].handler + ' ' + tracks[n].count + ' samples / ' + c.length + ' chunks';
    }).join(', '));

    /* mdat header: 8 bytes + 'free', or a 16-byte header that eats the 'free' */
    var wide = payloadLen + 8 > U32_MAX;
    var ftypBytes = buildFtyp(sampleFormat(video));

    function assemble(big) {
      var built = [], maxDur = 0;
      for (var n = 0; n < tracks.length; n++) {
        built.push(buildTrak(tracks[n], n + 1, bitRates(tracks[n]), chunks[n], big));
        maxDur = Math.max(maxDur, built[n].duration);
      }
      var m = cbox('moov', [buildMvhd(maxDur, tracks.length + 1)]
        .concat(built.map(function (b) { return b.trak; }))
        .concat([buildUdta(TOOL_TAG)]));
      return { moov: m, built: built };
    }

    var big = false;
    var asm = assemble(big);
    var moovSize = nodeSize(asm.moov);
    var payloadStart = ftypBytes.length + moovSize + 16;  // free(8)+mdat(8), or mdat(16)
    var lastChunk = 0;
    for (i = 0; i < chunks.length; i++) for (j = 0; j < chunks[i].length; j++) lastChunk = Math.max(lastChunk, chunks[i][j].pos);
    if (payloadStart + lastChunk > U32_MAX) {
      big = true;
      asm = assemble(big);
      moovSize = nodeSize(asm.moov);
      payloadStart = ftypBytes.length + moovSize + 16;
    }

    /* real chunk offsets */
    for (i = 0; i < tracks.length; i++) {
      asm.built[i].stco.payload = writeStco(chunks[i], payloadStart, big);
    }
    if (nodeSize(asm.moov) !== moovSize) throw new Error('moov size shifted while writing chunk offsets.');

    var freeBytes, mdatHeaderBytes;
    if (wide) {
      freeBytes = new Uint8Array(0);
      mdatHeaderBytes = new Uint8Array(16);
      wr32(mdatHeaderBytes, 0, 1);
      mdatHeaderBytes.set(fourcc('mdat'), 4);
      wr64(mdatHeaderBytes, 8, payloadLen + 16);
    } else {
      freeBytes = new Uint8Array(8);
      wr32(freeBytes, 0, 8); freeBytes.set(fourcc('free'), 4);
      mdatHeaderBytes = new Uint8Array(8);
      wr32(mdatHeaderBytes, 0, payloadLen + 8);
      mdatHeaderBytes.set(fourcc('mdat'), 4);
    }

    log.push('rebuilt as FFmpeg-style faststart MP4: ftyp | moov | free | mdat' + (big ? ' (co64)' : ''));

    return {
      ftypBytes: ftypBytes,
      moovBytes: serialize(asm.moov),
      freeBytes: freeBytes,
      mdatHeaderBytes: mdatHeaderBytes,
      ranges: ranges,
      newMdatStart: ftypBytes.length + moovSize + freeBytes.length,
      mdatSize: payloadLen + mdatHeaderBytes.length,
      hasAudio: !!audio,
      droppedTracks: dropped,
      log: log
    };
  }

  /* Read the top-level box layout (ftyp / moov / mdat) without loading the
     file. Only a 16-byte header per box is read, so a 4 GB file is instant. */
  async function loadLayout(file) {
    var pos = 0, size = file.size, layout = { fileSize: size };
    while (pos + 8 <= size) {
      var head = new Uint8Array(await file.slice(pos, Math.min(pos + 16, size)).arrayBuffer());
      if (head.length < 8) break;
      var sz = rd32(head, 0);
      var t = type4(head, 4);
      var hs = 8;
      if (sz === 1) {
        if (head.length < 16) break;
        sz = rd64(head, 8);
        hs = 16;
      } else if (sz === 0) {
        sz = size - pos;
      }
      if (sz < hs) break;
      if ((t === 'ftyp' || t === 'moov' || t === 'mdat') && !layout[t]) {
        layout[t] = { start: pos, end: pos + sz, hs: hs };
      }
      pos += sz;
    }
    if (!layout.moov) throw new Error('No moov box found — this is not a valid MP4/MOV file.');
    if (!layout.mdat) throw new Error('No mdat box found. Fragmented files (fMP4) are not supported yet.');
    return layout;
  }

  /** Assemble the result as a Blob without loading the video into memory. */
  function buildBlob(file, layout, res) {
    var parts = [res.ftypBytes, res.moovBytes, res.freeBytes, res.mdatHeaderBytes];
    for (var i = 0; i < res.ranges.length; i++) {
      var r = res.ranges[i];
      parts.push(r.bytes ? r.bytes : file.slice(r.start, r.end));
    }
    return new Blob(parts, { type: 'video/mp4' });
  }

  return {
    build: build,
    loadLayout: loadLayout,
    buildBlob: buildBlob,
    parseBoxes: parseBoxes,
    serialize: serialize,
    _const: {
      TOOL_TAG: TOOL_TAG,
      MOVIE_TIMESCALE: MOVIE_TIMESCALE,
      CHUNK_LIMIT: CHUNK_LIMIT,
      TRIM_AUDIO_TO_VIDEO: TRIM_AUDIO_TO_VIDEO,
      LFE_TAIL_FRAMES: LFE_TAIL_FRAMES,
    },
  };
});
