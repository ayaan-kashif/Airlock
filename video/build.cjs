// Builds video/out/airlock-demo.mp4 (1280x720) and airlock-demo.srt from video/script.json:
// each scene is one still image (title card or live Jira screenshot) shown for the length of its narration.
// Uses the ffmpeg binary from the ffmpeg-static dev dependency, so nothing is installed outside this folder.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');

const dir = __dirname;
const out = path.join(dir, 'out');
fs.mkdirSync(out, { recursive: true });
const scenes = JSON.parse(fs.readFileSync(path.join(dir, 'script.json'), 'utf8'));
const PAD = 0.7; // seconds of silence after each narration line

function wavSeconds(file) {
  const b = fs.readFileSync(file);
  const byteRate = b.readUInt32LE(28);
  let i = 12; // walk RIFF chunks to find "data"
  while (i < b.length - 8) {
    const id = b.toString('ascii', i, i + 4);
    const size = b.readUInt32LE(i + 4);
    if (id === 'data') return size / byteRate;
    i += 8 + size;
  }
  throw new Error(`no data chunk in ${file}`);
}

const srtTime = (s) => {
  const ms = Math.round(s * 1000);
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
  const sec = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  return `${h}:${m}:${sec},${String(ms % 1000).padStart(3, '0')}`;
};

const list = [];
const srt = [];
let t = 0;
scenes.forEach((s, n) => {
  const img = path.join(dir, s.image);
  const wav = path.join(dir, 'audio', `${s.id}.wav`);
  if (!fs.existsSync(img)) throw new Error(`missing image ${s.image}`);
  const dur = wavSeconds(wav) + PAD;
  const seg = path.join(out, `${s.id}.mp4`);
  execFileSync(ffmpeg, [
    '-y', '-loglevel', 'error',
    '-loop', '1', '-framerate', '30', '-i', img,
    '-i', wav,
    '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0x0B1F3A,format=yuv420p',
    '-af', `apad=pad_dur=${PAD}`,
    '-t', dur.toFixed(3),
    '-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'medium', '-crf', '20', '-r', '30',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
    seg,
  ]);
  list.push(`file '${seg.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
  srt.push(`${n + 1}\n${srtTime(t)} --> ${srtTime(t + dur - PAD)}\n${s.text}\n`);
  t += dur;
});

fs.writeFileSync(path.join(out, 'list.txt'), list.join('\n'));
const final = path.join(out, 'airlock-demo.mp4');
execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(out, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', final]);
fs.writeFileSync(path.join(out, 'airlock-demo.srt'), srt.join('\n'));
scenes.forEach((s) => fs.rmSync(path.join(out, `${s.id}.mp4`), { force: true }));
fs.rmSync(path.join(out, 'list.txt'), { force: true });
console.log(`built ${final}  ${t.toFixed(1)} s, ${(fs.statSync(final).size / 1e6).toFixed(1)} MB`);
