#!/usr/bin/env python3
"""Provider-neutral lane helper for /orchestrate. Stdlib only.

  lane.py host
  lane.py available
  lane.py probe <claude|codex>
  lane.py model <claude|codex> <light|standard|deep> [--visual]
  lane.py budget [--only claude|codex]
  lane.py spawn <dir> <name> <shell-command>
  lane.py wait <dir> [seconds]
  lane.py status <dir>
  lane.py own snapshot <repo> <file>
  lane.py own check <repo> <file> <own>...
  lane.py cost <artifact-dir> <runId>...
  lane.py --self-test
"""
import hashlib, json, os, re, shutil, stat, subprocess, sys, tempfile, time
from decimal import Decimal
from pathlib import Path

HOME = Path.home()
CLAUDE_USAGE = HOME / ".claude" / "usage.json"
CODEX_SESSIONS = HOME / ".codex" / "sessions"
CODEX_MODELS = HOME / ".codex" / "models_cache.json"

FIVE_H_MAX = 80     # tight when 5h window used% >= this
WEEK_SLACK = 10     # tight when weekly used% > elapsed-week% + this
TIERS = {
    "light": ("haiku", "luna", "low"),
    "standard": ("sonnet", "sol", "medium"),
    "deep": ("opus", "astra", "high"),
}
CODEX_VISUAL_FAMILIES = {"light": "terra"}
PROVIDERS = ("claude", "codex")


def host(env):
    if "CODEX_THREAD_ID" in env:
        return "codex"
    if "CLAUDE_CODE_ENTRYPOINT" in env or "CLAUDECODE" in env:
        return "claude"
    return "other"


def available(which=shutil.which, run=subprocess.run):
    claude = bool(which("claude"))
    codex = which("codex")
    if not codex:
        return claude, False
    try:
        help_text = run([codex, "exec", "--help"], capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return claude, False
    flags = set(re.findall(r"(?<![\w-])--[\w-]+", help_text))
    return claude, {"--json", "--output-last-message", "--sandbox"} <= flags


def probe(provider, run=subprocess.run):
    url = {"claude": "https://api.anthropic.com", "codex": "https://api.openai.com"}[provider]
    try:
        result = run(["curl", "-sS", "-m", "5", "-o", "/dev/null", url], capture_output=True)
        net = "ok" if result.returncode == 0 else "fail"
    except OSError:
        net = "unknown"

    try:
        with tempfile.NamedTemporaryFile(dir=tempfile.gettempdir()):
            pass
        write = "ok"
    except OSError:
        write = "fail"

    mcp = "unknown"
    if provider == "codex":
        try:
            result = run(["codex", "mcp", "list"], capture_output=True, text=True)
            if result.returncode == 0 and re.search(r"^Name[ \t]+(?:Command|Url)\b[^\n]*\n\S", result.stdout, re.M):
                mcp = "ok"
        except OSError:
            pass

    lines = [f"net: {net}", f"write: {write}", "skills: unknown", f"mcp: {mcp}"]
    if provider == "claude" and net == "fail":
        lines.append("hint: enable sandbox_workspace_write.network_access "
                     "(claude -p reports 'Not logged in' when the real cause is no network)")
    return lines


def window(used, resets_at, minutes, now):
    """-> (used%, elapsed%) ; a window past its reset counts as fresh."""
    if resets_at and resets_at <= now:
        return 0.0, 0.0
    left = max(0.0, (resets_at - now) / 60) if resets_at else 0.0
    return float(used), max(0.0, min(100.0, 100 * (minutes - left) / minutes))


def side(five, week, now):
    """five/week: (used%, resets_at) or None -> dict, or None when unknown."""
    if not five or not week:
        return None
    u5, _ = window(five[0], five[1], 300, now)
    uw, ew = window(week[0], week[1], 10080, now)
    return {"5h": u5, "wk": uw, "wk_elapsed": ew, "resets_5h": five[1], "resets_wk": week[1],
            "tight": u5 >= FIVE_H_MAX or uw > ew + WEEK_SLACK}


def read_claude(path=CLAUDE_USAGE):
    try:
        d = json.loads(path.read_text())
        f, w = d["five_hour"], d["seven_day"]
        return (f["used_percentage"], f["resets_at"]), (w["used_percentage"], w["resets_at"])
    except Exception:
        return None, None


def read_codex(root=CODEX_SESSIONS):
    try:
        files = sorted(root.rglob("*.jsonl"), key=lambda p: p.stat().st_mtime, reverse=True)
    except Exception:
        return None, None
    for f in files[:5]:
        try:
            lines = f.read_text().splitlines()
        except Exception:
            continue
        for line in reversed(lines):
            if '"rate_limits"' not in line:
                continue
            try:
                rl = json.loads(line)["payload"]["rate_limits"]
                p, s = rl["primary"], rl["secondary"]
                return (p["used_percent"], p["resets_at"]), (s["used_percent"], s["resets_at"])
            except Exception:
                continue
    return None, None


def route(claude, codex, only=None):
    if only:
        selected = claude if only == "claude" else codex
        return "pause" if selected and selected["tight"] else "default"
    known = [s for s in (claude, codex) if s]
    if not known or not any(s["tight"] for s in known):
        return "default"
    if claude and codex and claude["tight"] and codex["tight"]:
        return "pause"
    if codex and codex["tight"]:
        return "claude"
    return "codex"


def fmt(name, s):
    if not s:
        return f"{name}: unknown"
    t = lambda e: f"resets {time.strftime('%a %H:%M', time.localtime(e))}" if e and e > time.time() else "window reset"
    return (f"{name}: 5h {s['5h']:.0f}% ({t(s['resets_5h'])}) · week {s['wk']:.0f}% "
            f"vs {s['wk_elapsed']:.0f}% elapsed ({t(s['resets_wk'])}) · {'TIGHT' if s['tight'] else 'ok'}")


def budget(now=None, only=None):
    now = now or time.time()
    readers = {"claude": read_claude, "codex": read_codex}
    sides = {p: side(*readers[p](), now) for p in ((only,) if only else PROVIDERS)}
    return [*(fmt(p, s) for p, s in sides.items()),
            f"route: {route(sides.get('claude'), sides.get('codex'), only)}"]


def model(provider, tier, *, visual=False, path=CODEX_MODELS):
    claude_model, family, effort = TIERS[tier]
    if provider == "claude":
        return f"--model {claude_model}"
    if visual:
        family = CODEX_VISUAL_FAMILIES.get(tier, family)
    flags = f"-c model_reasoning_effort={effort}"
    try:
        models = json.loads(path.read_text())
        models = models.get("models", models) if isinstance(models, dict) else models
        hits = [m for m in models if m.get("visibility") == "list" and family in m.get("slug", "").split("-")]

        def newest(m):
            # shortcut: infer release order from GPT slug versions, use release metadata if the cache adds it
            version = re.match(r"gpt-(\d+(?:\.\d+)*)-", m["slug"])
            numbers = tuple(map(int, version[1].split("."))) if version else ()
            return numbers, -m.get("priority", 999)

        best = max(hits, key=newest)
        return f"-m {best['slug']} {flags}"
    except Exception:
        return flags  # family not found: user's default model


def spawn(directory, name, command):
    """Run `command` (a shell string) detached. Writes <name>.pid at launch and <name>.done (exit code) at exit."""
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", name):
        raise SystemExit("name must match [A-Za-z0-9_.-]+")
    d = Path(directory)
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{name}.done").unlink(missing_ok=True)
    wrapper = '( eval "$1" ); rc=$?; echo "$rc" > "$2.tmp" && mv "$2.tmp" "$2"'
    proc = subprocess.Popen(
        ["sh", "-c", wrapper, "sh", command, str(d / f"{name}.done")],
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    (d / f"{name}.pid").write_text(str(proc.pid))
    return proc.pid


def worker_states(directory):
    """name -> 'done rc=<n>' | 'live' | 'lost' (no .done and the process is gone)."""
    states = {}
    for pidfile in sorted(Path(directory).glob("*.pid")):
        name = pidfile.stem
        done = pidfile.with_name(f"{name}.done")
        if done.exists():
            states[name] = f"done rc={done.read_text().strip()}"
            continue
        try:
            os.kill(int(pidfile.read_text()), 0)
            states[name] = "live"
        except (OSError, ValueError):
            states[name] = "lost"
    return states


def wait(directory, seconds, sleep=time.sleep, now=time.monotonic):
    """Poll until no worker is live or `seconds` pass. Returns (states, all_finished)."""
    end = now() + seconds
    while True:
        states = worker_states(directory)
        if "live" not in states.values():
            return states, True
        if now() >= end:
            return states, False
        sleep(min(2, max(0.0, end - now())))


def print_states(states):
    for name, state in states.items():
        print(f"{name}: {state}")


def git_records(repo, *args):
    result = subprocess.run(["git", "--no-optional-locks", *args], cwd=repo,
                            capture_output=True, check=True)
    return iter(os.fsdecode(result.stdout).split("\0"))


def worktree_hash(path, snapshot):
    try:
        if path.parent.resolve() != path.parent:
            return None
        mode = path.lstat().st_mode
        if stat.S_ISLNK(mode):
            return "link:" + hashlib.sha256(os.fsencode(os.readlink(path))).hexdigest()
        if stat.S_ISREG(mode):
            digest = hashlib.sha256()
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
            return f"{mode & stat.S_IXUSR}:{digest.hexdigest()}"
        if stat.S_ISDIR(mode) and (path / ".git").exists():
            nested = json.dumps(own_state(path, snapshot), sort_keys=True).encode()
            return "git:" + hashlib.sha256(nested).hexdigest()
        return str(stat.S_IFMT(mode))
    except (FileNotFoundError, NotADirectoryError):
        return None


def own_state(repo, snapshot):
    records = git_records(repo, "status", "--porcelain=v2", "--branch", "-z",
                          "--untracked-files=all", "--ignore-submodules=none", "--renames")
    head = None
    paths = {}
    for record in records:
        if record.startswith("# branch.oid "):
            head = record.split()[-1]
        elif record[:2] in ("1 ", "2 ", "u "):
            *index, path = record.split(" ", {"1": 8, "2": 9, "u": 10}[record[0]])
            paths[path] = index
            if record.startswith("2 "):
                source = next(records)
                if index[-1].startswith("R"):
                    paths.setdefault(source, [])
        elif record.startswith("? "):
            paths.setdefault(record[2:].rstrip("/"), [])
    if head is None:
        raise ValueError("Git status did not report HEAD")
    return {"head": head, "paths": {
        path: [index, worktree_hash(repo / path, snapshot)]
        for path, index in paths.items() if repo / path != snapshot
    }}


def own(action, repo, file, entries):
    try:
        repo = Path(repo).resolve()
        if not (repo / ".git").exists():  # porcelain paths are root-relative
            raise ValueError("<repo> must be the repository root")
        file = Path(file)
        snapshot = file.parent.resolve() / file.name
        after = own_state(repo, snapshot)
        if action == "snapshot":
            snapshot.write_text(json.dumps(after))
            return 0
        before = json.loads(snapshot.read_text())
        old, new = before["paths"], after["paths"]
        changed = {path for path in old.keys() | new.keys() if old.get(path) != new.get(path)}
        previous, current = before["head"], after["head"]
        if previous != current:
            heads = [head for head in (previous, current) if head != "(initial)"]
            if any(not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", head) for head in heads):
                raise ValueError("invalid snapshot HEAD")
            # Include paths from intermediate commits even if the final tree restored them.
            changed.update(git_records(repo, "log", "--format=", "--name-only", "--no-renames",
                                       "--diff-merges=first-parent", "-z", "...".join(heads), "--"))
        entries = [entry.rstrip("/") for entry in entries if entry.rstrip("/")]
        outside = [path for path in sorted(changed) if path and repo / path != snapshot
                   and not any(path == entry or path.startswith(entry + "/") for entry in entries)]
    except (OSError, subprocess.CalledProcessError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f"own: {error}", file=sys.stderr)
        return 2
    for path in outside:
        print(f"OUTSIDE-OWN: {path}")
    return int(bool(outside))


def artifact_usage(path, run_id):
    try:
        metadata = json.loads(path.read_text(), parse_float=Decimal)
        if not isinstance(metadata, dict):
            return None, None
        if "runId" in metadata and metadata["runId"] != run_id:
            return None
        usage = metadata.get("usage")
        if isinstance(usage, dict):
            tokens = [usage.get(key) for key in ("input", "output", "cacheRead", "cacheWrite")]
            cost = usage.get("cost")
            return (
                sum(tokens) if all(type(n) is int and n >= 0 for n in tokens) else None,
                cost if ((type(cost) is int and cost >= 0)
                         or (isinstance(cost, Decimal) and cost.is_finite() and cost >= 0)) else None,
            )
    except (OSError, ValueError):
        pass
    return None, None


def cost(directory, run_ids):
    files = sorted(Path(directory).glob("*_meta.json"))
    total_tokens = total_usd = 0
    incomplete = False
    for run_id in dict.fromkeys(run_ids):
        usage = [artifact_usage(path, run_id) for path in files if path.name.startswith(run_id + "_")]
        rows = [row for row in usage if row is not None] or [(None, None)]
        tokens, usd = zip(*rows)
        known_tokens = sum(n for n in tokens if n is not None)
        known_usd = sum(n for n in usd if n is not None)
        total_tokens += known_tokens
        total_usd += known_usd
        incomplete |= None in tokens or None in usd
        print(f"{run_id}: tokens: {'unknown' if None in tokens else known_tokens}, "
              f"USD: {'unknown' if None in usd else known_usd}")
    label = "total (lower bound)" if incomplete else "total"
    print(f"{label}: tokens: {total_tokens}, USD: {total_usd}")


def self_test():
    from unittest.mock import patch

    assert host({"CODEX_THREAD_ID": "1"}) == "codex"
    assert host({"CLAUDE_CODE_ENTRYPOINT": "cli"}) == "claude"
    assert host({"CODEX_THREAD_ID": "1", "CLAUDE_CODE_ENTRYPOINT": "cli"}) == "codex"
    assert host({"CLAUDECODE": "1"}) == "claude"
    assert host({}) == "other"

    def help_output(command, **kwargs):
        assert command == ["/bin/codex", "exec", "--help"]
        return subprocess.CompletedProcess(command, 0, stdout="--json --output-last-message --sandbox")

    def incomplete_help(command, **kwargs):
        return subprocess.CompletedProcess(command, 0, stdout="--json --output-last-message --sandbox-mode")

    assert available(lambda name: f"/bin/{name}", help_output) == (True, True)
    assert available(lambda name: None, help_output) == (False, False)
    assert available(lambda name: f"/bin/{name}", incomplete_help) == (True, False)

    def codex_probe(command, **kwargs):
        if command == ["codex", "mcp", "list"]:
            return subprocess.CompletedProcess(command, 0, stdout="Name  Command  Status\nfiles  server  enabled\n")
        assert command == ["curl", "-sS", "-m", "5", "-o", "/dev/null", "https://api.openai.com"]
        return subprocess.CompletedProcess(command, 0)

    def claude_offline(command, **kwargs):
        assert command == ["curl", "-sS", "-m", "5", "-o", "/dev/null", "https://api.anthropic.com"]
        return subprocess.CompletedProcess(command, 6)

    assert probe("codex", codex_probe) == ["net: ok", "write: ok", "skills: unknown", "mcp: ok"]
    assert probe("claude", claude_offline) == [
        "net: fail", "write: ok", "skills: unknown", "mcp: unknown",
        "hint: enable sandbox_workspace_write.network_access "
        "(claude -p reports 'Not logged in' when the real cause is no network)",
    ]
    with patch.object(tempfile, "NamedTemporaryFile", side_effect=PermissionError):
        assert probe("codex", codex_probe)[1] == "write: fail"

    def empty_mcp(command, **kwargs):
        if command == ["codex", "mcp", "list"]:
            return subprocess.CompletedProcess(command, 0, stdout="No MCP servers configured yet.\n")
        return codex_probe(command, **kwargs)

    assert probe("codex", empty_mcp)[3] == "mcp: unknown"
    try:
        main(["probe", "unknown"])
    except SystemExit as error:
        assert error.code == __doc__ and "lane.py probe <claude|codex>" in error.code
    else:
        raise AssertionError("probe accepted an unknown provider")

    now = 1_000_000_000
    # side/route
    ok = side((10, now + 3600), (20, now + 3 * 86400), now)
    assert not ok["tight"], ok
    assert side((85, now + 60), (0, now + 86400), now)["tight"]
    # week: 4 days elapsed of 7 (~57%), used 70% -> tight
    assert side((0, now + 60), (70, now + 3 * 86400), now)["tight"]
    assert side((95, now - 1), (0, now + 86400), now)["5h"] == 0  # past reset = fresh
    assert route(None, None) == "default"
    assert route(ok, ok) == "default"
    tight = side((90, now + 60), (0, now + 86400), now)
    assert route(ok, tight) == "claude" and route(tight, ok) == "codex"
    assert route(tight, tight) == "pause" and route(None, tight) == "claude"
    with patch(f"{__name__}.read_claude", return_value=((10, now + 60), (0, now + 86400))) as claude:
        with patch(f"{__name__}.read_codex", return_value=((90, now + 60), (0, now + 86400))) as codex:
            claude_budget = budget(now, only="claude")
            codex.assert_not_called()
            assert len(claude_budget) == 2 and claude_budget[0].startswith("claude: 5h ")
            assert claude_budget[0].endswith(" · ok") and claude_budget[1] == "route: default"
            claude.reset_mock()
            codex_budget = budget(now, only="codex")
            claude.assert_not_called()
            assert len(codex_budget) == 2 and codex_budget[0].startswith("codex: 5h ")
            assert codex_budget[0].endswith(" · TIGHT") and codex_budget[1] == "route: pause"
    assert route(None, None, "codex") == "default"
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        # codex session parsing
        (d / "s" / "2026").mkdir(parents=True)
        ev = {"type": "event_msg", "payload": {"type": "token_count", "rate_limits": {
            "primary": {"used_percent": 42.0, "window_minutes": 300, "resets_at": now + 600},
            "secondary": {"used_percent": 7.5, "window_minutes": 10080, "resets_at": now + 86400}}}}
        (d / "s" / "2026" / "r.jsonl").write_text('{"type":"other"}\n' + json.dumps(ev) + "\n")
        assert read_codex(d / "s") == ((42.0, now + 600), (7.5, now + 86400))
        assert read_codex(d / "missing") == (None, None)
        # claude usage.json
        (d / "u.json").write_text(json.dumps({"five_hour": {"used_percentage": 5, "resets_at": 1},
                                              "seven_day": {"used_percentage": 6, "resets_at": 2}}))
        assert read_claude(d / "u.json") == ((5, 1), (6, 2))
        assert read_claude(d / "nope.json") == (None, None)
        # Pick the newest visible model even when an older model has higher priority.
        (d / "m.json").write_text(json.dumps({"models": [
            {"slug": "gpt-6.1-sol", "visibility": "list", "priority": 1},
            {"slug": "gpt-6.2-sol", "visibility": "list", "priority": 5},
            {"slug": "gpt-9-sol", "visibility": "hide", "priority": 0},
            {"slug": "gpt-6-luna", "visibility": "list", "priority": 8},
            {"slug": "gpt-6.1-terra", "visibility": "list", "priority": 8},
            {"slug": "gpt-6.2-astra", "visibility": "list", "priority": 8}]}))
        cache = d / "m.json"
        assert {tier: model("claude", tier) for tier in TIERS} == {
            "light": "--model haiku", "standard": "--model sonnet", "deep": "--model opus",
        }
        assert model("codex", "light", path=cache) == "-m gpt-6-luna -c model_reasoning_effort=low"
        assert model("codex", "standard", path=cache) == "-m gpt-6.2-sol -c model_reasoning_effort=medium"
        assert model("codex", "deep", path=cache) == "-m gpt-6.2-astra -c model_reasoning_effort=high"
        assert model("codex", "light", visual=True, path=cache) == "-m gpt-6.1-terra -c model_reasoning_effort=low"
        cache.write_text('{"models": []}')
        assert model("codex", "deep", path=cache) == "-c model_reasoning_effort=high"
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp).resolve()
        snapshot = d / "snapshot.json"
        (d / ".git").mkdir()
        head = "a" * 40
        branch = f"# branch.oid {head}\0"
        dirty = f"1 .M N... 100644 100644 100644 {head} {head} dirty\0"
        renamed = f"2 R. N... 100644 100644 100644 {head} {head} R100 new name\0old name\0"
        (d / "dirty").write_text("before")
        with patch.object(subprocess, "run") as git, patch("builtins.print") as output:
            def check_own(action, records, rc, *paths):
                git.return_value = subprocess.CompletedProcess([], 0, stdout=os.fsencode(records))
                output.reset_mock()
                args = ["own", action, str(d), str(snapshot)]
                if action == "check":
                    args.append("allowed/")
                try:
                    main(args)
                except SystemExit as error:
                    assert error.code == rc, error.code
                else:
                    raise AssertionError("own did not return an exit code")
                assert [call.args[0] for call in output.call_args_list] == [
                    f"OUTSIDE-OWN: {path}" for path in paths
                ]

            check_own("snapshot", branch + dirty, 0)
            saved = branch + dirty + "? snapshot.json\0"
            check_own("check", saved, 0)
            (d / "stray").write_text("new")
            check_own("check", saved + "? stray\0", 1, "stray")
            (d / "dirty").write_text("after")
            check_own("check", saved, 1, "dirty")
            (d / "dirty").unlink()
            deleted = f"1 .D N... 100644 100644 000000 {head} {head} dirty\0"
            check_own("check", branch + deleted, 1, "dirty")
            check_own("check", branch, 1, "dirty")
            (d / "dirty").write_text("before")
            (d / "new name").write_text("renamed")
            check_own("check", saved + renamed, 1, "new name", "old name")
            check_own("check", saved + "? allowed/file\0", 0)
            next_head = "b" * 40
            git.side_effect = [
                subprocess.CompletedProcess([], 0, stdout=os.fsencode(saved.replace(branch, f"# branch.oid {next_head}\0"))),
                subprocess.CompletedProcess([], 0, stdout=b"committed\0snapshot.json\0"),
            ]
            output.reset_mock()
            assert own("check", d, snapshot, ["allowed"]) == 1
            output.assert_called_once_with("OUTSIDE-OWN: committed")
            assert git.call_args.args[0][-2:] == [f"{head}...{next_head}", "--"]
            git.side_effect = subprocess.CalledProcessError(128, "git")
            assert own("check", d, snapshot, ["allowed"]) == 2
        usage = {"input": 3, "output": 2, "cacheRead": 4, "cacheWrite": 1, "cost": 0.01}
        for index in range(2):
            (d / f"run_worker_{index}_meta.json").write_text(json.dumps({"runId": "run", "usage": usage}))
        (d / "partial_worker_meta.json").write_text(json.dumps(
            {"runId": "partial", "usage": {key: value for key, value in usage.items() if key != "cost"}}
        ))
        with patch("builtins.print") as output:
            main(["cost", str(d), "run", "missing", "partial"])
            assert [call.args[0] for call in output.call_args_list] == [
                "run: tokens: 20, USD: 0.02",
                "missing: tokens: unknown, USD: unknown",
                "partial: tokens: 10, USD: unknown",
                "total (lower bound): tokens: 30, USD: 0.02",
            ]
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp) / "run"
        spawn(d, "ok", "exit 0")
        spawn(d, "bad", "exit 3")
        states, finished = wait(d, 10)
        assert finished and states == {"bad": "done rc=3", "ok": "done rc=0"}, states
        spawn(d, "slow", "sleep 5")
        states, finished = wait(d, 0)
        assert not finished and states["slow"] == "live", states
        (d / "ghost.pid").write_text("999999999")
        assert worker_states(d)["ghost"] == "lost"
        os.kill(int((d / "slow.pid").read_text()), 15)
        spawn(d, "redirect", f"echo hi > {d}/redirect.out")
        assert wait(d, 10, sleep=lambda s: None)[0]["redirect"] == "done rc=0"
        assert (d / "redirect.out").read_text() == "hi\n"
        try:
            spawn(d, "bad name", "true")
            raise AssertionError("bad name accepted")
        except SystemExit:
            pass
    print("self-test ok")


def main(a):
    if a == ["--self-test"]:
        self_test()
    elif a == ["host"]:
        print(host(os.environ))
    elif a == ["available"]:
        for provider, present in zip(PROVIDERS, available()):
            print(f"{provider}: {'yes' if present else 'no'}")
    elif len(a) == 2 and a[0] == "probe" and a[1] in PROVIDERS:
        print("\n".join(probe(a[1])))
    elif a == ["budget"]:
        print("\n".join(budget()))
    elif len(a) == 3 and a[:2] == ["budget", "--only"] and a[2] in PROVIDERS:
        print("\n".join(budget(only=a[2])))
    elif len(a) == 4 and a[0] == "spawn":
        print(spawn(a[1], a[2], a[3]))
    elif a[:1] == ["wait"] and len(a) in (2, 3) and (len(a) == 2 or a[2].isdigit()):
        states, finished = wait(a[1], int(a[2]) if len(a) == 3 else 60)
        print_states(states)
        sys.exit(0 if finished else 3)
    elif len(a) == 2 and a[0] == "status":
        print_states(worker_states(a[1]))
    elif ((len(a) == 4 and a[:2] == ["own", "snapshot"])
          or (len(a) >= 5 and a[:2] == ["own", "check"])):
        sys.exit(own(a[1], a[2], a[3], a[4:]))
    elif len(a) >= 3 and a[0] == "cost":
        cost(a[1], a[2:])
    elif (a[:1] == ["model"] and len(a) >= 3 and a[1] in PROVIDERS
          and a[2] in TIERS and a[3:] in ([], ["--visual"])):
        print(model(a[1], a[2], visual=len(a) == 4))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
