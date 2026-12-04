/* Browser-local audio synthesis. No network or microphone access. */
(() => {
  'use strict';
  const sampleRate = 48000;
  const blockSize = 65536;
  const hopSize = blockSize / 2;
  const noiseWidth = 200;
  const frequencyLimits = {
    noise: { min: 120, max: 11900 },
    ambient: { min: 100, max: 12000 },
  };

  function validate(input) {
    if (!['noise', 'ambient'].includes(input.mode)) throw new Error('音の種類を選んでください。');
    const center = Number(input.center);
    const width = noiseWidth;
    const duration = 180;
    const limits = frequencyLimits[input.mode];
    if (!Number.isFinite(center) || center < limits.min || center > limits.max) {
      throw new Error(`基準周波数は${limits.min.toLocaleString('en-US')}〜${limits.max.toLocaleString('en-US')}Hzで指定してください。`);
    }
    if (!['wav', 'mp3'].includes(input.format)) throw new Error('保存形式を選んでください。');
    return {
      center, width, duration, mode: input.mode, format: input.format,
      low: Math.max(20, center - width / 2),
      high: Math.min(12000, center + width / 2),
    };
  }

  function inverseFFT(real, imaginary) {
    const size = real.length;
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [real[i], real[j]] = [real[j], real[i]];
        [imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]];
      }
    }
    for (let length = 2; length <= size; length *= 2) {
      const angle = 2 * Math.PI / length;
      const stepReal = Math.cos(angle);
      const stepImaginary = Math.sin(angle);
      for (let start = 0; start < size; start += length) {
        let rotationReal = 1;
        let rotationImaginary = 0;
        for (let offset = 0; offset < length / 2; offset++) {
          const first = start + offset;
          const second = first + length / 2;
          const valueReal = real[second] * rotationReal - imaginary[second] * rotationImaginary;
          const valueImaginary = real[second] * rotationImaginary + imaginary[second] * rotationReal;
          real[second] = real[first] - valueReal;
          imaginary[second] = imaginary[first] - valueImaginary;
          real[first] += valueReal;
          imaginary[first] += valueImaginary;
          const nextReal = rotationReal * stepReal - rotationImaginary * stepImaginary;
          rotationImaginary = rotationReal * stepImaginary + rotationImaginary * stepReal;
          rotationReal = nextReal;
        }
      }
    }
    for (let i = 0; i < size; i++) real[i] /= size;
  }

  function randomGaussian() {
    return Math.sqrt(-2 * Math.log(Math.max(Number.MIN_VALUE, Math.random())))
      * Math.cos(2 * Math.PI * Math.random());
  }

  function noiseBlock(settings) {
    const real = new Float64Array(blockSize);
    const imaginary = new Float64Array(blockSize);
    const edgeWidth = Math.min(8, (settings.high - settings.low) / 4);
    const firstBin = Math.ceil(settings.low * blockSize / sampleRate);
    const lastBin = Math.floor(settings.high * blockSize / sampleRate);
    for (let bin = firstBin; bin <= lastBin; bin++) {
      const frequency = bin * sampleRate / blockSize;
      const edge = Math.min(frequency - settings.low, settings.high - frequency);
      const taper = Math.sin(Math.min(1, edge / edgeWidth) * Math.PI / 2) ** 2;
      real[bin] = randomGaussian() * taper;
      imaginary[bin] = randomGaussian() * taper;
      real[blockSize - bin] = real[bin];
      imaginary[blockSize - bin] = -imaginary[bin];
    }
    inverseFFT(real, imaginary);
    let energy = 0;
    for (const value of real) energy += value * value;
    const gain = 10 ** (-30 / 20) / Math.sqrt(energy / blockSize);
    for (let i = 0; i < blockSize; i++) {
      real[i] *= gain * Math.sin(Math.PI * i / blockSize);
    }
    return real;
  }

  function addOscillator(output, frequency, gain, startSample) {
    const step = 2 * Math.PI * frequency / sampleRate;
    const cosine = Math.cos(step);
    const sine = Math.sin(step);
    let stateSine = Math.sin(step * startSample);
    let stateCosine = Math.cos(step * startSample);
    for (let i = 0; i < output.length; i++) {
      output[i] += gain * (stateSine + 0.14 * 2 * stateSine * stateCosine);
      const nextSine = stateSine * cosine + stateCosine * sine;
      stateCosine = stateCosine * cosine - stateSine * sine;
      stateSine = nextSine;
    }
  }

  const chords = [
    [50, 57, 61, 64, 66], [47, 54, 57, 61, 62],
    [43, 50, 54, 57, 59], [45, 52, 55, 59, 62],
  ];
  const melody = [74, 73, 69, 66, 69, 73, 74, 78, 74, 71, 69, 66,
    69, 71, 76, 74, 73, 69, 66, 62, 66, 69, 73, 74];
  const noteFrequency = note => 440 * 2 ** ((note - 69) / 12);

  function ambientBlock(startSample, length, center) {
    const left = new Float64Array(length);
    const right = new Float64Array(length);
    const startTime = startSample / sampleRate;
    const endTime = (startSample + length) / sampleRate;
    const firstChord = Math.max(0, Math.floor((startTime - 26.5) / 22.5));
    const lastChord = Math.floor((endTime + 4) / 22.5);
    for (let index = firstChord; index <= lastChord; index++) {
      const chordStart = index * 22.5 - 4;
      const chordLeft = new Float64Array(length);
      const chordRight = new Float64Array(length);
      for (const note of chords[index % chords.length]) {
        addOscillator(chordLeft, noteFrequency(note) * 0.9993, 0.022, startSample);
        addOscillator(chordRight, noteFrequency(note) * 1.0007, 0.022, startSample);
      }
      for (let i = 0; i < length; i++) {
        const time = startTime + i / sampleRate - chordStart;
        const position = Math.max(0, Math.min(1, time / 7, (30.5 - time) / 9));
        const envelope = Math.sin(position * Math.PI / 2) ** 2;
        left[i] += chordLeft[i] * envelope;
        right[i] += chordRight[i] * envelope;
      }
    }
    const firstNote = Math.max(0, Math.floor((startTime - 17) / 7.1));
    const lastNote = Math.floor((endTime - 5) / 7.1);
    for (let index = firstNote; index <= lastNote; index++) {
      const noteStart = 5 + index * 7.1;
      const voice = new Float64Array(length);
      addOscillator(voice, noteFrequency(melody[index % melody.length]), 0.018, startSample);
      const pan = 0.35 + 0.3 * Math.sin(index * 1.7);
      for (let i = 0; i < length; i++) {
        const time = startTime + i / sampleRate - noteStart;
        if (time < 0 || time > 12) continue;
        const tail = Math.min(1, (12 - time) / 2);
        const envelope = (1 - Math.exp(-time / 0.12)) * Math.exp(-time / 2.7) * tail;
        left[i] += voice[i] * envelope * Math.sqrt(1 - pan);
        right[i] += voice[i] * envelope * Math.sqrt(pan);
      }
    }
    // A steady high tone at -45 dBFS RMS, identical in both channels.
    const tone = new Float64Array(length);
    // Use a pure sine here, without the musical oscillator's harmonic.
    const step = 2 * Math.PI * center / sampleRate;
    for (let i = 0; i < length; i++) {
      tone[i] = Math.sin(step * (startSample + i)) * Math.SQRT2 * 10 ** (-45 / 20);
      left[i] += tone[i];
      right[i] += tone[i];
    }
    return [left, right];
  }

  function synthesize(settings, progress = () => {}) {
    const channels = settings.mode === 'ambient' ? 2 : 1;
    const frames = settings.duration * sampleRate;
    const pcm = new Int16Array(frames * channels);
    const fadeFrames = Math.min(8 * sampleRate, frames / 3);
    let previous = settings.mode === 'noise' ? noiseBlock(settings) : null;
    for (let start = 0; start < frames; start += hopSize) {
      const length = Math.min(hopSize, frames - start);
      let audio;
      if (settings.mode === 'noise') {
        const next = noiseBlock(settings);
        const mono = new Float64Array(length);
        for (let i = 0; i < length; i++) mono[i] = previous[hopSize + i] + next[i];
        previous = next;
        audio = [mono];
      } else {
        audio = ambientBlock(start, length, settings.center);
      }
      for (let i = 0; i < length; i++) {
        const position = Math.min(1, (start + i) / fadeFrames, (frames - 1 - start - i) / fadeFrames);
        const envelope = Math.sin(position * Math.PI / 2) ** 2;
        for (let channel = 0; channel < channels; channel++) {
          const sample = Math.max(-1, Math.min(1, audio[channel][i] * envelope));
          pcm[(start + i) * channels + channel] = Math.round(sample * 32767);
        }
      }
      progress((start + length) / frames);
    }
    return { pcm, channels, sampleRate, settings };
  }

  function render(input, progress) {
    return synthesize(validate(input), progress);
  }

  function renderPreview(input) {
    const settings = validate(input);
    if (settings.mode !== 'noise') throw new Error('試聴は狭帯域ノイズで利用できます。');
    return synthesize({ ...settings, duration: 10 });
  }

  function wavBytes(pcm, channels) {
    const bytes = new ArrayBuffer(44 + pcm.length * 2);
    const view = new DataView(bytes);
    function text(offset, value) {
      for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
    }
    text(0, 'RIFF');
    view.setUint32(4, bytes.byteLength - 8, true);
    text(8, 'WAVE');
    text(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);
    return bytes;
  }

  globalThis.NoiseEngine = { validate, render, renderPreview, wavBytes, frequencyLimits };
})();
