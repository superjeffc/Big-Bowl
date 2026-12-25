#!/usr/bin/env node
/**
 * Pre-generates static Big Bowl announcer MP3 clips using Gemini 3.8 Flash TTS.
 *
 * Authentication (auto-detected):
 *   1. GEMINI_API_KEY env var or .env.local -> Gemini API v1beta/interactions
 *   2. Google Cloud ADC (`gcloud auth application-default`) -> Vertex AI global v1beta1 generateContent
 *
 * Usage:
 *   npm run generate:announcer
 *   GEMINI_API_KEY=... npm run generate:announcer
 *
 * Optional flags:
 *   --force              Regenerate clips that already exist
 *   --only=id1,id2       Generate only the listed clip IDs
 *   --voice=Fenrir       Override the configured voice
 *   --model=gemini-3.8-flash-tts  Override the TTS model
 *   --project=<id>       Override GCP project ID when using ADC
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'utils', 'announcer-manifest.json');
const OUTPUT_DIR = path.join(ROOT_DIR, 'public', 'audio', 'announcer');
const INTERACTIONS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';

function loadApiKeyFromEnvFiles() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  for (const filename of ['.env.local', '.env']) {
    const filePath = path.join(ROOT_DIR, filename);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = trimmed.match(/^GEMINI_API_KEY\s*=\s*(.+)$/);
      if (match) {
        return match[1].trim().replace(/^['"]|['"]$/g, '');
      }
    }
  }
  return '';
}

function loadVertexAdcAuth(projectOverride) {
  let token = '';
  try {
    token = execFileSync('gcloud', ['auth', 'application-default', 'print-access-token'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
  if (!token) return null;

  let project = projectOverride || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || '';
  if (!project) {
    try {
      const adcPath =
        process.env.GOOGLE_APPLICATION_CREDENTIALS ||
        path.join(os.homedir(), '.config', 'gcloud', 'application_default_credentials.json');
      if (fs.existsSync(adcPath)) {
        const adc = JSON.parse(fs.readFileSync(adcPath, 'utf8'));
        if (typeof adc.quota_project_id === 'string' && adc.quota_project_id.trim()) {
          project = adc.quota_project_id.trim();
        }
      }
    } catch {
      // Ignore ADC file parse failures
    }
  }
  if (!project) {
    try {
      project = execFileSync('gcloud', ['config', 'get-value', 'project'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      // Ignore
    }
  }
  if (!project) return null;

  return { mode: 'vertex-adc', token, project };
}

function parseArgs(argv) {
  const opts = {
    force: false,
    only: null,
    voice: null,
    model: null,
    project: null,
  };
  for (const arg of argv) {
    if (arg === '--force') {
      opts.force = true;
    } else if (arg.startsWith('--only=')) {
      opts.only = new Set(
        arg
          .slice('--only='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
    } else if (arg.startsWith('--voice=')) {
      opts.voice = arg.slice('--voice='.length).trim();
    } else if (arg.startsWith('--model=')) {
      opts.model = arg.slice('--model='.length).trim();
    } else if (arg.startsWith('--project=')) {
      opts.project = arg.slice('--project='.length).trim();
    }
  }
  return opts;
}

function wrapPcmAsWav(pcmBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function ensureWavBuffer(rawAudio) {
  if (
    rawAudio.length >= 12 &&
    rawAudio.subarray(0, 4).toString('ascii') === 'RIFF' &&
    rawAudio.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return rawAudio;
  }
  return wrapPcmAsWav(rawAudio, 24000, 1, 16);
}

function extractAudioBase64(responseJson) {
  // Vertex AI / generateContent shape: candidates[0].content.parts[].inlineData.data
  if (Array.isArray(responseJson?.candidates)) {
    for (const candidate of responseJson.candidates) {
      const parts = candidate?.content?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        const data = part?.inlineData?.data;
        if (typeof data === 'string' && data.length > 0) {
          return data;
        }
      }
    }
  }
  // Gemini Interactions API shape: steps[].content[].data
  if (Array.isArray(responseJson?.steps)) {
    const blocks = responseJson.steps
      .filter((step) => step?.type === 'model_output' && Array.isArray(step.content))
      .flatMap((step) => step.content)
      .filter((item) => item?.type === 'audio' && typeof item.data === 'string' && item.data.length > 0);
    if (blocks.length > 0) {
      return blocks[blocks.length - 1].data;
    }
  }
  if (typeof responseJson?.output_audio?.data === 'string' && responseJson.output_audio.data.length > 0) {
    return responseJson.output_audio.data;
  }
  return null;
}

function postJsonWithHardTimeout(urlString, headers, bodyString, timeoutMs = 25_000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    let settled = false;
    const done = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      if (err) reject(err);
      else resolve(result);
    };

    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname + parsed.search,
        method: 'POST',
        headers: {
          ...headers,
          'Content-Length': Buffer.byteLength(bodyString),
          Connection: 'close',
        },
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          done(null, {
            status: res.statusCode ?? 0,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', (err) => done(err));
      }
    );

    const hardTimer = setTimeout(() => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
      done(new Error(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    req.on('error', (err) => done(err));
    req.write(bodyString);
    req.end();
  });
}

async function synthesizeWav({ auth, model, voice, text, style }) {
  let url;
  let headers;
  let payload;

  if (auth.mode === 'vertex-adc') {
    url = `https://aiplatform.googleapis.com/v1beta1/projects/${encodeURIComponent(
      auth.project
    )}/locations/global/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
    headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auth.token}`,
      'x-goog-user-project': auth.project,
    };
    const part = { text };
    if (style && style.trim().length > 0) {
      part.speechMetadata = { style: style.trim() };
    }
    payload = {
      contents: [{ role: 'user', parts: [part] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: voice,
            },
          },
        },
      },
    };
  } else {
    url = INTERACTIONS_ENDPOINT;
    headers = {
      'Content-Type': 'application/json',
      'x-goog-api-key': auth.apiKey,
    };
    const textBlock = { type: 'text', text };
    if (style && style.trim().length > 0) {
      textBlock.annotations = [{ type: 'speech_metadata', style: style.trim() }];
    }
    payload = {
      model,
      input: [{ type: 'user_input', content: [textBlock] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice }] },
    };
  }

  const bodyString = JSON.stringify(payload);
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await postJsonWithHardTimeout(url, headers, bodyString, 25_000);

      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`Gemini TTS HTTP ${res.status}: ${res.text.slice(0, 300)}`);
        const delayMs = 1500 * Math.pow(2, attempt);
        console.warn(`  Retrying in ${delayMs}ms (${lastError.message})`);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Gemini TTS HTTP ${res.status}: ${res.text.slice(0, 500)}`);
      }

      const json = JSON.parse(res.text);
      const b64 = extractAudioBase64(json);
      if (!b64) {
        throw new Error(`No audio block found in response: ${res.text.slice(0, 400)}`);
      }

      return ensureWavBuffer(Buffer.from(b64, 'base64'));
    } catch (err) {
      lastError = err;
      const errMsg = String(err?.name || '') + ' ' + String(err?.message || '');
      if (attempt < 3 && /Timeout|Abort|timed out|ECONNRESET|socket|HTTP (429|5\d\d)/.test(errMsg)) {
        const delayMs = 1500 * Math.pow(2, attempt);
        console.warn(`  Retrying in ${delayMs}ms (${errMsg.trim().slice(0, 140)})`);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastError ?? new Error('Failed to synthesize audio.');
}

function encodeNormalizedMp3(wavBuffer, outMp3Path) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigbowl-tts-'));
  const tmpWav = path.join(tmpDir, 'in.wav');
  try {
    fs.writeFileSync(tmpWav, wavBuffer);
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        tmpWav,
        '-af',
        'silenceremove=start_periods=1:start_silence=0.04:start_threshold=-55dB,loudnorm=I=-16:TP=-1.5:LRA=11',
        '-ac',
        '1',
        '-ar',
        '24000',
        '-b:a',
        '64k',
        outMp3Path,
      ],
      { stdio: 'inherit' }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiKey = loadApiKeyFromEnvFiles();
  const auth = apiKey
    ? { mode: 'gemini-api-key', apiKey }
    : loadVertexAdcAuth(opts.project);

  if (!auth) {
    console.error(
      'Error: No Gemini API key or Google Cloud ADC credentials found.\n' +
        'Authenticate with `gcloud auth application-default login` or set GEMINI_API_KEY.'
    );
    process.exit(1);
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const model = opts.model || manifest.model || 'gemini-3.8-flash-tts';
  const voice = opts.voice || manifest.voice || 'Fenrir';

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const targetClips = manifest.clips.filter((clip) => !opts.only || opts.only.has(clip.id));
  console.log(
    `Generating ${targetClips.length} announcer clip(s) via ${auth.mode}` +
      (auth.mode === 'vertex-adc' ? ` (project=${auth.project})` : '') +
      ` | model=${model}, voice=${voice} -> ${path.relative(ROOT_DIR, OUTPUT_DIR)}`
  );

  let generated = 0;
  let skipped = 0;

  for (let i = 0; i < targetClips.length; i++) {
    const clip = targetClips[i];
    const outPath = path.join(OUTPUT_DIR, `${clip.id}.mp3`);
    if (!opts.force && fs.existsSync(outPath) && fs.statSync(outPath).size > 500) {
      skipped++;
      console.log(`[${i + 1}/${targetClips.length}] SKIP ${clip.id}.mp3 (already exists; pass --force to overwrite)`);
      continue;
    }

    process.stdout.write(`[${i + 1}/${targetClips.length}] Synthesizing ${clip.id}... `);
    const wav = await synthesizeWav({
      auth,
      model,
      voice,
      text: clip.text,
      style: clip.style,
    });
    encodeNormalizedMp3(wav, outPath);
    const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
    console.log(`OK (${sizeKb} KB)`);
    generated++;

    if (i < targetClips.length - 1) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  console.log(`Done! Generated ${generated}, skipped ${skipped}.`);
}

main().catch((err) => {
  console.error('\nAnnouncer generation failed:', err);
  process.exit(1);
});
