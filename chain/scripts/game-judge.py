"""Build the judge table from actual proof files and label groups of 12 stills for ffmpeg."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import subprocess
from PIL import Image, ImageDraw, ImageFont, ImageOps

docs = Path(__file__).resolve().parents[2] / "docs"
judge = docs / "judge"
stills, sheets = judge / "stills", judge / "sheets"
sheets.mkdir(parents=True, exist_ok=True)
games = json.loads((docs / "proof/game-perps.json").read_text())["games"]
rows = ["# Game judging", "", "Coverage describes available routing. Each proof link gives the observed venue outcome. The stills show guest play with live market data and the trade status visible during the round.", "",
        "| game | engine | perp leg (venue · market · side) | coverage status | proof link | still links | score | why | fix |", "|---|---|---|---|---|---|---|---|---|"]
tiles = []
def links(names):
    result = []
    for name, label in names:
        f = stills / (name + ".png")
        if f.exists():
            result.append(f"[{label}](stills/{f.name})")
            tiles.append((name, f))
    return " · ".join(result)

for game in games:
    gid = game["id"]
    rec = docs / "proof/games" / (gid + ".json")
    proof, leg = "[coverage](../proof/game-perps.json)", "—"
    if rec.exists():
        r = json.loads(rec.read_text())
        proof = f"[{r['status']}](../proof/games/{gid}.json)"
        leg = " · ".join([r["venue"], r["market"], r["side"]])
        if r["call"]["kind"] != "perp": leg += " (delta hedge)"
    elif game["eligible"]:
        proof = "Missing run"
    moments = links([(gid + "-" + k, k) for k in ("before", "live", "settled", "blocked")])
    rows.append("| " + " | ".join([game["name"], game["engine"], leg, game["status"], proof, moments, "", "", ""]) + " |")

rows += ["", "## Top-level screens", "", "| Screen | Stills |", "|---|---|"]
for name in ("home","play","chats","squads","you","duel","royale","squad-war","settings","onboarding"):
    sizes = links([(f"{name}-{w}", str(w)) for w in (390,1440)])
    rows.append(f"| {name} | {sizes} |")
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
