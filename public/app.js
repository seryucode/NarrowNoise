'use strict';
const form = document.getElementById('generator');
const settingsFields = document.getElementById('settings');
const center = document.getElementById('center');
const centerRange = document.getElementById('center-range');
const width = document.getElementById('width');
const widthRange = document.getElementById('width-range');
const duration = document.getElementById('duration');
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
let worker = null;
let audioURL = null;

function readSettings() {
  return NoiseEngine.validate({
    center: center.value, width: width.value, duration: duration.value,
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
  clearResult();
  errorText.hidden = true;
  try {
    const settings = readSettings();
    const isNoise = settings.mode === 'noise';
    document.getElementById('width-control').hidden = !isNoise;
    document.getElementById('tone-note').hidden = isNoise;
    document.getElementById('band-note').textContent = `${settings.low}〜${settings.high} Hzの範囲で音を生成します。`;
    document.getElementById('tone-note').textContent = `${settings.center} Hzの小さな音を、穏やかな和音に重ねます。`;
    document.getElementById('sound-mode').textContent = isNoise ? '狭帯域ノイズ' : 'アンビエント＋高音';
    document.getElementById('sound-band').replaceChildren(
      document.createTextNode(isNoise ? `${settings.low}–${settings.high} ` : `${settings.center} `),
      Object.assign(document.createElement('small'), { textContent: 'Hz' }),
    );
    document.getElementById('format-label').textContent = settings.format.toUpperCase();
    statusText.textContent = '設定を選んで「音声を生成する」を押してください。';
    drawSpectrum(settings);
  } catch (error) {
    statusText.textContent = error.message;
  }
}

for (const [number, slider] of [[center, centerRange], [width, widthRange]]) {
  number.addEventListener('input', () => {
    if (number.validity.valid) slider.value = number.value;
    updateSettings();
  });
  slider.addEventListener('input', () => {
    number.value = slider.value;
    updateSettings();
  });
}
for (const input of form.querySelectorAll('input[type=radio], select')) {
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
      document.getElementById('file-info').textContent = `${settings.duration}秒 · ${(data.blob.size / 1e6).toFixed(1)} MB · ${settings.mode === 'noise' ? 'モノラル' : 'ステレオ'}`;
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
});
player.addEventListener('volumechange', () => {
  volume.value = Math.round(player.volume * 100);
  document.getElementById('volume-value').value = `${volume.value}%`;
});
window.addEventListener('pagehide', () => {
  finishWork();
  clearResult();
  statusText.textContent = '設定を選んで「音声を生成する」を押してください。';
});
player.volume = 0.1;
updateSettings();
