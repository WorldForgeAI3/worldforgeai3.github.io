class OpenAIAdapter {
  constructor(env = process.env, fetchImpl = global.fetch) {
    this.apiKey = env.OPENAI_API_KEY || '';
    this.textModel = env.OPENAI_MODEL || 'gpt-4.1-mini';
    this.imageModel = env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-flare';
    this.fetch = fetchImpl;
  }

  get textStatus() {
    return this.apiKey ? 'configured' : 'needs-key';
  }

  async request(url, payload, timeoutMs = 90000) {
    let response;
    try { response = await this.fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    }); } catch (error) { throw Object.assign(new Error(error?.name==='TimeoutError'?'OpenAI request timed out.':'OpenAI could not be reached.'),{status:504,providerState:'request-failed'}); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const sourceMessage = result.error?.message || `OpenAI returned HTTP ${response.status}.`;
      const authFailure = response.status === 401 || /api.?key|authentication|unauthori[sz]ed|invalid credential/i.test(sourceMessage);
      const quota = response.status===402||response.status===429||/quota|billing|credit|payment/i.test(sourceMessage);
      const message = authFailure ? 'OpenAI rejected the configured credentials. Check the key and its permissions.' : quota ? 'OpenAI reports a quota, rate-limit, or billing restriction. Check the provider account.' : sourceMessage.replace(/(key|token|authorization)\s*[:=]\s*[^\s,;]+/ig,'$1=[redacted]').slice(0,500);
      throw Object.assign(new Error(message), { status: quota?429:502, providerAuth: authFailure, providerState:authFailure?'invalid-key':quota?'quota-unavailable':'request-failed' });
    }
    return result;
  }

  async generateText({ prompt, mode, source = '', history = [] }) {
    const instructions = mode === 'generate'
      ? 'You are a senior browser-game developer. Return a complete, self-contained HTML document only, with inline CSS and JavaScript. It must be playable in a sandboxed iframe, responsive, and have real keyboard or pointer controls. No external scripts, libraries, network requests, or explanations. Use accessible controls and make the visual design polished.'
      : 'You are the Worldforge AI Game Studio coding assistant. Help the user build and debug browser games. When asked to change code, return a complete replacement HTML document in one ```html code block, then briefly explain the change. Do not claim code was changed; the user must apply it in the editor.';
    const conversation = history.slice(-8).map(item => `${item.role === 'assistant' ? 'Assistant' : 'User'}: ${String(item.content || '').slice(0,3000)}`).join('\n');
    const input = mode === 'generate' ? prompt : `Recent conversation:\n${conversation}\n\nGame project source (may be empty):\n${source}\n\nUser request:\n${prompt}`;
    const result = await this.request('https://api.openai.com/v1/responses', { model: this.textModel, instructions, input, store: false });
    const output = (result.output || []).flatMap(item => item.content || []).filter(part => part.type === 'output_text').map(part => part.text).join('\n').trim();
    if (!output) throw Object.assign(new Error('The provider returned no text output.'), { status: 502 });
    return { text: output, model: this.textModel };
  }

  async generateImage(prompt, options={}) {
    const result = await this.request('https://api.openai.com/v1/images/generations', {
      model: this.imageModel, prompt, size: options.size||'1024x1024', quality:options.quality||'auto', output_format:options.outputFormat||'png', n: 1
    }, 120000);
    const image = result.data?.[0]?.b64_json;
    if (!image) throw Object.assign(new Error('Provider returned no image data.'), { status: 502 });
    return { base64: image, model: this.imageModel, format:options.outputFormat||'png' };
  }
}

module.exports = { OpenAIAdapter };
