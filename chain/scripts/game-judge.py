"""Build the judge table from actual proof files and label groups of 12 stills for ffmpeg."""
from pathlib import Path
from tempfile import TemporaryDirectory
import argparse
import hashlib
import json
import subprocess
from PIL import Image, ImageDraw, ImageFont, ImageOps

docs = Path(__file__).resolve().parents[2] / "docs"
judge = docs / "judge"
stills, sheets = judge / "stills", judge / "sheets"
sheets.mkdir(parents=True, exist_ok=True)
games = json.loads((docs / "proof/game-perps.json").read_text())["games"]
parser = argparse.ArgumentParser()
parser.add_argument("--reset-round-two", action="store_true", help="clear round-one feedback for changed rows")
parser.add_argument("--clear-game-feedback", action="store_true", help="leave every game ready for a fresh judgment")
options = parser.parse_args()
reset = options.reset_round_two
table = judge / "JUDGE-TABLE.md"
prior = {}
for line in table.read_text().splitlines() if table.exists() else []:
    if line.startswith("| "):
        fields = [v.strip() for v in line.strip("|").split("|")]
        prior[fields[0]] = fields
baseline = "8d30324"
changed = set(subprocess.check_output(["git", "diff", "--name-only", baseline, "--", "docs/proof/games", "docs/judge/stills"],
                                      cwd=docs.parent, text=True).splitlines())
round_three = set(subprocess.check_output(["git", "diff", "--name-only", "245f188", "--", "docs/proof/games"],
                                         cwd=docs.parent, text=True).splitlines())
round_three.update(subprocess.check_output(["git", "ls-files", "--others", "--exclude-standard", "docs/proof/games"],
                                         cwd=docs.parent, text=True).splitlines())
index = judge / "signed-local.json"
signed = json.loads(index.read_text()) if index.exists() else {}
for gid, capture in signed.items():
    for moment, digest in capture["files"].items():
        filename = stills / f"{gid}-{moment}.png"
        if hashlib.sha256(filename.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Signed capture does not match its recorded digest: {filename.name}")

rows = ["# Game judging", "",
        "Coverage describes the markets a game can route. The proof column links to each rehearsal outcome. For eligible games, still links identify the signed local capture or the earlier guest session. Practice and Quiz captures use the live feed.", "",
        "| game | engine | perp leg (venue · market · side) | coverage status | proof link | still links | score | why | fix |",
        "|---|---|---|---|---|---|---|---|---|"]
tiles = []
def links(names):
    result = []
    for name, label in names:
        f = stills / (name + ".png")
        if f.exists():
            result.append(f"[{label}](stills/{f.name})")
            tiles.append((name, f))
    return " · ".join(result)

def describe(r):
    text = " · ".join([r["venue"], r["market"], r["side"]])
    if r["venue"].endswith("-delta"):
        text += " (delta hedge)"
    return text

for game in games:
    gid = game["id"]
    receipt = docs / "proof/games" / (gid + ".json")
    eligible = bool(game["eligible"])
    plan = game.get("rehearsal", [])
    proof, leg = "[coverage](../proof/game-perps.json)", "—"
    if receipt.exists():
        r = json.loads(receipt.read_text())
        current = bool("docs/proof/games/" + receipt.name in changed)
        version = "R3" if "docs/proof/games/" + receipt.name in round_three else ("R2" if current else "R1")
        attempt = version + " " + r["status"]
        if "legs" in r:
            legs = r["legs"]
            attempt = f"{version} · " + ", ".join(f"{n} {s}" for s in ("closed", "failed", "skipped")
                if (n := sum(item["status"] == s for item in legs)))
        elif r["status"] == "failed" and (r.get("open") or {}).get("signature"):
            attempt = f"{version} · opened · round failed"
        if not eligible:
            attempt = "historical · " + attempt
        else:
            leg = " / ".join(describe(item) + (" (" + item["replication"] + ")" if item.get("replication") else "")
                             for item in r.get("legs", [r]))
        proof = f"[{attempt}](../proof/games/{gid}.json)"
    elif eligible:
        proof = "[planned · fork pending](../proof/game-perps.json)"
        leg = "Phoenix · " + " / ".join(l["side"] + " " + l["symbol"] + " (" + l["replication"] + ")" for l in plan) if plan else "See routing inventory"
    status = game["status"] + (" · multi-leg" if game.get("multiLeg") else "")
    moments = []
    capture = signed.get(gid, {})
    for k in ("before", "live", "settled", "blocked"):
        if capture and k not in capture["files"]:
            continue
        source = "R1 guest" if eligible else "practice"
        if k in capture.get("files", {}):
            source = "signed local"
            if k == capture.get("errorMoment"):
                labels = {"order-error": "order error", "venue-unavailable": "venue unavailable", "below-one-lot": "below one lot"}
                source += " · " + labels.get(capture["outcome"], "leg error")
            elif k == "live" and (game.get("settings") or {}).get("blind") and capture.get("livePositions"):
                source += " · local proof reveal"
            elif k == "settled" and capture.get("outcome") == "mystery-reveal":
                source += " · at the bell"
        moments.append((gid + "-" + k, k + " · " + source))
    old = prior.get(game["name"], [])
    feedback = old[6:9] if len(old) == 9 else ["", "", ""]
    evidence = bool(plan or not eligible or gid in signed or "docs/proof/games/" + receipt.name in changed)
    issue_fixed = len(old) == 9 and any(phrase in old[7].lower() for phrase in (
        "loading price", "below the fold", "leverage", "hidden market", "mystery", "price pin"))
    if options.clear_game_feedback or (reset and (evidence or issue_fixed)):
        feedback = ["", "", ""]
    rows.append("| " + " | ".join([game["name"], game["engine"], leg, status, proof, links(moments), *feedback]) + " |")

rows += ["", "## Top-level screens", "", "| Screen | Stills | 390 score | 1440 score | why | fix |", "|---|---|---|---|---|---|"]
for name in ("home","play","chats","squads","you","duel","royale","squad-war","settings","onboarding"):
    sizes = links([(f"{name}-{w}", str(w)) for w in (390,1440)])
    old = prior.get(name, [])
    feedback = old[2:6] if len(old) == 6 else [""] * 4
    if reset and any(f"docs/judge/stills/{name}-{w}.png" in changed for w in (390, 1440)):
        feedback = [""] * 4
    rows.append("| " + " | ".join([name, sizes, *feedback]) + " |")
font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 17)
with TemporaryDirectory() as temp:
    height, width = 468, 252
    for index, (label, src) in enumerate(tiles):
        tile = Image.new("RGB", (width,height), "#202023")
        with Image.open(src) as image:
            thumb = ImageOps.contain(image.convert("RGB"), (width-8,height-36), Image.Resampling.LANCZOS)
            tile.paste(thumb, ((width-thumb.width)//2, (height-34-thumb.height)//2))
        draw = ImageDraw.Draw(tile)
        draw.text((width//2,height-18), label, anchor="mm", font=font, fill="white")
        tile.save(Path(temp)/f"{index:04d}.png")
    if tiles:
        subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-framerate","1","-i",str(Path(temp)/"%04d.png"),
                        "-vf","tile=4x3:padding=4:margin=4:color=0x202023","-q:v","3",str(sheets/"sheet-%02d.jpg")],check=True)
gallery = [f"[Sheet {i:02d}](sheets/sheet-{i:02d}.jpg)" for i in range(1, (len(tiles)+11)//12+1)]
if gallery:
    rows[4:4] = [" · ".join(gallery), ""]
(judge / "JUDGE-TABLE.md").write_text("\n".join(rows) + "\n")
print(f"{len(games)} rows, {len(tiles)} verified still files, {(len(tiles)+11)//12} sheets")
