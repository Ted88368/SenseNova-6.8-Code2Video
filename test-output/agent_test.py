"""Simple agent loop to test SenseNova 6.8 Code2Video via LM Studio's OpenAI API."""
import json, urllib.request, subprocess, os, time

API_URL = "http://localhost:1234/v1/chat/completions"
MODEL = "sensenova-6.8-code2video-mlx"
MAX_TURNS = 50
CWD = os.path.dirname(os.path.abspath(__file__))

# Read skill and prompt
with open(os.path.join(CWD, '.claude/skills/code-video/SKILL.md')) as f:
    skill = f.read()

with open(os.path.join(CWD, 'dense_prompt.md')) as f:
    prompt = f.read()

# Read capture script for reference
capture_path = os.path.join(CWD, '.claude/skills/code-video/scripts/capture.mjs')
with open(capture_path) as f:
    capture_script = f.read()

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "Bash",
            "description": "Run a shell command in the project directory. Returns stdout and stderr.",
            "parameters": {
                "type": "object",
                "properties": {
                    "command": {"type": "string", "description": "The shell command to run"},
                    "description": {"type": "string", "description": "Brief description of what the command does"}
                },
                "required": ["command"]
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "Write",
            "description": "Write content to a file. Creates parent directories as needed. Overwrites existing files.",
            "parameters": {
                "type": "object",
                "properties": {
                    "file_path": {"type": "string", "description": "Path to the file to write (relative to project root)"},
                    "content": {"type": "string", "description": "The content to write to the file"}
                },
                "required": ["file_path", "content"]
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "Read",
            "description": "Read the contents of a file.",
            "parameters": {
                "type": "object",
                "properties": {
                    "file_path": {"type": "string", "description": "Path to the file to read (relative to project root)"}
                },
                "required": ["file_path"]
            }
        }
    }
]

SYSTEM = """You are SenseNova 6.8 Code2Video, a video production agent. You make videos by writing code and rendering them frame by frame.

Your working directory is the project root. Use the tools (Bash, Write, Read) to create files and run commands.

Key rules:
- Every frame is a pure function of time t (seconds). Same t → same image.
- Use Canvas 2D in a browser page (index.html) with window.seek(t) and window.READY = true.
- The capture script is at .claude/skills/code-video/scripts/capture.mjs
- Capture command: node .claude/skills/code-video/scripts/capture.mjs . --page index.html --fps 30 --dur 10 --size 1920x1080 --out out/final.mp4
- Test with few frames first: --frames 3
- Encode settings: -c:v libx264 -pix_fmt yuv420p -crf 18 -preset medium -movflags +faststart -an
- Use seeded randomness (mulberry32), no Date.now() or unseeded Math.random()
- The project has playwright and ffmpeg installed.

Your workflow:
1. Write SPEC.md (your production spec)
2. Write index.html (the animation page with window.seek and window.READY)
3. mkdir -p out && test render a few frames
4. Full render
5. Review frames (extract stills, look at them)
6. Fix issues and re-render
7. Verify the final output

The capture.mjs script content is provided below for reference. It serves the project folder, opens the page in headless Chromium, calls seek(t) for each frame, and pipes screenshots to ffmpeg.

--- CAPTURE SCRIPT ---
```
{capture_script}
```

--- PRODUCTION SKILL (abbreviated) ---
{skill}

--- PRODUCTION BRIEF ---
{prompt}"""

def call_model(messages, max_tokens=16000):
    body = {
        "model": MODEL,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": 1.0,
        "tools": TOOLS,
        "tool_choice": "auto"
    }
    req = urllib.request.Request(
        API_URL,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=1800) as resp:
        return json.loads(resp.read())

def execute_tool(name, args):
    """Execute a tool call and return the result as a string."""
    try:
        if name == "Bash":
            cmd = args.get("command", "")
            print(f"  [Bash] {cmd[:120]}")
            result = subprocess.run(
                cmd, shell=True, capture_output=True, text=True,
                timeout=600, cwd=CWD
            )
            output = result.stdout
            if result.stderr:
                output += "\n[STDERR]\n" + result.stderr
            return output or "(no output)"
        
        elif name == "Write":
            path = args.get("file_path", "")
            content = args.get("content", "")
            full_path = os.path.join(CWD, path)
            os.makedirs(os.path.dirname(full_path), exist_ok=True)
            with open(full_path, "w") as f:
                f.write(content)
            print(f"  [Write] {path} ({len(content)} bytes)")
            return f"Successfully wrote {len(content)} bytes to {path}"
        
        elif name == "Read":
            path = args.get("file_path", "")
            full_path = os.path.join(CWD, path)
            with open(full_path) as f:
                return f.read()
        
        else:
            return f"Unknown tool: {name}"
    except subprocess.TimeoutExpired:
        return "ERROR: Command timed out"
    except Exception as e:
        return f"ERROR: {str(e)}"

# Main agent loop
messages = [{"role": "system", "content": SYSTEM}]
messages.append({"role": "user", "content": "Begin production. Start by writing SPEC.md, then index.html, then render the video to out/final.mp4. Use the capture script at .claude/skills/code-video/scripts/capture.mjs."})

print(f"Starting agent loop (max {MAX_TURNS} turns)...")
print(f"System prompt: {len(SYSTEM)} chars")
print()

for turn in range(MAX_TURNS):
    t0 = time.time()
    print(f"--- Turn {turn+1} ---")
    
    try:
        resp = call_model(messages)
    except Exception as e:
        print(f"  API error: {e}")
        messages.append({"role": "user", "content": f"API error occurred: {e}. Please continue with the next step."})
        continue
    
    elapsed = time.time() - t0
    usage = resp.get("usage", {})
    msg = resp["choices"][0]["message"]
    
    content = msg.get("content", "")
    tool_calls = msg.get("tool_calls", [])
    
    print(f"  {elapsed:.1f}s | tokens: in={usage.get('prompt_tokens',0)} out={usage.get('completion_tokens',0)}")
    if content:
        preview = content[:200].replace('\n', ' ')
        print(f"  Content: {preview}")
    if tool_calls:
        for tc in tool_calls:
            fn = tc["function"]["name"]
            try:
                args = json.loads(tc["function"]["arguments"])
            except:
                args = {}
            print(f"  Tool: {fn}({json.dumps(args)[:100]})")
    
    # Add assistant message
    assistant_msg = {"role": "assistant", "content": content}
    if tool_calls:
        assistant_msg["tool_calls"] = tool_calls
    messages.append(assistant_msg)
    
    # Execute tool calls
    if tool_calls:
        for tc in tool_calls:
            fn_name = tc["function"]["name"]
            try:
                fn_args = json.loads(tc["function"]["arguments"])
            except:
                fn_args = {}
            
            result = execute_tool(fn_name, fn_args)
            messages.append({
                "role": "tool",
                "tool_call_id": tc["id"],
                "content": result[:50000]  # Truncate very large results
            })
    else:
        # Model finished without tool calls
        break

print("\n=== Agent loop complete ===")
print(f"Total turns: {turn+1}")

# Check if video was produced
final_path = os.path.join(CWD, "out/final.mp4")
if os.path.exists(final_path):
    size = os.path.getsize(final_path)
    print(f"✓ out/final.mp4 exists ({size} bytes)")
else:
    print(f"✗ out/final.mp4 not found")