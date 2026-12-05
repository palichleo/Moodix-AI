/**
 * (0.6.622) The wave of a sound, for its tile in the Archives (claude_design/archives-plan.md, § 2): a sound has no
 * picture, its wave is its small picture. Read in its WAV by the server (never the original in the page), `count`
 * levels from 0 to 1: the loudest point of each part of the sound against the loudest of all. PCM of 8, 16, 24 or 32
 * bits and floats of 32 bits, as the engine writes them, its other chunks (the sheet of Moodix) left aside; null for
 * anything else. At most SAMPLES points are read in a long sound: an overview, read in a few milliseconds.
 */
export const LEVELS = 40;
const SAMPLES = 240000;

export function waveLevels(bytes, count = LEVELS) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 44) return null;
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') return null;
  let format = null,
    data = null;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = bytes.toString('ascii', at, at + 4),
      size = bytes.readUInt32LE(at + 4),
      body = at + 8;
    if (id === 'fmt ' && size >= 16 && body + 16 <= bytes.length) {
      let tag = bytes.readUInt16LE(body);
      // WAVE_FORMAT_EXTENSIBLE: its sub-format says PCM (1) or floats (3).
      if (tag === 0xfffe && size >= 26 && body + 26 <= bytes.length) tag = bytes.readUInt16LE(body + 24);
      format = { tag, channels: bytes.readUInt16LE(body + 2), bits: bytes.readUInt16LE(body + 14) };
    } else if (id === 'data') data = { start: body, end: Math.min(bytes.length, body + size) };
    if (format && data) break;
    at = body + size + (size % 2);
  }
  if (!format || !data || !(format.channels > 0)) return null;
  const { tag, channels, bits } = format,
    width = bits / 8,
    read =
      tag === 3 && bits === 32
        ? at => bytes.readFloatLE(at)
        : tag !== 1
          ? null
          : bits === 8
            ? at => (bytes[at] - 128) / 128
            : bits === 16
              ? at => bytes.readInt16LE(at) / 32768
              : bits === 24
                ? at => bytes.readIntLE(at, 3) / 8388608
                : bits === 32
                  ? at => bytes.readInt32LE(at) / 2147483648
                  : null;
  if (!read) return null;
  const frame = width * channels,
    frames = Math.floor((data.end - data.start) / frame);
  if (frames < 1) return null;
  const parts = Math.max(1, Math.min(count, frames)),
    step = Math.max(1, Math.floor(frames / SAMPLES)),
    peaks = new Float64Array(parts);
  for (let part = 0; part < parts; part++) {
    const from = Math.floor((frames * part) / parts),
      to = Math.floor((frames * (part + 1)) / parts);
    let peak = 0;
    for (let at = from; at < to; at += step)
      for (let channel = 0; channel < channels; channel++) {
        const value = Math.abs(read(data.start + at * frame + channel * width));
        if (value > peak) peak = value;
      }
    peaks[part] = Number.isFinite(peak) ? peak : 0;
  }
  const loudest = Math.max(...peaks);
  return Array.from(peaks, peak => (loudest > 0 ? Math.round((peak / loudest) * 100) / 100 : 0));
}
