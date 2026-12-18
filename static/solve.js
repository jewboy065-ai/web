// Runs entirely in the browser: calls each provider directly with the keys you enter.
const PROMPTS = {
  abcd: 'This is a screenshot. Find the multiple-choice question on it. Reply on the first line with ONLY the letter of the best answer (A, B, C, D, or E). On the second line give a one-sentence reason. If there is no multiple-choice question, reply "?" on the first line and say what you see on the second.',
  short: 'This is a screenshot. Find the question on it and give the shortest correct answer you can, then at most one sentence of reasoning. If there is no question, briefly say what you see.',
  explain: 'This is a screenshot. Explain briefly (3-5 sentences) what is on screen and what the user probably needs to know or do next.'
};
const letterOf = t => { const m = (t.split('\n')[0] || '').match(/\b([A-E])\b|^([A-E])[.)]/i) || []; return (m[1] || m[2] || '').toUpperCase() || '?'; };
const reasonOf = t => t.split('\n').slice(1).join(' ').trim();

async function post(url, headers, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || (typeof j.error === 'string' ? j.error : '') || r.statusText);
  return j;
}
const chat = (name, url, key, model) => ({
  name, model,
  call: async (img, text) => {
    const j = await post(url, { authorization: 'Bearer ' + key }, {
      model, max_completion_tokens: 2000,
      messages: [{ role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + img } }] }]
    });
    return (j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  }
});

function providers(k) {
  const list = [];
  if (k.anthropic) list.push({ name: 'Claude', model: 'claude-sonnet-5-5', call: async (img, text) => {
    const j = await post('https://api.anthropic.com/v1/messages',
      { 'x-api-key': k.anthropic, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      { model: 'claude-sonnet-5-5', max_tokens: 500, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img } }, { type: 'text', text }] }] });
    return (j.content || []).map(c => c.text || '').join('').trim();
  } });
  if (k.openai) list.push(chat('OpenAI', 'https://api.openai.com/v1/chat/completions', k.openai, 'gpt-4o'));
  if (k.groq) list.push(chat('Groq', 'https://api.groq.com/openai/v1/chat/completions', k.groq, 'qwen/qwen3.8-27b'));
  if (k.gemini) list.push({ name: 'Gemini', model: 'gemini-3.8-flash', call: async (img, text) => {
    const j = await post('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent', { 'x-goog-api-key': k.gemini }, {
      contents: [{ parts: [{ text }, { inline_data: { mime_type: 'image/jpeg', data: img } }] }],
      generationConfig: { maxOutputTokens: 2000, thinkingConfig: { thinkingLevel: 'low' } }
    });
    return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
  } });
  return list;
}

async function runAll(P, img, promptFor) {
  return Promise.all(P.map(async (p, i) => {
    try { return { name: p.name, model: p.model, ok: true, text: await p.call(img, promptFor(i)) }; }
    catch (e) { return { name: p.name, model: p.model, ok: false, error: String(e.message || e).slice(0, 200) }; }
  }));
}

async function solve(img, mode, custom, keys) {
  const P = providers(keys);
  if (!P.length) throw new Error('Add an API key first (API keys, on the main page).');
  const base = mode === 'custom' ? (String(custom || '').slice(0, 1000) || 'Describe what is on screen.') : PROMPTS[mode];
  const r1 = await runAll(P, img, () => base);
  const out = { rounds: [r1] };
  const good = r1.filter(r => r.ok);
  if (mode !== 'abcd') { out.verdict = { status: good.length > 1 ? 'compare' : 'single' }; return out; }
  for (const r of good) { r.letter = letterOf(r.text); r.reason = reasonOf(r.text); }
  const letters = () => [...new Set(out.rounds.at(-1).filter(r => r.ok).map(r => r.letter))];
  if (good.length < 2) { out.verdict = { status: 'single', letter: good[0]?.letter }; return out; }
  if (letters().length === 1) { out.verdict = { status: 'agree', letter: letters()[0] }; return out; }

  // Round 2: each model sees the others' answers and reasoning, then gives a final answer.
  const r2 = await runAll(P, img, i => {
    const mine = r1[i];
    if (!mine.ok) return base;
    const others = r1.filter((r, j) => j !== i && r.ok).map(r => `- ${r.name}: ${r.letter}. ${r.reason}`).join('\n');
    return `${base}\n\nYour first answer was ${mine.letter}. Other models answered:\n${others}\n\nLook at the screenshot again carefully. Check each model's reasoning against what is actually on screen, then give your FINAL answer in the same format. Change your answer only if you now think it is wrong.`;
  });
  for (const r of r2.filter(r => r.ok)) { r.letter = letterOf(r.text); r.reason = reasonOf(r.text); }
  out.rounds.push(r2);
  if (letters().length === 1) { out.verdict = { status: 'resolved', letter: letters()[0] }; return out; }
  const counts = {};
  for (const r of r2.filter(r => r.ok)) counts[r.letter] = (counts[r.letter] || 0) + 1;
  const s = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  out.verdict = s[0][1] > (s[1]?.[1] || 0) ? { status: 'majority', letter: s[0][0] } : { status: 'split', letter: null };
  return out;
}
