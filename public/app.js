'use strict';
const form = document.getElementById('generator');
const settingsFields = document.getElementById('settings');
const center = document.getElementById('center');
const centerRange = document.getElementById('center-range');
const format = document.getElementById('format');
const statusText = document.getElementById('status');
const progress = document.getElementById('progress');
const cancel = document.getElementById('cancel');
const result = document.getElementById('result');
const player = document.getElementById('player');
const download = document.getElementById('download');
const errorText = document.getElementById('form-error');
const volume = document.getElementById('volume');
const canvas = document.getElementById('spectrum');
const previewButton = document.getElementById('preview');
const previewStatus = document.getElementById('preview-status');
let worker = null;
let audioURL = null;
let previewWorker = null;
let previewContext = null;
let previewSource = null;
let previewGain = null;
let previewRequest = 0;

function stopPreview() {
  previewRequest++;
  if (previewWorker) previewWorker.terminate();
  previewWorker = null;
  if (previewSource) {
    previewGain.gain.setTargetAtTime(0, previewContext.currentTime, 0.015);
    previewSource.stop(previewContext.currentTime + 0.08);
    previewSource = null;
    previewGain = null;
  }
  previewButton.textContent = 'ノイズを10秒試聴';
  previewButton.setAttribute('aria-pressed', 'false');
  previewStatus.textContent = '';
}

previewButton.addEventListener('click', async () => {
  if (previewButton.getAttribute('aria-pressed') === 'true') {
    stopPreview();
    previewStatus.textContent = '試聴を停止しました。';
    return;
  }
  stopPreview();
  const request = previewRequest;
  try {
    const settings = readSettings();
    player.pause();
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('このブラウザは試聴に対応していません。');
    if (!previewContext) previewContext = new AudioContextClass();
    previewButton.textContent = '試聴を止める';
    previewButton.setAttribute('aria-pressed', 'true');
    previewStatus.textContent = '試聴用のノイズを準備しています…';
    await previewContext.resume();
    if (request !== previewRequest) return;
    previewWorker = new Worker('./worker.js');
    previewWorker.onerror = () => {
      if (request !== previewRequest) return;
      stopPreview();
      previewStatus.textContent = '試聴を開始できませんでした。再度お試しください。';
    };
    previewWorker.onmessage = ({ data }) => {
      if (request !== previewRequest) return;
      if (data.type === 'error') {
        stopPreview();
        previewStatus.textContent = data.message;
      } else if (data.type === 'preview') {
        previewWorker.terminate();
        previewWorker = null;
        try {
          const buffer = previewContext.createBuffer(1, data.samples.length, data.sampleRate);
          buffer.copyToChannel(data.samples, 0);
          const source = previewContext.createBufferSource();
          const gain = previewContext.createGain();
          source.buffer = buffer;
          gain.gain.value = Number(volume.value) / 100;
          source.connect(gain).connect(previewContext.destination);
          previewSource = source;
          previewGain = gain;
          source.onended = () => {
            source.disconnect();
            gain.disconnect();
            if (previewSource === source) {
              previewSource = null;
              previewGain = null;
              previewButton.textContent = 'ノイズを10秒試聴';
              previewButton.setAttribute('aria-pressed', 'false');
              previewStatus.textContent = '試聴が終了しました。';
            }
          };
          source.start();
          previewStatus.textContent = `${settings.low}〜${settings.high}Hzのノイズを10秒間再生しています。`;
        } catch (error) {
          stopPreview();
          previewStatus.textContent = '音の再生を開始できませんでした。再度お試しください。';
        }
      }
    };
    previewWorker.postMessage({ ...settings, task: 'preview' });
  } catch (error) {
    if (request !== previewRequest) return;
    stopPreview();
    previewStatus.textContent = error.message;
  }
});

function readSettings() {
  return NoiseEngine.validate({
    center: center.value,
    mode: form.elements.mode.value, format: format.value,
  });
}

function clearResult() {
  player.pause();
  player.removeAttribute('src');
  player.load();
  if (audioURL) URL.revokeObjectURL(audioURL);
  audioURL = null;
  download.removeAttribute('href');
  result.hidden = true;
}

function drawSpectrum(settings) {
  const context = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  context.clearRect(0, 0, w, h);
  context.strokeStyle = '#293d43';
  context.lineWidth = 1;
  for (let i = 0; i <= 12; i++) {
    context.beginPath();
    context.moveTo(w * i / 12, 0);
    context.lineTo(w * i / 12, h);
    context.stroke();
  }
  for (let i = 1; i <= 4; i++) {
    context.beginPath();
    context.moveTo(0, h * i / 4);
    context.lineTo(w, h * i / 4);
    context.stroke();
  }
  const isNoise = settings.mode === 'noise';
  const low = isNoise ? settings.low : settings.center - 12;
  const high = isNoise ? settings.high : settings.center + 12;
  const left = w * low / 12000;
  const right = Math.min(w, w * high / 12000);
  const gradient = context.createLinearGradient(0, h * .12, 0, h);
  gradient.addColorStop(0, '#b5e7ca');
  gradient.addColorStop(1, '#29463d');
  context.fillStyle = gradient;
  context.fillRect(left, h * .18, Math.max(3, right - left), h * .82);
  context.strokeStyle = '#b5e7ca';
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(left, h);
  context.lineTo(left, h * .18);
  context.lineTo(right, h * .18);
  context.lineTo(right, h);
  context.stroke();
  if (!isNoise) {
    context.fillStyle = '#4d7667';
    for (let i = 0; i < 10; i++) {
      const height = (1 - i / 12) * h * .4;
      context.fillRect(7 + i * 5, h - height, 2, height);
    }
  }
  canvas.setAttribute('aria-label', isNoise
    ? `生成予定の帯域 ${settings.low}〜${settings.high} Hzの模式図`
    : `アンビエントと${settings.center} Hzの音の模式図`);
}

function updateSettings() {
  stopPreview();
  clearResult();
  errorText.hidden = true;
  try {
    const settings = readSettings();
    const isNoise = settings.mode === 'noise';
    document.getElementById('preview-controls').hidden = !isNoise;
    document.getElementById('band-note').hidden = !isNoise;
    document.getElementById('tone-note').hidden = isNoise;
    document.getElementById('band-note').textContent = `帯域幅200Hz固定 · ${settings.low}〜${settings.high} Hzの音を生成します。`;
    document.getElementById('tone-note').textContent = `${settings.center} Hzの小さな音を、穏やかな和音に重ねます。`;
    document.getElementById('sound-mode').textContent = isNoise ? '狭帯域ノイズ' : 'アンビエント＋高音';
    document.getElementById('sound-band').replaceChildren(
      document.createTextNode(isNoise ? `${settings.low}–${settings.high} ` : `${settings.center} `),
      Object.assign(document.createElement('small'), { textContent: 'Hz' }),
    );
    document.getElementById('format-label').textContent = settings.format.toUpperCase();
    statusText.textContent = '音声を生成すると、ここに再生ボタンが表示されます。';
    drawSpectrum(settings);
  } catch (error) {
    statusText.textContent = error.message;
  }
}

center.addEventListener('input', () => {
  if (center.validity.valid) centerRange.value = center.value;
  updateSettings();
});
centerRange.addEventListener('input', () => {
  center.value = centerRange.value;
  updateSettings();
});
for (const input of form.querySelectorAll('input[type=radio]')) {
  input.addEventListener('change', () => {
    const limits = NoiseEngine.frequencyLimits[form.elements.mode.value];
    for (const control of [center, centerRange]) {
      control.min = limits.min;
      control.max = limits.max;
    }
    center.value = Math.max(limits.min, Math.min(limits.max, Number(center.value)));
    centerRange.value = center.value;
    document.getElementById('frequency-min').textContent = `${limits.min.toLocaleString('en-US')} Hz`;
    document.getElementById('frequency-max').textContent = `${limits.max.toLocaleString('en-US')} Hz`;
    updateSettings();
  });
}
for (const input of form.querySelectorAll('select')) {
  input.addEventListener('change', updateSettings);
}

function finishWork() {
  if (worker) worker.terminate();
  worker = null;
  settingsFields.disabled = false;
  cancel.hidden = true;
  progress.hidden = true;
  document.getElementById('generate').textContent = '音声を生成する';
}

function showError(message) {
  finishWork();
  errorText.textContent = message;
  errorText.hidden = false;
  statusText.textContent = '生成を完了できませんでした。設定を確認して再度お試しください。';
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (worker) return;
  stopPreview();
  let settings;
  try { settings = readSettings(); }
  catch (error) { showError(error.message); return; }
  clearResult();
  errorText.hidden = true;
  settingsFields.disabled = true;
  cancel.hidden = false;
  progress.value = 0;
  progress.hidden = false;
  statusText.textContent = '音声を生成しています。長い音声は少し時間がかかります。';
  document.getElementById('generate').textContent = '生成中…';
  try { worker = new Worker('./worker.js'); }
  catch (error) { showError('音声処理を開始できませんでした。最新のブラウザで開き直してください。'); return; }
  worker.onerror = () => showError('音声処理中に問題が発生しました。短い音声で再度お試しください。');
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') {
      progress.value = data.value;
      statusText.textContent = settings.format === 'mp3' && data.value >= 0.8
        ? `MP3に変換しています… ${Math.round(data.value * 100)}%`
        : `音声を生成しています… ${Math.round(data.value * 100)}%`;
    } else if (data.type === 'error') {
      showError(data.message);
    } else if (data.type === 'done') {
      finishWork();
      audioURL = URL.createObjectURL(data.blob);
      player.src = audioURL;
      player.volume = Number(volume.value) / 100;
      const band = settings.mode === 'noise' ? `${settings.low}-${settings.high}Hz` : `${settings.center}Hz`;
      const name = `NarrowNoise_${settings.mode}_${band}_${settings.duration}s.${settings.format}`;
      download.href = audioURL;
      download.download = name;
      download.textContent = `${settings.format.toUpperCase()}をダウンロード`;
      document.getElementById('file-info').textContent = `3分 · ${(data.blob.size / 1e6).toFixed(1)} MB · ${settings.mode === 'noise' ? 'モノラル' : 'ステレオ'}`;
      result.hidden = false;
      statusText.textContent = 'できました。小さい音量で試聴してから保存できます。';
    }
  };
  worker.postMessage(settings);
});

cancel.addEventListener('click', () => {
  finishWork();
  statusText.textContent = '生成を中止しました。設定を変えて作り直せます。';
});
volume.addEventListener('input', () => {
  player.volume = Number(volume.value) / 100;
  document.getElementById('volume-value').value = `${volume.value}%`;
  if (previewGain) previewGain.gain.setTargetAtTime(Number(volume.value) / 100, previewContext.currentTime, 0.015);
});
player.addEventListener('volumechange', () => {
  volume.value = Math.round(player.volume * 100);
  document.getElementById('volume-value').value = `${volume.value}%`;
  if (previewGain) previewGain.gain.setTargetAtTime(player.volume, previewContext.currentTime, 0.015);
});
player.addEventListener('play', stopPreview);
window.addEventListener('pagehide', () => {
  stopPreview();
  if (previewContext) previewContext.close();
  previewContext = null;
  finishWork();
  clearResult();
  statusText.textContent = '音声を生成すると、ここに再生ボタンが表示されます。';
});
player.volume = 0.1;
updateSettings();
