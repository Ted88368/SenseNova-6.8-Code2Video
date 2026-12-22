// Anthropic Messages API → OpenAI Chat Completions proxy
// Receives Anthropic format at POST /v1/messages, forwards to OpenAI-compatible backend
import { createServer } from 'http';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const config = JSON.parse(readFileSync(resolve(process.cwd(), 'proxy-config.json'), 'utf8'));
const UPSTREAM = config.upstream_url || 'http://localhost:1234/v1';
const UPSTREAM_MODEL = config.model || 'sensenova-6.8-code2video-mlx';
const PORT = parseInt(config.port || '3456');

function anthropicToOpenAI(body) {
  const messages = [];
  // System message
  if (body.system) {
    const sysContent = typeof body.system === 'string'
      ? body.system
      : body.system.map(b => b.text || '').join('\n');
    messages.push({ role: 'system', content: sysContent });
  }
  // Messages
  for (const msg of body.messages || []) {
    if (msg.role === 'user' || msg.role === 'assistant') {
      let content;
      if (typeof msg.content === 'string') {
        content = msg.content;
      } else if (Array.isArray(msg.content)) {
        // Anthropic content blocks
        const parts = [];
        for (const block of msg.content) {
          if (block.type === 'text') {
            parts.push(block.text);
          } else if (block.type === 'tool_use') {
            // Will handle separately
          } else if (block.type === 'tool_result') {
            // Will handle separately
          } else if (block.type === 'image') {
            parts.push(`[Image: ${block.source?.type || 'unknown'}]`);
          }
        }
        content = parts.length > 0 ? parts.join('\n') : '';
        // Handle tool_use blocks
        if (msg.role === 'assistant' && msg.content.some(b => b.type === 'tool_use')) {
          const toolCalls = msg.content.filter(b => b.type === 'tool_use').map(b => ({
            id: b.id,
            type: 'function',
            function: {
              name: b.name,
              arguments: JSON.stringify(b.input || {})
            }
          }));
          messages.push({
            role: 'assistant',
            content: content || null,
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {})
          });
          continue;
        }
        // Handle tool_result blocks
        if (msg.role === 'user' && msg.content.some(b => b.type === 'tool_result')) {
          for (const block of msg.content) {
            if (block.type === 'tool_result') {
              const resultContent = typeof block.content === 'string'
                ? block.content
                : Array.isArray(block.content)
                  ? block.content.map(b => b.text || '').join('\n')
                  : JSON.stringify(block.content || '');
              messages.push({ role: 'tool', tool_call_id: block.tool_use_id, content: resultContent });
            }
          }
          if (content) {
            messages.push({ role: 'user', content });
          }
          continue;
        }
      }
      if (content || msg.role === 'assistant') {
        messages.push({ role: msg.role, content: content || null });
      }
    }
  }

  const result = {
    model: UPSTREAM_MODEL,
    messages,
    max_tokens: body.max_tokens || 65536,
    temperature: body.temperature ?? 1.0,
    stream: body.stream ?? true,
    top_p: body.top_p ?? 0.95
  };
  // Stop sequences
  if (body.stop_sequences) {
    result.stop = body.stop_sequences;
  }
  // Tools
  if (body.tools && body.tools.length > 0) {
    result.tools = body.tools.map(t => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: t.input_schema || { type: 'object', properties: {} }
      }
    }));
    if (body.tool_choice) {
      if (body.tool_choice.type === 'auto') {
        result.tool_choice = 'auto';
      } else if (body.tool_choice.type === 'any') {
        result.tool_choice = 'required';
      } else if (body.tool_choice.type === 'tool') {
        result.tool_choice = { type: 'function', function: { name: body.tool_choice.name } };
      }
    }
  }
  return result;
}

function openAIResponseToAnthropic(data) {
  const choice = data.choices?.[0];
  const content = [];

  if (choice?.message?.tool_calls && choice.message.tool_calls.length > 0) {
    for (const tc of choice.message.tool_calls) {
      let input = {};
      try { input = JSON.parse(tc.function?.arguments || '{}'); } catch {}
      content.push({
        type: 'tool_use',
        id: tc.id,
        name: tc.function?.name || '',
        input
      });
    }
  }
  if (choice?.message?.content) {
    content.push({ type: 'text', text: choice.message.content });
  }
  if (choice?.message?.reasoning_content) {
    // Some providers include reasoning in the message
  }

  return {
    id: `msg_${data.id || 'unknown'}`,
    type: 'message',
    role: 'assistant',
    content: content.length > 0 ? content : [{ type: 'text', text: '' }],
    model: UPSTREAM_MODEL,
    stop_reason: choice?.finish_reason === 'tool_calls' ? 'tool_use'
      : choice?.finish_reason === 'length' ? 'max_tokens'
      : 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: data.usage?.prompt_tokens || 0,
      output_tokens: data.usage?.completion_tokens || 0
    }
  };
}

// Stream translation: OpenAI SSE → Anthropic SSE
function streamOpenAItoAnthropic(upstream, model, req, res) {
  const response = openAIResponseToAnthropic(upstream);
  // Send message_start
  res.write(`event: message_start\n`);
  res.write(`data: ${JSON.stringify({
    type: 'message_start',
    message: { ...response, content: [], usage: { input_tokens: response.usage.input_tokens, output_tokens: 0 } }
  })}\n\n`);

  // Send content blocks
  for (const block of response.content) {
    if (block.type === 'text') {
      res.write(`event: content_block_start\n`);
      res.write(`data: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })}\n\n`);
      res.write(`event: content_block_delta\n`);
      res.write(`data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: block.text } })}\n\n`);
      res.write(`event: content_block_stop\n`);
      res.write(`data: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}\n\n`);
    } else if (block.type === 'tool_use') {
      res.write(`event: content_block_start\n`);
      res.write(`data: ${JSON.stringify({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } })}\n\n`);
      res.write(`event: content_block_delta\n`);
      res.write(`data: ${JSON.stringify({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } })}\n\n`);
      res.write(`event: content_block_stop\n`);
      res.write(`data: ${JSON.stringify({ type: 'content_block_stop', index: 1 })}\n\n`);
    }
  }

  res.write(`event: message_delta\n`);
  res.write(`data: ${JSON.stringify({
    type: 'message_delta',
    delta: { stop_reason: response.stop_reason, stop_sequence: null },
    usage: { output_tokens: response.usage.output_tokens }
  })}\n\n`);

  res.write(`event: message_stop\n`);
  res.write(`data: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
}

// Handle streaming from upstream
async function handleStream(body, res) {
  const openAIbody = anthropicToOpenAI(body);
  openAIbody.stream = true;

  const upstreamReq = await fetch(`${UPSTREAM}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${config.api_key || 'lm-studio'}` },
    body: JSON.stringify(openAIbody)
  });

  if (!upstreamReq.ok) {
    const errText = await upstreamReq.text();
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
    }
    if (!res.writableEnded) {
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `Upstream error: ${errText}` } }));
    }
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });


  // Send message_start
  res.write(`event: message_start\n`);
  res.write(`data: ${JSON.stringify({
    type: 'message_start',
    message: { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', content: [], model: UPSTREAM_MODEL, usage: { input_tokens: 0, output_tokens: 0 } }
  })}\n\n`);

  const reader = upstreamReq.body;
  const decoder = new TextDecoder();
  let buffer = '';
  let textIndex = 0;
  let toolIndex = 1;
  let textBlockStarted = false;
  let toolBlockStarted = false;
  let fullText = '';
  let toolCalls = [];
  let outputTokens = 0;
  let inputTokens = 0;

  for await (const chunk of reader) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(':')) continue;
      if (!trimmed.startsWith('data:')) continue;

      const dataStr = trimmed.slice(5).trim();
      if (dataStr === '[DONE]') continue;

      try {
        const data = JSON.parse(dataStr);
        const choice = data.choices?.[0];
        if (!choice) {
          // Might be usage-only chunk
          if (data.usage) {
            inputTokens = data.usage.prompt_tokens || 0;
            outputTokens = data.usage.completion_tokens || 0;
          }
          continue;
        }

        const delta = choice.delta || {};

        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index || 0;
            if (!toolCalls[idx]) toolCalls[idx] = { id: '', name: '', arguments: '' };
            if (tc.id) toolCalls[idx].id = tc.id;
            if (tc.function?.name) toolCalls[idx].name = tc.function.name;
            if (tc.function?.arguments) toolCalls[idx].arguments += tc.function.arguments;

            if (!toolBlockStarted && toolCalls[idx].name) {
              toolBlockStarted = true;
              res.write(`event: content_block_start\n`);
              res.write(`data: ${JSON.stringify({ type: 'content_block_start', index: toolIndex, content_block: { type: 'tool_use', id: toolCalls[idx].id || `toolu_${Date.now()}_${idx}`, name: toolCalls[idx].name, input: {} } })}\n\n`);
            }
            if (tc.function?.arguments) {
              res.write(`event: content_block_delta\n`);
              res.write(`data: ${JSON.stringify({ type: 'content_block_delta', index: toolIndex, delta: { type: 'input_json_delta', partial_json: tc.function.arguments } })}\n\n`);
            }
          }
          // Close tool block if done
          if (choice.finish_reason === 'tool_calls') {
            res.write(`event: content_block_stop\n`);
            res.write(`data: ${JSON.stringify({ type: 'content_block_stop', index: toolIndex })}\n\n`);
            toolBlockStarted = false;
            toolIndex++;
          }
        }

        if (delta.content) {
          if (!textBlockStarted) {
            textBlockStarted = true;
            res.write(`event: content_block_start\n`);
            res.write(`data: ${JSON.stringify({ type: 'content_block_start', index: textIndex, content_block: { type: 'text', text: '' } })}\n\n`);
          }
          fullText += delta.content;
          res.write(`event: content_block_delta\n`);
          res.write(`data: ${JSON.stringify({ type: 'content_block_delta', index: textIndex, delta: { type: 'text_delta', text: delta.content } })}\n\n`);
        }

        if (choice.finish_reason) {
          if (textBlockStarted) {
            res.write(`event: content_block_stop\n`);
            res.write(`data: ${JSON.stringify({ type: 'content_block_stop', index: textIndex })}\n\n`);
            textBlockStarted = false;
          }
          const stopReason = choice.finish_reason === 'tool_calls' ? 'tool_use'
            : choice.finish_reason === 'length' ? 'max_tokens' : 'end_turn';
          res.write(`event: message_delta\n`);
          res.write(`data: ${JSON.stringify({
            type: 'message_delta',
            delta: { stop_reason: stopReason, stop_sequence: null },
            usage: { output_tokens: outputTokens }
          })}\n\n`);
          res.write(`event: message_stop\n`);
          res.write(`data: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
        }
      } catch (e) {
        // Ignore parse errors
      }
    }
  }

  // If stream ended without finish_reason, still send stops
  if (textBlockStarted) {
    res.write(`event: content_block_stop\n`);
    res.write(`data: ${JSON.stringify({ type: 'content_block_stop', index: textIndex })}\n\n`);
  }
  if (toolBlockStarted) {
    res.write(`event: content_block_stop\n`);
    res.write(`data: ${JSON.stringify({ type: 'content_block_stop', index: toolIndex })}\n\n`);
  }
  res.write(`event: message_delta\n`);
  res.write(`data: ${JSON.stringify({
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: outputTokens || (fullText ? fullText.length : 0) }
  })}\n\n`);
  res.write(`event: message_stop\n`);
  res.write(`data: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
}

// Handle non-streaming
async function handleNonStream(body, res) {
  const openAIbody = anthropicToOpenAI(body);
  openAIbody.stream = false;

  const upstreamReq = await fetch(`${UPSTREAM}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${config.api_key || 'lm-studio'}` },
    body: JSON.stringify(openAIbody)
  });

  if (!upstreamReq.ok) {
    const errText = await upstreamReq.text();
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
    }
    if (!res.writableEnded) {
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `Upstream error: ${errText}` } }));
    }
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });

  const data = await upstreamReq.json();
  const response = openAIResponseToAnthropic(data);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(response));
}

const server = createServer(async (req, res) => {
  // CORS
  if (req.method === 'HEAD') {
    res.writeHead(200);
    res.end();
    return;
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', upstream: UPSTREAM, model: UPSTREAM_MODEL }));
    return;
  }

  console.log('[REQ]', req.method, req.url);
  const pathname = req.url?.split('?')[0];
  if (req.method === 'POST' && (pathname === '/v1/messages' || pathname === '/messages')) {
    let body = '';
    req.on('data', chunk => { body += chunk; });

    req.on('end', async () => {
      console.log('[BODY SIZE]', body.length, 'bytes');
      try {
        const parsed = JSON.parse(body);
        const wantStream = parsed.stream ?? false;
        if (wantStream) {
          await handleStream(parsed, res);
        } else {
          await handleNonStream(parsed, res);
        }
      } catch (e) {
        console.error('Proxy error:', e.message);
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
        }
        if (!res.writableEnded) {
          res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: e.message } }));
        }
      }
    });
    return;
  }

  // Model listing (Claude Code validates models via this)
  if (req.method === 'GET' && (pathname === '/v1/models' || pathname === '/models')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      data: [
        { id: 'claude-opus-5-5', type: 'model', display_name: 'Opus 5.5' },
        { id: 'claude-sonnet-4-5-20250929', type: 'model', display_name: 'Sonnet 4.5' }
      ],
      has_more: false
    }));
    return;
  }

  // Health check
  if (req.method === 'GET' && (pathname === '/health' || pathname === '/api/health')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'healthy' }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Anthropic→OpenAI proxy running on http://127.0.0.1:${PORT}`);
  console.log(`Upstream: ${UPSTREAM}`);
  console.log(`Model: ${UPSTREAM_MODEL}`);
});