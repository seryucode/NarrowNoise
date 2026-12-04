importScripts('./engine.js');

self.onmessage = ({ data }) => {
  try {
    const settings = NoiseEngine.validate(data);
    if (data.task === 'preview') {
      const rendered = NoiseEngine.renderPreview(settings);
      const samples = Float32Array.from(rendered.pcm, sample => sample / 32768);
      self.postMessage({ type: 'preview', samples, sampleRate: rendered.sampleRate }, [samples.buffer]);
      return;
    }
    const encodedMP3 = settings.format === 'mp3';
    const rendered = NoiseEngine.render(settings, value => {
      self.postMessage({ type: 'progress', value: value * (encodedMP3 ? 0.8 : 0.95) });
    });
    let blob;
    if (encodedMP3) {
      importScripts('./vendor/lame.min.js');
      const encoder = new lamejs.Mp3Encoder(rendered.channels, rendered.sampleRate, 320);
      const chunks = [];
      const frames = rendered.pcm.length / rendered.channels;
      const size = 1152;
      for (let offset = 0; offset < frames; offset += size) {
        const count = Math.min(size, frames - offset);
        const left = new Int16Array(count);
        const right = rendered.channels === 2 ? new Int16Array(count) : null;
        for (let i = 0; i < count; i++) {
          left[i] = rendered.pcm[(offset + i) * rendered.channels];
          if (right) right[i] = rendered.pcm[(offset + i) * rendered.channels + 1];
        }
        const bytes = right ? encoder.encodeBuffer(left, right) : encoder.encodeBuffer(left);
        if (bytes.length) chunks.push(new Uint8Array(bytes));
        if (offset % (size * 50) === 0) {
          self.postMessage({ type: 'progress', value: 0.8 + 0.19 * offset / frames });
        }
      }
      const finalBytes = encoder.flush();
      if (finalBytes.length) chunks.push(new Uint8Array(finalBytes));
      blob = new Blob(chunks, { type: 'audio/mpeg' });
    } else {
      blob = new Blob([NoiseEngine.wavBytes(rendered.pcm, rendered.channels)], { type: 'audio/wav' });
    }
    self.postMessage({ type: 'done', blob });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || '音声を生成できませんでした。' });
  }
};
